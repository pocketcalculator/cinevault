import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CatalogMovie } from "./types";

vi.mock("server-only", () => ({}));
vi.mock("./movies", () => ({ getSearchMetadata: vi.fn() }));
vi.mock("./awards", async (importOriginal) => ({
  ...await importOriginal<typeof import("./awards")>(), getAwards: vi.fn(),
}));
import { deleteMovie, findCatalogMovie, importCatalog, listCatalog, saveMovie, updateAwards, updateFormats, updateSearchMetadata } from "./catalog";
import { getSearchMetadata } from "./movies";
import { getAwards } from "./awards";
import { AWARDS } from "./types";
import { catalogCsv } from "./catalog-csv";
import { POST as importRequest } from "@/app/api/catalog/import/route";

const uri = process.env.MONGODB_TEST_URI;
const database = `cinevault_test_${randomUUID().replaceAll("-", "")}`;
const film: CatalogMovie = {
  tmdbId: 7, title: "Saved title", originalTitle: "Original", year: 1999,
  runtimeMinutes: 99, countries: ["France"], directors: ["A Director"], actors: [],
  plot: "Saved synopsis", plotShortened: false, awards: [], awardWarning: null,
  wikidataId: null, sourceUrl: "https://www.themoviedb.org/movie/7",
  id: "tmdb-7", libraryId: "default", fetchedAt: "2026-01-01", savedAt: "2026-01-02",
};

describe.skipIf(!uri)("MongoDB integration", () => {
  const client = new MongoClient(uri || "mongodb://127.0.0.1:27017");
  const movies = client.db(database).collection("movies");

  beforeAll(async () => {
    vi.stubEnv("MONGODB_URI", uri!);
    vi.stubEnv("MONGODB_DATABASE", database);
    vi.stubEnv("MONGODB_COLLECTION", "movies");
    await client.connect();
  });
  afterAll(async () => {
    await client.db(database).dropDatabase();
    await client.close();
    vi.unstubAllEnvs();
  });

  it("persists snapshots, enforces uniqueness, and updates and deletes", async () => {
    const saved = await saveMovie(film, ["dvd"]);
    expect(saved).not.toHaveProperty("_id");
    expect(saved).not.toHaveProperty("_revision");
    expect(await saveMovie(film, ["dvd"])).toEqual(saved);
    await expect(saveMovie(film, ["vhs"])).rejects.toMatchObject({ status: 409 });
    expect(await listCatalog()).toEqual([saved]);
    expect((await updateFormats(7, ["vhs"], ["dvd"])).formats).toEqual(["vhs"]);
    await expect(updateFormats(7, ["dvd"], ["dvd"])).rejects.toMatchObject({ status: 409 });
    expect((await findCatalogMovie(7))?.formats).toEqual(["vhs"]);
    await deleteMovie(7);
    expect(await findCatalogMovie(7)).toBeNull();
    await expect(deleteMovie(7)).rejects.toMatchObject({ status: 404 });
  });

  it("guards metadata and award updates against concurrent changes", async () => {
    await saveMovie(film, ["dvd"]);
    vi.mocked(getSearchMetadata).mockImplementationOnce(async () => {
      await movies.updateOne({ id: "tmdb-7" }, { $set: { genres: ["Comedy"] } });
      return { genres: ["Drama"], castNames: ["Actor"] };
    });
    await expect(updateSearchMetadata(7)).rejects.toMatchObject({ status: 409 });
    expect((await findCatalogMovie(7))?.genres).toEqual(["Comedy"]);
    vi.mocked(getSearchMetadata).mockResolvedValueOnce({ genres: ["Drama"], castNames: ["Actor"] });
    expect(await updateSearchMetadata(7)).toMatchObject({ genres: ["Comedy"], castNames: ["Actor"] });
    vi.mocked(getAwards).mockImplementationOnce(async () => {
      await updateFormats(7, ["vhs"], ["dvd"]);
      return {
        awards: AWARDS.map((award) => ({ ...award, status: "not-recorded" as const })),
        awardRecognition: { version: 1, complete: true, checkedAt: "2026-01-01", records: [] },
        awardWarning: null, wikidataId: null,
      };
    });
    await expect(updateAwards(7)).rejects.toMatchObject({ status: 409 });
    expect((await findCatalogMovie(7))?.formats).toEqual(["vhs"]);
  });

  it("persists imports and skips existing IDs without overwriting their notes or metadata", async () => {
    await movies.deleteMany({});
    const saved = await saveMovie(film, ["dvd"]);
    const imported = { ...film, tmdbId: 8, id: "tmdb-8", title: "Imported", notes: "My notes", formats: ["vhs"] as const };
    expect(await importCatalog([{ ...film, title: "Replacement" }, { ...imported, formats: [...imported.formats] }]))
      .toEqual({ imported: 1, skipped: 1 });
    expect(await findCatalogMovie(7)).toEqual(saved);
    expect(await findCatalogMovie(8)).toMatchObject({ title: "Imported", notes: "My notes", formats: ["vhs"] });
    expect(await importCatalog([{ ...imported, formats: [...imported.formats] }])).toEqual({ imported: 0, skipped: 1 });
  });

  it("validates, previews, and imports an exported CSV through the route into MongoDB", async () => {
    await movies.deleteMany({});
    const saved = await saveMovie(film, ["dvd"]);
    const other = { ...film, id: "tmdb-8", tmdbId: 8, notes: "Saved note", title: "Imported" };
    const csv = catalogCsv([saved, other]);
    const request = (content: string, confirm = false) => new Request(`http://localhost:3000/api/catalog/import${confirm ? "?confirm=1" : ""}`, {
      method: "POST", headers: { Origin: "http://localhost:3000", "Content-Type": "text/csv" }, body: content,
    });
    expect(await (await importRequest(request(csv))).json()).toEqual({ valid: true, total: 2, toImport: 1, skipped: 1 });
    expect(await findCatalogMovie(8)).toBeNull();
    expect(await (await importRequest(request(catalogCsv([saved, saved]), true))).json()).toMatchObject({ valid: false });
    expect(await findCatalogMovie(8)).toBeNull();
    expect(await (await importRequest(request(csv, true))).json()).toEqual({ valid: true, imported: 1, skipped: 1 });
    expect(await findCatalogMovie(8)).toMatchObject({ title: "Imported", notes: "Saved note" });
    expect(await findCatalogMovie(7)).toEqual(saved);
  });
});
