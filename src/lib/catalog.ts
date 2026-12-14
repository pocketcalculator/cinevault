import "server-only";
import { randomUUID } from "node:crypto";
import { MongoClient, MongoServerError, type Collection, type Filter, type WithId } from "mongodb";
import { AppError } from "./errors";
import { getSearchMetadata } from "./movies";
import { needsSearchMetadata } from "./catalog-filters";
import { getAwards, preserveAwardWins } from "./awards";
import type { CatalogMovie, Movie } from "./types";
import type { DvdScreenFormat, Format } from "./formats";

type StoredMovie = CatalogMovie & { _revision: string };
const libraryId = "default";
const globalMongo = globalThis as typeof globalThis & {
  cineVaultMongo?: { key: string; collection: Promise<Collection<StoredMovie>> };
};

function catalogCollection(): Promise<Collection<StoredMovie>> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new AppError("Catalog storage is not configured. Set MONGODB_URI in .env.local.", 503);
  }
  const database = process.env.MONGODB_DATABASE || "cinevault";
  const collectionName = process.env.MONGODB_COLLECTION || "movies";
  const key = JSON.stringify([uri, database, collectionName]);
  if (globalMongo.cineVaultMongo?.key === key) return globalMongo.cineVaultMongo.collection;

  const client = new MongoClient(uri);
  const collection = (async () => {
    await client.connect();
    const movies = client.db(database).collection<StoredMovie>(collectionName);
    await movies.createIndex({ libraryId: 1, id: 1 }, { unique: true });
    return movies;
  })().catch(async (error: unknown) => {
    if (globalMongo.cineVaultMongo?.collection === collection) delete globalMongo.cineVaultMongo;
    await client.close();
    throw error;
  });
  globalMongo.cineVaultMongo = { key, collection };
  return collection;
}

function movieKey(tmdbId: number) {
  return { id: `tmdb-${tmdbId}`, libraryId };
}

function publicMovie(movie: WithId<StoredMovie>): CatalogMovie {
  const { _id, _revision, ...catalogMovie } = movie;
  void _id;
  void _revision;
  return catalogMovie;
}

async function updateConflict(collection: Collection<StoredMovie>, tmdbId: number, message: string): Promise<never> {
  if (!await collection.findOne(movieKey(tmdbId))) {
    throw new AppError("This film is no longer in your catalog.", 404);
  }
  throw new AppError(message, 409);
}

export async function listCatalog(): Promise<CatalogMovie[]> {
  const collection = await catalogCollection();
  const movies = await collection.find({ libraryId }).sort({ savedAt: -1 }).toArray();
  return movies.map(publicMovie);
}

export async function findCatalogMovie(tmdbId: number): Promise<CatalogMovie | null> {
  const movie = await (await catalogCollection()).findOne(movieKey(tmdbId));
  return movie ? publicMovie(movie) : null;
}

export async function saveMovie(movie: Movie, formats: Format[], dvdScreenFormat?: DvdScreenFormat | null): Promise<CatalogMovie> {
  if (dvdScreenFormat && !formats.includes("dvd")) throw new AppError("DVD screen format requires DVD.", 400);
  const document: StoredMovie = {
    ...movie,
    formats,
    dvdScreenFormat: dvdScreenFormat ?? null,
    ...movieKey(movie.tmdbId),
    savedAt: new Date().toISOString(),
    _revision: randomUUID(),
  };
  const collection = await catalogCollection();
  try {
    const result = await collection.insertOne(document);
    if (!result.acknowledged) throw new AppError("The database did not confirm the saved film.");
    return publicMovie({ ...document, _id: result.insertedId });
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) {
      const existing = await findCatalogMovie(movie.tmdbId);
      if (existing && formats.every((format) => existing.formats?.includes(format)) &&
        (dvdScreenFormat === undefined || (existing.dvdScreenFormat ?? null) === dvdScreenFormat)) return existing;
      if (existing) throw new AppError("This film is already in your catalog. Update its formats in My catalog.", 409);
    }
    throw error;
  }
}

export async function importCatalog(movies: CatalogMovie[]): Promise<{ imported: number; skipped: number }> {
  const collection = await catalogCollection();
  let imported = 0;
  let skipped = 0;
  try {
    for (const movie of movies) {
      try {
        const result = await collection.insertOne({
          ...movie, ...movieKey(movie.tmdbId), _revision: randomUUID(),
        });
        if (!result.acknowledged) throw new Error("Unacknowledged insert");
        imported++;
      } catch (error) {
        if (error instanceof MongoServerError && error.code === 11000 && await collection.findOne(movieKey(movie.tmdbId))) {
          skipped++;
        } else {
          throw error;
        }
      }
    }
  } catch {
    throw new AppError("The import could not be completed. Some films may have been imported; refresh your catalog before retrying.", 500);
  }
  return { imported, skipped };
}

export async function updateFormats(
  tmdbId: number, formats: Format[], expectedFormats: Format[] | null,
  screenUpdate?: { value: DvdScreenFormat | null; expected: DvdScreenFormat | null },
): Promise<CatalogMovie> {
  if (screenUpdate?.value && !formats.includes("dvd")) throw new AppError("DVD screen format requires DVD.", 400);
  const collection = await catalogCollection();
  const existing = await collection.findOne(movieKey(tmdbId));
  if (!existing) throw new AppError("This film is no longer in your catalog.", 404);
  if (JSON.stringify(existing.formats ?? null) !== JSON.stringify(expectedFormats)) {
    throw new AppError("The film's formats changed. Refresh the catalog and try again.", 409);
  }
  if (screenUpdate && (existing.dvdScreenFormat ?? null) !== screenUpdate.expected) {
    throw new AppError("The DVD screen format changed. Refresh the catalog and try again.", 409);
  }
  const dvdScreenFormat = formats.includes("dvd")
    ? screenUpdate ? screenUpdate.value : existing.dvdScreenFormat ?? null
    : null;
  const updated = await collection.findOneAndUpdate(
    { ...movieKey(tmdbId), _revision: existing._revision },
    { $set: { formats, dvdScreenFormat, _revision: randomUUID() } },
    { returnDocument: "after" },
  );
  if (!updated) return updateConflict(collection, tmdbId, "This film changed while its formats were updated. Refresh the catalog and try again.");
  return publicMovie(updated);
}

export async function deleteMovie(tmdbId: number) {
  const result = await (await catalogCollection()).deleteOne(movieKey(tmdbId));
  if (!result.deletedCount) throw new AppError("This film is no longer in your catalog.", 404);
}

export async function updateNotes(tmdbId: number, notes: string, expectedNotes: string): Promise<CatalogMovie> {
  const collection = await catalogCollection();
  const existing = await collection.findOne(movieKey(tmdbId));
  if (!existing) throw new AppError("This film is no longer in your catalog.", 404);
  if ((existing.notes ?? "") !== expectedNotes) {
    throw new AppError("The film's notes changed. Refresh the catalog and try again.", 409);
  }
  const updated = await collection.findOneAndUpdate(
    { ...movieKey(tmdbId), _revision: existing._revision },
    { $set: { notes, _revision: randomUUID() } },
    { returnDocument: "after" },
  );
  if (!updated) return updateConflict(collection, tmdbId, "This film changed while its notes were updated. Refresh the catalog and try again.");
  return publicMovie(updated);
}

export async function updateSearchMetadata(tmdbId: number): Promise<CatalogMovie> {
  const collection = await catalogCollection();
  const existing = await collection.findOne(movieKey(tmdbId));
  if (!existing) throw new AppError("This film is no longer in your catalog.", 404);
  if (!needsSearchMetadata(existing)) return publicMovie(existing);
  const metadata = await getSearchMetadata(tmdbId);
  const filter: Filter<StoredMovie> = movieKey(tmdbId);
  const fields: Partial<StoredMovie> = { _revision: randomUUID() };
  if (!Array.isArray(existing.genres)) {
    filter.genres = { $not: { $type: "array" } };
    fields.genres = metadata.genres;
  }
  if (!Array.isArray(existing.castNames)) {
    filter.castNames = { $not: { $type: "array" } };
    fields.castNames = metadata.castNames;
  }
  const updated = await collection.findOneAndUpdate(filter, { $set: fields }, { returnDocument: "after" });
  if (!updated) return updateConflict(collection, tmdbId, "This film changed while its metadata was loading. Refresh the catalog and try again.");
  return publicMovie(updated);
}

export async function updateAwards(tmdbId: number): Promise<CatalogMovie> {
  const collection = await catalogCollection();
  const existing = await collection.findOne(movieKey(tmdbId));
  if (!existing) throw new AppError("This film is no longer in your catalog.", 404);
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
  const updated = await collection.findOneAndUpdate(
    { ...movieKey(tmdbId), _revision: existing._revision },
    { $set: {
      awards, awardRecognition: recognition, awardWarning: latest.awardWarning,
      wikidataId: latest.wikidataId, _revision: randomUUID(),
    } },
    { returnDocument: "after" },
  );
  if (!updated) return updateConflict(collection, tmdbId, "This film changed while its awards were loading. Refresh the catalog and try again.");
  return publicMovie(updated);
}
