import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CatalogMovie } from "./types";

vi.mock("server-only", () => ({}));
vi.mock("./movies", () => ({ getSearchMetadata: vi.fn() }));
vi.mock("./awards", async (importOriginal) => ({
  ...await importOriginal<typeof import("./awards")>(), getAwards: vi.fn(),
}));
import { deleteMovie, findCatalogMovie, listCatalog, saveMovie, updateAwards, updateFormats, updateSearchMetadata } from "./catalog";
import { getSearchMetadata } from "./movies";
import { getAwards } from "./awards";
import { AWARDS } from "./types";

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
});
