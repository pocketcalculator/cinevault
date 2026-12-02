import "server-only";
import { CosmosClient, type Container, type PatchOperation } from "@azure/cosmos";
import { AppError } from "./errors";
import { getSearchMetadata } from "./movies";
import { needsSearchMetadata } from "./catalog-filters";
import { getAwards, preserveAwardWins } from "./awards";
import type { CatalogMovie, Movie } from "./types";
import type { Format } from "./formats";

const libraryId = "default";
let container: Container | undefined;

function catalogContainer() {
  if (container) return container;
  const endpoint = process.env.COSMOS_ENDPOINT;
  const key = process.env.COSMOS_KEY;
  if (!endpoint || !key) {
    throw new AppError(
      "Catalog storage is not configured. Set COSMOS_ENDPOINT and COSMOS_KEY in .env.local.",
      503,
    );
  }
  const client = new CosmosClient({ endpoint, key });
  container = client
    .database(process.env.COSMOS_DATABASE || "cinevault")
    .container(process.env.COSMOS_CONTAINER || "movies");
  return container;
}

function isCode(error: unknown, code: number) {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

export async function listCatalog(): Promise<CatalogMovie[]> {
  const { resources } = await catalogContainer().items.query<CatalogMovie>(
    {
      query: "SELECT * FROM c WHERE c.libraryId = @libraryId ORDER BY c.savedAt DESC",
      parameters: [{ name: "@libraryId", value: libraryId }],
    },
    { partitionKey: libraryId },
  ).fetchAll();
  return resources;
}

export async function findCatalogMovie(tmdbId: number): Promise<CatalogMovie | null> {
  try {
    const { resource } = await catalogContainer()
      .item(`tmdb-${tmdbId}`, libraryId).read<CatalogMovie>();
    return resource ?? null;
  } catch (error) {
    if (isCode(error, 404)) return null;
    throw error;
  }
}

export async function saveMovie(movie: Movie, formats: Format[]): Promise<CatalogMovie> {
  const document: CatalogMovie = {
    ...movie,
    formats,
    id: `tmdb-${movie.tmdbId}`,
    libraryId,
    savedAt: new Date().toISOString(),
  };
  try {
    const { resource } = await catalogContainer().items.create<CatalogMovie>(document);
    if (!resource) throw new AppError("The database did not confirm the saved film.");
    return resource;
  } catch (error) {
    if (isCode(error, 409)) {
      const existing = await findCatalogMovie(movie.tmdbId);
      if (existing && formats.every((format) => existing.formats?.includes(format))) return existing;
      if (existing) throw new AppError("This film is already in your catalog. Update its formats in My catalog.", 409);
    }
    throw error;
  }
}

export async function updateFormats(tmdbId: number, formats: Format[], expectedFormats: Format[] | null): Promise<CatalogMovie> {
  try {
    const item = catalogContainer().item(`tmdb-${tmdbId}`, libraryId);
    const { resource: existing } = await item.read<CatalogMovie>();
    if (!existing) throw new AppError("This film is no longer in your catalog.", 404);
    const current = existing.formats ?? null;
    if (JSON.stringify(current) !== JSON.stringify(expectedFormats)) {
      throw new AppError("The film's formats changed. Refresh the catalog and try again.", 409);
    }
    if (!existing._etag) throw new AppError("The database did not provide an update version.", 502);
    const { resource } = await item.patch<CatalogMovie>({
      operations: [{ op: "add", path: "/formats", value: formats }],
      condition: `FROM c WHERE c._etag = ${JSON.stringify(existing._etag)}`,
    });
    if (!resource) throw new AppError("The database did not confirm the format update.");
    return resource;
  } catch (error) {
    if (isCode(error, 404)) throw new AppError("This film is no longer in your catalog.", 404);
    if (isCode(error, 412)) throw new AppError("This film changed while its formats were updated. Refresh the catalog and try again.", 409);
    throw error;
  }
}

export async function deleteMovie(tmdbId: number) {
  try {
    await catalogContainer().item(`tmdb-${tmdbId}`, libraryId).delete();
  } catch (error) {
    if (isCode(error, 404)) {
      throw new AppError("This film is no longer in your catalog.", 404);
    }
    throw error;
  }
}

export async function updateSearchMetadata(tmdbId: number): Promise<CatalogMovie> {
  try {
    const item = catalogContainer().item(`tmdb-${tmdbId}`, libraryId);
    const { resource: existing } = await item.read<CatalogMovie>();
    if (!existing) throw new AppError("This film is no longer in your catalog.", 404);
    if (!needsSearchMetadata(existing)) return existing;
    const metadata = await getSearchMetadata(tmdbId);
    const operations: PatchOperation[] = [];
    if (!Array.isArray(existing.genres)) operations.push({ op: "add", path: "/genres", value: metadata.genres });
    if (!Array.isArray(existing.castNames)) operations.push({ op: "add", path: "/castNames", value: metadata.castNames });
    const { resource } = await item.patch<CatalogMovie>({
      operations,
      condition: `FROM c WHERE ${operations.map((operation) =>
        operation.path === "/genres" ? "NOT IS_ARRAY(c.genres)" : "NOT IS_ARRAY(c.castNames)",
      ).join(" AND ")}`,
    });
    if (!resource) throw new AppError("The database did not confirm the metadata update.");
    return resource;
  } catch (error) {
    if (isCode(error, 404)) throw new AppError("This film is no longer in your catalog.", 404);
    if (isCode(error, 412)) throw new AppError("This film changed while its metadata was loading. Refresh the catalog and try again.", 409);
    throw error;
  }

}

export async function updateAwards(tmdbId: number): Promise<CatalogMovie> {
  try {
    const item = catalogContainer().item(`tmdb-${tmdbId}`, libraryId);
    const { resource: existing } = await item.read<CatalogMovie>();
    if (!existing) throw new AppError("This film is no longer in your catalog.", 404);
    if (!existing._etag) throw new AppError("The database did not provide an awards-update version.", 502);
    const latest = await getAwards(tmdbId, existing.wikidataId, null, true);
    if (!latest.awardRecognition.complete) {
      throw new AppError("Award coverage is unavailable or could not be fully read. Your saved awards were not changed. Try again later.", 502);
    }
    const recognition = { ...latest.awardRecognition, records: [...latest.awardRecognition.records] };
    // Missing source statements do not invalidate previously verified positive evidence.
    for (const previous of existing.awardRecognition?.records ?? []) {
      if (!recognition.records.some((record) => record.body === previous.body &&
        record.category === previous.category && record.outcome === previous.outcome &&
        record.recipient === previous.recipient &&
        (record.year === previous.year || record.year === null || previous.year === null))) {
        recognition.records.push(previous);
      }
    }
    preserveAwardWins(recognition, existing.awards, existing.wikidataId);
    const awards = latest.awards.map((award) => existing.awards.some((old) =>
      old.id === award.id && old.status === "won",
    ) ? { ...award, status: "won" as const } : award);
    const { resource } = await item.patch<CatalogMovie>({
      operations: [
        { op: "add", path: "/awards", value: awards },
        { op: "add", path: "/awardRecognition", value: recognition },
        { op: "add", path: "/awardWarning", value: latest.awardWarning },
        { op: "add", path: "/wikidataId", value: latest.wikidataId },
      ],
      condition: `FROM c WHERE c._etag = ${JSON.stringify(existing._etag)}`,
    });
    if (!resource) throw new AppError("The database did not confirm the awards update.");
    return resource;
  } catch (error) {
    if (isCode(error, 404)) throw new AppError("This film is no longer in your catalog.", 404);
    if (isCode(error, 412)) throw new AppError("This film changed while its awards were loading. Refresh the catalog and try again.", 409);
    throw error;
  }
}
