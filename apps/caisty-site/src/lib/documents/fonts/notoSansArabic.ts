// REPORTS.PDF.ARABIC.1 — Noto Sans Arabic (SIL OFL 1.1, see assets/fonts/noto-sans-arabic).
// Bundled locally (Vite `?inline` → base64 data URL); never fetched from a CDN. This module
// is only reached through the lazily imported PDF document modules.
import regularDataUrl from "../../../assets/fonts/noto-sans-arabic/NotoSansArabic-Regular.ttf?inline";
import boldDataUrl from "../../../assets/fonts/noto-sans-arabic/NotoSansArabic-Bold.ttf?inline";

function base64Of(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

export const NOTO_SANS_ARABIC = {
  regular: base64Of(regularDataUrl),
  bold: base64Of(boldDataUrl),
};
