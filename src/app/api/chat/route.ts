import { chatRequestSchema, handleChat } from "@/lib/chat";
import { AppError, errorResponse, requireSameOrigin } from "@/lib/errors";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request, "Chat requests must come from this app.");
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      throw new AppError("Expected a JSON chat request.", 415);
    }
    const reader = request.body?.getReader();
    if (!reader) throw new AppError("Supply a chat request.", 400);
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 8192) {
          await reader.cancel();
          throw new AppError("Chat requests must be 8 KB or smaller.", 413);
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
      throw new AppError("Invalid JSON chat request.", 400);
    }
    const parsed = chatRequestSchema.safeParse(body);
    if (!parsed.success) throw new AppError("Supply a valid chat message or action.", 400);
    return Response.json(await handleChat(parsed.data), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
