import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/catalog", () => ({ updateSearchMetadata: vi.fn() }));
import { POST } from "./route";
import { updateSearchMetadata } from "@/lib/catalog";
import { AppError } from "@/lib/errors";

const saved = {
  tmdbId: 7, title: "Saved film", originalTitle: "Saved film", year: 1999,
  runtimeMinutes: 90, countries: [], directors: [], actors: [], genres: ["Drama"], castNames: [],
  plot: null, plotShortened: false, awards: [], awardWarning: null, wikidataId: null,
  sourceUrl: "https://www.themoviedb.org/movie/7", fetchedAt: "2026-01-01",
  id: "tmdb-7", libraryId: "default", savedAt: "2026-01-02",
};

function request(body: string, headers: Record<string, string> = {}) {
  return new Request("http://localhost:3000/api/catalog/search-metadata", {
    method: "POST",
    headers: { Origin: "http://localhost:3000", "Content-Type": "application/json", ...headers },
    body,
  });
}

describe("search metadata route", () => {
  beforeEach(() => vi.resetAllMocks());

  it("rejects foreign origins, wrong content types, oversized/invalid JSON and forged metadata", async () => {
    expect((await POST(request('{"tmdbId":7}', { Origin: "https://other.example" }))).status).toBe(403);
    expect((await POST(request('{"tmdbId":7}', { "Content-Type": "text/plain" }))).status).toBe(415);
    expect((await POST(request("x".repeat(1025)))).status).toBe(413);
    for (const body of ["{", "{}", '{"tmdbId":-1}', '{"tmdbId":7,"genres":["forged"]}']) {
      expect((await POST(request(body))).status).toBe(400);
    }
    expect(updateSearchMetadata).not.toHaveBeenCalled();
  });

  it("passes only the validated ID to the server updater and disables caching", async () => {
    vi.mocked(updateSearchMetadata).mockResolvedValue(saved);
    const response = await POST(request('{"tmdbId":7}'));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(updateSearchMetadata).toHaveBeenCalledExactlyOnceWith(7);
    expect(await response.json()).toEqual({ movie: saved });
  });

  it("surfaces stale-record errors rather than claiming success", async () => {
    vi.mocked(updateSearchMetadata).mockRejectedValue(new AppError("Refresh the catalog and try again.", 409));
    const response = await POST(request('{"tmdbId":7}'));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "Refresh the catalog and try again." });
  });
});
