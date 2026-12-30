import {
  type ContentBlock,
  type Intent,
  type IntentType,
  type LocaleRecord,
  type SeoDocument,
  normalizeStepImages,
  TEMPLATE_REQUIRED_BLOCKS,
} from "../schema/types";

export type ValidationSeverity = "error" | "warning";

export interface ValidationIssue {
  code: string;
  severity: ValidationSeverity;
  message: string;
  path?: string;
}

export interface ValidationContext {
  document: SeoDocument;
  intent?: Intent;
  locale?: LocaleRecord;
  /** All docs sharing translationKey or hub — for cross-checks */
  siblings?: SeoDocument[];
}

function hasBlock(blocks: ContentBlock[], type: ContentBlock["type"]): boolean {
  return blocks.some((b) => b.type === type);
}

/** Hard gate: errors must be zero before indexable publish. */
export function validateDocument(ctx: ValidationContext): ValidationIssue[] {
  const { document: doc, intent, locale } = ctx;
  const issues: ValidationIssue[] = [];

  if (doc.template !== intent?.type && intent) {
    issues.push({
      code: "TEMPLATE_INTENT_MISMATCH",
      severity: "error",
      message: `template "${doc.template}" != intent.type "${intent.type}"`,
      path: "template",
    });
  }

  if (intent) {
    const sc = (intent.successCriteria || "").trim();
    // Korean: "독자가 …할 수 있다 / 안다 / 구분한다" — the verb closes the sentence.
    const testable =
      sc.length >= 8 &&
      /能|会|知道|可以|读完|수\s*있|알게\s*된다|안다|이해한다|구분한다|설명한다|can\b|knows?\b|leaves?\b|understands?\b|explains?\b|chooses?\b|computes?\b|completes?\b|recalls?\b|contrasts?\b|defines?\b|sees?\b|picks?\b/i.test(
        sc
      );
    if (!testable) {
      issues.push({
        code: "SUCCESS_CRITERIA_WEAK",
        severity: "error",
        message:
          'successCriteria must be testable ("读者能…" / "Reader can…" / "독자가 …할 수 있다") — including compare',
        path: "intent.successCriteria",
      });
    }
  }

  const required = TEMPLATE_REQUIRED_BLOCKS[doc.template as IntentType] ?? [];
  for (const t of required) {
    if (!hasBlock(doc.blocks, t)) {
      issues.push({
        code: "MISSING_REQUIRED_BLOCK",
        severity: "error",
        message: `template "${doc.template}" requires block "${t}"`,
        path: "blocks",
      });
    }
  }

  if (doc.state === "published" && doc.indexPolicy === "index") {
    if (!doc.title.trim() || !doc.h1.trim()) {
      issues.push({
        code: "EMPTY_TITLE_OR_H1",
        severity: "error",
        message: "published+index requires non-empty title and h1",
      });
    }
    if (locale && !locale.enabled) {
      issues.push({
        code: "LOCALE_DISABLED",
        severity: "error",
        message: `locale "${doc.locale}" is not enabled — cannot index`,
        path: "locale",
      });
    }
  }

  // Intent alignment heuristic: h1 should share signal with canonical phrase tokens
  // (Latin words, Chinese runs, Korean words — Hangul would otherwise be thrown away
  // and a Korean phrase would never be compared at all).
  if (intent) {
    const tokens = intent.canonicalPhrase
      .toLowerCase()
      .split(/[^a-z0-9\u4e00-\u9fff\uac00-\ud7a3]+/)
      .filter((t) => t.length > 2);
    const h1 = doc.h1.toLowerCase();
    const hit = tokens.filter((t) => h1.includes(t)).length;
    if (tokens.length >= 2 && hit < 1) {
      issues.push({
        code: "H1_INTENT_WEAK",
        severity: "warning",
        message:
          "h1 shares few tokens with intent.canonicalPhrase — check intent alignment",
        path: "h1",
      });
    }
  }

  if (doc.template === "do") {
    const steps = doc.blocks.find((b) => b.type === "steps");
    if (steps && steps.type === "steps" && steps.items.length < 3) {
      issues.push({
        code: "DO_STEPS_TOO_FEW",
        severity: "warning",
        message: "do template usually needs ≥3 atomic steps",
        path: "blocks.steps",
      });
    }
    if (steps && steps.type === "steps") {
      for (const step of steps.items) {
        for (const img of normalizeStepImages(step)) {
          if (!img.src?.trim() || !img.alt?.trim()) {
            issues.push({
              code: "STEP_IMAGE_INCOMPLETE",
              severity: "error",
              message: `step ${step.order} image needs src and alt`,
              path: "blocks.steps",
            });
          }
        }
      }
    }
  }

  // Title/H1 promise "图文" / illustrated / "스크린샷 포함" → require at least one step image
  const claimsIllustrated =
    /图文|配图|illustrated|with\s+images?|(?:스크린샷|캡처|사진|이미지|그림)\s*(?:포함|첨부|으로\s*(?:보는|배우는|따라))/i.test(
      `${doc.title} ${doc.h1}`
    );
  if (claimsIllustrated) {
    const steps = doc.blocks.find((b) => b.type === "steps");
    const hasImg =
      steps &&
      steps.type === "steps" &&
      steps.items.some((s) => normalizeStepImages(s).length > 0);
    if (!hasImg) {
      issues.push({
        code: "ILLUSTRATED_WITHOUT_IMAGE",
        severity: "error",
        message:
          "title/h1 claims illustrated/图文 but no step images are attached",
        path: "title",
      });
    }
  }

  if (doc.template === "compare") {
    const cmp = doc.blocks.find((b) => b.type === "comparison");
    if (cmp && cmp.type === "comparison" && cmp.rows.length < 3) {
      issues.push({
        code: "COMPARE_ROWS_TOO_FEW",
        severity: "warning",
        message: "compare template usually needs ≥3 dimensions",
        path: "blocks.comparison",
      });
    }
  }

  if (doc.template === "hub" && !hasBlock(doc.blocks, "map")) {
    issues.push({
      code: "HUB_WITHOUT_MAP",
      severity: "error",
      message: "hub must expose a topic map block",
      path: "blocks",
    });
  }

  // One primary intent per locale+translationKey is enforced outside via uniqueness index;
  // here we only flag duplicate block ids.
  const ids = doc.blocks.map((b) => b.id);
  if (new Set(ids).size !== ids.length) {
    issues.push({
      code: "DUPLICATE_BLOCK_ID",
      severity: "error",
      message: "block ids must be unique within a document",
      path: "blocks",
    });
  }

  if (doc.description.length < 40) {
    issues.push({
      code: "DESCRIPTION_SHORT",
      severity: "warning",
      message: "description < 40 chars — weak SERP snippet",
      path: "description",
    });
  }

  // Perishable facts: high-risk pages need fresh review + official sources.
  const STALE_DAYS = 90;
  const needsFreshness = intent?.riskLevel === "high";
  if (needsFreshness && doc.state === "published") {
    const reviewed = (doc.reviewedAt || "").trim();
    if (reviewed) {
      const ageMs = Date.now() - Date.parse(`${reviewed}T00:00:00Z`);
      const ageDays = Number.isFinite(ageMs) ? ageMs / 86_400_000 : Infinity;
      if (ageDays > STALE_DAYS) {
        issues.push({
          code: "REVIEW_STALE",
          severity: "warning",
          message: `reviewedAt ${reviewed} is > ${STALE_DAYS} days old — re-check official facts`,
          path: "reviewedAt",
        });
      }
    }
    const sources = doc.sources || [];
    if (!sources.length) {
      issues.push({
        code: "SOURCES_MISSING",
        severity: "warning",
        message:
          "high-risk pages should register official sources[] (label + url + reviewedAt)",
        path: "sources",
      });
    } else {
      for (let i = 0; i < sources.length; i += 1) {
        const s = sources[i];
        if (!s?.url?.trim() || !s?.label?.trim()) {
          issues.push({
            code: "SOURCE_INCOMPLETE",
            severity: "warning",
            message: `sources[${i}] needs label and url`,
            path: `sources.${i}`,
          });
          continue;
        }
        const sReviewed = (s.reviewedAt || "").trim();
        if (!sReviewed) {
          issues.push({
            code: "SOURCE_UNREVIEWED",
            severity: "warning",
            message: `sources[${i}] (${s.label}) missing reviewedAt`,
            path: `sources.${i}.reviewedAt`,
          });
          continue;
        }
        const ageMs = Date.now() - Date.parse(`${sReviewed}T00:00:00Z`);
        const ageDays = Number.isFinite(ageMs) ? ageMs / 86_400_000 : Infinity;
        if (ageDays > STALE_DAYS) {
          issues.push({
            code: "SOURCE_STALE",
            severity: "warning",
            message: `sources[${i}] (${s.label}) reviewedAt ${sReviewed} is > ${STALE_DAYS} days — re-check`,
            path: `sources.${i}.reviewedAt`,
          });
        }
      }
    }
  }

  return issues;
}

/** Minimum published+index docs for a locale without a hub to enter sitemap. */
export const THIN_LOCALE_MIN_DOCS = 3;

/**
 * Thin-locale gate: an enabled indexable locale needs a hub **or** ≥ N
 * published index docs; otherwise the whole locale stays out of sitemap/hreflang.
 */
export function isLocaleSitemapEligible(
  locale: LocaleRecord | undefined,
  docs: SeoDocument[]
): boolean {
  if (!locale?.enabled) return false;
  if (locale.defaultIndexPolicy !== "index") return false;
  const published = docs.filter(
    (d) =>
      d.locale === locale.code &&
      d.state === "published" &&
      d.indexPolicy === "index"
  );
  if (published.length === 0) return false;
  const hasHub = published.some((d) => d.template === "hub");
  return hasHub || published.length >= THIN_LOCALE_MIN_DOCS;
}

export function canEnterSitemap(
  doc: SeoDocument,
  locale?: LocaleRecord,
  allDocs?: SeoDocument[]
): boolean {
  if (doc.state !== "published") return false;
  if (doc.indexPolicy !== "index") return false;
  if (locale && !locale.enabled) return false;
  if (locale && allDocs && !isLocaleSitemapEligible(locale, allDocs)) return false;
  return true;
}

export function buildHrefLangGroup(
  docs: SeoDocument[],
  translationKey: string,
  locales: LocaleRecord[]
): { locale: string; path: string }[] {
  const enabledLocales = locales.filter((l) =>
    isLocaleSitemapEligible(l, docs)
  );
  const enabled = new Set(enabledLocales.map((l) => l.code));
  const segmentByCode = new Map(
    enabledLocales.map((l) => [l.code, l.urlSegment] as const)
  );
  return docs
    .filter(
      (d) =>
        d.translationKey === translationKey &&
        canEnterSitemap(d, locales.find((l) => l.code === d.locale), docs) &&
        enabled.has(d.locale)
    )
    .map((d) => {
      const segment = segmentByCode.get(d.locale) ?? d.locale;
      return {
        locale: d.locale,
        path: `/${segment}/${d.slug}/`,
      };
    });
}
