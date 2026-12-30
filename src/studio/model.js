/**
 * Studio editor data model. Pure functions, no DOM — runs in the browser and
 * in node (round-trip tests against content/documents).
 *
 * The editor state keeps the document in its on-disk shape (`state.doc` is the
 * document JSON, `blocks` array included). Editing mutates that shape directly,
 * so fields the editor has no UI for survive a save untouched.
 */

export const TEMPLATES = {
  do: {
    label: "操作教程",
    hint: "教读者一步步做成一件事（怎么注册、怎么计算）",
    required: ["answer", "steps"],
    starter: ["answer", "facts", "steps", "boundaries", "faq"],
  },
  know: {
    label: "概念解释",
    hint: "讲清一个概念是什么、为什么重要",
    required: ["answer", "facts"],
    starter: ["answer", "facts", "boundaries", "faq"],
  },
  know_simple: {
    label: "简短定义",
    hint: "一个公式或术语，几条要点就够",
    required: ["answer", "facts"],
    starter: ["answer", "facts", "faq"],
  },
  compare: {
    label: "两者对比",
    hint: "两个选项放在一起比，给出结论",
    required: ["answer", "comparison"],
    starter: ["answer", "comparison", "boundaries", "faq"],
  },
  hub: {
    label: "主题页",
    hint: "一个主题的入口，指向各篇文章",
    required: ["answer", "map"],
    starter: ["answer", "map", "boundaries", "faq"],
  },
  brand: {
    label: "品牌页",
    hint: "介绍站点或品牌本身",
    required: ["answer"],
    starter: ["answer", "faq"],
  },
};

/** Templates offered for a brand-new article (hubs need a hub record first). */
export const NEW_TEMPLATES = ["do", "know", "know_simple", "compare"];

/** Fixed order the published template renders sections in. */
export const SECTION_ORDER = [
  "answer",
  "map",
  "comparison",
  "facts",
  "steps",
  "boundaries",
  "faq",
];

/** Blocks that are lists of items the author adds, removes and reorders. */
export const LIST_BLOCKS = ["map", "comparison", "facts", "steps", "boundaries", "faq"];

const BLOCK_IDS = {
  answer: "a1",
  map: "m1",
  comparison: "c1",
  facts: "f1",
  steps: "steps1",
  boundaries: "b1",
  faq: "q1",
};

export const BLOCK_NAMES = {
  answer: "开头结论",
  map: "主题地图",
  comparison: "对比表",
  facts: "要点",
  steps: "操作步骤",
  boundaries: "本页不覆盖什么",
  faq: "常见问题",
};

export const RELATION_TYPES = {
  related: "相关",
  defines: "概念",
  deepens: "深入",
  compares: "对比",
  next_step: "操作",
};

/** Writing-contract funnel roles (docs/seo-core/10 + content/meta/funnel-roles.json). */
export const FUNNEL_ROLES = {
  conversion: {
    label: "Conversion (转化页)",
    hint: "Primary monetization/signup guide: allowed to display configured promo code & partner CTA links.",
  },
  reminder: {
    label: "Reminder (提醒页)",
    hint: "Mid-funnel operational/pricing guide: no promo code; links on-site to conversion guide (optional RegisterNudge).",
  },
  hub: {
    label: "Hub (枢纽页)",
    hint: "Topic map linking out to spoke guides and on-site conversion guides; no promo codes.",
  },
  concept: {
    label: "Concept (概念页)",
    hint: "Informational/comparison guide: no promo codes; links on-site into the hub or conversion path.",
  },
};

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g;

export const clone = (v) => JSON.parse(JSON.stringify(v));
const str = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));
const trim = (v) => str(v).trim();

export function isValidSlug(slug) {
  return SLUG_RE.test(str(slug));
}

/** Turn whatever was typed into a kebab-case slug (non-latin text is dropped). */
export function normalizeSlug(text) {
  return str(text)
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s_/.]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function intentIdFromSlug(slug, locale) {
  return `I_${str(locale).replace(/-/g, "_").toUpperCase()}_${str(slug)
    .replace(/-/g, "_")
    .slice(0, 40)}`.slice(0, 64);
}

export function workIdForKey(key) {
  return `doc-${str(key).replace("/", "--")}`;
}

export function listKey(type) {
  return type === "comparison" ? "rows" : "items";
}

export function emptyItem(type) {
  switch (type) {
    case "facts":
      return { label: "", value: "" };
    case "steps":
      return { order: 0, text: "" };
    case "comparison":
      return { dimension: "", a: "", b: "" };
    case "boundaries":
      return "";
    case "faq":
      return { question: "", answer: "" };
    case "map":
      return { documentId: "", label: "", relation: "related" };
    default:
      return {};
  }
}

export function emptyBlock(type) {
  const id = BLOCK_IDS[type] || `${type}1`;
  if (type === "answer") return { type, id, text: "" };
  if (type === "comparison") {
    return {
      type,
      id,
      optionA: "",
      optionB: "",
      verdict: "",
      rows: [emptyItem(type), emptyItem(type), emptyItem(type)],
    };
  }
  if (type === "steps") {
    return { type, id, items: [emptyItem(type), emptyItem(type), emptyItem(type)] };
  }
  return { type, id, items: [emptyItem(type)] };
}

export function getBlock(doc, type) {
  return (doc?.blocks || []).find((b) => b.type === type) || null;
}

/** Find or create a block, inserted at its canonical position. */
export function ensureBlock(doc, type) {
  let block = getBlock(doc, type);
  if (block) return block;
  block = emptyBlock(type);
  if (!Array.isArray(doc.blocks)) doc.blocks = [];
  const rank = SECTION_ORDER.indexOf(type);
  let at = doc.blocks.length;
  for (let i = 0; i < doc.blocks.length; i++) {
    const r = SECTION_ORDER.indexOf(doc.blocks[i].type);
    if (r > rank) {
      at = i;
      break;
    }
  }
  doc.blocks.splice(at, 0, block);
  return block;
}

export function removeBlock(doc, type) {
  doc.blocks = (doc.blocks || []).filter((b) => b.type !== type);
}

export function stepImages(step) {
  if (Array.isArray(step?.images) && step.images.length) {
    return step.images.filter((i) => i?.src);
  }
  if (step?.image?.src) return [step.image];
  return [];
}

/** Move a legacy single `image` into `images` so the editor can edit a list. */
export function ensureStepImages(step) {
  if (!Array.isArray(step.images)) {
    step.images = step.image?.src ? [step.image] : [];
  }
  delete step.image;
  return step.images;
}

/* ---------- paths: "doc.h1", "intent.successCriteria", "b.faq.items.2.answer" ---------- */

function resolvePath(state, path, create) {
  const parts = String(path).split(".");
  let node;
  let i = 1;
  if (parts[0] === "b") {
    node = create ? ensureBlock(state.doc, parts[1]) : getBlock(state.doc, parts[1]);
    i = 2;
  } else if (parts[0] === "doc") node = state.doc;
  else if (parts[0] === "intent") node = state.intent;
  else {
    node = state;
    i = 0;
  }
  for (; i < parts.length - 1; i++) {
    if (node == null) return null;
    const key = /^\d+$/.test(parts[i]) ? Number(parts[i]) : parts[i];
    if (node[key] == null && create) node[key] = {};
    node = node[key];
  }
  if (node == null) return null;
  const last = parts[parts.length - 1];
  return { node, key: /^\d+$/.test(last) ? Number(last) : last };
}

export function getPath(state, path) {
  const r = resolvePath(state, path, false);
  return r ? r.node[r.key] : undefined;
}

export function setPath(state, path, value) {
  const r = resolvePath(state, path, true);
  if (r) r.node[r.key] = value;
}

/** "b.steps.items.3.text" → { type, list, index, listPath, prop } or null. */
export function parseItemPath(path) {
  const m = /^b\.([a-z_]+)\.(items|rows)\.(\d+)(?:\.(.+))?$/.exec(String(path));
  if (!m) return null;
  return {
    type: m[1],
    list: m[2],
    index: Number(m[3]),
    listPath: `b.${m[1]}.${m[2]}`,
    itemPath: `b.${m[1]}.${m[2]}.${m[3]}`,
    prop: m[4] || "",
  };
}

/** Field order inside one item — drives Enter / focus-after-insert. */
export function itemFields(type) {
  switch (type) {
    case "facts":
      return ["label", "value"];
    case "steps":
      return ["text", "verify"];
    case "comparison":
      return ["dimension", "a", "b"];
    case "faq":
      return ["question", "answer"];
    case "map":
      return ["label"];
    default:
      return [""];
  }
}

export function isItemEmpty(type, item) {
  if (type === "boundaries") return !trim(item);
  if (!item) return true;
  if (type === "steps") {
    return !trim(item.text) && !trim(item.verify) && stepImages(item).length === 0;
  }
  if (type === "map") return !trim(item.documentId) && !trim(item.label);
  return itemFields(type).every((f) => !trim(item[f])) && !trim(item.note);
}

/* ---------- state ---------- */

export function newState({ template, locale }) {
  const tpl = TEMPLATES[template] ? template : "do";
  return {
    v: 1,
    workId: `new-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    baseKey: null,
    baseUpdatedAt: "",
    baseState: "",
    doc: {
      slug: "",
      locale,
      template: tpl,
      category: "basics",
      title: "",
      h1: "",
      description: "",
      translationKey: "",
      state: "draft",
      indexPolicy: "index",
      blocks: TEMPLATES[tpl].starter.map((t) => emptyBlock(t)),
      relations: [],
    },
    intent: {
      id: "",
      canonicalPhrase: "",
      type: tpl,
      successCriteria: "",
      businessValue: 0.75,
      riskLevel: "medium",
      synonymCluster: [],
    },
    attachToHub: false,
    showRegisterNudge: false,
    syncFunnelCatalog: true,
    mapLabel: "",
    titleSynced: true,
    slugTouched: false,
  };
}

export function stateFromLoaded(document, intent, funnelMeta) {
  const doc = clone(document);
  if (!Array.isArray(doc.blocks)) doc.blocks = [];
  if (!Array.isArray(doc.relations)) doc.relations = [];
  const steps = getBlock(doc, "steps");
  if (steps && Array.isArray(steps.items)) {
    steps.items = steps.items
      .map((s, i) => ({ s, i }))
      .sort((a, b) => (a.s.order ?? 0) - (b.s.order ?? 0) || a.i - b.i)
      .map((x) => x.s);
  }
  const it = intent
    ? clone(intent)
    : {
        id: doc.intentId || "",
        canonicalPhrase: "",
        type: doc.template,
        successCriteria: "",
        riskLevel: "medium",
        synonymCluster: [],
      };
  if (!Array.isArray(it.synonymCluster)) it.synonymCluster = [];
  const hasHubRelation = doc.relations.some((r) => r.type === "parent_hub");
  const nudgeSlugs = Array.isArray(funnelMeta?.registerNudgeSlugs)
    ? funnelMeta.registerNudgeSlugs
    : [];
  return {
    v: 1,
    workId: workIdForKey(`${doc.locale}/${doc.slug}`),
    baseKey: `${doc.locale}/${doc.slug}`,
    baseUpdatedAt: doc.updatedAt || "",
    baseState: doc.state || "published",
    doc,
    intent: it,
    attachToHub: doc.template !== "hub" && Boolean(it.hubId || hasHubRelation),
    showRegisterNudge: nudgeSlugs.includes(doc.slug),
    syncFunnelCatalog: true,
    mapLabel: "",
    titleSynced: trim(doc.title) === trim(doc.h1),
    slugTouched: true,
  };
}

/* ---------- save payload ---------- */

function cleanBlock(block) {
  const b = clone(block);
  switch (b.type) {
    case "answer":
      b.text = trim(b.text);
      break;
    case "facts":
      b.items = (b.items || [])
        .filter((it) => !isItemEmpty("facts", it))
        .map((it) => {
          it.label = trim(it.label);
          it.value = trim(it.value);
          if ("note" in it) {
            it.note = trim(it.note);
            if (!it.note) delete it.note;
          }
          return it;
        });
      break;
    case "steps":
      if ("context" in b) {
        b.context = trim(b.context);
        if (!b.context) delete b.context;
      }
      b.items = (b.items || [])
        .filter((it) => !isItemEmpty("steps", it))
        .map((it, i) => {
          it.order = i + 1;
          it.text = trim(it.text);
          if ("verify" in it) {
            it.verify = trim(it.verify);
            if (!it.verify) delete it.verify;
          }
          if (Array.isArray(it.images)) {
            it.images = it.images
              .filter((img) => img?.src)
              .map((img) => {
                img.alt = trim(img.alt);
                if ("caption" in img) {
                  img.caption = trim(img.caption);
                  if (!img.caption) delete img.caption;
                }
                return img;
              });
            if (!it.images.length) delete it.images;
          }
          return it;
        });
      break;
    case "comparison":
      b.optionA = trim(b.optionA);
      b.optionB = trim(b.optionB);
      b.verdict = trim(b.verdict);
      b.rows = (b.rows || [])
        .filter((it) => !isItemEmpty("comparison", it))
        .map((it) => {
          it.dimension = trim(it.dimension);
          it.a = trim(it.a);
          it.b = trim(it.b);
          return it;
        });
      break;
    case "boundaries":
      b.items = (b.items || []).map(trim).filter(Boolean);
      break;
    case "faq":
      b.items = (b.items || [])
        .filter((it) => !isItemEmpty("faq", it))
        .map((it) => {
          it.question = trim(it.question);
          it.answer = trim(it.answer);
          return it;
        });
      break;
    case "map":
      b.items = (b.items || [])
        .filter((it) => trim(it.documentId))
        .map((it) => {
          it.label = trim(it.label);
          return it;
        });
      break;
    default:
      break;
  }
  return b;
}

function blockHasContent(b) {
  if (b.type === "answer") return true;
  if (b.type === "comparison") {
    return Boolean(b.optionA || b.optionB || b.verdict || b.rows.length);
  }
  if (LIST_BLOCKS.includes(b.type)) return b[listKey(b.type)].length > 0;
  return true;
}

/** Blocks as they will be written: trimmed, empty rows and empty optional sections dropped. */
export function cleanBlocks(doc) {
  const required = TEMPLATES[doc.template]?.required || [];
  return (doc.blocks || [])
    .map(cleanBlock)
    .filter((b) => required.includes(b.type) || blockHasContent(b));
}

export function cleanCover(cover) {
  if (!cover?.src) return null;
  const out = { ...cover, alt: trim(cover.alt) };
  if ("caption" in out) {
    out.caption = trim(out.caption);
    if (!out.caption) delete out.caption;
  }
  return out;
}

/**
 * Body for /api/studio/validate and /api/studio/save.
 * `targetState` is "published" or "draft"; omitted keeps the current one.
 */
export function toPayload(state, { targetState, today } = {}) {
  const d = state.doc;
  const slug = trim(d.slug);
  const isHub = d.template === "hub";
  const hubId = trim(state.intent.hubId);
  const sendHub = Boolean(hubId) && (isHub || state.attachToHub);
  const finalState = targetState || d.state || "published";
  const cover = cleanCover(d.cover);

  const intent = {
    id: trim(state.intent.id) || intentIdFromSlug(slug || "draft", d.locale),
    canonicalPhrase: trim(state.intent.canonicalPhrase),
    type: d.template,
    successCriteria: trim(state.intent.successCriteria),
    businessValue: state.intent.businessValue ?? 0.75,
    riskLevel: state.intent.riskLevel || "medium",
    synonymCluster: (state.intent.synonymCluster || []).map(trim).filter(Boolean),
    ...(sendHub ? { hubId } : {}),
  };

  // First time a page goes live it gets its publication date.
  let publishedAt = d.publishedAt;
  if (!publishedAt && finalState === "published" && state.baseState !== "published" && today) {
    publishedAt = today;
  }

  const document = {
    ...(d.id ? { id: d.id } : {}),
    slug,
    locale: d.locale,
    template: d.template,
    category: d.category || "basics",
    title: trim(d.title),
    h1: trim(d.h1),
    description: trim(d.description),
    translationKey: trim(d.translationKey),
    ...(publishedAt ? { publishedAt } : {}),
    reviewedAt: d.reviewedAt || undefined,
    state: finalState,
    indexPolicy: d.indexPolicy || "index",
    ...(trim(d.funnelRole) ? { funnelRole: trim(d.funnelRole) } : {}),
    ...(Array.isArray(d.authors) && d.authors.length ? { authors: d.authors } : {}),
    blocks: cleanBlocks(d),
    relations: (d.relations || []).filter((r) => trim(r?.toDocumentId)),
    ...(Array.isArray(d.sources) && d.sources.length
      ? {
          sources: d.sources
            .map((s) => ({
              label: trim(s?.label),
              url: trim(s?.url),
              reviewedAt: trim(s?.reviewedAt),
            }))
            .filter((s) => s.label || s.url),
        }
      : {}),
    ...(cover && cover.alt ? { cover } : {}),
  };

  return {
    intent,
    document,
    mapLabel: trim(state.mapLabel) || document.h1,
    attachToHub: !isHub && Boolean(state.attachToHub),
    showRegisterNudge: trim(d.funnelRole) === "conversion" ? false : Boolean(state.showRegisterNudge),
    syncFunnelCatalog: state.syncFunnelCatalog !== false,
  };
}

/* ---------- checks the server does not make ---------- */

function allProse(doc) {
  const out = [];
  for (const b of doc.blocks || []) {
    if (b.type === "answer") out.push(b.text);
    if (b.type === "facts") for (const f of b.items || []) out.push(f.value, f.note);
    if (b.type === "steps") for (const s of b.items || []) out.push(s.text, s.verify);
    if (b.type === "comparison") {
      out.push(b.verdict);
      for (const r of b.rows || []) out.push(r.a, r.b);
    }
    if (b.type === "boundaries") out.push(...(b.items || []));
    if (b.type === "faq") for (const q of b.items || []) out.push(q.question, q.answer);
  }
  return out.filter(Boolean).join("\n");
}

/**
 * Problems only the editor can see: half-filled rows, images without a
 * description, a slug that would overwrite another article, dead internal links.
 * Returns [{ id, level: "error" | "warning", label, target }].
 */
export function findIssues(state, meta) {
  const issues = [];
  const d = state.doc;
  const add = (level, id, label, target) => issues.push({ id, level, label, target });
  const docs = meta?.documents || [];
  const slug = trim(d.slug);
  const key = `${d.locale}/${slug}`;

  if (slug && isValidSlug(slug) && key !== state.baseKey) {
    const clash = docs.find((x) => x.key === key);
    if (clash) {
      add(
        "error",
        "slug-taken",
        `网址段已被《${clash.h1 || clash.title || clash.slug}》占用，发布会覆盖它`,
        "doc.slug"
      );
    } else if (state.baseKey && state.baseState === "published") {
      add(
        "warning",
        "slug-changed",
        `网址改了：旧网址 /${state.baseKey}/ 发布后会失效（站内旧链接要一起改）`,
        "doc.slug"
      );
    }
  }

  const facts = getBlock(d, "facts");
  (facts?.items || []).forEach((it, i) => {
    if (isItemEmpty("facts", it)) return;
    if (!trim(it.label) || !trim(it.value)) {
      add(
        "error",
        `facts-half-${i}`,
        `要点第 ${i + 1} 条只填了一半`,
        `b.facts.items.${i}.${trim(it.label) ? "value" : "label"}`
      );
    }
  });

  const steps = getBlock(d, "steps");
  (steps?.items || []).forEach((it, i) => {
    if (isItemEmpty("steps", it)) return;
    if (!trim(it.text)) {
      add("error", `step-text-${i}`, `第 ${i + 1} 步没有正文`, `b.steps.items.${i}.text`);
    }
    stepImages(it).forEach((img, j) => {
      if (!trim(img.alt)) {
        add(
          "error",
          `step-alt-${i}-${j}`,
          `第 ${i + 1} 步的图片缺少描述`,
          `b.steps.items.${i}.images.${j}.alt`
        );
      }
    });
  });

  const cmp = getBlock(d, "comparison");
  (cmp?.rows || []).forEach((it, i) => {
    if (isItemEmpty("comparison", it)) return;
    const missing = ["dimension", "a", "b"].find((f) => !trim(it[f]));
    if (missing) {
      add(
        "error",
        `cmp-half-${i}`,
        `对比表第 ${i + 1} 行没填完`,
        `b.comparison.rows.${i}.${missing}`
      );
    }
  });

  const faq = getBlock(d, "faq");
  (faq?.items || []).forEach((it, i) => {
    if (isItemEmpty("faq", it)) return;
    if (!trim(it.question) || !trim(it.answer)) {
      add(
        "error",
        `faq-half-${i}`,
        `常见问题第 ${i + 1} 条缺${trim(it.question) ? "回答" : "问题"}`,
        `b.faq.items.${i}.${trim(it.question) ? "answer" : "question"}`
      );
    }
  });

  const map = getBlock(d, "map");
  (map?.items || []).forEach((it, i) => {
    if (trim(it.documentId) && !trim(it.label)) {
      add("error", `map-label-${i}`, `主题地图第 ${i + 1} 项缺显示文字`, `b.map.items.${i}.label`);
    }
  });

  if (d.cover?.src && !trim(d.cover.alt)) {
    add("error", "cover-alt", "封面图缺少描述（不填的话封面不会被保存）", "doc.cover.alt");
  }

  const titleLen = trim(d.title).length;
  if (titleLen > 60) {
    add("warning", "title-long", `浏览器标题 ${titleLen} 字，搜索结果里可能被截断`, "doc.title");
  }
  const descLen = trim(d.description).length;
  if (descLen > 160) {
    add("warning", "desc-long", `摘要 ${descLen} 字，超过 160 字的部分通常不显示`, "doc.description");
  }

  // Internal links must point at a published page and end with a slash.
  const seen = new Set();
  const locales = new Set((meta?.locales || []).map((l) => l.urlSegment || l.code));
  let internalLive = 0;
  for (const m of allProse(d).matchAll(LINK_RE)) {
    const href = m[2];
    if (!href.startsWith("/") || seen.has(href)) continue;
    seen.add(href);
    const pathOnly = href.split(/[?#]/)[0];
    const seg = pathOnly.split("/").filter(Boolean);
    if (seg.length !== 2 || !locales.has(seg[0])) continue;
    if (seg[1] === "topics") continue;
    const target = docs.find((x) => x.key === `${seg[0]}/${seg[1]}`);
    if (!target) {
      add("warning", `link-dead-${href}`, `链接指向不存在的页面：${href}`, null);
    } else if (target.state !== "published") {
      add("warning", `link-draft-${href}`, `链接指向还没发布的页面：${href}`, null);
    } else if (!pathOnly.endsWith("/")) {
      add("warning", `link-slash-${href}`, `站内链接结尾要带斜杠：${href}`, null);
    } else {
      internalLive += 1;
    }
  }

  // Same-category cluster with ≥3 published peers but zero body links → satisfaction chain incomplete.
  const peers = docs.filter(
    (x) =>
      x.locale === d.locale &&
      x.category === d.category &&
      x.state === "published" &&
      x.key !== state.baseKey &&
      x.id !== d.id
  );
  if (peers.length >= 3 && internalLive === 0 && d.template !== "hub") {
    add(
      "warning",
      "no-internal-links",
      `同分类已有 ${peers.length} 篇已发布文，正文还没有站内链——满足链不完整（可用 [[ 或右侧「建议内链」）`,
      "tip:links"
    );
  }

  // An AI draft states things nobody has checked yet. On a high-risk page a
  // wrong fact costs the reader money, so there it blocks publishing.
  const unverified = unverifiedCount(state);
  if (unverified) {
    add(
      state.intent.riskLevel === "high" ? "error" : "warning",
      "ai-verify",
      `AI 起草的内容里有 ${unverified} 处事实还没核对`,
      "panel:ai"
    );
  }

  // Inject Human Value (09): soft reminders — empty prose still "correct" but encyclopedic.
  const answerText = trim(getBlock(d, "answer")?.text);
  if (answerText && !/(前|后|停|别|不要|先|再确认|再对|卡住|翻车|before|stop|don't|avoid)/i.test(answerText)) {
    add(
      "warning",
      "ihv-answer",
      "开头结论建议加一条省后悔技巧或翻车时机（Inject Human Value / 写作契约 09）",
      "b.answer.text"
    );
  }
  if (d.template === "do") {
    const stepItems = getBlock(d, "steps")?.items || [];
    const withVerify = stepItems.filter((s) => trim(s?.verify)).length;
    if (stepItems.length >= 3 && withVerify === 0) {
      add(
        "warning",
        "ihv-steps",
        "操作步骤还没有任何核验/停手说明（verify）——关键步建议写失败模式",
        "sec:steps"
      );
    }
  }

  const needsFreshness = state.intent.riskLevel === "high";
  if (needsFreshness) {
    const STALE_DAYS = 90;
    const daysSince = (iso) => {
      const t = Date.parse(`${trim(iso)}T00:00:00Z`);
      if (!Number.isFinite(t)) return Infinity;
      return (Date.now() - t) / 86_400_000;
    };
    if (trim(d.reviewedAt) && daysSince(d.reviewedAt) > STALE_DAYS) {
      add(
        "warning",
        "review-stale",
        `全文复核日 ${d.reviewedAt} 已超过 ${STALE_DAYS} 天，交易所/高风险事实该再核一遍`,
        "doc.reviewedAt"
      );
    }
    const sources = Array.isArray(d.sources) ? d.sources : [];
    if (!sources.length) {
      add(
        "warning",
        "sources-missing",
        "交易所/高风险页建议登记事实源（官方 URL + 复核日），不要只靠正文里的链接",
        "panel:sources"
      );
    } else {
      sources.forEach((s, i) => {
        if (!trim(s?.label) || !trim(s?.url)) {
          add(
            "warning",
            `source-half-${i}`,
            `事实源第 ${i + 1} 条缺名称或网址`,
            `doc.sources.${i}.${trim(s?.label) ? "url" : "label"}`
          );
          return;
        }
        if (!trim(s?.reviewedAt)) {
          add(
            "warning",
            `source-unreviewed-${i}`,
            `事实源「${s.label}」还没填复核日`,
            `doc.sources.${i}.reviewedAt`
          );
        } else if (daysSince(s.reviewedAt) > STALE_DAYS) {
          add(
            "warning",
            `source-stale-${i}`,
            `事实源「${s.label}」复核日 ${s.reviewedAt} 已超过 ${STALE_DAYS} 天`,
            `doc.sources.${i}.reviewedAt`
          );
        }
      });
    }
  }

  return issues;
}

/* ---------- AI draft ---------- */

/**
 * Put an /api/studio/draft result into the state. The body is replaced as a
 * whole; what the author already decided (success criteria, a hand-typed slug,
 * the topic-page link) is kept.
 *
 * `state.ai` remembers what the model flagged as unverified, so publishing can
 * insist those facts were looked at. It lives in the working copy only — it is
 * never written into content/.
 */
export function applyArticle(state, result, { now } = {}) {
  const a = result?.article;
  if (!a) return;
  const d = state.doc;

  if (a.successCriteria && !trim(state.intent.successCriteria)) {
    state.intent.successCriteria = a.successCriteria;
  }
  if (Array.isArray(a.synonyms) && a.synonyms.length) {
    state.intent.synonymCluster = [
      ...new Set([...(state.intent.synonymCluster || []), ...a.synonyms].map(trim)),
    ].filter(Boolean);
  }
  if (a.slug && !state.baseKey && !(state.slugTouched && trim(d.slug))) {
    d.slug = normalizeSlug(a.slug);
  }
  if (a.title) d.title = a.title;
  if (a.h1) d.h1 = a.h1;
  if (!trim(d.title)) d.title = d.h1;
  state.titleSynced = trim(d.title) === trim(d.h1);
  if (a.description) d.description = a.description;

  // A block type the drafter does not write (the map of a topic page) stays.
  const drafted = clone(result.blocks || []);
  const kept = (d.blocks || []).filter((b) => b.type === "map");
  d.blocks = [...drafted, ...kept].sort(
    (x, y) => SECTION_ORDER.indexOf(x.type) - SECTION_ORDER.indexOf(y.type)
  );

  const relations = (d.relations || []).filter((r) => r.type === "parent_hub");
  for (const r of result.relations || []) {
    if (!relations.some((x) => x.toDocumentId === r.toDocumentId)) relations.push({ ...r });
  }
  d.relations = relations;

  if (Array.isArray(a.sources) && a.sources.length) {
    const today = (now || new Date().toISOString()).slice(0, 10);
    const next = a.sources
      .map((s) => ({
        label: trim(s?.label),
        url: trim(s?.url),
        reviewedAt: trim(s?.reviewedAt) || today,
      }))
      .filter((s) => s.label && s.url);
    if (next.length) d.sources = next;
  }

  state.ai = {
    at: now || new Date().toISOString(),
    model: result.model || "",
    rounds: result.report?.rounds || 0,
    verify: (result.verify || []).map((text) => ({ text, done: false })),
    dropped: result.report?.droppedLinks || [],
  };
}

/** Facts the model flagged that the author has not ticked off yet. */
export function unverifiedCount(state) {
  return (state.ai?.verify || []).filter((v) => !v.done).length;
}

/* ---------- pasted lists ---------- */

/** Split one pasted line into an item of the given block type. */
export function itemFromLine(type, line) {
  const text = line.replace(/^\s*(?:[-*•·]|\d+[.、)）])\s*/, "").trim();
  if (type === "boundaries") return text;
  if (type === "steps") return { order: 0, text };
  if (type === "facts") {
    const m = /^(.{1,40}?)\s*(?:\t|\||：|:\s)\s*(.+)$/.exec(text);
    return m ? { label: m[1].trim(), value: m[2].trim() } : { label: "", value: text };
  }
  if (type === "faq") {
    const [question, answer] = text.split(/\|\||\t/).map((s) => s.trim());
    return { question: question || "", answer: answer || "" };
  }
  if (type === "comparison") {
    const [dimension, a, b] = text.split(/\t|\|/).map((s) => s.trim());
    return { dimension: dimension || "", a: a || "", b: b || "" };
  }
  return null;
}

/* ---------- lookups ---------- */

export function docUrl(meta, locale, slug) {
  const loc = (meta?.locales || []).find((l) => l.code === locale);
  return `/${loc?.urlSegment || locale}/${slug}/`;
}

/** The hub page of a hub record in one language, if that language has it. */
export function hubDocFor(meta, hub, locale) {
  if (!hub) return null;
  return (
    (meta?.documents || []).find(
      (x) => x.locale === locale && x.template === "hub" && x.slug === hub.slug
    ) || null
  );
}

/**
 * Hub to preselect for an article: the one of its own topic. Never "the first
 * hub in the list" — that filed exchange guides under position sizing.
 */
export function defaultHubId(meta, category, locale) {
  const hubs = meta?.hubs || [];
  const own = hubs.filter((x) => x.category && x.category === category);
  const withPage = own.find((x) => hubDocFor(meta, x, locale));
  return (withPage || own[0])?.id || "";
}

/** Intent bag for a document (phrase + synonyms) — used by search and suggestions. */
function intentHaystack(meta, intentId) {
  const it = (meta?.intents || []).find((i) => i.id === intentId);
  if (!it) return [];
  return [it.canonicalPhrase, ...(it.synonymCluster || [])].map(str).filter(Boolean);
}

function docSearchHaystack(meta, doc) {
  return [
    doc.h1,
    doc.title,
    doc.slug,
    doc.description,
    ...intentHaystack(meta, doc.intentId),
  ]
    .map((v) => str(v).toLowerCase())
    .filter(Boolean);
}

/** Site articles matching a query, same-locale and published first.
 *  Matches h1/title/slug plus description, intent phrase, and synonymCluster. */
export function searchDocs(meta, query, locale, { excludeKey } = {}) {
  const q = trim(query).toLowerCase();
  return (meta?.documents || [])
    .filter((x) => x.key !== excludeKey)
    .filter((x) => !q || docSearchHaystack(meta, x).some((v) => v.includes(q)))
    .sort(
      (a, b) =>
        Number(b.locale === locale) - Number(a.locale === locale) ||
        Number(b.state === "published") - Number(a.state === "published") ||
        str(a.h1).localeCompare(str(b.h1))
    );
}

/** Paths already linked from body prose (`/locale/slug/`). */
export function linkedPathsInDoc(doc) {
  const out = new Set();
  for (const m of allProse(doc).matchAll(LINK_RE)) {
    const pathOnly = m[2].split(/[?#]/)[0];
    if (pathOnly.startsWith("/")) out.add(pathOnly.endsWith("/") ? pathOnly : `${pathOnly}/`);
  }
  return out;
}

/**
 * Same-locale published articles the author likely should link but has not.
 * Ranked by category / hub / keyword overlap with the current intent.
 */
export function suggestInternalLinks(state, meta, { limit = 8 } = {}) {
  const d = state.doc;
  const locale = d.locale;
  const linkedIds = new Set((d.relations || []).map((r) => r.toDocumentId).filter(Boolean));
  const linkedPaths = linkedPathsInDoc(d);
  const selfUrl = d.slug ? docUrl(meta, locale, d.slug) : "";
  if (selfUrl) linkedPaths.add(selfUrl);

  const myHub = trim(state.intent?.hubId);
  const bag = [
    d.h1,
    d.title,
    state.intent?.canonicalPhrase,
    ...(state.intent?.synonymCluster || []),
    d.category,
  ]
    .map((v) => str(v).toLowerCase())
    .filter(Boolean)
    .join(" ");

  const scored = [];
  for (const x of meta?.documents || []) {
    if (x.locale !== locale) continue;
    if (x.state !== "published") continue;
    if (x.key === state.baseKey || x.id === d.id) continue;
    if (x.id && linkedIds.has(x.id)) continue;
    const url = docUrl(meta, x.locale, x.slug);
    if (linkedPaths.has(url)) continue;

    let score = 0;
    if (x.category && x.category === d.category) score += 4;
    const xHub = (meta?.intents || []).find((i) => i.id === x.intentId)?.hubId;
    if (myHub && xHub && myHub === xHub) score += 3;
    const hay = docSearchHaystack(meta, x).join(" ");
    for (const token of bag.split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 2)) {
      if (hay.includes(token)) score += 1;
    }
    if (score <= 0 && x.category === d.category) score = 1;
    if (score <= 0) continue;
    scored.push({ doc: x, score, url });
  }
  return scored
    .sort((a, b) => b.score - a.score || str(a.doc.h1).localeCompare(str(b.doc.h1)))
    .slice(0, limit);
}
