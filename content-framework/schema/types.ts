/**
 * SEO Content Framework — core schema
 * One Document = one locale × one primary Intent.
 * Storage is swappable; this contract is not.
 */

export type LocaleCode = string; // BCP 47-ish: "en", "zh-CN", "zh-TW", "ja", ...

export type IntentType =
  | "hub"
  | "know"
  | "know_simple"
  | "do"
  | "compare"
  | "brand";

/** Topical browse/search cluster — orthogonal to IntentType (page shape). */
export type TopicCategory = string;

export type PublishState = "draft" | "review" | "published";

/** Whether this locale URL may enter sitemap / hreflang / index. */
export type IndexPolicy = "index" | "noindex";

export type RelationType =
  | "parent_hub"
  | "defines"
  | "deepens"
  | "compares"
  | "next_step"
  | "related";

export type BlockType =
  | "answer"
  | "facts"
  | "steps"
  | "comparison"
  | "faq"
  | "boundaries"
  | "map";

export interface LocaleRecord {
  code: LocaleCode;
  /** Native or English label for editors */
  label: string;
  /** Directory / URL segment, usually same as code */
  urlSegment: string;
  /** Default index policy for newly created docs in this locale */
  defaultIndexPolicy: IndexPolicy;
  /** false = locale reserved, not shipped */
  enabled: boolean;
}

export interface Intent {
  id: string;
  /** Canonical wording in source locale (usually en) for editors */
  canonicalPhrase: string;
  type: IntentType;
  /** Testable success criterion — if unmet, page failed the user */
  successCriteria: string;
  /** 0–1 editorial priority */
  businessValue: number;
  /** Higher = ranking systems more risk-sensitive (downloads, finance claims…) */
  riskLevel: "low" | "medium" | "high";
  /** Near-paraphrases covered by the same primary Document per locale */
  synonymCluster: string[];
  /** Optional hub this intent belongs to */
  hubId?: string;
  /**
   * Where the intent is fulfilled. Default/document = article Document;
   * tool = interactive /tools/* surface (may still have a noindex legacy doc).
   */
  surface?: "document" | "tool";
  /** Path template when surface is tool, e.g. "/{locale}/tools/saas-pricing-calculator/" */
  canonicalPath?: string;
}

export interface BlockBase {
  type: BlockType;
  id: string;
}

export interface AnswerBlock extends BlockBase {
  type: "answer";
  /** 2–4 sentences; leads the page; must state the outcome */
  text: string;
}

export interface FactItem {
  label: string;
  value: string;
  /** Optional verification note, e.g. formula assumption */
  note?: string;
}

export interface FactsBlock extends BlockBase {
  type: "facts";
  items: FactItem[];
}

/** Optional figure attached to a how-to step (Studio uploads → public/content/…). */
export interface StepImage {
  /** Site path, e.g. /content/en/setup-stripe-billing/step-1.webp */
  src: string;
  alt: string;
  caption?: string;
  width?: number;
  height?: number;
}

export interface StepItem {
  order: number;
  /** One verb + one object; independently quotable */
  text: string;
  /** Optional verify-after-step cue */
  verify?: string;
  /** Preferred: zero or more instructional images for this step */
  images?: StepImage[];
  /** @deprecated Use images[] — kept for older Studio saves */
  image?: StepImage;
}

/** Normalize legacy single `image` into `images[]`. */
export function normalizeStepImages(step: StepItem): StepImage[] {
  if (Array.isArray(step.images) && step.images.length) {
    return step.images.filter((img) => img?.src);
  }
  if (step.image?.src) return [step.image];
  return [];
}

export interface StepsBlock extends BlockBase {
  type: "steps";
  /** Platform / context label if split, e.g. "Spot", "Futures" */
  context?: string;
  items: StepItem[];
}

export interface ComparisonRow {
  dimension: string;
  a: string;
  b: string;
}

export interface ComparisonBlock extends BlockBase {
  type: "comparison";
  optionA: string;
  optionB: string;
  /** One-line verdict before the table */
  verdict: string;
  rows: ComparisonRow[];
}

export interface FaqItem {
  question: string;
  answer: string;
}

export interface FaqBlock extends BlockBase {
  type: "faq";
  items: FaqItem[];
}

export interface BoundariesBlock extends BlockBase {
  type: "boundaries";
  /** What this page does NOT cover / must not claim */
  items: string[];
}

export interface MapLink {
  documentId: string;
  label: string;
  relation: RelationType;
}

export interface MapBlock extends BlockBase {
  type: "map";
  /** Hub topic map — child intents/docs */
  items: MapLink[];
}

export type ContentBlock =
  | AnswerBlock
  | FactsBlock
  | StepsBlock
  | ComparisonBlock
  | FaqBlock
  | BoundariesBlock
  | MapBlock;

export interface DocumentRelation {
  toDocumentId: string;
  type: RelationType;
}

/** Official / primary fact source for perishable claims (fees, thresholds, UI copy). */
export interface DocumentSource {
  label: string;
  url: string;
  /** ISO date YYYY-MM-DD — last time a human checked this source still matches the page */
  reviewedAt: string;
}

/** Writing-contract page role in the two-hop register funnel (see docs/seo-core/10). */
export type FunnelRole = "conversion" | "reminder" | "hub" | "concept";

export interface SeoDocument {
  id: string;
  /** Stable slug, locale-independent identity piece */
  slug: string;
  locale: LocaleCode;
  intentId: string;
  template: IntentType;
  /** Topical category for Research nav / hubs (not the page template). */
  category: TopicCategory;
  title: string;
  h1: string;
  /** SERP / social description — not a ranking spell */
  description: string;
  /** ISO date YYYY-MM-DD — first publish (optional; do not invent) */
  publishedAt?: string;
  /** ISO date YYYY-MM-DD — last factual review */
  reviewedAt: string;
  /** ISO datetime — last Studio save (carousel / recency) */
  updatedAt?: string;
  state: PublishState;
  indexPolicy: IndexPolicy;
  /**
   * Register-funnel role (contract 10). Must match content/meta/funnel-roles.json.
   * conversion = coded CTA OK; reminder/hub/concept = internal path only.
   */
  funnelRole?: FunnelRole;
  /** Translation group: same logical doc across locales share one key */
  translationKey: string;
  blocks: ContentBlock[];
  relations: DocumentRelation[];
  /**
   * Fact sources (official URLs). Prefer over scattering unverifiable claims
   * only in body prose — especially high-risk or time-sensitive pages.
   */
  sources?: DocumentSource[];
  /** Optional author / entity labels for trust UI */
  authors?: string[];
  /**
   * Optional cover for list cards / carousel / article header.
   * Omit rather than use empty decorative placeholders.
   */
  cover?: StepImage;
}

export interface HubRecord {
  id: string;
  /** Source-language hub name */
  name: string;
  /** Primary slug segment under locale, e.g. "position-sizing" */
  slug: string;
  /** Topic this hub belongs to — Studio preselects the hub of an article's topic. */
  category?: string;
  summary: string;
}

/** Required blocks by template — used by publish validators */
export const TEMPLATE_REQUIRED_BLOCKS: Record<IntentType, BlockType[]> = {
  hub: ["answer", "map"],
  know: ["answer", "facts"],
  know_simple: ["answer", "facts"],
  do: ["answer", "steps"],
  compare: ["answer", "comparison"],
  brand: ["answer"],
};

export const TEMPLATE_RECOMMENDED_BLOCKS: Record<IntentType, BlockType[]> = {
  hub: ["faq", "boundaries"],
  know: ["faq", "boundaries"],
  know_simple: ["faq"],
  do: ["facts", "faq", "boundaries"],
  compare: ["facts", "faq", "boundaries"],
  brand: ["facts", "faq"],
};
