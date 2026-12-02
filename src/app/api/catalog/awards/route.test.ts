import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/catalog", () => ({ updateAwards: vi.fn() }));
import { POST } from "./route";
import { updateAwards } from "@/lib/catalog";
import { AppError } from "@/lib/errors";

function request(body: string, headers: Record<string, string> = {}) {
  return new Request("http://localhost:3000/api/catalog/awards", {
    method: "POST",
    headers: { Origin: "http://localhost:3000", "Content-Type": "application/json", ...headers },
    body,
  });
}

describe("awards-only update route", () => {
  beforeEach(() => vi.resetAllMocks());

  it("rejects foreign/missing origins, wrong content types, oversized/invalid JSON and forged records", async () => {
    expect((await POST(request('{"tmdbId":7}', { Origin: "https://other.example" }))).status).toBe(403);
    const missingOrigin = request('{"tmdbId":7}');
    missingOrigin.headers.delete("Origin");
    expect((await POST(missingOrigin)).status).toBe(403);
    expect((await POST(request('{"tmdbId":7}', { "Content-Type": "text/plain" }))).status).toBe(415);
    expect((await POST(request("x".repeat(1025)))).status).toBe(413);
    for (const body of ["{", "{}", '{"tmdbId":-1}', '{"tmdbId":7,"awardRecognition":{"records":[]}}']) {
      expect((await POST(request(body))).status).toBe(400);
    }
    expect(updateAwards).not.toHaveBeenCalled();
  });

  it("returns only server-updated data with no-store caching and preserves conflict errors", async () => {
    vi.mocked(updateAwards).mockRejectedValueOnce(new AppError("Refresh the catalog and try again.", 409));
    const conflict = await POST(request('{"tmdbId":7}'));
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ error: "Refresh the catalog and try again." });
    vi.mocked(updateAwards).mockResolvedValueOnce({ tmdbId: 7 } as Awaited<ReturnType<typeof updateAwards>>);
    const response = await POST(request('{"tmdbId":7}'));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ movie: { tmdbId: 7 } });
    expect(updateAwards).toHaveBeenLastCalledWith(7);
  });
});
