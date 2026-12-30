/**
 * AI drafting for the Studio: search question → article that passes preflight.
 *
 *   plan   decide the article type, risk level and whether the site already
 *          answers this question (then nothing should be written);
 *   write  draft the whole article, knowing which site articles exist so it
 *          can link to them and stay out of their way;
 *   check  run the draft through the same preflight a human draft gets;
 *   revise send the failed checks back once and keep the better version.
 *
 * The wording of every instruction lives in /prompts/*.md and is read on each
 * call, so prompts can be edited without touching code or restarting.
 * This module talks to the model only through `deps.chat`, which keeps it
 * testable without a key.
 */
import fs from "node:fs";
import path from "node:path";
import { limitsFor, exactIntentOwner, similarIntentOwner } from "./studio-rules.mjs";
import { intentIdFromSlug, normalizeSlug } from "../src/studio/model.js";

export const AI_TEMPLATES = ["do", "know", "know_simple", "compare"];

const TEMPLATE_NAMES = {
  do: "操作教程（do）",
  know: "概念解释（know）",
  know_simple: "简短定义（know_simple）",
  compare: "两者对比（compare）",
};
const RELATIONS = ["related", "defines", "deepens", "compares", "next_step"];
const RISKS = ["low", "medium", "high"];
const RISK_NAMES = { low: "低（low）", medium: "中（medium）", high: "高（high）" };
const LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g;

/** Prompt files. `required` ones must exist and be non-empty. */
const PROMPT_FILES = {
  system: { file: "system.md", required: true },
  plan: { file: "plan.md", required: true },
  write: { file: "write.md", required: true },
  revise: { file: "revise.md", required: true },
  riskHigh: { file: "risk-high.md" },
  do: { file: "template-do.md" },
  know: { file: "template-know.md" },
  know_simple: { file: "template-know_simple.md" },
  compare: { file: "template-compare.md" },
};

/** Read /prompts. HTML comments are notes for the editor of the file, not for the model. */
export function loadPrompts(dir) {
  const prompts = {};
  const missing = [];
  for (const [key, { file, required }] of Object.entries(PROMPT_FILES)) {
    const full = path.join(dir, file);
    const text = fs.existsSync(full)
      ? fs.readFileSync(full, "utf8").replace(/<!--[\s\S]*?-->/g, "").trim()
      : "";
    if (!text && required) missing.push(file);
    prompts[key] = text;
  }
  if (missing.length) {
    return {
      ok: false,
      errors: [`提示词文件缺失或为空：prompts/${missing.join("、prompts/")}`],
    };
  }
  return { ok: true, prompts };
}

/** Replace {{name}} placeholders; unknown names are left as written. */
export function fill(template, vars) {
  return String(template).replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) =>
    Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k] ?? "") : m
  );
}

/* ------------------------------------------------------------------ */
/* What the model is told about the site                               */
/* ------------------------------------------------------------------ */

/** Published articles in this language, except the one being written. */
export function siteArticles(site, locale, self = {}) {
  const intents = new Map((site?.intents || []).map((i) => [i.id, i]));
  return (site?.documents || [])
    .filter((d) => d.locale === locale && d.state === "published")
    .filter((d) => !(self.docId && d.id === self.docId) && !(self.slug && d.slug === self.slug))
    .map((d) => {
      const intent = intents.get(d.intentId);
      return {
        id: d.id,
        key: d.key,
        url: d.url,
        h1: d.h1 || d.title || d.slug,
        template: d.template,
        phrase: intent?.canonicalPhrase || "",
        synonyms: (intent?.synonymCluster || []).slice(0, 5),
        description: d.description || "",
      };
    });
}

function formatArticles(list) {
  if (!list.length) return "（站内这个语言下还没有其他已发布的文章）";
  return list
    .map((a) => {
      const bits = [`类型：${a.template}`];
      if (a.phrase) bits.push(`回答的问题：${a.phrase}`);
      if (a.synonyms.length) bits.push(`近义问法：${a.synonyms.join("、")}`);
      if (a.description) bits.push(`摘要：${a.description}`);
      return `- 《${a.h1}》 网址：${a.url}\n  ${bits.join("；")}`;
    })
    .join("\n");
}

/* ------------------------------------------------------------------ */
/* Output contracts (kept in code: the parser below depends on them)   */
/* ------------------------------------------------------------------ */

const PLAN_SCHEMA = `{
  "template": "do | know | know_simple | compare",
  "riskLevel": "low | medium | high",
  "category": "从给定的分类里选一个",
  "successCriteria": "一句可检验的成功标准",
  "coveredBy": "站内已回答同一问题的文章网址；没有则为 null",
  "reason": "一句话说明为什么选这个类型（或为什么认为已被覆盖）"
}`;

function writeSchema(template) {
  const lines = [
    `  "title": "浏览器标题"`,
    `  "h1": "页面主标题"`,
    `  "description": "摘要，80–160 字"`,
    `  "slug": "english-kebab-case"`,
    `  "successCriteria": "成功标准（已给定时原样返回）"`,
    `  "synonyms": ["其他问法"]`,
    `  "answer": "开头结论"`,
  ];
  if (template === "compare") {
    lines.push(
      `  "comparison": {\n    "optionA": "选项 A 的名字",\n    "optionB": "选项 B 的名字",\n    "verdict": "一句话的选择规则",\n    "rows": [{ "dimension": "对比维度", "a": "A 的情况", "b": "B 的情况" }]\n  }`
    );
  }
  lines.push(`  "facts": [{ "label": "要点名", "value": "内容", "note": "补充说明，可省略" }]`);
  if (template === "do") {
    lines.push(
      `  "stepsHeading": "步骤区块的小标题，可为空字符串"`,
      `  "steps": [{ "text": "这一步做什么", "verify": "怎么确认做对了" }]`
    );
  }
  lines.push(
    `  "boundaries": ["本页不覆盖 / 不承诺什么"]`,
    `  "faq": [{ "question": "读者的问法", "answer": "直接的回答" }]`,
    `  "related": [{ "url": "站内文章清单里的网址", "relation": "related | defines | deepens | compares | next_step" }]`,
    `  "sources": [{ "label": "官方文档名", "url": "https://官方网址" }]`,
    `  "verify": ["需要编辑核对的事实"]`
  );
  return `{\n${lines.join(",\n")}\n}`;
}

function limitsText(template, locale) {
  const L = limitsFor(locale);
  const u = L.unit.trim();
  const t = L.total[template];
  const parts = [];
  if (t) {
    parts.push(
      `正文（不含 title 和 description）至少 ${t.floor} ${u}，目标 ${t.good} ${u}以上。`
    );
  }
  parts.push(`开头结论 ${L.answer.floor}–${L.answer.long} ${u}。`);
  if (template === "do") parts.push(`每一步的正文至少 ${L.step} ${u}。`);
  parts.push(`FAQ 每条回答至少 ${L.faqAnswer} ${u}。`);
  return parts.join("");
}

/* ------------------------------------------------------------------ */
/* Turning the model's JSON into an article                            */
/* ------------------------------------------------------------------ */

const text = (v) => (typeof v === "string" ? v : v == null ? "" : String(v)).trim();
/** Editor fields are single-line. */
const oneLine = (v) => text(v).replace(/\s*[\r\n]+\s*/g, " ");
const arr = (v) => (Array.isArray(v) ? v : []);
const uniq = (list) => [...new Set(list)];
const unlink = (s) => s.replace(LINK_RE, "$1");

export function normalizeArticle(raw, template) {
  const r = raw && typeof raw === "object" ? raw : {};
  const cmp = r.comparison && typeof r.comparison === "object" ? r.comparison : null;
  return {
    // Links have no place in titles or the meta description.
    title: unlink(oneLine(r.title)),
    h1: unlink(oneLine(r.h1)),
    description: unlink(oneLine(r.description)),
    slug: normalizeSlug(text(r.slug)).slice(0, 80).replace(/-$/, ""),
    successCriteria: oneLine(r.successCriteria),
    synonyms: uniq(arr(r.synonyms).map(oneLine).filter(Boolean)).slice(0, 12),
    answer: oneLine(r.answer),
    facts: arr(r.facts)
      .map((f) => {
        if (typeof f === "string") {
          const m = /^(.{1,40}?)\s*[|:：]\s*(.+)$/.exec(oneLine(f));
          return m ? { label: m[1], value: m[2] } : { label: "", value: oneLine(f) };
        }
        const note = oneLine(f?.note);
        return { label: oneLine(f?.label), value: oneLine(f?.value), ...(note ? { note } : {}) };
      })
      .filter((f) => f.label && f.value),
    stepsHeading: template === "do" ? oneLine(r.stepsHeading) : "",
    steps:
      template === "do"
        ? arr(r.steps)
            .map((s) => {
              if (typeof s === "string") return { text: oneLine(s) };
              const verify = oneLine(s?.verify);
              return { text: oneLine(s?.text), ...(verify ? { verify } : {}) };
            })
            .filter((s) => s.text)
        : [],
    comparison:
      template === "compare" && cmp
        ? {
            optionA: oneLine(cmp.optionA),
            optionB: oneLine(cmp.optionB),
            verdict: oneLine(cmp.verdict),
            rows: arr(cmp.rows)
              .map((row) => ({
                dimension: oneLine(row?.dimension),
                a: oneLine(row?.a),
                b: oneLine(row?.b),
              }))
              .filter((row) => row.dimension && row.a && row.b),
          }
        : null,
    boundaries: arr(r.boundaries).map(oneLine).filter(Boolean),
    faq: arr(r.faq)
      .map((q) => ({ question: oneLine(q?.question), answer: oneLine(q?.answer) }))
      .filter((q) => q.question && q.answer),
    related: arr(r.related)
      .map((x) =>
        typeof x === "string"
          ? { url: text(x), relation: "related" }
          : { url: text(x?.url), relation: RELATIONS.includes(x?.relation) ? x.relation : "related" }
      )
      .filter((x) => x.url),
    sources: arr(r.sources)
      .map((x) => ({
        label: oneLine(x?.label),
        url: text(x?.url),
      }))
      .filter((x) => x.label && /^https:\/\//i.test(x.url))
      .slice(0, 8),
    verify: uniq(arr(r.verify).map(oneLine).filter(Boolean)).slice(0, 30),
  };
}

/** Every body string of the article, with a setter — for link clean-up. */
function bodyStrings(a) {
  const refs = [{ get: () => a.answer, set: (v) => (a.answer = v) }];
  const field = (obj, key) => refs.push({ get: () => obj[key], set: (v) => (obj[key] = v) });
  for (const f of a.facts) {
    field(f, "value");
    if (f.note) field(f, "note");
  }
  for (const s of a.steps) {
    field(s, "text");
    if (s.verify) field(s, "verify");
  }
  if (a.comparison) {
    field(a.comparison, "verdict");
    for (const row of a.comparison.rows) {
      field(row, "a");
      field(row, "b");
    }
  }
  a.boundaries.forEach((_, i) => refs.push({ get: () => a.boundaries[i], set: (v) => (a.boundaries[i] = v) }));
  for (const q of a.faq) field(q, "answer");
  return refs;
}

/**
 * Models invent URLs. Internal links survive only if they point at a published
 * article; external links only if https — and those are reported so the author
 * checks each one. Everything else becomes plain text.
 */
export function cleanLinks(article, allowedUrls) {
  const dropped = [];
  const external = [];
  for (const ref of bodyStrings(article)) {
    const before = ref.get();
    if (!before || !before.includes("](")) continue;
    ref.set(
      before.replace(LINK_RE, (m, label, href) => {
        if (href.startsWith("/")) {
          const p = href.split(/[?#]/)[0];
          const tail = href.slice(p.length);
          const withSlash = p.endsWith("/") ? p : `${p}/`;
          if (allowedUrls.has(withSlash)) return `[${label}](${withSlash}${tail})`;
          dropped.push(href);
          return label;
        }
        if (/^https:\/\/[^\s/]+\.[^\s/]+/i.test(href)) {
          external.push(href);
          return m;
        }
        dropped.push(href);
        return label;
      })
    );
  }
  // Link syntax is not rendered in labels, questions or headings.
  for (const f of article.facts) f.label = unlink(f.label);
  for (const q of article.faq) q.question = unlink(q.question);
  article.stepsHeading = unlink(article.stepsHeading);
  if (article.comparison) {
    article.comparison.optionA = unlink(article.comparison.optionA);
    article.comparison.optionB = unlink(article.comparison.optionB);
    for (const row of article.comparison.rows) row.dimension = unlink(row.dimension);
  }
  return { dropped: uniq(dropped), external: uniq(external) };
}

/** Blocks in the order the published template renders them. */
export function articleBlocks(a, template) {
  const blocks = [{ type: "answer", id: "a1", text: a.answer }];
  if (template === "compare") {
    const c = a.comparison || { optionA: "", optionB: "", verdict: "", rows: [] };
    blocks.push({
      type: "comparison",
      id: "c1",
      optionA: c.optionA,
      optionB: c.optionB,
      verdict: c.verdict,
      rows: c.rows,
    });
  }
  if (a.facts.length || template === "know" || template === "know_simple") {
    blocks.push({ type: "facts", id: "f1", items: a.facts });
  }
  if (template === "do") {
    blocks.push({
      type: "steps",
      id: "steps1",
      ...(a.stepsHeading ? { context: a.stepsHeading } : {}),
      items: a.steps.map((s, i) => ({ order: i + 1, ...s })),
    });
  }
  if (a.boundaries.length) blocks.push({ type: "boundaries", id: "b1", items: a.boundaries });
  if (a.faq.length) blocks.push({ type: "faq", id: "q1", items: a.faq });
  return blocks;
}

function articleRelations(a, allowed) {
  const out = [];
  for (const r of a.related) {
    const p = r.url.split(/[?#]/)[0];
    const target = allowed.get(p.endsWith("/") ? p : `${p}/`);
    if (!target || out.some((x) => x.toDocumentId === target.id)) continue;
    out.push({ toDocumentId: target.id, type: r.relation });
    if (out.length === 3) break;
  }
  return out;
}

/** The body /api/studio/validate and /save expect — what the editor would send. */
export function articlePayload(a, c) {
  const slug = c.slug || a.slug;
  return {
    intent: {
      id: c.intentId || intentIdFromSlug(slug || "draft", c.locale),
      canonicalPhrase: c.phrase,
      type: c.template,
      successCriteria: c.successCriteria || a.successCriteria,
      businessValue: 0.75,
      riskLevel: c.riskLevel,
      synonymCluster: a.synonyms,
    },
    document: {
      ...(c.docId ? { id: c.docId } : {}),
      slug,
      locale: c.locale,
      template: c.template,
      category: c.category || "basics",
      title: a.title,
      h1: a.h1,
      description: a.description,
      translationKey: "",
      state: "published",
      indexPolicy: "index",
      blocks: articleBlocks(a, c.template),
      relations: c.relations || [],
      ...(a.sources?.length
        ? {
            sources: a.sources.map((s) => ({
              label: s.label,
              url: s.url,
              reviewedAt: new Date().toISOString().slice(0, 10),
            })),
          }
        : {}),
    },
    attachToHub: false,
  };
}

/** Line-based fields the classic Studio form reads. */
export function legacyDraft(a, phrase) {
  const kv = a.facts.map((f) => `${f.label}|${f.value}`).join("\n");
  return {
    successCriteria: a.successCriteria,
    synonyms: a.synonyms,
    title: a.title || phrase,
    h1: a.h1 || phrase,
    description: a.description,
    slug: a.slug,
    translationKey: a.slug.replace(/-/g, "_"),
    answer: a.answer,
    factsLines: kv,
    stepsLines: a.steps.map((s) => (s.verify ? `${s.text}||${s.verify}` : s.text)).join("\n"),
    knowFacts: kv,
    optionA: a.comparison?.optionA || "",
    optionB: a.comparison?.optionB || "",
    verdict: a.comparison?.verdict || "",
    compareRows: (a.comparison?.rows || []).map((r) => `${r.dimension}|${r.a}|${r.b}`).join("\n"),
    boundaries: a.boundaries.join("\n"),
    faqLines: a.faq.map((q) => `${q.question}||${q.answer}`).join("\n"),
    mapLabel: a.h1 || phrase,
  };
}

/* ------------------------------------------------------------------ */
/* Self-check                                                          */
/* ------------------------------------------------------------------ */

const TITLE_MAX = 60;
const DESC_MIN = 80;
const DESC_MAX = 160;

/**
 * What a rewrite can fix. Left out on purpose: images and cover (the model
 * cannot make them) and "this is close to another article" (a judgement for
 * the author — the model would only paraphrase its way around the check).
 */
function problemsOf(pre, article, { linkable }) {
  const errors = uniq(pre.errors || []);
  const warnings = [];
  for (const c of pre.checks || []) {
    if (c.pass || c.level !== "warning") continue;
    if (c.id === "cover" || /配图|封面/.test(c.label)) continue;
    if (c.id.startsWith("intent-")) continue;
    if (c.id === "links" && !linkable) continue;
    warnings.push(c.id === "links" ? "正文没有链接到站内文章（从给定的清单里选最相关的 1 篇以上，用 [文字](网址) 写进正文）" : c.label);
  }
  const titleLen = article.title.length;
  if (titleLen > TITLE_MAX) warnings.push(`title 有 ${titleLen} 个字符，超过 ${TITLE_MAX}`);
  const descLen = article.description.length;
  if (descLen > DESC_MAX) warnings.push(`description 有 ${descLen} 个字符，超过 ${DESC_MAX}`);
  else if (descLen && descLen < DESC_MIN && !warnings.some((w) => /摘要偏短/.test(w))) {
    warnings.push(`description 只有 ${descLen} 个字符，不到 ${DESC_MIN}`);
  }
  return { errors, warnings: uniq(warnings) };
}

const worse = (a, b) =>
  a.problems.errors.length - b.problems.errors.length ||
  a.problems.warnings.length - b.problems.warnings.length;

/* ------------------------------------------------------------------ */
/* Plan                                                                */
/* ------------------------------------------------------------------ */

function guessTemplate(phrase) {
  const p = phrase.toLowerCase();
  if (/\bvs\.?\b|versus|对比|区别|哪个好|还是|比较/.test(p)) return "compare";
  if (/如何|怎么|怎样|教程|步骤|how to|how do|step/.test(p)) return "do";
  if (/公式|formula|equation/.test(p)) return "know_simple";
  return "know";
}

/**
 * @param input { phrase, locale }
 * @param deps  { chat, site, promptsDir, categories:[{id,label}], language(locale), siteName }
 */
export async function planArticle(input, deps) {
  const phrase = text(input?.phrase);
  const locale = text(input?.locale) || "en";
  if (!phrase) return { ok: false, errors: ["先填读者会怎么搜"] };

  const covered = (doc, reason) => ({
    key: doc.key,
    url: doc.url,
    h1: doc.h1 || doc.title || doc.slug,
    state: doc.state || "published",
    reason,
  });

  // Word-for-word the same question: no model needed to know it is taken.
  const owner = exactIntentOwner(phrase, locale, deps.site);
  if (owner) {
    return {
      ok: true,
      model: null,
      plan: {
        template: AI_TEMPLATES.includes(owner.template) ? owner.template : guessTemplate(phrase),
        riskLevel: "medium",
        category: owner.category || "basics",
        successCriteria: "",
        coveredBy: covered(owner, "这篇文章的搜索问题或主标题和它一字不差"),
        reason: "",
        exact: true,
      },
    };
  }

  // Synonym / near-paraphrase: still block silent create — author must confirm.
  const near = similarIntentOwner(phrase, locale, deps.site);
  if (near) {
    return {
      ok: true,
      model: null,
      plan: {
        template: AI_TEMPLATES.includes(near.template) ? near.template : guessTemplate(phrase),
        riskLevel: "medium",
        category: near.category || "basics",
        successCriteria: "",
        coveredBy: covered(near, near.matchReason || "站内已有非常接近的意图"),
        reason: near.matchReason || "",
        exact: false,
      },
    };
  }

  const loaded = loadPrompts(deps.promptsDir);
  if (!loaded.ok) return loaded;
  const P = loaded.prompts;
  const others = siteArticles(deps.site, locale);
  const categories = deps.categories || [];
  const res = await deps.chat([
    { role: "system", content: fill(P.system, { language: deps.language(locale), site: deps.siteName }) },
    {
      role: "user",
      content: fill(P.plan, {
        phrase,
        locale,
        language: deps.language(locale),
        articles: formatArticles(others),
        categories: categories.map((c) => `${c.id}（${c.label}）`).join("、"),
        schema: PLAN_SCHEMA,
      }),
    },
  ]);
  if (!res.ok) return res;

  const d = res.data && typeof res.data === "object" ? res.data : {};
  const coveredUrl = text(d.coveredBy).split(/[?#]/)[0];
  const hit = coveredUrl
    ? others.find((o) => o.url === (coveredUrl.endsWith("/") ? coveredUrl : `${coveredUrl}/`))
    : null;
  return {
    ok: true,
    model: res.model,
    plan: {
      template: AI_TEMPLATES.includes(d.template) ? d.template : guessTemplate(phrase),
      riskLevel: RISKS.includes(d.riskLevel) ? d.riskLevel : "medium",
      category: categories.some((c) => c.id === d.category) ? d.category : "basics",
      successCriteria: oneLine(d.successCriteria),
      coveredBy: hit ? covered(hit, oneLine(d.reason)) : null,
      reason: oneLine(d.reason),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Write + check + revise                                              */
/* ------------------------------------------------------------------ */

/**
 * @param input { phrase, locale, template, successCriteria, riskLevel, category,
 *                synonyms, docId, slug, intentId }
 * @param deps  { chat, site, preflight, promptsDir, language(locale), siteName, maxRevisions }
 */
export async function draftArticle(input, deps) {
  const phrase = text(input?.phrase);
  const locale = text(input?.locale) || "en";
  const template = text(input?.template);
  if (!phrase) return { ok: false, errors: ["先填读者会怎么搜"] };
  if (!AI_TEMPLATES.includes(template)) {
    return { ok: false, errors: ["这种页面类型不支持 AI 起草（支持：操作教程、概念解释、简短定义、两者对比）"] };
  }
  const riskLevel = RISKS.includes(input.riskLevel) ? input.riskLevel : "medium";

  const loaded = loadPrompts(deps.promptsDir);
  if (!loaded.ok) return loaded;
  const P = loaded.prompts;

  const others = siteArticles(deps.site, locale, { docId: input.docId, slug: input.slug });
  const allowed = new Map(others.map((o) => [o.url, o]));
  const schema = writeSchema(template);
  const messages = [
    { role: "system", content: fill(P.system, { language: deps.language(locale), site: deps.siteName }) },
    {
      role: "user",
      content: fill(P.write, {
        phrase,
        locale,
        language: deps.language(locale),
        templateName: TEMPLATE_NAMES[template],
        successCriteria: text(input.successCriteria) || "（未给定——请写一条可检验的）",
        riskLevel: RISK_NAMES[riskLevel],
        synonyms: arr(input.synonyms).map(oneLine).filter(Boolean).slice(0, 20).join("、") || "（无）",
        templateGuide: P[template] || "",
        riskGuide: riskLevel === "high" ? P.riskHigh : "",
        articles: formatArticles(others),
        limits: limitsText(template, locale),
        schema,
      }),
    },
  ];

  const evaluate = (raw) => {
    const article = normalizeArticle(raw, template);
    const links = cleanLinks(article, new Set(allowed.keys()));
    const relations = articleRelations(article, allowed);
    const payload = articlePayload(article, {
      template,
      phrase,
      locale,
      riskLevel,
      category: input.category,
      docId: input.docId,
      slug: input.slug,
      intentId: input.intentId,
      successCriteria: text(input.successCriteria),
      relations,
    });
    const pre = deps.preflight(payload);
    return {
      raw,
      article,
      links,
      payload,
      problems: problemsOf(pre, article, { linkable: allowed.size > 0 }),
    };
  };

  const first = await deps.chat(messages);
  if (!first.ok) return first;
  let best = evaluate(first.data);
  let rounds = 0;
  let revisionError = "";
  const maxRevisions = Math.max(0, Math.min(3, deps.maxRevisions ?? 1));

  while (rounds < maxRevisions && best.problems.errors.length + best.problems.warnings.length > 0) {
    rounds += 1;
    const problems = [
      ...best.problems.errors.map((p) => `- 【必须解决】${p}`),
      ...best.problems.warnings.map((p) => `- ${p}`),
      ...best.links.dropped.map((u) => `- 链接 ${u} 不在站内文章清单里，已被去掉；站内链接只能用清单里的网址`),
    ].join("\n");
    const res = await deps.chat([
      ...messages,
      { role: "assistant", content: JSON.stringify(best.raw) },
      { role: "user", content: fill(P.revise, { problems, schema }) },
    ]);
    if (!res.ok) {
      revisionError = (res.errors || []).join("；");
      break;
    }
    const next = evaluate(res.data);
    // A rewrite that breaks more than it fixes is thrown away.
    if (worse(next, best) <= 0) best = next;
  }

  const a = best.article;
  const verify = [...a.verify];
  for (const url of best.links.external) {
    if (!verify.some((v) => v.includes(url))) verify.push(`外部链接是否为官方地址：${url}`);
  }

  return {
    ok: true,
    model: first.model,
    template,
    article: a,
    blocks: best.payload.document.blocks,
    relations: best.payload.document.relations,
    verify,
    draft: legacyDraft(a, phrase),
    report: {
      rounds,
      errors: best.problems.errors,
      warnings: best.problems.warnings,
      droppedLinks: best.links.dropped,
      externalLinks: best.links.external,
      ...(revisionError ? { revisionError } : {}),
    },
  };
}
