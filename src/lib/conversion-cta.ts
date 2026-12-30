/**
 * Configurable two-hop funnel CTAs & nudges driven by site.config.json
 * and content/meta/funnel-roles.json.
 *
 * Set `funnel.enabled = false` in site.config.json for pure editorial sites.
 */
import { SITE_CONFIG, pickLocale } from "./site-config";
import { isConversionSlug, shouldShowRegisterNudge } from "./funnel-roles";
import { getLocale } from "./content";

export { isConversionSlug, shouldShowRegisterNudge };

export const PROMO_CODE = SITE_CONFIG.funnel?.promoCode || "";

export type ConversionCtaItem = {
  href: string;
  label: string;
  hint?: string;
  primary?: boolean;
  targetKind: "main" | "node" | "apk";
};

export type ConversionCtaBundle = {
  title: string;
  bottomTitle: string;
  code: string;
  codeLabel: string;
  copyLabel: string;
  copiedLabel: string;
  feeExample: string;
  note: string;
  aboutHref: string;
  aboutLabel: string;
  items: ConversionCtaItem[];
};

export type RegisterNudgeBundle = {
  title: string;
  body: string;
  links: { href: string; label: string }[];
};

export function getConversionCta(
  slug: string,
  locale: string
): ConversionCtaBundle | null {
  if (!SITE_CONFIG.funnel?.enabled) return null;
  if (!isConversionSlug(slug)) return null;
  const entry = SITE_CONFIG.funnel.conversionCtas?.[slug];
  if (!entry || !entry.items?.length) return null;

  const seg = getLocale(locale)?.urlSegment ?? locale;
  const code = PROMO_CODE;

  return {
    title: pickLocale(entry.title, locale, ""),
    bottomTitle: pickLocale(entry.bottomTitle ?? entry.title, locale, ""),
    code,
    codeLabel: pickLocale(entry.codeLabel, locale, "Code"),
    copyLabel: pickLocale(entry.copyLabel, locale, "Copy code"),
    copiedLabel: pickLocale(
      entry.copiedLabel,
      locale,
      code ? `Copied ${code}` : "Copied"
    ),
    feeExample: pickLocale(entry.feeExample, locale, ""),
    note: pickLocale(entry.note, locale, ""),
    aboutHref: `/${seg}/about/`,
    aboutLabel: pickLocale(entry.aboutLabel, locale, "Disclosure"),
    items: entry.items.map((item) => ({
      href: item.href,
      label: pickLocale(item.label, locale, item.href),
      hint: item.hint ? pickLocale(item.hint, locale, "") : undefined,
      primary: Boolean(item.primary),
      targetKind: item.targetKind ?? "main",
    })),
  };
}

export function getRegisterNudge(
  slug: string,
  locale: string
): RegisterNudgeBundle | null {
  if (!SITE_CONFIG.funnel?.enabled) return null;
  if (!shouldShowRegisterNudge(slug) || isConversionSlug(slug)) return null;
  const nudge = SITE_CONFIG.funnel.nudge;
  if (!nudge || !nudge.links?.length) return null;

  const seg = getLocale(locale)?.urlSegment ?? locale;
  return {
    title: pickLocale(nudge.title, locale, ""),
    body: pickLocale(nudge.body, locale, ""),
    links: nudge.links.map((item) => ({
      href: `/${seg}/${item.slug}/`,
      label: pickLocale(item.label, locale, item.slug),
    })),
  };
}
