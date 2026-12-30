/**
 * Interface strings for page chrome (navigation, breadcrumbs, empty states).
 * Article content lives in content/documents/{locale}/ — never here.
 */

export type UiLang = "en" | "zh" | "hant" | "vi" | "ko";

export function uiLang(locale: string): UiLang {
  if (locale === "zh-TW" || locale === "zh-HK" || locale === "zh-Hant") return "hant";
  if (locale.startsWith("zh")) return "zh";
  if (locale === "vi") return "vi";
  if (locale === "ko" || locale.startsWith("ko-")) return "ko";
  return "en";
}

export function tr<T>(locale: string, strings: Record<UiLang, T>): T {
  return strings[uiLang(locale)];
}

export function guideCount(locale: string, n: number): string {
  return tr(locale, {
    en: `${n} ${n === 1 ? "guide" : "guides"}`,
    zh: `共 ${n} 篇`,
    hant: `共 ${n} 篇`,
    vi: `${n} bài`,
    ko: `가이드 ${n}개`,
  });
}

export function colon(locale: string): string {
  return tr(locale, { en: ": ", zh: "：", hant: "：", vi: ": ", ko: ": " });
}

export function formatDate(locale: string, iso: string): string {
  if (uiLang(locale) !== "ko") return iso;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? `${m[1]}년 ${Number(m[2])}월 ${Number(m[3])}일` : iso;
}

export function chrome(locale: string) {
  return {
    tools: tr(locale, { en: "Tools", zh: "工具", hant: "工具", vi: "Công cụ", ko: "도구" }),
    library: tr(locale, {
      en: "Library",
      zh: "内容库",
      hant: "內容庫",
      vi: "Thư viện",
      ko: "전체 가이드",
    }),
    breadcrumb: tr(locale, {
      en: "Breadcrumb",
      zh: "面包屑导航",
      hant: "麵包屑導覽",
      vi: "Đường dẫn",
      ko: "현재 위치",
    }),
    viewAll: tr(locale, {
      en: "View all",
      zh: "查看全部",
      hant: "查看全部",
      vi: "Xem tất cả",
      ko: "전체 보기",
    }),
    recent: tr(locale, {
      en: "Recently updated",
      zh: "最近更新",
      hant: "最近更新",
      vi: "Mới cập nhật",
      ko: "최근 업데이트",
    }),
    allGuides: tr(locale, {
      en: "All guides",
      zh: "全部指南",
      hant: "全部指南",
      vi: "Tất cả hướng dẫn",
      ko: "전체 가이드",
    }),
    emptyCount: tr(locale, {
      en: "No published guides in this topic yet",
      zh: "本分类暂无已发布文章",
      hant: "本分類暫無已發布文章",
      vi: "Chủ đề này chưa có bài",
      ko: "이 주제에는 아직 공개된 가이드가 없습니다",
    }),
    emptyHint: tr(locale, {
      en: "Content coming soon. Browse other topics in the meantime.",
      zh: "内容建设中。可从其它分类继续浏览，或稍后再来。",
      hant: "內容建設中。可從其他分類繼續瀏覽，或稍後再來。",
      vi: "Nội dung đang được xây dựng. Hãy xem các chủ đề khác trước.",
      ko: "콘텐츠를 준비하고 있습니다. 그동안 다른 주제를 살펴보세요.",
    }),
    relatedGuides: tr(locale, {
      en: "Related guides",
      zh: "相关指南",
      hant: "相關指南",
      vi: "Hướng dẫn liên quan",
      ko: "관련 가이드",
    }),
    topicNav: tr(locale, {
      en: "Topics",
      zh: "主题导航",
      hant: "主題導覽",
      vi: "Chủ đề",
      ko: "주제",
    }),
  };
}
