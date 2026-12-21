// Profile pictures (#148). The pure parts - initials, crop geometry, file
// naming - plus the canvas resize that runs before an upload. Storage and RPC
// calls live in supabase.ts.

const BUCKET_URL = `${import.meta.env.VITE_SUPABASE_URL ?? ""}/storage/v1/object/public/avatars/`;

/**
 * Public URL of a stored picture. Built by hand rather than through the client's
 * getPublicUrl, which is the same string, so components showing a picture
 * don't pull in the Supabase client.
 */
export function avatarUrl(path: string): string {
  return BUCKET_URL + encodeURIComponent(path);
}

/** Edge length of a stored picture, in px. Shown at most at 4rem, so 2x is plenty. */
export const AVATAR_SIZE = 256;

/** Larger files are refused before decoding - a phone photo is a few MB. */
export const MAX_SOURCE_BYTES = 20 * 1024 * 1024;

/** Mirrors the bucket's allowed_mime_types and avatar_name_valid() in SQL. */
const EXTENSIONS: Record<string, string> = {
  "image/webp": "webp",
  "image/png": "png",
  "image/jpeg": "jpg",
};

/**
 * Up to two letters for the fallback circle: the first letters of the first
 * and last word ("Anna Müller" → "AM"), or the first two of a single word.
 * Team names joined with "&" read as two words, which is what we want.
 */
export function avatarInitials(name: string): string {
  const words = name
    .split(/[\s&]+/u)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+/u, ""))
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) {
    return Array.from(words[0]).slice(0, 2).join("").toUpperCase();
  }
  const first = Array.from(words[0])[0];
  const last = Array.from(words[words.length - 1])[0];
  return (first + last).toUpperCase();
}

/** The largest centred square of a w×h image, as a source rect. */
export function centerSquare(
  width: number,
  height: number,
): { sx: number; sy: number; size: number } {
  const size = Math.min(width, height);
  return {
    sx: Math.floor((width - size) / 2),
    sy: Math.floor((height - size) / 2),
    size,
  };
}

/**
 * A fresh object name for an encoded picture, or null for a type the bucket
 * won't take. Random, so a player id never leads to a URL, and new per upload,
 * so a cached old picture never shows under a new one.
 */
export function avatarFileName(
  mimeType: string,
  uuid: () => string = () => crypto.randomUUID(),
): string | null {
  const ext = EXTENSIONS[mimeType];
  return ext ? `${uuid()}.${ext}` : null;
}

export type AvatarPrepError = "not_an_image" | "too_large" | "unreadable";

/** Why a chosen file can't be used, before any decoding, or null if it may. */
export function checkSourceFile(file: {
  type: string;
  size: number;
}): AvatarPrepError | null {
  if (!file.type.startsWith("image/")) return "not_an_image";
  if (file.size > MAX_SOURCE_BYTES) return "too_large";
  return null;
}

/**
 * Crop to a centred square and scale to AVATAR_SIZE, encoded as WebP (PNG where
 * the browser can't encode WebP - toBlob falls back on its own). Throws an
 * AvatarPrepError code. Untested: jsdom has no canvas.
 */
export async function prepareAvatar(file: File): Promise<Blob> {
  const problem = checkSourceFile(file);
  if (problem) throw new Error(problem);

  let bitmap: ImageBitmap;
  try {
    // from-image: phone photos carry their rotation in EXIF.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("unreadable");
  }

  const { sx, sy, size } = centerSquare(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("unreadable");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, sx, sy, size, size, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/webp", 0.85),
  );
  if (!blob) throw new Error("unreadable");
  return blob;
}
