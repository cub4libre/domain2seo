/**
 * Zero-API editorial cover generator (`npm run cover:auto`).
 * Renders crisp 1280x720 JPG covers into public/content/{locale}/{slug}/cover.jpg
 * using sharp + SVG typography based on site.config.json category palettes.
 *
 * Usage:
 *   node scripts/cover-auto.mjs              (generate missing covers only)
 *   node scripts/cover-auto.mjs --force      (regenerate all covers)
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { PROJECT_ROOT, loadSiteConfig, pickLocaleValue } from "./lib/load-config.mjs";

const force = process.argv.includes("--force");
const siteConfig = loadSiteConfig(PROJECT_ROOT);
const docsRoot = path.join(PROJECT_ROOT, "content", "documents");

function walkJson(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkJson(full, out);
    else if (ent.name.endsWith(".json")) out.push(full);
  }
  return out;
}

function escapeXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function wrapText(text, maxCols) {
  const s = String(text || "").trim();
  const isCjk = /[\u3040-\u9fff\uac00-\ud7af]/.test(s);
  const lines = [];
  if (isCjk) {
    let cur = "";
    let cols = 0;
    for (const ch of s) {
      const w = /[\u3040-\u9fff\uac00-\ud7af]/.test(ch) ? 2 : 1;
      if (cols + w > maxCols && cur) {
        lines.push(cur);
        cur = ch;
        cols = w;
      } else {
        cur += ch;
        cols += w;
      }
    }
    if (cur) lines.push(cur);
  } else {
    let cur = "";
    for (const word of s.split(/\s+/)) {
      if ((cur + " " + word).trim().length > maxCols && cur) {
        lines.push(cur);
        cur = word;
      } else {
        cur = (cur + " " + word).trim();
      }
    }
    if (cur) lines.push(cur);
  }
  return lines.slice(0, 3);
}

function buildCoverSvg({ brand, badge, title, subtitle, accent, accentDeep, template }) {
  const titleLines = wrapText(title, /[\u3040-\u9fff]/.test(title) ? 24 : 28);
  const subLines = wrapText(subtitle, /[\u3040-\u9fff]/.test(subtitle) ? 46 : 62).slice(0, 2);
  const fontSize = titleLines.length >= 3 ? 52 : 60;
  const lineGap = fontSize + 14;
  const titleStartY = 275;
  const subStartY = titleStartY + titleLines.length * lineGap + 34;

  const titleSvg = titleLines
    .map(
      (line, idx) =>
        `<text x="92" y="${titleStartY + idx * lineGap}" fill="#F8FAFC" font-size="${fontSize}" font-weight="700" font-family="Inter, 'Segoe UI', 'Noto Sans SC', 'Microsoft YaHei', sans-serif">${escapeXml(line)}</text>`
    )
    .join("\n");

  const subSvg = subLines
    .map(
      (line, idx) =>
        `<text x="92" y="${subStartY + idx * 36}" fill="#CBD5E1" font-size="25" font-weight="400" font-family="Inter, 'Segoe UI', 'Noto Sans SC', 'Microsoft YaHei', sans-serif">${escapeXml(line)}</text>`
    )
    .join("\n");

  const pillWidth = Math.max(170, Math.min(420, badge.length * 16 + 54));

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0B1220"/>
      <stop offset="55%" stop-color="#111C2E"/>
      <stop offset="100%" stop-color="#090E18"/>
    </linearGradient>
    <radialGradient id="glow" cx="85%" cy="22%" r="52%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="bar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${accent}"/>
      <stop offset="100%" stop-color="${accentDeep}"/>
    </linearGradient>
  </defs>
  <rect width="1280" height="720" fill="url(#bg)"/>
  <rect width="1280" height="720" fill="url(#glow)"/>
  <g opacity="0.09" stroke="#94A3B8" stroke-width="1">
    <line x1="92" y1="0" x2="92" y2="720"/>
    <line x1="1188" y1="0" x2="1188" y2="720"/>
    <line x1="0" y1="120" x2="1280" y2="120"/>
    <line x1="0" y1="610" x2="1280" y2="610"/>
  </g>
  <rect x="92" y="138" width="${pillWidth}" height="44" rx="22" fill="${accent}" fill-opacity="0.18" stroke="${accent}" stroke-opacity="0.65" stroke-width="1.5"/>
  <text x="118" y="167" fill="#F8FAFC" font-size="20" font-weight="600" font-family="Inter, 'Segoe UI', 'Noto Sans SC', 'Microsoft YaHei', sans-serif">${escapeXml(badge)}</text>
  ${titleSvg}
  ${subSvg}
  <rect x="92" y="610" width="1096" height="4" rx="2" fill="url(#bar)"/>
  <text x="92" y="662" fill="#E2E8F0" font-size="24" font-weight="700" font-family="Inter, 'Segoe UI', 'Noto Sans SC', sans-serif">${escapeXml(brand)}</text>
  <text x="1188" y="662" text-anchor="end" fill="#94A3B8" font-size="20" font-weight="500" font-family="'IBM Plex Mono', Consolas, monospace">${escapeXml(template.toUpperCase())}</text>
</svg>`;
}

async function main() {
  const catMap = new Map((siteConfig.categories || []).map((c) => [c.id, c]));
  const files = walkJson(docsRoot);
  let generated = 0;
  let skipped = 0;

  for (const file of files) {
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!doc.slug || !doc.locale) continue;
    const targetRel = doc.cover?.src || `/content/${doc.locale}/${doc.slug}/cover.jpg`;
    const targetAbs = path.join(PROJECT_ROOT, "public", targetRel.replace(/^\/+/, ""));
    if (!force && fs.existsSync(targetAbs)) {
      skipped += 1;
      continue;
    }

    const cat = catMap.get(doc.category);
    const accent = cat?.accent || siteConfig.brandAccent || "#2563EB";
    const accentDeep = cat?.accentDeep || siteConfig.brandAccentDeep || "#1D4ED8";
    const badge =
      pickLocaleValue(cat?.labels, doc.locale, null)?.nav ||
      doc.category ||
      siteConfig.siteName;

    const svg = buildCoverSvg({
      brand: siteConfig.siteName,
      badge,
      title: doc.h1 || doc.title || doc.slug,
      subtitle: doc.description || "",
      accent,
      accentDeep,
      template: doc.template || "guide",
    });

    fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
    await sharp(Buffer.from(svg))
      .resize(1280, 720, { fit: "cover" })
      .jpeg({ quality: 86, mozjpeg: true })
      .toFile(targetAbs);
    generated += 1;
  }

  console.log(`cover:auto: ${generated} generated, ${skipped} kept`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
