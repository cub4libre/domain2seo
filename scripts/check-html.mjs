/**
 * Post-build site audit: every HTML file in dist/ is read the way a crawler
 * would read it, then cross-checked against the sitemap and the other pages.
 *
 * Usage: node scripts/check-html.mjs            (errors fail the run)
 *        node scripts/check-html.mjs --strict   (warnings fail the run too)
 *
 * Errors   = a crawler or a reader hits something broken or contradictory.
 * Warnings = weaker signals worth a look (length, duplicates, language leaks).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadSiteConfig } from "./lib/load-config.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const siteConfig = loadSiteConfig(root);
const ORIGIN = siteConfig.siteUrl;
const BRAND = siteConfig.siteName;
const strict = process.argv.includes("--strict");

const errors = [];
const warnings = [];

if (!fs.existsSync(dist)) {
  console.error("dist/ missing — run npm run build first");
  process.exit(1);
}

function walk(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const decode = (s) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`, "i"));
  return m ? decode(m[1]) : null;
}

/**
 * Display width: a CJK character — Chinese, kana, or a Korean Hangul syllable —
 * takes about two Latin columns in a result page.
 */
function displayWidth(s) {
  let w = 0;
  for (const ch of s) {
    w += /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(ch) ? 2 : 1;
  }
  return w;
}

/** Visible text only: no scripts, styles, tags. */
function visibleText(html) {
  return decode(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  ).replace(/\s+/g, " ");
}

/* ---------- read every file ---------- */

const allFiles = walk(dist);
const fileSet = new Set(
  allFiles.map((f) => "/" + path.relative(dist, f).replace(/\\/g, "/"))
);

/** URL path ("/zh-CN/x/") → parsed page. */
const pages = new Map();

for (const file of allFiles) {
  if (!file.endsWith(".html")) continue;
  const rel = path.relative(dist, file).replace(/\\/g, "/");
  const html = fs.readFileSync(file, "utf8");
  const urlPath =
    rel === "index.html"
      ? "/"
      : rel.endsWith("/index.html")
        ? "/" + rel.slice(0, -"index.html".length)
        : "/" + rel;

  const head = html.split(/<\/head>/i)[0] ?? "";
  // Markup only: script bodies hold template strings like href="${e.href}", not real links.
  const body = html
    .slice(head.length)
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ");
  /** The page's own content, without header / footer / drawer chrome. */
  const main = body.match(/<main\b[\s\S]*?<\/main>/i)?.[0] ?? "";
  const metaTags = head.match(/<meta\b[^>]*>/gi) ?? [];
  const linkTags = head.match(/<link\b[^>]*>/gi) ?? [];
  const meta = (key, by = "name") =>
    attr(metaTags.find((t) => attr(t, by) === key) ?? "", "content");

  const refresh = metaTags.find((t) => /http-equiv="refresh"/i.test(t));
  const refreshTarget = refresh
    ? (attr(refresh, "content") ?? "").replace(/^\d+;\s*url=/i, "")
    : null;

  const ids = new Set();
  for (const m of html.matchAll(/\sid="([^"]+)"/g)) ids.add(decode(m[1]));

  const links = [];
  /** Outbound links with the attributes that matter for them. */
  const external = [];
  for (const m of body.matchAll(/<a\b[^>]*>/gi)) {
    const href = attr(m[0], "href");
    if (href === null) continue;
    links.push(href);
    if (/^https?:/i.test(href)) {
      external.push({ href, rel: attr(m[0], "rel") ?? "", target: attr(m[0], "target") });
    }
  }
  const mainLinks = [];
  for (const m of main.matchAll(/<a\b[^>]*>/gi)) {
    const href = attr(m[0], "href");
    if (href !== null) mainLinks.push(href);
  }

  const images = [];
  for (const m of body.matchAll(/<img\b[^>]*>/gi)) {
    images.push({
      src: attr(m[0], "src"),
      srcset: attr(m[0], "srcset"),
      alt: attr(m[0], "alt"),
      width: attr(m[0], "width"),
      height: attr(m[0], "height"),
    });
  }

  const jsonLd = [];
  for (const m of html.matchAll(
    /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi
  )) {
    try {
      jsonLd.push(JSON.parse(m[1]));
    } catch (e) {
      errors.push(`${urlPath}: JSON-LD does not parse (${e.message})`);
    }
  }

  const robots = meta("robots") ?? "";
  pages.set(urlPath, {
    rel,
    urlPath,
    html,
    lang: attr(html.match(/<html\b[^>]*>/i)?.[0] ?? "", "lang"),
    title: decode(head.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim(),
    description: meta("description"),
    robots,
    noindex: /noindex/i.test(robots),
    canonical: attr(
      linkTags.find((t) => attr(t, "rel") === "canonical") ?? "",
      "href"
    ),
    alternates: linkTags
      .filter((t) => attr(t, "rel") === "alternate" && attr(t, "hreflang"))
      .map((t) => ({ lang: attr(t, "hreflang"), href: attr(t, "href") })),
    ogImage: meta("og:image", "property"),
    ogTitle: meta("og:title", "property"),
    h1Count: (body.match(/<h1[\s>]/gi) ?? []).length,
    refreshTarget,
    ids,
    links,
    mainLinks,
    external,
    mainText: visibleText(main),
    images,
    jsonLd,
    isStudio: rel.startsWith("studio/"),
    is404: rel === "404.html",
  });
}

const toPath = (url) => {
  if (!url) return null;
  if (url.startsWith(ORIGIN)) return url.slice(ORIGIN.length) || "/";
  if (url.startsWith("/")) return url;
  return null;
};

/* ---------- robots.txt + sitemap ---------- */

const robotsTxt = fs.readFileSync(path.join(dist, "robots.txt"), "utf8");
if (!robotsTxt.includes(`Sitemap: ${ORIGIN}/sitemap-index.xml`)) {
  errors.push("robots.txt: missing Sitemap line for sitemap-index.xml");
}
if (!robotsTxt.includes("Disallow: /studio")) {
  errors.push("robots.txt: should Disallow /studio");
}

const llmsPath = path.join(dist, "llms.txt");
if (!fs.existsSync(llmsPath)) {
  errors.push("dist/llms.txt missing");
} else {
  const llmsTxt = fs.readFileSync(llmsPath, "utf8");
  if (!llmsTxt.trim()) {
    errors.push("dist/llms.txt is empty");
  }
  const promoCode = String(siteConfig.funnel?.promoCode || "").trim();
  const codedPatterns = Array.isArray(siteConfig.funnel?.codedUrlPatterns)
    ? siteConfig.funnel.codedUrlPatterns
    : [];
  if (siteConfig.funnel?.enabled) {
    const hasLeak =
      (promoCode && new RegExp(`\\b${promoCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(llmsTxt)) ||
      codedPatterns.some((p) => p && llmsTxt.includes(p));
    if (hasLeak) {
      errors.push("dist/llms.txt must not include promo codes or coded affiliate URLs");
    }
  }
}
if (!fs.existsSync(path.join(dist, "_headers"))) {
  errors.push("dist/_headers missing (Cloudflare cache & security headers)");
}
if (fs.existsSync(path.join(dist, "web.config"))) {
  errors.push("dist/web.config must not be deployed (legacy IIS file)");
}

const sitemapUrls = [];
for (const f of fs.readdirSync(dist)) {
  if (!/^sitemap-\d+\.xml$/.test(f)) continue;
  const xml = fs.readFileSync(path.join(dist, f), "utf8");
  for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) sitemapUrls.push(m[1]);
}
const sitemapPaths = new Set(sitemapUrls.map(toPath));

for (const url of sitemapUrls) {
  const p = toPath(url);
  const page = p ? pages.get(p) : null;
  if (!page) {
    errors.push(`sitemap: ${url} has no built page`);
    continue;
  }
  if (page.noindex) errors.push(`sitemap: ${p} is noindex`);
  if (page.refreshTarget) errors.push(`sitemap: ${p} is a redirect`);
  if (page.isStudio) errors.push(`sitemap: ${p} is a studio page`);
}

/* ---------- per page ---------- */

const indexable = [];

for (const page of pages.values()) {
  const p = page.urlPath;

  if (page.is404) {
    if (page.canonical) errors.push(`${p}: 404 must not have a canonical`);
    if (!page.noindex) errors.push(`${p}: 404 must be noindex`);
    if (page.h1Count !== 1) errors.push(`${p}: 404 needs exactly one h1`);
    continue;
  }

  if (page.isStudio) {
    if (!page.noindex) errors.push(`${p}: studio page must be noindex`);
    continue;
  }

  if (!page.canonical) {
    errors.push(`${p}: missing canonical`);
    continue;
  }
  if (!page.canonical.startsWith(ORIGIN)) {
    errors.push(`${p}: canonical host wrong: ${page.canonical}`);
  }
  if (!page.canonical.endsWith("/")) {
    errors.push(`${p}: canonical missing trailing slash: ${page.canonical}`);
  }

  // Redirect stubs: never indexed, canonical names the destination, destination is real.
  if (page.refreshTarget !== null) {
    const target = toPath(page.refreshTarget);
    if (!page.noindex) errors.push(`${p}: redirect must be noindex`);
    if (!target || !pages.has(target)) {
      errors.push(`${p}: redirect target ${page.refreshTarget} has no page`);
    } else {
      if (toPath(page.canonical) !== target) {
        errors.push(`${p}: redirect canonical should be its target ${target}`);
      }
      if (pages.get(target).refreshTarget !== null) {
        errors.push(`${p}: redirects to another redirect ${target}`);
      }
    }
    continue;
  }

  const locale = p.split("/")[1];
  if (page.lang !== locale) {
    errors.push(`${p}: <html lang="${page.lang}"> does not match /${locale}/`);
  }
  if (page.h1Count !== 1) {
    errors.push(`${p}: has ${page.h1Count} h1 (needs exactly one)`);
  }
  if (!page.title) errors.push(`${p}: empty <title>`);
  if (!page.description) errors.push(`${p}: empty meta description`);
  if (!page.ogImage) errors.push(`${p}: missing og:image`);
  else {
    const og = toPath(page.ogImage);
    if (!og || !fileSet.has(og)) {
      errors.push(`${p}: og:image file missing: ${page.ogImage}`);
    }
  }

  if (page.noindex) {
    if (sitemapPaths.has(p)) errors.push(`${p}: noindex but in sitemap`);
    continue;
  }

  indexable.push(page);

  if (toPath(page.canonical) !== p) {
    errors.push(`${p}: indexable but canonical points to ${page.canonical}`);
  }
  if (!sitemapPaths.has(p)) {
    errors.push(`${p}: indexable but missing from sitemap`);
  }

  // Width of the page's own words: the brand suffix is the first thing a result page drops.
  const ownTitle = page.title
    .replace(new RegExp(`\\s·\\s${BRAND}$`), "")
    .replace(new RegExp(`^${BRAND}\\s·\\s`), "");
  const tw = displayWidth(ownTitle);
  if (tw > 60) warnings.push(`${p}: title is ${tw} columns wide (>60, will be cut): ${ownTitle}`);
  const dw = displayWidth(page.description ?? "");
  if (dw < 50) warnings.push(`${p}: description only ${dw} columns (<50)`);
  if (dw > 200) warnings.push(`${p}: description ${dw} columns (>200, will be cut)`);

  // Inline markup that was not turned into HTML shows up as literal symbols.
  const raw = page.mainText.match(/\*\*[^*]{1,40}\*\*|\]\((?:https?:|\/)[^)]{0,40}\)/);
  if (raw) errors.push(`${p}: unrendered inline markup in text: ${raw[0]}`);
}

/* ---------- duplicates among indexable pages ---------- */

function reportDuplicates(field, label) {
  const by = new Map();
  for (const page of indexable) {
    const v = page[field];
    if (!v) continue;
    if (!by.has(v)) by.set(v, []);
    by.get(v).push(page.urlPath);
  }
  for (const [v, list] of by) {
    if (list.length < 2) continue;
    // The same words in Simplified and Traditional can be legitimately identical
    // ("工具"); any other repeat means two pages compete for one result.
    const locales = list.map((p) => p.split("/")[1]);
    const onlyChinesePair =
      new Set(locales).size === list.length && locales.every((l) => l.startsWith("zh"));
    if (onlyChinesePair) continue;
    errors.push(`duplicate ${label} on ${list.join(", ")}: "${v.slice(0, 70)}"`);
  }
}
reportDuplicates("title", "title");
reportDuplicates("description", "description");

/* ---------- hreflang: targets exist, are indexable, and point back ---------- */

for (const page of indexable) {
  const p = page.urlPath;
  if (page.alternates.length === 0) continue;
  const real = page.alternates.filter((a) => a.lang !== "x-default");
  if (!real.some((a) => toPath(a.href) === p)) {
    errors.push(`${p}: hreflang set does not include the page itself`);
  }
  if (!page.alternates.some((a) => a.lang === "x-default")) {
    warnings.push(`${p}: hreflang set has no x-default`);
  }
  for (const alt of page.alternates) {
    const t = toPath(alt.href);
    const target = t ? pages.get(t) : null;
    if (!target) {
      errors.push(`${p}: hreflang ${alt.lang} → ${alt.href} has no page`);
      continue;
    }
    if (target.noindex || target.refreshTarget !== null) {
      errors.push(`${p}: hreflang ${alt.lang} → ${t} is noindex/redirect`);
      continue;
    }
    if (alt.lang === "x-default") continue;
    if (target.lang !== alt.lang) {
      errors.push(`${p}: hreflang says ${alt.lang} but ${t} is lang="${target.lang}"`);
    }
    if (!target.alternates.some((a) => toPath(a.href) === p)) {
      errors.push(`${p}: hreflang ${alt.lang} → ${t} does not link back`);
    }
  }
}

/* ---------- links, anchors, images ---------- */

for (const page of pages.values()) {
  if (page.isStudio) continue;
  const p = page.urlPath;

  for (const href of new Set(page.links)) {
    if (!href || /^(https?:|mailto:|tel:)/i.test(href)) continue;
    if (href.startsWith("#")) {
      const id = decodeURIComponent(href.slice(1));
      if (id && id !== "top" && !page.ids.has(id)) {
        errors.push(`${p}: in-page link ${href} has no matching id`);
      }
      continue;
    }
    if (!href.startsWith("/")) {
      errors.push(`${p}: relative link "${href}" (use a site path)`);
      continue;
    }
    const [rawPath, hash] = href.split("#");
    const linkPath = rawPath.split("?")[0];
    const target = pages.get(linkPath);
    if (!target) {
      if (!fileSet.has(linkPath)) errors.push(`${p}: broken link ${href}`);
      continue;
    }
    if (target.isStudio) {
      errors.push(`${p}: links to the studio (${href})`);
      continue;
    }
    if (target.refreshTarget !== null && page.refreshTarget === null) {
      warnings.push(`${p}: links to redirect ${linkPath} — link the destination`);
    } else if (target.noindex && !page.noindex && !target.is404) {
      warnings.push(`${p}: indexable page links to noindex ${linkPath}`);
    }
    if (hash && !target.ids.has(decodeURIComponent(hash))) {
      errors.push(`${p}: link ${href} — target has no id "${hash}"`);
    }
  }

  for (const img of page.images) {
    if (!img.src) {
      errors.push(`${p}: <img> without src`);
      continue;
    }
    if (img.src.startsWith("/") && !fileSet.has(img.src.split("?")[0])) {
      errors.push(`${p}: image file missing: ${img.src}`);
    }
    for (const candidate of (img.srcset ?? "").split(",")) {
      const file = candidate.trim().split(/\s+/)[0];
      if (file && file.startsWith("/") && !fileSet.has(file)) {
        errors.push(`${p}: srcset file missing: ${file}`);
      }
    }
    if (img.alt === null) errors.push(`${p}: image without alt: ${img.src}`);
    if (!img.width || !img.height) {
      warnings.push(`${p}: image without width/height (layout shift): ${img.src}`);
    }
  }
}

/* ---------- outbound links: paid links are labelled, new tabs are safe ---------- */

/** Same rule as isReferralUrl in src/lib/inline-text.ts. */
function isReferralUrl(href) {
  const patterns = Array.isArray(siteConfig.funnel?.codedUrlPatterns)
    ? siteConfig.funnel.codedUrlPatterns
    : [];
  if (patterns.some((p) => p && href.includes(p))) return true;
  let u;
  try {
    u = new URL(href);
  } catch {
    return false;
  }
  const params = ["ref", "via", "aff", "affiliate", "invite", "invitecode", "invite_code", "referral", "referralcode", "partner"];
  for (const key of u.searchParams.keys()) {
    if (params.includes(key.toLowerCase())) return true;
  }
  if (/^\/join\/[^/]+\/?$/i.test(u.pathname)) return true;
  return false;
}

const outboundHosts = new Map();
for (const page of pages.values()) {
  if (page.isStudio) continue;
  const p = page.urlPath;
  for (const link of page.external) {
    if (link.href.startsWith(ORIGIN)) {
      errors.push(`${p}: absolute link to own site ${link.href} (use a site path)`);
      continue;
    }
    const rel = link.rel.split(/\s+/);
    if (isReferralUrl(link.href) && !(rel.includes("sponsored") && rel.includes("nofollow"))) {
      errors.push(`${p}: referral link without rel="sponsored nofollow": ${link.href}`);
    }
    if (link.target === "_blank" && !rel.includes("noopener")) {
      errors.push(`${p}: target="_blank" link without rel="noopener": ${link.href}`);
    }
    try {
      const host = new URL(link.href).hostname.replace(/^www\./, "");
      outboundHosts.set(host, (outboundHosts.get(host) ?? 0) + 1);
    } catch {
      errors.push(`${p}: outbound link is not a valid URL: ${link.href}`);
    }
  }
}

/* ---------- structured data: every URL it names is a real page or file ---------- */

function ldUrls(node, out = []) {
  if (Array.isArray(node)) for (const v of node) ldUrls(v, out);
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (typeof v === "string" && ["item", "url", "contentUrl", "mainEntityOfPage"].includes(k)) {
        out.push(v);
      } else ldUrls(v, out);
    }
  }
  return out;
}

for (const page of indexable) {
  const p = page.urlPath;
  if (page.jsonLd.length === 0) {
    warnings.push(`${p}: no structured data`);
    continue;
  }
  for (const url of new Set(ldUrls(page.jsonLd))) {
    if (!url.startsWith(ORIGIN)) continue;
    // The bare domain names the organisation; it redirects to a language home by design.
    if (url === `${ORIGIN}/`) continue;
    const t = toPath(url.split("#")[0]);
    const target = t ? pages.get(t) : null;
    if (!target && !(t && fileSet.has(t))) {
      errors.push(`${p}: structured data names ${url}, which does not exist`);
    } else if (target && (target.noindex || target.refreshTarget !== null)) {
      errors.push(`${p}: structured data names ${t}, which is noindex/redirect`);
    }
  }
}

/* ---------- link graph: every indexable page is linked from content and close to home ---------- */

const pathOf = (href) =>
  href && href.startsWith("/") ? href.split("#")[0].split("?")[0] : null;

const inboundFromContent = new Map();
for (const page of indexable) {
  for (const href of new Set(page.mainLinks)) {
    const t = pathOf(href);
    if (!t || t === page.urlPath) continue;
    inboundFromContent.set(t, (inboundFromContent.get(t) ?? 0) + 1);
  }
}

const depth = new Map();
for (const page of indexable) {
  const parts = page.urlPath.split("/").filter(Boolean);
  if (parts.length !== 1) continue; // locale homes are the starting points
  depth.set(page.urlPath, 0);
  const queue = [page.urlPath];
  while (queue.length) {
    const cur = queue.shift();
    for (const href of pages.get(cur).links) {
      const t = pathOf(href);
      if (!t || depth.has(t) || !pages.has(t)) continue;
      depth.set(t, depth.get(cur) + 1);
      queue.push(t);
    }
  }
}

for (const page of indexable) {
  const p = page.urlPath;
  if (depth.get(p) === 0) continue;
  if (!inboundFromContent.has(p)) {
    warnings.push(`${p}: no link from another page's content (only menus reach it, or nothing does)`);
  }
  if (!depth.has(p)) errors.push(`${p}: cannot be reached by links from its language home`);
  else if (depth.get(p) > 3) warnings.push(`${p}: ${depth.get(p)} clicks from home (>3)`);
}

/* ---------- image weight ---------- */

const HEAVY_IMAGE_BYTES = 300 * 1024;
const heavy = new Map();
for (const page of indexable) {
  for (const img of page.images) {
    const src = img.src?.split("?")[0];
    if (!src || !src.startsWith("/") || !fileSet.has(src) || heavy.has(src)) continue;
    const size = fs.statSync(path.join(dist, src)).size;
    if (size > HEAVY_IMAGE_BYTES) heavy.set(src, size);
  }
}
for (const [src, size] of heavy) {
  warnings.push(`image is ${Math.round(size / 1024)} KB (>300 KB, slows the page): ${src}`);
}

/* ---------- language leaks in readable text ---------- */

// Characters that exist only in Simplified Chinese (common ones on this site).
const HANS_ONLY =
  /[这们为时说国会来对发经现进过还开关问题样页让应实点无产业东车长门见风险仓计费币术语话学习录类认证码邮银资讯导览择权专区内网币总结论从读备础续]/g;
// …and only in Traditional.
const HANT_ONLY =
  /[這們為時說國會來對發經現進過還開關問題樣頁讓應實點無產業東車長門見風險倉計費幣術語話學習錄類認證碼郵銀資訊導覽擇權專區內網總結論從讀備礎續]/g;
// Korean Hangul syllables.
const HANGUL = /[\uac00-\ud7a3]/g;

for (const page of indexable) {
  const p = page.urlPath;
  const locale = p.split("/")[1];
  const text = visibleText(page.html.replace(/<nav class="(nav-langs|site-drawer__langs)"[\s\S]*?<\/nav>/g, " ")
    .replace(/<nav aria-label="[^"]*">\s*<p class="site-footer__title">[\s\S]*?<\/nav>/g, (m) =>
      /hreflang|English|简体|繁體/.test(m) ? " " : m
    ));

  // Korean is written in Hangul: Chinese characters on a ko page are a leak from the
  // zh editions, exactly as on an en or vi page (the range below has no Hangul in it).
  if (locale === "en" || locale === "vi" || locale === "ko") {
    const cjk = text.match(/[\u3400-\u9fff]/g) ?? [];
    if (cjk.length > 12) {
      const sample = (text.match(/[\u3400-\u9fff][\u3400-\u9fff，。、：]{2,}/) ?? [""])[0];
      warnings.push(`${p}: ${cjk.length} Chinese characters on a ${locale} page (e.g. "${sample.slice(0, 16)}")`);
    }
  }
  // Hangul belongs to the Korean edition only (language names in the menus are cut out above).
  const hangul = text.match(HANGUL) ?? [];
  if (locale !== "ko" && hangul.length > 12) {
    const sample = (text.match(/[\uac00-\ud7a3][\uac00-\ud7a3 ]{2,}/) ?? [""])[0];
    warnings.push(`${p}: ${hangul.length} Korean characters on a ${locale} page (e.g. "${sample.slice(0, 16)}")`);
  }
  // …and a ko page whose own content is mostly Latin letters was not localized
  // (English or Vietnamese text showing through). One Hangul syllable stands for
  // two or three Latin letters, so it counts double; short pages are skipped.
  if (locale === "ko") {
    const own = page.mainText;
    const ko = (own.match(HANGUL) ?? []).length;
    const latin = (own.match(/\p{Script=Latin}/gu) ?? []).length;
    if (ko + latin >= 200 && ko * 2 < latin) {
      warnings.push(`${p}: mostly non-Korean text on a ko page (${ko} Hangul vs ${latin} Latin letters)`);
    }
  }
  if (locale === "zh-TW") {
    const hits = text.match(HANS_ONLY) ?? [];
    if (hits.length > 6) {
      warnings.push(`${p}: ${hits.length} Simplified characters on a Traditional page (e.g. ${[...new Set(hits)].slice(0, 10).join("")})`);
    }
  }
  if (locale === "zh-CN") {
    const hits = text.match(HANT_ONLY) ?? [];
    if (hits.length > 6) {
      warnings.push(`${p}: ${hits.length} Traditional characters on a Simplified page (e.g. ${[...new Set(hits)].slice(0, 10).join("")})`);
    }
  }
}

/* ---------- report ---------- */

console.log(
  `Checked ${pages.size} HTML files — ${indexable.length} indexable, ${sitemapUrls.length} in sitemap`
);
const cfHint =
  fileSet.size > 950
    ? ' (near/over 1,000 Dashboard drag-and-drop limit — use "npm run deploy:cf" via Wrangler CLI for up to 20,000 files)'
    : "";
console.log(`Dist files: ${fileSet.size}${cfHint}`);
console.log(
  `Outbound link hosts: ${[...outboundHosts]
    .sort((a, b) => b[1] - a[1])
    .map(([host, n]) => `${host} (${n})`)
    .join(", ") || "none"}`
);
if (errors.length) {
  console.log(`\nERRORS (${errors.length}):`);
  for (const e of errors) console.log(" -", e);
}
if (warnings.length) {
  console.log(`\nWARNINGS (${warnings.length}):`);
  for (const w of warnings) console.log(" -", w);
}
if (!errors.length && !warnings.length) console.log("OK: no errors or warnings");
else if (!errors.length) console.log("\nOK: no errors");
process.exit(errors.length || (strict && warnings.length) ? 1 : 0);
