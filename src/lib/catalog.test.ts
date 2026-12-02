import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogMovie } from "./types";

const mocks = vi.hoisted(() => ({ read: vi.fn(), patch: vi.fn(), item: vi.fn(), create: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("./movies", () => ({ getSearchMetadata: vi.fn() }));
vi.mock("./awards", async (importOriginal) => ({
  ...await importOriginal<typeof import("./awards")>(), getAwards: vi.fn(),
}));
vi.mock("@azure/cosmos", () => ({
  CosmosClient: class {
    database() { return { container: () => ({ item: mocks.item, items: { create: mocks.create } }) }; }
  },
}));
import { saveMovie, updateAwards, updateFormats, updateSearchMetadata } from "./catalog";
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
const metadata = { genres: ["Drama"], castNames: ["An Actor"] };

describe("explicit searchable-metadata update", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("COSMOS_ENDPOINT", "https://test.documents.azure.com");
    vi.stubEnv("COSMOS_KEY", "test-key");
    mocks.item.mockReturnValue({ read: mocks.read, patch: mocks.patch });
    mocks.read.mockResolvedValue({ resource: legacy });
    mocks.patch.mockResolvedValue({ resource: { ...legacy, ...metadata } });
    vi.mocked(getSearchMetadata).mockResolvedValue(metadata);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("patches only missing search fields in the saved partition and preserves the snapshot", async () => {
    const result = await updateSearchMetadata(7);
    expect(mocks.item).toHaveBeenCalledExactlyOnceWith("tmdb-7", "default");
    expect(getSearchMetadata).toHaveBeenCalledExactlyOnceWith(7);
    expect(mocks.patch).toHaveBeenCalledExactlyOnceWith({
      operations: [
        { op: "add", path: "/genres", value: ["Drama"] },
        { op: "add", path: "/castNames", value: ["An Actor"] },
      ],
      condition: "FROM c WHERE NOT IS_ARRAY(c.genres) AND NOT IS_ARRAY(c.castNames)",
    });
    expect(result).toEqual({ ...legacy, ...metadata });
    expect(legacy).not.toHaveProperty("genres");
  });

  it("keeps existing search fields and guards against concurrently filled fields", async () => {
    mocks.read.mockResolvedValue({ resource: { ...legacy, genres: ["Comedy"] } });
    await updateSearchMetadata(7);
    expect(mocks.patch).toHaveBeenCalledExactlyOnceWith({
      operations: [{ op: "add", path: "/castNames", value: ["An Actor"] }],
      condition: "FROM c WHERE NOT IS_ARRAY(c.castNames)",
    });
    mocks.patch.mockRejectedValueOnce({ code: 412 });
    await expect(updateSearchMetadata(7)).rejects.toMatchObject({ status: 409 });
  });

  it("does not refetch or write complete records, including empty source arrays", async () => {
    mocks.read.mockResolvedValue({ resource: { ...legacy, genres: [], castNames: [] } });
    expect(await updateSearchMetadata(7)).toEqual({ ...legacy, genres: [], castNames: [] });
    expect(getSearchMetadata).not.toHaveBeenCalled();
    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it("does not resurrect missing or concurrently deleted films", async () => {
    mocks.read.mockRejectedValueOnce({ code: 404 });
    await expect(updateSearchMetadata(7)).rejects.toMatchObject({ status: 404 });
    expect(getSearchMetadata).not.toHaveBeenCalled();
    mocks.read.mockResolvedValueOnce({ resource: undefined });
    await expect(updateSearchMetadata(7)).rejects.toMatchObject({ status: 404 });
    mocks.patch.mockRejectedValueOnce({ code: 404 });
    await expect(updateSearchMetadata(7)).rejects.toMatchObject({ status: 404 });
  });

  it("leaves saved data untouched on upstream failure", async () => {
    vi.mocked(getSearchMetadata).mockRejectedValueOnce(new Error("TMDB unavailable"));
    await expect(updateSearchMetadata(7)).rejects.toThrow("TMDB unavailable");
    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it("persists the validated AI summary and its version alongside the original deterministic plot", async () => {
    const movie = {
      ...legacy,
      posterPath: "/poster.jpg",
      aiPlotSummary: "A librarian discovers a hidden message in a film archive and joins a detective to investigate its mysterious origins.",
      aiSummaryVersion: 1,
    };
    mocks.create.mockImplementationOnce(async (document: CatalogMovie) => ({ resource: document }));
    const saved = await saveMovie(movie, ["dvd", "bluray"]);
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith({
      ...movie, formats: ["dvd", "bluray"], id: "tmdb-7", libraryId: "default", savedAt: expect.any(String),
    });
    expect(saved).toMatchObject({ plot: legacy.plot, aiPlotSummary: movie.aiPlotSummary, aiSummaryVersion: 1, posterPath: "/poster.jpg" });
    expect(getSearchMetadata).not.toHaveBeenCalled();
  });

  it("updates only formats on a legacy record, guarded against concurrent changes", async () => {
    mocks.read.mockResolvedValueOnce({ resource: { ...legacy, _etag: '"v1"' } });
    mocks.patch.mockResolvedValueOnce({ resource: { ...legacy, formats: ["dvd", "vhs"] } });
    const updated = await updateFormats(7, ["dvd", "vhs"], null);
    expect(updated.formats).toEqual(["dvd", "vhs"]);
    expect(mocks.patch).toHaveBeenCalledExactlyOnceWith({
      operations: [{ op: "add", path: "/formats", value: ["dvd", "vhs"] }],
      condition: 'FROM c WHERE c._etag = "\\"v1\\""',
    });
  });

  it("rejects stale, concurrently changed, and deleted format updates", async () => {
    mocks.read.mockResolvedValueOnce({ resource: { ...legacy, formats: ["dvd"], _etag: '"v1"' } });
    await expect(updateFormats(7, ["vhs"], null)).rejects.toMatchObject({ status: 409 });
    expect(mocks.patch).not.toHaveBeenCalled();
    mocks.read.mockResolvedValueOnce({ resource: { ...legacy, _etag: '"v1"' } });
    mocks.patch.mockRejectedValueOnce({ code: 412 });
    await expect(updateFormats(7, ["dvd"], null)).rejects.toMatchObject({ status: 409 });
    mocks.read.mockRejectedValueOnce({ code: 404 });
    await expect(updateFormats(7, ["dvd"], null)).rejects.toMatchObject({ status: 404 });
  });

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

  it("refreshes only award fields with a version guard, preserving existing wins and every other snapshot field", async () => {
    const previous = {
      body: "bafta" as const, category: "Best Actress", outcome: "nominated" as const,
      year: 2026, recipient: "A Saved Nominee", sourceUrl: "https://en.wikipedia.org/w/index.php?oldid=1",
    };
    mocks.read.mockResolvedValueOnce({ resource: {
      ...legacy, _etag: '"version-1"', aiPlotSummary: "Saved AI summary", ...metadata,
      awards: [{ ...AWARDS[0], status: "won" }],
      awardRecognition: { ...recognition, records: [previous] },
    } });
    vi.mocked(getAwards).mockResolvedValueOnce({
      ...latest,
      awardRecognition: {
        ...recognition, aiExtractionVersion: 1,
        records: recognition.records.map((record) => ({ ...record, evidence: "The film was nominated for the Golden Bear." })),
      },
    });
    mocks.patch.mockResolvedValueOnce({ resource: legacy });
    await updateAwards(7);
    expect(getAwards).toHaveBeenCalledExactlyOnceWith(7, null, null, true);
    const patch = mocks.patch.mock.calls[0][0];
    expect(patch.condition).toBe('FROM c WHERE c._etag = "\\"version-1\\""');
    expect(patch.operations.map((operation: { path: string }) => operation.path)).toEqual([
      "/awards", "/awardRecognition", "/awardWarning", "/wikidataId",
    ]);
    expect(patch.operations[0].value[0].status).toBe("won");
    expect(patch.operations[1].value.records).toContainEqual(expect.objectContaining({
      body: "academy", category: AWARDS[0].name, outcome: "won",
    }));
    expect(patch.operations[1].value.records).toContainEqual(previous);
    expect(patch.operations[1].value.aiExtractionVersion).toBe(1);
    expect(patch.operations[1].value.records[0].evidence).toBe("The film was nominated for the Golden Bear.");
    expect(getSearchMetadata).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(recognition.records).toHaveLength(1);
  });

  it("does not write or erase saved evidence when award coverage is incomplete or upstream retrieval fails", async () => {
    mocks.read.mockResolvedValue({ resource: { ...legacy, _etag: "v1" } });
    vi.mocked(getAwards).mockResolvedValueOnce({
      ...latest, awardRecognition: { ...recognition, complete: false },
    });
    await expect(updateAwards(7)).rejects.toMatchObject({ status: 502 });
    vi.mocked(getAwards).mockRejectedValueOnce(new Error("provider down"));
    await expect(updateAwards(7)).rejects.toThrow("provider down");
    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it("rejects missing, concurrently changed, or concurrently deleted saved films without recreating them", async () => {
    mocks.read.mockRejectedValueOnce({ code: 404 });
    await expect(updateAwards(7)).rejects.toMatchObject({ status: 404 });
    expect(getAwards).not.toHaveBeenCalled();
    mocks.read.mockResolvedValue({ resource: { ...legacy, _etag: "v1" } });
    vi.mocked(getAwards).mockResolvedValue(latest);
    mocks.patch.mockRejectedValueOnce({ code: 412 });
    await expect(updateAwards(7)).rejects.toMatchObject({ status: 409 });
    mocks.patch.mockRejectedValueOnce({ code: 404 });
    await expect(updateAwards(7)).rejects.toMatchObject({ status: 404 });
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
