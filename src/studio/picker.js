/**
 * "文章" dialog: start a new article, continue unpublished edits, or open any
 * existing article. Also the start screen when the Studio opens with no article.
 */
import { CATEGORIES } from "../lib/categories";
import { h, shortTime } from "./ui.js";
import { TEMPLATES, NEW_TEMPLATES } from "./model.js";

const STATE_LABEL = { published: "已发布", draft: "草稿", review: "待审" };

export function openPicker(ctx, { dismissable = true } = {}) {
  document.querySelector("dialog.se-picker")?.remove();
  const meta = ctx.meta;
  const docs = meta?.documents || [];
  const copies = meta?.workcopies || [];
  const locales = meta?.locales || [];
  const lastLocale = localStorage.getItem("se:locale");
  let locale = locales.some((l) => l.code === lastLocale)
    ? lastLocale
    : locales.some((l) => l.code === "zh-CN")
      ? "zh-CN"
      : locales[0]?.code || "en";

  const catLabel = (id) => CATEGORIES.find((c) => c.id === id)?.labelZh || id;
  const list = h("div", { class: "se-doclist" });
  const search = h("input", {
    type: "search",
    class: "se-input",
    placeholder: `搜索 ${docs.length} 篇文章（标题或网址）`,
  });

  const paint = () => {
    const q = search.value.trim().toLowerCase();
    const hit = (x) =>
      !q || [x.h1, x.title, x.slug].some((v) => String(v || "").toLowerCase().includes(q));
    const groups = locales
      .map((l) => ({
        l,
        items: docs
          .filter((x) => x.locale === l.code && hit(x))
          .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))),
      }))
      .filter((g) => g.items.length);
    list.replaceChildren(
      ...(groups.length
        ? groups.flatMap((g) => [
            h("p", { class: "se-doclist__group" }, `${g.l.label} · ${g.items.length} 篇`),
            ...g.items.map((x) => {
              const hasCopy = copies.some((c) => c.baseKey === x.key);
              return h(
                "a",
                { class: "se-docrow", href: `/studio/?doc=${encodeURIComponent(x.key)}` },
                h(
                  "span",
                  { class: "se-docrow__main" },
                  h("strong", null, x.h1 || x.title || x.slug),
                  h("span", { class: "se-docrow__sub" }, `/${x.key}/`)
                ),
                hasCopy && h("span", { class: "se-tag is-warn" }, "有未发布的修改"),
                h("span", { class: "se-tag" }, TEMPLATES[x.template]?.label || x.template),
                h("span", { class: "se-tag" }, catLabel(x.category)),
                h(
                  "span",
                  { class: `se-tag ${x.state === "published" ? "is-ok" : "is-warn"}` },
                  STATE_LABEL[x.state] || x.state
                )
              );
            }),
          ])
        : [h("p", { class: "se-row__hint" }, q ? "没有匹配的文章" : "还没有文章，先新建一篇")])
    );
  };
  search.addEventListener("input", paint);
  paint();

  const newCopies = copies.filter((c) => !c.baseKey);

  /* Start from a search question and let the AI write the first version. */
  const aiReady = Boolean(meta?.llmConfigured);
  const phrase = h("input", {
    type: "text",
    class: "se-input",
    maxlength: 200,
    disabled: !aiReady,
    placeholder: "读者会怎么搜？例如：合约止损怎么设置",
  });
  const startAi = () => {
    const q = phrase.value.trim();
    if (!q) return phrase.focus();
    ctx.act.go(`/studio/?new=auto&locale=${encodeURIComponent(locale)}&phrase=${encodeURIComponent(q)}`);
  };
  phrase.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" || ev.isComposing) return;
    ev.preventDefault();
    startAi();
  });
  const aiStart = h(
    "div",
    { class: "se-aistart" },
    h("strong", null, "从一个搜索问题开始，AI 起草"),
    h(
      "div",
      { class: "se-aistart__row" },
      phrase,
      h(
        "button",
        { type: "button", class: "se-mini se-mini--primary", disabled: !aiReady, onclick: startAi },
        "AI 起草"
      )
    ),
    h(
      "p",
      { class: "se-row__hint" },
      aiReady
        ? `AI 会先查站内有没有回答过这个问题，再选文章类型、写全文并过一遍发布自检（模型：${meta.llmModel}）。你核对事实、补图后发布。`
        : "还没配置 AI 密钥，暂时不能用：把项目里的 .env.example 复制为 .env，填入 OPENAI_API_KEY，再重启开发服务器。提示词在 prompts/ 文件夹里，可以先改好。"
    )
  );

  const dialog = h(
    "dialog",
    { class: "se-picker" },
    h(
      "div",
      { class: "se-picker__head" },
      h("h2", null, "写作台"),
      dismissable &&
        h(
          "button",
          { type: "button", class: "se-mini", onclick: () => dialog.close() },
          "关闭"
        )
    ),
    h(
      "section",
      null,
      h(
        "div",
        { class: "se-picker__row" },
        h("h3", null, "新建文章"),
        h(
          "label",
          { class: "se-inline" },
          "语言",
          h(
            "select",
            {
              class: "se-input",
              onchange: (ev) => {
                locale = ev.target.value;
                localStorage.setItem("se:locale", locale);
              },
            },
            locales.map((l) => h("option", { value: l.code, selected: l.code === locale }, l.label))
          )
        )
      ),
      h(
        "div",
        { class: "se-tplgrid" },
        NEW_TEMPLATES.map((k) =>
          h(
            "button",
            {
              type: "button",
              class: "se-tpl",
              onclick: () => ctx.act.go(`/studio/?new=${k}&locale=${encodeURIComponent(locale)}`),
            },
            h("strong", null, TEMPLATES[k].label),
            h("span", null, TEMPLATES[k].hint)
          )
        )
      ),
      aiStart
    ),
    newCopies.length
      ? h(
          "section",
          null,
          h("h3", null, "还没发布的新文章"),
          h(
            "div",
            { class: "se-doclist" },
            newCopies.map((c) =>
              h(
                "div",
                { class: "se-docrow" },
                h(
                  "a",
                  { class: "se-docrow__main", href: `/studio/?draft=${encodeURIComponent(c.id)}` },
                  h("strong", null, c.title || "（还没写标题）"),
                  h(
                    "span",
                    { class: "se-docrow__sub" },
                    `${TEMPLATES[c.template]?.label || c.template} · ${c.locale} · 暂存于 ${shortTime(c.savedAt)}`
                  )
                ),
                h(
                  "button",
                  {
                    type: "button",
                    class: "se-mini se-mini--danger",
                    onclick: async (ev) => {
                      if (!window.confirm(`删除这份未发布的草稿「${c.title || "未命名"}」？删除后无法恢复。`)) return;
                      await ctx.act.deleteCopy(c.id);
                      ev.target.closest(".se-docrow").remove();
                    },
                  },
                  "删除"
                )
              )
            )
          )
        )
      : null,
    h("section", null, h("div", { class: "se-picker__row" }, h("h3", null, "全部文章"), search), list)
  );

  // Row links leave the page; make sure pending edits are stored first.
  dialog.addEventListener("click", (ev) => {
    const a = ev.target.closest("a[href^='/studio/?']");
    if (!a || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    ev.preventDefault();
    ctx.act.go(a.getAttribute("href"));
  });
  if (!dismissable) dialog.addEventListener("cancel", (ev) => ev.preventDefault());
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  if (docs.length > 6) search.focus();
}
