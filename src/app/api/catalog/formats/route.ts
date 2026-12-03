import { z } from "zod";
import { updateFormats } from "@/lib/catalog";
import { AppError, errorResponse, requireSameOrigin } from "@/lib/errors";
import { dvdScreenFormatSchema, formatsSchema } from "@/lib/formats";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      throw new AppError("Expected a JSON format-update request.", 415);
    }
    const reader = request.body?.getReader();
    if (!reader) throw new AppError("Supply a format-update request.", 400);
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 1024) {
          await reader.cancel();
          throw new AppError("Format-update requests must be 1 KB or smaller.", 413);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new AppError("Invalid JSON request.", 400);
    }
    const parsed = z.object({
      tmdbId: z.number().int().positive().max(2147483647),
      formats: formatsSchema,
      expectedFormats: formatsSchema.nullable(),
      dvdScreenFormat: dvdScreenFormatSchema.nullable().optional(),
      expectedDvdScreenFormat: dvdScreenFormatSchema.nullable().optional(),
    }).strict()
      .refine((value) => !value.dvdScreenFormat || value.formats.includes("dvd"))
      .refine((value) => (value.dvdScreenFormat === undefined) === (value.expectedDvdScreenFormat === undefined))
      .safeParse(body);
    if (!parsed.success) throw new AppError("Supply a valid saved film and formats.", 400);
    const data = parsed.data;
    return Response.json({ movie: await updateFormats(data.tmdbId, data.formats, data.expectedFormats,
      data.dvdScreenFormat === undefined ? undefined : { value: data.dvdScreenFormat, expected: data.expectedDvdScreenFormat ?? null }) }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
