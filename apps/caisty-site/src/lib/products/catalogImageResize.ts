import { isHttpImageUrl } from "./catalogPrice";

/** Matches Caisty POS ProductImageField: max 512×384, JPEG quality 0.85, aspect preserved. */
export const PORTAL_IMAGE_MAX_WIDTH = 512;
export const PORTAL_IMAGE_MAX_HEIGHT = 384;
export const PORTAL_IMAGE_JPEG_QUALITY = 0.85;

export function fitCatalogImageSize(
  width: number,
  height: number,
  maxW = PORTAL_IMAGE_MAX_WIDTH,
  maxH = PORTAL_IMAGE_MAX_HEIGHT,
): { width: number; height: number } {
  const scale = Math.min(maxW / width, maxH / height, 1);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export async function fileToDataUrl(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const blob = new Blob([buf], { type: file.type || "image/*" });
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read image."));
    reader.readAsDataURL(blob);
  });
}

export async function resizeDataUrlToJpeg(
  dataUrl: string,
  maxW = PORTAL_IMAGE_MAX_WIDTH,
  maxH = PORTAL_IMAGE_MAX_HEIGHT,
  quality = PORTAL_IMAGE_JPEG_QUALITY,
): Promise<string> {
  return await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const fitted = fitCatalogImageSize(img.width, img.height, maxW, maxH);
      const canvas = document.createElement("canvas");
      canvas.width = fitted.width;
      canvas.height = fitted.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Could not resize image."));
        return;
      }
      ctx.drawImage(img, 0, 0, fitted.width, fitted.height);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => reject(new Error("Could not load image."));
    img.src = dataUrl;
  });
}

export function resolveProductImagePreview(localPreview: string | null, imageUrl: string): string {
  if (localPreview) return localPreview;
  const trimmed = imageUrl.trim();
  return isHttpImageUrl(trimmed) && trimmed ? trimmed : "";
}

export function resolveSubmittedImageUrl(imageUrl: string): string | null {
  const trimmed = imageUrl.trim();
  if (!trimmed) return null;
  if (!isHttpImageUrl(trimmed)) return null;
  return trimmed;
}

export async function resizePickedCatalogImage(file: File): Promise<string> {
  if (!/^image\//i.test(file.type || "")) {
    throw new Error("Please choose an image.");
  }
  const dataUrl = await fileToDataUrl(file);
  return resizeDataUrlToJpeg(dataUrl);
}
