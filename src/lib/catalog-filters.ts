import { z } from "zod";
import { AWARDS, AWARD_BODIES, type CatalogMovie, type Movie } from "./types";

export function normalizeCatalogText(text: string) {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const textFilter = z.string().trim().min(1).max(200)
  .refine((value) => !/[\u0000-\u001f\u007f]/u.test(value) && Boolean(normalizeCatalogText(value)), {
    message: "Filter text must contain letters or numbers and no control characters.",
  }).nullish();
const yearFilter = z.number().int().min(1800).max(2200).nullish();
export const catalogFiltersSchema = z.object({
  title: textFilter,
  genre: textFilter,
  actor: textFilter,
  director: textFilter,
  yearFrom: yearFilter,
  yearTo: yearFilter,
  awardId: z.enum(AWARDS.map((award) => award.id)).nullish(),
  awardBody: z.enum(AWARD_BODIES.map((body) => body.id)).nullish(),
  awardStatus: z.enum(["won", "nominated", "recognized", "not-recorded", "unavailable"]).nullish(),
}).strict().refine((filters) => filters.yearFrom == null || filters.yearTo == null || filters.yearFrom <= filters.yearTo, {
  message: "The starting year must not be later than the ending year.",
});
export type CatalogFilters = z.infer<typeof catalogFiltersSchema>;
export type CatalogSearchInfo = { total: number; unknownCount: number };

export function needsSearchMetadata(movie: Movie) {
  return !Array.isArray(movie.genres) || !Array.isArray(movie.castNames);
}

function genreName(text: string) {
  const normalized = normalizeCatalogText(text);
  return ["sci fi", "scifi"].includes(normalized) ? "science fiction" : normalized;
}

function namesMatch(names: string[] | undefined, query: string): boolean | undefined {
  if (!names?.length) return undefined;
  return names.some((name) => normalizeCatalogText(name).includes(normalizeCatalogText(query)));
}

function awardsMatch(movie: Movie, filters: CatalogFilters): boolean | undefined {
  const status = filters.awardStatus ?? "won";
  if (!movie.awardRecognition && !filters.awardBody && filters.awardId &&
    status !== "nominated" && status !== "recognized") {
    const award = movie.awards.find((award) => award.id === filters.awardId);
    return award?.status === status ? true : !award || award.status === "unavailable" ? undefined : false;
  }
  const records = (movie.awardRecognition?.records ?? []).filter((record) =>
    (!filters.awardBody || record.body === filters.awardBody) &&
    (!filters.awardId || record.legacyAwardId === filters.awardId),
  );
  const legacyWin = movie.awards.some((award) => award.status === "won" &&
    (!filters.awardId || award.id === filters.awardId) &&
    (!filters.awardBody || AWARDS.findIndex((entry) => entry.id === award.id) ===
      AWARD_BODIES.findIndex((body) => body.id === filters.awardBody)));
  if (status === "unavailable") return !movie.awardRecognition?.complete || Boolean(movie.awardRecognition.aiExtractionVersion);
  const won = legacyWin || records.some((record) => record.outcome === "won");
  if (status === "won" && won) return true;
  if (status === "recognized" && (won || records.length > 0)) return true;
  if (status === "nominated" && records.some((record) => record.outcome === "nominated")) return true;
  if (status === "not-recorded" && won) return false;
  // AI omissions cannot establish negatives, even when all supplied candidates were processed.
  return movie.awardRecognition?.complete && !movie.awardRecognition.aiExtractionVersion ? status === "not-recorded" : undefined;
}

export function filterCatalog(catalog: CatalogMovie[], filters: CatalogFilters) {
  const movies: CatalogMovie[] = [];
  let unknownCount = 0;
  for (const movie of catalog) {
    const checks: (boolean | undefined)[] = [];
    if (filters.title) checks.push(namesMatch([movie.title, movie.originalTitle], filters.title));
    const genre = filters.genre;
    if (genre) {
      checks.push(movie.genres?.length ? movie.genres.some((name) => genreName(name) === genreName(genre)) : undefined);
    }
    if (filters.actor) {
      const topBilledMatch = namesMatch(movie.actors.map((actor) => actor.name), filters.actor);
      checks.push(topBilledMatch === true ? true : namesMatch(movie.castNames, filters.actor));
    }
    if (filters.director) checks.push(namesMatch(movie.directors, filters.director));
    if (filters.yearFrom != null) checks.push(movie.year == null ? undefined : movie.year >= filters.yearFrom);
    if (filters.yearTo != null) checks.push(movie.year == null ? undefined : movie.year <= filters.yearTo);
    if (filters.awardId || filters.awardBody || filters.awardStatus) checks.push(awardsMatch(movie, filters));
    // Unknown fields cannot prove a match or a rejection, unless another filter already rules the film out.
    if (checks.some((check) => check === false)) continue;
    if (checks.some((check) => check === undefined)) unknownCount++;
    else movies.push(movie);
  }
  return { movies, total: movies.length, unknownCount };
}

export function incompleteSearchWarning(count: number) {
  return `${count} additional film${count === 1 ? "" : "s"} could not be fully evaluated because required metadata is missing or unverified. Results may be incomplete. In My catalog, clear filters and expand older entries to select Update searchable metadata for missing genres or cast. Unavailable source data and unverified saved awards may remain unknown.`;
}
