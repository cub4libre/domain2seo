import type { APIRoute } from "astro";
import { buildSearchIndex, getEnabledLocales, getLocale } from "../../lib/content";

export const prerender = true;

export function getStaticPaths() {
  return getEnabledLocales().map((l) => ({
    params: { locale: l.urlSegment },
  }));
}

/** Lazy-loaded site search payload — kept out of every HTML layout. */
export const GET: APIRoute = ({ params }) => {
  const segment = params.locale ?? "en";
  const locale = getLocale(segment)?.code ?? segment;
  return new Response(JSON.stringify(buildSearchIndex(locale)), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
};
