/**
 * Content integrity audit for site content root.
 * Usage: node scripts/audit-content.mjs
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadSiteConfig } from "./lib/load-config.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const content = path.join(root, "content");
const siteConfig = loadSiteConfig(root);
const freshnessCats = new Set(siteConfig.gsc?.freshnessCategories || []);
const registry = JSON.parse(
  fs.readFileSync(path.join(content, "locales", "registry.json"), "utf8")
);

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

const intents = walk(path.join(content, "intents")).flatMap((f) => {
  const data = JSON.parse(fs.readFileSync(f, "utf8"));
  return data.intents || [];
});
const docs = walk(path.join(content, "documents")).map((f) => ({
  file: f,
  data: JSON.parse(fs.readFileSync(f, "utf8")),
}));

const errors = [];
const warnings = [];
/** Facts worth knowing that need no fix (coverage, optional metadata). */
const notes = [];
const intentIds = new Set(intents.map((i) => i.id));
const docIds = new Set();
const localeSlug = new Set();
const translationLocale = new Set();

for (const { file, data: d } of docs) {
  const rel = path.relative(root, file);
  if (docIds.has(d.id)) errors.push(`duplicate doc id ${d.id} (${rel})`);
  docIds.add(d.id);

  const key = `${d.locale}::${d.slug}`;
  if (localeSlug.has(key)) errors.push(`duplicate locale+slug ${key}`);
  localeSlug.add(key);

  const expectedName = `${d.slug}.json`;
  if (path.basename(file) !== expectedName) {
    warnings.push(
      `${d.id}: filename ${path.basename(file)} should be ${expectedName}`
    );
  }

  const tk = `${d.translationKey}::${d.locale}`;
  if (translationLocale.has(tk)) {
    errors.push(`duplicate translationKey+locale ${tk}`);
  }
  translationLocale.add(tk);

  if (!intentIds.has(d.intentId)) {
    errors.push(`${d.id}: intentId ${d.intentId} missing from intents`);
  }

  const intent = intents.find((i) => i.id === d.intentId);
  if (intent && intent.type !== d.template) {
    errors.push(
      `${d.id}: template ${d.template} != intent.type ${intent.type}`
    );
  }

  const map = d.blocks?.find((b) => b.type === "map");
  if (d.template === "hub" && !map) {
    errors.push(`${d.id}: hub missing map block`);
  }
  if (d.template === "do") {
    const steps = d.blocks?.find((b) => b.type === "steps");
    if (!steps) errors.push(`${d.id}: do missing steps`);
    else if ((steps.items?.length ?? 0) < 3) {
      warnings.push(`${d.id}: do has <3 steps`);
    }
  }
}

const idSet = new Set(docs.map((d) => d.data.id));
for (const { data: d } of docs) {
  for (const reln of d.relations || []) {
    if (!idSet.has(reln.toDocumentId)) {
      errors.push(`${d.id}: relation -> missing ${reln.toDocumentId}`);
    }
  }
  const map = d.blocks?.find((b) => b.type === "map");
  if (map?.items) {
    for (const item of map.items) {
      if (!idSet.has(item.documentId)) {
        errors.push(`${d.id}: map -> missing ${item.documentId}`);
      }
    }
  }
}

const enabled = new Set(
  registry.locales.filter((l) => l.enabled).map((l) => l.code)
);
const THIN_MIN = 3;
for (const code of enabled) {
  const loc = registry.locales.find((l) => l.code === code);
  const localeDocs = docs.filter((d) => d.data.locale === code);
  if (localeDocs.length === 0) continue;
  const indexable = localeDocs.filter(
    (d) => d.data.state === "published" && d.data.indexPolicy === "index"
  );
  const hasHub = indexable.some((d) => d.data.template === "hub");
  if (!hasHub) warnings.push(`enabled locale ${code} has docs but no hub`);
  if (
    loc?.defaultIndexPolicy === "index" &&
    !hasHub &&
    indexable.length < THIN_MIN
  ) {
    warnings.push(
      `thin locale ${code}: no hub and only ${indexable.length} indexable docs (< ${THIN_MIN}) — excluded from sitemap`
    );
  }
}

const byKey = new Map();
for (const { data: d } of docs) {
  if (!byKey.has(d.translationKey)) byKey.set(d.translationKey, new Set());
  byKey.get(d.translationKey).add(d.locale);
}
// Translation coverage is a plan, not a defect: one line per locale instead of
// one warning per missing page (79 of them used to bury the real warnings).
for (const code of enabled) {
  const have = [...byKey.values()].filter((locs) => locs.has(code)).length;
  notes.push(`translations: ${code} has ${have} of ${byKey.size} pages`);
}

/* —— Hub records (content/hubs) ↔ hub pages —— */
const hubRecords = walk(path.join(content, "hubs")).map((f) => ({
  file: path.relative(root, f),
  data: JSON.parse(fs.readFileSync(f, "utf8")),
}));
const hubRecordById = new Map(hubRecords.map((h) => [h.data.id, h.data]));
for (const hid of new Set(intents.map((i) => i.hubId).filter(Boolean))) {
  if (!hubRecordById.has(hid)) {
    errors.push(
      `hubId ${hid} is used by intents but has no record in content/hubs — Studio cannot attach articles to it`
    );
  }
}
for (const { file, data: hub } of hubRecords) {
  const pages = docs.filter(
    (d) => d.data.template === "hub" && d.data.slug === hub.slug
  );
  if (pages.length === 0) {
    warnings.push(`${file}: no hub page with slug "${hub.slug}" in any locale`);
  }
  for (const { data: page } of pages) {
    const intent = intents.find((i) => i.id === page.intentId);
    if (intent?.hubId && intent.hubId !== hub.id) {
      errors.push(
        `${file}: hub page ${page.id} belongs to ${intent.hubId}, record says ${hub.id}`
      );
    }
    if (hub.category && page.category !== hub.category) {
      warnings.push(
        `${file}: category "${hub.category}" but hub page ${page.id} is in "${page.category}"`
      );
    }
  }
}

/* —— Covers: file exists, and is not another language's image —— */
// Covers carry words. The same file under two locales means one of them shows
// a title in the wrong language (found: the zh-CN hub cover on vi and zh-TW).
const coverByHash = new Map();
for (const { data: d } of docs) {
  if (!d.cover?.src) continue;
  const file = path.join(root, "public", d.cover.src);
  if (!fs.existsSync(file)) {
    errors.push(`${d.id}: cover file missing: ${d.cover.src}`);
    continue;
  }
  const hash = crypto.createHash("sha1").update(fs.readFileSync(file)).digest("hex");
  if (!coverByHash.has(hash)) coverByHash.set(hash, []);
  coverByHash.get(hash).push(d);
}
for (const group of coverByHash.values()) {
  const locales = [...new Set(group.map((d) => d.locale))];
  if (locales.length < 2) continue;
  warnings.push(
    `same cover image used in ${locales.join(", ")} (${group[0].slug}) — the text on it is in one language only; render a cover per locale`
  );
}

/* —— Sources on exchange guides —— */
// Fees, steps and screens change on the exchange's side. A guide should show
// what it was checked against: a sources list, or at least an official link in
// the text. Only the guides with neither are warned about.
const missingSources = new Map();
const bodyLinksOnly = new Map();
for (const { data: d } of docs) {
  if (d.state !== "published" || d.indexPolicy !== "index") continue;
  const intent = intents.find((i) => i.id === d.intentId);
  if ((!freshnessCats.has(d.category) && intent?.riskLevel !== "high") || d.template === "hub") continue;
  if ((d.sources || []).length > 0) continue;
  const hasBodyLink = /\]\(https?:\/\//.test(JSON.stringify(d.blocks || []));
  const bucket = hasBodyLink ? bodyLinksOnly : missingSources;
  if (!bucket.has(d.locale)) bucket.set(d.locale, []);
  bucket.get(d.locale).push(d.slug);
}
for (const [loc, slugs] of missingSources) {
  warnings.push(
    `time-sensitive/high-risk guides with no sources and no official link (${loc}): ${slugs.join(", ")}`
  );
}
for (const [loc, slugs] of bodyLinksOnly) {
  notes.push(
    `time-sensitive/high-risk guides without a sources list, official links in body only (${loc}): ${slugs.join(", ")}`
  );
}

/* —— Cluster edge integrity (Hub ↔ Do ↔ satellites) —— */
const intentById = new Map(intents.map((i) => [i.id, i]));

function isIndexable(d) {
  return d.state === "published" && d.indexPolicy === "index";
}

function hubIdOf(d) {
  return intentById.get(d.intentId)?.hubId || null;
}

/** Formal hubId clusters (e.g. position-sizing). */
const hubClusters = new Map();
for (const { data: d } of docs) {
  if (!isIndexable(d)) continue;
  const hid = hubIdOf(d);
  if (!hid) continue;
  const key = `${hid}::${d.locale}`;
  if (!hubClusters.has(key)) hubClusters.set(key, []);
  hubClusters.get(key).push(d);
}

for (const [key, members] of hubClusters) {
  const [hid, loc] = key.split("::");
  const hubs = members.filter((d) => d.template === "hub");
  const spokes = members.filter((d) => d.template !== "hub");

  if (hubs.length === 0 && spokes.length >= 2) {
    errors.push(
      `cluster ${hid} (${loc}): ${spokes.length} spokes but no hub document`
    );
  } else if (hubs.length === 0 && spokes.length === 1) {
    warnings.push(
      `cluster ${hid} (${loc}): single spoke ${spokes[0].id} has no hub`
    );
  } else if (hubs.length > 1) {
    warnings.push(
      `cluster ${hid} (${loc}): multiple hubs ${hubs.map((h) => h.id).join(", ")}`
    );
  }

  const hub = hubs[0];
  if (!hub) continue;

  const mapIds = new Set(
    (hub.blocks?.find((b) => b.type === "map")?.items || []).map(
      (i) => i.documentId
    )
  );
  const hubRelIds = new Set(
    (hub.relations || []).map((r) => r.toDocumentId)
  );

  for (const spoke of spokes) {
    const parent = (spoke.relations || []).find((r) => r.type === "parent_hub");
    if (!parent) {
      errors.push(
        `${spoke.id}: missing parent_hub → hub in cluster ${hid}`
      );
    } else if (parent.toDocumentId !== hub.id) {
      errors.push(
        `${spoke.id}: parent_hub → ${parent.toDocumentId}, expected ${hub.id}`
      );
    }

    if (!mapIds.has(spoke.id) && !hubRelIds.has(spoke.id)) {
      warnings.push(
        `cluster ${hid} (${loc}): hub ${hub.id} map/relations missing spoke ${spoke.id}`
      );
    }
  }

  const dos = spokes
    .map((d) => ({ d, intent: intentById.get(d.intentId) }))
    .filter((x) => x.d.template === "do" || x.intent?.type === "do")
    .sort(
      (a, b) => (b.intent?.businessValue ?? 0) - (a.intent?.businessValue ?? 0)
    );
  const primaryDo = dos[0]?.d;
  if (primaryDo && !mapIds.has(primaryDo.id) && !hubRelIds.has(primaryDo.id)) {
    warnings.push(
      `cluster ${hid} (${loc}): hub missing primary do ${primaryDo.id}`
    );
  }

  const calc = spokes.find(
    (d) =>
      /calculator|计算器/.test(
        [
          d.slug,
          d.translationKey,
          d.h1,
          intentById.get(d.intentId)?.canonicalPhrase,
        ]
          .filter(Boolean)
          .join(" ")
      )
  );
  if (primaryDo && calc) {
    const linked = (primaryDo.relations || []).some(
      (r) => r.toDocumentId === calc.id
    );
    if (!linked) {
      warnings.push(
        `cluster ${hid} (${loc}): primary do ${primaryDo.id} should relate → calculator ${calc.id}`
      );
    }
  }
}

/** Soft category clusters without formal hubId: warn when many docs, no hub. */
const catClusters = new Map();
for (const { data: d } of docs) {
  if (!isIndexable(d) || hubIdOf(d)) continue;
  const key = `${d.category}::${d.locale}`;
  if (!catClusters.has(key)) catClusters.set(key, []);
  catClusters.get(key).push(d);
}
for (const [key, members] of catClusters) {
  if (members.length < 3) continue;
  const hasHub = members.some((d) => d.template === "hub");
  if (!hasHub) {
    warnings.push(
      `category cluster ${key}: ${members.length} indexable docs, no hub — consider Hub + parent_hub edges`
    );
  } else {
    const hub = members.find((d) => d.template === "hub");
    for (const spoke of members.filter((d) => d.template !== "hub")) {
      const parent = (spoke.relations || []).find((r) => r.type === "parent_hub");
      if (!parent) {
        warnings.push(
          `${spoke.id}: in ${key} with hub ${hub.id} but missing parent_hub`
        );
      }
    }
  }
}

/* —— Tool surface registry —— */
const TOOL_PATH_RE = /^\/\{locale\}\/tools\/[a-z0-9-]+\/$/;
const toolIntents = intents.filter((i) => i.surface === "tool");
for (const t of toolIntents) {
  if (!t.canonicalPath) {
    errors.push(`${t.id}: surface=tool missing canonicalPath`);
  } else if (!TOOL_PATH_RE.test(t.canonicalPath)) {
    errors.push(
      `${t.id}: canonicalPath "${t.canonicalPath}" must match /{locale}/tools/<slug>/`
    );
  }
  const indexableForTool = docs.filter(
    (x) =>
      x.data.intentId === t.id &&
      x.data.state === "published" &&
      x.data.indexPolicy === "index"
  );
  if (indexableForTool.length > 0) {
    warnings.push(
      `${t.id}: tool surface still has indexable doc(s) ${indexableForTool
        .map((x) => x.data.id)
        .join(", ")} — prefer noindex redirect + /tools/ canonical`
    );
  }
}

/* —— Near-synonym intent gate (warn-only) —— */
function normPhrase(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[\s\u3000]+/g, " ")
    .trim();
}

function phraseTokens(s) {
  const t = normPhrase(s);
  const out = new Set();
  for (const w of t.match(/[a-z0-9]+/g) || []) {
    if (w.length >= 3) out.add(w);
  }
  for (const run of t.match(/[\u4e00-\u9fff]+/g) || []) {
    if (run.length === 1) out.add(run);
    else {
      for (let i = 0; i < run.length - 1; i++) out.add(run.slice(i, i + 2));
    }
  }
  return out;
}

function intentBagTokens(intent) {
  const all = new Set();
  for (const p of [intent.canonicalPhrase, ...(intent.synonymCluster || [])]) {
    for (const tok of phraseTokens(p)) all.add(tok);
  }
  return all;
}

function jaccard(a, b) {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

function phraseList(intent) {
  return [intent.canonicalPhrase, ...(intent.synonymCluster || [])]
    .map(normPhrase)
    .filter(Boolean);
}

const sortedIntents = [...intents].sort((a, b) => a.id.localeCompare(b.id));
for (let i = 0; i < sortedIntents.length; i++) {
  for (let j = i + 1; j < sortedIntents.length; j++) {
    const a = sortedIntents[i];
    const b = sortedIntents[j];
    const sameHub = a.hubId && a.hubId === b.hubId;
    const eitherHub = a.type === "hub" || b.type === "hub";
    const phrasesA = phraseList(a);
    const phrasesB = phraseList(b);
    const phraseHit = phrasesA.some((p) => phrasesB.includes(p));
    if (phraseHit) {
      warnings.push(
        `near-synonym: ${a.id} ↔ ${b.id} share an exact phrase — merge or drop one before publishing`
      );
      continue;
    }

    let pairHit = null;
    for (const pa of phrasesA) {
      for (const pb of phrasesB) {
        if (pa.length >= 6 && pb.length >= 6 && (pa.includes(pb) || pb.includes(pa))) {
          pairHit = `substring "${pa.length <= pb.length ? pa : pb}"`;
          break;
        }
        const pj = jaccard(phraseTokens(pa), phraseTokens(pb));
        if (pj >= 0.65) {
          pairHit = `phrase Jaccard ${pj.toFixed(2)} ("${pa}" ≈ "${pb}")`;
          break;
        }
      }
      if (pairHit) break;
    }
    // Hub map phrases legitimately nest spoke wording — skip substring noise.
    if (pairHit && !(eitherHub && pairHit.startsWith("substring"))) {
      warnings.push(
        `near-synonym: ${a.id} ↔ ${b.id} ${pairHit} — confirm distinct successCriteria before publishing`
      );
      continue;
    }

    const score = jaccard(intentBagTokens(a), intentBagTokens(b));
    const threshold = sameHub ? 0.72 : 0.48;
    if (score >= threshold) {
      warnings.push(
        `near-synonym: ${a.id} ↔ ${b.id} bag Jaccard ${score.toFixed(2)} (threshold ${threshold}${sameHub ? ", same hub" : ""}) — confirm distinct successCriteria`
      );
    }
  }
}

/* —— Two-hop funnel roles (configurable via site.config.json) —— */
const funnelCfg = siteConfig.funnel || { enabled: false };
const funnelMetaPath = path.join(content, "meta", "funnel-roles.json");
const funnelMeta = fs.existsSync(funnelMetaPath)
  ? JSON.parse(fs.readFileSync(funnelMetaPath, "utf8"))
  : { roles: {}, registerPathSlugs: [], registerNudgeSlugs: [] };
const funnelBySlug = funnelMeta.roles || {};
const registerPathSlugs = new Set(funnelMeta.registerPathSlugs || []);
const CODED_NEEDLES = Array.isArray(funnelCfg.codedUrlPatterns)
  ? funnelCfg.codedUrlPatterns.filter(Boolean)
  : [];
const PROMO_CODE = String(funnelCfg.promoCode || "").trim();
const PROMO_CODE_RE = PROMO_CODE
  ? new RegExp(`\\b${PROMO_CODE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`)
  : null;
const idToSlug = new Map(docs.map(({ data: d }) => [d.id, d.slug]));
const validRoles = new Set(["conversion", "reminder", "hub", "concept"]);

function hasCodedAffiliate(raw) {
  return CODED_NEEDLES.some((n) => raw.includes(n));
}

function hasRegisterPath(d, raw) {
  if (registerPathSlugs.size === 0) return true;
  for (const slug of registerPathSlugs) {
    if (raw.includes(`/${d.locale}/${slug}/`) || raw.includes(`/${slug}/`)) {
      return true;
    }
  }
  for (const rel of d.relations || []) {
    const slug = idToSlug.get(rel.toDocumentId);
    if (slug && registerPathSlugs.has(slug)) return true;
  }
  return false;
}

if (funnelCfg.enabled && funnelCfg.enforceInAudit !== false) {
  for (const { data: d } of docs) {
    if (d.state !== "published") continue;
    const canonical = funnelBySlug[d.slug];
    if (!canonical) {
      warnings.push(
        `${d.id}: slug "${d.slug}" missing from content/meta/funnel-roles.json — add a funnelRole`
      );
      continue;
    }
    if (!d.funnelRole) {
      warnings.push(
        `${d.id}: missing funnelRole (expected "${canonical}")`
      );
    } else if (!validRoles.has(d.funnelRole)) {
      errors.push(`${d.id}: invalid funnelRole "${d.funnelRole}"`);
    } else if (d.funnelRole !== canonical) {
      errors.push(
        `${d.id}: funnelRole "${d.funnelRole}" != catalog "${canonical}" for slug ${d.slug}`
      );
    }

    const role = d.funnelRole || canonical;
    const raw = JSON.stringify(d);
    const coded = hasCodedAffiliate(raw);
    const hasCode = PROMO_CODE_RE ? PROMO_CODE_RE.test(raw) : false;

    if (role === "conversion") {
      if (CODED_NEEDLES.length > 0 && !coded) {
        errors.push(
          `${d.id}: conversion page missing configured coded partner URL`
        );
      }
      if (PROMO_CODE_RE && !hasCode) {
        errors.push(`${d.id}: conversion page missing promo code "${PROMO_CODE}" in copy`);
      }
    } else {
      if (coded) {
        errors.push(
          `${d.id}: ${role} page must not include coded partner URLs (two-hop funnel only)`
        );
      }
      if (PROMO_CODE_RE && hasCode) {
        errors.push(
          `${d.id}: ${role} page must not print promo code "${PROMO_CODE}" (keep on conversion pages)`
        );
      }
      if (d.indexPolicy === "index" && !hasRegisterPath(d, raw)) {
        warnings.push(
          `${d.id}: ${role} page has no internal path to a conversion guide or main hub`
        );
      }
    }
  }
}

/* —— Contract quality gates (writing contract 10 v3) —— */
const PLACEHOLDER_RE = /\[CHECK\]|\bTODO\b|\bFIXME\b|待核对|待核對/i;
const STALE_REVIEW_DAYS = 90;
const CONV_DISCLOSURE = {
  "zh-CN": {
    voluntary: /自愿|可选/,
    commission: /佣金|返佣/,
    livePrevails: /以.*为准|注册页.*显示/,
  },
  "zh-TW": {
    voluntary: /自願|可選/,
    commission: /佣金|返佣|回饋/,
    livePrevails: /以.*為準|註冊頁.*顯示/,
  },
  en: {
    voluntary: /optional|voluntary/i,
    commission: /commission|referral|rebate|kickback/i,
    livePrevails: /shown|prevail|at sign-?up|on the .*page|official/i,
  },
  ko: {
    voluntary: /선택|자율/,
    commission: /수수료|커미션|할인|리베이트|보상/,
    livePrevails: /기준|표시|가입 화면|등록 화면/,
  },
  vi: {
    voluntary: /tự nguyện|tùy chọn/i,
    commission: /hoa hồng|hoàn phí/i,
    livePrevails: /hiển thị|theo .*trang|tại thời điểm/i,
  },
};
const nowMs = Date.now();

for (const { data: d } of docs) {
  if (d.state !== "published") continue;

  const visibleJson = JSON.stringify({
    title: d.title,
    h1: d.h1,
    description: d.description,
    blocks: d.blocks,
    coverAlt: d.cover?.alt,
    sources: d.sources,
  });
  const phHit = PLACEHOLDER_RE.exec(visibleJson);
  if (phHit) {
    errors.push(
      `${d.id}: unresolved placeholder "${phHit[0]}" in published content`
    );
  }

  const intentForDoc = intents.find((i) => i.id === d.intentId);
  const isFreshnessSensitive =
    freshnessCats.has(d.category) || intentForDoc?.riskLevel === "high";
  if (isFreshnessSensitive && d.template !== "hub") {
    if (!Array.isArray(d.sources) || d.sources.length === 0) {
      warnings.push(
        `${d.id}: time-sensitive/high-risk page missing official sources[]`
      );
    }
    const revMs = Date.parse(d.reviewedAt || "");
    if (
      Number.isNaN(revMs) ||
      (nowMs - revMs) / 86_400_000 > STALE_REVIEW_DAYS
    ) {
      warnings.push(
        `${d.id}: reviewedAt "${d.reviewedAt || "missing"}" is >${STALE_REVIEW_DAYS} days old — re-verify official rules`
      );
    }
  }

  const role = d.funnelRole || funnelBySlug[d.slug];
  const disclosureRules = CONV_DISCLOSURE[d.locale];
  if (role === "conversion" && disclosureRules) {
    const blocksJson = JSON.stringify(d.blocks || []);
    for (const [k, re] of Object.entries(disclosureRules)) {
      if (!re.test(blocksJson)) {
        warnings.push(
          `${d.id}: conversion page may be missing "${k}" disclosure (see 10 §3.2)`
        );
      }
    }
  }
}

console.log(`Audited ${docs.length} documents, ${intents.length} intents`);
if (errors.length) {
  console.error("\nERRORS:");
  for (const e of errors) console.error(" -", e);
}
if (warnings.length) {
  console.warn("\nWARNINGS:");
  for (const w of warnings) console.warn(" -", w);
}
if (notes.length) {
  console.log("\nNOTES (nothing to fix):");
  for (const n of notes) console.log(" -", n);
}
if (!errors.length && !warnings.length) {
  console.log("\nOK: no errors or warnings");
}
process.exit(errors.length ? 1 : 0);
