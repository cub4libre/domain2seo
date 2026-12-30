// @ts-check
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import coverVariants from "./integrations/cover-variants.mjs";
import sitemapFromPages from "./integrations/sitemap-from-pages.mjs";
import studioApi from "./integrations/studio-api.mjs";
import { loadSiteConfig } from "./scripts/lib/load-config.mjs";

const siteConfig = loadSiteConfig();

// https://astro.build/config
export default defineConfig({
  site: siteConfig.siteUrl,
  trailingSlash: "always",
  integrations: [
    sitemap(),
    // Keeps only pages whose own robots meta says "index".
    sitemapFromPages(),
    // Writes responsive WebP cover variants (480w / 1280w) for srcset.
    coverVariants(),
    // Local dev-only Studio API & routes (never bundled into dist/).
    studioApi(),
  ],
});
