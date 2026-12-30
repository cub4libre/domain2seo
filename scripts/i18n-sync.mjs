/**
 * Translation sync: keeps every enabled locale in step with the source locale
 * (zh-CN), where articles are written first.
 *
 *   node scripts/i18n-sync.mjs                 check all locales
 *   node scripts/i18n-sync.mjs ko              check one locale
 *   node scripts/i18n-sync.mjs ko slug-a ...   check some pages of one locale
 *   node scripts/i18n-sync.mjs --fix [ko ...]  rewrite the mechanical fields
 *   node scripts/i18n-sync.mjs --stamp         record "synced from this source version"
 *
 * What a translator writes: title, h1, description, the text inside blocks,
 * cover.alt, sources[].label (and locale-specific sources).
 * What --fix owns: id, slug, locale, intentId, template, category,
 * translationKey, state, indexPolicy, authors, dates, relations, map ids,
 * cover src/size. Those are copied from the source page and mapped to the
 * locale, so a translation cannot drift into another cluster by accident.
 *
 * Exit code 1 on errors (wrong-language text, links into another locale,
 * broken internal links). Missing and stale translations are warnings: a new
 * zh-CN article should not break the build, but it should be visible.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadSiteConfig } from "./lib/load-config.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOCS = path.join(root, "content", "documents");
const STATE_FILE = path.join(root, "content", "locales", "sync-state.json");
const siteConfig = loadSiteConfig(root);
const SOURCE = siteConfig.sourceLocale || "en";

const registry = JSON.parse(
  fs.readFileSync(path.join(root, "content", "locales", "registry.json"), "utf8")
);
const enabled = registry.locales.filter((l) => l.enabled).map((l) => l.code);

const args = process.argv.slice(2);
const FIX = args.includes("--fix");
const STAMP = args.includes("--stamp");
const QUIET = args.includes("--quiet");
const rest = args.filter((a) => !a.startsWith("--"));
const onlyLocale = rest[0];
const onlySlugs = new Set(rest.slice(1));
const targets = (onlyLocale ? [onlyLocale] : enabled).filter((l) => l !== SOURCE);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

function loadLocale(locale) {
  const dir = path.join(DOCS, locale);
  const out = new Map();
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    const file = path.join(dir, f);
    try {
      const data = readJson(file);
      out.set(data.slug || f.replace(/\.json$/, ""), { file, data });
    } catch (e) {
      out.set(f.replace(/\.json$/, ""), { file, data: null, parseError: e.message });
    }
  }
  return out;
}

/** Map source doc ID (doc_<sourceTok>_x) to target locale ID (doc_<targetTok>_x). */
function predictId(sourceId, locale) {
  const srcTok = SOURCE.replace(/-/g, "_");
  const tok = locale.replace(/-/g, "_");
  const prefix = `doc_${srcTok}_`;
  if (sourceId.startsWith(prefix)) return `doc_${tok}_${sourceId.slice(prefix.length)}`;
  return `doc_${tok}_${sourceId.replace(/^doc_/, "")}`;
}

/** Hash of what a translator would have to re-read if it changed. */
function contentHash(d) {
  const picked = {
    title: d.title,
    h1: d.h1,
    description: d.description,
    blocks: (d.blocks || []).map((b) => {
      const c = JSON.parse(JSON.stringify(b));
      for (const it of c.items || []) {
        delete it.images;
        delete it.image;
      }
      return c;
    }),
    sources: (d.sources || []).map((s) => s.url),
  };
  return crypto.createHash("sha1").update(JSON.stringify(picked)).digest("hex").slice(0, 12);
}

/** All strings a reader sees, with a path for error messages. */
function readerStrings(d) {
  const out = [];
  const push = (where, s) => {
    if (typeof s === "string" && s.trim()) out.push({ where, text: s });
  };
  push("title", d.title);
  push("h1", d.h1);
  push("description", d.description);
  push("cover.alt", d.cover?.alt);
  for (const b of d.blocks || []) {
    const at = `${b.type}#${b.id}`;
    push(at, b.text);
    push(at, b.context);
    push(at, b.verdict);
    push(at, b.optionA);
    push(at, b.optionB);
    (b.items || []).forEach((it, i) => {
      if (typeof it === "string") return push(`${at}[${i}]`, it);
      for (const k of ["label", "value", "note", "text", "verify", "question", "answer"]) {
        push(`${at}[${i}].${k}`, it[k]);
      }
      for (const img of it.images || []) {
        push(`${at}[${i}].image.alt`, img.alt);
        push(`${at}[${i}].image.caption`, img.caption);
      }
    });
    (b.rows || []).forEach((r, i) => {
      for (const k of ["dimension", "a", "b"]) push(`${at}.rows[${i}].${k}`, r[k]);
    });
  }
  (d.sources || []).forEach((s, i) => push(`sources[${i}].label`, s.label));
  return out;
}

/* —— Script checks —— */
const HAN = /[\u3400-\u9fff]/;
const KANA = /[\u3040-\u30ff]/;
const HANGUL = /[\uac00-\ud7a3]/;
const VI_MARKS = /[ăâđêôơưĂÂĐÊÔƠƯạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/;
/** Characters that exist only in Simplified Chinese — none of these belong in zh-TW. */
const SIMPLIFIED_ONLY =
  /[币欧说这为发问题费现货仓账户开关买卖认证码网页链资产风险转络额应该请选择设计类实际钱银录册时间个们会对无还没进过与让给从两么报单双处战机构监标订记备续总价优势杠亏损赚赔变动态级条规则须顺营销广绑邮验输击点载虚拟称较轻稳强维护历数图书长线组织纪习惯练学觉观见电脑话讯号种档来东车门马红绿蓝领导读写听语词译难简体满场况质别够气边远运连达适递释锁错键闭闻队阶陆随隐预频颜飞骗鲜齐龙龄国区内汇盘涨确仅尽获权杂复当独担检询诈举义务团协议责奖励节约签结经济细终统绝继缴罚联补装误调谁课负财贵贷购贴软违针钟项顾显属帮归执扩挂换断旧暂术极样欢决浏润渐灵热状环础积竞笔纳绍绩综缓编缩职脱虑虽视览讨讲许论访评识试详谓趋踪轮辅迟逻钮阅韩]/;
const ZH_TW_MAINLAND_TERMS = /計算器|歐易|節點站|靠譜|搞定|給力|翻牆/g;
const FULLWIDTH_PUNCT = /[，。！？；：（）【】「」《》、]/;

const scriptRules = {
  en(text) {
    if (HAN.test(text) || KANA.test(text) || HANGUL.test(text)) return "non-Latin characters in English text";
    if (FULLWIDTH_PUNCT.test(text)) return "full-width punctuation in English text";
  },
  vi(text) {
    if (HAN.test(text) || KANA.test(text) || HANGUL.test(text)) return "CJK characters in Vietnamese text";
    if (FULLWIDTH_PUNCT.test(text)) return "full-width punctuation in Vietnamese text";
  },
  ko(text) {
    if (HAN.test(text) || KANA.test(text)) return "Chinese/Japanese characters in Korean text";
    if (FULLWIDTH_PUNCT.test(text)) return "full-width (Chinese) punctuation in Korean text";
  },
  "zh-TW"(text) {
    const m = text.match(new RegExp(SIMPLIFIED_ONLY.source, "g"));
    if (m) return `Simplified characters in Traditional text: ${[...new Set(m)].join("")}`;
    const mw = text.match(ZH_TW_MAINLAND_TERMS);
    if (mw) return `Mainland term in zh-TW text: ${[...new Set(mw)].join(", ")}`;
  },
};

/** Whole-document sanity: the page must actually be written in its language. */
function wholeDocRule(locale, all) {
  if (locale === "ko" && !HANGUL.test(all)) return "no Hangul anywhere — page is not Korean";
  if (locale === "vi" && !VI_MARKS.test(all)) return "no Vietnamese diacritics anywhere — page is not Vietnamese";
  if (locale === "zh-TW" && !HAN.test(all)) return "no Chinese characters anywhere";
}

/** Locale-specific URL leak checks (extend with your own provider URLs if needed). */
const MAINLAND_ONLY = [];

const LINK_RE = /\]\((\/[^)\s]*)\)/g;
const BARE_PATH_RE = /(?:^|[\s(（:：])(\/(?:en|zh-CN|zh-TW|vi|ko|ja|es|pt-BR)\/[a-z0-9\-/]*)/g;

/** Intentionally shared cross-locale tool paths, if any. */
const BORROWED_TOOL_PATHS = {};

function checkDoc(locale, d, slugsInLocale, report) {
  const strings = readerStrings(d);
  const rule = scriptRules[locale];
  const all = strings.map((s) => s.text).join("\n");
  const whole = wholeDocRule(locale, all);
  if (whole) report.error(whole);

  for (const { where, text } of strings) {
    const bad = rule?.(text);
    if (bad) report.error(`${where}: ${bad} — "${text.slice(0, 60)}"`);

    for (const [re, msg] of MAINLAND_ONLY) {
      if (re.test(text)) report.error(`${where}: ${msg}`);
    }

    const paths = [];
    for (const m of text.matchAll(LINK_RE)) paths.push(m[1]);
    for (const m of text.matchAll(BARE_PATH_RE)) paths.push(m[1]);
    for (const p of new Set(paths)) {
      const seg = p.split("/").filter(Boolean);
      if (seg[0] !== locale) {
        if (BORROWED_TOOL_PATHS[locale]?.has(p)) continue;
        report.error(`${where}: internal link ${p} points outside /${locale}/`);
        continue;
      }
      if (!p.endsWith("/")) report.error(`${where}: internal link ${p} needs a trailing slash`);
      if (seg[1] === "tools" || seg[1] === "topics" || seg[1] === "research" || seg.length === 1) continue;
      // A page that exists in zh-CN but not here yet is reported once, as a
      // missing translation — only a slug nobody has is a broken link.
      if (!slugsInLocale.has(seg[1]) && !source.has(seg[1])) {
        report.error(`${where}: internal link ${p} — no page "${seg[1]}"`);
      }
    }
  }

  for (const b of d.blocks || []) {
    for (const it of b.items || []) {
      for (const img of [...(it.images || []), ...(it.image ? [it.image] : [])]) {
        if (!img.src?.startsWith(`/content/${locale}/`)) {
          report.error(`${b.type}#${b.id}: step image ${img.src} belongs to another locale`);
        }
      }
    }
  }
  for (const s of d.sources || []) {
    for (const [re, msg] of MAINLAND_ONLY) if (re.test(s.url)) report.error(`sources: ${msg} (${s.url})`);
    if (!/^https:\/\//.test(s.url)) report.error(`sources: ${s.url} is not an https URL`);
  }
}

/** Shape comparison with the source page: same blocks, roughly the same depth. */
function compareShape(src, d, report) {
  const seq = (x) => (x.blocks || []).map((b) => b.type).join(",");
  if (seq(src) !== seq(d)) {
    report.warn(`block order differs from ${SOURCE}: ${seq(d)} (${SOURCE}: ${seq(src)})`);
    return;
  }
  src.blocks.forEach((sb, i) => {
    const tb = d.blocks[i];
    const sn = (sb.items || sb.rows || []).length;
    const tn = (tb.items || tb.rows || []).length;
    if (sn && tn < Math.ceil(sn * 0.7)) {
      report.warn(`${tb.type}#${tb.id}: ${tn} items, ${SOURCE} has ${sn} — looks condensed`);
    }
  });
}

const KEY_ORDER = [
  "id", "slug", "locale", "intentId", "template", "category", "title", "h1", "description",
  "publishedAt", "reviewedAt", "updatedAt", "state", "indexPolicy", "translationKey", "authors",
  "blocks", "relations", "cover", "sources",
];

function fixDoc(locale, src, d, idFor, today) {
  const out = { ...d };
  out.id = idFor(src.id);
  out.slug = src.slug;
  out.locale = locale;
  out.intentId = src.intentId;
  out.template = src.template;
  out.category = src.category;
  out.translationKey = src.translationKey;
  out.state = src.state;
  out.indexPolicy = src.indexPolicy;
  if (src.authors) out.authors = src.authors;
  out.publishedAt = d.publishedAt && /^\d{4}-\d{2}-\d{2}$/.test(d.publishedAt) ? d.publishedAt : today;
  out.reviewedAt = [src.reviewedAt, d.reviewedAt].filter(Boolean).sort().pop() || today;
  out.relations = (src.relations || []).map((r) => ({ toDocumentId: idFor(r.toDocumentId), type: r.type }));

  out.blocks = (d.blocks || []).map((b, i) => {
    const sb = (src.blocks || [])[i];
    const nb = { ...b };
    if (sb && sb.type === b.type) nb.id = sb.id;
    if (b.type === "map") {
      nb.items = (b.items || []).map((it, j) => {
        const sIt = sb?.type === "map" && (sb.items || []).length === (b.items || []).length ? sb.items[j] : null;
        return {
          documentId: idFor(sIt ? sIt.documentId : it.documentId),
          label: it.label,
          relation: sIt ? sIt.relation : it.relation,
        };
      });
    }
    if (b.type === "steps") {
      nb.items = (b.items || []).map((it, j) => ({ ...it, order: j + 1 }));
    }
    return nb;
  });

  if (src.cover) {
    out.cover = {
      src: `/content/${locale}/${src.slug}/cover.jpg`,
      alt: d.cover?.alt || d.h1,
      width: src.cover.width,
      height: src.cover.height,
    };
  }
  if (out.sources) {
    out.sources = out.sources.map((s) => ({
      label: s.label,
      url: s.url,
      reviewedAt: /^\d{4}-\d{2}-\d{2}$/.test(s.reviewedAt || "") ? s.reviewedAt : today,
    }));
  }

  const ordered = {};
  for (const k of KEY_ORDER) if (out[k] !== undefined) ordered[k] = out[k];
  for (const k of Object.keys(out)) if (!(k in ordered)) ordered[k] = out[k];
  return ordered;
}

/* —— Run —— */
const source = loadLocale(SOURCE);
const sourceIds = new Map([...source.values()].map((s) => [s.data.id, s.data]));
const state = fs.existsSync(STATE_FILE) ? readJson(STATE_FILE) : { source: SOURCE, pages: {} };
const today = new Date().toISOString().slice(0, 10);

let errorCount = 0;
let warnCount = 0;
const lines = [];

for (const locale of targets) {
  const docs = loadLocale(locale);
  const slugs = new Set([...docs.keys()]);
  // Every slug the locale will have once the translation set is complete —
  // links to pages still being written are reported as "missing page", not as typos.
  // Always derive locale ids from zh-CN source ids (doc_zh_CN_x → doc_ko_x).
  // Do NOT keep an existing id that still starts with doc_zh_CN_ / wrong locale —
  // that collides across languages and fails audit:content.
  const idFor = (sourceId) => {
    if (sourceIds.has(sourceId)) return predictId(sourceId, locale);
    return sourceId; // already a locale id, or unknown
  };

  const missing = [];
  const stale = [];
  let unstamped = 0;
  let checked = 0;

  for (const [slug, { data: src }] of source) {
    if (onlySlugs.size && !onlySlugs.has(slug)) continue;
    const entry = docs.get(slug);
    if (!entry) {
      missing.push(slug);
      continue;
    }
    const report = {
      error: (m) => { errorCount++; lines.push(`ERROR ${locale}/${slug}: ${m}`); },
      warn: (m) => { warnCount++; lines.push(`warn  ${locale}/${slug}: ${m}`); },
    };
    if (!entry.data) {
      report.error(`invalid JSON — ${entry.parseError}`);
      continue;
    }
    let d = entry.data;

    if (FIX) {
      const fixed = fixDoc(locale, src, d, idFor, today);
      const before = JSON.stringify(d);
      const after = JSON.stringify(fixed);
      if (before !== after) {
        fixed.updatedAt = new Date().toISOString();
        fs.writeFileSync(entry.file, JSON.stringify(fixed, null, 2) + "\n", "utf8");
        lines.push(`fixed ${locale}/${slug}`);
      }
      d = fixed;
    } else {
      for (const k of ["slug", "intentId", "template", "category", "translationKey", "indexPolicy"]) {
        if (d[k] !== src[k]) report.error(`${k} is "${d[k]}", ${SOURCE} has "${src[k]}" (run --fix)`);
      }
      if (d.locale !== locale) report.error(`locale is "${d.locale}" (run --fix)`);
      const want = (src.relations || []).map((r) => `${idFor(r.toDocumentId)}:${r.type}`).sort().join("|");
      const have = (d.relations || []).map((r) => `${r.toDocumentId}:${r.type}`).sort().join("|");
      if (want !== have) report.warn(`relations differ from ${SOURCE} (run --fix)`);
    }

    checkDoc(locale, d, slugs, report);
    compareShape(src, d, report);
    checked++;

    const hash = contentHash(src);
    const rec = state.pages?.[src.translationKey]?.[locale];
    if (STAMP) {
      state.pages ??= {};
      state.pages[src.translationKey] ??= {};
      state.pages[src.translationKey][locale] = { from: hash, at: today };
    } else if (rec && rec.from !== hash) {
      stale.push(slug);
    } else if (!rec) {
      unstamped++;
    }
  }

  // Pages that exist only in this locale are fine (en writes some first) — just say so.
  const extra = [...docs.values()]
    .filter((e) => e.data && ![...source.values()].some((s) => s.data.translationKey === e.data.translationKey))
    .map((e) => e.data.slug);

  lines.push(
    `${locale}: ${checked} checked, ${missing.length} missing, ${STAMP ? 0 : stale.length} stale` +
      (extra.length ? `, ${extra.length} locale-only` : "")
  );
  if (missing.length) {
    warnCount++;
    lines.push(`warn  ${locale}: not translated yet — ${missing.join(", ")}`);
  }
  if (!STAMP && stale.length) {
    warnCount++;
    lines.push(`warn  ${locale}: ${SOURCE} changed since last sync — ${stale.join(", ")}`);
  }
  if (!STAMP && unstamped && !onlySlugs.size) {
    warnCount++;
    lines.push(`warn  ${locale}: ${unstamped} page(s) have no sync record — review them, then run --stamp`);
  }
}

if (STAMP) {
  // Drop records for pages or locales that no longer exist.
  const keys = new Set([...source.values()].map((s) => s.data.translationKey));
  for (const k of Object.keys(state.pages || {})) if (!keys.has(k)) delete state.pages[k];
  const sorted = { source: SOURCE, pages: {} };
  for (const k of Object.keys(state.pages).sort()) sorted.pages[k] = state.pages[k];
  fs.writeFileSync(STATE_FILE, JSON.stringify(sorted, null, 2) + "\n", "utf8");
  lines.push(`stamped ${STATE_FILE.replace(root + path.sep, "")}`);
}

const shown = QUIET ? lines.filter((l) => !l.startsWith("fixed")) : lines;
console.log(shown.join("\n"));
console.log(
  targets.length === 0
    ? `i18n: single-locale site (${SOURCE}) — nothing to sync`
    : errorCount || warnCount
      ? `\ni18n: ${errorCount} error(s), ${warnCount} warning(s)`
      : `\ni18n: all locales in sync with ${SOURCE}`
);
process.exit(errorCount ? 1 : 0);
