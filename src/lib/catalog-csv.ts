import { DVD_SCREEN_FORMAT_LABELS, FORMAT_LABELS } from "./formats";
import type { CatalogMovie } from "./types";

function csvCell(value: unknown): string {
  let text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  // Quoting alone does not stop spreadsheet applications from evaluating formulas.
  if (typeof value === "string" && (/^\s*[=+\-@]/u.test(text) || /^[\t\r\n]/u.test(text))) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function catalogCsv(movies: CatalogMovie[]): string {
  const headers = [
    "Catalog ID", "Library ID", "TMDB ID", "Title", "Original title", "Year",
    "Formats", "DVD presentation", "Runtime (minutes)", "Countries", "Directors",
    "Genres", "Cast names", "Actors (JSON)", "Plot", "Plot shortened",
    "AI plot summary", "AI summary version", "AI summary fallback", "Awards (JSON)",
    "Award recognition (JSON)", "Award warning", "Wikidata ID", "Source URL",
    "Poster path", "Fetched at", "Saved at", "Notes",
  ];
  const rows = movies.map((movie) => [
    movie.id, movie.libraryId, movie.tmdbId, movie.title, movie.originalTitle, movie.year,
    movie.formats?.map((format) => FORMAT_LABELS[format]).join("; "),
    movie.formats?.includes("dvd") && movie.dvdScreenFormat ? DVD_SCREEN_FORMAT_LABELS[movie.dvdScreenFormat] : null,
    movie.runtimeMinutes, movie.countries.join("; "), movie.directors.join("; "),
    movie.genres?.join("; "), movie.castNames?.join("; "), movie.actors, movie.plot, movie.plotShortened,
    movie.aiPlotSummary, movie.aiSummaryVersion, movie.aiSummaryFallback, movie.awards,
    movie.awardRecognition, movie.awardWarning, movie.wikidataId, movie.sourceUrl,
    movie.posterPath, movie.fetchedAt, movie.savedAt, movie.notes,
  ]);
  return "\uFEFF" + [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
