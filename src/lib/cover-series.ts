/**
 * Category / page accent series derived from site.config.json.
 * Drives [data-series] chrome accents and automatic cover palettes.
 */
import { SITE_CONFIG } from "./site-config";
import { getCategory } from "./categories";

export type CoverSeriesId = string;

export interface CoverSeriesTheme {
  id: CoverSeriesId;
  dataSeries: string;
  themeColor: string;
  accent: string;
  accentDeep: string;
}

const HOUSE_THEME: CoverSeriesTheme = {
  id: "house",
  dataSeries: "house",
  themeColor: "#F4F3F0",
  accent: SITE_CONFIG.brandAccent || "#2563EB",
  accentDeep: SITE_CONFIG.brandAccentDeep || "#1D4ED8",
};

export const SERIES_THEMES: Record<string, CoverSeriesTheme> = {
  house: HOUSE_THEME,
  ...Object.fromEntries(
    SITE_CONFIG.categories.map((c, idx) => {
      const id = c.series || `S${idx + 1}`;
      return [
        id,
        {
          id,
          dataSeries: id,
          themeColor: c.themeColor || "#F4F3F0",
          accent: c.accent || HOUSE_THEME.accent,
          accentDeep: c.accentDeep || HOUSE_THEME.accentDeep,
        },
      ];
    })
  ),
};

export function seriesIdForCategory(categoryId?: string): CoverSeriesId {
  if (!categoryId) return "house";
  const cat = getCategory(categoryId);
  if (!cat) return "house";
  return cat.series || "house";
}

export function resolveCoverSeriesId(input: {
  category?: string;
  slug?: string;
  translationKey?: string;
  h1?: string;
  title?: string;
}): CoverSeriesId {
  return seriesIdForCategory(input.category);
}

export function themeForSeries(id: CoverSeriesId): CoverSeriesTheme {
  return SERIES_THEMES[id] ?? HOUSE_THEME;
}
