/**
 * Export indexable URL × cluster dimensions for GSC / analytics joins.
 * Usage: node scripts/export-cluster-index.mjs [--json] [--out path]
 *
 * Columns: url, locale, slug, translationKey, category, series, hubId,
 *          template, intentId, title
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadSiteConfig } from "./lib/load-config.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const content = path.join(root, "content");
const siteConfig = loadSiteConfig(root);
const categorySeries = new Map(
  (siteConfig.categories || []).map((c, idx) => [c.id, c.series || `S${idx + 1}`])
);
const registry = JSON.parse(
  fs.readFileSync(path.join(content, "locales", "registry.json"), "utf8")
);

function resolveSeries(d) {
  return categorySeries.get(d.category) || "house";
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full));
    else if (ent.name.endsWith(".json")) out.push(full);
  }
  return out;
}

const SITE = siteConfig.siteUrl;

const intents = walk(path.join(content, "intents")).flatMap((f) => {
  const data = JSON.parse(fs.readFileSync(f, "utf8"));
  return data.intents || [];
});
const intentById = new Map(intents.map((i) => [i.id, i]));
let funnelRoles = {};
try {
  const funnelData = JSON.parse(
    fs.readFileSync(path.join(content, "meta", "funnel-roles.json"), "utf8")
  );
  funnelRoles = funnelData.roles || {};
} catch {
  funnelRoles = {};
}

const localeByCode = new Map(
  registry.locales.map((l) => [l.code, l])
);

const rows = [];
for (const file of walk(path.join(content, "documents"))) {
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  if (d.state !== "published" || d.indexPolicy !== "index") continue;
  const loc = localeByCode.get(d.locale);
  if (!loc?.enabled) continue;
  if (loc.defaultIndexPolicy === "noindex") {
    // thin / preview locales still listed but flagged
  }
  const segment = loc.urlSegment || d.locale;
  const url = `${SITE}/${segment}/${d.slug}/`;
  const intent = intentById.get(d.intentId);
  rows.push({
    url,
    locale: d.locale,
    slug: d.slug,
    translationKey: d.translationKey,
    category: d.category,
    series: resolveSeries(d),
    hubId: intent?.hubId || "",
    template: d.template,
    funnelRole: d.funnelRole || funnelRoles[d.slug] || "",
    intentId: d.intentId,
    title: d.title,
  });
}

rows.sort((a, b) => a.url.localeCompare(b.url));

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const outIdx = args.indexOf("--out");
const outPath =
  outIdx >= 0
    ? path.resolve(args[outIdx + 1])
    : path.join(
        root,
        "tmp",
        asJson ? "cluster-index.json" : "cluster-index.csv"
      );

fs.mkdirSync(path.dirname(outPath), { recursive: true });

if (asJson) {
  fs.writeFileSync(outPath, JSON.stringify(rows, null, 2), "utf8");
} else {
  const cols = [
    "url",
    "locale",
    "slug",
    "translationKey",
    "category",
    "series",
    "hubId",
    "template",
    "funnelRole",
    "intentId",
    "title",
  ];
  const esc = (v) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    cols.join(","),
    ...rows.map((r) => cols.map((c) => esc(r[c])).join(",")),
  ];
  fs.writeFileSync(outPath, lines.join("\n") + "\n", "utf8");
}

console.log(`Wrote ${rows.length} rows → ${path.relative(root, outPath)}`);
