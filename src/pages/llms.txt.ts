import type { APIRoute } from "astro";
import { getDefaultLocale, getEnabledLocales } from "../lib/content";
import { listIndexableDocs } from "../lib/research";
import { SITE_NAME, SITE_URL, siteDescriptionFor } from "../lib/site";
import { SITE_CONFIG } from "../lib/site-config";
import { siteToolLinks } from "../lib/site-tools";

export const prerender = true;

/** Machine-readable site index per llmstxt.org (informational scope only; no promo codes). */
export const GET: APIRoute = () => {
  const locales = getEnabledLocales();
  const def = getDefaultLocale();
  const abs = (p: string) => new URL(p, SITE_URL).toString();

  const summary =
    SITE_CONFIG.llmsSummary ||
    `${SITE_NAME}: structured single-intent guides and practical tools.`;

  const lines: string[] = [
    `# ${SITE_NAME}`,
    "",
    `> ${summary}`,
    "",
    "## Editions",
    ...locales.map(
      (l) =>
        `- [${l.label} (${l.code})](${abs(`/${l.urlSegment}/`)}): ${siteDescriptionFor(l.code)} ([About](${abs(`/${l.urlSegment}/about/`)}))`
    ),
    "",
    "## Topic Hubs",
  ];

  for (const loc of locales) {
    const hubs = listIndexableDocs(loc.code).filter((d) => d.template === "hub");
    for (const h of hubs) {
      lines.push(
        `- [${h.title} (${loc.code})](${abs(`/${loc.urlSegment}/${h.slug}/`)}): ${h.description}`
      );
    }
  }

  const defLocale = locales.find((l) => l.code === def) ?? locales[0];
  const defTools = defLocale
    ? siteToolLinks({ localeSegment: defLocale.urlSegment, locale: defLocale.code })
    : [];

  if (defTools.length > 0) {
    lines.push("", "## Interactive Tools");
    for (const tool of defTools) {
      lines.push(`- [${tool.label}](${abs(tool.href)}): ${tool.description}`);
    }
  }

  lines.push(
    "",
    "## Sitemap & Policy",
    `- [Sitemap Index](${abs("/sitemap-index.xml")})`,
    `- Only published, indexable pages are listed in the sitemap. Promotional or affiliate codes are intentionally omitted from this file.`
  );

  return new Response(lines.join("\n") + "\n", {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
};
