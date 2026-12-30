/**
 * Shared site.config.json loader for Node scripts, Astro config, and Studio integrations.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(here, "..", "..");
export const SITE_CONFIG_PATH = path.join(PROJECT_ROOT, "site.config.json");

export function loadSiteConfig(rootDir = PROJECT_ROOT) {
  const file = path.join(rootDir, "site.config.json");
  const raw = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  const cfg = JSON.parse(raw);
  cfg.siteUrl = String(cfg.siteUrl || "https://example.com").replace(/\/+$/, "");
  cfg.siteName = String(cfg.siteName || "domain2seo");
  cfg.sourceLocale = String(cfg.sourceLocale || cfg.defaultLocale || "en");
  cfg.defaultLocale = String(cfg.defaultLocale || cfg.sourceLocale || "en");
  return cfg;
}

/** Pick localized value from a `{ en, "zh-CN", ... }` dictionary with clean fallback. */
export function pickLocaleValue(map, locale, fallback = "") {
  if (!map || typeof map !== "object") return fallback;
  if (map[locale] != null) return map[locale];
  const base = String(locale || "").split("-")[0];
  if (base && map[base] != null) return map[base];
  if (map.en != null) return map.en;
  const first = Object.values(map)[0];
  return first != null ? first : fallback;
}
