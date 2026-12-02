import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareCover, validateCover } from "./cover-image";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function browser() {
  const bitmap = { width: 4000, height: 3000, close: vi.fn() };
  const context = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() };
  const canvas = {
    width: 0, height: 0,
    getContext: vi.fn(() => context),
    toBlob: vi.fn((callback: BlobCallback) => callback(new Blob(["jpeg"], { type: "image/jpeg" }))),
  };
  const decode = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
  vi.stubGlobal("Image", class {
    naturalWidth = 1200;
    naturalHeight = 1600;
    src = "";
    decode = decode;
  });
  vi.stubGlobal("document", { createElement: vi.fn(() => canvas) });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  return { bitmap, canvas, context, decode };
}

describe("phone cover preparation", () => {
  it("accepts bounded large originals and phone formats, including an empty MIME type", () => {
    expect(() => validateCover(new File([new Uint8Array(6 * 1024 * 1024)], "cover.jpg", { type: "image/jpeg" }))).not.toThrow();
    expect(() => validateCover(new File(["heic"], "cover.heic", { type: "image/heic" }))).not.toThrow();
    expect(() => validateCover(new File(["heif"], "cover.HEIF"))).not.toThrow();
    expect(() => validateCover(new File([new Uint8Array(20 * 1024 * 1024 + 1)], "cover.jpg", { type: "image/jpeg" }))).toThrow("20 MB");
    expect(() => validateCover(new File([], "cover.jpg", { type: "image/jpeg" }))).toThrow("nonempty");
    expect(() => validateCover(new File(["gif"], "cover.gif", { type: "image/gif" }))).toThrow("Choose");
  });

  it("applies EXIF orientation while decoding, bounds dimensions and produces a JPEG", async () => {
    const { bitmap, canvas, context } = browser();
    const file = new File(["photo"], "cover.jpg", { type: "image/jpeg" });
    const result = await prepareCover(file);
    expect(createImageBitmap).toHaveBeenCalledWith(file, { imageOrientation: "from-image" });
    expect(canvas).toMatchObject({ width: 1600, height: 1200 });
    expect(context.drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 1600, 1200);
    expect(result.type).toBe("image/jpeg");
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it("falls back to the browser image decoder for HEIC and releases its local URL", async () => {
    const { canvas, decode } = browser();
    vi.mocked(createImageBitmap).mockRejectedValue(new Error("Unsupported"));
    const result = await prepareCover(new File(["photo"], "cover.heic", { type: "image/heic" }));
    expect(decode).toHaveBeenCalledOnce();
    expect(canvas).toMatchObject({ width: 1200, height: 1600 });
    expect(result.type).toBe("image/jpeg");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo");
  });

  it("explains how to retry unsupported phone photos without leaking the local URL", async () => {
    const { decode } = browser();
    vi.mocked(createImageBitmap).mockRejectedValue(new Error("Unsupported"));
    decode.mockRejectedValue(new Error("Unsupported"));
    await expect(prepareCover(new File(["photo"], "cover.heic", { type: "image/heic" }))).rejects.toThrow("Most Compatible");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo");
  });

  it("rejects excessive decoded dimensions and releases the bitmap", async () => {
    const { bitmap, canvas } = browser();
    bitmap.width = 10000;
    bitmap.height = 10000;
    await expect(prepareCover(new File(["photo"], "cover.jpg", { type: "image/jpeg" }))).rejects.toThrow("50 megapixels");
    expect(canvas.toBlob).not.toHaveBeenCalled();
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it("does not return an oversized upload even if the encoder ignores compression", async () => {
    const { bitmap, canvas } = browser();
    canvas.toBlob.mockImplementation((callback) => callback(new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], { type: "image/jpeg" })));
    await expect(prepareCover(new File(["photo"], "cover.jpg", { type: "image/jpeg" }))).rejects.toThrow("Crop");
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
});
