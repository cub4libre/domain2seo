/**
 * The writing surface: the article drawn with the same markup and classes as
 * the published page (DocumentArticle.astro), every text made editable in place.
 *
 * Sections appear in the order the published template uses; inside a section
 * the author adds, removes and reorders items.
 */
import { articleHeadings } from "../lib/article-headings";
import { categoryLabel } from "../lib/categories";
import { formatDate } from "../lib/i18n";
import { h, fillField } from "./ui.js";
import {
  TEMPLATES,
  RELATION_TYPES,
  getBlock,
  getPath,
  stepImages,
  docUrl,
} from "./model.js";

const ADD_LABEL = {
  facts: "＋ 加一条要点",
  steps: "＋ 加一步",
  comparison: "＋ 加一行对比",
  boundaries: "＋ 加一条",
  faq: "＋ 加一组问答",
  map: "＋ 加一篇文章",
};

/** Sections an author may add from the bar at the end of the article. */
function addableSections(doc) {
  const out = ["facts", "steps", "boundaries", "faq"];
  if (doc.template === "compare") out.unshift("comparison");
  if (doc.template === "hub") out.unshift("map");
  return out.filter((t) => !getBlock(doc, t));
}

export function headingsFor(state) {
  const d = state.doc;
  const steps = getBlock(d, "steps");
  const cmp = getBlock(d, "comparison");
  const hasOptions = cmp && (cmp.optionA?.trim() || cmp.optionB?.trim());
  return articleHeadings({
    template: d.template,
    locale: d.locale,
    stepsContext: steps?.context?.trim() || undefined,
    comparison: hasOptions
      ? { optionA: cmp.optionA.trim() || "…", optionB: cmp.optionB.trim() || "…" }
      : null,
  });
}

/** The steps heading the published page shows when the author sets none, in the article's language. */
export function defaultStepsHeading(doc) {
  return articleHeadings({ template: doc.template, locale: doc.locale }).steps;
}

export function renderCanvas(ctx) {
  const { state } = ctx;
  const d = state.doc;
  const zh = d.locale === "zh-CN";
  const H = headingsFor(state);
  const required = TEMPLATES[d.template]?.required || [];

  /** An editable text. `rich` fields may contain links. */
  const field = (tag, path, { cls = "", ph = "", rich = false, label, defaultText = false } = {}) => {
    const el = h(tag, {
      class: `${cls} se-f${defaultText ? " se-f--default" : ""}`.trim(),
      contenteditable: "true",
      "data-path": path,
      "data-ph": ph,
      "data-rich": rich ? "1" : null,
      role: "textbox",
      "aria-label": label || ph,
      spellcheck: "false",
    });
    fillField(el, getPath(state, path) ?? "");
    return el;
  };

  /** Drag handle + delete button of one list item. */
  const itemTools = (itemPath) => [
    h(
      "span",
      {
        class: "se-grip",
        draggable: "true",
        "data-grip": itemPath,
        title: "拖动调整顺序（也可以按 Alt+↑ / Alt+↓）",
        "aria-label": "拖动调整顺序",
      },
      "⋮⋮"
    ),
    h(
      "button",
      {
        type: "button",
        class: "se-del",
        tabindex: "-1",
        "data-act": "del-item",
        "data-item": itemPath,
        title: "删除这一条",
        "aria-label": "删除这一条",
      },
      "×"
    ),
  ];

  const addButton = (type, listPath) =>
    h(
      "button",
      { type: "button", class: "se-add", "data-act": "add-item", "data-list": listPath },
      ADD_LABEL[type]
    );

  const section = (type, heading, ...body) =>
    h(
      "section",
      { class: "post-section se-sec", "data-sec": type },
      h(
        "div",
        { class: "se-sechead" },
        heading,
        !required.includes(type) &&
          h(
            "button",
            {
              type: "button",
              class: "se-secrm",
              tabindex: "-1",
              "data-act": "del-section",
              "data-type": type,
              title: "整块移除（可撤销）",
            },
            "移除这一块"
          )
      ),
      body
    );

  /** Headings the template writes itself; shown as they will be published. */
  const fixedH2 = (text, live) =>
    h("h2", { "data-live": live || null, title: "这个小标题由页面类型自动生成" }, text);

  const imageFigure = (img, path, { cover = false } = {}) =>
    h(
      "figure",
      {
        class: cover ? "post-cover se-fig se-fig--cover" : "step-figure se-fig",
        "data-fig": path,
      },
      h("img", {
        class: cover ? null : "step-figure__img",
        src: img.src,
        alt: "",
        width: img.width || null,
        height: img.height || null,
        loading: "lazy",
        draggable: cover ? "false" : "true",
        "data-img": cover ? null : path,
        title: cover ? null : "可以拖到另一步",
      }),
      h(
        "div",
        { class: "se-figbar" },
        h("input", {
          type: "text",
          class: "se-alt",
          "data-path": `${path}.alt`,
          value: img.alt || "",
          placeholder: "图片描述（必填）：图里能看到什么",
          "aria-label": "图片描述",
        }),
        cover &&
          h(
            "button",
            { type: "button", class: "se-mini", "data-act": "pick-cover" },
            "更换"
          ),
        h(
          "button",
          {
            type: "button",
            class: "se-mini",
            "data-act": cover ? "del-cover" : "del-image",
            "data-image": path,
          },
          "移除"
        )
      ),
      field(cover ? "figcaption" : "figcaption", `${path}.caption`, {
        cls: cover ? "" : "step-figure__cap",
        ph: "图注（可不填，会显示在图片下方）",
      })
    );

  /* ----- header + answer + cover ----- */

  const parts = [];

  parts.push(
    h(
      "header",
      { class: "post-header" },
      h(
        "button",
        {
          type: "button",
          class: "post-kind se-kind",
          "data-act": "goto",
          "data-target": "doc.category",
          title: "点击修改分类",
        },
        categoryLabel(d.category, d.locale)
      ),
      field("h1", "doc.h1", {
        ph: "主标题：读者要解决的那个问题",
        label: "主标题（H1）",
      }),
      h(
        "div",
        { class: "post-meta" },
        d.publishedAt &&
          h("span", null, `${H.published} ${formatDate(d.locale, d.publishedAt)}`),
        d.publishedAt && h("span", { class: "post-meta__dot" }, "·"),
        h(
          "span",
          null,
          state.baseKey
            ? `${H.reviewed} ${formatDate(d.locale, d.updatedAt?.slice(0, 10) || d.reviewedAt || "")}`
            : zh
              ? "发布后这里显示日期"
              : "Dates appear after publishing"
        ),
        h("span", { class: "post-meta__dot" }, "·"),
        h("span", null, (d.authors?.length ? d.authors : ["Editorial"]).join(", "))
      )
    )
  );

  parts.push(
    h(
      "section",
      { class: "answer-block", "data-sec": "answer" },
      h("p", { class: "answer-block__label" }, H.answer),
      field("p", "b.answer.text", {
        cls: "answer",
        rich: true,
        ph: "先给结论：用两三句话直接回答读者的问题，细节放后面。",
        label: "开头结论",
      })
    )
  );

  parts.push(
    d.cover?.src
      ? imageFigure(d.cover, "doc.cover", { cover: true })
      : h(
          "button",
          { type: "button", class: "se-slot", "data-act": "pick-cover", "data-drop": "cover" },
          h("strong", null, "＋ 封面图"),
          h("span", null, "显示在文章顶部和列表卡片上。点击选择图片，或点一下这里再按 Ctrl+V 粘贴。")
        )
  );

  /* ----- hub map ----- */

  const map = getBlock(d, "map");
  if (map) {
    const sameLocale = (ctx.meta?.documents || []).filter(
      (x) => x.locale === d.locale && x.id !== d.id
    );
    parts.push(
      section(
        "map",
        fixedH2(H.map),
        h(
          "ul",
          { class: "map-list se-maplist" },
          (map.items || []).map((item, i) => {
            const p = `b.map.items.${i}`;
            const known = sameLocale.some((x) => x.id === item.documentId);
            return h(
              "li",
              { class: "se-item se-mapcard", "data-item": p },
              h(
                "div",
                { class: "se-maprow" },
                h(
                  "select",
                  { class: "se-select", "data-path": `${p}.relation`, "aria-label": "类型" },
                  Object.entries(RELATION_TYPES).map(([v, label]) =>
                    h("option", { value: v, selected: v === item.relation }, label)
                  )
                ),
                h(
                  "select",
                  { class: "se-select se-select--grow", "data-path": `${p}.documentId`, "aria-label": "指向的文章" },
                  h("option", { value: "" }, "选择文章…"),
                  !known &&
                    item.documentId &&
                    h("option", { value: item.documentId, selected: true }, `${item.documentId}（本语言下找不到）`),
                  sameLocale.map((x) =>
                    h(
                      "option",
                      { value: x.id, selected: x.id === item.documentId },
                      `${x.h1 || x.slug}${x.state === "published" ? "" : "（未发布）"}`
                    )
                  )
                )
              ),
              field("strong", `${p}.label`, { ph: "卡片上显示的文字" }),
              itemTools(p)
            );
          })
        ),
        addButton("map", "b.map.items")
      )
    );
  }

  /* ----- comparison ----- */

  const cmp = getBlock(d, "comparison");
  if (cmp) {
    parts.push(
      section(
        "comparison",
        fixedH2(H.compare, "compare-h2"),
        field("p", "b.comparison.verdict", {
          cls: "verdict",
          rich: true,
          ph: "一句话结论：什么情况选哪个。",
          label: "对比结论",
        }),
        h(
          "div",
          { class: "comparison-wrap" },
          h(
            "table",
            { class: "comparison" },
            h(
              "thead",
              null,
              h(
                "tr",
                null,
                h("th", null, H.dimension),
                h("th", null, field("div", "b.comparison.optionA", { ph: "选项甲", label: "选项甲" })),
                h("th", null, field("div", "b.comparison.optionB", { ph: "选项乙", label: "选项乙" }))
              )
            ),
            h(
              "tbody",
              null,
              (cmp.rows || []).map((_row, i) => {
                const p = `b.comparison.rows.${i}`;
                return h(
                  "tr",
                  { class: "se-item", "data-item": p },
                  h(
                    "th",
                    { scope: "row" },
                    field("div", `${p}.dimension`, { ph: "比什么" }),
                    itemTools(p)[0]
                  ),
                  h("td", null, field("div", `${p}.a`, { rich: true, ph: "甲怎么样" })),
                  h(
                    "td",
                    null,
                    field("div", `${p}.b`, { rich: true, ph: "乙怎么样" }),
                    itemTools(p)[1]
                  )
                );
              })
            )
          )
        ),
        addButton("comparison", "b.comparison.rows")
      )
    );
  }

  /* ----- facts ----- */

  const facts = getBlock(d, "facts");
  if (facts) {
    parts.push(
      section(
        "facts",
        fixedH2(H.facts),
        h(
          "dl",
          { class: "facts" },
          (facts.items || []).map((item, i) => {
            const p = `b.facts.items.${i}`;
            return h(
              "div",
              { class: "se-item", "data-item": p },
              field("dt", `${p}.label`, { ph: "名称" }),
              field("dd", `${p}.value`, { rich: true, ph: "说明" }),
              "note" in item
                ? field("dd", `${p}.note`, {
                    cls: "note",
                    rich: true,
                    ph: "补充说明（留空保存时自动移除）",
                  })
                : h(
                    "button",
                    {
                      type: "button",
                      class: "se-mini se-fact-note-add",
                      "data-act": "add-fact-note",
                      "data-item": p,
                    },
                    "＋ 补充说明"
                  ),
              itemTools(p)
            );
          })
        ),
        addButton("facts", "b.facts.items")
      )
    );
  }

  /* ----- steps ----- */

  const steps = getBlock(d, "steps");
  if (steps) {
    parts.push(
      section(
        "steps",
        field("h2", "b.steps.context", {
          ph: defaultStepsHeading(d),
          label: "步骤小标题",
          defaultText: true,
        }),
        h(
          "ol",
          { class: "steps" },
          (steps.items || []).map((step, i) => {
            const p = `b.steps.items.${i}`;
            const imgs = stepImages(step);
            return h(
              "li",
              { class: "se-item", "data-item": p, "data-drop": "step" },
              field("p", `${p}.text`, {
                cls: "step__text",
                rich: true,
                ph: "这一步要做什么（一步只做一件事）",
                label: `第 ${i + 1} 步`,
              }),
              h(
                "p",
                { class: "verify" },
                h("strong", { class: "verify__label" }, H.check),
                field("span", `${p}.verify`, {
                  rich: true,
                  ph: "做对了会看到什么（可不填）",
                  label: `第 ${i + 1} 步的核对`,
                })
              ),
              imgs.map((img, j) =>
                imageFigure(img, `${p}.${Array.isArray(step.images) ? `images.${j}` : "image"}`)
              ),
              h(
                "div",
                { class: "se-steptools" },
                h(
                  "button",
                  { type: "button", class: "se-mini", "data-act": "add-image", "data-item": p },
                  "＋ 图片"
                ),
                h("span", null, "也可以点进这一步后直接粘贴截图，或把图片拖进来")
              ),
              itemTools(p)
            );
          })
        ),
        addButton("steps", "b.steps.items")
      )
    );
  }

  /* ----- boundaries ----- */

  const bounds = getBlock(d, "boundaries");
  if (bounds) {
    parts.push(
      section(
        "boundaries",
        fixedH2(H.boundaries),
        h(
          "ul",
          { class: "boundaries" },
          (bounds.items || []).map((_t, i) => {
            const p = `b.boundaries.items.${i}`;
            return h(
              "li",
              { class: "se-item", "data-item": p },
              field("div", p, { rich: true, ph: "这一页不讲什么、不承诺什么" }),
              itemTools(p)
            );
          })
        ),
        addButton("boundaries", "b.boundaries.items")
      )
    );
  }

  /* ----- faq ----- */

  const faq = getBlock(d, "faq");
  if (faq) {
    parts.push(
      section(
        "faq",
        fixedH2(H.faq),
        h(
          "div",
          { class: "faq-list" },
          (faq.items || []).map((_q, i) => {
            const p = `b.faq.items.${i}`;
            return h(
              "div",
              { class: "faq-item se-item", "data-item": p },
              field("h3", `${p}.question`, { rich: true, ph: "读者会怎么问" }),
              field("p", `${p}.answer`, { rich: true, ph: "直接回答" }),
              itemTools(p)
            );
          })
        ),
        addButton("faq", "b.faq.items")
      )
    );
  }

  /* ----- related reading (relations) ----- */

  const relations = d.relations || [];
  const shown = relations
    .map((r, i) => ({ r, i }))
    .filter((x) => x.r.type !== "parent_hub");
  if (shown.length) {
    parts.push(
      h(
        "section",
        { class: "post-section se-sec", "data-sec": "related" },
        h("div", { class: "se-sechead" }, fixedH2(H.related)),
        h(
          "ul",
          { class: "related-cards" },
          shown.map(({ r, i }) => {
            const target = (ctx.meta?.documents || []).find((x) => x.id === r.toDocumentId);
            return h(
              "li",
              { class: "se-item se-relcard" },
              h(
                "div",
                { class: "se-relbody" },
                h("strong", null, target ? target.h1 || target.slug : `找不到文章：${r.toDocumentId}`),
                h(
                  "span",
                  { class: "related-cards__desc" },
                  target
                    ? target.locale !== d.locale
                      ? `这篇是 ${target.locale} 版本，本语言页面上不会显示`
                      : target.state !== "published"
                        ? "还没发布，发布前不会显示"
                        : target.description || docUrl(ctx.meta, target.locale, target.slug)
                    : "这条关联不会显示，建议删除"
                )
              ),
              h(
                "button",
                {
                  type: "button",
                  class: "se-del",
                  tabindex: "-1",
                  "data-act": "del-relation",
                  "data-index": String(i),
                  title: "移除这篇",
                  "aria-label": "移除这篇",
                },
                "×"
              )
            );
          })
        ),
        h(
          "button",
          { type: "button", class: "se-add", "data-act": "add-relation" },
          "＋ 加一篇相关文章"
        )
      )
    );
  }

  /* ----- add a section ----- */

  const addable = addableSections(d);
  const names = {
    map: H.map,
    comparison: zh ? "对比表" : "Comparison",
    facts: H.facts,
    steps: defaultStepsHeading(d),
    boundaries: H.boundaries,
    faq: H.faq,
  };
  if (addable.length || !shown.length) {
    parts.push(
      h(
        "div",
        { class: "se-insert" },
        h("span", { class: "se-insert__label" }, "添加区块"),
        addable.map((t) =>
          h(
            "button",
            { type: "button", class: "se-chip", "data-act": "add-section", "data-type": t },
            `＋ ${names[t]}`
          )
        ),
        !shown.length &&
          h(
            "button",
            { type: "button", class: "se-chip", "data-act": "add-relation" },
            `＋ ${H.related}`
          )
      )
    );
  }

  ctx.els.canvas.replaceChildren(
    h("article", { class: "article post-article se-article", lang: d.locale }, parts)
  );
}

/** Keep the comparison heading in step with the option names while typing. */
export function refreshLiveHeadings(ctx) {
  const el = ctx.els.canvas.querySelector('[data-live="compare-h2"]');
  if (el) el.textContent = headingsFor(ctx.state).compare;
}

export { addableSections };
