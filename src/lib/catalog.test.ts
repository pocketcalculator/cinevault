import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoServerError } from "mongodb";
import type { CatalogMovie } from "./types";

const mocks = vi.hoisted(() => ({
  connect: vi.fn(), close: vi.fn(), createIndex: vi.fn(), findOne: vi.fn(),
  insertOne: vi.fn(), findOneAndUpdate: vi.fn(), deleteOne: vi.fn(), find: vi.fn(),
  sort: vi.fn(), toArray: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("./movies", () => ({ getSearchMetadata: vi.fn() }));
vi.mock("./awards", async (importOriginal) => ({
  ...await importOriginal<typeof import("./awards")>(), getAwards: vi.fn(),
}));
vi.mock("mongodb", async (importOriginal) => ({
  ...await importOriginal<typeof import("mongodb")>(),
  MongoClient: class {
    connect = mocks.connect;
    close = mocks.close;
    db() { return { collection: () => mocks }; }
  },
}));
import { deleteMovie, findCatalogMovie, importCatalog, listCatalog, saveMovie, updateAwards, updateFormats, updateNotes, updateSearchMetadata } from "./catalog";
import { getSearchMetadata } from "./movies";
import { getAwards } from "./awards";
import { AWARDS } from "./types";

const legacy: CatalogMovie = {
  tmdbId: 7, title: "Saved title", originalTitle: "Original", year: 1999,
  runtimeMinutes: 99, countries: ["France"], directors: ["A Director"], actors: [],
  plot: "The original saved synopsis.", plotShortened: false, awards: [], awardWarning: null,
  wikidataId: null, sourceUrl: "https://www.themoviedb.org/movie/7",
  id: "tmdb-7", libraryId: "default", fetchedAt: "2026-01-01", savedAt: "2026-01-02",
};
const stored = { ...legacy, _id: "mongo-id", _revision: "v1" };
const key = { id: "tmdb-7", libraryId: "default" };
const metadata = { genres: ["Drama"], castNames: ["An Actor"] };
const recognition = {
  version: 1 as const, complete: true, checkedAt: "2026-03-01",
  records: [{
    body: "berlin" as const, category: "Golden Bear", legacyAwardId: "Q154590",
    outcome: "nominated" as const, year: 2025, recipient: null, sourceUrl: "https://en.wikipedia.org",
  }],
};
const latest = {
  awards: AWARDS.map((award) => ({ ...award, status: "not-recorded" as const })),
  awardRecognition: recognition, wikidataId: "Q1", awardWarning: null,
};

describe("MongoDB catalog", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    delete (globalThis as typeof globalThis & { cineVaultMongo?: unknown }).cineVaultMongo;
    vi.stubEnv("MONGODB_URI", "mongodb://127.0.0.1:27017");
    mocks.findOne.mockResolvedValue(stored);
    mocks.findOneAndUpdate.mockResolvedValue({ ...stored, ...metadata });
    mocks.find.mockReturnValue({ sort: mocks.sort });
    mocks.sort.mockReturnValue({ toArray: mocks.toArray });
    mocks.toArray.mockResolvedValue([stored]);
    vi.mocked(getSearchMetadata).mockResolvedValue(metadata);
    vi.mocked(getAwards).mockResolvedValue(latest);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("creates the uniqueness index and lists newest first without internal fields", async () => {
    expect(await listCatalog()).toEqual([legacy]);
    expect(mocks.createIndex).toHaveBeenCalledExactlyOnceWith({ libraryId: 1, id: 1 }, { unique: true });
    expect(mocks.find).toHaveBeenCalledWith({ libraryId: "default" });
    expect(mocks.sort).toHaveBeenCalledWith({ savedAt: -1 });
    expect(await findCatalogMovie(7)).toEqual(legacy);
    expect(mocks.connect).toHaveBeenCalledOnce();
  });

  it("inserts a snapshot and handles duplicate saves without overwriting", async () => {
    mocks.insertOne.mockResolvedValue({ acknowledged: true, insertedId: "mongo-id" });
    const saved = await saveMovie(legacy, ["dvd"]);
    expect(saved).toMatchObject({ ...legacy, formats: ["dvd"], savedAt: expect.any(String) });
    expect(saved).not.toHaveProperty("_revision");
    expect(mocks.insertOne).toHaveBeenCalledWith(expect.objectContaining({ ...key, formats: ["dvd"], _revision: expect.any(String) }));
    mocks.insertOne.mockRejectedValue(new MongoServerError({ message: "duplicate", code: 11000 }));
    mocks.findOne.mockResolvedValue({ ...stored, formats: ["dvd"] });
    expect(await saveMovie(legacy, ["dvd"])).toEqual({ ...legacy, formats: ["dvd"] });
    await expect(saveMovie(legacy, ["vhs"])).rejects.toMatchObject({ status: 409 });
  });

  it("deletes only the requested film and reports missing records", async () => {
    mocks.deleteOne.mockResolvedValueOnce({ deletedCount: 1 }).mockResolvedValueOnce({ deletedCount: 0 });
    await deleteMovie(7);
    expect(mocks.deleteOne).toHaveBeenCalledWith(key);
    await expect(deleteMovie(7)).rejects.toMatchObject({ status: 404 });
  });

  it("imports new snapshots and skips duplicate IDs without modifying existing films", async () => {
    mocks.insertOne
      .mockResolvedValueOnce({ acknowledged: true })
      .mockRejectedValueOnce(new MongoServerError({ message: "duplicate", code: 11000 }));
    const other = { ...legacy, id: "tmdb-8", tmdbId: 8, notes: "Imported" };
    expect(await importCatalog([other, legacy])).toEqual({ imported: 1, skipped: 1 });
    expect(mocks.insertOne).toHaveBeenNthCalledWith(1, expect.objectContaining({ ...other, _revision: expect.any(String) }));
    expect(mocks.findOne).toHaveBeenCalledWith(key);
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("reports possible partial imports when a database write fails", async () => {
    mocks.insertOne.mockResolvedValueOnce({ acknowledged: true }).mockRejectedValueOnce(new Error("provider details"));
    await expect(importCatalog([legacy, { ...legacy, tmdbId: 8 }])).rejects.toThrow("Some films may have been imported");
  });

  it("adds, edits, and clears notes without replacing saved film details", async () => {
    const notes = "First pressing.\n<b>Keep this as plain text.</b>";
    mocks.findOneAndUpdate.mockResolvedValueOnce({ ...stored, notes });
    expect(await updateNotes(7, notes, "")).toEqual({ ...legacy, notes });
    expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
      { ...key, _revision: "v1" },
      { $set: { notes, _revision: expect.any(String) } },
      { returnDocument: "after" },
    );
    mocks.findOne.mockResolvedValue({ ...stored, notes });
    await updateNotes(7, "Revised notes", notes);
    expect(mocks.findOneAndUpdate.mock.lastCall?.[1].$set.notes).toBe("Revised notes");
    await updateNotes(7, "", notes);
    expect(mocks.findOneAndUpdate.mock.lastCall?.[1].$set.notes).toBe("");
  });

  it("rejects stale notes and concurrent updates without recreating a deleted film", async () => {
    mocks.findOne.mockResolvedValueOnce({ ...stored, notes: "Changed elsewhere" });
    await expect(updateNotes(7, "My edit", "")).rejects.toMatchObject({ status: 409 });
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
    mocks.findOneAndUpdate.mockResolvedValue(null);
    await expect(updateNotes(7, "My edit", "")).rejects.toMatchObject({ status: 409 });
    mocks.findOne.mockResolvedValueOnce(stored).mockResolvedValueOnce(null);
    await expect(updateNotes(7, "My edit", "")).rejects.toMatchObject({ status: 404 });
    mocks.findOne.mockResolvedValueOnce(null);
    await expect(updateNotes(7, "My edit", "")).rejects.toMatchObject({ status: 404 });
  });

  it("persists reviewed DVD screen metadata and does not silently replace it on duplicate saves", async () => {
    mocks.insertOne.mockResolvedValueOnce({ acknowledged: true, insertedId: "mongo-id" });
    expect(await saveMovie(legacy, ["dvd", "digital"], "both")).toMatchObject({ dvdScreenFormat: "both" });
    expect(mocks.insertOne).toHaveBeenCalledWith(expect.objectContaining({ dvdScreenFormat: "both", formats: ["dvd", "digital"] }));
    mocks.insertOne.mockRejectedValue(new MongoServerError({ message: "duplicate", code: 11000 }));
    mocks.findOne.mockResolvedValue({ ...stored, formats: ["dvd"], dvdScreenFormat: "fullscreen" });
    await expect(saveMovie(legacy, ["dvd"], "widescreen")).rejects.toMatchObject({ status: 409 });
    expect((await saveMovie(legacy, ["dvd"])).dvdScreenFormat).toBe("fullscreen");
    await expect(saveMovie(legacy, ["digital"], "both")).rejects.toMatchObject({ status: 400 });
  });

  it("edits and clears DVD screen metadata with a revision guard and rejects stale screen values", async () => {
    mocks.findOne.mockResolvedValue({ ...stored, formats: ["dvd"], dvdScreenFormat: "widescreen" });
    await updateFormats(7, ["dvd"], ["dvd"], { value: "both", expected: "widescreen" });
    expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
      { ...key, _revision: "v1" },
      { $set: { formats: ["dvd"], dvdScreenFormat: "both", _revision: expect.any(String) } },
      { returnDocument: "after" },
    );
    await updateFormats(7, ["dvd"], ["dvd"], { value: null, expected: "widescreen" });
    expect(mocks.findOneAndUpdate.mock.lastCall?.[1].$set.dvdScreenFormat).toBeNull();
    mocks.findOneAndUpdate.mockClear();
    await expect(updateFormats(7, ["dvd"], ["dvd"], { value: "both", expected: "fullscreen" })).rejects.toMatchObject({ status: 409 });
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("preserves screen metadata for legacy format-only clients, but clears it when DVD is removed", async () => {
    mocks.findOne.mockResolvedValue({ ...stored, formats: ["dvd"], dvdScreenFormat: "fullscreen" });
    await updateFormats(7, ["dvd", "digital"], ["dvd"]);
    expect(mocks.findOneAndUpdate.mock.lastCall?.[1].$set.dvdScreenFormat).toBe("fullscreen");
    await updateFormats(7, ["digital"], ["dvd"]);
    expect(mocks.findOneAndUpdate.mock.lastCall?.[1].$set.dvdScreenFormat).toBeNull();
  });

  it("fills only missing metadata using an atomic missing-array guard", async () => {
    mocks.findOne.mockResolvedValue({ ...stored, genres: ["Comedy"] });
    mocks.findOneAndUpdate.mockResolvedValue({ ...stored, genres: ["Comedy"], castNames: metadata.castNames });
    expect(await updateSearchMetadata(7)).toEqual({ ...legacy, genres: ["Comedy"], castNames: ["An Actor"] });
    expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
      { ...key, castNames: { $not: { $type: "array" } } },
      { $set: { castNames: ["An Actor"], _revision: expect.any(String) } },
      { returnDocument: "after" },
    );
    mocks.findOne.mockResolvedValue({ ...stored, genres: [], castNames: [] });
    await updateSearchMetadata(7);
    expect(getSearchMetadata).toHaveBeenCalledOnce();
    expect(mocks.findOneAndUpdate).toHaveBeenCalledOnce();
  });

  it("does not overwrite concurrently filled metadata or recreate a deleted film", async () => {
    mocks.findOneAndUpdate.mockResolvedValue(null);
    await expect(updateSearchMetadata(7)).rejects.toMatchObject({ status: 409 });
    mocks.findOne.mockResolvedValueOnce(stored).mockResolvedValueOnce(null);
    await expect(updateSearchMetadata(7)).rejects.toMatchObject({ status: 404 });
    mocks.findOne.mockResolvedValueOnce(null);
    await expect(updateSearchMetadata(7)).rejects.toMatchObject({ status: 404 });
  });

  it("does not write metadata on upstream failure", async () => {
    vi.mocked(getSearchMetadata).mockRejectedValueOnce(new Error("TMDB unavailable"));
    await expect(updateSearchMetadata(7)).rejects.toThrow("TMDB unavailable");
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("updates formats with a revision guard and rejects stale versions", async () => {
    mocks.findOneAndUpdate.mockResolvedValueOnce({ ...stored, formats: ["dvd"] });
    expect((await updateFormats(7, ["dvd"], null)).formats).toEqual(["dvd"]);
    expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
      { ...key, _revision: "v1" },
      { $set: { formats: ["dvd"], dvdScreenFormat: null, _revision: expect.any(String) } },
      { returnDocument: "after" },
    );
    mocks.findOne.mockResolvedValueOnce({ ...stored, formats: ["vhs"] });
    await expect(updateFormats(7, ["dvd"], null)).rejects.toMatchObject({ status: 409 });
    mocks.findOneAndUpdate.mockResolvedValueOnce(null);
    await expect(updateFormats(7, ["dvd"], null)).rejects.toMatchObject({ status: 409 });
    mocks.findOne.mockResolvedValueOnce(stored).mockResolvedValueOnce(null);
    mocks.findOneAndUpdate.mockResolvedValueOnce(null);
    await expect(updateFormats(7, ["dvd"], null)).rejects.toMatchObject({ status: 404 });
  });

  it("refreshes awards with a revision guard while preserving existing wins and evidence", async () => {
    const previous = {
      body: "bafta" as const, category: "Best Actress", outcome: "nominated" as const,
      year: 2026, recipient: "A Saved Nominee", sourceUrl: "https://en.wikipedia.org",
    };
    mocks.findOne.mockResolvedValue({ ...stored, awards: [{ ...AWARDS[0], status: "won" }],
      awardRecognition: { ...recognition, records: [previous] } });
    await updateAwards(7);
    const [filter, update] = mocks.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ ...key, _revision: "v1" });
    expect(update.$set._revision).not.toBe("v1");
    expect(update.$set.awards[0].status).toBe("won");
    expect(update.$set.awardRecognition.records).toContainEqual(previous);
    expect(update.$set.awardRecognition.records).toContainEqual(expect.objectContaining({ body: "academy", outcome: "won" }));
    expect(recognition.records).toHaveLength(1);
  });

  it("does not write incomplete, failed, stale, or deleted award updates", async () => {
    vi.mocked(getAwards).mockResolvedValueOnce({ ...latest, awardRecognition: { ...recognition, complete: false } });
    await expect(updateAwards(7)).rejects.toMatchObject({ status: 502 });
    vi.mocked(getAwards).mockRejectedValueOnce(new Error("provider down"));
    await expect(updateAwards(7)).rejects.toThrow("provider down");
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
    mocks.findOneAndUpdate.mockResolvedValue(null);
    await expect(updateAwards(7)).rejects.toMatchObject({ status: 409 });
    mocks.findOne.mockResolvedValueOnce(stored).mockResolvedValueOnce(null);
    await expect(updateAwards(7)).rejects.toMatchObject({ status: 404 });
  });

  it("retries initialization after connection failures", async () => {
    mocks.connect.mockRejectedValueOnce(new Error("unavailable"));
    await expect(listCatalog()).rejects.toThrow("unavailable");
    await expect(listCatalog()).resolves.toEqual([legacy]);
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
