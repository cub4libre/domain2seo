/**
 * Links inside editable fields: select text → Ctrl+K (or the floating button)
 * → search a site article or paste a URL. Clicking an existing link offers
 * open / change / remove.
 *
 * Inline triggers: type `[[` or `@` to open the same article picker and insert
 * a markdown link at the caret (IDE-style symbol reference).
 *
 * A field is treated as a run of segments ({ text, href }); a link is applied
 * by plain-text offsets and the field is rebuilt, so links can never nest.
 */
import { h, fillField, isSafeHref, popover, closePopover, menuList, toast } from "./ui.js";
import { searchDocs, docUrl, TEMPLATES } from "./model.js";

function segmentsOf(el, inherited = { href: null, bold: false }) {
  const out = [];
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      out.push({ text: node.nodeValue, href: inherited.href, bold: inherited.bold });
    } else if (node.nodeType === Node.ELEMENT_NODE && node.tagName !== "BR") {
      const next = {
        href: node.tagName === "A" ? node.getAttribute("href") || inherited.href : inherited.href,
        bold: node.tagName === "STRONG" || node.tagName === "B" ? true : inherited.bold,
      };
      out.push(...segmentsOf(node, next));
    }
  }
  return out;
}

function formatSegText(seg, stripBrackets) {
  const t = stripBrackets ? seg.text.replace(/[[\]]/g, "") : seg.text;
  return seg.bold && t.trim() ? `**${t}**` : t;
}

function segmentsToString(segs) {
  const clean = segs.filter((s) => s.text);
  const out = [];
  for (let i = 0; i < clean.length; ) {
    const href = clean[i].href;
    if (!href) {
      out.push(formatSegText(clean[i], false));
      i += 1;
      continue;
    }
    let j = i;
    let label = "";
    while (j < clean.length && clean[j].href === href) {
      label += formatSegText(clean[j], true);
      j += 1;
    }
    if (label.trim()) out.push(`[${label}](${href})`);
    i = j;
  }
  return out.join("");
}

function mergeSegs(segs) {
  const merged = [];
  for (const seg of segs) {
    if (!seg.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.href === seg.href && Boolean(prev.bold) === Boolean(seg.bold)) {
      prev.text += seg.text;
    } else {
      merged.push({ text: seg.text, href: seg.href ?? null, bold: Boolean(seg.bold) });
    }
  }
  return merged;
}

function offsetIn(el, container, offset) {
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(container, offset);
  return r.toString().length;
}

function resolveTextPoint(el, targetOffset) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let left = targetOffset;
  let node;
  let last = null;
  while ((node = walker.nextNode())) {
    last = node;
    if (left <= node.nodeValue.length) return { node, offset: left };
    left -= node.nodeValue.length;
  }
  return last ? { node: last, offset: last.nodeValue.length } : null;
}

function setCaretAt(el, offset) {
  const pt = resolveTextPoint(el, offset);
  el.focus({ preventScroll: true });
  const sel = window.getSelection();
  const r = document.createRange();
  if (pt) r.setStart(pt.node, pt.offset);
  else r.selectNodeContents(el);
  r.collapse(true);
  sel.removeAllRanges();
  sel.addRange(r);
}

function setSelectionRange(el, start, end) {
  const p1 = resolveTextPoint(el, start);
  const p2 = resolveTextPoint(el, end);
  el.focus({ preventScroll: true });
  const sel = window.getSelection();
  const r = document.createRange();
  if (p1 && p2) {
    r.setStart(p1.node, p1.offset);
    r.setEnd(p2.node, p2.offset);
  } else {
    r.selectNodeContents(el);
    r.collapse(false);
  }
  sel.removeAllRanges();
  sel.addRange(r);
}

/** Set (href) or clear (null) the link over plain-text range [start, end). */
function setLink(el, start, end, href) {
  const next = [];
  let pos = 0;
  for (const seg of segmentsOf(el)) {
    const a = pos;
    const b = pos + seg.text.length;
    pos = b;
    if (b <= start || a >= end) {
      next.push(seg);
      continue;
    }
    const cutA = Math.max(start, a) - a;
    const cutB = Math.min(end, b) - a;
    if (cutA > 0) next.push({ text: seg.text.slice(0, cutA), href: seg.href, bold: seg.bold });
    next.push({ text: seg.text.slice(cutA, cutB), href, bold: seg.bold });
    if (cutB < seg.text.length) next.push({ text: seg.text.slice(cutB), href: seg.href, bold: seg.bold });
  }
  fillField(el, segmentsToString(mergeSegs(next)));
}

/** Toggle **bold** over plain-text range [start, end). */
function toggleBold(el, start, end) {
  const segs = segmentsOf(el);
  let pos = 0;
  let hasContent = false;
  let allBold = true;
  for (const seg of segs) {
    const a = pos;
    const b = pos + seg.text.length;
    pos = b;
    if (b <= start || a >= end) continue;
    const slice = seg.text.slice(Math.max(start, a) - a, Math.min(end, b) - a);
    if (slice.trim()) {
      hasContent = true;
      if (!seg.bold) allBold = false;
    }
  }
  if (!hasContent) return;
  const makeBold = !allBold;
  const next = [];
  pos = 0;
  for (const seg of segs) {
    const a = pos;
    const b = pos + seg.text.length;
    pos = b;
    if (b <= start || a >= end) {
      next.push(seg);
      continue;
    }
    const cutA = Math.max(start, a) - a;
    const cutB = Math.min(end, b) - a;
    if (cutA > 0) next.push({ text: seg.text.slice(0, cutA), href: seg.href, bold: seg.bold });
    next.push({ text: seg.text.slice(cutA, cutB), href: seg.href, bold: makeBold });
    if (cutB < seg.text.length) next.push({ text: seg.text.slice(cutB), href: seg.href, bold: seg.bold });
  }
  fillField(el, segmentsToString(mergeSegs(next)));
}

/** Replace plain-text [start, end) with a linked label. */
function replaceRangeWithLink(el, start, end, label, href) {
  const next = [];
  let pos = 0;
  let inserted = false;
  for (const seg of segmentsOf(el)) {
    const a = pos;
    const b = pos + seg.text.length;
    pos = b;
    if (b <= start) {
      next.push(seg);
      continue;
    }
    if (a >= end) {
      if (!inserted) {
        next.push({ text: label, href, bold: false });
        inserted = true;
      }
      next.push(seg);
      continue;
    }
    if (a < start) next.push({ text: seg.text.slice(0, start - a), href: seg.href, bold: seg.bold });
    if (!inserted) {
      next.push({ text: label, href, bold: false });
      inserted = true;
    }
    if (b > end) next.push({ text: seg.text.slice(end - a), href: seg.href, bold: seg.bold });
  }
  if (!inserted) next.push({ text: label, href, bold: false });
  fillField(el, segmentsToString(mergeSegs(next)));
  setCaretAt(el, start + label.length);
}

/** The link under the caret / selection, with its plain-text range. */
function linkAt(el, range) {
  const node =
    range.commonAncestorContainer.nodeType === Node.TEXT_NODE
      ? range.commonAncestorContainer.parentElement
      : range.commonAncestorContainer;
  const a = node?.closest?.("a");
  if (!a || !el.contains(a)) return null;
  const start = offsetIn(el, a, 0);
  return { a, start, end: start + a.textContent.length, href: a.getAttribute("href") || "" };
}

/**
 * Detect `[[query` or word-boundary `@query` immediately before the caret.
 * Returns { start, end, query, rect } or null.
 */
function wikilinkTrigger(el) {
  const sel = window.getSelection();
  if (!sel.rangeCount || !sel.isCollapsed) return null;
  if (!el.contains(sel.anchorNode)) return null;
  const caret = offsetIn(el, sel.anchorNode, sel.anchorOffset);
  const plain = el.textContent || "";
  const before = plain.slice(0, caret);
  const cr = sel.getRangeAt(0).getBoundingClientRect();
  const rect = cr.width || cr.height ? cr : el.getBoundingClientRect();
  // [[query — anywhere in the field.
  // Keep `-` at the end of the class so it is literal (not a range).
  const wiki = /\[\[([\p{L}\p{N}_\s-]{0,40})$/u.exec(before);
  if (wiki) {
    return { start: caret - wiki[0].length, end: caret, query: wiki[1].trim(), rect };
  }
  // @query — only after start / whitespace / opening paren (avoid emails).
  const at = /(^|[\s(（【])@([\p{L}\p{N}_-]{0,40})$/u.exec(before);
  if (at) {
    return { start: caret - at[2].length - 1, end: caret, query: at[2], rect };
  }
  return null;
}

export function initLinks(ctx) {
  const canvas = ctx.els.canvas;

  /** Current selection if it sits inside a field that allows links. */
  const richSelection = () => {
    const sel = window.getSelection();
    if (!sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const start =
      range.startContainer.nodeType === Node.TEXT_NODE
        ? range.startContainer.parentElement
        : range.startContainer;
    const el = start?.closest?.(".se-f");
    if (!el || !canvas.contains(el) || !el.contains(range.endContainer)) return null;
    return { el, range, rich: Boolean(el.dataset.rich) };
  };

  const openEditor = (el, start, end, current, rect) => {
    const locale = ctx.state.doc.locale;
    const input = h("input", {
      type: "text",
      class: "se-input",
      placeholder: "搜索站内文章，或粘贴网址",
      value: current || "",
      spellcheck: "false",
    });

    const apply = (href) => {
      closePopover();
      setLink(el, start, end, href);
      ctx.act.fieldEdited(el);
      setCaretAt(el, end);
    };

    const itemsFor = (q) => {
      const typed = q.trim();
      const looksLikeUrl = /^(\/|#|https?:)/i.test(typed);
      const items = [];
      if (looksLikeUrl) {
        items.push({
          label: isSafeHref(typed) ? `使用这个网址` : "网址格式不对",
          sub: typed,
          onPick: () => {
            if (!isSafeHref(typed)) return toast("只支持 http(s) 网址、站内 /路径/ 或 #锚点", { kind: "error" });
            apply(typed);
          },
        });
      }
      const docs = searchDocs(ctx.meta, looksLikeUrl ? "" : typed, locale, {
        excludeKey: ctx.state.baseKey,
      }).slice(0, 12);
      for (const x of docs) {
        const url = docUrl(ctx.meta, x.locale, x.slug);
        items.push({
          label: x.h1 || x.slug,
          sub: `${url}${x.state === "published" ? "" : " · 未发布，链接暂时打不开"}${x.locale === locale ? "" : ` · ${x.locale}`}`,
          onPick: () => apply(url),
        });
      }
      return items;
    };

    const list = menuList(itemsFor(current || ""), { empty: "没有匹配的文章；也可以直接粘贴网址" });
    input.addEventListener("input", () => list.set(itemsFor(input.value)));
    input.addEventListener("keydown", (ev) => {
      if (ev.isComposing) return;
      if (list.key(ev)) ev.preventDefault();
    });

    popover(
      rect,
      h(
        "div",
        { class: "se-linkpop" },
        input,
        list.el,
        current != null &&
          h(
            "button",
            {
              type: "button",
              class: "se-mini se-mini--danger",
              onclick: () => {
                closePopover();
                setLink(el, start, end, null);
                ctx.act.fieldEdited(el);
                setCaretAt(el, end);
              },
            },
            "移除链接"
          )
      ),
      { cls: "se-pop--link" }
    );
    input.focus();
    input.select();
  };

  /** Insert a site article at a wikilink trigger range. */
  const openWikilinkPicker = (el, trigger) => {
    const locale = ctx.state.doc.locale;
    const input = h("input", {
      type: "text",
      class: "se-input",
      placeholder: "搜索站内文章标题 / 近义 / 描述",
      value: trigger.query || "",
      spellcheck: "false",
    });

    const insert = (x) => {
      closePopover();
      const url = docUrl(ctx.meta, x.locale, x.slug);
      const label = (x.h1 || x.slug).replace(/[[\]]/g, "");
      replaceRangeWithLink(el, trigger.start, trigger.end, label, url);
      ctx.act.fieldEdited(el);
    };

    const itemsFor = (q) =>
      searchDocs(ctx.meta, q, locale, { excludeKey: ctx.state.baseKey })
        .filter((x) => x.locale === locale)
        .slice(0, 12)
        .map((x) => ({
          label: x.h1 || x.slug,
          sub: `${TEMPLATES[x.template]?.label || x.template} · /${x.slug}/${x.state === "published" ? "" : " · 未发布"}`,
          onPick: () => insert(x),
        }));

    const list = menuList(itemsFor(trigger.query || ""), {
      empty: "没有匹配的已发布文章；试试别的关键词，或用 Ctrl+K 粘贴网址",
    });
    input.addEventListener("input", () => list.set(itemsFor(input.value)));
    input.addEventListener("keydown", (ev) => {
      if (ev.isComposing) return;
      if (list.key(ev)) ev.preventDefault();
      if (ev.key === "Escape") closePopover();
    });

    popover(
      trigger.rect,
      h("div", { class: "se-linkpop" }, h("p", { class: "se-row__hint" }, "插入站内链接"), input, list.el),
      { cls: "se-pop--link" }
    );
    input.focus();
    if (!trigger.query) input.select();
    else input.setSelectionRange(input.value.length, input.value.length);
  };

  /** Ctrl+K / floating button. */
  const linkSelection = () => {
    const s = richSelection();
    if (!s) return toast("先在正文里选中要加链接的文字");
    if (!s.rich) return toast("标题和名称里不能加链接，请在正文里加");
    const existing = linkAt(s.el, s.range);
    if (existing) {
      return openEditor(s.el, existing.start, existing.end, existing.href, existing.a.getBoundingClientRect());
    }
    if (s.range.collapsed) return toast("先选中要变成链接的文字，再按 Ctrl+K");
    const start = offsetIn(s.el, s.range.startContainer, s.range.startOffset);
    const end = offsetIn(s.el, s.range.endContainer, s.range.endOffset);
    if (end <= start) return;
    openEditor(s.el, start, end, null, s.range.getBoundingClientRect());
  };

  /** Ctrl+B / floating button. */
  const boldSelection = () => {
    const s = richSelection();
    if (!s) return toast("先在正文里选中要加粗的文字");
    if (!s.rich) return toast("标题和名称里不能加粗，请在正文里加");
    if (s.range.collapsed) return toast("先选中要加粗的文字，再按 Ctrl+B");
    const start = offsetIn(s.el, s.range.startContainer, s.range.startOffset);
    const end = offsetIn(s.el, s.range.endContainer, s.range.endOffset);
    if (end <= start) return;
    toggleBold(s.el, start, end);
    ctx.act.fieldEdited(s.el);
    setSelectionRange(s.el, start, end);
  };

  /** Insert a link at the current caret (used by the suggested-links panel). */
  const insertAtCaret = (label, href) => {
    const s = richSelection();
    if (!s?.rich) {
      // Fall back: append to answer block if no rich caret.
      const answer = canvas.querySelector('[data-path="b.answer.text"]');
      if (!answer) return toast("把光标放在正文里，再点建议内链", { kind: "error" });
      const start = (answer.textContent || "").length;
      replaceRangeWithLink(answer, start, start, label, href);
      ctx.act.fieldEdited(answer);
      return;
    }
    const start = offsetIn(s.el, s.range.startContainer, s.range.startOffset);
    const end = offsetIn(s.el, s.range.endContainer, s.range.endOffset);
    const text = end > start ? null : label;
    if (text) replaceRangeWithLink(s.el, start, end, label, href);
    else setLink(s.el, start, end, href);
    ctx.act.fieldEdited(s.el);
  };

  /* Floating "加粗 / 加链接" toolbar over a selection. */
  const bubble = h(
    "div",
    { class: "se-bubble", hidden: true },
    h(
      "button",
      {
        type: "button",
        class: "se-bubble__btn",
        // Keep the selection alive while the button is pressed.
        onmousedown: (ev) => ev.preventDefault(),
        onclick: () => boldSelection(),
      },
      "加粗",
      h("kbd", null, "Ctrl+B")
    ),
    h("span", { class: "se-bubble__sep", "aria-hidden": "true" }),
    h(
      "button",
      {
        type: "button",
        class: "se-bubble__btn",
        onmousedown: (ev) => ev.preventDefault(),
        onclick: () => {
          bubble.hidden = true;
          linkSelection();
        },
      },
      "加链接",
      h("kbd", null, "Ctrl+K")
    )
  );
  document.body.append(bubble);

  let timer = 0;
  document.addEventListener("selectionchange", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const s = richSelection();
      if (!s || !s.rich || s.range.collapsed || document.querySelector(".se-pop")) {
        bubble.hidden = true;
        return;
      }
      const r = s.range.getBoundingClientRect();
      if (!r.width && !r.height) {
        bubble.hidden = true;
        return;
      }
      bubble.hidden = false;
      const bw = bubble.offsetWidth;
      bubble.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - bw / 2, window.innerWidth - bw - 8))}px`;
      bubble.style.top = `${Math.max(8, r.top - bubble.offsetHeight - 8)}px`;
    }, 120);
  });
  ctx.els.scroller.addEventListener("scroll", () => (bubble.hidden = true), { passive: true });

  /* [[ / @  inline picker */
  let wikiTimer = 0;
  canvas.addEventListener("input", (ev) => {
    const el = ev.target.closest?.(".se-f");
    if (!el || !el.dataset.rich || !canvas.contains(el)) return;
    window.clearTimeout(wikiTimer);
    wikiTimer = window.setTimeout(() => {
      if (document.querySelector(".se-pop")) return;
      const t = wikilinkTrigger(el);
      if (t) openWikilinkPicker(el, t);
    }, 60);
  });

  /* Click on an existing link: open / change / remove. */
  canvas.addEventListener("click", (ev) => {
    const a = ev.target.closest?.(".se-f a");
    if (!a || !canvas.contains(a)) return;
    ev.preventDefault();
    const el = a.closest(".se-f");
    const href = a.getAttribute("href") || "";
    const start = offsetIn(el, a, 0);
    const end = start + a.textContent.length;
    popover(
      a.getBoundingClientRect(),
      h(
        "div",
        { class: "se-linkcard" },
        h("span", { class: "se-linkcard__href", title: href }, href),
        h("a", { class: "se-mini", href, target: "_blank", rel: "noreferrer", onclick: () => closePopover() }, "打开"),
        h(
          "button",
          {
            type: "button",
            class: "se-mini",
            onclick: () => openEditor(el, start, end, href, a.getBoundingClientRect()),
          },
          "修改"
        ),
        h(
          "button",
          {
            type: "button",
            class: "se-mini se-mini--danger",
            onclick: () => {
              closePopover();
              setLink(el, start, end, null);
              ctx.act.fieldEdited(el);
              setCaretAt(el, end);
            },
          },
          "移除"
        )
      )
    );
  });

  return { linkSelection, boldSelection, insertAtCaret };
}
