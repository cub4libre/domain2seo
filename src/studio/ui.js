/**
 * Small DOM toolkit for the Studio editor: element builder, editable-field
 * read/write (plain text plus [text](url) links and **bold**), caret helpers, toast, popover.
 */

/** h("div", { class: "x", onclick }, child, "text", [more]) */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked" || k === "disabled" || k === "selected" || k === "hidden" || k === "open") {
      el[k] = Boolean(v);
    } else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

/** Same rule as src/lib/inline-text.ts — only these hrefs become links on the site. */
export function isSafeHref(href) {
  const v = String(href || "").trim();
  if (!v) return false;
  if (v.startsWith("#")) return /^#[\w\-.:%/]+$/i.test(v);
  if (v.startsWith("/")) return !v.startsWith("//") && !v.includes("://");
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/* ---------- editable fields ---------- */

const LINK_HEAD_RE = /^\[([^\]]+)\]\(([^)\s]+)\)/;

function appendRichNodes(parent, raw) {
  let i = 0;
  let plain = "";
  const flushPlain = () => {
    if (plain) {
      parent.appendChild(document.createTextNode(plain));
      plain = "";
    }
  };
  while (i < raw.length) {
    if (raw[i] === "[") {
      const m = LINK_HEAD_RE.exec(raw.slice(i));
      if (m && isSafeHref(m[2])) {
        flushPlain();
        const a = document.createElement("a");
        a.setAttribute("href", m[2]);
        appendRichNodes(a, m[1]);
        parent.appendChild(a);
        i += m[0].length;
        continue;
      }
    }
    if (raw.startsWith("**", i)) {
      const nl = raw.indexOf("\n", i + 2);
      const close = raw.indexOf("**", i + 2);
      if (close > i + 2 && (nl === -1 || close < nl)) {
        flushPlain();
        const strong = document.createElement("strong");
        appendRichNodes(strong, raw.slice(i + 2, close));
        parent.appendChild(strong);
        i = close + 2;
        continue;
      }
    }
    plain += raw[i];
    i += 1;
  }
  flushPlain();
}

/** Put a stored string into a contenteditable field; [text](url) and **bold** render visually. */
export function fillField(el, text) {
  const raw = String(text ?? "");
  if (!raw) {
    el.replaceChildren();
    return;
  }
  if (!el.dataset.rich) {
    el.textContent = raw;
    return;
  }
  const frag = document.createDocumentFragment();
  appendRichNodes(frag, raw);
  el.replaceChildren(frag);
}

function serialize(node) {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  if (node.tagName === "BR") return "";
  const inner = [...node.childNodes].map(serialize).join("");
  if (node.tagName === "A") {
    const href = node.getAttribute("href") || "";
    const label = inner.replace(/[[\]]/g, "");
    if (!label.trim()) return "";
    return isSafeHref(href) ? `[${label}](${href})` : label;
  }
  if (node.tagName === "STRONG" || node.tagName === "B") {
    if (!inner.trim()) return inner;
    if (/^\*\*[\s\S]*\*\*$/.test(inner)) return inner;
    return `**${inner}**`;
  }
  return inner;
}

/** The string a contenteditable field stands for (links back to [text](url)). */
export function readField(el) {
  return [...el.childNodes]
    .map(serialize)
    .join("")
    .replace(/\u00a0/g, " ")
    .replace(/\s*[\r\n]+\s*/g, " ");
}

export function isTextControl(el) {
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
}

export function controlValue(el) {
  if (el instanceof HTMLInputElement && el.type === "checkbox") return el.checked;
  return isTextControl(el) ? el.value : readField(el);
}

export function setControlValue(el, value) {
  if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = Boolean(value);
  else if (isTextControl(el)) el.value = value ?? "";
  else fillField(el, value);
}

export function isFieldEmpty(el) {
  return isTextControl(el) ? !el.value : !el.textContent.replace(/\u200b/g, "");
}

export function placeCaret(el, atEnd = true) {
  el.focus({ preventScroll: true });
  if (isTextControl(el)) {
    if (typeof el.selectionStart === "number") {
      const n = atEnd ? el.value.length : 0;
      try {
        el.setSelectionRange(n, n);
      } catch {
        /* some input types have no selection */
      }
    }
    return;
  }
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(!atEnd);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

export function caretAtStart(el) {
  const sel = window.getSelection();
  if (!sel.rangeCount || !sel.isCollapsed) return false;
  const r = sel.getRangeAt(0);
  const pre = document.createRange();
  pre.selectNodeContents(el);
  pre.setEnd(r.startContainer, r.startOffset);
  return pre.toString().length === 0;
}

/** Scroll a field into view, focus it and flash it so the eye finds it. */
export function reveal(el, { focus = true } = {}) {
  if (!el) return;
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.tagName === "DETAILS") p.open = true;
  }
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  if (focus) {
    const target = el.matches("[contenteditable], input, textarea, select, button")
      ? el
      : el.querySelector("[contenteditable], input, textarea, select, button");
    if (target) placeCaret(target, true);
  }
  el.classList.remove("se-flash");
  void el.offsetWidth;
  el.classList.add("se-flash");
  window.setTimeout(() => el.classList.remove("se-flash"), 1400);
}

/* ---------- toast ---------- */

let toastHost;

/** toast("已删除", { action: "撤销", onAction }) */
export function toast(message, { action, onAction, kind = "info", ms } = {}) {
  if (!toastHost) {
    toastHost = h("div", { class: "se-toasts", role: "status", "aria-live": "polite", popover: "manual" });
    document.body.append(toastHost);
  }
  // Re-enter the top layer so a toast is never hidden behind an open dialog.
  if (toastHost.showPopover) {
    if (toastHost.matches(":popover-open")) toastHost.hidePopover();
    toastHost.showPopover();
  }
  const close = () => el.remove();
  const el = h(
    "div",
    { class: `se-toast se-toast--${kind}` },
    h("span", null, message),
    action &&
      h(
        "button",
        {
          type: "button",
          class: "se-toast__act",
          onclick: () => {
            close();
            onAction?.();
          },
        },
        action
      )
  );
  toastHost.append(el);
  while (toastHost.children.length > 3) toastHost.firstChild.remove();
  window.setTimeout(close, ms ?? (action ? 8000 : kind === "error" ? 7000 : 3200));
  return close;
}

/* ---------- popover ---------- */

let openPop = null;

export function closePopover() {
  openPop?.close();
}

/**
 * Floating panel anchored to a rect (below it, flipped above when out of room).
 * Closes on Escape or a click outside.
 */
export function popover(anchorRect, content, { cls = "", onClose } = {}) {
  closePopover();
  const el = h("div", { class: `se-pop ${cls}`.trim() }, content);
  document.body.append(el);
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const r = el.getBoundingClientRect();
  let left = Math.min(Math.max(8, anchorRect.left), vw - r.width - 8);
  let top = anchorRect.bottom + 6;
  if (top + r.height > vh - 8 && anchorRect.top - r.height - 6 > 8) {
    top = anchorRect.top - r.height - 6;
  }
  el.style.left = `${Math.max(8, left)}px`;
  el.style.top = `${Math.max(8, top)}px`;

  const onDown = (ev) => {
    if (!el.contains(ev.target)) api.close();
  };
  const onKey = (ev) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      api.close();
    }
  };
  const api = {
    el,
    close() {
      if (openPop !== api) return;
      openPop = null;
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      el.remove();
      onClose?.();
    },
  };
  openPop = api;
  // Next tick: the click that opened the popover must not close it.
  window.setTimeout(() => {
    if (openPop !== api) return;
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
  }, 0);
  return api;
}

/** A keyboard-navigable list inside a popover. items: [{ label, sub, onPick, danger }] */
export function menuList(items, { empty = "没有可选项" } = {}) {
  let active = 0;
  const list = h("div", { class: "se-menu", role: "listbox" });
  const paint = () => {
    [...list.children].forEach((c, i) => c.classList.toggle("is-active", i === active));
    list.children[active]?.scrollIntoView({ block: "nearest" });
  };
  const set = (next) => {
    items = next;
    active = 0;
    list.replaceChildren(
      ...(items.length
        ? items.map((it, i) =>
            h(
              "button",
              {
                type: "button",
                class: `se-menu__item${it.danger ? " is-danger" : ""}`,
                role: "option",
                onmouseenter: () => {
                  active = i;
                  paint();
                },
                onclick: () => it.onPick(),
              },
              h("span", { class: "se-menu__label" }, it.label),
              it.sub && h("span", { class: "se-menu__sub" }, it.sub)
            )
          )
        : [h("p", { class: "se-menu__empty" }, empty)])
    );
    paint();
  };
  set(items);
  return {
    el: list,
    set,
    /** Returns true when the key was used. */
    key(ev) {
      if (!items.length) return false;
      if (ev.key === "ArrowDown") active = (active + 1) % items.length;
      else if (ev.key === "ArrowUp") active = (active - 1 + items.length) % items.length;
      else if (ev.key === "Enter") {
        items[active].onPick();
        return true;
      } else return false;
      paint();
      return true;
    },
  };
}

/* ---------- misc ---------- */

export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function shortTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  const sameDay = d.toDateString() === new Date().toDateString();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return sameDay ? hm : `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

/** Same clock as the save endpoint (UTC), so 发布于 never lands after 更新于. */
export function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}
