/**
 * Generate clean brand icons & default OpenGraph image from site.config.json (`npm run icons:build`).
 * Writes: public/favicon.svg, public/logo.png, public/apple-touch-icon.png, public/og-default.png
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { PROJECT_ROOT, loadSiteConfig, pickLocaleValue } from "./lib/load-config.mjs";

const cfg = loadSiteConfig(PROJECT_ROOT);
const pub = path.join(PROJECT_ROOT, "public");
fs.mkdirSync(pub, { recursive: true });

const accent = cfg.brandAccent || "#2563EB";
const accentDeep = cfg.brandAccentDeep || "#1D4ED8";
const initial = (cfg.siteName || "D").trim().slice(0, 1).toUpperCase();
const defaultCopy = pickLocaleValue(cfg.copy, cfg.defaultLocale || "en", {
  title: cfg.siteName,
  tagline: "Structured single-intent SEO knowledge base.",
});

const esc = (s) =>
  String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${accent}"/>
      <stop offset="100%" stop-color="${accentDeep}"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#g)"/>
  <rect x="44" y="44" width="424" height="424" rx="84" fill="none" stroke="#FFFFFF" stroke-opacity="0.22" stroke-width="8"/>
  <text x="256" y="330" text-anchor="middle" fill="#FFFFFF" font-size="260" font-weight="800" font-family="Inter, 'Segoe UI', sans-serif">${esc(initial)}</text>
</svg>`;

const ogSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0B1220"/>
      <stop offset="100%" stop-color="#132038"/>
    </linearGradient>
    <radialGradient id="gl" cx="85%" cy="20%" r="55%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.38"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect width="1200" height="630" fill="url(#gl)"/>
  <rect x="86" y="96" width="88" height="88" rx="22" fill="${accent}"/>
  <text x="130" y="158" text-anchor="middle" fill="#FFFFFF" font-size="52" font-weight="800" font-family="Inter, 'Segoe UI', sans-serif">${esc(initial)}</text>
  <text x="196" y="156" fill="#F8FAFC" font-size="48" font-weight="700" font-family="Inter, 'Segoe UI', sans-serif">${esc(cfg.siteName)}</text>
  <text x="86" y="290" fill="#F8FAFC" font-size="46" font-weight="700" font-family="Inter, 'Segoe UI', 'Noto Sans SC', sans-serif">${esc(String(defaultCopy.title || cfg.siteName).slice(0, 44))}</text>
  <text x="86" y="360" fill="#CBD5E1" font-size="26" font-weight="400" font-family="Inter, 'Segoe UI', 'Noto Sans SC', sans-serif">${esc(String(defaultCopy.tagline || "").slice(0, 74))}</text>
  <rect x="86" y="530" width="1028" height="4" rx="2" fill="${accent}"/>
  <text x="86" y="576" fill="#94A3B8" font-size="22" font-family="'IBM Plex Mono', Consolas, monospace">${esc(cfg.siteUrl)}</text>
</svg>`;

async function main() {
  fs.writeFileSync(path.join(pub, "favicon.svg"), iconSvg, "utf8");
  await sharp(Buffer.from(iconSvg)).resize(512, 512).png().toFile(path.join(pub, "logo.png"));
  await sharp(Buffer.from(iconSvg)).resize(180, 180).png().toFile(path.join(pub, "apple-touch-icon.png"));
  await sharp(Buffer.from(iconSvg)).resize(32, 32).png().toFile(path.join(pub, "favicon.ico"));
  await sharp(Buffer.from(ogSvg)).resize(1200, 630).png().toFile(path.join(pub, "og-default.png"));
  console.log(`icons:build: generated favicon.svg, favicon.ico, apple-touch-icon.png, logo.png, og-default.png for ${cfg.siteName}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
