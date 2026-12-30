/**
 * Optional browser-side interactive tools configured in site.config.json.
 * Set `tools.enabled = false` to disable tool routes and nav links cleanly.
 */
import { SITE_CONFIG, pickLocale } from "./site-config";

export interface SiteToolLink {
  id: string;
  slug: string;
  href: string;
  label: string;
  description: string;
  hreflang?: string;
}

export function toolsEnabled(): boolean {
  return Boolean(SITE_CONFIG.tools?.enabled && SITE_CONFIG.tools.items?.length);
}

export function toolsIndexPath(localeSegment: string): string {
  return `/${localeSegment}/tools/`;
}

export function toolPath(localeSegment: string, slug: string): string {
  return `/${localeSegment}/tools/${slug}/`;
}

export function siteToolLinks(opts: {
  localeSegment: string;
  locale: string;
}): SiteToolLink[] {
  if (!toolsEnabled()) return [];
  const { localeSegment, locale } = opts;
  return (SITE_CONFIG.tools?.items ?? []).map((item) => ({
    id: item.id,
    slug: item.slug,
    href: toolPath(localeSegment, item.slug),
    label: pickLocale(item.label, locale, item.id),
    description: pickLocale(item.description, locale, ""),
  }));
}
