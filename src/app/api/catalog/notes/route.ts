import { z } from "zod";
import { updateNotes } from "@/lib/catalog";
import { AppError, errorResponse, requireSameOrigin } from "@/lib/errors";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      throw new AppError("Expected a JSON notes-update request.", 415);
    }
    const reader = request.body?.getReader();
    if (!reader) throw new AppError("Supply a notes-update request.", 400);
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 8192) {
          await reader.cancel();
          throw new AppError("Notes-update requests must be 8 KB or smaller.", 413);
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
      notes: z.string().max(500),
      expectedNotes: z.string().max(500),
    }).strict().safeParse(body);
    if (!parsed.success) throw new AppError("Supply a valid saved film and plain-text notes of no more than 500 characters.", 400);
    const { tmdbId, notes, expectedNotes } = parsed.data;
    return Response.json({ movie: await updateNotes(tmdbId, notes, expectedNotes) }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
