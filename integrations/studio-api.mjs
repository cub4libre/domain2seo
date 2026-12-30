import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { loadEnv } from "vite";
import {
  seoFindings,
  ruleGroupsFor,
  RULE_GROUPS,
  successCriteriaOk,
} from "./studio-rules.mjs";
import { AI_TEMPLATES, planArticle, draftArticle } from "./studio-ai.mjs";
import { analyzeGsc } from "../scripts/gsc-report.mjs";

const ROOT = process.cwd();
/** AI instructions, one editable file per job. Read on every call. */
const PROMPTS_DIR = path.join(ROOT, "prompts");
const CONTENT = path.join(ROOT, "content");
const INTENTS_DIR = path.join(CONTENT, "intents");
const HUBS_DIR = path.join(CONTENT, "hubs");
/** Intents with neither a hub nor a topic. Nothing is filed under an unrelated hub. */
const UNSORTED_INTENTS_PATH = path.join(INTENTS_DIR, "unsorted.json");
const DOCS_ROOT = path.join(CONTENT, "documents");
const REGISTRY_PATH = path.join(CONTENT, "locales", "registry.json");
/**
 * Editor working copies (autosave). Kept outside content/ on purpose: an
 * unfinished edit must never reach the build, and editing a published article
 * must not change the live version until the author publishes.
 */
const WORKCOPY_DIR = path.join(ROOT, ".studio", "drafts");
const WORKCOPY_ID = /^[a-zA-Z0-9_-]{1,120}$/;

import { loadSiteConfig } from "../scripts/lib/load-config.mjs";

const SITE_CFG = loadSiteConfig();
const FRESHNESS_CATS = new Set(SITE_CFG.gsc?.freshnessCategories || []);
const CATEGORY_SLUGS = Object.fromEntries(
  (SITE_CFG.categories || []).map((c) => [c.id, c.slug || c.id])
);

function walkJsonFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJsonFiles(full));
    else if (entry.name.endsWith(".json")) out.push(full);
  }
  return out;
}

function listHubs() {
  return walkJsonFiles(HUBS_DIR).map((f) => readJson(f));
}

function allIntents() {
  return walkJsonFiles(INTENTS_DIR).flatMap((f) => {
    const data = readJson(f);
    return (data.intents || []).map((intent) => ({
      ...intent,
      _file: f,
      _hubId: data.hubId,
    }));
  });
}

function intentsPathForHubId(hubId) {
  if (!hubId) return UNSORTED_INTENTS_PATH;
  for (const f of walkJsonFiles(INTENTS_DIR)) {
    const data = readJson(f);
    if (data.hubId === hubId) return f;
  }
  const hub = listHubs().find((h) => h.id === hubId);
  if (hub?.slug) return path.join(INTENTS_DIR, `${hub.slug}.json`);
  return UNSORTED_INTENTS_PATH;
}

/** Topic-aligned intent files for intents that are not under a hub. */
function intentsPathForCategory(category) {
  if (category && /^[a-z0-9-]+$/.test(category)) {
    return path.join(INTENTS_DIR, `${category}.json`);
  }
  return null;
}

/**
 * Hub record for an id. No fallback: answering with another hub's record used
 * to attach e.g. an exchange guide to the position-sizing hub page.
 */
function hubMetaForId(hubId) {
  if (!hubId) return null;
  return listHubs().find((h) => h.id === hubId) || null;
}

function categoryUrl(localeSegment, categoryId) {
  const slug = CATEGORY_SLUGS[categoryId] || categoryId || "basics";
  return `/${localeSegment}/topics/${slug}/`;
}

const REQUIRED = {
  hub: ["answer", "map"],
  know: ["answer", "facts"],
  know_simple: ["answer", "facts"],
  do: ["answer", "steps"],
  compare: ["answer", "comparison"],
  brand: ["answer"],
};

function env() {
  return {
    ...process.env,
    ...loadEnv("development", ROOT, ""),
  };
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  return JSON.parse(raw);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function llmConfig() {
  const e = env();
  const key = String(e.OPENAI_API_KEY || e.STUDIO_LLM_API_KEY || "").trim();
  // The sample value from .env.example is not a key.
  const apiKey = /^sk-your-key/i.test(key) ? "" : key;
  const baseUrl = String(
    e.OPENAI_BASE_URL || e.STUDIO_LLM_BASE_URL || "https://api.openai.com/v1"
  )
    .trim()
    .replace(/\/$/, "");
  const model = String(e.OPENAI_MODEL || e.STUDIO_LLM_MODEL || "gpt-4o-mini").trim();
  const rounds = Number(e.STUDIO_LLM_REVISIONS);
  return {
    apiKey,
    baseUrl,
    model,
    configured: Boolean(apiKey),
    /** How many times a draft that fails preflight is sent back for a rewrite. */
    maxRevisions: Number.isInteger(rounds) && rounds >= 0 && rounds <= 3 ? rounds : 1,
  };
}

async function googleSuggest(query, hl) {
  const url = `https://suggestqueries.google.com/complete/search?client=chrome&hl=${encodeURIComponent(
    hl
  )}&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Accept: "application/json,text/javascript,*/*",
    },
  });
  if (!res.ok) throw new Error(`google suggest HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data?.[1]) ? data[1].map(String) : [];
}

async function ddgSuggest(query) {
  const url = `https://duckduckgo.com/ac/?type=list&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    },
  });
  if (!res.ok) throw new Error(`ddg suggest HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data?.[1]) ? data[1].map(String) : [];
}

async function bingSuggest(query) {
  const url = `https://api.bing.com/osjson.aspx?query=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    },
  });
  if (!res.ok) throw new Error(`bing suggest HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data?.[1]) ? data[1].map(String) : [];
}

function addSuggestions(bag, items, phrase) {
  const q = phrase.toLowerCase();
  for (const item of items || []) {
    const s = String(item).trim();
    if (!s) continue;
    if (s.toLowerCase() === q) continue;
    bag.add(s);
  }
}

async function expandSynonyms({ phrase, locale }) {
  if (!phrase?.trim()) {
    return { ok: false, errors: ["phrase required"] };
  }
  const q = phrase.trim();
  // Suggestions are asked for in the article's language: Korean phrases get Korean
  // follow-ups (… 방법 / … 계산 / …란), not "how to …" glued onto Hangul.
  const hl = locale?.startsWith("zh") ? "zh-CN" : locale?.startsWith("ko") ? "ko" : "en";
  const stripped = q
    .replace(/^(如何|怎么|怎样|how to|what is)\s*/i, "")
    .replace(/\s*(하는\s*(?:방법|법)|방법|이란|란)\s*\??$/, "");

  const prefixes =
    hl === "zh-CN"
      ? [q, `${stripped} 怎么算`, `${stripped} 计算公式`, `什么是${stripped}`]
      : hl === "ko"
        ? [q, `${stripped} 방법`, `${stripped} 계산`, `${stripped}란`]
        : [q, `how to ${stripped}`, `${stripped} formula`, `${stripped} calculator`];

  const bag = new Set();
  const sources = [];

  for (const p of prefixes.slice(0, 4)) {
    try {
      const items = await googleSuggest(p, hl);
      sources.push({ source: "google", query: p, count: items.length });
      addSuggestions(bag, items, q);
    } catch (err) {
      sources.push({
        source: "google",
        query: p,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  for (const [name, fn] of [
    ["duckduckgo", ddgSuggest],
    ["bing", bingSuggest],
  ]) {
    try {
      const items = await fn(q);
      sources.push({ source: name, query: q, count: items.length });
      addSuggestions(bag, items, q);
    } catch (err) {
      sources.push({
        source: name,
        query: q,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const synonyms = [...bag].slice(0, 28);
  return {
    ok: true,
    phrase: q,
    synonyms,
    sources,
    note: "来自 Google / DuckDuckGo / Bing 自动补全；请删掉跑偏项，并决定哪些进 FAQ、哪些该另开 URL。",
  };
}

function extractJsonObject(text) {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error("LLM did not return valid JSON");
  }
}

const LLM_TIMEOUT_MS = 180000;

function llmHttpError(status, body) {
  const detail = String(body || "").replace(/\s+/g, " ").slice(0, 300);
  if (status === 401 || status === 403) return `AI 密钥无效或没有权限（HTTP ${status}）。检查 .env 里的 OPENAI_API_KEY。`;
  if (status === 404) return `AI 接口地址或模型名不对（HTTP 404）。检查 .env 里的 OPENAI_BASE_URL 和 OPENAI_MODEL。${detail}`;
  if (status === 429) return `AI 接口限流或余额不足（HTTP 429）。${detail}`;
  return `AI 接口返回 HTTP ${status}：${detail}`;
}

/** One chat completion that must come back as a JSON object. */
/** `cancel`: an AbortSignal that fires when the author gives up waiting. */
async function chatJson(messages, cancel) {
  const { apiKey, baseUrl, model, configured } = llmConfig();
  if (cancel?.aborted) return { ok: false, errors: ["已取消"] };
  if (!configured) {
    return {
      ok: false,
      errors: [
        "还没配置 AI 密钥。把 .env.example 复制为 .env，填入 OPENAI_API_KEY，再重启开发服务器。",
      ],
    };
  }

  const send = (extra) =>
    fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model, messages, ...extra }),
      signal: cancel
        ? AbortSignal.any([AbortSignal.timeout(LLM_TIMEOUT_MS), cancel])
        : AbortSignal.timeout(LLM_TIMEOUT_MS),
    });

  try {
    let res = await send({ temperature: 0.4, response_format: { type: "json_object" } });
    if (res.status === 400 || res.status === 422) {
      // Not every OpenAI-compatible provider or model accepts these two options.
      const body = await res.text();
      if (!/response_format|json_object|temperature|unsupported|not support/i.test(body)) {
        return { ok: false, errors: [llmHttpError(res.status, body)] };
      }
      res = await send({});
    }
    if (!res.ok) return { ok: false, errors: [llmHttpError(res.status, await res.text())] };

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content) return { ok: false, errors: ["AI 返回了空内容，请重试。"] };
    try {
      return { ok: true, data: extractJsonObject(content), model };
    } catch {
      return { ok: false, errors: ["AI 返回的不是合法的 JSON，请重试（或换一个模型）。"] };
    }
  } catch (err) {
    if (cancel?.aborted) return { ok: false, errors: ["已取消"] };
    const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
    return {
      ok: false,
      errors: [
        timedOut
          ? `AI 接口 ${LLM_TIMEOUT_MS / 1000} 秒内没有回应，请重试。`
          : `连不上 AI 接口（${baseUrl}）：${err instanceof Error ? err.message : String(err)}`,
      ],
    };
  }
}

/** Everything the rules and the AI need to know about the rest of the site. */
const FUNNEL_ROLES_PATH = path.join(CONTENT, "meta", "funnel-roles.json");

function loadFunnelCatalog() {
  try {
    return readJson(FUNNEL_ROLES_PATH);
  } catch {
    return { roles: {}, registerPathSlugs: [], registerNudgeSlugs: [] };
  }
}

const VALID_FUNNEL_ROLES = new Set(["conversion", "reminder", "hub", "concept"]);

function syncFunnelCatalogEntry({ slug, role, showRegisterNudge }) {
  const cleanSlug = String(slug || "").trim();
  const cleanRole = String(role || "").trim();
  if (!cleanSlug || !VALID_FUNNEL_ROLES.has(cleanRole)) {
    return { updated: false };
  }
  const catalog = loadFunnelCatalog();
  if (!catalog.roles || typeof catalog.roles !== "object") catalog.roles = {};
  if (!Array.isArray(catalog.registerPathSlugs)) catalog.registerPathSlugs = [];
  if (!Array.isArray(catalog.registerNudgeSlugs)) catalog.registerNudgeSlugs = [];

  const before = JSON.stringify(catalog);
  catalog.roles[cleanSlug] = cleanRole;

  if (cleanRole === "conversion" && !catalog.registerPathSlugs.includes(cleanSlug)) {
    catalog.registerPathSlugs.push(cleanSlug);
  }

  if (typeof showRegisterNudge === "boolean") {
    if (cleanRole === "conversion" || !showRegisterNudge) {
      catalog.registerNudgeSlugs = catalog.registerNudgeSlugs.filter((s) => s !== cleanSlug);
    } else if (!catalog.registerNudgeSlugs.includes(cleanSlug)) {
      catalog.registerNudgeSlugs.push(cleanSlug);
    }
  }

  const updated = JSON.stringify(catalog) !== before;
  if (updated) writeJson(FUNNEL_ROLES_PATH, catalog);
  return {
    updated,
    role: cleanRole,
    inNudge: catalog.registerNudgeSlugs.includes(cleanSlug),
  };
}

function siteIndex() {
  const registry = readJson(REGISTRY_PATH);
  const segment = (code) => registry.locales.find((l) => l.code === code)?.urlSegment ?? code;
  const intents = allIntents().map(({ _file, _hubId, ...intent }) => intent);
  const byId = new Map(intents.map((i) => [i.id, i]));
  return {
    documents: listDocuments().map((d) => {
      // A tool-surface intent lives at its tool URL; the article URL only redirects there.
      const tool = byId.get(d.intentId);
      const url =
        tool?.surface === "tool" && tool.canonicalPath
          ? tool.canonicalPath.replace("{locale}", segment(d.locale))
          : `/${segment(d.locale)}/${d.slug}/`;
      return { ...d, url };
    }),
    intents,
    funnel: loadFunnelCatalog(),
  };
}

function aiDeps(cancel) {
  const registry = readJson(REGISTRY_PATH);
  return {
    chat: (messages) => chatJson(messages, cancel),
    site: siteIndex(),
    preflight,
    promptsDir: PROMPTS_DIR,
    siteName: SITE_CFG.siteName,
    language: (code) => registry.locales.find((l) => l.code === code)?.label || code,
    maxRevisions: llmConfig().maxRevisions,
  };
}

function aiCategories(body) {
  const known = Object.keys(CATEGORY_SLUGS);
  const given = (Array.isArray(body?.categories) ? body.categories : [])
    .filter((c) => known.includes(c?.id))
    .map((c) => ({ id: c.id, label: String(c.label || c.id).slice(0, 120) }));
  return given.length ? given : known.map((id) => ({ id, label: id }));
}

/** POST /api/studio/plan — which kind of article a search question needs. */
function planForPhrase(body, cancel) {
  return planArticle(
    { phrase: body?.phrase, locale: body?.locale },
    { ...aiDeps(cancel), categories: aiCategories(body) }
  );
}

/** Fires when the browser drops the request before the answer was sent ("取消" in the editor). */
function clientGone(res) {
  const ctrl = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) ctrl.abort();
  });
  return ctrl.signal;
}

/** POST /api/studio/draft — full article, checked against preflight and revised once. */
function draftBlocks(body, cancel) {
  return draftArticle(
    {
      phrase: body?.phrase,
      locale: body?.locale,
      template: body?.template || body?.type || "do",
      successCriteria: body?.successCriteria,
      riskLevel: body?.riskLevel,
      category: Object.keys(CATEGORY_SLUGS).includes(body?.category) ? body.category : "basics",
      synonyms: body?.synonyms,
      docId: body?.docId,
      slug: /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(body?.slug || "")) ? body.slug : "",
      intentId: body?.intentId,
    },
    aiDeps(cancel)
  );
}

/** `findings` may be passed in by a caller that already ran the SEO rules. */
function validatePayload(payload, findings) {
  const errors = [];
  const { intent, document } = payload ?? {};
  if (!intent?.canonicalPhrase) errors.push("intent.canonicalPhrase required");
  if (!intent?.type) errors.push("intent.type required");
  if (!intent?.successCriteria) errors.push("intent.successCriteria required");
  else if (!successCriteriaOk(intent.successCriteria)) {
    errors.push(
      "intent.successCriteria must be testable (e.g. 读者能… / Reader can…)"
    );
  }
  if (!document?.slug) errors.push("document.slug required");
  if (!document?.locale) errors.push("document.locale required");
  if (!document?.title || !document?.h1) errors.push("document title/h1 required");
  if (!document?.description || document.description.length < 40) {
    errors.push("document.description must be ≥ 40 chars");
  }
  if (!document?.template) errors.push("document.template required");
  if (!Array.isArray(document?.blocks)) errors.push("document.blocks required");

  const need = REQUIRED[document?.template] ?? [];
  for (const t of need) {
    if (!document.blocks?.some((b) => b.type === t)) {
      errors.push(`missing required block: ${t}`);
    }
  }
  if (document?.template === "do") {
    const steps = document.blocks.find((b) => b.type === "steps");
    if (!steps || !steps.items || steps.items.length < 3) {
      errors.push("do steps should have ≥ 3 items");
    } else if (steps.items.some((s) => !String(s.text || "").trim())) {
      errors.push("do steps must have non-empty text");
    }
  }
  if (document?.template === "compare") {
    const cmp = document.blocks.find((b) => b.type === "comparison");
    if (!cmp) {
      errors.push("compare requires comparison block");
    } else {
      if (!cmp.optionA?.trim() || !cmp.optionB?.trim()) {
        errors.push("compare needs optionA and optionB");
      }
      if (!cmp.verdict?.trim()) errors.push("compare needs verdict");
      if (!cmp.rows || cmp.rows.length < 3) {
        errors.push("compare needs ≥ 3 dimension rows");
      }
    }
  }
  if (
    (document?.template === "know" || document?.template === "know_simple") &&
    document.blocks
  ) {
    const facts = document.blocks.find((b) => b.type === "facts");
    if (!facts?.items?.length) errors.push("know templates need ≥ 1 fact");
  }
  const answer = document?.blocks?.find((b) => b.type === "answer");
  if (answer && !String(answer.text || "").trim()) {
    errors.push("answer text required");
  }

  // Guard against path traversal / weird slugs
  if (document?.slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(document.slug)) {
    errors.push("document.slug must be lowercase kebab-case [a-z0-9-]");
  }

  // Same wording list as content-framework/validation/rules.ts (Korean: "스크린샷 포함" …).
  const claimsIllustrated =
    /图文|配图|illustrated|with\s+images?|(?:스크린샷|캡처|사진|이미지|그림)\s*(?:포함|첨부|으로\s*(?:보는|배우는|따라))/i.test(
      `${document?.title || ""} ${document?.h1 || ""}`
    );
  if (claimsIllustrated) {
    const steps = document?.blocks?.find((b) => b.type === "steps");
    const hasImg = steps?.items?.some(
      (s) => s.image?.src || (Array.isArray(s.images) && s.images.some((i) => i?.src))
    );
    if (!hasImg) {
      errors.push("标题含「图文/配图」时至少要有一张步骤配图");
    }
  }
  if (document?.template === "do") {
    const steps = document.blocks?.find((b) => b.type === "steps");
    for (const s of steps?.items || []) {
      const imgs = [
        ...(Array.isArray(s.images) ? s.images : []),
        ...(s.image ? [s.image] : []),
      ];
      for (const img of imgs) {
        if (img && (!img.src || !img.alt)) {
          errors.push(`步骤 ${s.order} 的配图需要 src 与 alt`);
        }
      }
    }
  }

  // Collision checks against on-disk docs (same locale)
  if (document?.locale && document?.slug && fs.existsSync(DOCS_ROOT)) {
    const localeDir = path.join(DOCS_ROOT, document.locale);
    if (fs.existsSync(localeDir)) {
      for (const file of fs.readdirSync(localeDir)) {
        if (!file.endsWith(".json")) continue;
        const existing = readJson(path.join(localeDir, file));
        if (!existing) continue;
        const sameDoc =
          file === `${document.slug}.json` ||
          (document.id && existing.id === document.id) ||
          existing.slug === document.slug;
        if (
          !sameDoc &&
          document.translationKey &&
          existing.translationKey === document.translationKey
        ) {
          errors.push(
            `translationKey "${document.translationKey}" already used by ${existing.id} in ${document.locale}`
          );
        }
      }
    }
  }

  // SEO rules that look at substance and at the rest of the site.
  for (const f of findings ?? seoFindings(payload, siteIndex())) {
    if (f.level === "error") errors.push(f.label);
  }
  return errors;
}

const ERROR_LABELS = {
  "intent.canonicalPhrase required": "缺少「用户会怎么搜」",
  "intent.type required": "缺少意图类型",
  "intent.successCriteria required": "缺少成功标准",
  "intent.successCriteria must be testable (e.g. 读者能… / Reader can…)":
    "成功标准要可检验：写成「读者能…」或 “Reader can…”",
  "document.slug required": "缺少网址段（slug）",
  "document.locale required": "缺少语言",
  "document title/h1 required": "缺少浏览器标题或页内主标题（H1）",
  "document.description must be ≥ 40 chars": "摘要描述不足 40 字",
  "document.template required": "缺少页面模板类型",
  "document.blocks required": "缺少正文 blocks",
  "do steps should have ≥ 3 items": "步骤类至少需要 3 步",
  "do steps must have non-empty text": "有步骤正文为空",
  "compare requires comparison block": "对比类缺少对比块",
  "compare needs optionA and optionB": "对比类需填写选项甲/乙",
  "compare needs verdict": "对比类需填写一句话裁决",
  "compare needs ≥ 3 dimension rows": "对比类至少需要 3 个维度",
  "know templates need ≥ 1 fact": "定义类至少需要 1 条要点",
  "answer text required": "开头结论（Answer）不能为空",
  "document.slug must be lowercase kebab-case [a-z0-9-]":
    "slug 必须是全小写短横线（kebab-case）",
  "标题含「图文/配图」时至少要有一张步骤配图":
    "标题含「图文/配图」时至少要有一张步骤配图",
};

function labelError(msg) {
  if (ERROR_LABELS[msg]) return ERROR_LABELS[msg];
  if (msg.startsWith("missing required block:")) {
    const t = msg.split(":")[1]?.trim();
    const names = {
      answer: "开头结论",
      steps: "操作步骤",
      facts: "要点表",
      comparison: "对比表",
      faq: "常见问题",
      boundaries: "边界",
      map: "主题地图",
    };
    return `缺少必选块：${names[t] || t}`;
  }
  if (msg.includes("translationKey")) return msg;
  if (msg.startsWith("步骤")) return msg;
  return msg;
}

function textBlobFromDoc(doc) {
  const parts = [doc?.title, doc?.h1, doc?.description];
  for (const b of doc?.blocks || []) {
    if (b.type === "answer") parts.push(b.text);
    if (b.type === "steps") {
      for (const s of b.items || []) {
        parts.push(s.text, s.verify);
      }
    }
    if (b.type === "facts") {
      for (const f of b.items || []) parts.push(f.label, f.value, f.note);
    }
    if (b.type === "faq") {
      for (const q of b.items || []) parts.push(q.question, q.answer);
    }
    if (b.type === "boundaries") parts.push(...(b.items || []));
    if (b.type === "comparison") {
      parts.push(b.verdict, b.optionA, b.optionB);
      for (const r of b.rows || []) parts.push(r.dimension, r.a, r.b);
    }
  }
  return parts.filter(Boolean).join("\n");
}

function collectWarnings(payload) {
  const warnings = [];
  const { intent, document: doc } = payload ?? {};
  if (!doc) return warnings;

  const desc = String(doc.description || "");
  if (desc.length >= 40 && desc.length < 80) {
    warnings.push("摘要偏短（建议 80–160 字，搜索结果更完整）");
  }

  if (!doc.blocks?.some((b) => b.type === "faq" && b.items?.length)) {
    warnings.push("建议补充常见问题（FAQ），利于覆盖近义问法");
  }
  if (!doc.blocks?.some((b) => b.type === "boundaries" && b.items?.length)) {
    warnings.push("建议补充「本页不覆盖什么」，避免过度承诺");
  }

  if (!doc.cover?.src) {
    warnings.push("未设置列表封面图（首页卡片会显示分类渐变底）");
  }

  const blob = textBlobFromDoc(doc);
  if (!/\[[^\]]+\]\(([^)\s]+)\)/.test(blob)) {
    warnings.push("正文还没有跳转链接（可用 [文字](/zh-CN/某页/) 插入内链）");
  }

  if (intent?.canonicalPhrase && doc.h1) {
    const tokens = String(intent.canonicalPhrase)
      .toLowerCase()
      .split(/[^a-z0-9\u4e00-\u9fff\uac00-\ud7a3]+/)
      .filter((t) => t.length > 1);
    const h1 = String(doc.h1).toLowerCase();
    const hit = tokens.filter((t) => h1.includes(t)).length;
    if (tokens.length >= 2 && hit < 1) {
      warnings.push("H1 与「用户会怎么搜」重合较弱，请核对意图是否对齐");
    }
  }

  if (doc.template === "do") {
    const steps = doc.blocks?.find((b) => b.type === "steps");
    const hasImg = steps?.items?.some(
      (s) => s.image?.src || (Array.isArray(s.images) && s.images.some((i) => i?.src))
    );
    if (!hasImg) {
      warnings.push("步骤类尚未上传配图（图文教程体验更好）");
    }
  }

  const needsFreshness =
    FRESHNESS_CATS.has(doc.category) || intent?.riskLevel === "high";
  if (needsFreshness) {
    const sources = Array.isArray(doc.sources) ? doc.sources : [];
    if (!sources.length) {
      warnings.push("高风险/时效敏感页建议登记事实源 sources[]（官方 URL + 复核日）");
    }
    const reviewed = String(doc.reviewedAt || "").trim();
    if (reviewed) {
      const age =
        (Date.now() - Date.parse(`${reviewed}T00:00:00Z`)) / 86_400_000;
      if (Number.isFinite(age) && age > 90) {
        warnings.push(`全文复核日 ${reviewed} 已超过 90 天，建议再核官方事实`);
      }
    }
  }

  return warnings;
}

/** `target` (optional) tells the editor where to jump: a field path or "sec:<block>". */
function pushCheck(checks, id, level, pass, label, target) {
  checks.push({ id, level, pass: Boolean(pass), label, ...(target ? { target } : {}) });
}

/** Visible publish preflight for Studio step 4. */
function preflight(payload) {
  const site = siteIndex();
  const findings = seoFindings(payload, site);
  const errors = validatePayload(payload, findings);
  const warnings = collectWarnings(payload);
  const { intent, document: doc } = payload ?? {};
  const checks = [];

  pushCheck(
    checks,
    "intent",
    "error",
    Boolean(
      intent?.canonicalPhrase?.trim() && successCriteriaOk(intent?.successCriteria)
    ),
    successCriteriaOk(intent?.successCriteria)
      ? "意图：搜索原话 + 可检验的成功标准"
      : "意图：成功标准要写成「读者能… / Reader can…」"
  );
  pushCheck(
    checks,
    "slug",
    "error",
    Boolean(doc?.slug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(doc.slug)),
    "网址段 slug 为 kebab-case"
  );
  pushCheck(
    checks,
    "titles",
    "error",
    Boolean(doc?.title?.trim() && doc?.h1?.trim()),
    "浏览器标题 + 页内 H1"
  );
  pushCheck(
    checks,
    "description",
    "error",
    Boolean(doc?.description && doc.description.length >= 40),
    "摘要描述至少 40 字"
  );

  const answer = doc?.blocks?.find((b) => b.type === "answer");
  pushCheck(
    checks,
    "answer",
    "error",
    Boolean(String(answer?.text || "").trim()),
    "开头结论（Answer）已填写"
  );

  const need = REQUIRED[doc?.template] ?? [];
  const missing = need.filter((t) => !doc?.blocks?.some((b) => b.type === t));
  pushCheck(
    checks,
    "required-blocks",
    "error",
    missing.length === 0 && Boolean(doc?.template),
    missing.length
      ? `必选结构完整（缺：${missing.join(", ")}）`
      : "必选结构完整"
  );

  if (doc?.template === "do") {
    const steps = doc.blocks?.find((b) => b.type === "steps");
    const ok =
      steps?.items?.length >= 3 &&
      !steps.items.some((s) => !String(s.text || "").trim());
    pushCheck(checks, "do-steps", "error", ok, "步骤类：至少 3 步且正文非空");
  }

  // One intent per page, substance, promises, high-risk trust: one row per
  // finding, or a single "passed" row for each group that is clean.
  const ruleLabels = new Set(findings.map((f) => f.label));
  for (const group of ruleGroupsFor(payload, site)) {
    const found = findings.filter((f) => f.group === group);
    if (!found.length) pushCheck(checks, group, "error", true, RULE_GROUPS[group]);
    for (const f of found) pushCheck(checks, f.id, f.level, false, f.label, f.target);
  }
  for (const f of findings) {
    if (f.level === "warning") warnings.push(f.label);
  }

  const hardMsgs = errors.map(labelError);
  for (const msg of hardMsgs) {
    // Structured checks above already cover these; only surface extras
    // (translationKey collision, illustrated-without-image, etc.).
    if (ruleLabels.has(msg)) continue;
    if (
      /摘要|slug|title|h1|浏览器标题|页内|Answer|开头结论|必选|required block|步骤类至少|steps should|steps must|canonicalPhrase|successCriteria|意图类型|template|blocks required|对比类|定义类|选项甲|裁决|维度/i.test(
        msg
      )
    ) {
      continue;
    }
    pushCheck(checks, `err-${checks.length}`, "error", false, msg);
  }

  const warnDefs = [
    {
      id: "faq",
      test: () => doc?.blocks?.some((b) => b.type === "faq" && b.items?.length),
      label: "建议有常见问题（FAQ）",
    },
    {
      id: "boundaries",
      test: () =>
        doc?.blocks?.some((b) => b.type === "boundaries" && b.items?.length),
      label: "建议有边界说明",
    },
    {
      id: "cover",
      test: () => Boolean(doc?.cover?.src),
      label: "建议设置列表封面图",
    },
    {
      id: "links",
      test: () => /\[[^\]]+\]\(([^)\s]+)\)/.test(textBlobFromDoc(doc)),
      label: "建议正文含跳转链接",
    },
  ];
  for (const w of warnDefs) {
    const pass = Boolean(w.test());
    pushCheck(checks, w.id, "warning", pass, w.label);
  }

  // Extra warnings not covered by warnDefs pass/fail toggles
  for (const w of warnings) {
    if (
      w.includes("摘要偏短") ||
      w.includes("H1 与") ||
      w.includes("尚未上传配图")
    ) {
      pushCheck(checks, `warn-${checks.length}`, "warning", false, w);
    }
  }

  return {
    ok: errors.length === 0,
    errors: hardMsgs,
    warnings,
    checks,
    errorCount: errors.length,
    warningCount: warnings.length,
  };
}

function upsertIntent(intent, { category } = {}) {
  let hubId = intent.hubId || null;
  let intentsFilePath = hubId ? intentsPathForHubId(hubId) : null;

  // If no hub was chosen, update the intent in whatever file already holds it.
  if (!intentsFilePath) {
    for (const other of walkJsonFiles(INTENTS_DIR)) {
      const data = readJson(other);
      if ((data.intents || []).some((i) => i.id === intent.id)) {
        intentsFilePath = other;
        if (data.hubId) hubId = data.hubId;
        break;
      }
    }
  }

  // New intents without a hub land in the topic file, not the position-sizing dump.
  if (!intentsFilePath) {
    intentsFilePath =
      intentsPathForCategory(category) || intentsPathForHubId(hubId);
  }

  const file = fs.existsSync(intentsFilePath)
    ? readJson(intentsFilePath)
    : { hubId: hubId || null, intents: [] };
  if (!Array.isArray(file.intents)) file.intents = [];
  // Preserve explicit null hubId on topic files.

  // Only relocate across hub files when an explicit hubId was provided.
  if (intent.hubId) {
    for (const other of walkJsonFiles(INTENTS_DIR)) {
      if (path.resolve(other) === path.resolve(intentsFilePath)) continue;
      const data = readJson(other);
      const before = data.intents?.length || 0;
      data.intents = (data.intents || []).filter((i) => i.id !== intent.id);
      if (data.intents.length !== before) writeJson(other, data);
    }
  }

  const existing = file.intents.find((i) => i.id === intent.id);
  const next = {
    // Keep fields the editor does not send (surface, canonicalPath, notes…).
    ...(existing || {}),
    id: intent.id,
    canonicalPhrase: intent.canonicalPhrase,
    type: intent.type,
    successCriteria: intent.successCriteria,
    businessValue: intent.businessValue ?? existing?.businessValue ?? 0.7,
    riskLevel: intent.riskLevel ?? existing?.riskLevel ?? "medium",
    synonymCluster: intent.synonymCluster ?? existing?.synonymCluster ?? [],
  };
  if (intent.hubId) next.hubId = intent.hubId;
  else if (existing?.hubId) next.hubId = existing.hubId;

  const idx = file.intents.findIndex((i) => i.id === next.id);
  if (idx >= 0) file.intents[idx] = next;
  else file.intents.push(next);
  writeJson(intentsFilePath, file);
  return next;
}

/**
 * File of the hub page for this hub in this locale, or null when the locale
 * has none. Looks at the hub record first, then at the hub-template document
 * whose intent carries the hubId (covers hubs that have no record yet).
 */
function hubDocumentPath(locale, hubId) {
  if (!hubId) return null;
  const hubMeta = hubMetaForId(hubId);
  if (hubMeta?.slug) {
    const primary = path.join(DOCS_ROOT, locale, `${hubMeta.slug}.json`);
    if (fs.existsSync(primary)) return primary;
    const legacy = path.join(DOCS_ROOT, locale, `hub-${hubMeta.slug}.json`);
    if (fs.existsSync(legacy)) return legacy;
  }
  const hubIntentIds = new Set(
    allIntents()
      .filter((i) => i.type === "hub" && (i.hubId || i._hubId) === hubId)
      .map((i) => i.id)
  );
  const localeDir = path.join(DOCS_ROOT, locale);
  for (const file of walkJsonFiles(localeDir)) {
    try {
      const doc = readJson(file);
      if (doc.template === "hub" && hubIntentIds.has(doc.intentId)) return file;
    } catch {
      /* ignore unreadable */
    }
  }
  return null;
}

/** File of a document by id within one locale, or null. */
function documentPathById(locale, docId) {
  if (!docId) return null;
  for (const file of walkJsonFiles(path.join(DOCS_ROOT, locale))) {
    try {
      if (readJson(file).id === docId) return file;
    } catch {
      /* ignore unreadable */
    }
  }
  return null;
}

function attachToHubMap(document, mapLabel, hubPath) {
  if (document.template === "hub") {
    return { attached: false, reason: "hub docs are not map children" };
  }
  if (!hubPath) return { attached: false, reason: "hub missing" };
  const hubDoc = readJson(hubPath);
  if (hubDoc.id === document.id) {
    return { attached: false, reason: "cannot attach hub to itself" };
  }
  const map = hubDoc.blocks.find((b) => b.type === "map");
  if (!map) return { attached: false, reason: "map block missing" };
  const exists = map.items.some((i) => i.documentId === document.id);
  if (!exists) {
    const relation =
      document.template === "compare"
        ? "compares"
        : document.template === "do"
          ? "next_step"
          : document.template === "know" || document.template === "know_simple"
            ? "defines"
            : "related";
    map.items.push({
      documentId: document.id,
      label: mapLabel || document.h1,
      relation,
    });
    writeJson(hubPath, hubDoc);
  }
  return { attached: true };
}

function saveDocument(payload) {
  const errors = validatePayload(payload);
  if (errors.length) return { ok: false, errors };

  const docIn = payload.document;
  const intent = upsertIntent(payload.intent, { category: docIn?.category });
  const id =
    docIn.id ||
    `doc_${docIn.locale.replace(/[^a-zA-Z0-9]/g, "_")}_${docIn.slug.replace(/-/g, "_")}`;

  if (!/^[a-zA-Z0-9_-]+$/.test(String(docIn.locale || ""))) {
    return { ok: false, errors: ["document.locale invalid"] };
  }

  const relations = Array.isArray(docIn.relations) ? [...docIn.relations] : [];
  // The saved intent knows its hub even when the editor did not resend it.
  const hubId = payload.intent?.hubId || intent.hubId || null;
  // Only attach when the Studio checkbox explicitly opts in.
  const wantsHub = payload.attachToHub === true && docIn.template !== "hub";
  const parentRel = relations.find((r) => r.type === "parent_hub");
  // The hub page: by hub id, else the page the article already names as its parent.
  const hubFile = wantsHub
    ? hubDocumentPath(docIn.locale, hubId) ||
      documentPathById(docIn.locale, parentRel?.toDocumentId)
    : null;
  if (hubFile && !parentRel) {
    const hubDoc = readJson(hubFile);
    if (hubDoc?.id) relations.push({ toDocumentId: hubDoc.id, type: "parent_hub" });
  }

  const document = {
    id,
    slug: docIn.slug,
    locale: docIn.locale,
    intentId: intent.id,
    template: docIn.template,
    category: docIn.category || "basics",
    title: docIn.title,
    h1: docIn.h1,
    description: docIn.description,
    ...(docIn.publishedAt ? { publishedAt: docIn.publishedAt } : {}),
    reviewedAt: docIn.reviewedAt || today(),
    updatedAt: new Date().toISOString(),
    state: docIn.state || "published",
    indexPolicy: docIn.indexPolicy || "index",
    ...(() => {
      const role =
        docIn.funnelRole || loadFunnelCatalog().roles?.[docIn.slug] || "";
      return role ? { funnelRole: role } : {};
    })(),
    translationKey: docIn.translationKey || docIn.slug.replace(/-/g, "_"),
    authors: docIn.authors || [SITE_CFG.author || SITE_CFG.siteName],
    blocks: docIn.blocks,
    relations,
    ...(Array.isArray(docIn.sources) && docIn.sources.length
      ? {
          sources: docIn.sources
            .map((s) => ({
              label: String(s?.label || "").trim(),
              url: String(s?.url || "").trim(),
              reviewedAt: String(s?.reviewedAt || "").trim() || today(),
            }))
            .filter((s) => s.label && s.url),
        }
      : {}),
    ...(docIn.cover?.src && docIn.cover?.alt
      ? {
          cover: {
            src: docIn.cover.src,
            alt: docIn.cover.alt,
            ...(docIn.cover.caption ? { caption: docIn.cover.caption } : {}),
            ...(docIn.cover.width ? { width: docIn.cover.width } : {}),
            ...(docIn.cover.height ? { height: docIn.cover.height } : {}),
          },
        }
      : {}),
  };

  // Keep filename === slug.json so re-saves do not orphan a differently named file.
  const localeDir = path.join(DOCS_ROOT, document.locale);
  const outPath = path.join(localeDir, `${document.slug}.json`);

  // "Updated" is shown to readers and search engines: it moves only when what
  // they read changed, not on a re-save that touched links or settings.
  const previous = documentPathById(document.locale, id);
  if (previous) {
    try {
      const before = readJson(previous);
      const visible = (d) =>
        JSON.stringify([d.title, d.h1, d.description, d.blocks, d.sources ?? [], d.cover ?? null]);
      if (visible(before) === visible(document)) {
        if (before.updatedAt) document.updatedAt = before.updatedAt;
        else delete document.updatedAt;
      }
    } catch {
      /* unreadable previous version: keep the new timestamp */
    }
  }
  if (fs.existsSync(localeDir)) {
    for (const file of fs.readdirSync(localeDir)) {
      if (!file.endsWith(".json") || file === `${document.slug}.json`) continue;
      const full = path.join(localeDir, file);
      try {
        const existing = readJson(full);
        if (existing?.id === id || existing?.slug === document.slug) {
          fs.unlinkSync(full);
        }
      } catch {
        /* ignore unreadable */
      }
    }
  }
  writeJson(outPath, document);
  const funnelSync =
    payload.syncFunnelCatalog !== false && document.funnelRole
      ? syncFunnelCatalogEntry({
          slug: document.slug,
          role: document.funnelRole,
          showRegisterNudge: payload.showRegisterNudge,
        })
      : { updated: false };
  const hubAttach =
    payload.attachToHub === true
      ? attachToHubMap(document, payload.mapLabel || document.h1, hubFile)
      : { attached: false, reason: "skipped by client" };

  fs.writeFileSync(
    path.join(ROOT, "src", "lib", "studio-stamp.ts"),
    `/** Touched by Studio save in dev to refresh content routes. */\nexport const STUDIO_STAMP = "${Date.now()}";\n`,
    "utf8"
  );

  const registry = readJson(REGISTRY_PATH);
  const loc = registry.locales.find((l) => l.code === document.locale);
  const segment = loc?.urlSegment ?? document.locale;
  const url = `/${segment}/${document.slug}/`;
  const topicsUrl = categoryUrl(segment, document.category);

  return {
    ok: true,
    path: path.relative(ROOT, outPath).replace(/\\/g, "/"),
    url,
    topicsUrl,
    document,
    intent,
    hubAttach,
    funnelSync,
  };
}

function listDocuments() {
  if (!fs.existsSync(DOCS_ROOT)) return [];
  return fs
    .readdirSync(DOCS_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) =>
      fs
        .readdirSync(path.join(DOCS_ROOT, d.name))
        .filter((f) => f.endsWith(".json"))
        .map((f) => {
          const data = readJson(path.join(DOCS_ROOT, d.name, f));
          return {
            locale: d.name,
            slug: data.slug || f.replace(/\.json$/, ""),
            id: data.id,
            intentId: data.intentId || "",
            title: data.title,
            h1: data.h1,
            description: data.description || "",
            template: data.template,
            category: data.category || "basics",
            state: data.state || "published",
            translationKey: data.translationKey || "",
            updatedAt: data.updatedAt || data.reviewedAt || "",
            key: `${d.name}/${data.slug || f.replace(/\.json$/, "")}`,
          };
        })
    );
}

function workcopyPath(id) {
  return path.join(WORKCOPY_DIR, `${id}.json`);
}

function listWorkcopies() {
  if (!fs.existsSync(WORKCOPY_DIR)) return [];
  return fs
    .readdirSync(WORKCOPY_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try {
        const d = readJson(path.join(WORKCOPY_DIR, f));
        if (!d?.id) return null;
        return {
          id: d.id,
          baseKey: d.baseKey || null,
          title: d.title || "",
          locale: d.locale || "",
          template: d.template || "",
          savedAt: d.savedAt || "",
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
}

function readWorkcopy(id) {
  if (!WORKCOPY_ID.test(String(id || ""))) {
    return { ok: false, errors: ["invalid workcopy id"] };
  }
  const file = workcopyPath(id);
  if (!fs.existsSync(file)) return { ok: false, errors: ["workcopy not found"] };
  return { ok: true, copy: readJson(file) };
}

function writeWorkcopy(body) {
  const id = String(body?.id || "");
  if (!WORKCOPY_ID.test(id)) return { ok: false, errors: ["invalid workcopy id"] };
  if (!body?.state || typeof body.state !== "object") {
    return { ok: false, errors: ["workcopy state required"] };
  }
  const savedAt = new Date().toISOString();
  const file = workcopyPath(id);
  fs.mkdirSync(WORKCOPY_DIR, { recursive: true });
  // Write-then-rename: a crash mid-write must not leave a truncated draft.
  const tmp = `${file}.tmp`;
  fs.writeFileSync(
    tmp,
    `${JSON.stringify(
      {
        id,
        baseKey: body.baseKey || null,
        title: String(body.title || ""),
        locale: String(body.locale || ""),
        template: String(body.template || ""),
        savedAt,
        state: body.state,
      },
      null,
      2
    )}\n`,
    "utf8"
  );
  fs.renameSync(tmp, file);
  return { ok: true, id, savedAt };
}

function deleteWorkcopy(id) {
  if (!WORKCOPY_ID.test(String(id || ""))) {
    return { ok: false, errors: ["invalid workcopy id"] };
  }
  const file = workcopyPath(id);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  return { ok: true };
}

function meta() {
  const registry = readJson(REGISTRY_PATH);
  const hubs = listHubs();
  const hub = hubs[0] || null;
  const intents = allIntents();
  const llm = llmConfig();
  const documents = listDocuments();
  return {
    requiredBlocks: REQUIRED,
    locales: registry.locales.filter((l) => l.enabled),
    contentRoot: "content",
    hubs,
    hub,
    categories: Object.keys(CATEGORY_SLUGS),
    llmConfigured: llm.configured,
    llmModel: llm.configured ? llm.model : null,
    aiTemplates: AI_TEMPLATES,
    funnel: loadFunnelCatalog(),
    // Used by link suggestions (same hub) and the tool-surface notice.
    intents: intents.map(({ _file, _hubId, ...intent }) => intent),
    existingIntentIds: intents.map((i) => i.id),
    existingSlugs: documents.map((d) => d.key),
    documents,
    workcopies: listWorkcopies(),
  };
}

function loadDocument(locale, slug) {
  if (!locale || !slug) return { ok: false, errors: ["locale and slug required"] };
  if (!/^[a-zA-Z0-9_-]+$/.test(locale) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return { ok: false, errors: ["invalid locale or slug"] };
  }
  const file = path.join(DOCS_ROOT, locale, `${slug}.json`);
  if (!fs.existsSync(file)) {
    return { ok: false, errors: [`document not found: ${locale}/${slug}`] };
  }
  const document = readJson(file);
  const intent =
    allIntents().find((i) => i.id === document.intentId) || null;
  if (intent) {
    delete intent._file;
    delete intent._hubId;
  }
  return {
    ok: true,
    document,
    intent,
    path: path.relative(ROOT, file).replace(/\\/g, "/"),
  };
}

function resolveImageExt(filename, mime) {
  const extFromName = path.extname(filename).toLowerCase();
  const extFromMime =
    mime === "image/png"
      ? ".png"
      : mime === "image/jpeg" || mime === "image/jpg"
        ? ".jpg"
        : mime === "image/webp"
          ? ".webp"
          : mime === "image/gif"
            ? ".gif"
            : "";
  return [".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(extFromName)
    ? extFromName === ".jpeg"
      ? ".jpg"
      : extFromName
    : extFromMime || ".png";
}

/** Real pixel size (EXIF rotation applied); null if the buffer cannot be read. */
async function measureImage(buf) {
  try {
    const meta = await sharp(buf).metadata();
    if (!meta.width || !meta.height) return null;
    return (meta.orientation ?? 1) >= 5
      ? { width: meta.height, height: meta.width }
      : { width: meta.width, height: meta.height };
  } catch {
    return null;
  }
}

async function writePublicImage({ locale, slug, outName, dataBase64, alt, caption, width, height }) {
  const buf = Buffer.from(
    String(dataBase64).replace(/^data:image\/\w+;base64,/, ""),
    "base64"
  );
  if (!buf.length) return { ok: false, errors: ["invalid image data"] };
  if (buf.length > 3.5 * 1024 * 1024) {
    return { ok: false, errors: ["image too large (max ~3.5MB)"] };
  }
  const dir = path.join(ROOT, "public", "content", locale, slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, outName), buf);
  // Store the true size so the page reserves the right space (no layout shift).
  const real = await measureImage(buf);
  const image = {
    src: `/content/${locale}/${slug}/${outName}`,
    alt,
    ...(caption ? { caption } : {}),
    width: real?.width ?? (Number(width) || 960),
    height: real?.height ?? (Number(height) || 540),
  };
  return { ok: true, image };
}

async function uploadStepImage(body) {
  const locale = body?.locale?.trim();
  const slug = body?.slug?.trim();
  const kind = body?.kind === "cover" ? "cover" : "step";
  const stepOrder = Number(body?.stepOrder);
  const imageIndex = Math.max(1, Number(body?.imageIndex) || 1);
  const alt = String(body?.alt || "").trim();
  const caption = String(body?.caption || "").trim();
  const mime = String(body?.mime || "");
  const dataBase64 = String(body?.dataBase64 || "");
  const filename = String(body?.filename || "upload.png");

  if (!locale || !slug) return { ok: false, errors: ["locale and slug required"] };
  if (!/^[a-zA-Z0-9_-]+$/.test(locale)) {
    return { ok: false, errors: ["locale invalid"] };
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return { ok: false, errors: ["slug must be kebab-case before upload"] };
  }
  if (kind === "step" && (!Number.isFinite(stepOrder) || stepOrder < 1)) {
    return { ok: false, errors: ["stepOrder required"] };
  }
  if (!alt) return { ok: false, errors: ["image alt required"] };
  if (!dataBase64) return { ok: false, errors: ["image data required"] };

  const ext = resolveImageExt(filename, mime);
  const outName =
    kind === "cover" ? `cover${ext}` : `step-${stepOrder}-${imageIndex}${ext}`;
  const result = await writePublicImage({
    locale,
    slug,
    outName,
    dataBase64,
    alt,
    caption,
    width: body?.width,
    height: body?.height,
  });
  if (!result.ok) return result;
  return {
    ok: true,
    image: result.image,
    kind,
    stepOrder: kind === "step" ? stepOrder : undefined,
    imageIndex: kind === "step" ? imageIndex : undefined,
  };
}

/**
 * Upload path for the editor Studio. Differs from the classic one in three ways:
 * - unique file names, so reordering or re-adding images can never overwrite a
 *   file another step still points at;
 * - images are re-encoded to WebP with the shorter side capped at 1600px — a
 *   pasted screenshot is routinely several MB as PNG;
 * - alt may be empty at upload time (paste has no file name worth keeping);
 *   the publish preflight is what enforces it.
 */
async function uploadEditorImage(body) {
  const locale = String(body?.locale || "").trim();
  const slug = String(body?.slug || "").trim();
  const kind = body?.kind === "cover" ? "cover" : "img";
  const dataBase64 = String(body?.dataBase64 || "");

  if (!/^[a-zA-Z0-9_-]+$/.test(locale)) return { ok: false, errors: ["locale invalid"] };
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return { ok: false, errors: ["slug must be kebab-case before upload"] };
  }
  const buf = Buffer.from(dataBase64.replace(/^data:image\/[\w.+-]+;base64,/, ""), "base64");
  if (!buf.length) return { ok: false, errors: ["invalid image data"] };
  if (buf.length > 25 * 1024 * 1024) {
    return { ok: false, errors: ["image too large (max 25MB)"] };
  }

  let format;
  try {
    const meta = await sharp(buf).metadata();
    if (!meta.width || !meta.height) throw new Error("no dimensions");
    format = meta.format;
  } catch {
    return { ok: false, errors: ["无法识别的图片文件"] };
  }
  const keepExt = { png: ".png", jpeg: ".jpg", webp: ".webp", gif: ".gif" }[format];
  let out = buf;
  let ext = keepExt;
  if (format !== "gif") {
    // GIFs are kept as they are (animation).
    try {
      out = await sharp(buf)
        .rotate() // bake in EXIF orientation
        .resize({ width: 1600, height: 1600, fit: "outside", withoutEnlargement: true })
        .webp({ quality: 86 })
        .toBuffer();
      ext = ".webp";
    } catch {
      // e.g. a side longer than WebP allows: keep the original bytes.
      out = buf;
      ext = keepExt;
    }
  }
  if (!ext) return { ok: false, errors: ["不支持的图片格式（请用 PNG / JPG / WebP / GIF）"] };

  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const outName = `${kind}-${stamp}${ext}`;
  const dir = path.join(ROOT, "public", "content", locale, slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, outName), out);
  const real = await measureImage(out);
  return {
    ok: true,
    kind,
    bytes: out.length,
    image: {
      src: `/content/${locale}/${slug}/${outName}`,
      alt: String(body?.alt || "").trim(),
      ...(real ? { width: real.width, height: real.height } : {}),
    },
  };
}

function parseReqUrl(rawUrl) {
  const [pathPart, queryPart = ""] = (rawUrl ?? "").split("?");
  const url = (pathPart ?? "").replace(/\/+$/, "") || "/";
  const query = Object.fromEntries(new URLSearchParams(queryPart));
  return { url, query };
}

/* ---------- Ops console, whitelisted task runner & GSC API ---------- */

const ASTRO_BIN = path.join(ROOT, "node_modules", "astro", "bin", "astro.mjs");
const LAST_TASK_PATH = path.join(ROOT, ".studio", "last-task.json");

const STUDIO_TASKS = {
  "audit-content": {
    label: "内容与漏斗体检 (audit:content)",
    commands: [{ name: "audit:content", args: [path.join(ROOT, "scripts", "audit-content.mjs")] }],
  },
  "i18n-check": {
    label: "多语言同步检查 (i18n:check)",
    commands: [{ name: "i18n:check", args: [path.join(ROOT, "scripts", "i18n-sync.mjs")] }],
  },
  "i18n-fix": {
    label: "多语言自动修补 (i18n:fix)",
    commands: [{ name: "i18n:fix", args: [path.join(ROOT, "scripts", "i18n-sync.mjs"), "--fix"] }],
  },
  "i18n-stamp": {
    label: "多语言盖同步章 (i18n:stamp)",
    commands: [{ name: "i18n:stamp", args: [path.join(ROOT, "scripts", "i18n-sync.mjs"), "--stamp"] }],
  },
  "export-clusters": {
    label: "导出簇索引 CSV (export:clusters)",
    commands: [{ name: "export:clusters", args: [path.join(ROOT, "scripts", "export-cluster-index.mjs")] }],
  },
  "audit-html": {
    label: "成品 HTML 检查 (audit:html)",
    commands: [{ name: "audit:html", args: [path.join(ROOT, "scripts", "check-html.mjs")] }],
  },
  "audit-full": {
    label: "全量上线构建与体检 (audit)",
    commands: [
      { name: "audit:content", args: [path.join(ROOT, "scripts", "audit-content.mjs")] },
      { name: "astro check", args: [ASTRO_BIN, "check"] },
      { name: "astro build", args: [ASTRO_BIN, "build"], env: { NODE_ENV: "production" } },
      { name: "audit:html", args: [path.join(ROOT, "scripts", "check-html.mjs")] },
    ],
  },
};

let currentTaskRun = null;
let taskPersistTimer = null;

function persistTaskNow(run) {
  if (!run) return;
  try {
    fs.mkdirSync(path.dirname(LAST_TASK_PATH), { recursive: true });
    const tmp = `${LAST_TASK_PATH}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(run, null, 2)}\n`, "utf8");
    fs.renameSync(tmp, LAST_TASK_PATH);
  } catch {
    /* ignore task persist error */
  }
}

function scheduleTaskPersist(run) {
  if (taskPersistTimer) return;
  taskPersistTimer = setTimeout(() => {
    taskPersistTimer = null;
    persistTaskNow(run);
  }, 250);
}

function readLatestTask() {
  if (currentTaskRun) return currentTaskRun;
  try {
    if (fs.existsSync(LAST_TASK_PATH)) {
      return readJson(LAST_TASK_PATH);
    }
  } catch {
    /* ignore unreadable */
  }
  return null;
}

function parseTaskFindings(output) {
  const docs = listDocuments();
  const keyById = new Map(docs.map((d) => [d.id, d.key]));
  const keySet = new Set(docs.map((d) => d.key));
  const findings = [];
  let section = "";

  for (const rawLine of String(output || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^ERRORS\b/i.test(line)) {
      section = "error";
      continue;
    }
    if (/^WARNINGS\b/i.test(line)) {
      section = "warning";
      continue;
    }
    if (/^(NOTES|OK:|Checked |Audited |===)/i.test(line)) {
      section = "";
      continue;
    }

    let level = "";
    let text = "";
    if (section && line.startsWith("- ")) {
      level = section;
      text = line.slice(2).trim();
    } else if (/^ERROR\s+/i.test(line)) {
      level = "error";
      text = line.replace(/^ERROR\s+/i, "").trim();
    } else if (/^WARN(?:ING)?\s+/i.test(line)) {
      level = "warning";
      text = line.replace(/^WARN(?:ING)?\s+/i, "").trim();
    }
    if (!level || !text) continue;

    let docKey = "";
    const idHit = /\b(doc_[a-zA-Z0-9_]+)\b/.exec(text);
    if (idHit && keyById.has(idHit[1])) {
      docKey = keyById.get(idHit[1]);
    }
    if (!docKey) {
      const pathHit = /\/?(en|zh-CN|zh-TW|vi|ko)\/([a-z0-9-]+)(?:\/|\b)/.exec(text);
      if (pathHit) {
        const candidate = `${pathHit[1]}/${pathHit[2]}`;
        if (keySet.has(candidate)) docKey = candidate;
      }
    }
    findings.push({ level, text, docKey });
  }
  return findings.slice(0, 150);
}

const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g;

function spawnCommand(cmd, onChunk) {
  return new Promise((resolve) => {
    const childEnv = {
      ...process.env,
      ASTRO_TELEMETRY_DISABLED: "1",
      FORCE_COLOR: "0",
      NO_COLOR: "1",
    };
    // `studio-api` runs inside `astro dev`, where NODE_ENV=development.
    // Never leak dev mode into child CLI tasks (especially `astro build`,
    // otherwise import.meta.env.DEV stays true, injecting /studio/ links
    // into dist/ and disabling src/lib/content.ts production caching).
    for (const key of Object.keys(childEnv)) {
      if (key.toLowerCase() === "node_env") delete childEnv[key];
    }
    if (cmd.env) Object.assign(childEnv, cmd.env);

    const child = spawn(process.execPath, cmd.args, {
      cwd: ROOT,
      env: childEnv,
    });
    const emit = (buf) => onChunk(buf.toString("utf8").replace(ANSI_RE, ""));
    child.stdout.on("data", emit);
    child.stderr.on("data", emit);
    child.on("close", (code) => resolve(code ?? 1));
    child.on("error", (err) => {
      onChunk(`\n[spawn error] ${err.message}\n`);
      resolve(1);
    });
  });
}

function startTask(taskId) {
  const def = STUDIO_TASKS[taskId];
  if (!def) return { ok: false, status: 400, errors: [`未知任务：${taskId}`] };
  if (currentTaskRun?.status === "running") {
    return {
      ok: false,
      status: 409,
      errors: [`已有任务正在运行：${currentTaskRun.label}`],
      run: currentTaskRun,
    };
  }

  const run = {
    id: `task-${Date.now().toString(36)}`,
    taskId,
    label: def.label,
    status: "running",
    startedAt: new Date().toISOString(),
    finishedAt: "",
    exitCode: null,
    steps: def.commands.map((c) => ({ name: c.name, status: "pending", exitCode: null })),
    output: "",
    findings: [],
  };
  currentTaskRun = run;
  persistTaskNow(run);

  const append = (chunk) => {
    run.output += chunk;
    if (run.output.length > 160_000) {
      run.output = run.output.slice(-160_000);
    }
    scheduleTaskPersist(run);
  };

  void (async () => {
    let finalCode = 0;
    for (let i = 0; i < def.commands.length; i += 1) {
      const cmd = def.commands[i];
      run.steps[i].status = "running";
      append(`\n=== [${i + 1}/${def.commands.length}] ${cmd.name} ===\n`);
      const code = await spawnCommand(cmd, append);
      run.steps[i].exitCode = code;
      run.steps[i].status = code === 0 ? "success" : "failed";
      if (code !== 0) {
        finalCode = code;
        for (let j = i + 1; j < run.steps.length; j += 1) {
          run.steps[j].status = "skipped";
        }
        break;
      }
    }
    run.exitCode = finalCode;
    run.status = finalCode === 0 ? "success" : "failed";
    run.finishedAt = new Date().toISOString();
    run.findings = parseTaskFindings(run.output);
    if (taskPersistTimer) {
      clearTimeout(taskPersistTimer);
      taskPersistTimer = null;
    }
    persistTaskNow(run);
  })();

  return { ok: true, status: 200, run };
}

function opsSummary() {
  const registry = readJson(REGISTRY_PATH);
  const funnel = loadFunnelCatalog();
  const roles = funnel.roles || {};
  const nudges = funnel.registerNudgeSlugs || [];
  const intents = allIntents();
  const intentById = new Map(intents.map((i) => [i.id, i]));
  const docs = listDocuments();

  const byLocale = {};
  for (const l of registry.locales.filter((x) => x.enabled)) {
    byLocale[l.code] = { label: l.label, total: 0, published: 0 };
  }
  const byRole = { conversion: 0, reminder: 0, hub: 0, concept: 0, unset: 0 };
  const staleDocs = [];
  const STALE_DAYS = 90;

  for (const file of walkJsonFiles(DOCS_ROOT)) {
    try {
      const d = readJson(file);
      if (byLocale[d.locale]) {
        byLocale[d.locale].total += 1;
        if (d.state === "published" && d.indexPolicy === "index") {
          byLocale[d.locale].published += 1;
        }
      }
      const role = d.funnelRole || roles[d.slug] || "";
      if (role in byRole) byRole[role] += 1;
      else byRole.unset += 1;

      const intent = intentById.get(d.intentId);
      if (
        d.state === "published" &&
        (FRESHNESS_CATS.has(d.category) || intent?.riskLevel === "high")
      ) {
        const rev = String(d.reviewedAt || "").trim();
        const ms = rev ? Date.now() - Date.parse(`${rev}T00:00:00Z`) : Infinity;
        const days = Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : 999;
        if (days > STALE_DAYS) {
          staleDocs.push({
            key: `${d.locale}/${d.slug}`,
            locale: d.locale,
            h1: d.h1 || d.slug,
            reviewedAt: rev || "未填",
            days,
          });
        }
      }
    } catch {
      /* ignore unreadable */
    }
  }
  staleDocs.sort((a, b) => b.days - a.days);

  const distIndex = path.join(ROOT, "dist", "sitemap-index.xml");
  let distBuiltAt = "";
  try {
    if (fs.existsSync(distIndex)) {
      distBuiltAt = fs.statSync(distIndex).mtime.toISOString();
    }
  } catch {
    /* ignore */
  }

  const handoffDir = path.join(ROOT, "docs", "handoff");
  const handoffs = fs.existsSync(handoffDir)
    ? fs
        .readdirSync(handoffDir)
        .filter((f) => f.endsWith(".md") && f !== "README.md" && f !== "TEMPLATE.md")
        .sort()
        .reverse()
    : [];

  const llm = llmConfig();
  return {
    ok: true,
    totalDocs: docs.length,
    totalIntents: intents.length,
    byLocale,
    byRole,
    nudgeSlugCount: nudges.length,
    staleDocs: staleDocs.slice(0, 30),
    staleCount: staleDocs.length,
    distBuiltAt,
    llmConfigured: llm.configured,
    llmModel: llm.configured ? llm.model : null,
    handoffs,
    tasks: Object.entries(STUDIO_TASKS).map(([id, t]) => ({ id, label: t.label })),
    latestTask: readLatestTask(),
  };
}

function runGscAnalysis(body) {
  const pagesCsv = String(body?.pagesCsv || "");
  const queriesCsv = String(body?.queriesCsv || "");
  const prevCsv = String(body?.prevCsv || "");
  if (!pagesCsv.trim()) {
    return { ok: false, errors: ["请先上传或粘贴 Pages.csv 内容"] };
  }
  try {
    const result = analyzeGsc({
      pagesCsv,
      queriesCsv,
      prevCsv,
      pagesLabel: String(body?.pagesName || "Pages.csv"),
      queriesLabel: queriesCsv.trim() ? String(body?.queriesName || "Queries.csv") : "",
      prevLabel: prevCsv.trim() ? String(body?.prevName || "Prev-Pages.csv") : "",
    });
    let savedPath = "";
    if (body?.saveToTmp !== false) {
      const out = path.join(ROOT, "tmp", "gsc-report.md");
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, result.markdown, "utf8");
      savedPath = "tmp/gsc-report.md";
    }
    return { ...result, savedPath };
  } catch (err) {
    return {
      ok: false,
      errors: [err instanceof Error ? err.message : String(err)],
    };
  }
}

async function handleStudioApi(req, res) {
  const { url, query } = parseReqUrl(req.url);

  if (req.method === "GET" && url === "/api/studio/meta") {
    return sendJson(res, 200, meta());
  }
  if (req.method === "GET" && url === "/api/studio/ops") {
    return sendJson(res, 200, opsSummary());
  }
  if (req.method === "GET" && url === "/api/studio/task") {
    return sendJson(res, 200, { ok: true, run: readLatestTask() });
  }
  if (req.method === "POST" && url === "/api/studio/task") {
    const body = await readBody(req);
    const result = startTask(String(body?.taskId || ""));
    return sendJson(res, result.status || 200, result);
  }
  if (req.method === "POST" && url === "/api/studio/gsc") {
    const body = await readBody(req);
    const result = runGscAnalysis(body);
    return sendJson(res, result.ok ? 200 : 400, result);
  }
  if (req.method === "GET" && url === "/api/studio/doc") {
    const result = loadDocument(query.locale, query.slug);
    return sendJson(res, result.ok ? 200 : 404, result);
  }
  if (req.method === "POST" && url === "/api/studio/expand") {
    const body = await readBody(req);
    const result = await expandSynonyms(body);
    return sendJson(res, result.ok ? 200 : 400, result);
  }
  if (req.method === "POST" && url === "/api/studio/plan") {
    const body = await readBody(req);
    const result = await planForPhrase(body, clientGone(res));
    return sendJson(res, result.ok ? 200 : 400, result);
  }
  if (req.method === "POST" && url === "/api/studio/draft") {
    const body = await readBody(req);
    const result = await draftBlocks(body, clientGone(res));
    return sendJson(res, result.ok ? 200 : 400, result);
  }
  if (req.method === "POST" && url === "/api/studio/upload") {
    const body = await readBody(req);
    const result = body?.editor
      ? await uploadEditorImage(body)
      : await uploadStepImage(body);
    return sendJson(res, result.ok ? 200 : 400, result);
  }
  if (req.method === "GET" && url === "/api/studio/workcopy") {
    const result = readWorkcopy(query.id);
    return sendJson(res, result.ok ? 200 : 404, result);
  }
  if (req.method === "POST" && url === "/api/studio/workcopy") {
    const body = await readBody(req);
    const result = writeWorkcopy(body);
    return sendJson(res, result.ok ? 200 : 400, result);
  }
  if (req.method === "POST" && url === "/api/studio/workcopy-delete") {
    const body = await readBody(req);
    const result = deleteWorkcopy(body?.id);
    return sendJson(res, result.ok ? 200 : 400, result);
  }
  if (req.method === "POST" && url === "/api/studio/validate") {
    const body = await readBody(req);
    const result = preflight(body);
    return sendJson(res, 200, result);
  }
  if (req.method === "POST" && url === "/api/studio/save") {
    const body = await readBody(req);
    const result = saveDocument(body);
    // The saved file now holds these edits; drop the autosaved copy in the same
    // tick, before the dev server reloads the page and finds a stale one.
    if (result.ok && body?.workcopyId) deleteWorkcopy(body.workcopyId);
    return sendJson(res, result.ok ? 200 : 400, result);
  }
  return sendJson(res, 404, { ok: false, error: "not found" });
}

/** For scripts and tests: the same checks the Studio runs, without the server. */
export { preflight, siteIndex };

/**
 * Dev-only Studio API. Registered early via Vite so Astro HTML fallback
 * cannot swallow /api/studio/* and return <!doctype…> to fetch().json().
 */
export default function studioApi() {
  const vitePlugin = {
    name: "studio-api-vite",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        try {
          const { url } = parseReqUrl(req.url);
          if (!url.startsWith("/api/studio")) return next();
          await handleStudioApi(req, res);
        } catch (err) {
          // Never swallow non-API traffic; only JSON-error for studio routes.
          const { url } = parseReqUrl(req.url);
          if (!url.startsWith("/api/studio")) return next(err);
          if (!res.headersSent) {
            sendJson(res, 500, {
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
      });
    },
  };

  return {
    name: "studio-api",
    hooks: {
      "astro:config:setup"({ command, injectRoute, updateConfig }) {
        // The Studio pages only exist while developing. `astro build` never
        // sees them, so nothing of the Studio reaches the deployed site.
        if (command === "dev") {
          const page = (name) => path.join(ROOT, "src", "studio", "pages", `${name}.astro`);
          injectRoute({ pattern: "/studio", entrypoint: page("index") });
          injectRoute({ pattern: "/studio/ops", entrypoint: page("ops") });
          injectRoute({ pattern: "/studio/gsc", entrypoint: page("gsc") });
          injectRoute({ pattern: "/studio/graph", entrypoint: page("graph") });
        }
        updateConfig({
          vite: {
            plugins: [vitePlugin],
            // Autosaved working copies / build / tmp reports must never trigger a reload.
            server: { watch: { ignored: ["**/.studio/**", "**/dist/**", "**/tmp/**"] } },
          },
        });
      },
    },
  };
}
