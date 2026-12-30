/**
 * Section headings (H2) and small labels of an article page.
 *
 * Shared by the published template (DocumentArticle.astro) and the Studio
 * editor so that what the author sees while writing is what gets published.
 * Pure data — no content/store imports, safe to bundle for the browser.
 */
import { tr } from "./i18n";
import { siteH1For } from "./site";

export interface HeadingInput {
  template: string;
  locale: string;
  /** steps.context — overrides the default steps heading when set. */
  stepsContext?: string;
  /** Present only when the page has a comparison block. */
  comparison?: { optionA: string; optionB: string } | null;
}

export function articleHeadings(input: HeadingInput) {
  const { template, comparison, locale } = input;
  const isHub = template === "hub";
  const isDo = template === "do";
  const isKnow = template === "know" || template === "know_simple";

  return {
    /* Intent-shaped H2s (user sub-questions), not UI chrome labels. */
    map: isHub
      ? tr(locale, {
          en: "What to read in this topic",
          zh: "本主题下可读什么",
          hant: "本主題下可讀什麼",
          vi: "Đọc gì trong chủ đề này",
          ko: "이 주제에서 읽을 글",
        })
      : tr(locale, {
          en: "Related topic pages",
          zh: "相关主题页",
          hant: "相關主題頁",
          vi: "Trang chủ đề liên quan",
          ko: "관련 주제 페이지",
        }),
    facts: isDo
      ? tr(locale, {
          en: "Before you start",
          zh: "开始前先确认",
          hant: "開始前先確認",
          vi: "Xác nhận trước khi bắt đầu",
          ko: "시작 전 확인 사항",
        })
      : isKnow
        ? tr(locale, {
            en: "Key definitions",
            zh: "关键定义与要点",
            hant: "關鍵定義與要點",
            vi: "Định nghĩa và điểm chính",
            ko: "핵심 개념 정리",
          })
        : tr(locale, {
            en: "Key facts",
            zh: "关键事实",
            hant: "關鍵事實",
            vi: "Sự kiện chính",
            ko: "핵심 정보",
          }),
    steps:
      input.stepsContext ??
      tr(locale, {
        en: "Steps",
        zh: "操作步骤",
        hant: "操作步驟",
        vi: "Các bước",
        ko: "단계별 진행 방법",
      }),
    compare: comparison
      ? tr(locale, {
          en: `${comparison.optionA} vs ${comparison.optionB}`,
          zh: `${comparison.optionA}与${comparison.optionB}怎么选`,
          hant: `${comparison.optionA}與${comparison.optionB}怎麼選`,
          vi: `Chọn ${comparison.optionA} hay ${comparison.optionB}`,
          /* "vs" sidesteps the 와/과 particle, which depends on the option's last sound. */
          ko: `${comparison.optionA} vs ${comparison.optionB} 비교`,
        })
      : tr(locale, {
          en: "How the methods differ",
          zh: "方法怎么选",
          hant: "方法怎麼選",
          vi: "Khác biệt giữa các phương pháp",
          ko: "방식별 차이점",
        }),
    boundaries: tr(locale, {
      en: "What this page does not cover",
      zh: "本页不覆盖什么",
      hant: "本頁不涵蓋什麼",
      vi: "Trang này không bao gồm",
      ko: "이 글에서 다루지 않는 내용",
    }),
    faq: tr(locale, {
      en: "FAQ",
      zh: "常见问题",
      hant: "常見問題",
      vi: "Câu hỏi thường gặp",
      ko: "자주 묻는 질문",
    }),
    related: tr(locale, {
      en: "Related reading",
      zh: "相关阅读",
      hant: "相關閱讀",
      vi: "Đọc thêm",
      ko: "관련 글",
    }),
    /* Pages the facts were checked against, with the date — so a reader can verify. */
    sources: tr(locale, {
      en: "Sources checked",
      zh: "核对来源",
      hant: "核對來源",
      vi: "Nguồn đã kiểm tra",
      ko: "확인한 출처",
    }),
    sourceChecked: tr(locale, {
      en: "checked",
      zh: "核对于",
      hant: "核對於",
      vi: "kiểm tra",
      ko: "확인일",
    }),
    answer: tr(locale, {
      en: "Answer",
      zh: "结论",
      hant: "結論",
      vi: "Kết luận",
      ko: "핵심 요약",
    }),
    calculator: tr(locale, {
      en: "Calculator",
      zh: "仓位计算器",
      hant: "倉位計算機",
      vi: "Máy tính khối lượng",
      ko: "포지션 크기 계산기",
    }),
    reviewed: tr(locale, {
      en: "Updated",
      zh: "更新于",
      hant: "更新於",
      vi: "Cập nhật",
      ko: "업데이트",
    }),
    published: tr(locale, {
      en: "Published",
      zh: "发布于",
      hant: "發布於",
      vi: "Đăng",
      ko: "게시",
    }),
    /* Punctuation lives in the label so copied / extracted text still reads right. */
    check: tr(locale, {
      en: "Check: ",
      zh: "核对：",
      hant: "核對：",
      vi: "Kiểm tra: ",
      ko: "확인: ",
    }),
    dimension: tr(locale, {
      en: "Dimension",
      zh: "维度",
      hant: "維度",
      vi: "Tiêu chí",
      ko: "비교 항목",
    }),
    toc: tr(locale, { en: "Contents", zh: "目录", hant: "目錄", vi: "Mục lục", ko: "목차" }),
    home: siteH1For(locale),
    hubFallback: tr(locale, { en: "Topic", zh: "主题", hant: "主題", vi: "Chủ đề", ko: "주제" }),
    onThisPage: tr(locale, {
      en: "On this page",
      zh: "本页导航",
      hant: "本頁導覽",
      vi: "Trên trang này",
      ko: "이 페이지의 내용",
    }),
    toTop: tr(locale, {
      en: "Back to top",
      zh: "回到顶部",
      hant: "回到頂部",
      vi: "Lên đầu trang",
      ko: "맨 위로",
    }),
    breadcrumb: tr(locale, {
      en: "Breadcrumb",
      zh: "面包屑导航",
      hant: "麵包屑導覽",
      vi: "Đường dẫn",
      ko: "현재 위치",
    }),
    zoomImage: tr(locale, {
      en: "Full-size image",
      zh: "查看大图",
      hant: "查看大圖",
      vi: "Xem ảnh lớn",
      ko: "이미지 크게 보기",
    }),
    close: tr(locale, { en: "Close", zh: "关闭", hant: "關閉", vi: "Đóng", ko: "닫기" }),
  };
}

/** What kind of page a hub entry leads to, so the reader can choose before clicking. */
export function mapKindLabels(locale: string): Record<string, string> {
  return tr(locale, {
    en: {
      defines: "Concept",
      deepens: "Deep dive",
      compares: "Comparison",
      next_step: "How-to",
      related: "Related",
      parent_hub: "Topic",
    },
    zh: {
      defines: "概念",
      deepens: "深入",
      compares: "对比",
      next_step: "操作",
      related: "相关",
      parent_hub: "主题",
    },
    hant: {
      defines: "概念",
      deepens: "深入",
      compares: "對比",
      next_step: "操作",
      related: "相關",
      parent_hub: "主題",
    },
    vi: {
      defines: "Khái niệm",
      deepens: "Chuyên sâu",
      compares: "So sánh",
      next_step: "Hướng dẫn",
      related: "Liên quan",
      parent_hub: "Chủ đề",
    },
    ko: {
      defines: "개념",
      deepens: "심화",
      compares: "비교",
      next_step: "방법",
      related: "관련",
      parent_hub: "주제",
    },
  });
}
