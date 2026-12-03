import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: vi.fn() }));
vi.mock("@/lib/catalog", () => ({ listCatalog: vi.fn() }));
import { GET } from "./route";
import { listCatalog } from "@/lib/catalog";
import type { CatalogMovie } from "@/lib/types";

const movie: CatalogMovie = {
  tmdbId: 1, title: "Saved film", originalTitle: "Saved film", year: 2000,
  runtimeMinutes: 90, countries: [], directors: [], actors: [], plot: null,
  plotShortened: false, awards: [], awardWarning: null, wikidataId: null,
  sourceUrl: "https://www.themoviedb.org/movie/1", fetchedAt: "2026-01-01",
  id: "tmdb-1", libraryId: "default", savedAt: "2026-01-02",
};

describe("catalog CSV download", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("reads the current full catalog for each download and returns a noncached CSV attachment", async () => {
    vi.mocked(listCatalog).mockResolvedValueOnce([movie]).mockResolvedValueOnce([]);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="cinevault-catalog.csv"');
    expect(response.headers.get("cache-control")).toBe("no-store");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes)).toContain('"Saved film"');
    const empty = await GET();
    expect(empty.status).toBe(200);
    expect(await empty.text()).not.toContain('"Saved film"');
    expect(listCatalog).toHaveBeenCalledTimes(2);
  });

  it("reports database failures instead of downloading an empty or partial CSV", async () => {
    vi.mocked(listCatalog).mockRejectedValueOnce(new Error("private provider details"));
    const response = await GET();
    expect(response.status).toBe(500);
    expect(response.headers.get("content-disposition")).toBeNull();
    expect(await response.text()).not.toContain("private provider details");
  });
});
