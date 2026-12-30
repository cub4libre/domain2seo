import type { SeoDocument } from "./types";
import type { CategoryId } from "./categories";
import {
  CATEGORIES,
  categoryDescription,
  categoryLabel,
  categoryPath,
  categorySectionTitle,
  categorySeoTitle,
  getCategory,
  isCategoryId,
} from "./categories";
import { getDocumentsForLocale } from "./content";
import { tr } from "./i18n";

export {
  categoryDescription,
  categoryLabel,
  categoryPath,
  categorySectionTitle,
  categorySeoTitle,
  getCategory,
  isCategoryId,
  CATEGORIES,
};
export type { CategoryId };

function docRecencyKey(doc: SeoDocument): string {
  return doc.updatedAt && doc.updatedAt.length >= 10
    ? doc.updatedAt
    : doc.reviewedAt || "";
}

export function sortDocsNewestFirst(docs: SeoDocument[]): SeoDocument[] {
  return docs.slice().sort((a, b) => {
    const ra = docRecencyKey(a);
    const rb = docRecencyKey(b);
    if (ra !== rb) return ra < rb ? 1 : -1;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });
}

export function listIndexableDocs(locale: string): SeoDocument[] {
  return sortDocsNewestFirst(
    getDocumentsForLocale(locale).filter(
      (d) => d.state === "published" && d.indexPolicy === "index"
    )
  );
}

export function categoriesPresent(docs: SeoDocument[]): CategoryId[] {
  const present = new Set(
    docs.map((d) => d.category).filter((c): c is CategoryId => isCategoryId(c))
  );
  return CATEGORIES.map((c) => c.id).filter((id) => present.has(id));
}

export function hasDistinctAllList(locale: string): boolean {
  return categoriesPresent(listIndexableDocs(locale)).length > 1;
}

export function docsForCategory(
  docs: SeoDocument[],
  categoryId: CategoryId
): SeoDocument[] {
  return docs.filter((d) => d.category === categoryId);
}

export function pickLead(docs: SeoDocument[]): SeoDocument | undefined {
  return docs.find((d) => d.cover?.src) ?? docs[0];
}

export function researchAllDescription(locale: string): string {
  const names = CATEGORIES.map((c) => categoryLabel(c.id, locale)).join(
    locale.startsWith("zh") ? "、" : ", "
  );
  return tr(locale, {
    en: `Browse all published guides by topic: ${names}.`,
    zh: `按主题浏览全部已发布指南：${names}。`,
    hant: `按主題瀏覽全部已發布指南：${names}。`,
    vi: `Duyệt toàn bộ hướng dẫn theo chủ đề: ${names}.`,
    ko: `주제별 전체 가이드 모음: ${names}.`,
  });
}
