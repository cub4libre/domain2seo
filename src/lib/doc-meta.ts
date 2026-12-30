/**
 * Small facts shown on cards and article headers so a reader can tell, before
 * clicking, what kind of page it is and how long it takes to read.
 * Everything here is derived from the document itself — nothing is made up.
 */
import { tr, type UiLang } from "./i18n";
import type { SeoDocument } from "./types";

const TYPE_LABELS: Record<string, Record<UiLang, string>> = {
  do: { zh: "操作教程", hant: "操作教學", en: "How-to", vi: "Hướng dẫn thao tác", ko: "단계별 가이드" },
  know: { zh: "概念解释", hant: "概念解釋", en: "Explainer", vi: "Giải thích khái niệm", ko: "개념 설명" },
  know_simple: { zh: "速查", hant: "速查", en: "Quick answer", vi: "Tra nhanh", ko: "간단 정리" },
  compare: { zh: "对比", hant: "對比", en: "Comparison", vi: "So sánh", ko: "비교" },
  hub: { zh: "专题", hant: "專題", en: "Topic guide", vi: "Chủ đề", ko: "주제 가이드" },
  brand: { zh: "关于", hant: "關於", en: "About", vi: "Giới thiệu", ko: "소개" },
};

/** The page's job for the reader (its intent type), in the reader's words. */
export function typeLabel(template: string, locale: string): string {
  const hit = TYPE_LABELS[template];
  return hit ? tr(locale, hit) : "";
}

/** "6 steps" / "6 步" on how-to cards. */
export function stepsLabel(n: number, locale: string): string {
  return tr(locale, {
    en: `${n} steps`,
    zh: `${n} 步`,
    hant: `${n} 步`,
    vi: `${n} bước`,
    ko: `${n}단계`,
  });
}

function bodyText(doc: SeoDocument): string {
  const parts: string[] = [];
  for (const block of doc.blocks) {
    if (block.type === "answer") parts.push(block.text);
    else if (block.type === "facts") {
      for (const item of block.items) parts.push(item.label, item.value, item.note ?? "");
    } else if (block.type === "steps") {
      for (const step of block.items) parts.push(step.text, step.verify ?? "");
    } else if (block.type === "comparison") {
      parts.push(block.verdict);
      for (const row of block.rows) parts.push(row.dimension, row.a, row.b);
    } else if (block.type === "boundaries") parts.push(...block.items);
    else if (block.type === "faq") {
      for (const item of block.items) parts.push(item.question, item.answer);
    } else if (block.type === "map") {
      for (const item of block.items) parts.push(item.label);
    }
  }
  // Links and emphasis count as their visible text only.
  return parts
    .join(" ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*/g, "");
}

/**
 * Whole minutes to read the body, never less than 1.
 * 400 Chinese characters, 500 Korean syllables or 220 Latin words per minute —
 * unhurried reading. Korean is counted by syllable, not by space-separated
 * word: one Korean word carries a noun plus its particles, so a word count
 * would make Korean pages look far shorter than they are.
 */
const HAN_RE = /[\u3400-\u9fff\uf900-\ufaff]/g;
const HANGUL_RE = /[\uac00-\ud7a3]/g;

export function readingMinutes(doc: SeoDocument): number {
  const text = bodyText(doc);
  const cjk = (text.match(HAN_RE) ?? []).length;
  const hangul = (text.match(HANGUL_RE) ?? []).length;
  // \p{L} so accented words (Vietnamese "khối lượng") count as words, not fragments.
  const words = (
    text
      .replace(HAN_RE, " ")
      .replace(HANGUL_RE, " ")
      .match(/[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu) ?? []
  ).length;
  return Math.max(1, Math.round(cjk / 400 + hangul / 500 + words / 220));
}

export function readingLabel(doc: SeoDocument, locale: string): string {
  const m = readingMinutes(doc);
  return tr(locale, {
    en: `${m} min read`,
    zh: `约 ${m} 分钟`,
    hant: `約 ${m} 分鐘`,
    vi: `khoảng ${m} phút`,
    ko: `읽는 시간 약 ${m}분`,
  });
}

/** How many steps a how-to has (0 for other page types). */
export function stepCount(doc: SeoDocument): number {
  const steps = doc.blocks.find((b) => b.type === "steps");
  return steps && steps.type === "steps" ? steps.items.length : 0;
}

/** The date a reader should trust: last update, else last review. */
export function displayDate(doc: SeoDocument): string {
  return doc.updatedAt?.slice(0, 10) || doc.reviewedAt;
}
