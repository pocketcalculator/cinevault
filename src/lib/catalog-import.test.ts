import { describe, expect, it } from "vitest";
import { parse } from "csv-parse/sync";
import { catalogCsv } from "./catalog-csv";
import { parseCatalogCsv } from "./catalog-import";
import type { CatalogMovie } from "./types";

const movie: CatalogMovie = {
  id: "tmdb-7", libraryId: "default", tmdbId: 7,
  title: "The \"Archive\", Part II", originalTitle: "L'Archive", year: 1999,
  formats: ["dvd", "bluray"], dvdScreenFormat: "widescreen",
  runtimeMinutes: 90, countries: ["France", "Canada"], directors: ["A Director"],
  genres: ["Drama"], castNames: ["An Actor"],
  actors: [{ name: "An Actor", character: "Librarian" }],
  plot: "A discovery,\nthen a mystery.", plotShortened: false,
  awards: [{ id: "Q1", name: "A Prize", status: "won" }],
  awardRecognition: { version: 1, checkedAt: "2026-01-01", complete: true, records: [
    { body: "academy", category: "Best Picture", outcome: "won", year: 1999, recipient: null, sourceUrl: "https://example.com/award" },
  ] },
  awardWarning: null, wikidataId: "Q1", sourceUrl: "https://www.themoviedb.org/movie/7",
  posterPath: "/archive.jpg", fetchedAt: "2026-01-01", savedAt: "2026-01-02",
  notes: "=First pressing\n<b>plain text</b>",
};

function editCsv(csv: string, edit: (headers: string[], rows: string[][]) => void) {
  const [headers, ...rows] = parse(csv, { bom: true, skip_empty_lines: true }) as string[][];
  edit(headers, rows);
  return [headers, ...rows].map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")).join("\r\n");
}

describe("CineVault CSV import", () => {
  it("round-trips an export including multiline notes and structured metadata", () => {
    const result = parseCatalogCsv(catalogCsv([movie]));
    expect(result.errors).toEqual([]);
    expect(result.movies).toEqual([movie]);
  });

  it("accepts older exports without Notes and empty catalogs", () => {
    const legacy = editCsv(catalogCsv([movie]), (headers, rows) => {
      headers.pop();
      rows.forEach((row) => row.pop());
    });
    expect(parseCatalogCsv(legacy).movies[0].notes).toBeUndefined();
    expect(parseCatalogCsv(catalogCsv([]))).toEqual({ movies: [], errors: [] });
  });

  it("accepts an empty original title and a fractional runtime from saved metadata", () => {
    const saved = { ...movie, originalTitle: "", runtimeMinutes: 90.5 };
    expect(parseCatalogCsv(catalogCsv([saved])).movies).toEqual([saved]);
  });

  it("rejects malformed, incompatible, and duplicate files before returning any films", () => {
    expect(parseCatalogCsv('"unfinished').errors[0]).toContain("not valid CSV");
    expect(parseCatalogCsv("title,year\r\nFilm,2000").errors[0]).toContain("CineVault export columns");
    const result = parseCatalogCsv(catalogCsv([movie, movie]));
    expect(result.movies).toEqual([]);
    expect(result.errors[0]).toContain("Row 3");
    expect(result.errors[0]).toContain("more than once");
  });

  it.each([
    ["TMDB ID", "-1"],
    ["Actors (JSON)", "{}"],
    ["Awards (JSON)", "not json"],
    ["DVD presentation", "Unknown"],
    ["Plot shortened", "yes"],
    ["Notes", "x".repeat(501)],
    ["Source URL", "javascript:alert(1)"],
    ["Saved at", "not a date"],
  ])("rejects invalid %s without importing the valid row", (field, value) => {
    const csv = editCsv(catalogCsv([movie, { ...movie, id: "tmdb-8", tmdbId: 8 }]), (headers, rows) => {
      rows[1][headers.indexOf(field)] = value;
    });
    const result = parseCatalogCsv(csv);
    expect(result.movies).toEqual([]);
    expect(result.errors[0]).toContain("Row 3");
  });

  it("rejects invalid nested award links and presentation without DVD", () => {
    for (const [field, value] of [
      ["Award recognition (JSON)", JSON.stringify({ ...movie.awardRecognition, records: [{ ...movie.awardRecognition!.records[0], sourceUrl: "javascript:alert(1)" }] })],
      ["Formats", "Blu-ray"],
    ]) {
      const csv = editCsv(catalogCsv([movie]), (headers, rows) => { rows[0][headers.indexOf(field)] = value; });
      expect(parseCatalogCsv(csv).errors).toHaveLength(1);
    }
  });
});
