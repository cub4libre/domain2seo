/**
 * `srcset` for an article cover: the smaller copies written after the build by
 * integrations/cover-variants.mjs (same widths, same rule: only widths below
 * the original). In dev those copies do not exist, so no srcset is emitted and
 * the original file is used.
 */
const COVER_WIDTHS = [480, 1280];
const COVER_RE = /\/cover\.(jpe?g|png|webp)$/i;

export function coverSrcset(src: string, originalWidth: number | undefined): string | undefined {
  if (!import.meta.env.PROD) return undefined;
  if (!originalWidth || !COVER_RE.test(src)) return undefined;
  const base = src.replace(/\.[^.]+$/, "");
  const variants = COVER_WIDTHS.filter((w) => w <= originalWidth).map(
    (w) => `${base}-${w}.webp ${w}w`
  );
  if (variants.length === 0) return undefined;
  const hasMax = COVER_WIDTHS.includes(originalWidth);
  return (hasMax ? variants : [...variants, `${src} ${originalWidth}w`]).join(", ");
}

/** How wide each card variant is drawn, so the browser can pick a file before layout. */
export const COVER_SIZES = {
  card: "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 380px",
  lead: "(max-width: 960px) 100vw, 780px",
  row: "96px",
  article: "(max-width: 820px) 100vw, 780px",
} as const;
