/**
 * Makes the sitemap say exactly what the pages say.
 *
 * @astrojs/sitemap lists every built URL. This runs right after it and keeps
 * only the pages a search engine is actually invited to index: no `noindex`,
 * no redirect stubs. The page's own robots tag is the single source of truth,
 * so a page can never be "noindex but in the sitemap" (or the reverse).
 *
 * It also writes <lastmod> for pages that state when they were last changed
 * (`article:modified_time`), which is the one sitemap hint Google does use.
 *
 * Must be listed after sitemap() in astro.config.mjs.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function pageFile(dist, pathname) {
  const clean = decodeURIComponent(pathname).replace(/^\/+/, "");
  return path.join(dist, clean, "index.html");
}

export default function sitemapFromPages() {
  /** @type {string} */
  let site = "";
  return {
    name: "sitemap-from-pages",
    hooks: {
      "astro:config:done": ({ config }) => {
        site = String(config.site || "").replace(/\/$/, "");
      },
      "astro:build:done": ({ dir, logger }) => {
        const dist = fileURLToPath(dir);
        let kept = 0;
        let dropped = 0;

        for (const name of fs.readdirSync(dist)) {
          if (!/^sitemap-\d+\.xml$/.test(name)) continue;
          const file = path.join(dist, name);
          const xml = fs.readFileSync(file, "utf8");
          const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

          const entries = [];
          for (const url of urls) {
            const pathname = url.startsWith(site) ? url.slice(site.length) || "/" : new URL(url).pathname;
            const html = fs.existsSync(pageFile(dist, pathname))
              ? fs.readFileSync(pageFile(dist, pathname), "utf8")
              : "";
            const head = html.split(/<\/head>/i)[0];
            const noindex = /<meta\s+name="robots"\s+content="[^"]*noindex/i.test(head);
            const redirect = /http-equiv="refresh"/i.test(head);
            if (!html || noindex || redirect) {
              dropped += 1;
              continue;
            }
            const modified = head.match(
              /<meta\s+property="article:modified_time"\s+content="([^"]+)"/i
            )?.[1];
            entries.push(
              `<url><loc>${url}</loc>${modified ? `<lastmod>${modified}</lastmod>` : ""}</url>`
            );
            kept += 1;
          }

          fs.writeFileSync(
            file,
            `<?xml version="1.0" encoding="UTF-8"?>` +
              `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` +
              entries.join("") +
              `</urlset>`,
            "utf8"
          );
        }
        logger.info(`sitemap: ${kept} indexable URLs kept, ${dropped} noindex/redirect URLs left out`);
      },
    },
  };
}
