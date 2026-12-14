import { describe, expect, it } from "vitest";
import { catalogCsv } from "./catalog-csv";
import type { CatalogMovie } from "./types";

const movie: CatalogMovie = {
  id: "tmdb-1", libraryId: "default", tmdbId: 1,
  title: 'The "Archive", Part II', originalTitle: "L'Archive", year: 1999,
  formats: ["dvd", "bluray"], dvdScreenFormat: "widescreen",
  runtimeMinutes: 90, countries: ["France", "Canada"], directors: ["A Director"],
  genres: ["Drama"], castNames: ["An Actor"],
  actors: [{ name: "An Actor", character: 'The "Librarian"' }],
  plot: "A discovery,\nthen a mystery.", plotShortened: false,
  aiPlotSummary: "An archivist uncovers a mystery.", aiSummaryVersion: 1, aiSummaryFallback: false,
  awards: [{ id: "award-1", name: "A Prize", status: "won" }],
  awardRecognition: { version: 1, checkedAt: "2026-01-01", complete: false, records: [] },
  awardWarning: "Incomplete", wikidataId: "Q1", sourceUrl: "https://www.themoviedb.org/movie/1",
  posterPath: "/archive.jpg", fetchedAt: "2026-01-01", savedAt: "2026-01-02", notes: "My copy",
};

function readRows(csv: string): string[][] {
  const rows: string[][] = [[]];
  for (const match of csv.matchAll(/"((?:[^"]|"")*)"(,|\r\n)/g)) {
    rows.at(-1)!.push(match[1].replaceAll('""', '"'));
    if (match[2] === "\r\n") rows.push([]);
  }
  return rows.slice(0, -1);
}

describe("catalog CSV", () => {
  it("exports saved metadata, handles quoted multiline text and preserves structured records", () => {
    const csv = catalogCsv([movie, { ...movie, id: "tmdb-2", title: "Métropolis" }]);
    const [headers, values, second] = readRows(csv);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(values).toHaveLength(headers.length);
    const record = Object.fromEntries(headers.map((header, index) => [header, values[index]]));
    expect(record).toMatchObject({
      "Catalog ID": movie.id, "Library ID": "default", "TMDB ID": "1",
      Title: movie.title, "Original title": "L'Archive", Year: "1999",
      Formats: "DVD; Blu-ray", "DVD presentation": "Widescreen",
      "Runtime (minutes)": "90", Countries: "France; Canada", Directors: "A Director",
      Genres: "Drama", "Cast names": "An Actor", Plot: movie.plot, "Plot shortened": "false",
      "AI plot summary": movie.aiPlotSummary, "AI summary version": "1", "AI summary fallback": "false",
      "Award warning": "Incomplete", "Wikidata ID": "Q1", "Source URL": movie.sourceUrl,
      "Poster path": "/archive.jpg", "Fetched at": movie.fetchedAt, "Saved at": movie.savedAt, Notes: movie.notes,
    });
    expect(JSON.parse(record["Actors (JSON)"])).toEqual(movie.actors);
    expect(JSON.parse(record["Awards (JSON)"])).toEqual(movie.awards);
    expect(JSON.parse(record["Award recognition (JSON)"])).toEqual(movie.awardRecognition);
    expect(second[headers.indexOf("Title")]).toBe("Métropolis");
    expect(csv).toContain('"The ""Archive"", Part II"');
    expect(csv).toContain('"A discovery,\nthen a mystery."');
    expect(readRows(csv)).toHaveLength(3);
  });

  it.each([
    ["=1+1", "'=1+1"],
    ["+1+1", "'+1+1"],
    ["-1+1", "'-1+1"],
    ["@SUM(1)", "'@SUM(1)"],
    [" \t=1+1", "' \t=1+1"],
    ["\tTitle", "'\tTitle"],
    ["\rTitle", "'\rTitle"],
    ["\nTitle", "'\nTitle"],
    ["A+B", "A+B"],
  ])("prevents spreadsheet formula interpretation for %j", (title, expected) => {
    const [headers, values] = readRows(catalogCsv([{ ...movie, title }]));
    expect(values[headers.indexOf("Title")]).toBe(expected);
  });

  it("exports a header-only empty collection and leaves unknown optional metadata blank", () => {
    const csv = catalogCsv([]);
    expect(readRows(csv)).toHaveLength(1);
    const [headers, values] = readRows(catalogCsv([{
      ...movie, formats: undefined, dvdScreenFormat: undefined, year: null,
      genres: undefined, castNames: undefined, awardRecognition: undefined,
      aiPlotSummary: undefined, aiSummaryVersion: undefined, aiSummaryFallback: undefined,
    }]));
    for (const field of ["Formats", "DVD presentation", "Year", "Genres", "Cast names",
      "Award recognition (JSON)", "AI plot summary", "AI summary version", "AI summary fallback"]) {
      expect(values[headers.indexOf(field)]).toBe("");
    }
    expect(values).toHaveLength(headers.length);
  });
});
