/**
 * Studio editor entry: loading, autosave (working copies), undo history,
 * keyboard / paste / drag handling, images, publish.
 *
 * Data flow: every edit mutates ctx.state (see model.js) → touch() schedules an
 * autosave to a working copy, a preflight run and a history snapshot. Only
 * "发布" writes into content/ (through the same /api/studio/save as before).
 */
import {
  h,
  toast,
  popover,
  closePopover,
  menuList,
  reveal,
  placeCaret,
  fillField,
  controlValue,
  setControlValue,
  isTextControl,
  isFieldEmpty,
  fileToDataUrl,
  shortTime,
  todayUtc,
} from "./ui.js";
import * as M from "./model.js";
import {
  renderCanvas,
  refreshLiveHeadings,
  addableSections,
  headingsFor,
  defaultStepsHeading,
} from "./canvas.js";
import { renderSidebar, renderChecks, refreshSidebarLive, collectChecks } from "./sidebar.js";
import { initLinks } from "./links.js";
import { openPicker } from "./picker.js";
import { categoryLabel, CATEGORIES } from "../lib/categories";

const API = "/api/studio";
const $ = (id) => document.getElementById(id);

const ctx = {
  state: null,
  meta: null,
  server: null,
  issues: [],
  els: {},
  act: {},
  /** A working copy exists on disk for this article. */
  hasCopy: false,
  copySavedAt: "",
  /** Edited since load. */
  changed: false,
  /** Edits not yet written to the working copy. */
  dirty: false,
  /** Publishing / leaving: stop autosaving. */
  frozen: false,
};

async function api(path, body, { signal } = {}) {
  const res = await fetch(
    `${API}${path}`,
    body === undefined
      ? { signal }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal,
        }
  );
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("写作台接口没有响应");
  }
}

/* ================= history (undo / redo) ================= */

const hist = { stack: [], index: -1, timer: 0 };
const snap = () => JSON.stringify(ctx.state);

function histReset() {
  window.clearTimeout(hist.timer);
  hist.stack = [snap()];
  hist.index = 0;
}

/** Record the current state as an undo step. Returns true if anything changed. */
function commit() {
  window.clearTimeout(hist.timer);
  if (!ctx.state) return false;
  const s = snap();
  if (s === hist.stack[hist.index]) return false;
  hist.stack.length = hist.index + 1;
  hist.stack.push(s);
  if (hist.stack.length > 120) hist.stack.shift();
  hist.index = hist.stack.length - 1;
  updateTop();
  return true;
}

function restore(next, prev) {
  const before = JSON.parse(prev);
  ctx.state = JSON.parse(next);
  renderAll();
  // Put the caret where the difference is, so the author sees what came back.
  const fields = [...ctx.els.canvas.querySelectorAll("[data-path]"), ...ctx.els.side.querySelectorAll("[data-path]")];
  const hit = fields.find((el) => {
    const p = el.dataset.path;
    if (p === "synonyms") return false;
    return String(M.getPath(ctx.state, p) ?? "") !== String(M.getPath(before, p) ?? "");
  });
  if (hit) {
    hit.scrollIntoView({ block: "nearest" });
    if (!(hit instanceof HTMLSelectElement)) placeCaret(hit, true);
  }
  touch({ history: false });
}

function undo() {
  commit();
  if (hist.index <= 0) return toast("没有可以撤销的操作");
  const prev = hist.stack[hist.index];
  hist.index -= 1;
  restore(hist.stack[hist.index], prev);
}

function redo() {
  if (commit()) return;
  if (hist.index >= hist.stack.length - 1) return toast("没有可以重做的操作");
  const prev = hist.stack[hist.index];
  hist.index += 1;
  restore(hist.stack[hist.index], prev);
}

/* ================= autosave (working copy) ================= */

let saveTimer = 0;
let saveChain = Promise.resolve();
let status = { kind: "idle", detail: "" };

function copyBody() {
  const d = ctx.state.doc;
  return {
    id: ctx.state.workId,
    baseKey: ctx.state.baseKey,
    title: d.h1 || d.title || "",
    locale: d.locale,
    template: d.template,
    state: ctx.state,
  };
}

function saveCopy() {
  window.clearTimeout(saveTimer);
  if (!ctx.state || !ctx.dirty || ctx.frozen) return saveChain;
  ctx.dirty = false;
  // Edited and then undone all the way back: nothing is pending any more, so
  // drop the working copy instead of keeping an identical one around.
  if (ctx.baseline && snap() === ctx.baseline) {
    const id = ctx.state.workId;
    saveChain = saveChain.then(async () => {
      try {
        if (ctx.hasCopy) await api("/workcopy-delete/", { id });
        ctx.hasCopy = false;
        if (!ctx.dirty) {
          ctx.changed = false;
          setStatus("idle");
        }
      } catch (err) {
        ctx.dirty = true;
        setStatus("error", err instanceof Error ? err.message : String(err));
      }
      showBanner();
      updateTop();
    });
    return saveChain;
  }
  const body = copyBody();
  setStatus("saving");
  saveChain = saveChain.then(async () => {
    try {
      const r = await api("/workcopy/", body);
      if (!r.ok) throw new Error((r.errors || []).join("；") || "未知错误");
      ctx.hasCopy = true;
      ctx.copySavedAt = r.savedAt;
      if (!ctx.state.baseKey) {
        // A new article becomes reachable by URL once its first copy exists.
        window.history.replaceState(null, "", `/studio/?draft=${encodeURIComponent(ctx.state.workId)}`);
      }
      if (!ctx.dirty) setStatus("saved");
    } catch (err) {
      ctx.dirty = true;
      setStatus("error", err instanceof Error ? err.message : String(err));
    }
    updateTop();
  });
  return saveChain;
}

/** Called after every edit. */
function touch({ structural = false, history = true } = {}) {
  ctx.changed = true;
  ctx.dirty = true;
  setStatus("pending");
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveCopy, 900);
  schedulePreflight();
  if (history) {
    if (structural) commit();
    else {
      window.clearTimeout(hist.timer);
      hist.timer = window.setTimeout(commit, 600);
    }
  }
  updateTop();
}

function setStatus(kind, detail = "") {
  status = { kind, detail };
  const el = ctx.els.status;
  if (!el || !ctx.state) return;
  const live = ctx.state.baseKey && ctx.state.baseState === "published";
  let text = "";
  if (kind === "pending" || kind === "saving") text = "正在暂存…";
  else if (kind === "saved") {
    text = `已自动暂存 ${shortTime(ctx.copySavedAt)}${live ? " · 线上版本未变" : ""}`;
  } else if (kind === "error") text = `暂存失败：${detail}（点击重试）`;
  else if (ctx.hasCopy) text = `上次暂存 ${shortTime(ctx.copySavedAt)}${live ? " · 尚未发布" : ""}`;
  else text = ctx.state.baseKey ? (live ? "与线上版本一致" : "草稿，尚未上线") : "开始写就会自动暂存";
  el.textContent = text;
  el.classList.toggle("is-error", kind === "error");
}

/* ================= rendering ================= */

function renderAll() {
  renderCanvas(ctx);
  renderSidebar(ctx);
  updateTop();
}

function rerenderCanvas(focus) {
  const scroller = ctx.els.scroller;
  const y = scroller.scrollTop;
  renderCanvas(ctx);
  scroller.scrollTop = y;
  if (focus) focusPath(focus);
}

function findField(path) {
  const sel = `[data-path="${CSS.escape(path)}"]`;
  return ctx.els.canvas.querySelector(sel) || ctx.els.side.querySelector(sel);
}

function focusPath(path, { atEnd = true } = {}) {
  const el = findField(path);
  if (!el) return false;
  placeCaret(el, atEnd);
  el.scrollIntoView({ block: "nearest" });
  return true;
}

function updateTop() {
  const s = ctx.state;
  if (!s) return;
  const d = s.doc;
  const live = Boolean(s.baseKey) && s.baseState === "published";
  const pending = ctx.hasCopy || ctx.changed;
  ctx.els.docTitle.textContent = d.h1?.trim() || d.title?.trim() || "未命名文章";
  const tag = ctx.els.docState;
  tag.textContent = live ? (pending ? "已发布 · 有未发布的修改" : "已发布") : s.baseKey ? "草稿" : "新文章";
  tag.className = `se-tag ${live ? (pending ? "is-warn" : "is-ok") : ""}`;
  ctx.els.publish.textContent = live ? "更新线上版本" : "发布";
  ctx.els.publish.disabled = live && !pending;
  ctx.els.publish.title = live && !pending ? "没有修改，线上已是最新" : "";
  ctx.els.undo.disabled = hist.index <= 0 && snap() === hist.stack[hist.index];
  ctx.els.redo.disabled = hist.index >= hist.stack.length - 1;
  const view = ctx.els.view;
  if (live) {
    const [loc, slug] = s.baseKey.split("/");
    view.href = M.docUrl(ctx.meta, loc, slug);
    view.hidden = false;
  } else view.hidden = true;
  document.title = `${ctx.els.docTitle.textContent} · 写作台`;
}

function showBanner() {
  const el = ctx.els.banner;
  const s = ctx.state;
  if (!ctx.hasCopy || !s.baseKey) {
    el.hidden = true;
    return;
  }
  const disk = (ctx.meta.documents || []).find((x) => x.key === s.baseKey);
  const diverged = disk && s.baseUpdatedAt && disk.updatedAt && disk.updatedAt !== s.baseUpdatedAt;
  el.replaceChildren(
    h(
      "span",
      null,
      s.baseState === "published"
        ? `这是你还没发布的修改（暂存于 ${shortTime(ctx.copySavedAt)}），线上文章没有变。`
        : `这是上次暂存的内容（${shortTime(ctx.copySavedAt)}）。`,
      diverged ? " 注意：这篇文章的已保存版本在你开始修改之后又变过，发布会覆盖那次改动。" : ""
    ),
    h("button", { type: "button", class: "se-mini", "data-act": "discard" }, "放弃这些修改")
  );
  el.hidden = false;
}

/* ================= preflight ================= */

let preTimer = 0;
let preSeq = 0;

function schedulePreflight() {
  window.clearTimeout(preTimer);
  preTimer = window.setTimeout(runPreflight, 450);
}

async function runPreflight() {
  window.clearTimeout(preTimer);
  if (!ctx.state) return;
  const seq = ++preSeq;
  // Always check against what publishing would write.
  const payload = M.toPayload(ctx.state, { targetState: "published", today: todayUtc() });
  ctx.issues = M.findIssues(ctx.state, ctx.meta);
  try {
    const res = await api("/validate/", payload);
    if (seq !== preSeq) return;
    ctx.server = res;
  } catch {
    if (seq !== preSeq) return;
  }
  renderChecks(ctx);
}

function blockingChecks() {
  return collectChecks(ctx).filter((r) => !r.pass && r.level === "error");
}

/* ================= navigation inside the editor ================= */

function firstFieldOfSection(type) {
  const sec = ctx.els.canvas.querySelector(`[data-sec="${type}"]`);
  if (!sec) return null;
  const fields = [...sec.querySelectorAll(".se-f, select[data-path]")];
  return fields.find((f) => (isTextControl(f) ? !f.value : isFieldEmpty(f)) && !f.classList.contains("se-f--default")) || fields[0] || sec;
}

function goto(target) {
  if (!target) return;
  if (target === "tip:links") {
    return toast("输入 [[ 或 @ 搜索站内文，或选中文字按 Ctrl+K；也可看右侧「建议内链」", {
      ms: 7000,
    });
  }
  if (target === "cover") {
    const el = ctx.els.canvas.querySelector(".se-fig--cover, .se-slot");
    return reveal(el);
  }
  if (target.startsWith("panel:")) {
    const el = ctx.els.side.querySelector(`[data-panel="${target.slice(6)}"]`);
    if (el) {
      el.open = true;
      reveal(el, { focus: false });
    }
    return;
  }
  if (target.startsWith("sec:")) {
    const type = target.slice(4);
    if (!M.getBlock(ctx.state.doc, type)) return addSection(type);
    return reveal(firstFieldOfSection(type));
  }
  let el = findField(target);
  if (!el && target.startsWith("b.")) {
    M.ensureBlock(ctx.state.doc, target.split(".")[1]);
    rerenderCanvas();
    el = findField(target);
  }
  reveal(el);
}

/* ================= structural edits ================= */

function addSection(type) {
  commit();
  M.ensureBlock(ctx.state.doc, type);
  touch({ structural: true });
  rerenderCanvas();
  reveal(firstFieldOfSection(type));
}

function removeSection(type) {
  const block = M.getBlock(ctx.state.doc, type);
  if (!block) return;
  commit();
  M.removeBlock(ctx.state.doc, type);
  touch({ structural: true });
  rerenderCanvas();
  const hadContent = M.cleanBlocks({ template: "", blocks: [block] }).length > 0;
  if (hadContent) {
    toast(`已移除「${M.BLOCK_NAMES[type] || type}」`, { action: "撤销", onAction: undo });
  }
}

function firstFieldPath(type, itemPath) {
  const f = M.itemFields(type)[0];
  return f ? `${itemPath}.${f}` : itemPath;
}

function insertItem(listPath, index, item) {
  const type = listPath.split(".")[1];
  commit();
  M.ensureBlock(ctx.state.doc, type);
  let list = M.getPath(ctx.state, listPath);
  if (!Array.isArray(list)) {
    M.setPath(ctx.state, listPath, []);
    list = M.getPath(ctx.state, listPath);
  }
  const at = index == null ? list.length : Math.min(index, list.length);
  list.splice(at, 0, item ?? M.emptyItem(type));
  touch({ structural: true });
  rerenderCanvas(firstFieldPath(type, `${listPath}.${at}`));
}

function removeItem(itemPath, { focus = "prev" } = {}) {
  const it = M.parseItemPath(itemPath);
  if (!it) return;
  const list = M.getPath(ctx.state, it.listPath);
  if (!Array.isArray(list)) return;
  commit();
  const [removed] = list.splice(it.index, 1);
  touch({ structural: true });
  rerenderCanvas();
  if (!M.isItemEmpty(it.type, removed)) {
    toast("已删除这一条", { action: "撤销", onAction: undo });
  }
  if (!list.length) return;
  const to = focus === "prev" ? Math.max(0, it.index - 1) : Math.min(it.index, list.length - 1);
  const fields = M.itemFields(it.type);
  const prop = focus === "prev" && it.index > 0 ? fields[fields.length - 1] : fields[0];
  focusPath(prop ? `${it.listPath}.${to}.${prop}` : `${it.listPath}.${to}`);
}

function moveItem(itemPath, toIndex, focusProp) {
  const it = M.parseItemPath(itemPath);
  if (!it) return;
  const list = M.getPath(ctx.state, it.listPath);
  if (!Array.isArray(list)) return;
  const to = Math.max(0, Math.min(toIndex, list.length - 1));
  if (to === it.index) return;
  commit();
  const [item] = list.splice(it.index, 1);
  list.splice(to, 0, item);
  touch({ structural: true });
  const prop = focusProp ?? M.itemFields(it.type)[0];
  rerenderCanvas(prop ? `${it.listPath}.${to}.${prop}` : `${it.listPath}.${to}`);
}

function switchTemplate(tpl) {
  if (!M.TEMPLATES[tpl]) return;
  commit();
  ctx.state.doc.template = tpl;
  ctx.state.intent.type = tpl;
  for (const t of M.TEMPLATES[tpl].required) M.ensureBlock(ctx.state.doc, t);
  touch({ structural: true });
  renderAll();
}

/* ================= field edits ================= */

/** Other controls showing the same value (canvas ↔ side panel). */
function mirror(path, source) {
  const sel = `[data-path="${CSS.escape(path)}"]`;
  document.querySelectorAll(sel).forEach((el) => {
    if (el === source || el === document.activeElement) return;
    setControlValue(el, M.getPath(ctx.state, path));
  });
}

function fieldEdited(el) {
  const path = el.dataset.path;
  if (!path || !ctx.state) return;
  const value = controlValue(el);
  // Browsers leave a stray <br> in an emptied field; clear it so the hint shows again.
  if (!isTextControl(el) && value === "" && el.firstChild) el.replaceChildren();
  applyChange(path, value, el);
}

function applyChange(path, value, source) {
  const s = ctx.state;
  const d = s.doc;
  let structural = false;

  if (path === "synonyms") {
    s.intent.synonymCluster = String(value)
      .split(/[\n,，]/)
      .map((x) => x.trim())
      .filter(Boolean);
  } else if (path === "doc.template") {
    return switchTemplate(value);
  } else if (path === "attachToHub") {
    s.attachToHub = Boolean(value);
    if (s.attachToHub && !s.intent.hubId) {
      s.intent.hubId = M.defaultHubId(ctx.meta, d.category, d.locale);
    }
    structural = true;
  } else {
    M.setPath(s, path, value);
  }

  if (path === "doc.h1" && s.titleSynced) {
    d.title = value;
    mirror("doc.title", source);
  }
  if (path === "doc.title") s.titleSynced = false;
  if (path === "doc.slug") {
    s.slugTouched = true;
    const catalog = ctx.meta?.funnel?.roles?.[String(d.slug || "").trim()];
    if (catalog && !String(d.funnelRole || "").trim()) {
      d.funnelRole = catalog;
      mirror("doc.funnelRole", source);
      structural = true;
    }
  }
  if (path === "doc.funnelRole") {
    if (value === "conversion") s.showRegisterNudge = false;
    structural = true;
  }
  if (path === "showRegisterNudge") structural = true;
  if (path === "doc.category") {
    const kind = ctx.els.canvas.querySelector(".se-kind");
    if (kind) kind.textContent = categoryLabel(d.category, d.locale);
  }
  if (path === "doc.locale") {
    localStorage.setItem("se:locale", d.locale);
    structural = true;
    renderAll();
  }
  if (path.startsWith("b.comparison.option")) refreshLiveHeadings(ctx);

  const mapDoc = /^b\.map\.items\.(\d+)\.documentId$/.exec(path);
  if (mapDoc) {
    const item = M.getPath(s, `b.map.items.${mapDoc[1]}`);
    const target = (ctx.meta.documents || []).find((x) => x.id === value);
    if (target && !String(item.label || "").trim()) {
      item.label = target.h1 || target.slug;
      mirror(`b.map.items.${mapDoc[1]}.label`, source);
    }
    structural = true;
  }

  mirror(path, source);
  refreshSidebarLive(ctx);
  touch({ structural });
  // The "no hub page in this language" note depends on these two.
  // Funnel role rewrites the contract tip panel.
  if (
    path === "attachToHub" ||
    path === "intent.hubId" ||
    path === "doc.funnelRole" ||
    path === "showRegisterNudge" ||
    path === "doc.slug"
  ) {
    renderSidebar(ctx);
  }
}

/* ================= images ================= */

async function uploadImages(files, kind) {
  const d = ctx.state.doc;
  if (!M.isValidSlug(d.slug)) {
    toast("先填好「网址段」，图片会按它来存放", { kind: "error" });
    goto("doc.slug");
    return [];
  }
  const done = toast(`正在上传 ${files.length} 张图片…`, { ms: 120000 });
  const out = [];
  try {
    for (const file of files) {
      const r = await api("/upload/", {
        editor: true,
        locale: d.locale,
        slug: d.slug,
        kind,
        dataBase64: await fileToDataUrl(file),
      });
      if (r.ok) out.push(r.image);
      else toast(`图片上传失败：${(r.errors || []).join("；") || r.error || "未知错误"}`, { kind: "error" });
    }
  } catch (err) {
    toast(`图片上传失败：${err instanceof Error ? err.message : err}`, { kind: "error" });
  } finally {
    done();
  }
  return out;
}

async function addStepImages(itemPath, files) {
  const before = M.getPath(ctx.state, itemPath);
  if (!before) return;
  const images = await uploadImages(files, "img");
  if (!images.length) return;
  // The list may have changed while uploading: prefer the same step object.
  const it = M.parseItemPath(itemPath);
  const list = M.getPath(ctx.state, it.listPath) || [];
  const index = list.includes(before) ? list.indexOf(before) : Math.min(it.index, list.length - 1);
  const step = list[index];
  if (!step) return;
  commit();
  const imgs = M.ensureStepImages(step);
  const first = imgs.length;
  imgs.push(...images);
  touch({ structural: true });
  rerenderCanvas(`${it.listPath}.${index}.images.${first}.alt`);
  toast(images.length > 1 ? `已加入 ${images.length} 张图片，请给每张写一句描述` : "图片已加入，请写一句描述");
}

async function setCover(file) {
  const [image] = await uploadImages([file], "cover");
  if (!image) return;
  commit();
  ctx.state.doc.cover = image;
  touch({ structural: true });
  renderAll();
  focusPath("doc.cover.alt");
}

function removeImage(path) {
  const m = /^(b\.steps\.items\.\d+)\.(?:images\.(\d+)|image)$/.exec(path);
  if (!m) return;
  const step = M.getPath(ctx.state, m[1]);
  if (!step) return;
  commit();
  M.ensureStepImages(step).splice(Number(m[2] || 0), 1);
  touch({ structural: true });
  rerenderCanvas();
  toast("已移除图片", { action: "撤销", onAction: undo });
}

function moveImage(fromPath, toItemPath) {
  const m = /^(b\.steps\.items\.\d+)\.(?:images\.(\d+)|image)$/.exec(fromPath);
  if (!m || m[1] === toItemPath) return;
  const from = M.getPath(ctx.state, m[1]);
  const to = M.getPath(ctx.state, toItemPath);
  if (!from || !to) return;
  commit();
  const [img] = M.ensureStepImages(from).splice(Number(m[2] || 0), 1);
  M.ensureStepImages(to).push(img);
  touch({ structural: true });
  rerenderCanvas();
}

let fileTarget = null;
function pickFiles(target, multiple) {
  fileTarget = target;
  const input = ctx.els.file;
  input.multiple = multiple;
  input.value = "";
  input.click();
}

/* ================= related reading ================= */

function addRelation(anchor) {
  const d = ctx.state.doc;
  const taken = new Set((d.relations || []).map((r) => r.toDocumentId));
  const input = h("input", { type: "text", class: "se-input", placeholder: "搜索要推荐的文章" });
  const itemsFor = (q) =>
    M.searchDocs(ctx.meta, q, d.locale, { excludeKey: ctx.state.baseKey })
      .filter((x) => x.locale === d.locale && x.id !== d.id && !taken.has(x.id))
      .slice(0, 12)
      .map((x) => ({
        label: x.h1 || x.slug,
        sub: `${M.TEMPLATES[x.template]?.label || x.template}${x.state === "published" ? "" : " · 未发布"}`,
        onPick: () => {
          closePopover();
          commit();
          if (!Array.isArray(d.relations)) d.relations = [];
          d.relations.push({ toDocumentId: x.id, type: "related" });
          touch({ structural: true });
          rerenderCanvas();
          reveal(ctx.els.canvas.querySelector('[data-sec="related"]'), { focus: false });
        },
      }));
  const list = menuList(itemsFor(""), { empty: "没有可加的文章（同语言、且还没加过）" });
  input.addEventListener("input", () => list.set(itemsFor(input.value)));
  input.addEventListener("keydown", (ev) => {
    if (!ev.isComposing && list.key(ev)) ev.preventDefault();
  });
  popover(anchor.getBoundingClientRect(), h("div", { class: "se-linkpop" }, input, list.el));
  input.focus();
}

/* ================= AI helpers ================= */

const AI_KEY_HELP =
  "还没配置 AI 密钥：把项目里的 .env.example 复制为 .env，填入 OPENAI_API_KEY，再重启开发服务器。";

function assist(text, isError = false) {
  const el = ctx.els.side.querySelector('[data-live="assist"]');
  if (el) {
    el.textContent = text;
    el.classList.toggle("is-error", isError);
  }
}

/** Blocks the editor while the model works. "取消" (or Esc) abandons the request. */
function busy(message) {
  const ctrl = new AbortController();
  const label = h("p", { class: "se-busy__text" }, message);
  const dialog = h(
    "dialog",
    { class: "se-busy" },
    h("span", { class: "se-busy__spin", "aria-hidden": "true" }),
    label,
    h("button", { type: "button", class: "se-mini", onclick: () => ctrl.abort() }, "取消")
  );
  dialog.addEventListener("cancel", (ev) => {
    ev.preventDefault();
    ctrl.abort();
  });
  document.body.append(dialog);
  dialog.showModal();
  return {
    signal: ctrl.signal,
    set: (text) => (label.textContent = text),
    close: () => {
      if (dialog.open) dialog.close();
      dialog.remove();
    },
  };
}

const apiErrors = (r) => (r?.errors || [r?.error || "未知错误"]).join("；");

async function expandSynonyms() {
  const s = ctx.state;
  const phrase = s.intent.canonicalPhrase?.trim();
  if (!phrase) {
    toast("先填「读者会怎么搜」");
    return goto("intent.canonicalPhrase");
  }
  assist("正在联网查找近义问法…");
  try {
    const r = await api("/expand/", { phrase, locale: s.doc.locale });
    if (!r.ok) return assist(apiErrors(r), true);
    commit();
    const before = s.intent.synonymCluster?.length || 0;
    s.intent.synonymCluster = [...new Set([...(s.intent.synonymCluster || []), ...(r.synonyms || [])])];
    touch({ structural: true });
    renderSidebar(ctx);
    assist(`新增 ${s.intent.synonymCluster.length - before} 条，请删掉跑题的。`);
  } catch (err) {
    assist(String(err instanceof Error ? err.message : err), true);
  }
}

/** Ask for a full draft of the current article and put it into the editor. */
async function requestDraft(wait) {
  const s = ctx.state;
  const d = s.doc;
  const r = await api(
    "/draft/",
    {
      phrase: s.intent.canonicalPhrase.trim(),
      template: d.template,
      locale: d.locale,
      successCriteria: s.intent.successCriteria?.trim() || "",
      riskLevel: s.intent.riskLevel || "medium",
      category: d.category || "basics",
      synonyms: s.intent.synonymCluster || [],
      docId: d.id || "",
      // A saved article keeps its address; a new one only if the author typed it.
      slug: s.baseKey || s.slugTouched ? d.slug.trim() : "",
      intentId: s.intent.id || "",
    },
    { signal: wait.signal }
  );
  if (!r.ok) throw new Error(apiErrors(r));
  commit();
  M.applyArticle(s, r);
  touch({ structural: true });
  renderAll();
  return r;
}

function draftSummary(r) {
  const parts = [`草稿已填入（${r.model}）`];
  if (r.report.rounds) parts.push(`没过自检的地方重写了 ${r.report.rounds} 次`);
  parts.push(
    r.report.errors.length
      ? `还有 ${r.report.errors.length} 项必须处理，见右侧「发布自检」`
      : "已通过发布自检"
  );
  if (r.verify.length) parts.push(`${r.verify.length} 处事实等你核对`);
  if (r.report.revisionError) parts.push(`重写没成功（${r.report.revisionError}）`);
  return `${parts.join("，")}。`;
}

function draftDone(r) {
  const text = draftSummary(r);
  assist(`${text}按 Ctrl+Z 可以撤销整次起草。`);
  toast(text, { kind: r.report.errors.length ? "info" : "ok", ms: 9000, action: "撤销", onAction: undo });
  ctx.els.scroller.scrollTop = 0;
}

function draftFailed(wait, err) {
  wait.close();
  if (wait.signal.aborted) return assist("已取消，正文没有改动。");
  const message = err instanceof Error ? err.message : String(err);
  assist(message, true);
  toast(`AI 起草没成功：${message}`, { kind: "error", ms: 12000 });
}

/** "AI 起草全文": the page type is already chosen in the side panel. */
async function aiDraft() {
  const s = ctx.state;
  if (!s.intent.canonicalPhrase?.trim()) {
    toast("先填「读者会怎么搜」，AI 要按它来起草");
    return goto("intent.canonicalPhrase");
  }
  if (!(ctx.meta.aiTemplates || []).includes(s.doc.template)) {
    return assist("这种页面类型不支持 AI 起草。", true);
  }
  if (!ctx.meta.llmConfigured) return assist(AI_KEY_HELP, true);
  const hasBody = M.cleanBlocks(s.doc).some((b) =>
    b.type === "answer" ? b.text : (b[M.listKey(b.type)] || []).length
  );
  if (hasBody && !window.confirm("AI 起草会替换正文里已经写的内容，包括步骤里的图片（之后可以按 Ctrl+Z 撤销）。继续吗？")) return;
  const wait = busy("AI 正在起草全文并做发布自检，通常需要半分钟到一分钟…");
  try {
    const r = await requestDraft(wait);
    wait.close();
    draftDone(r);
  } catch (err) {
    draftFailed(wait, err);
  }
}

/** The site already has an article for this question: where does the author want to go? */
function askCovered(covered, exact) {
  return new Promise((resolve) => {
    let answer = "cancel";
    const pick = (value) => () => {
      answer = value;
      dialog.close();
    };
    const dialog = h(
      "dialog",
      { class: "se-ask" },
      h("h2", null, "站内已经有文章回答这个问题"),
      h(
        "p",
        null,
        h("strong", null, `《${covered.h1}》`),
        ` /${covered.key}/`,
        covered.state !== "published" ? "（草稿）" : ""
      ),
      h(
        "p",
        { class: "se-row__hint" },
        covered.reason ? `${covered.reason}。` : "",
        exact
          ? "同一个问题写两页，两页会互相抢排名，发布自检也不会放行。"
          : "这是 AI 的判断。如果确实是同一个问题，改那一篇比新写一篇好；如果你确定两者不同，可以继续新建。"
      ),
      h(
        "div",
        { class: "se-btnrow" },
        h("button", { type: "button", class: "se-mini se-mini--primary", onclick: pick("open") }, "去改那一篇"),
        !exact && h("button", { type: "button", class: "se-mini", onclick: pick("new") }, "仍然新建一篇"),
        h("button", { type: "button", class: "se-mini", onclick: pick("cancel") }, "取消")
      )
    );
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(answer);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

/**
 * Start from nothing but a search question: let the model pick the page type,
 * make sure the site does not answer it already, then draft and self-check.
 */
async function aiStart() {
  const s = ctx.state;
  const phrase = s.intent.canonicalPhrase.trim();
  if (!ctx.meta.llmConfigured) {
    assist(AI_KEY_HELP, true);
    return toast(AI_KEY_HELP, { kind: "error", ms: 12000 });
  }
  let wait = busy("正在判断这个问题该写成哪一类文章…");
  try {
    const p = await api(
      "/plan/",
      {
        phrase,
        locale: s.doc.locale,
        categories: CATEGORIES.map((c) => ({ id: c.id, label: `${c.labelZh}：${c.descZh}` })),
      },
      { signal: wait.signal }
    );
    if (!p.ok) throw new Error(apiErrors(p));
    const plan = p.plan;

    if (plan.coveredBy) {
      wait.close();
      // exact=true → only "去改那一篇"（一字不差）；近义/相似仍可「仍然新建」但必须点确认。
      const choice = await askCovered(plan.coveredBy, plan.exact === true);
      if (choice === "open") return go(`/studio/?doc=${encodeURIComponent(plan.coveredBy.key)}`);
      if (choice !== "new") return assist("没有起草。你可以换一个问题，或手动写这一篇。");
      wait = busy("正在起草…");
    }

    commit();
    s.doc.template = plan.template;
    s.intent.type = plan.template;
    s.doc.blocks = M.TEMPLATES[plan.template].starter.map((t) => M.emptyBlock(t));
    s.intent.riskLevel = plan.riskLevel;
    s.doc.category = plan.category;
    if (plan.successCriteria) s.intent.successCriteria = plan.successCriteria;
    touch({ structural: true });
    renderAll();

    wait.set(
      `定为「${M.TEMPLATES[plan.template].label}」。AI 正在起草全文并做发布自检，通常需要半分钟到一分钟…`
    );
    const r = await requestDraft(wait);
    wait.close();
    draftDone(r);
  } catch (err) {
    draftFailed(wait, err);
  }
}

/* ================= JSON view ================= */

function openJson() {
  const payload = M.toPayload(ctx.state, {});
  const area = h(
    "textarea",
    { class: "se-input se-json", spellcheck: "false" },
    JSON.stringify(payload.document, null, 2)
  );
  const msg = h("p", { class: "se-row__hint" }, "这是发布时会写入的文章内容。可以直接改，点「应用」后回到编辑器。");
  const dialog = h(
    "dialog",
    { class: "se-picker se-jsondlg" },
    h(
      "div",
      { class: "se-picker__head" },
      h("h2", null, "文章 JSON"),
      h(
        "span",
        { class: "se-btnrow" },
        h(
          "button",
          {
            type: "button",
            class: "se-mini",
            onclick: async () => {
              await navigator.clipboard.writeText(area.value);
              toast("已复制");
            },
          },
          "复制"
        ),
        h(
          "button",
          {
            type: "button",
            class: "se-mini",
            onclick: () => {
              let next;
              try {
                next = JSON.parse(area.value);
              } catch (err) {
                msg.textContent = `JSON 格式有误：${err.message}`;
                msg.classList.add("is-error");
                return;
              }
              if (!next || typeof next !== "object" || !Array.isArray(next.blocks)) {
                msg.textContent = "需要是一个包含 blocks 数组的对象。";
                msg.classList.add("is-error");
                return;
              }
              commit();
              const old = ctx.state.doc;
              ctx.state.doc = {
                ...next,
                locale: old.locale,
                ...(old.intentId ? { intentId: old.intentId } : {}),
                ...(old.updatedAt ? { updatedAt: old.updatedAt } : {}),
                relations: Array.isArray(next.relations) ? next.relations : [],
              };
              ctx.state.titleSynced = false;
              touch({ structural: true });
              renderAll();
              dialog.close();
              toast("已应用 JSON 的修改", { action: "撤销", onAction: undo });
            },
          },
          "应用"
        ),
        h("button", { type: "button", class: "se-mini", onclick: () => dialog.close() }, "关闭")
      )
    ),
    msg,
    area
  );
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

/* ================= publish ================= */

async function publish(target) {
  const s = ctx.state;
  if (!s || ctx.frozen) return;
  commit();
  await runPreflight();
  const errors = blockingChecks();
  if (errors.length) {
    const panel = ctx.els.side.querySelector('[data-panel="checks"]');
    if (panel) panel.open = true;
    toast(`还有 ${errors.length} 项必须先处理：${errors[0].label}`, { kind: "error" });
    const withTarget = errors.find((e) => e.target);
    if (withTarget) goto(withTarget.target);
    return;
  }
  if (!ctx.server?.ok) {
    return toast(`无法发布：${(ctx.server?.errors || ["检查没有通过"]).join("；")}`, { kind: "error" });
  }
  const wasLive = s.baseKey && s.baseState === "published";
  if (target === "draft" && wasLive) {
    if (!window.confirm("存为草稿会让这篇文章从网站上下线（网址将打不开）。确定吗？")) return;
  }
  const slugChanged = wasLive && s.baseKey !== `${s.doc.locale}/${s.doc.slug.trim()}`;
  if (slugChanged && target === "published") {
    if (!window.confirm(`网址段改了，旧网址 /${s.baseKey}/ 发布后会失效。确定继续吗？`)) return;
  }

  ctx.frozen = true;
  window.clearTimeout(saveTimer);
  ctx.els.publish.disabled = true;
  ctx.els.publish.textContent = "正在发布…";
  await saveChain;

  const payload = M.toPayload(s, { targetState: target, today: todayUtc() });
  payload.workcopyId = s.workId;
  const key = `${payload.document.locale}/${payload.document.slug}`;
  // Saving touches content files, and the dev server answers that by reloading
  // every open page — possibly before the response below is handled. Leave a
  // note so whichever load comes next knows where to go.
  sessionStorage.setItem("se:publishing", JSON.stringify({ workId: s.workId, key, target, t: Date.now() }));
  let res;
  try {
    res = await api("/save/", payload);
  } catch (err) {
    res = { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
  }
  if (!res.ok) {
    sessionStorage.removeItem("se:publishing");
    ctx.frozen = false;
    ctx.dirty = true;
    updateTop();
    saveCopy();
    return toast(`发布失败：${(res.errors || [res.error || "未知错误"]).join("；")}`, { kind: "error", ms: 12000 });
  }
  // Point the address at the saved article right away (synchronously): any
  // reload from here on — ours or the dev server's — opens the right thing.
  window.history.replaceState(null, "", `/studio/?doc=${encodeURIComponent(key)}`);
  sessionStorage.removeItem("se:publishing");
  flashAfterReload(target, res.url, res.hubAttach, res.funnelSync);
  window.location.reload();
}

function flashAfterReload(target, url, hubAttach, funnelSync) {
  const hub = hubAttach?.attached
    ? "，已挂到主题页"
    : hubAttach?.reason === "hub missing"
      ? "（没有挂到主题页：这个语言下还没有对应的主题页）"
      : "";
  const funnel = funnelSync?.updated ? "，已同步 funnel-roles.json" : "";
  sessionStorage.setItem(
    "se:flash",
    JSON.stringify({
      t: Date.now(),
      message: target === "draft" ? "已存为草稿（没有上线）" : `已发布${hub}${funnel}`,
      url: target === "draft" ? "" : url,
    })
  );
}

async function discard() {
  const s = ctx.state;
  if (!ctx.hasCopy) return;
  const msg = s.baseKey
    ? "放弃这些还没发布的修改，回到已保存的版本？放弃后无法恢复。"
    : "删除这份还没发布的草稿？删除后无法恢复。";
  if (!window.confirm(msg)) return;
  ctx.frozen = true;
  window.clearTimeout(saveTimer);
  await saveChain;
  await api("/workcopy-delete/", { id: s.workId });
  window.location.replace(s.baseKey ? `/studio/?doc=${encodeURIComponent(s.baseKey)}` : "/studio/");
}

/** Leave for another Studio URL once pending edits are stored. */
async function go(url) {
  commit();
  await saveCopy();
  window.location.href = url;
}

/* ================= keyboard ================= */

let activeMenu = null;

function openInsertMenu(el) {
  const s = ctx.state;
  const it = M.parseItemPath(el.dataset.path || "");
  const H = headingsFor(s);
  const names = {
    map: H.map,
    comparison: "对比表",
    facts: H.facts,
    steps: defaultStepsHeading(s.doc),
    boundaries: H.boundaries,
    faq: H.faq,
  };
  const pick = (fn) => () => {
    closePopover();
    fn();
  };
  const items = [];
  if (it) {
    items.push({ label: "在下面加一条", sub: "Enter", onPick: pick(() => insertItem(it.listPath, it.index + 1)) });
    if (it.type === "facts") {
      const row = M.getPath(s, it.itemPath);
      if (row && !("note" in row)) {
        items.push({
          label: "给这条要点加补充说明",
          onPick: pick(() => {
            commit();
            M.setPath(ctx.state, `${it.itemPath}.note`, "");
            touch({ structural: true });
            rerenderCanvas(`${it.itemPath}.note`);
          }),
        });
      }
    }
    if (it.type === "steps") {
      items.push({ label: "给这一步加图片", onPick: pick(() => pickFiles({ step: it.itemPath }, true)) });
    }
  }
  for (const t of addableSections(s.doc)) {
    items.push({ label: `添加区块：${names[t]}`, onPick: pick(() => addSection(t)) });
  }
  if (!s.doc.cover?.src) {
    items.push({ label: "添加封面图", onPick: pick(() => pickFiles({ cover: true }, false)) });
  }
  if (!(s.doc.relations || []).some((r) => r.type !== "parent_hub")) {
    items.push({
      label: `添加区块：${H.related}`,
      onPick: pick(() => addRelation(ctx.els.canvas.querySelector(".se-insert") || el)),
    });
  }
  if (!items.length) return false;
  const list = menuList(items);
  popover(el.getBoundingClientRect(), list.el, {
    cls: "se-pop--menu",
    onClose: () => {
      activeMenu = null;
    },
  });
  activeMenu = list;
  return true;
}

function onCanvasKeydown(ev) {
  if (ev.isComposing || ev.keyCode === 229) return;
  if (activeMenu) {
    if (activeMenu.key(ev)) return ev.preventDefault();
    if (ev.key !== "Escape") closePopover();
  }
  const el = ev.target.closest?.(".se-f");
  const mod = ev.ctrlKey || ev.metaKey;

  if (mod && ev.key.toLowerCase() === "k") {
    ev.preventDefault();
    return ctx.links.linkSelection();
  }
  if (mod && ev.key.toLowerCase() === "b") {
    ev.preventDefault();
    return ctx.links.boldSelection();
  }
  if (!el) {
    // Enter in an image description moves on instead of doing nothing.
    if (ev.key === "Enter" && ev.target.matches?.("input.se-alt")) {
      ev.preventDefault();
      ev.target.blur();
    }
    return;
  }
  const path = el.dataset.path || "";
  const it = M.parseItemPath(path);

  if (ev.key === "Enter") {
    ev.preventDefault();
    if (!it) {
      // Title / answer / verdict: go to the next text.
      const all = [...ctx.els.canvas.querySelectorAll(".se-f")];
      const next = all[all.indexOf(el) + 1];
      if (next) placeCaret(next, true);
      return;
    }
    const fields = M.itemFields(it.type);
    const at = fields.indexOf(it.prop);
    if (at >= 0 && at < fields.length - 1) {
      return void focusPath(`${it.itemPath}.${fields[at + 1]}`);
    }
    if (at === -1 && it.prop) {
      // note / caption etc.
      return;
    }
    const list = M.getPath(ctx.state, it.listPath) || [];
    // Do not stack empty rows: an untouched last row just stays.
    if (M.isItemEmpty(it.type, list[it.index]) && it.index === list.length - 1) return;
    return insertItem(it.listPath, it.index + 1);
  }

  if (ev.key === "Backspace" && it && isFieldEmpty(el)) {
    if (it.type === "facts" && it.prop === "note") {
      ev.preventDefault();
      commit();
      const row = M.getPath(ctx.state, it.itemPath);
      if (row && typeof row === "object") delete row.note;
      touch({ structural: true });
      rerenderCanvas(`${it.itemPath}.value`);
      return;
    }
    const list = M.getPath(ctx.state, it.listPath) || [];
    if (M.isItemEmpty(it.type, list[it.index])) {
      ev.preventDefault();
      return removeItem(it.itemPath, { focus: "prev" });
    }
    // Empty field of a row that still has content: step back to the previous field.
    const fields = M.itemFields(it.type);
    const at = fields.indexOf(it.prop);
    if (at > 0) {
      ev.preventDefault();
      return void focusPath(`${it.itemPath}.${fields[at - 1]}`);
    }
  }

  if (ev.altKey && it && (ev.key === "ArrowUp" || ev.key === "ArrowDown")) {
    ev.preventDefault();
    return moveItem(it.itemPath, it.index + (ev.key === "ArrowUp" ? -1 : 1), it.prop);
  }

  if (ev.key === "/" && !mod && isFieldEmpty(el)) {
    if (openInsertMenu(el)) ev.preventDefault();
  }
}

function onGlobalKeydown(ev) {
  if (!ctx.state || ev.isComposing) return;
  const mod = ev.ctrlKey || ev.metaKey;
  if (!mod) return;
  const key = ev.key.toLowerCase();
  const inOverlay = ev.target.closest?.(".se-pop, dialog");
  if (key === "s") {
    ev.preventDefault();
    commit();
    if (ctx.dirty) saveCopy().then(() => status.kind === "saved" && toast("已暂存"));
    else toast(ctx.hasCopy ? "已暂存，没有新的修改" : "还没有修改");
    return;
  }
  if (inOverlay) return;
  if (key === "z" && !ev.shiftKey) {
    ev.preventDefault();
    undo();
  } else if (key === "y" || (key === "z" && ev.shiftKey)) {
    ev.preventDefault();
    redo();
  }
}

/* ================= paste ================= */

function pasteText(el, text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return;
  const it = M.parseItemPath(el.dataset.path || "");
  const firstField = it && (it.prop === "" || it.prop === M.itemFields(it.type)[0]);
  // Several lines pasted into an empty row become one row each.
  if (it && firstField && it.type !== "map" && lines.length > 1 && isFieldEmpty(el)) {
    const items = lines.map((l) => M.itemFromLine(it.type, l)).filter((x) => x != null);
    const list = M.getPath(ctx.state, it.listPath);
    if (items.length > 1 && Array.isArray(list)) {
      commit();
      if (it.type === "boundaries") list.splice(it.index, 1, ...items);
      else {
        const { order: _order, ...firstValues } = items[0];
        Object.assign(list[it.index], firstValues);
        list.splice(it.index + 1, 0, ...items.slice(1));
      }
      touch({ structural: true });
      const last = it.index + items.length - 1;
      rerenderCanvas(firstFieldPath(it.type, `${it.listPath}.${last}`));
      toast(`已按行拆成 ${items.length} 条`, { action: "撤销", onAction: undo });
      return;
    }
  }
  document.execCommand("insertText", false, lines.join(" "));
}

function onPaste(ev) {
  if (!ctx.state) return;
  const t = ev.target instanceof Element ? ev.target : null;
  if (t?.closest(".se-pop, dialog")) return;
  const files = [...(ev.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
  if (files.length) {
    ev.preventDefault();
    const stepEl = t?.closest('[data-item^="b.steps.items."]');
    if (stepEl) return void addStepImages(stepEl.dataset.item, files);
    if (t?.closest('[data-drop="cover"], .se-fig--cover')) return void setCover(files[0]);
    if (!M.getBlock(ctx.state.doc, "steps") && !ctx.state.doc.cover?.src) return void setCover(files[0]);
    return void toast(
      M.getBlock(ctx.state.doc, "steps")
        ? "先点进要配图的那一步，再粘贴；封面请先点一下封面位置"
        : "这类页面只有封面能放图：先点一下封面位置再粘贴"
    );
  }
  const el = t?.closest(".se-f");
  if (!el) return; // side panel inputs paste normally
  ev.preventDefault();
  pasteText(el, ev.clipboardData?.getData("text/plain") || "");
}

/* ================= drag & drop ================= */

let drag = null;

function clearDropMarks() {
  ctx.els.canvas
    .querySelectorAll(".se-drop-before, .se-drop-after, .se-drop-into, .se-dragging")
    .forEach((el) => el.classList.remove("se-drop-before", "se-drop-after", "se-drop-into", "se-dragging"));
}

function onDragStart(ev) {
  const origin = ev.target instanceof Element ? ev.target : ev.target.parentElement;
  const grip = origin?.closest("[data-grip]");
  if (grip) {
    const it = M.parseItemPath(grip.dataset.grip);
    const itemEl = grip.closest("[data-item]");
    drag = { kind: "item", it };
    ev.dataTransfer.effectAllowed = "move";
    ev.dataTransfer.setData("text/plain", "");
    if (itemEl) {
      ev.dataTransfer.setDragImage(itemEl, 12, 12);
      window.setTimeout(() => itemEl.classList.add("se-dragging"), 0);
    }
    return;
  }
  const img = origin?.closest("img[data-img]");
  if (img) {
    drag = { kind: "image", path: img.dataset.img };
    ev.dataTransfer.effectAllowed = "move";
    ev.dataTransfer.setData("text/plain", "");
    return;
  }
  // Dragging selected text around would drop formatted HTML into a field.
  if (origin?.closest(".se-f")) ev.preventDefault();
}

function dropTarget(ev) {
  const hasFiles = [...(ev.dataTransfer?.types || [])].includes("Files");
  if (drag?.kind === "item") {
    const el = ev.target.closest?.("[data-item]");
    const it = el && M.parseItemPath(el.dataset.item);
    if (!it || it.listPath !== drag.it.listPath) return null;
    const r = el.getBoundingClientRect();
    return { kind: "item", el, it, after: ev.clientY > r.top + r.height / 2 };
  }
  if (drag?.kind === "image" || hasFiles) {
    const step = ev.target.closest?.('[data-item^="b.steps.items."]');
    if (step) return { kind: drag ? "image" : "files", el: step, itemPath: step.dataset.item };
    const cover = hasFiles && ev.target.closest?.('[data-drop="cover"], .se-fig--cover');
    if (cover) return { kind: "cover", el: cover };
  }
  return null;
}

function onDragOver(ev) {
  const t = dropTarget(ev);
  clearDropMarks();
  if (!t) return;
  ev.preventDefault();
  ev.dataTransfer.dropEffect = drag ? "move" : "copy";
  if (t.kind === "item") t.el.classList.add(t.after ? "se-drop-after" : "se-drop-before");
  else t.el.classList.add("se-drop-into");
}

function onDrop(ev) {
  const t = dropTarget(ev);
  const d = drag;
  drag = null;
  clearDropMarks();
  // Never let the browser drop raw HTML / navigate to a dropped file.
  ev.preventDefault();
  if (!t) return;
  if (t.kind === "item") {
    let to = t.it.index + (t.after ? 1 : 0);
    if (d.it.index < to) to -= 1;
    return moveItem(d.it.itemPath, to);
  }
  if (t.kind === "image") return moveImage(d.path, t.itemPath);
  const files = [...(ev.dataTransfer?.files || [])].filter((f) => f.type.startsWith("image/"));
  if (!files.length) return;
  if (t.kind === "files") return void addStepImages(t.itemPath, files);
  if (t.kind === "cover") return void setCover(files[0]);
}

/* ================= clicks ================= */

function onAction(ev) {
  const btn = ev.target.closest?.("[data-act]");
  if (!btn || !ctx.state) return;
  const act = btn.dataset.act;
  switch (act) {
    case "add-item":
      return insertItem(btn.dataset.list);
    case "del-item":
      return removeItem(btn.dataset.item, { focus: "next" });
    case "add-section":
      return addSection(btn.dataset.type);
    case "del-section":
      return removeSection(btn.dataset.type);
    case "add-image":
      return pickFiles({ step: btn.dataset.item }, true);
    case "del-image":
      return removeImage(btn.dataset.image);
    case "pick-cover":
      return pickFiles({ cover: true }, false);
    case "del-cover": {
      commit();
      delete ctx.state.doc.cover;
      touch({ structural: true });
      renderAll();
      return toast("已移除封面", { action: "撤销", onAction: undo });
    }
    case "add-fact-note": {
      const p = btn.dataset.item;
      if (!p) return;
      commit();
      M.setPath(ctx.state, `${p}.note`, "");
      touch({ structural: true });
      rerenderCanvas(`${p}.note`);
      return;
    }
    case "add-relation":
      return addRelation(btn);
    case "del-relation": {
      commit();
      ctx.state.doc.relations.splice(Number(btn.dataset.index), 1);
      touch({ structural: true });
      rerenderCanvas();
      return toast("已移除这篇相关文章", { action: "撤销", onAction: undo });
    }
    case "suggest-insert": {
      const label = (btn.dataset.label || "相关文章").replace(/[[\]]/g, "");
      const href = btn.dataset.href || "";
      if (!href) return;
      ctx.links.insertAtCaret(label, href);
      return toast(`已插入链接：${label}`);
    }
    case "suggest-related": {
      const id = btn.dataset.id;
      if (!id) return;
      const d = ctx.state.doc;
      if ((d.relations || []).some((r) => r.toDocumentId === id)) {
        return toast("相关阅读里已经有这篇了");
      }
      commit();
      if (!Array.isArray(d.relations)) d.relations = [];
      d.relations.push({ toDocumentId: id, type: "related" });
      touch({ structural: true });
      renderAll();
      return toast("已加入相关阅读", { action: "撤销", onAction: undo });
    }
    case "add-source": {
      commit();
      const d = ctx.state.doc;
      if (!Array.isArray(d.sources)) d.sources = [];
      const today = new Date().toISOString().slice(0, 10);
      d.sources.push({ label: "", url: "", reviewedAt: today });
      touch({ structural: true });
      renderSidebar(ctx);
      return;
    }
    case "del-source": {
      commit();
      const d = ctx.state.doc;
      const i = Number(btn.dataset.index);
      if (!Array.isArray(d.sources) || !Number.isFinite(i)) return;
      d.sources.splice(i, 1);
      touch({ structural: true });
      renderSidebar(ctx);
      return toast("已删除事实源", { action: "撤销", onAction: undo });
    }
    case "goto":
      return goto(btn.dataset.target);
    case "expand":
      return void expandSynonyms();
    case "ai-draft":
      return void aiDraft();
    case "ai-clear": {
      if (M.unverifiedCount(ctx.state)) return toast("还有没核对的内容，先逐条核对并打勾");
      commit();
      delete ctx.state.ai;
      touch({ structural: true });
      renderSidebar(ctx);
      return toast("已收起 AI 草稿的核对清单", { action: "撤销", onAction: undo });
    }
    case "json":
      return openJson();
    case "discard":
      return void discard();
    default:
  }
}

function openMoreMenu(anchor) {
  const s = ctx.state;
  const live = s.baseKey && s.baseState === "published";
  const pick = (fn) => () => {
    closePopover();
    fn();
  };
  const items = [
    {
      label: live ? "撤回为草稿" : "存为草稿",
      sub: live ? "文章会从网站上下线" : "写入内容库但不上线；需要先通过自检",
      onPick: pick(() => publish("draft")),
    },
  ];
  if (ctx.hasCopy) {
    items.push({
      label: s.baseKey ? "放弃未发布的修改" : "删除这份草稿",
      sub: s.baseKey ? "回到已保存的版本" : "",
      danger: true,
      onPick: pick(() => discard()),
    });
  }
  items.push({ label: "查看 / 编辑 JSON", onPick: pick(openJson) });
  items.push({ label: "打开旧版写作台", onPick: pick(() => go("/studio/classic/")) });
  popover(anchor.getBoundingClientRect(), menuList(items).el, { cls: "se-pop--menu" });
}

/* ================= loading ================= */

/** Fill funnelRole from content/meta/funnel-roles.json when the slug is known. */
function ensureFunnelRole(state) {
  if (!state?.doc) return;
  const slug = String(state.doc.slug || "").trim();
  const catalog = ctx.meta?.funnel?.roles?.[slug];
  if (catalog && !String(state.doc.funnelRole || "").trim()) {
    state.doc.funnelRole = catalog;
  }
  if (typeof state.showRegisterNudge !== "boolean") {
    const nudges = ctx.meta?.funnel?.registerNudgeSlugs;
    state.showRegisterNudge = Array.isArray(nudges) ? nudges.includes(slug) : false;
  }
  if (typeof state.syncFunnelCatalog !== "boolean") {
    state.syncFunnelCatalog = true;
  }
}

function setState(state, { hasCopy = false, savedAt = "" } = {}) {
  ensureFunnelRole(state);
  ctx.state = state;
  ctx.hasCopy = hasCopy;
  ctx.copySavedAt = savedAt;
  ctx.changed = false;
  ctx.dirty = false;
  ctx.server = null;
  // What is on disk — known only for a saved article opened without a working copy.
  ctx.baseline = hasCopy || !state.baseKey ? null : snap();
  histReset();
  ctx.els.app.classList.add("is-ready");
  renderAll();
  showBanner();
  setStatus("idle");
  runPreflight();
}

function fail(message) {
  toast(message, { kind: "error", ms: 8000 });
  openPicker(ctx, { dismissable: false });
}

async function openDoc(key) {
  const copyId = M.workIdForKey(key);
  if ((ctx.meta.workcopies || []).some((c) => c.id === copyId)) {
    const r = await api(`/workcopy/?id=${encodeURIComponent(copyId)}`);
    if (r.ok && r.copy?.state?.doc) {
      window.history.replaceState(null, "", `/studio/?doc=${encodeURIComponent(key)}`);
      return setState(r.copy.state, { hasCopy: true, savedAt: r.copy.savedAt });
    }
  }
  const [locale, slug] = key.split("/");
  const r = await api(`/doc/?locale=${encodeURIComponent(locale || "")}&slug=${encodeURIComponent(slug || "")}`);
  if (!r.ok) return fail(`找不到这篇文章：${key}`);
  window.history.replaceState(null, "", `/studio/?doc=${encodeURIComponent(key)}`);
  setState(M.stateFromLoaded(r.document, r.intent, ctx.meta?.funnel));
}

async function openDraft(id) {
  const r = await api(`/workcopy/?id=${encodeURIComponent(id)}`);
  if (!r.ok || !r.copy?.state?.doc) return fail("这份草稿已经不在了（可能已经发布或被删除）");
  setState(r.copy.state, { hasCopy: true, savedAt: r.copy.savedAt });
}

function openNew(template, locale, phrase) {
  const locales = ctx.meta.locales || [];
  const loc = locales.some((l) => l.code === locale) ? locale : locales[0]?.code || "en";
  const state = M.newState({ template, locale: loc });
  state.intent.hubId = "";
  const question = template === "auto" ? String(phrase || "").trim().slice(0, 200) : "";
  if (question) state.intent.canonicalPhrase = question;
  setState(state);
  if (!question) return void focusPath("doc.h1");
  // Started from a search question. Store the draft before calling the model:
  // the address then points at this draft, so a reload cannot start a second run.
  touch({ structural: true });
  void saveCopy().then(aiStart);
}

async function boot() {
  ctx.els = {
    app: $("se-app"),
    canvas: $("se-canvas"),
    scroller: $("se-scroll"),
    side: $("se-side"),
    banner: $("se-banner"),
    status: $("se-status"),
    docBtn: $("se-docbtn"),
    docTitle: $("se-doctitle"),
    docState: $("se-docstate"),
    publish: $("se-publish"),
    undo: $("se-undo"),
    redo: $("se-redo"),
    view: $("se-view"),
    more: $("se-more"),
    file: $("se-file"),
  };
  ctx.act = {
    fieldEdited,
    go,
    deleteCopy: (id) => api("/workcopy-delete/", { id }),
  };

  try {
    ctx.meta = await api("/meta/");
  } catch {
    $("se-offline").hidden = false;
    return;
  }
  if (!ctx.meta?.locales) {
    $("se-offline").hidden = false;
    return;
  }

  ctx.links = initLinks(ctx);
  const { app, canvas } = ctx.els;

  app.addEventListener("input", (ev) => {
    const el = ev.target.closest?.("[data-path]");
    if (el && app.contains(el)) fieldEdited(el);
  });
  app.addEventListener("beforeinput", (ev) => {
    if (!ev.target.closest?.(".se-f")) return;
    const type = ev.inputType || "";
    if (type.startsWith("format") || type === "insertParagraph" || type === "insertLineBreak") {
      ev.preventDefault();
    } else if (type === "historyUndo") {
      ev.preventDefault();
      undo();
    } else if (type === "historyRedo") {
      ev.preventDefault();
      redo();
    }
  });
  app.addEventListener("focusout", (ev) => {
    const el = ev.target;
    if (!(el instanceof Element) || !ctx.state) return;
    if (el.matches('[data-path="doc.slug"]')) {
      const clean = M.normalizeSlug(el.value);
      if (clean !== el.value) {
        el.value = clean;
        applyChange("doc.slug", clean, el);
      }
    }
    // Typed [文字](网址) or **加粗** turns into visual formatting once the field is left.
    if (el.matches(".se-f[data-rich]") && /\]\(|\*\*[^*\n]+\*\*/.test(el.textContent)) {
      fillField(el, M.getPath(ctx.state, el.dataset.path) ?? "");
    }
  });
  canvas.addEventListener("keydown", onCanvasKeydown);
  document.addEventListener("keydown", onGlobalKeydown);
  document.addEventListener("paste", onPaste);
  document.addEventListener("click", onAction);
  canvas.addEventListener("dragstart", onDragStart);
  canvas.addEventListener("dragover", onDragOver);
  canvas.addEventListener("drop", onDrop);
  canvas.addEventListener("dragend", () => {
    drag = null;
    clearDropMarks();
  });
  // A file dropped beside a target must not replace the editor with the image.
  window.addEventListener("dragover", (ev) => ev.preventDefault());
  window.addEventListener("drop", (ev) => ev.preventDefault());

  ctx.els.file.addEventListener("change", () => {
    const files = [...ctx.els.file.files].filter((f) => f.type.startsWith("image/"));
    const target = fileTarget;
    fileTarget = null;
    if (!files.length || !target) return;
    if (target.cover) setCover(files[0]);
    else if (target.step) addStepImages(target.step, files);
  });

  ctx.els.docBtn.addEventListener("click", async () => {
    try {
      ctx.meta = await api("/meta/");
    } catch {
      /* keep the list we have */
    }
    openPicker(ctx, { dismissable: Boolean(ctx.state) });
  });
  ctx.els.publish.addEventListener("click", () => publish("published"));
  ctx.els.undo.addEventListener("click", undo);
  ctx.els.redo.addEventListener("click", redo);
  ctx.els.more.addEventListener("click", () => ctx.state && openMoreMenu(ctx.els.more));
  ctx.els.status.addEventListener("click", () => status.kind === "error" && saveCopy());

  // Last line of defence: the tab is closing with edits younger than the autosave delay.
  window.addEventListener("pagehide", () => {
    if (!ctx.state || !ctx.dirty || ctx.frozen) return;
    navigator.sendBeacon(
      `${API}/workcopy/`,
      new Blob([JSON.stringify(copyBody())], { type: "application/json" })
    );
  });

  const q = new URLSearchParams(window.location.search);
  let key = q.get("doc") || (q.get("locale") && q.get("slug") ? `${q.get("locale")}/${q.get("slug")}` : "");

  // A publish finished right before this load (dev server reload beat our own redirect).
  const pending = sessionStorage.getItem("se:publishing");
  if (pending) {
    sessionStorage.removeItem("se:publishing");
    try {
      const p = JSON.parse(pending);
      const saved = (ctx.meta.documents || []).some((x) => x.key === p.key);
      const copyGone = !(ctx.meta.workcopies || []).some((c) => c.id === p.workId);
      if (Date.now() - p.t < 30000 && saved && copyGone) {
        key = p.key;
        window.history.replaceState(null, "", `/studio/?doc=${encodeURIComponent(key)}`);
        if (!sessionStorage.getItem("se:flash")) {
          const [loc, slug] = p.key.split("/");
          flashAfterReload(p.target, M.docUrl(ctx.meta, loc, slug), null);
        }
      }
    } catch {
      /* ignore a malformed note */
    }
  }

  const flash = sessionStorage.getItem("se:flash");
  if (flash) {
    try {
      const f = JSON.parse(flash);
      // Not removed on first use: the dev server may reload the page more than
      // once right after a publish, and the last load should still say so.
      if (Date.now() - f.t < 8000) {
        toast(f.message, {
          kind: "ok",
          ms: 9000,
          ...(f.url ? { action: "查看页面", onAction: () => window.open(f.url, "_blank") } : {}),
        });
      } else sessionStorage.removeItem("se:flash");
    } catch {
      sessionStorage.removeItem("se:flash");
    }
  }

  try {
    if (key) await openDoc(key);
    else if (q.get("draft")) await openDraft(q.get("draft"));
    else if (q.get("new")) openNew(q.get("new"), q.get("locale"), q.get("phrase"));
    else openPicker(ctx, { dismissable: false });
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

boot();
