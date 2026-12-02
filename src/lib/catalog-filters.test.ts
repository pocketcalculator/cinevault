import { describe, expect, it } from "vitest";
import { catalogFiltersSchema, filterCatalog, needsSearchMetadata } from "./catalog-filters";
import { AWARDS, type CatalogMovie } from "./types";

const film: CatalogMovie = {
  tmdbId: 1, title: "Léon: The Professional", originalTitle: "Léon", year: 1994,
  runtimeMinutes: 110, countries: ["France"], directors: ["Luc Besson"],
  actors: [{ name: "Jean Reno", character: "Léon" }],
  genres: ["Crime", "Drama"], castNames: ["Jean Reno", "Natalie Portman"],
  plot: "A young girl befriends an assassin.", plotShortened: false,
  awards: AWARDS.map((award, index) => ({ ...award, status: index === 0 ? "won" : "not-recorded" })),
  awardWarning: null, wikidataId: null, sourceUrl: "https://www.themoviedb.org/movie/1",
  fetchedAt: "2026-01-01T00:00:00.000Z", savedAt: "2026-01-01T00:00:00.000Z",
  id: "tmdb-1", libraryId: "default",
};

describe("deterministic catalog filters", () => {
  it("ANDs filters, normalizes accents/case/punctuation and includes both year boundaries", () => {
    const filters = {
      title: "LEON", genre: "drama", actor: "PORTMAN", director: "besson",
      yearFrom: 1994, yearTo: 1994, awardId: AWARDS[0].id,
    };
    expect(filterCatalog([film], filters).movies).toEqual([film]);
    expect(filterCatalog([film], { ...filters, yearFrom: 1995, yearTo: 1999 }).total).toBe(0);
    expect(filterCatalog([film], { ...filters, yearTo: 1993 }).total).toBe(0);
    expect(filterCatalog([film], { title: "professional", genre: "comedy" }).total).toBe(0);
    expect(filterCatalog([{ ...film, title: "Different" }], { title: "leon" }).total).toBe(1);
  });

  it("supports sci-fi aliases but does not expand unrelated partial genres", () => {
    const scienceFiction = { ...film, genres: ["Science Fiction"] };
    expect(filterCatalog([scienceFiction], { genre: "SCI-FI" }).total).toBe(1);
    expect(filterCatalog([scienceFiction], { genre: "scifi" }).total).toBe(1);
    expect(filterCatalog([scienceFiction], { genre: "fiction" }).total).toBe(0);
  });

  it("finds full cast beyond the displayed actors and treats legacy negatives as unknown", () => {
    const legacy = { ...film, castNames: undefined, genres: undefined };
    expect(filterCatalog([film], { actor: "Natalie Portman" }).total).toBe(1);
    expect(filterCatalog([legacy], { actor: "Reno" })).toMatchObject({ total: 1, unknownCount: 0 });
    expect(filterCatalog([legacy], { actor: "Portman" })).toMatchObject({ total: 0, unknownCount: 1 });
    expect(filterCatalog([film], { actor: "Someone Else" })).toMatchObject({ total: 0, unknownCount: 0 });
    expect(filterCatalog([legacy], {})).toMatchObject({ total: 1, unknownCount: 0 });
    expect(needsSearchMetadata(legacy)).toBe(true);
  });

  it("counts unknown fields only when no other criterion rules a film out", () => {
    const incomplete = { ...film, genres: undefined, year: null, directors: [], castNames: [] };
    for (const filters of [{ genre: "Drama" }, { yearFrom: 1990 }, { yearTo: 1999 }, { director: "Besson" }, { actor: "Portman" }]) {
      expect(filterCatalog([incomplete], filters)).toMatchObject({ total: 0, unknownCount: 1 });
    }
    expect(filterCatalog([incomplete], { title: "unrelated", genre: "Drama" })).toMatchObject({ total: 0, unknownCount: 0 });
    const emptySource = { ...incomplete, genres: [] };
    expect(needsSearchMetadata(emptySource)).toBe(false);
    expect(filterCatalog([emptySource], { genre: "Drama" }).unknownCount).toBe(1);
  });

  it("does not mistake unverified or absent awards for no win recorded", () => {
    const unknown = { ...film, awards: AWARDS.map((award) => ({ ...award, status: "unavailable" as const })) };
    for (const entry of [unknown, { ...film, awards: [] }]) {
      expect(filterCatalog([entry], { awardStatus: "won" })).toMatchObject({ total: 0, unknownCount: 1 });
      expect(filterCatalog([entry], { awardStatus: "not-recorded" })).toMatchObject({ total: 0, unknownCount: 1 });
    }
    expect(filterCatalog([unknown], { awardStatus: "unavailable" }).total).toBe(1);
    expect(filterCatalog([film, unknown], { awardStatus: "won" })).toMatchObject({ total: 1, unknownCount: 1 });
    expect(filterCatalog([film], { awardId: AWARDS[1].id, awardStatus: "won" })).toMatchObject({ total: 0, unknownCount: 0 });
    expect(filterCatalog([film], { awardId: AWARDS[1].id, awardStatus: "not-recorded" }).total).toBe(1);
  });

  it.each([
    { yearFrom: 2000, yearTo: 1990 }, { yearFrom: 1990.5 }, { yearFrom: "1990" },
    { yearTo: 2500 }, { awardId: "Q1" }, { awardStatus: "lost" }, { genre: "   " },
    { genre: "🎬" }, { actor: "A\nB" }, { actor: "x".repeat(201) }, { sql: "SELECT * FROM c" },
  ])("rejects malformed or unsupported filters: %j", (filters) => {
    expect(catalogFiltersSchema.safeParse(filters).success).toBe(false);
  });

  it("filters all-category wins and nominations independently, preserving legacy uncertainty", () => {
    const expanded: CatalogMovie = {
      ...film, awards: [],
      awardRecognition: { version: 1, checkedAt: film.fetchedAt, complete: true, records: [
        { body: "berlin", category: "Golden Bear", legacyAwardId: "Q154590", outcome: "nominated", year: 2025, recipient: null, sourceUrl: "https://en.wikipedia.org" },
        { body: "berlin", category: "Silver Bear for Best Leading Performance", outcome: "won", year: 2025, recipient: "Rose Byrne", sourceUrl: "https://en.wikipedia.org" },
      ] },
    };
    expect(filterCatalog([expanded], { awardBody: "berlin", awardStatus: "won" }).total).toBe(1);
    expect(filterCatalog([expanded], { awardBody: "berlin", awardStatus: "nominated" }).total).toBe(1);
    expect(filterCatalog([expanded], { awardBody: "berlin", awardStatus: "recognized" }).total).toBe(1);
    expect(filterCatalog([expanded], { awardId: "Q154590", awardStatus: "won" }).total).toBe(0);
    expect(filterCatalog([expanded], { awardId: "Q154590", awardStatus: "nominated" }).total).toBe(1);
    expect(filterCatalog([expanded], { awardBody: "academy", awardStatus: "nominated" })).toMatchObject({ total: 0, unknownCount: 0 });
    expect(filterCatalog([film], { awardBody: "berlin", awardStatus: "nominated" })).toMatchObject({ total: 0, unknownCount: 1 });
    expect(filterCatalog([film], { awardBody: "academy", awardStatus: "won" }).total).toBe(1);
    const partial = { ...expanded, awardRecognition: { ...expanded.awardRecognition!, complete: false } };
    expect(filterCatalog([partial], { awardBody: "berlin", awardStatus: "nominated" }).total).toBe(1);
    expect(filterCatalog([partial], { awardBody: "academy", awardStatus: "nominated" })).toMatchObject({ total: 0, unknownCount: 1 });
    const assisted = { ...expanded, awardRecognition: { ...expanded.awardRecognition!, aiExtractionVersion: 1 } };
    expect(filterCatalog([assisted], { awardBody: "berlin", awardStatus: "won" }).total).toBe(1);
    expect(filterCatalog([assisted], { awardBody: "berlin", awardStatus: "nominated" }).total).toBe(1);
    expect(filterCatalog([assisted], { awardBody: "academy", awardStatus: "won" })).toMatchObject({ total: 0, unknownCount: 1 });
    expect(filterCatalog([assisted], { awardBody: "academy", awardStatus: "not-recorded" })).toMatchObject({ total: 0, unknownCount: 1 });
    expect(filterCatalog([assisted], { awardId: "Q154590", awardStatus: "won" })).toMatchObject({ total: 0, unknownCount: 1 });
  });
});
