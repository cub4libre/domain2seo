/**
 * SEO first-principles rules that need more than "is the field filled in".
 * Pure functions (no file access): used by the Studio preflight, by the AI
 * drafting self-check and by scripts/audit-content.mjs.
 *
 *  - one intent per page: the article must not answer a question another
 *    article in the same language already answers;
 *  - no thin pages: the body must carry enough substance to meet the intent;
 *  - no promises: profit / zero-risk wording is refused on every page;
 *  - trust first on high-risk pages: boundaries and a check for every step.
 *
 * Every finding is { id, group, level: "error" | "warning", label, target }.
 * `target` is an editor location (a field path or "sec:<block>").
 */

const LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g;
const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g;
const WORD_RE = /[A-Za-z0-9]+(?:['’.-][A-Za-z0-9]+)*/g;

const str = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));

/** Text as the reader sees it: link syntax and bare URLs removed. */
export function plainText(text) {
  return str(text)
    .replace(LINK_RE, "$1")
    .replace(/https?:\/\/\S+/g, " ");
}

/** Reading length: CJK characters + latin words. */
export function units(text) {
  const t = plainText(text);
  const cjk = (t.match(CJK_RE) || []).length;
  const words = (t.replace(CJK_RE, " ").match(WORD_RE) || []).length;
  return cjk + words;
}

export function isCjkLocale(locale) {
  return /^(zh|ja|ko)/i.test(str(locale));
}

const getBlock = (doc, type) => (doc?.blocks || []).find((b) => b.type === type);

/** Every piece of body text, grouped by block. Title and description are not body. */
export function bodyParts(doc) {
  const answer = str(getBlock(doc, "answer")?.text);
  const facts = (getBlock(doc, "facts")?.items || []).map((f) =>
    [f.label, f.value, f.note].filter(Boolean).join(" ")
  );
  const steps = (getBlock(doc, "steps")?.items || []).map((s) => ({
    text: str(s.text),
    verify: str(s.verify),
  }));
  const cmp = getBlock(doc, "comparison");
  const comparison = cmp
    ? [cmp.verdict, ...(cmp.rows || []).flatMap((r) => [r.dimension, r.a, r.b])].filter(Boolean)
    : [];
  const boundaries = (getBlock(doc, "boundaries")?.items || []).map(str);
  const faq = (getBlock(doc, "faq")?.items || []).map((q) => ({
    question: str(q.question),
    answer: str(q.answer),
  }));
  return { answer, facts, steps, comparison, boundaries, faq };
}

export function bodyText(doc) {
  const p = bodyParts(doc);
  return [
    p.answer,
    ...p.facts,
    ...p.steps.flatMap((s) => [s.text, s.verify]),
    ...p.comparison,
    ...p.boundaries,
    ...p.faq.flatMap((q) => [q.question, q.answer]),
  ]
    .filter(Boolean)
    .join("\n");
}

/* ------------------------------------------------------------------ */
/* Thin content                                                        */
/* ------------------------------------------------------------------ */

/**
 * Lengths in reading units (CJK characters, or words for latin scripts).
 * `floor` blocks publishing; `good` is the level below which the page is
 * flagged as light. Calibrated on the site's reference article
 * (how-to-calculate-position-size: 494 字 / 316 words), which must pass `good`.
 * Hub and brand pages are exempt from the totals: a hub's substance is its map.
 */
export const LIMITS = {
  cjk: {
    answer: { floor: 40, long: 320 },
    step: 8,
    faqAnswer: 12,
    total: {
      do: { floor: 300, good: 450 },
      know: { floor: 250, good: 400 },
      know_simple: { floor: 150, good: 250 },
      compare: { floor: 250, good: 400 },
    },
    unit: " 字",
  },
  latin: {
    answer: { floor: 20, long: 160 },
    step: 5,
    faqAnswer: 6,
    total: {
      do: { floor: 180, good: 280 },
      know: { floor: 140, good: 240 },
      know_simple: { floor: 80, good: 140 },
      compare: { floor: 140, good: 240 },
    },
    unit: " 词",
  },
};

export function limitsFor(locale) {
  return isCjkLocale(locale) ? LIMITS.cjk : LIMITS.latin;
}

const list = (nums) => nums.join("、");

function substanceRules(doc, intent) {
  const out = [];
  const L = limitsFor(doc?.locale);
  const u = L.unit;
  const p = bodyParts(doc);
  const add = (level, id, label, target) =>
    out.push({ id: `substance-${id}`, group: "substance", level, label, target });

  const answerLen = units(p.answer);
  if (p.answer.trim()) {
    if (answerLen < L.answer.floor) {
      add(
        "error",
        "answer-short",
        `开头结论只有 ${answerLen}${u}，说不清结论（至少 ${L.answer.floor}${u}，写成 2–4 句）`,
        "b.answer.text"
      );
    } else if (answerLen > L.answer.long) {
      add(
        "warning",
        "answer-long",
        `开头结论有 ${answerLen}${u}，偏长：留 2–4 句结论，细节放到下面的区块`,
        "b.answer.text"
      );
    }
  }

  const limit = L.total[doc?.template];
  const total = units(bodyText(doc));
  if (limit) {
    if (total < limit.floor) {
      add(
        "error",
        "total-thin",
        `正文一共 ${total}${u}，内容太薄（这类文章至少 ${limit.floor}${u}）。补充步骤细节、要点或常见问题`,
        doc.template === "do" ? "sec:steps" : doc.template === "compare" ? "sec:comparison" : "sec:facts"
      );
    } else if (total < limit.good) {
      add(
        "warning",
        "total-light",
        `正文一共 ${total}${u}，偏薄（建议 ${limit.good}${u}以上）`,
        "sec:faq"
      );
    }
  }

  const shortSteps = p.steps
    .map((s, i) => ({ n: i + 1, len: units(s.text) }))
    .filter((s) => s.len > 0 && s.len < L.step);
  if (shortSteps.length) {
    add(
      doc?.template === "do" && shortSteps.length === p.steps.length ? "error" : "warning",
      "step-short",
      `第 ${list(shortSteps.map((s) => s.n))} 步不到 ${L.step}${u}，读者照着做不了：写清在哪里、点什么、填什么`,
      "sec:steps"
    );
  }

  // On a high-risk page the same gap is an error (see riskRules); say it once.
  if (doc?.template === "do" && intent?.riskLevel !== "high") {
    const noVerify = p.steps.map((s, i) => (s.verify.trim() ? 0 : i + 1)).filter(Boolean);
    if (noVerify.length && p.steps.length) {
      add(
        "warning",
        "step-verify",
        `第 ${list(noVerify)} 步没写「怎么确认做对了」`,
        "sec:steps"
      );
    }
  }

  const shortFaq = p.faq
    .map((q, i) => ({ n: i + 1, len: units(q.answer) }))
    .filter((q) => q.len > 0 && q.len < L.faqAnswer);
  if (shortFaq.length) {
    add(
      "warning",
      "faq-short",
      `常见问题第 ${list(shortFaq.map((q) => q.n))} 条的回答不到 ${L.faqAnswer}${u}，等于没回答`,
      "sec:faq"
    );
  }

  return out;
}

/* ------------------------------------------------------------------ */
/* Promises                                                            */
/* ------------------------------------------------------------------ */

const PROMISES = [
  /稳赚|包赚|必赚|躺赚|稳赢|包赢/g,
  /(?:保证|确保|承诺|担保)[^，。；！？,.;!?\n]{0,6}(?:盈利|赚钱|收益|回报|回本|不亏)/g,
  // "无风险利率 / risk-free rate" is a finance term, not a promise.
  /保本(?!金)|零风险|无风险(?!利率|收益率|资产)|没有风险|毫无风险|稳定盈利|只赚不赔/g,
  /guaranteed?\s+(?:profits?|returns?|income|gains?|wins?)/gi,
  /risk[- ]free(?!\s+(?:rate|assets?|returns?|bonds?|securit))|zero[- ]risk|can(?:'|’)?t\s+lose|never\s+lose|sure[- ]fire/gi,
  // Korean. 원금 보장 / 확정 수익 / 수익 보장: guaranteed principal or profit.
  // Not "수익 확정" (locking in a profit = 익절) and not "고정 수익" (fixed income).
  /원금\s*(?:보장|보전)|손실\s*보전|(?:확정|보장)\s*수익|(?:수익|이익|수익률)(?:을|이|은)?\s*(?:보장|약속)/g,
  // 무조건 수익 / 반드시 오른다 / 100% 수익: certainty about the outcome.
  /(?:무조건|반드시|틀림없이|확실히)\s*(?:수익|이익|돈을?\s*벌|오른다|오릅니다|오르는|상승|이긴다|이깁니다)|(?:100|백)\s*(?:%|퍼센트|프로)\s*(?:수익|이익|승률|보장|안전|확실)/g,
  // 손실 없는 / 무위험 / 리스크 제로: no-loss, no-risk. "무위험 이자율" is a finance term,
  // and "손실 없이 연습" (practising on a demo account) is not a promise.
  /손실\s*(?:없는|제로)|무손실|무위험(?!\s*(?:이자율|수익률|금리|자산|차익))|(?:리스크|위험)\s*(?:없는|제로)|절대\s*(?:잃지|손해\s*보지)\s*않/g,
];
/**
 * Earlier words in the same clause that turn a match into a denial or a warning
 * about someone else's claim: "不承诺收益", "没有人能保证盈利", "警惕所谓零风险",
 * "no strategy is risk-free".
 */
/*
 * The denial reaches to the end of its clause, lists included: in
 * "不推荐具体杠杆、跟单策略或「稳赚」活动" the 不 governs all three items. (It used to
 * reach 10 characters, which blocked six published pages that only say what
 * they do not promise.) The second group names whose claim it is: the other
 * party, a scam, a red-flag list.
 */
const DENIED_ZH =
  /(?:不|没|无法|别|勿|并非|所谓|号称|声称|自称|宣称|警惕|小心|当心|谨防|拒绝|远离|对方|骗子|骗局|诈骗|话术|红线)[^，。；！？,.;!?\n]{0,28}$/;
const DENIED_EN =
  /(?:\b(?:not|no|never|none|nothing|nobody|without|cannot|beware|avoid|so[- ]called|claims?|claiming|promises?|promising|scams?)\b|n(?:'|’)t\b)[^,.;!?\n]{0,48}$/i;
/** Right after the match: the text is naming a sales pitch, not making one ("稳赚话术"). */
const PITCH_AFTER_ZH = /^(?:的|类|式)?(?:话术|骗局|套路|噱头|陷阱|说法)/;
/*
 * Korean puts the denial AFTER what it denies — "수익을 보장하지 않습니다",
 * "원금 보장 상품이 아닙니다", "손실 없는 거래는 없습니다" — or reports the claim as
 * someone else's: "…한다는 광고는 의심하세요", "…라고 말하는 곳은 사기입니다".
 * So the rest of the clause is read too, not only the words before the match.
 */
/* Sentence-final negations only: "걱정 없이", "않아도 됩니다" assert, they do not deny. */
const DENIED_AFTER_KO =
  /않(?:습니다|는다|는|으며|고|음|았|을|아요)|없(?:습니다|다|어요|으며|으니|고|음|었)|수\s*없|아닙|아니[다며라고]|아닌|못\s*(?:합|한|해)|불가|말아|마세요|마십시오|금물|금지|의심|사기|스캠|허위|과장|거짓|광고|문구|[다라]는|[다라]고|착각|환상|오해|믿지|속지|유혹|현혹|미끼|함정|경계|조심|주의|피하|멀리/;
const DENIED_BEFORE_KO =
  /(?:이른바|소위|자칭|사기|스캠|허위|과장|경고|주의|조심|의심)[^,.;!?\n]{0,28}$/;

/** The clause leaves a quotation open: what follows is someone else's wording. */
function quoteOpen(clause) {
  const open = (a, b) => clause.lastIndexOf(a) > clause.lastIndexOf(b);
  return (
    open("「", "」") ||
    open("『", "』") ||
    open("“", "”") ||
    open("‘", "’") ||
    (clause.match(/"/g) || []).length % 2 === 1 ||
    // A straight single quote right before the phrase (Korean quotes this way:
    // '원금 보장'); counting them would trip over English apostrophes.
    /'\s*$/.test(clause)
  );
}

/** Promise wording that is asserted, not denied or quoted. Returns the matched phrases. */
export function findPromises(text) {
  const t = plainText(text);
  const hits = [];
  for (const re of PROMISES) {
    for (const m of t.matchAll(re)) {
      const clause = t.slice(Math.max(0, m.index - 60), m.index).split(/[，。；！？,.;!?\n]/).pop() || "";
      if (DENIED_ZH.test(clause) || DENIED_EN.test(clause) || DENIED_BEFORE_KO.test(clause)) continue;
      if (quoteOpen(clause)) continue;
      const end = m.index + m[0].length;
      if (PITCH_AFTER_ZH.test(t.slice(end, end + 4))) continue;
      // Only Korean matches are read forwards: Chinese and English deny in front.
      if (/[\uac00-\ud7a3]/.test(m[0])) {
        const rest = t.slice(end, end + 48).split(/[,.;!?\n]/)[0];
        if (DENIED_AFTER_KO.test(rest)) continue;
      }
      hits.push(m[0]);
    }
  }
  return [...new Set(hits)];
}

function promiseRules(doc) {
  const text = [doc?.title, doc?.h1, doc?.description, bodyText(doc)].filter(Boolean).join("\n");
  const hits = findPromises(text);
  if (!hits.length) return [];
  return [
    {
      id: "claims-promise",
      group: "claims",
      level: "error",
      label: `出现收益或零风险承诺：「${hits.slice(0, 3).join("」「")}」。删掉，或改成明确的否定说法`,
      target: null,
    },
  ];
}

/* ------------------------------------------------------------------ */
/* High-risk pages                                                     */
/* ------------------------------------------------------------------ */

function riskRules(intent, doc) {
  if (intent?.riskLevel !== "high") return [];
  const out = [];
  const p = bodyParts(doc);
  const add = (level, id, label, target) =>
    out.push({ id: `risk-${id}`, group: "risk", level, label, target });

  if (p.boundaries.filter((b) => b.trim()).length < 2) {
    add(
      "error",
      "boundaries",
      "高风险页必须写清「本页不覆盖什么」（至少 2 条：不提供什么、不承诺什么）",
      "sec:boundaries"
    );
  }
  if (doc?.template === "do" && p.steps.length) {
    const noVerify = p.steps.map((s, i) => (s.verify.trim() ? 0 : i + 1)).filter(Boolean);
    if (noVerify.length) {
      add(
        "error",
        "verify",
        `高风险教程每一步都要写「怎么确认做对了」（第 ${list(noVerify)} 步没写）`,
        "sec:steps"
      );
    }
  }
  const early = [p.answer, ...p.facts, ...p.steps.map((s) => s.text)].join("\n");
  if (!/\]\(https:\/\/[^)\s]+\)|https:\/\/\S+/.test(early)) {
    add(
      "warning",
      "source",
      "高风险页建议在结论、要点或步骤里给出官方来源链接（https），让读者能自己核对",
      "b.answer.text"
    );
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* One intent per page                                                 */
/* ------------------------------------------------------------------ */

/** Letters and digits only, lower-case: "如何 注册币安？" === "如何注册币安". */
export function normPhrase(text) {
  return str(text)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Different ways of asking the same kind of question count as one. */
function unifyQuestionWords(text) {
  return str(text)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/怎么样|怎么|怎样|咋样|咋/g, "如何")
    .replace(/啥是|什么叫/g, "什么是")
    // Korean: "가입하는 법 / 가입하는 방법 / 가입 방법" and "…란 / …이란 무엇인가요 / …뭔가요".
    .replace(/하는\s*(?:법|방법)/g, " 방법")
    .replace(/(?:이란|란|은|는|이|가)?\s*(?:무엇인가요|무엇인가|뭔가요|뭐예요)/g, "란")
    .replace(/\bhow (?:do|can|should|would) (?:i|you|we)\b/g, "how to")
    .replace(/\bwhat(?:'|’)s\b/g, "what is");
}

function phraseTokens(text) {
  const t = unifyQuestionWords(text);
  const tokens = new Set();
  for (const w of t.replace(CJK_RE, " ").match(WORD_RE) || []) tokens.add(w);
  for (const run of t.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]+/g) || []) {
    if (run.length === 1) tokens.add(run);
    for (let i = 0; i < run.length - 1; i += 1) tokens.add(run.slice(i, i + 2));
  }
  return tokens;
}

/** 0…1: how much two phrasings share (Dice over words and CJK character pairs). */
export function phraseSimilarity(a, b) {
  const ta = phraseTokens(a);
  const tb = phraseTokens(b);
  if (!ta.size || !tb.size) return 0;
  let common = 0;
  for (const t of ta) if (tb.has(t)) common += 1;
  return (2 * common) / (ta.size + tb.size);
}

export const SIMILAR_AT = 0.65;

/**
 * The article (same language) whose question or H1 is word-for-word this
 * phrase, or null. Used before drafting: no point writing a second page for it.
 */
export function exactIntentOwner(phrase, locale, site) {
  const mine = normPhrase(phrase);
  if (!mine) return null;
  const intents = new Map((site?.intents || []).map((i) => [i.id, i]));
  return (
    (site?.documents || []).find((other) => {
      if (other.locale !== locale) return false;
      const oi = intents.get(other.intentId);
      return [oi?.canonicalPhrase, other.h1].some((p) => p && normPhrase(p) === mine);
    }) || null
  );
}

/**
 * Near-duplicate owner: synonym hit or phrase similarity ≥ SIMILAR_AT.
 * Used at create-time so authors must confirm before spinning a near-synonym page.
 */
export function similarIntentOwner(phrase, locale, site) {
  const mine = normPhrase(phrase);
  if (!mine) return null;
  const intents = new Map((site?.intents || []).map((i) => [i.id, i]));
  let best = null;
  let bestScore = 0;
  for (const other of site?.documents || []) {
    if (other.locale !== locale) continue;
    if (other.template === "hub") continue;
    const oi = intents.get(other.intentId);
    const mains = [oi?.canonicalPhrase, other.h1].filter(Boolean);
    const syns = oi?.synonymCluster || [];
    if (syns.some((s) => normPhrase(s) === mine) || mains.some((p) => normPhrase(p) === mine)) {
      return {
        ...other,
        matchReason: "近义问法或主问题已登记为该文覆盖",
        matchScore: 1,
      };
    }
    for (const o of mains) {
      const score = phraseSimilarity(phrase, o);
      if (score >= SIMILAR_AT && score > bestScore) {
        bestScore = score;
        best = {
          ...other,
          matchReason: `与「${o}」相似度 ${Math.round(score * 100)}%`,
          matchScore: score,
        };
      }
    }
  }
  return best;
}

/** Success criteria must be a testable “reader can / 读者能… / 독자가 …할 수 있다” statement. */
export function successCriteriaOk(text) {
  const t = str(text).trim();
  if (t.length < 8) return false;
  // Same list as content-framework/validation/rules.ts.
  return /能|会|知道|可以|读完|수\s*있|알게\s*된다|안다|이해한다|구분한다|설명한다|can\b|knows?\b|leaves?\b|understands?\b|explains?\b|chooses?\b|computes?\b|completes?\b|recalls?\b|contrasts?\b|defines?\b|sees?\b|picks?\b/i.test(
    t
  );
}

/**
 * @param site { documents: [{ id, key, locale, slug, h1, title, intentId, template }],
 *               intents: [{ id, canonicalPhrase, synonymCluster }] }
 */
function intentRules(intent, doc, site) {
  if (!site || !doc?.locale) return [];
  const out = [];
  const add = (level, id, label, target) =>
    out.push({ id: `intent-${id}`, group: "intent", level, label, target });

  const intents = new Map((site.intents || []).map((i) => [i.id, i]));
  const myKey = `${doc.locale}/${doc.slug || ""}`;
  const phrase = str(intent?.canonicalPhrase).trim();
  const myPhrase = normPhrase(phrase);
  const myH1 = normPhrase(doc.h1);
  const mySyn = (intent?.synonymCluster || []).map(str).filter((s) => s.trim());

  for (const other of site.documents || []) {
    if (other.locale !== doc.locale) continue;
    if ((doc.id && other.id === doc.id) || other.key === myKey) continue;
    const name = `《${other.h1 || other.title || other.slug}》`;
    const oi = intents.get(other.intentId);
    const otherMain = [oi?.canonicalPhrase, other.h1].filter(Boolean);
    const otherMainNorm = new Set(otherMain.map(normPhrase).filter(Boolean));
    const otherSynNorm = new Set((oi?.synonymCluster || []).map(normPhrase).filter(Boolean));
    const tag = other.key;

    if (intent?.id && other.intentId === intent.id) {
      add(
        "error",
        `same-${tag}`,
        `这条搜索意图已经由${name}回答。同一语言下一个问题只写一页：去改那篇，或给这页换一个不同的问题`,
        "intent.canonicalPhrase"
      );
      continue;
    }
    if (myPhrase && otherMainNorm.has(myPhrase)) {
      add(
        "error",
        `phrase-${tag}`,
        `「${phrase}」已经由${name}回答。一个问题只写一页：去改那篇，或给这页换一个不同的问题`,
        "intent.canonicalPhrase"
      );
      continue;
    }
    if (myH1 && normPhrase(other.h1) === myH1) {
      add("error", `h1-${tag}`, `主标题和${name}完全相同，两页会互相抢排名`, "doc.h1");
      continue;
    }
    if (myPhrase && otherSynNorm.has(myPhrase)) {
      add(
        "error",
        `claimed-${tag}`,
        `「${phrase}」已登记为${name}的近义问法。同一问题只写一页：去改那篇，或换一个不同的问题`,
        "intent.canonicalPhrase"
      );
      continue;
    }
    const shared = mySyn.filter((s) => {
      const n = normPhrase(s);
      return n && (otherMainNorm.has(n) || otherSynNorm.has(n));
    });
    if (shared.length) {
      add(
        "warning",
        `synonym-${tag}`,
        `近义问法「${shared.slice(0, 3).join("」「")}」已经归${name}回答，从这页的近义问法里删掉`,
        "synonyms"
      );
      continue;
    }
    // A hub is the umbrella of its topic: being close to it is expected.
    if (other.template === "hub" || doc.template === "hub") continue;
    const score = Math.max(
      ...otherMain.map((o) => (phrase ? phraseSimilarity(phrase, o) : 0)),
      doc.h1 && other.h1 ? phraseSimilarity(doc.h1, other.h1) : 0,
      0
    );
    if (score >= SIMILAR_AT) {
      add(
        "warning",
        `similar-${tag}`,
        `和${name}问的很接近（相似度 ${Math.round(score * 100)}%）。确认两页回答的不是同一个问题，否则合并到一页`,
        "intent.canonicalPhrase"
      );
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */

export const RULE_GROUPS = {
  intent: "一页一意图：没有和其他文章回答同一个问题",
  substance: "内容充实：结论、步骤、正文长度够用",
  claims: "没有收益或零风险承诺",
  risk: "高风险页：边界和每步核验齐全",
  funnel: "注册漏斗：角色、带码外链、开户内链（写作契约 10）",
};

import { loadSiteConfig } from "../scripts/lib/load-config.mjs";

const FUNNEL_ROLES = new Set(["conversion", "reminder", "hub", "concept"]);

function funnelConfig() {
  try {
    return loadSiteConfig().funnel || { enabled: false };
  } catch {
    return { enabled: false };
  }
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasCodedAffiliate(raw, cfg) {
  const needles = Array.isArray(cfg?.codedUrlPatterns) ? cfg.codedUrlPatterns : [];
  return needles.some((n) => n && raw.includes(n));
}

/** Writing-contract two-hop funnel checks driven by site.config.json. */
export function funnelRules(doc, site, opts = {}) {
  const cfg = funnelConfig();
  if (!cfg.enabled || cfg.enforceInAudit === false) return [];
  const out = [];
  const add = (level, id, label, target) =>
    out.push({ id, group: "funnel", level, label, target });

  const syncCatalog = opts.syncFunnelCatalog === true;
  const catalog = site?.funnel || {};
  const roles = catalog.roles || {};
  const registerPath = new Set(catalog.registerPathSlugs || []);
  const canonical = roles[doc.slug] || null;
  const declared = str(doc.funnelRole).trim();
  const role = FUNNEL_ROLES.has(declared)
    ? declared
    : canonical || null;

  if (!declared) {
    add(
      canonical ? "warning" : "error",
      "funnel-role-missing",
      canonical
        ? `未填写漏斗角色 funnelRole（目录建议：${canonical}）`
        : "未填写漏斗角色 funnelRole（conversion / reminder / hub / concept），且 slug 不在 funnel-roles.json",
      "doc.funnelRole"
    );
  } else if (!FUNNEL_ROLES.has(declared)) {
    add(
      "error",
      "funnel-role-invalid",
      `漏斗角色「${declared}」无效，只能是 conversion / reminder / hub / concept`,
      "doc.funnelRole"
    );
  } else if (canonical && declared !== canonical) {
    add(
      syncCatalog ? "warning" : "error",
      "funnel-role-mismatch",
      syncCatalog
        ? `发布时将同步更新 content/meta/funnel-roles.json（${canonical} → ${declared}）`
        : `漏斗角色「${declared}」与目录「${canonical}」不一致（content/meta/funnel-roles.json）`,
      "doc.funnelRole"
    );
  } else if (!canonical) {
    add(
      "warning",
      "funnel-role-uncatalogued",
      syncCatalog
        ? `新 slug「${doc.slug}」发布时将自动写入 content/meta/funnel-roles.json`
        : `新 slug「${doc.slug}」还不在 funnel-roles.json——请同步写入该 JSON`,
      "doc.funnelRole"
    );
  }

  if (!role) return out;

  const raw = JSON.stringify(doc);
  const coded = hasCodedAffiliate(raw, cfg);
  const promoCode = String(cfg.promoCode || "").trim();
  const hasCode = promoCode ? new RegExp(`\\b${escapeRegExp(promoCode)}\\b`).test(raw) : false;

  if (role === "conversion") {
    if ((cfg.codedUrlPatterns || []).length > 0 && !coded) {
      add(
        "error",
        "funnel-conversion-coded",
        "Conversion page is missing a configured partner/coded URL",
        "b.answer.text"
      );
    }
    if (promoCode && !hasCode) {
      add(
        "error",
        "funnel-conversion-code",
        `Conversion page must mention configured promo code (${promoCode})`,
        "b.answer.text"
      );
    }
  } else {
    if (coded) {
      add(
        "error",
        "funnel-leak-coded",
        `${role} page must not contain coded partner URLs (two-hop funnel only)`,
        "b.answer.text"
      );
    }
    if (promoCode && hasCode) {
      add(
        "error",
        "funnel-leak-code",
        `${role} page must not print promo code ${promoCode} (keep on conversion pages only)`,
        "b.answer.text"
      );
    }

    const idToSlug = new Map(
      (site?.documents || []).map((d) => [d.id, d.slug])
    );
    let hasPath = registerPath.size === 0;
    for (const slug of registerPath) {
      if (
        raw.includes(`/${doc.locale}/${slug}/`) ||
        raw.includes(`/${slug}/`)
      ) {
        hasPath = true;
        break;
      }
    }
    if (!hasPath) {
      for (const rel of doc.relations || []) {
        const slug = idToSlug.get(rel.toDocumentId);
        if (slug && registerPath.has(slug)) {
          hasPath = true;
          break;
        }
      }
    }
    if (!hasPath && (doc.indexPolicy || "index") === "index") {
      add(
        "warning",
        "funnel-no-register-path",
        `${role} page has no internal link/relation toward a conversion guide or main hub`,
        "tip:links"
      );
    }
  }

  return out;
}

/** All findings for one article. `site` may be omitted (intent rules are then skipped). */
export function seoFindings(payload, site) {
  const { intent, document: doc } = payload ?? {};
  if (!doc || !Array.isArray(doc.blocks)) return [];
  return [
    ...intentRules(intent, doc, site),
    ...substanceRules(doc, intent),
    ...promiseRules(doc),
    ...riskRules(intent, doc),
    ...funnelRules(doc, site, {
      syncFunnelCatalog: payload?.syncFunnelCatalog === true,
    }),
  ];
}

/** Groups that apply to this article (the high-risk group only on high-risk pages). */
export function ruleGroupsFor(payload, site) {
  return Object.keys(RULE_GROUPS).filter((g) => {
    if (g === "risk") return payload?.intent?.riskLevel === "high";
    if (g === "intent") return Boolean(site);
    if (g === "funnel") return Boolean(site);
    return true;
  });
}
