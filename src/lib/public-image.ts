/**
 * Real pixel size of an image under public/, read at build time.
 * Document JSON may carry stale width/height (Studio used to default to 960×540);
 * rendering with the true ratio prevents layout shift when the image loads.
 */
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

export interface ImageSize {
  width: number;
  height: number;
}

const PUBLIC_DIR = path.resolve(process.cwd(), "public");
const cache = new Map<string, Promise<ImageSize | null>>();

async function readSize(file: string): Promise<ImageSize | null> {
  try {
    // Read the bytes ourselves: given a path, sharp keeps the file open (on
    // Windows that blocks replacing or deleting the image while dev is running).
    const meta = await sharp(await readFile(file)).metadata();
    if (!meta.width || !meta.height) return null;
    // EXIF orientations 5–8 are rotated 90°: displayed size is swapped.
    const rotated = (meta.orientation ?? 1) >= 5;
    return rotated
      ? { width: meta.height, height: meta.width }
      : { width: meta.width, height: meta.height };
  } catch {
    return null;
  }
}

export function publicImageSize(src: string): Promise<ImageSize | null> {
  if (!src || !src.startsWith("/") || src.startsWith("//")) {
    return Promise.resolve(null);
  }
  let rel: string;
  try {
    rel = decodeURIComponent(src.split(/[?#]/)[0]);
  } catch {
    return Promise.resolve(null);
  }
  const file = path.resolve(PUBLIC_DIR, `.${rel}`);
  if (!file.startsWith(PUBLIC_DIR + path.sep) || !existsSync(file)) {
    return Promise.resolve(null);
  }
  // mtime in the key so a re-upload in dev is picked up without a restart.
  const key = `${file}:${statSync(file).mtimeMs}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = readSize(file);
    cache.set(key, hit);
  }
  return hit;
}
