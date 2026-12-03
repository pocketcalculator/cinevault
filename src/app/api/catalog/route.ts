import { z } from "zod";
import { connection } from "next/server";
import { AppError, errorResponse, requireSameOrigin } from "@/lib/errors";
import { findCatalogMovie, listCatalog, saveMovie } from "@/lib/catalog";
import { getMovie } from "@/lib/movies";
import { dvdScreenFormatSchema, formatsSchema } from "@/lib/formats";

export async function GET() {
  await connection();
  try {
    return Response.json({ movies: await listCatalog() });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    if (!request.headers.get("content-type")?.startsWith("application/json")) {
      throw new AppError("Expected a JSON request.", 415);
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new AppError("Invalid JSON request.", 400);
    }
    const parsed = z.object({
      tmdbId: z.number().int().positive().max(2147483647),
      formats: formatsSchema,
      dvdScreenFormat: dvdScreenFormatSchema.nullable().optional(),
    }).strict().refine((value) => !value.dvdScreenFormat || value.formats.includes("dvd")).safeParse(body);
    if (!parsed.success) throw new AppError("Supply a valid film identifier and at least one format.", 400);
    const existing = await findCatalogMovie(parsed.data.tmdbId);
    if (existing && !parsed.data.formats.every((format) => existing.formats?.includes(format))) {
      throw new AppError("This film is already in your catalog. Update its formats in My catalog.", 409);
    }
    if (existing && parsed.data.dvdScreenFormat !== undefined &&
      (existing.dvdScreenFormat ?? null) !== parsed.data.dvdScreenFormat) {
      throw new AppError("This film is already in your catalog with different DVD screen details. Update its formats in My catalog.", 409);
    }
    const movie = existing ?? await saveMovie(await getMovie(parsed.data.tmdbId), parsed.data.formats, parsed.data.dvdScreenFormat);
    return Response.json({ movie }, { status: existing ? 200 : 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
