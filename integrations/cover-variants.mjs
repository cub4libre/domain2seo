/**
 * Smaller copies of every article cover, made after the build.
 *
 * A cover is uploaded once at 1024–1280px wide, but a card on a phone shows it
 * at a third of that. For each dist/content/…/cover.* this writes
 *   cover-480.webp, cover-1280.webp       (at or below the original width)
 * and the pages list them in `srcset` (see src/lib/cover-srcset.ts — the two
 * files share COVER_WIDTHS and the same "narrower than the original" rule), so
 * a browser downloads the size it needs.
 *
 * A JPEG original heavier than HEAVY_BYTES is also re-encoded in dist/ (the
 * file in public/ is never touched); it stays the fallback and the share image.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

export const COVER_WIDTHS = [480, 1280];
const HEAVY_BYTES = 200 * 1024;
const COVER_RE = /^cover\.(jpe?g|png|webp)$/i;

function findCovers(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) findCovers(full, out);
    else if (COVER_RE.test(entry.name)) out.push(full);
  }
  return out;
}

export default function coverVariants() {
  return {
    name: "cover-variants",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const covers = findCovers(path.join(fileURLToPath(dir), "content"));
        let variants = 0;
        let saved = 0;

        for (const file of covers) {
          const input = fs.readFileSync(file);
          const meta = await sharp(input).metadata();
          if (!meta.width) continue;
          const base = file.replace(/\.[^.]+$/, "");

          for (const width of COVER_WIDTHS) {
            if (width > meta.width) continue;
            await sharp(input)
              .rotate()
              .resize({ width })
              .webp({ quality: 78 })
              .toFile(`${base}-${width}.webp`);
            variants += 1;
          }

          if (/\.jpe?g$/i.test(file) && input.length > HEAVY_BYTES) {
            const smaller = await sharp(input)
              .rotate()
              .jpeg({ quality: 80, mozjpeg: true })
              .toBuffer();
            if (smaller.length < input.length) {
              fs.writeFileSync(file, smaller);
              saved += input.length - smaller.length;
            }
          }
        }
        logger.info(
          `covers: ${covers.length} found, ${variants} smaller copies written, ` +
            `${Math.round(saved / 1024)} KB saved on originals`
        );
      },
    },
  };
}
