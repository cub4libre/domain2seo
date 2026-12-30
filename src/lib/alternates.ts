/**
 * hreflang + language switch for pages that exist at the same path in every
 * locale (home, topic lists, tools).
 *
 * hreflang says "this is the same page in another language", so it may only
 * point at pages that really are that: indexable, and in that language. A
 * locale whose version is empty, noindex or not translated is left out.
 */
import { getEnabledLocales, localeAllowsIndex } from "./content";

export interface PageAlternate {
  locale: string;
  href: string;
}

export interface LangSwitchItem {
  code: string;
  href: string;
  label: string;
  current: boolean;
}

/**
 * @param pathFor      path of this page for a locale URL segment
 * @param hasVersion   does that locale have a real, indexable version? (default: yes)
 */
export function pageAlternates(
  pathFor: (segment: string) => string,
  hasVersion: (localeCode: string) => boolean = () => true
): PageAlternate[] {
  return getEnabledLocales()
    .filter((l) => localeAllowsIndex(l.code) && hasVersion(l.code))
    .map((l) => ({ locale: l.code, href: pathFor(l.urlSegment) }));
}

/**
 * Language switch: go to the same page where it exists, otherwise to
 * `fallbackFor` (default: that locale's home), never to a missing page.
 */
export function pageLangSwitch(
  current: string,
  pathFor: (segment: string) => string,
  hasVersion: (localeCode: string) => boolean = () => true,
  fallbackFor: (segment: string) => string = (segment) => `/${segment}/`
): LangSwitchItem[] {
  return getEnabledLocales().map((l) => ({
    code: l.code,
    href: hasVersion(l.code) ? pathFor(l.urlSegment) : fallbackFor(l.urlSegment),
    label: l.label,
    current: l.code === current,
  }));
}
