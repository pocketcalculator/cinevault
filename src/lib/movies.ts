import "server-only";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { AppError } from "./errors";
import { concisePlot, posterUrl, releaseYear, titleSchema } from "./film";
import { fetchJson } from "./http";
import { getAwards } from "./awards";
import { getPlotSummary } from "./plot-summary";
import type { Movie, MovieMatch, SearchMetadata } from "./types";

const genresSchema = z.array(z.object({ name: z.string().min(1) }));

const matchSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().min(1),
  original_title: z.string(),
  release_date: z.string().nullish(),
});
const movieResultsSchema = z.object({
  results: z.array(matchSchema),
  total_pages: z.number().int().nonnegative(),
});
const detailsSchema = matchSchema.extend({
  poster_path: z.unknown().optional(),
  runtime: z.number().nonnegative().nullish(),
  overview: z.string().nullish(),
  production_countries: z.array(z.object({ name: z.string() })),
  genres: genresSchema,
  credits: z.object({
    crew: z.array(z.object({ name: z.string(), job: z.string() })),
    cast: z.array(z.object({
      id: z.number(),
      name: z.string(),
      character: z.string(),
      order: z.number(),
    })),
  }),
  external_ids: z.object({
    wikidata_id: z.string().nullish(),
    imdb_id: z.string().nullish(),
  }),
});

function searchMetadata(data: { genres: { name: string }[]; credits: { cast: { name: string }[] } }): SearchMetadata {
  return {
    genres: [...new Set(data.genres.map(({ name }) => name))],
    castNames: [...new Set(data.credits.cast.map(({ name }) => name))],
  };
}

function tmdb<T>(path: string, schema: z.ZodType<T>, params: Record<string, string> = {}) {
  const token = process.env.TMDB_READ_ACCESS_TOKEN?.trim();
  if (!token) {
    throw new AppError(
      "Movie lookup needs a TMDB API Read Access Token. Add TMDB_READ_ACCESS_TOKEN to .env.local.",
      503,
    );
  }
  const url = new URL(`https://api.themoviedb.org/3/${path}`);
  url.search = new URLSearchParams({ language: "en-US", ...params }).toString();
  return fetchJson(url, schema, "TMDB", { Authorization: `Bearer ${token}` });
}

export async function searchMovies(title: string): Promise<MovieMatch[]> {
  const parsed = titleSchema.safeParse(title);
  if (!parsed.success) throw new AppError(parsed.error.issues[0].message, 400);
  const data = await tmdb("search/movie", movieResultsSchema, { query: parsed.data, include_adult: "false" });
  const normalizeTitle = (value: string) => value.normalize("NFKC").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/^the\s+/u, "").replace(/\bis\b/gu, " ").replace(/\s+/g, " ").trim();
  const normalized = normalizeTitle(parsed.data);
  const original = parsed.data.replace(/\s+/g, " ");
  const relaxed = original.replace(/^the\s+/iu, "").replace(/\bis\b/giu, " ").replace(/\s+/g, " ").trim();
  let results = data.results;
  if (relaxed !== original && normalized.split(" ").length >= 2 &&
    !results.some((movie) => [movie.title, movie.original_title].some((value) => normalizeTitle(value) === normalized))) {
    try {
      const retry = await tmdb("search/movie", movieResultsSchema, { query: relaxed, include_adult: "false" });
      const seen = new Set(results.map((movie) => movie.id));
      const similar = retry.results.filter((movie) =>
        !seen.has(movie.id) && [movie.title, movie.original_title].some((value) => normalizeTitle(value) === normalized),
      );
      results = [...similar, ...results];
    } catch (error) {
      unstable_rethrow(error);
      if (!results.length) throw error;
    }
  }
  return results.map((movie) => ({
    tmdbId: movie.id,
    title: movie.title,
    originalTitle: movie.original_title,
    year: releaseYear(movie.release_date),
  }));
}

export async function searchMoviesByPeople(
  people: string[],
  yearFrom?: number | null,
  yearTo?: number | null,
): Promise<MovieMatch[]> {
  const parsedPeople = z.array(z.string().trim().min(1).max(100)).min(1).max(5).safeParse(people);
  if (!parsedPeople.success || (yearFrom != null && (!Number.isInteger(yearFrom) || yearFrom < 1800 || yearFrom > 2100)) ||
    (yearTo != null && (!Number.isInteger(yearTo) || yearTo < 1800 || yearTo > 2100)) ||
    (yearFrom != null && yearTo != null && yearFrom > yearTo)) {
    throw new AppError("Supply valid cast names and an inclusive year range.", 400);
  }
  const personSchema = z.object({
    results: z.array(z.object({ id: z.number().int().positive(), name: z.string().min(1) })),
  });
  const normalize = (name: string) => name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const peopleResults = await Promise.all(parsedPeople.data.map((person) =>
    tmdb("search/person", personSchema, { query: person }),
  ));
  const personIds = peopleResults.map((data, index) => {
    const query = normalize(parsedPeople.data[index]);
    const match = data.results.find(({ name }) => normalize(name) === query) ?? data.results[0];
    return match?.id;
  });
  const resolvedPersonIds = personIds.filter((id): id is number => id !== undefined);
  if (resolvedPersonIds.length !== personIds.length) return [];

  const params: Record<string, string> = {
    include_adult: "false",
    with_people: [...new Set(resolvedPersonIds)].join(","),
  };
  if (yearFrom != null) params["primary_release_date.gte"] = `${yearFrom}-01-01`;
  if (yearTo != null) params["primary_release_date.lte"] = `${yearTo}-12-31`;
  const data = await tmdb("discover/movie", movieResultsSchema, params);
  return data.results.map((movie) => ({
    tmdbId: movie.id,
    title: movie.title,
    originalTitle: movie.original_title,
    year: releaseYear(movie.release_date),
  }));
}

export async function getMovie(tmdbId: number): Promise<Movie> {
  const data = await tmdb(`movie/${tmdbId}`, detailsSchema, {
    append_to_response: "credits,external_ids",
  });
  const cast = [...data.credits.cast].sort((a, b) => a.order - b.order);
  const seen = new Set<number>();
  const actors = cast.filter((actor) => {
    if (seen.has(actor.id)) return false;
    seen.add(actor.id);
    return true;
  }).slice(0, 5).map(({ name, character }) => ({ name, character }));
  const [awards, aiSummary] = await Promise.all([
    getAwards(tmdbId, data.external_ids.wikidata_id ?? null, data.external_ids.imdb_id ?? null),
    getPlotSummary({ tmdbId: data.id, title: data.title, year: releaseYear(data.release_date), overview: data.overview }),
  ]);
  return {
    tmdbId: data.id,
    title: data.title,
    originalTitle: data.original_title,
    year: releaseYear(data.release_date),
    posterPath: typeof data.poster_path === "string" && posterUrl(data.poster_path) ? data.poster_path : null,
    runtimeMinutes: data.runtime && data.runtime > 0 ? data.runtime : null,
    countries: [...new Set(data.production_countries.map(({ name }) => name))],
    directors: [...new Set(
      data.credits.crew.filter(({ job }) => job === "Director").map(({ name }) => name),
    )],
    actors,
    ...searchMetadata(data),
    ...concisePlot(data.overview),
    ...aiSummary,
    ...awards,
    sourceUrl: `https://www.themoviedb.org/movie/${data.id}`,
    fetchedAt: new Date().toISOString(),
  };
}

export async function getPosterPath(tmdbId: number): Promise<string | null> {
  const data = await tmdb(`movie/${tmdbId}`, z.object({ id: z.number().int().positive(), poster_path: z.unknown().optional() }));
  if (data.id !== tmdbId) throw new AppError("TMDB returned metadata for a different film.", 502);
  return typeof data.poster_path === "string" && posterUrl(data.poster_path) ? data.poster_path : null;
}

export async function getSearchMetadata(tmdbId: number): Promise<SearchMetadata> {
  const data = await tmdb(`movie/${tmdbId}`, z.object({
    id: z.number().int().positive(),
    genres: genresSchema,
    credits: z.object({ cast: z.array(z.object({ name: z.string().min(1) })) }),
  }), { append_to_response: "credits" });
  if (data.id !== tmdbId) throw new AppError("TMDB returned metadata for a different film.", 502);
  return searchMetadata(data);
}
