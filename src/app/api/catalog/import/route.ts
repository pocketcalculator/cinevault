import { importCatalog, listCatalog } from "@/lib/catalog";
import { MAX_IMPORT_BYTES, parseCatalogCsv } from "@/lib/catalog-import";
import { AppError, errorResponse, requireSameOrigin } from "@/lib/errors";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "text/csv") {
      throw new AppError("Choose a CSV file to import.", 415);
    }
    const reader = request.body?.getReader();
    if (!reader) throw new AppError("Choose a CSV file to import.", 400);
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_IMPORT_BYTES) {
          await reader.cancel();
          throw new AppError("CSV files must be 5 MB or smaller.", 413);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    let csv: string;
    try {
      csv = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    } catch {
      throw new AppError("The CSV must be UTF-8 encoded.", 400);
    }
    const { movies, errors } = parseCatalogCsv(csv);
    const headers = { "Cache-Control": "no-store" };
    if (errors.length) return Response.json({ valid: false, errors }, { headers });
    if (new URL(request.url).searchParams.get("confirm") === "1") {
      return Response.json({ valid: true, ...await importCatalog(movies) }, { headers });
    }
    const existing = new Set((await listCatalog()).map((movie) => movie.tmdbId));
    const skipped = movies.filter((movie) => existing.has(movie.tmdbId)).length;
    return Response.json({ valid: true, total: movies.length, toImport: movies.length - skipped, skipped }, { headers });
  } catch (error) {
    return errorResponse(error);
  }
}
