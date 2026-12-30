/**
 * Right-hand panel: publish checklist, page info, search intent, topic page.
 * Everything here is page metadata — the article text itself is edited on the canvas.
 */
import { CATEGORIES } from "../lib/categories";
import { h, shortTime } from "./ui.js";
import {
  TEMPLATES,
  NEW_TEMPLATES,
  FUNNEL_ROLES,
  getBlock,
  isValidSlug,
  docUrl,
  unverifiedCount,
  suggestInternalLinks,
  hubDocFor,
  defaultHubId,
} from "./model.js";
import { resolveCoverSeries, COVER_DOCS_HINT } from "./cover-series.js";

const FUNNEL_TIPS = {
  conversion:
    "Conversion page: may print the configured promo code and partner CTA links (ConversionCta renders automatically if configured in site.config.json).",
  reminder:
    "Reminder page: two-hop only — link on-site to a conversion guide; never print promo codes or coded affiliate URLs.",
  hub: "Hub page: map and opening answer link on-site to spokes and conversion guides; never print promo codes.",
  concept:
    "Concept page: educational/comparison scope; never print promo codes; include at least one on-site path toward the hub or conversion guide.",
};

const RISK = { low: "低", medium: "中", high: "高（涉及资金安全、开户等）" };

function counter(text, min, max) {
  const n = String(text || "").trim().length;
  const state = n === 0 ? "" : n < min || n > max ? " is-off" : " is-ok";
  return { text: `${n} 字`, cls: `se-count${state}` };
}

export function renderSidebar(ctx) {
  const { state, meta } = ctx;
  const d = state.doc;
  const it = state.intent;
  const side = ctx.els.side;

  // Keep panels the way the author left them across re-renders.
  const openNow = {};
  side.querySelectorAll("details[data-panel]").forEach((el) => {
    openNow[el.dataset.panel] = el.open;
  });
  const isOpen = (id, dflt) => (id in openNow ? openNow[id] : dflt);

  const row = (label, control, hint) =>
    h(
      "label",
      { class: "se-row" },
      h("span", { class: "se-row__label" }, label),
      control,
      hint && h("span", { class: "se-row__hint" }, hint)
    );

  const text = (path, value, attrs = {}) =>
    h("input", { type: "text", class: "se-input", "data-path": path, value: value || "", ...attrs });

  const area = (path, value, attrs = {}) =>
    h("textarea", { class: "se-input", "data-path": path, rows: "3", ...attrs }, value || "");

  const select = (path, value, options, attrs = {}) =>
    h(
      "select",
      { class: "se-input", "data-path": path, ...attrs },
      options.map(([v, label]) => h("option", { value: v, selected: v === value }, label))
    );

  const panel = (id, title, dflt, ...body) =>
    h(
      "details",
      { class: "se-panel", "data-panel": id, open: isOpen(id, dflt) },
      h("summary", null, title),
      h("div", { class: "se-panel__body" }, body)
    );

  /* ----- page info ----- */

  const templates = Object.entries(TEMPLATES).filter(
    ([k]) => NEW_TEMPLATES.includes(k) || k === d.template
  );
  const locales = (meta?.locales || []).map((l) => [l.code, l.label]);
  const titleCount = counter(d.title, 1, 60);
  const descCount = counter(d.description, 80, 160);
  const url = d.slug ? docUrl(meta, d.locale, d.slug) : "";
  const otherKeys = [
    ...new Set(
      (meta?.documents || [])
        .filter((x) => x.locale !== d.locale && x.translationKey)
        .map((x) => `${x.translationKey}\u0000${x.h1 || x.slug}（${x.locale}）`)
    ),
  ];

  const pageInfo = panel(
    "page",
    "页面信息",
    true,
    row(
      "页面类型",
      select("doc.template", d.template, templates.map(([k, t]) => [k, t.label])),
      TEMPLATES[d.template]?.hint
    ),
    state.baseKey
      ? null
      : row("语言", select("doc.locale", d.locale, locales)),
    row(
      "分类",
      select(
        "doc.category",
        d.category || "basics",
        CATEGORIES.map((c) => [c.id, c.labelZh])
      )
    ),
    row(
      "网址段",
      text("doc.slug", d.slug, {
        placeholder: "setup-stripe-billing",
        spellcheck: "false",
        autocapitalize: "off",
      }),
      h(
        "span",
        { "data-live": "url" },
        url
          ? isValidSlug(d.slug)
            ? `网址：${url}`
            : "只能用小写英文、数字和短横线"
          : "小写英文加短横线，发布后尽量不要改"
      )
    ),
    row(
      h("span", null, "浏览器标题 ", h("em", { class: titleCount.cls, "data-live": "title-count" }, titleCount.text)),
      area("doc.title", d.title, { rows: "2", placeholder: "显示在搜索结果和浏览器标签上" }),
      h(
        "span",
        { "data-live": "title-sync" },
        state.titleSynced ? "现在跟随主标题；在这里改动后就单独设置。" : "建议 60 字以内，可比主标题多带一点关键信息。"
      )
    ),
    row(
      h("span", null, "摘要 ", h("em", { class: descCount.cls, "data-live": "desc-count" }, descCount.text)),
      area("doc.description", d.description, { rows: "4", placeholder: "搜索结果里标题下面那两行。说清这页解决什么、不包含什么。" }),
      "至少 40 字，建议 80–160 字。"
    ),
    (() => {
      const series = resolveCoverSeries(d);
      return h(
        "div",
        { class: "se-row" },
        h("span", { class: "se-row__label" }, "封面图"),
        d.cover?.src
          ? h(
              "div",
              { class: "se-coverrow" },
              h("img", { src: d.cover.src, alt: "" }),
              h(
                "div",
                null,
                h("button", { type: "button", class: "se-mini", "data-act": "pick-cover" }, "更换"),
                h("button", { type: "button", class: "se-mini", "data-act": "del-cover" }, "移除")
              )
            )
          : h("button", { type: "button", class: "se-mini", "data-act": "pick-cover" }, "选择图片"),
        d.cover?.src &&
          text("doc.cover.alt", d.cover.alt, {
            placeholder: "封面描述（必填）",
            "aria-label": "封面描述",
          }),
        h(
          "div",
          {
            class: "se-coverguide",
            title: COVER_DOCS_HINT,
          },
          h(
            "p",
            { class: "se-coverguide__title" },
            `封面系统 ${series.id} · ${series.name}`
          ),
          h(
            "ul",
            { class: "se-coverguide__list" },
            h("li", null, `市场印象：${series.mood}`),
            h("li", null, `签名色：${series.accent}`),
            h("li", null, `徽章：「${series.badge}」· 底条：「${series.ribbon}」`),
            h("li", null, series.avoid)
          ),
          series.note
            ? h("p", { class: "se-coverguide__note" }, series.note)
            : null,
          h(
            "p",
            { class: "se-coverguide__docs" },
            COVER_DOCS_HINT
          )
        )
      );
    })(),
    row(
      "搜索引擎收录",
      select("doc.indexPolicy", d.indexPolicy || "index", [
        ["index", "允许收录"],
        ["noindex", "不收录（noindex）"],
      ])
    ),
    (() => {
      const catalogRole = meta?.funnel?.roles?.[d.slug];
      const role = d.funnelRole || catalogRole || "";
      const tip = FUNNEL_ROLES[role]?.hint || "决定能否印邀请码、以及线上 CTA / 引导条";
      const hintText =
        catalogRole && role === catalogRole
          ? `${tip} · 已与 funnel-roles.json 对齐`
          : catalogRole && role && role !== catalogRole
            ? `${tip} · 发布时将自动更新 funnel-roles.json（${catalogRole} → ${role}）`
            : !catalogRole && role
              ? `${tip} · 发布时将自动写入 content/meta/funnel-roles.json`
              : tip;
      return [
        row(
          "漏斗角色",
          select(
            "doc.funnelRole",
            role,
            [
              ["", "— 请选择 —"],
              ...Object.entries(FUNNEL_ROLES).map(([k, v]) => [k, `${v.label}（${k}）`]),
            ]
          ),
          h("span", { "data-live": "funnel-hint" }, hintText)
        ),
        role &&
          role !== "conversion" &&
          h(
            "label",
            { class: "se-check" },
            h("input", {
              type: "checkbox",
              "data-path": "showRegisterNudge",
              checked: Boolean(state.showRegisterNudge),
            }),
            h("span", null, "在正文答案下方显示注册引导条（同步写入 registerNudgeSlugs）")
          ),
      ];
    })(),
    row(
      "多语言对应",
      h(
        "span",
        { class: "se-stack" },
        text("doc.translationKey", d.translationKey, {
          placeholder: "留空则按网址段自动生成",
          list: "se-tkeys",
          spellcheck: "false",
        }),
        h(
          "datalist",
          { id: "se-tkeys" },
          otherKeys.map((k) => {
            const [key, label] = k.split("\u0000");
            return h("option", { value: key }, label);
          })
        )
      ),
      "同一篇文章的各语言版本填同一个键，页面之间才会互相关联。"
    ),
    row(
      "全文复核日",
      text("doc.reviewedAt", d.reviewedAt || "", {
        placeholder: "YYYY-MM-DD",
        spellcheck: "false",
      }),
      "交易所/高风险页超过 90 天会黄灯提醒复核。"
    )
  );

  /* ----- fact sources ----- */

  const sources = Array.isArray(d.sources) ? d.sources : [];
  const sourcesPanel = panel(
    "sources",
    "事实源",
    it.riskLevel === "high",
    h(
      "p",
      { class: "se-row__hint" },
      "官方 URL + 复核日。AI 起草时应写入这里，而不是只散落在正文。"
    ),
    ...sources.map((s, i) =>
      h(
        "div",
        { class: "se-suggest__row" },
        row(`名称 ${i + 1}`, text(`doc.sources.${i}.label`, s.label || "", { placeholder: "Fee schedule" })),
        row("网址", text(`doc.sources.${i}.url`, s.url || "", { placeholder: "https://…" })),
        row(
          "复核日",
          text(`doc.sources.${i}.reviewedAt`, s.reviewedAt || "", {
            placeholder: "YYYY-MM-DD",
            spellcheck: "false",
          })
        ),
        h(
          "button",
          { type: "button", class: "se-mini se-mini--danger", "data-act": "del-source", "data-index": String(i) },
          "删除这条"
        )
      )
    ),
    h(
      "button",
      { type: "button", class: "se-mini", "data-act": "add-source" },
      "添加事实源"
    )
  );

  /* ----- intent ----- */

  const sharedWith = (meta?.documents || []).filter(
    (x) => it.id && x.intentId === it.id && x.key !== state.baseKey
  );

  const intent = panel(
    "intent",
    "搜索意图",
    true,
    row(
      "读者会怎么搜",
      text("intent.canonicalPhrase", it.canonicalPhrase, { placeholder: "例如：如何注册币安" }),
      "一页只回答这一个问题。"
    ),
    row(
      "读完应该能做到什么",
      area("intent.successCriteria", it.successCriteria, {
        rows: "3",
        placeholder: "必填，可检验：读者能…… / Reader can……",
      }),
      "空标准或不可检验的句子会挡住发布（含对比类）。"
    ),
    row("风险级别", select("intent.riskLevel", it.riskLevel || "medium", Object.entries(RISK))),
    row(
      "近义问法",
      area("synonyms", (it.synonymCluster || []).join("\n"), {
        rows: "4",
        placeholder: "一行一个，相近的问法都由这一页回答",
      })
    ),
    sharedWith.length
      ? h(
          "p",
          { class: "se-note" },
          `这条意图与 ${sharedWith.map((x) => `《${x.h1 || x.slug}》（${x.locale}）`).join("、")} 共用，这里的修改会同时影响它们。`
        )
      : null,
    h(
      "div",
      { class: "se-btnrow" },
      h(
        "button",
        { type: "button", class: "se-mini", "data-act": "expand" },
        "联网找近义问法"
      ),
      (meta?.aiTemplates || []).includes(d.template) &&
        h(
          "button",
          {
            type: "button",
            class: "se-mini",
            "data-act": "ai-draft",
            title: meta?.llmConfigured
              ? `按上面的搜索意图起草全文，并过一遍发布自检（模型：${meta.llmModel}）`
              : "还没配置 AI 密钥（.env 里的 OPENAI_API_KEY）",
          },
          "AI 起草全文"
        )
    ),
    h("p", { class: "se-row__hint", "data-live": "assist" }, "")
  );

  /* ----- AI draft: what still needs a human look ----- */

  const ai = state.ai;
  const left = unverifiedCount(state);
  const aiPanel = ai
    ? panel(
        "ai",
        h(
          "span",
          null,
          "AI 草稿 ",
          h(
            "span",
            { class: `se-badge ${left ? "is-warn" : "is-ok"}`, "data-live": "ai-badge" },
            left ? `${left} 处待核对` : "已核对"
          )
        ),
        true,
        h(
          "p",
          { class: "se-row__hint" },
          `${ai.model || "AI"} 起草于 ${shortTime(ai.at)}${ai.rounds ? `，没过自检的地方重写了 ${ai.rounds} 次` : ""}。`,
          ai.verify.length
            ? "下面是它自己拿不准的内容，逐条核对后打勾："
            : "它没有标出拿不准的内容——这不代表都对，数字、网址和界面文字仍然要自己过一遍。"
        ),
        ai.verify.length
          ? h(
              "div",
              { class: "se-verify" },
              ai.verify.map((v, i) =>
                h(
                  "label",
                  { class: "se-check" },
                  h("input", { type: "checkbox", "data-path": `ai.verify.${i}.done`, checked: v.done }),
                  h("span", null, v.text)
                )
              )
            )
          : null,
        ai.dropped?.length
          ? h(
              "p",
              { class: "se-note" },
              `AI 编了 ${ai.dropped.length} 个不存在的链接，已经去掉（文字保留）：${ai.dropped.join("、")}`
            )
          : null,
        h(
          "p",
          { class: "se-row__hint", "data-live": "ai-risk", hidden: !(state.intent.riskLevel === "high" && left) },
          "这是高风险页：全部核对完才能发布。"
        ),
        // Only once every item is ticked: otherwise this would skip the check.
        h(
          "div",
          { class: "se-btnrow", "data-live": "ai-done", hidden: left > 0 },
          h("button", { type: "button", class: "se-mini", "data-act": "ai-clear" }, "都核对过了，收起")
        )
      )
    : null;

  /* ----- topic page ----- */

  const hubs = meta?.hubs || [];
  const parent = (d.relations || []).find((r) => r.type === "parent_hub");
  const parentDoc = parent && (meta?.documents || []).find((x) => x.id === parent.toDocumentId);
  // Chosen hub, else the hub the article already sits under, else its topic's hub.
  const hubValue =
    it.hubId ||
    (parentDoc && hubs.find((x) => x.slug === parentDoc.slug)?.id) ||
    defaultHubId(meta, d.category, d.locale);
  const hubPanel =
    d.template === "hub"
      ? null
      : panel(
          "hub",
          "所属主题页",
          false,
          parentDoc
            ? h("p", { class: "se-note" }, `已挂在主题页《${parentDoc.h1 || parentDoc.slug}》下。`)
            : null,
          h(
            "label",
            { class: "se-check" },
            h("input", { type: "checkbox", "data-path": "attachToHub", checked: state.attachToHub }),
            h("span", null, "发布时挂到主题页（出现在主题页的文章列表里）")
          ),
          row(
            "主题页",
            select("intent.hubId", hubValue, [
              // Shown only while nothing fits, so the list never pretends a wrong hub is chosen.
              ...(hubValue ? [] : [["", "（请选择）"]]),
              ...hubs.map((x) => {
                const page = hubDocFor(meta, x, d.locale);
                return [
                  x.id,
                  page ? page.h1 || x.name || x.slug : `${x.name || x.slug}（这个语言还没有主题页）`,
                ];
              }),
            ])
          ),
          state.attachToHub &&
            !hubDocFor(
              meta,
              hubs.find((x) => x.id === hubValue),
              d.locale
            )
            ? h(
                "p",
                { class: "se-note" },
                "这个语言下还没有对应的主题页，发布时不会挂上去。先写好主题页，再回来勾选。"
              )
            : null,
          row(
            "在主题页上显示的文字",
            text("mapLabel", state.mapLabel, { placeholder: "留空则用主标题" })
          )
        );

  /* ----- suggested internal links ----- */

  const suggestions = suggestInternalLinks(state, meta, { limit: 8 });
  const suggestPanel = panel(
    "suggest-links",
    h(
      "span",
      null,
      "建议内链 ",
      suggestions.length
        ? h("span", { class: "se-badge is-ok" }, String(suggestions.length))
        : null
    ),
    true,
    h(
      "p",
      { class: "se-row__hint" },
      "按当前分类 / 意图邻近推荐「该链未链」。点「插入」写到光标处；点「相关」加入文末相关阅读。正文里也可输入 [[ 或 @ 搜索。"
    ),
    suggestions.length
      ? h(
          "div",
          { class: "se-suggest" },
          suggestions.map(({ doc: x, url }) =>
            h(
              "div",
              { class: "se-suggest__row" },
              h(
                "div",
                { class: "se-suggest__main" },
                h("strong", null, x.h1 || x.slug),
                h(
                  "span",
                  { class: "se-suggest__sub" },
                  `${TEMPLATES[x.template]?.label || x.template} · ${x.category || ""}`
                )
              ),
              h(
                "div",
                { class: "se-btnrow" },
                h(
                  "button",
                  {
                    type: "button",
                    class: "se-mini",
                    "data-act": "suggest-insert",
                    "data-id": x.id,
                    "data-label": x.h1 || x.slug,
                    "data-href": url,
                  },
                  "插入"
                ),
                h(
                  "button",
                  {
                    type: "button",
                    class: "se-mini",
                    "data-act": "suggest-related",
                    "data-id": x.id,
                  },
                  "相关"
                )
              )
            )
          )
        )
      : h("p", { class: "se-row__hint" }, "暂无建议（同语言已发布文较少，或该链的都已链上）")
  );

  /* ----- more ----- */

  const sample = (meta?.documents || []).find(
    (x) =>
      x.template === d.template &&
      x.locale === d.locale &&
      x.state === "published" &&
      x.key !== state.baseKey
  );
  const roleNow = d.funnelRole || meta?.funnel?.roles?.[d.slug] || "";
  const contractPanel = panel(
    "contract",
    "写作契约",
    true,
    h(
      "p",
      { class: "se-contract__role" },
      roleNow
        ? `当前：${FUNNEL_ROLES[roleNow]?.label || roleNow} · ${FUNNEL_TIPS[roleNow] || ""}`
        : "先在「页面信息」里选漏斗角色，自检会按角色拦带码外链 / 开户内链。"
    ),
    h(
      "ul",
      { class: "se-contract__list" },
      h("li", null, "一意图一页；近义问法勿抢已有文"),
      h("li", null, "Inject Human Value：答案有翻车时机，步骤有停手/核验"),
      h("li", null, "两跳漏斗：非转化页 → 站内注册文 → 转化页带码 CTA"),
      h("li", null, "约 20% 是合格手续费返还上限，以注册页为准；禁止稳赚承诺"),
      h(
        "li",
        null,
        "权威说明：仓库 docs/seo-core/10-写作契约.md · 09 · 08"
      )
    ),
    h(
      "p",
      { class: "se-row__hint" },
      "发布自检已含漏斗组；通过后再 npm run audit:content。"
    )
  );

  const more = panel(
    "more",
    "更多",
    false,
    h(
      "div",
      { class: "se-btnrow se-btnrow--col" },
      sample &&
        h(
          "a",
          { class: "se-mini", href: docUrl(meta, sample.locale, sample.slug), target: "_blank", rel: "noreferrer" },
          `看一篇同类型的文章：${sample.h1 || sample.slug}`
        ),
      h("a", { class: "se-mini", href: "/studio/graph/" }, "打开内容图谱"),
      h("button", { type: "button", class: "se-mini", "data-act": "json" }, "查看 / 编辑 JSON"),
      h("a", { class: "se-mini", href: "/studio/classic/" }, "打开旧版写作台")
    ),
    h(
      "p",
      { class: "se-row__hint" },
      "快捷键：[[ 或 @ 插站内链 · Ctrl+K 加链接 · Ctrl+B 加粗 · Ctrl+S 立即暂存 · Ctrl+Z 撤销 · Enter 下一格/新增一条 · Alt+↑↓ 调整顺序 · 空白处输入 / 插入"
    )
  );

  side.replaceChildren(
    ...[
      h(
        "details",
        { class: "se-panel se-panel--checks", "data-panel": "checks", open: isOpen("checks", true) },
        h("summary", null, "发布自检 ", h("span", { class: "se-badge", "data-live": "check-badge" }, "…")),
        h("div", { class: "se-panel__body", "data-live": "checks" })
      ),
      contractPanel,
      aiPanel,
      suggestPanel,
      pageInfo,
      sourcesPanel,
      intent,
      hubPanel,
      more,
      // replaceChildren() would print a missing panel as the text "null".
    ].filter(Boolean)
  );
  renderChecks(ctx);
}

/** Refresh counters / URL preview without rebuilding the inputs being typed in. */
export function refreshSidebarLive(ctx) {
  const { state, meta } = ctx;
  const d = state.doc;
  const side = ctx.els.side;
  const set = (name, fn) => {
    const el = side.querySelector(`[data-live="${name}"]`);
    if (el) fn(el);
  };
  set("title-count", (el) => {
    const c = counter(d.title, 1, 60);
    el.textContent = c.text;
    el.className = c.cls;
  });
  set("desc-count", (el) => {
    const c = counter(d.description, 80, 160);
    el.textContent = c.text;
    el.className = c.cls;
  });
  set("url", (el) => {
    el.textContent = d.slug
      ? isValidSlug(d.slug)
        ? `网址：${docUrl(meta, d.locale, d.slug)}`
        : "只能用小写英文、数字和短横线"
      : "小写英文加短横线，发布后尽量不要改";
  });
  set("title-sync", (el) => {
    el.textContent = state.titleSynced
      ? "现在跟随主标题；在这里改动后就单独设置。"
      : "建议 60 字以内，可比主标题多带一点关键信息。";
  });
  set("ai-badge", (el) => {
    const left = unverifiedCount(state);
    el.textContent = left ? `${left} 处待核对` : "已核对";
    el.className = `se-badge ${left ? "is-warn" : "is-ok"}`;
  });
  set("ai-risk", (el) => {
    el.hidden = !(state.intent.riskLevel === "high" && unverifiedCount(state));
  });
  set("ai-done", (el) => {
    el.hidden = unverifiedCount(state) > 0;
  });
}

/* ---------- publish checklist ---------- */

/** Where a server check points to in the editor. */
function targetForCheck(check, state) {
  // Newer checks say themselves where the problem is.
  if (check.target) return check.target;
  const d = state.doc;
  const it = state.intent;
  const label = check.label || "";
  switch (check.id) {
    case "intent":
      return it.canonicalPhrase?.trim() ? "intent.successCriteria" : "intent.canonicalPhrase";
    case "slug":
      return "doc.slug";
    case "titles":
      return d.h1?.trim() ? "doc.title" : "doc.h1";
    case "description":
      return "doc.description";
    case "answer":
      return "b.answer.text";
    case "required-blocks": {
      const missing = (TEMPLATES[d.template]?.required || []).find((t) => !getBlock(d, t));
      return missing ? `sec:${missing}` : null;
    }
    case "do-steps":
      return "sec:steps";
    case "faq":
      return "sec:faq";
    case "boundaries":
      return "sec:boundaries";
    case "cover":
      return "cover";
    case "links":
      return "tip:links";
    case "funnel":
    case "funnel-role-missing":
    case "funnel-role-invalid":
    case "funnel-role-mismatch":
    case "funnel-role-uncatalogued":
      return "doc.funnelRole";
    case "funnel-conversion-coded":
    case "funnel-conversion-dq":
    case "funnel-leak-coded":
    case "funnel-leak-dq":
      return "b.answer.text";
    case "funnel-no-register-path":
      return "tip:links";
    default:
      if (/配图/.test(label)) return "sec:steps";
      if (/H1/.test(label)) return "doc.h1";
      if (/摘要/.test(label)) return "doc.description";
      if (/translationKey/.test(label)) return "doc.translationKey";
      if (/事实源|sources/.test(label)) return "panel:sources";
      if (/复核/.test(label)) return "doc.reviewedAt";
      if (/漏斗角色|funnelRole/.test(label)) return "doc.funnelRole";
      return null;
  }
}

/** Template errors the server reports only as text (no structured check). */
function extraServerErrors(server) {
  const out = [];
  for (const msg of server?.errors || []) {
    if (/选项甲/.test(msg)) out.push({ label: msg, target: "b.comparison.optionA" });
    else if (/裁决/.test(msg)) out.push({ label: "对比类需要一句话结论", target: "b.comparison.verdict" });
    else if (/维度/.test(msg)) out.push({ label: msg, target: "sec:comparison" });
    else if (/对比类/.test(msg)) out.push({ label: msg, target: "sec:comparison" });
    else if (/定义类/.test(msg)) out.push({ label: msg, target: "sec:facts" });
    else if (/意图类型|模板类型/.test(msg)) out.push({ label: msg, target: "doc.template" });
  }
  return out;
}

const REPEATED =
  /^(缺少「用户会怎么搜」|缺少成功标准|缺少网址段|缺少浏览器标题|有步骤正文为空|步骤 \d+ 的配图需要)/;

/** One flat list: must-fix first, then suggestions, then what already passes. */
export function collectChecks(ctx) {
  const rows = [];
  const server = ctx.server;
  if (server) {
    for (const c of server.checks || []) {
      // The server lists these twice (once as a check, once as a raw error).
      if (c.id.startsWith("err-") && REPEATED.test(c.label)) continue;
      rows.push({
        id: c.id,
        level: c.level,
        pass: c.pass,
        label: c.label,
        target: c.pass ? null : targetForCheck(c, ctx.state),
      });
    }
    for (const e of extraServerErrors(server)) {
      rows.push({ id: `x-${e.label}`, level: "error", pass: false, label: e.label, target: e.target });
    }
  }
  for (const i of ctx.issues || []) {
    rows.push({ id: i.id, level: i.level, pass: false, label: i.label, target: i.target });
  }
  const rank = (r) => (r.pass ? 2 : r.level === "error" ? 0 : 1);
  return rows.sort((a, b) => rank(a) - rank(b));
}

export function renderChecks(ctx) {
  const side = ctx.els.side;
  const host = side.querySelector('[data-live="checks"]');
  const badge = side.querySelector('[data-live="check-badge"]');
  if (!host) return;
  if (!ctx.server) {
    host.replaceChildren(h("p", { class: "se-row__hint" }, "正在检查…"));
    return;
  }
  const rows = collectChecks(ctx);
  const errors = rows.filter((r) => !r.pass && r.level === "error");
  const warns = rows.filter((r) => !r.pass && r.level !== "error");
  const passed = rows.filter((r) => r.pass);

  if (badge) {
    badge.textContent = errors.length
      ? `${errors.length} 项必须处理`
      : warns.length
        ? `可以发布 · ${warns.length} 条建议`
        : "可以发布";
    badge.className = `se-badge ${errors.length ? "is-error" : warns.length ? "is-warn" : "is-ok"}`;
  }

  const item = (r) =>
    h(
      r.target ? "button" : "div",
      {
        type: r.target ? "button" : null,
        class: `se-chk ${r.pass ? "is-pass" : r.level === "error" ? "is-error" : "is-warn"}`,
        "data-act": r.target ? "goto" : null,
        "data-target": r.target,
        title: r.target ? "点击跳到对应位置" : null,
      },
      h("span", { class: "se-chk__icon", "aria-hidden": "true" }, r.pass ? "✓" : r.level === "error" ? "✕" : "!"),
      h("span", null, r.label)
    );

  // Keep "已通过" open/closed as the author left it.
  const wasOpen = host.querySelector(".se-passed")?.open ?? false;
  host.replaceChildren(
    ...[
      ...errors.map(item),
      ...warns.map(item),
      passed.length
        ? h(
            "details",
            { class: "se-passed", open: wasOpen },
            h("summary", null, `已通过 ${passed.length} 项`),
            passed.map(item)
          )
        : null,
      rows.length ? null : h("p", { class: "se-row__hint" }, "暂无检查结果"),
    ].filter(Boolean)
  );
}
