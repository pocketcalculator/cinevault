import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/catalog", () => ({ updateFormats: vi.fn() }));
import { POST } from "./route";
import { updateFormats } from "@/lib/catalog";

function request(body: string, headers: Record<string, string> = {}) {
  return new Request("http://localhost:3000/api/catalog/formats", {
    method: "POST",
    headers: { Origin: "http://localhost:3000", "Content-Type": "application/json", ...headers },
    body,
  });
}

describe("format update route", () => {
  beforeEach(() => vi.resetAllMocks());

  it("rejects invalid formats, forged metadata, bad origin, and oversized requests", async () => {
    expect((await POST(request("{}", { Origin: "https://other.example" }))).status).toBe(403);
    expect((await POST(request("x".repeat(1025)))).status).toBe(413);
    for (const body of [
      "{", '{"tmdbId":1,"formats":[],"expectedFormats":null}',
      '{"tmdbId":1,"formats":["betamax"],"expectedFormats":null}',
      '{"tmdbId":1,"formats":["dvd","dvd"],"expectedFormats":null}',
      '{"tmdbId":1,"formats":["dvd"],"expectedFormats":null,"title":"forged"}',
      '{"tmdbId":1,"formats":["dvd"],"expectedFormats":null,"dvdScreenFormat":"16:9","expectedDvdScreenFormat":null}',
      '{"tmdbId":1,"formats":["dvd"],"expectedFormats":null,"dvdScreenFormat":"both"}',
      '{"tmdbId":1,"formats":["dvd"],"expectedFormats":null,"expectedDvdScreenFormat":"both"}',
      '{"tmdbId":1,"formats":["digital"],"expectedFormats":null,"dvdScreenFormat":"both","expectedDvdScreenFormat":null}',
    ]) expect((await POST(request(body))).status).toBe(400);
    expect(updateFormats).not.toHaveBeenCalled();
  });

  it("saves selected formats with their expected prior value", async () => {
    vi.mocked(updateFormats).mockResolvedValueOnce({ tmdbId: 1 } as Awaited<ReturnType<typeof updateFormats>>);
    const response = await POST(request('{"tmdbId":1,"formats":["dvd","digital"],"expectedFormats":null}'));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(updateFormats).toHaveBeenCalledExactlyOnceWith(1, ["dvd", "digital"], null, undefined);
  });

  it("updates DVD screen metadata together with formats using its expected prior value", async () => {
    vi.mocked(updateFormats).mockResolvedValueOnce({ tmdbId: 1 } as Awaited<ReturnType<typeof updateFormats>>);
    const response = await POST(request('{"tmdbId":1,"formats":["dvd"],"expectedFormats":["dvd"],"dvdScreenFormat":"both","expectedDvdScreenFormat":"widescreen"}'));
    expect(response.status).toBe(200);
    expect(updateFormats).toHaveBeenCalledExactlyOnceWith(1, ["dvd"], ["dvd"], { value: "both", expected: "widescreen" });
  });
});
