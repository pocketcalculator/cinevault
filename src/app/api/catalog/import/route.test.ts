import { beforeEach, describe, expect, it, vi } from "vitest";
import { catalogCsv } from "@/lib/catalog-csv";
import type { CatalogMovie } from "@/lib/types";

vi.mock("@/lib/catalog", () => ({ listCatalog: vi.fn(), importCatalog: vi.fn() }));
import { importCatalog, listCatalog } from "@/lib/catalog";
import { MAX_IMPORT_BYTES } from "@/lib/catalog-import";
import { POST } from "./route";

const movie: CatalogMovie = {
  id: "tmdb-7", libraryId: "default", tmdbId: 7, title: "Film", originalTitle: "Film",
  year: 1999, runtimeMinutes: 90, countries: [], directors: [], actors: [], plot: null,
  plotShortened: false, awards: [], awardWarning: null, wikidataId: null,
  sourceUrl: "https://www.themoviedb.org/movie/7", fetchedAt: "2026-01-01", savedAt: "2026-01-02",
};

function request(csv: string | Uint8Array, confirm = false, headers: Record<string, string> = {}) {
  return new Request(`http://localhost:3000/api/catalog/import${confirm ? "?confirm=1" : ""}`, {
    method: "POST",
    headers: { Origin: "http://localhost:3000", "Content-Type": "text/csv", ...headers },
    body: csv as BodyInit,
  });
}

describe("catalog import route", () => {
  beforeEach(() => vi.resetAllMocks());

  it("previews validated movies against the current catalog without writing", async () => {
    vi.mocked(listCatalog).mockResolvedValue([movie]);
    const other = { ...movie, id: "tmdb-8", tmdbId: 8, title: "Other" };
    const response = await POST(request(catalogCsv([movie, other])));
    expect(await response.json()).toEqual({ valid: true, total: 2, toImport: 1, skipped: 1 });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(importCatalog).not.toHaveBeenCalled();
  });

  it("revalidates on confirmation and returns actual inserted and skipped counts", async () => {
    vi.mocked(importCatalog).mockResolvedValue({ imported: 0, skipped: 1 });
    const response = await POST(request(catalogCsv([movie]), true));
    expect(await response.json()).toEqual({ valid: true, imported: 0, skipped: 1 });
    expect(importCatalog).toHaveBeenCalledOnce();
    expect(vi.mocked(importCatalog).mock.calls[0][0][0]).toMatchObject(movie);
  });

  it("rejects invalid files in both phases before database access", async () => {
    for (const confirm of [false, true]) {
      const response = await POST(request(catalogCsv([movie, movie]), confirm));
      expect(await response.json()).toMatchObject({ valid: false, errors: [expect.stringContaining("Row 3")] });
    }
    expect(importCatalog).not.toHaveBeenCalled();
    expect(listCatalog).not.toHaveBeenCalled();
  });

  it("rejects cross-origin, wrong content type, invalid UTF-8, and oversized uploads", async () => {
    expect((await POST(request("x", false, { Origin: "https://other.example" }))).status).toBe(403);
    expect((await POST(request("x", false, { "Content-Type": "application/json" }))).status).toBe(415);
    expect((await POST(request(new Uint8Array([0xff])))).status).toBe(400);
    expect((await POST(request("x".repeat(MAX_IMPORT_BYTES + 1)))).status).toBe(413);
    expect(importCatalog).not.toHaveBeenCalled();
    expect(listCatalog).not.toHaveBeenCalled();
  });
});
