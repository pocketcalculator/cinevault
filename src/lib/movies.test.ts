import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./awards", () => ({
  getAwards: vi.fn(async () => ({ awards: [], wikidataId: null, awardWarning: "Not verified" })),
}));
vi.mock("./plot-summary", () => ({ getPlotSummary: vi.fn() }));
import { getMovie, getPosterPath, getSearchMetadata, searchMovies, searchMoviesByPeople } from "./movies";
import { getAwards } from "./awards";
import { getPlotSummary } from "./plot-summary";

describe("movie metadata", () => {
  beforeEach(() => {
    vi.stubEnv("TMDB_READ_ACCESS_TOKEN", "test-token");
    vi.mocked(getPlotSummary).mockReset().mockResolvedValue({ aiSummaryFallback: true });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("orders actors by billing, deduplicates, and caps at five", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      id: 1, title: "Verified title", original_title: "Original title", release_date: "1999-01-01",
      poster_path: "/poster-1.jpg",
      runtime: 0, overview: "A detective solves a mystery. A second sentence.",
      production_countries: [{ name: "France" }, { name: "France" }],
      genres: [{ name: "Science Fiction" }, { name: "Drama" }, { name: "Drama" }],
      credits: {
        crew: [{ name: "Director", job: "Director" }, { name: "Writer", job: "Writer" }],
        cast: [6, 5, 3, 1, 2, 4, 1].map((id) => ({ id, name: `Actor ${id}`, character: "", order: id })),
      },
      external_ids: { imdb_id: null, wikidata_id: null },
    })));
    const movie = await getMovie(1);
    expect(movie.actors.map(({ name }) => name)).toEqual(["Actor 1", "Actor 2", "Actor 3", "Actor 4", "Actor 5"]);
    expect(movie.posterPath).toBe("/poster-1.jpg");
    expect(movie.directors).toEqual(["Director"]);
    expect(movie.countries).toEqual(["France"]);
    expect(movie.runtimeMinutes).toBeNull();
    expect(movie.plot).toBe("A detective solves a mystery.");
    expect(movie.genres).toEqual(["Science Fiction", "Drama"]);
    expect(movie.castNames).toEqual(["Actor 6", "Actor 5", "Actor 3", "Actor 1", "Actor 2", "Actor 4"]);
    expect(movie.aiSummaryFallback).toBe(true);
    expect(getPlotSummary).toHaveBeenCalledExactlyOnceWith({
      tmdbId: 1, title: "Verified title", year: 1999,
      overview: "A detective solves a mystery. A second sentence.",
    });
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      id: 1, title: "Verified title", original_title: "Original title", release_date: "1999-01-01",
      runtime: null, overview: "A detective solves a mystery.", production_countries: [], genres: [],
      credits: { crew: [], cast: [] }, external_ids: {},
    }));
    const summary = "A detective investigates a mysterious disappearance, following unexpected clues through the city while struggling to protect a vital witness.";
    vi.mocked(getPlotSummary).mockResolvedValueOnce({ aiPlotSummary: summary, aiSummaryVersion: 1 });
    const generated = await getMovie(1);
    expect(generated.posterPath).toBeNull();
    expect(generated.plot).toBe("A detective solves a mystery.");
    expect(generated.aiPlotSummary).toBe(summary);
    expect(generated.aiSummaryVersion).toBe(1);
    expect(generated.aiSummaryFallback).toBeUndefined();
  });

  it("retrieves a validated poster for an older saved film without requesting full details", async () => {
    vi.mocked(getAwards).mockClear();
    vi.mocked(getPlotSummary).mockClear();
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ id: 7, poster_path: "/poster-1.jpg" }))
      .mockResolvedValueOnce(Response.json({ id: 7, poster_path: "//other.example/image.jpg" }))
      .mockResolvedValueOnce(Response.json({ id: 8, poster_path: "/poster.jpg" }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await getPosterPath(7)).toBe("/poster-1.jpg");
    expect(await getPosterPath(7)).toBeNull();
    await expect(getPosterPath(7)).rejects.toThrow("different film");
    expect(getAwards).not.toHaveBeenCalled();
    expect(getPlotSummary).not.toHaveBeenCalled();
  });

  it("retrieves only search metadata for the exact saved film without looking up awards", async () => {
    vi.mocked(getAwards).mockClear();
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      id: 7, genres: [{ name: "Drama" }], credits: { cast: [{ name: "Actor" }, { name: "Actor" }] },
    }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await getSearchMetadata(7)).toEqual({ genres: ["Drama"], castNames: ["Actor"] });
    expect(fetchMock.mock.calls[0][0].searchParams.get("append_to_response")).toBe("credits");
    expect(getAwards).not.toHaveBeenCalled();
    expect(getPlotSummary).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(Response.json({ id: 8, genres: [], credits: { cast: [] } }));
    await expect(getSearchMetadata(7)).rejects.toThrow("different film");
  });

  it("sends a normalized title and keeps ambiguous films distinct", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      total_pages: 1,
      results: [
        { id: 1, title: "Same title", original_title: "Same title", release_date: "1950-01-01" },
        { id: 2, title: "Same title", original_title: "Same title", release_date: "2000-01-01" },
      ],
    }));
    vi.stubGlobal("fetch", fetchMock);
    const movies = await searchMovies(" Same title ");
    expect(fetchMock.mock.calls[0][0].searchParams.get("query")).toBe("Same title");
    expect(movies.map(({ year }) => year)).toEqual([1950, 2000]);
  });

  it.each(["The Moon In Scorpio", "The Moon Is In Scorpio"])(
    "finds a close title for %s without discarding other results", async (title) => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(Response.json({
          total_pages: 1, results: [{ id: 2, title: "Another Film", original_title: "Another Film", release_date: "2000-01-01" }],
        }))
        .mockResolvedValueOnce(Response.json({
          total_pages: 1, results: [
            { id: 1, title: "Moon In Scorpio", original_title: "Moon In Scorpio", release_date: "1987-01-01" },
            { id: 3, title: "Moon In Scorpio", original_title: "Moon In Scorpio", release_date: "2020-01-01" },
            { id: 4, title: "Moon", original_title: "Moon", release_date: "2009-01-01" },
          ],
        }));
      vi.stubGlobal("fetch", fetchMock);
      const movies = await searchMovies(title);
      expect(fetchMock.mock.calls.map(([url]) => url.searchParams.get("query"))).toEqual([title, "Moon In Scorpio"]);
      expect(movies.map(({ tmdbId }) => tmdbId)).toEqual([1, 3, 2]);
    },
  );

  it("does not retry a search that already includes a close title", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      total_pages: 1, results: [{ id: 1, title: "Moon In Scorpio", original_title: "Moon In Scorpio", release_date: "1987-01-01" }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(searchMovies("The Moon Is In Scorpio")).resolves.toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("finds a close original title after an empty search without returning unrelated results", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ total_pages: 0, results: [] }))
      .mockResolvedValueOnce(Response.json({
        total_pages: 1, results: [
          { id: 1, title: "Lunar Film", original_title: "Moon In Scorpio", release_date: "1987-01-01" },
          { id: 2, title: "Moon", original_title: "Moon", release_date: "2009-01-01" },
        ],
      }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(searchMovies("The Moon Is In Scorpio")).resolves.toMatchObject([{ tmdbId: 1 }]);
  });

  it("preserves initial results if an optional relaxed search fails", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({
        total_pages: 1, results: [{ id: 2, title: "Another Film", original_title: "Another Film", release_date: null }],
      }))
      .mockResolvedValueOnce(new Response("", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(searchMovies("The Moon In Scorpio")).resolves.toMatchObject([{ tmdbId: 2 }]);
  });

  it("propagates a failed relaxed search when no initial results exist", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ total_pages: 0, results: [] }))
      .mockResolvedValueOnce(new Response("", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(searchMovies("The Moon In Scorpio")).rejects.toThrow();
  });

  it("discovers movies by cast members and inclusive release-year bounds", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ results: [{ id: 10, name: "Elliott Gould" }] }))
      .mockResolvedValueOnce(Response.json({ results: [{ id: 11, name: "Robert Blake" }] }))
      .mockResolvedValueOnce(Response.json({
        total_pages: 1,
        results: [{ id: 42, title: "Busting", original_title: "Busting", release_date: "1974-05-01" }],
      }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(searchMoviesByPeople(["Elliott Gould", "Robert Blake"], 1970, 1979)).resolves.toEqual([
      { tmdbId: 42, title: "Busting", originalTitle: "Busting", year: 1974 },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const discoverUrl = fetchMock.mock.calls[2][0] as URL;
    expect(discoverUrl.pathname).toBe("/3/discover/movie");
    expect(discoverUrl.searchParams.get("with_people")).toBe("10,11");
    expect(discoverUrl.searchParams.get("primary_release_date.gte")).toBe("1970-01-01");
    expect(discoverUrl.searchParams.get("primary_release_date.lte")).toBe("1979-12-31");
  });

  it.each(["If I Had Legs I'd Kick You", "Sex, Lies, and Videotape", "Kill Bill"])(
    "passes potentially sensitive movie titles to TMDB without word filtering: %s", async (title) => {
      const fetchMock = vi.fn().mockResolvedValue(Response.json({ total_pages: 1, results: [] }));
      vi.stubGlobal("fetch", fetchMock);
      await searchMovies(title);
      expect(fetchMock.mock.calls[0][0].searchParams.get("query")).toBe(title);
    },
  );

  it("surfaces missing/invalid tokens and upstream failures", async () => {
    vi.stubEnv("TMDB_READ_ACCESS_TOKEN", "");
    await expect(searchMovies("Film")).rejects.toThrow("API Read Access Token");
    vi.stubEnv("TMDB_READ_ACCESS_TOKEN", "test-token");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 401 })));
    await expect(searchMovies("Film")).rejects.toThrow("rejected the API token");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ results: "invalid" })));
    await expect(searchMovies("Film")).rejects.toThrow("incomplete or invalid data");
  });
});
