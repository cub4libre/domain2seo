import { SITE_CONFIG, pickLocale } from "./site-config";

export const SITE_NAME = SITE_CONFIG.siteName;
export const SITE_URL = SITE_CONFIG.siteUrl;
export const SITE_AUTHOR = SITE_CONFIG.author || SITE_CONFIG.siteName;
export const SOURCE_LOCALE = SITE_CONFIG.sourceLocale || "en";

const DEFAULT_COPY = {
  title: `${SITE_NAME} Guides`,
  tagline: `Structured playbooks, comparisons, and practical tools from ${SITE_NAME}.`,
  description: `Independent playbooks, step-by-step guides, and structured references from ${SITE_NAME}.`,
  aboutTitle: `About ${SITE_NAME}`,
  aboutLead: `${SITE_NAME} publishes single-intent guides with explicit boundaries and transparent disclosure.`,
};

export function siteCopyFor(locale: string) {
  return pickLocale(SITE_CONFIG.copy, locale, DEFAULT_COPY);
}

export function siteH1For(_locale: string): string {
  return SITE_NAME;
}

export function siteTitleFor(locale: string): string {
  return siteCopyFor(locale).title || DEFAULT_COPY.title;
}

export function taglineFor(locale: string): string {
  return siteCopyFor(locale).tagline || DEFAULT_COPY.tagline;
}

export function siteDescriptionFor(locale: string): string {
  return siteCopyFor(locale).description || DEFAULT_COPY.description;
}

export function isZhLocale(locale: string): boolean {
  return locale.startsWith("zh");
}
