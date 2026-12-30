/**
 * Generic cover series helpers for local Studio preview (reads from site.config.json categories).
 */
import { CATEGORIES } from "../lib/categories";
import { SERIES_THEMES, seriesIdForCategory } from "../lib/cover-series";

export const COVER_DOCS_HINT =
  "Run `npm run cover:auto` to generate 1280×720 covers automatically from site.config.json palettes.";

export function resolveCoverSeries(doc) {
  const id = seriesIdForCategory(doc?.category);
  const theme = SERIES_THEMES[id] || SERIES_THEMES.house;
  const cat = CATEGORIES.find((c) => c.id === doc?.category);
  return {
    id,
    name: cat?.id || "house",
    accent: theme.accent,
    bg: theme.themeColor,
    badge: id,
    ribbon: "",
  };
}
