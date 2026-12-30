/**
 * Topical categories driven directly by site.config.json.
 * Orthogonal to `template` (hub / know / know_simple / do / compare).
 */
import { SITE_CONFIG, pickLocale, type CategoryConfigItem } from "./site-config";

export type CategoryId = string;

export interface CategoryDef extends CategoryConfigItem {}

export const CATEGORIES: CategoryDef[] = SITE_CONFIG.categories;
export const CATEGORY_IDS: string[] = CATEGORIES.map((c) => c.id);

export function getCategory(id: string): CategoryDef | undefined {
  return CATEGORIES.find((c) => c.id === id || c.slug === id);
}

function labelsFor(cat: CategoryDef, locale: string) {
  return pickLocale(cat.labels, locale, {
    nav: cat.id,
    section: cat.id,
    desc: "",
  });
}

export function categoryLabel(id: string, locale: string): string {
  const c = getCategory(id);
  if (!c) return id;
  return labelsFor(c, locale).nav || c.id;
}

export function categorySectionTitle(id: string, locale: string): string {
  const c = getCategory(id);
  if (!c) return id;
  const l = labelsFor(c, locale);
  return l.section || l.nav || c.id;
}

export function categorySeoTitle(id: string, locale: string): string {
  const c = getCategory(id);
  if (!c) return id;
  const l = labelsFor(c, locale);
  return l.seoTitle || l.section || l.nav || c.id;
}

export function categoryDescription(id: string, locale: string): string {
  const c = getCategory(id);
  if (!c) return "";
  return labelsFor(c, locale).desc || "";
}

export function categoryPath(
  localeSegment: string,
  categoryId?: string
): string {
  if (!categoryId || categoryId === "all") {
    return `/${localeSegment}/topics/`;
  }
  const c = getCategory(categoryId);
  const slug = c?.slug ?? categoryId;
  return `/${localeSegment}/topics/${slug}/`;
}

export function isCategoryId(value: string): value is CategoryId {
  return CATEGORY_IDS.includes(value);
}
