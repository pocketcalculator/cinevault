import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";

vi.mock("@/lib/catalog", () => ({ updateNotes: vi.fn() }));
import { POST } from "./route";
import { updateNotes } from "@/lib/catalog";

function request(body: string, headers: Record<string, string> = {}) {
  return new Request("http://localhost:3000/api/catalog/notes", {
    method: "POST",
    headers: { Origin: "http://localhost:3000", "Content-Type": "application/json", ...headers },
    body,
  });
}

describe("notes update route", () => {
  beforeEach(() => vi.resetAllMocks());

  it("rejects invalid notes, oversized requests, and requests from other origins", async () => {
    const valid = { tmdbId: 7, notes: "A note", expectedNotes: "" };
    expect((await POST(request(JSON.stringify(valid), { Origin: "https://other.example" }))).status).toBe(403);
    expect((await POST(request(JSON.stringify(valid), { "Content-Type": "text/plain" }))).status).toBe(415);
    expect((await POST(request("x".repeat(8193)))).status).toBe(413);
    for (const body of [
      "{", {}, { ...valid, notes: "x".repeat(501) }, { ...valid, notes: null },
      { ...valid, notes: { text: "Rich text" } }, { ...valid, notes: ["A note"] },
      { ...valid, expectedNotes: "x".repeat(501) }, { ...valid, expectedNotes: undefined },
      { ...valid, tmdbId: -1 }, { ...valid, title: "Forged title" },
    ]) {
      expect((await POST(request(typeof body === "string" ? body : JSON.stringify(body)))).status).toBe(400);
    }
    expect(updateNotes).not.toHaveBeenCalled();
  });

  it.each(["x".repeat(500), "First pressing.\n<b>Literal text, not formatting.</b>", ""])(
    "saves plain-text notes including the limit and clearing",
    async (notes) => {
      vi.mocked(updateNotes).mockResolvedValueOnce({ tmdbId: 7, notes } as Awaited<ReturnType<typeof updateNotes>>);
      const response = await POST(request(JSON.stringify({ tmdbId: 7, notes, expectedNotes: "Previous note" })));
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(await response.json()).toEqual({ movie: { tmdbId: 7, notes } });
      expect(updateNotes).toHaveBeenCalledExactlyOnceWith(7, notes, "Previous note");
    },
  );

  it("reports conflicting edits without claiming the notes were saved", async () => {
    vi.mocked(updateNotes).mockRejectedValueOnce(new AppError("Notes changed elsewhere.", 409));
    const response = await POST(request(JSON.stringify({ tmdbId: 7, notes: "My edit", expectedNotes: "" })));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "Notes changed elsewhere." });
  });
});
