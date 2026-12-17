/**
 * Love's pictures for letters (2026-12-10): the shared, client-safe rules
 * for the Insert picture dialog and its upload route. Pure.
 */

/** one picture on her shelf */
export interface LetterPicture {
  url: string;
  /** the file name she uploaded (the alt words are prefilled from it) */
  name: string;
  atMs: number;
  width?: number;
  height?: number;
}

/** wider than this is shrunk before it is stored (twice the 600px letter, sharp on a phone) */
export const LETTER_PICTURE_MAX_WIDTH = 1200;
/** the route body cap on the host is ~4.5 MB; stay honestly under it */
export const LETTER_PICTURE_MAX_BYTES = 4 * 1024 * 1024;

const TYPES: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

/** a MIME type (or a file name) to its stored extension; null = not a picture we take */
export function letterPictureType(typeOrName: string): string | null {
  const t = typeOrName.toLowerCase();
  if (TYPES[t]) return TYPES[t];
  const ext = /\.(png|jpe?g|webp|gif)$/.exec(t)?.[1];
  return ext ? (ext === "jpeg" ? ".jpg" : `.${ext}`) : null;
}

export function safePictureName(name: string): string {
  const base = name.toLowerCase().replace(/\.[a-z0-9]+$/i, "");
  return base.replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "picture";
}

/** The size to draw a picture at so it is at most `max` wide, keeping its shape. */
export function fitWidth(w: number, h: number, max: number = LETTER_PICTURE_MAX_WIDTH): { width: number; height: number } {
  if (w <= max || w <= 0) return { width: Math.round(w), height: Math.round(h) };
  return { width: max, height: Math.round((h * max) / w) };
}
