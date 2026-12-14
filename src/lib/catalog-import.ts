import { parse } from "csv-parse/sync";
import { z } from "zod";
import { AWARD_BODIES, type CatalogMovie } from "./types";
import { DVD_SCREEN_FORMAT_LABELS, FORMAT_LABELS, type DvdScreenFormat, type Format } from "./formats";
import { posterUrl } from "./film";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_ROWS = 5000;
const requiredHeaders = [
  "Catalog ID", "Library ID", "TMDB ID", "Title", "Original title", "Year",
  "Formats", "DVD presentation", "Runtime (minutes)", "Countries", "Directors",
  "Genres", "Cast names", "Actors (JSON)", "Plot", "Plot shortened",
  "AI plot summary", "AI summary version", "AI summary fallback", "Awards (JSON)",
  "Award recognition (JSON)", "Award warning", "Wikidata ID", "Source URL",
  "Poster path", "Fetched at", "Saved at",
];

const safeUrl = z.string().url().refine((value) => {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}, "Must be an HTTP(S) URL");
const date = z.string().min(1).refine((value) => Number.isFinite(Date.parse(value)), "Invalid date");
const award = z.object({
  id: z.string().min(1), name: z.string().min(1), status: z.enum(["won", "not-recorded", "unavailable"]),
});
const recognition = z.object({
  version: z.literal(1), checkedAt: date, complete: z.boolean(),
  records: z.array(z.object({
    body: z.enum(AWARD_BODIES.map((body) => body.id)),
    category: z.string().min(1), outcome: z.enum(["won", "nominated"]),
    year: z.number().int().nullable(), recipient: z.string().nullable(), sourceUrl: safeUrl,
    legacyAwardId: z.string().optional(), evidence: z.string().optional(),
  })),
  aiExtractionVersion: z.number().int().optional(),
});
const movieSchema = z.object({
  tmdbId: z.number().int().positive().max(2147483647),
  title: z.string().refine((value) => Boolean(value.trim()), "Title is required"),
  originalTitle: z.string(),
  year: z.number().int().min(0).max(9999).nullable(),
  formats: z.array(z.enum(["dvd", "bluray", "vhs", "digital"])).refine((values) => new Set(values).size === values.length, "Duplicate format").optional(),
  dvdScreenFormat: z.enum(["widescreen", "fullscreen", "both"]).nullable(),
  runtimeMinutes: z.number().nonnegative().nullable(),
  countries: z.array(z.string()), directors: z.array(z.string()),
  genres: z.array(z.string()).optional(), castNames: z.array(z.string()).optional(),
  actors: z.array(z.object({ name: z.string(), character: z.string() })),
  plot: z.string().nullable(), plotShortened: z.boolean(),
  aiPlotSummary: z.string().optional(), aiSummaryVersion: z.number().int().nonnegative().optional(),
  aiSummaryFallback: z.boolean().optional(), awards: z.array(award),
  awardRecognition: recognition.optional(), awardWarning: z.string().nullable(),
  wikidataId: z.string().regex(/^Q\d+$/u).nullable(), sourceUrl: safeUrl,
  posterPath: z.string().refine((path) => Boolean(posterUrl(path)), "Invalid poster path").nullable(),
  fetchedAt: date, savedAt: date, notes: z.string().max(500).optional(),
}).refine((movie) => !movie.dvdScreenFormat || movie.formats?.includes("dvd"), {
  path: ["dvdScreenFormat"], message: "DVD presentation requires DVD format",
});

function unescapeCell(value: string) {
  return value.startsWith("'") && (/^\s*[=+\-@]/u.test(value.slice(1)) || /^[\t\r\n]/u.test(value.slice(1)))
    ? value.slice(1) : value;
}

function numberCell(value: string, field: string, decimal = false): number | null {
  if (!value) return null;
  if (!(decimal ? /^\d+(?:\.\d+)?$/u : /^\d+$/u).test(value)) {
    throw new Error(`${field}: expected ${decimal ? "a nonnegative number" : "a whole number"}`);
  }
  return Number(value);
}

function booleanCell(value: string, field: string, optional = false): boolean | undefined {
  if (!value && optional) return undefined;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`${field}: expected true or false`);
}

function jsonCell(value: string, field: string, optional = false): unknown {
  if (!value && optional) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    throw new Error(`${field}: invalid JSON`);
  }
}

function listCell(value: string) {
  return value ? value.split("; ").map((item) => item.trim()).filter(Boolean) : [];
}

function labelValue<T extends string>(value: string, labels: Record<T, string>, field: string): T {
  const found = (Object.entries(labels) as [T, string][]).find(([, label]) => label === value);
  if (!found) throw new Error(`${field}: unrecognized value`);
  return found[0];
}

function movieFromRow(row: Record<string, string>): CatalogMovie {
  const get = (name: string) => unescapeCell(row[name] ?? "");
  const tmdbId = numberCell(get("TMDB ID"), "TMDB ID");
  if (row["Catalog ID"] !== `tmdb-${tmdbId}` || !row["Library ID"]) throw new Error("Catalog ID or Library ID is invalid");
  const formatValues = listCell(get("Formats")).map((format) => labelValue(format, FORMAT_LABELS, "Formats")) as Format[];
  const screen = get("DVD presentation");
  const result = movieSchema.safeParse({
    tmdbId, title: get("Title"), originalTitle: get("Original title"),
    year: numberCell(get("Year"), "Year"),
    formats: formatValues.length ? formatValues : undefined,
    dvdScreenFormat: screen ? labelValue(screen, DVD_SCREEN_FORMAT_LABELS, "DVD presentation") as DvdScreenFormat : null,
    runtimeMinutes: numberCell(get("Runtime (minutes)"), "Runtime (minutes)", true),
    countries: listCell(get("Countries")), directors: listCell(get("Directors")),
    genres: get("Genres") ? listCell(get("Genres")) : undefined,
    castNames: get("Cast names") ? listCell(get("Cast names")) : undefined,
    actors: jsonCell(get("Actors (JSON)"), "Actors (JSON)"),
    plot: get("Plot") || null, plotShortened: booleanCell(get("Plot shortened"), "Plot shortened"),
    aiPlotSummary: get("AI plot summary") || undefined,
    aiSummaryVersion: numberCell(get("AI summary version"), "AI summary version") ?? undefined,
    aiSummaryFallback: booleanCell(get("AI summary fallback"), "AI summary fallback", true),
    awards: jsonCell(get("Awards (JSON)"), "Awards (JSON)"),
    awardRecognition: jsonCell(get("Award recognition (JSON)"), "Award recognition (JSON)", true),
    awardWarning: get("Award warning") || null, wikidataId: get("Wikidata ID") || null,
    sourceUrl: get("Source URL"), posterPath: get("Poster path") || null,
    fetchedAt: get("Fetched at"), savedAt: get("Saved at"),
    notes: row.Notes === undefined ? undefined : get("Notes"),
  });
  if (!result.success) {
    throw new Error(result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "));
  }
  const defined = Object.fromEntries(Object.entries(result.data).filter(([, value]) => value !== undefined));
  return { ...defined, id: `tmdb-${result.data.tmdbId}`, libraryId: "default" } as CatalogMovie;
}

export type CatalogImportResult = { movies: CatalogMovie[]; errors: string[] };

export function parseCatalogCsv(csv: string): CatalogImportResult {
  let rows: string[][];
  try {
    rows = parse(csv, { bom: true, skip_empty_lines: true });
  } catch {
    return { movies: [], errors: ["The file is not valid CSV. Check its quoting and column counts."] };
  }
  const headers = rows.shift();
  if (!headers || new Set(headers).size !== headers.length ||
    requiredHeaders.some((header) => !headers.includes(header)) ||
    headers.some((header) => !requiredHeaders.includes(header) && header !== "Notes")) {
    return { movies: [], errors: ["The CSV must have the CineVault export columns, with an optional Notes column."] };
  }
  if (rows.length > MAX_IMPORT_ROWS) return { movies: [], errors: [`Import files may contain at most ${MAX_IMPORT_ROWS} films.`] };
  const movies: CatalogMovie[] = [];
  const errors: string[] = [];
  let errorCount = 0;
  const seen = new Set<number>();
  rows.forEach((values, index) => {
    try {
      const movie = movieFromRow(Object.fromEntries(headers.map((header, i) => [header, values[i]])));
      if (seen.has(movie.tmdbId)) throw new Error(`TMDB ID ${movie.tmdbId} appears more than once in the file`);
      seen.add(movie.tmdbId);
      movies.push(movie);
    } catch (error) {
      errorCount++;
      if (errors.length < 50) errors.push(`Row ${index + 2}: ${error instanceof Error ? error.message : "Invalid film"}`);
    }
  });
  if (errorCount > errors.length) errors.push(`${errorCount - errors.length} additional rows have errors.`);
  return { movies: errors.length ? [] : movies, errors };
}
