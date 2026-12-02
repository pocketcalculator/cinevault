export function validateCover(file: File) {
  const supported = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
  if (!(supported.includes(file.type.toLowerCase()) ||
    (!file.type && /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name))) || !file.size || file.size > 20 * 1024 * 1024) {
    throw new Error("Choose a nonempty JPEG, PNG, WebP, HEIC, or HEIF photo, 20 MB or smaller.");
  }
}

export async function prepareCover(file: File): Promise<Blob> {
  validateCover(file);
  let bitmap: ImageBitmap | HTMLImageElement;
  let sourceUrl: string | undefined;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    const image = new Image();
    sourceUrl = URL.createObjectURL(file);
    image.src = sourceUrl;
    try {
      await image.decode();
      bitmap = image;
    } catch {
      URL.revokeObjectURL(sourceUrl);
      throw new Error("Your browser could not open this photo. For HEIC/HEIF, export it as JPEG or use your phone's Most Compatible camera format, then retake. You can also search by title.");
    }
  }
  try {
    const width = "naturalWidth" in bitmap ? bitmap.naturalWidth : bitmap.width;
    const height = "naturalHeight" in bitmap ? bitmap.naturalHeight : bitmap.height;
    if (!width || !height || width * height > 50_000_000) {
      throw new Error("Choose a photo up to 50 megapixels, or crop it to the movie cover first.");
    }
    const scale = Math.min(1, 1600 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser could not prepare this photo. Try another browser or search by title.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => blob && blob.size <= 5 * 1024 * 1024 && blob.type === "image/jpeg"
          ? resolve(blob)
          : reject(new Error("This photo could not be prepared for upload. Crop the cover or choose another photo.")),
        "image/jpeg",
        0.9,
      );
    });
  } finally {
    if ("close" in bitmap) bitmap.close();
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  }
}
