import fs from "node:fs";
import path from "node:path";
import {
  buildHrefLangGroup,
  canEnterSitemap,
  isLocaleSitemapEligible,
  validateDocument,
  type ValidationIssue,
} from "../../content-framework/validation/rules";
import { SITE_URL } from "./site";
import { siteToolLinks } from "./site-tools";
import { STUDIO_STAMP } from "./studio-stamp";
import type {
  HubRecord,
  Intent,
  LocaleRecord,
  SeoDocument,
} from "./types";

// Keep stamp import so Studio file writes invalidate this module in dev.
void STUDIO_STAMP;

/** Build/dev cwd is the project root — do not derive from import.meta.url (breaks after prerender bundle). */
const root = process.cwd();
const contentRoot = path.join(root, "content");

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

function walkJsonFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJsonFiles(full));
    else if (entry.name.endsWith(".json")) out.push(full);
  }
  return out;
}

interface LocaleRegistryFile {
  defaultLocale: string;
  locales: LocaleRecord[];
}

interface IntentsFile {
  hubId: string;
  intents: Intent[];
}

let cache:
  | {
      defaultLocale: string;
      locales: LocaleRecord[];
      hubs: HubRecord[];
      intents: Intent[];
      documents: SeoDocument[];
    }
  | undefined;
/** Dev only: mtime fingerprint so hand-edits invalidate without re-parsing every request. */
let cacheFingerprint: string | undefined;

function mtimeFingerprint(dir: string): string {
  const files = walkJsonFiles(dir);
  let max = 0;
  for (const f of files) {
    try {
      const ms = fs.statSync(f).mtimeMs;
      if (ms > max) max = ms;
    } catch {
      /* ignore race with editors */
    }
  }
  return `${files.length}:${max}`;
}

function contentFingerprint(): string {
  const registry = path.join(contentRoot, "locales", "registry.json");
  let registryM = 0;
  try {
    registryM = fs.statSync(registry).mtimeMs;
  } catch {
    /* missing */
  }
  return [
    `reg:${registryM}`,
    `hubs:${mtimeFingerprint(path.join(contentRoot, "hubs"))}`,
    `intents:${mtimeFingerprint(path.join(contentRoot, "intents"))}`,
    `docs:${mtimeFingerprint(path.join(contentRoot, "documents"))}`,
  ].join("|");
}

function loadAll() {
  // Production: cache for the whole process.
  // Dev: keep a warm cache, but refresh when content mtimes change.
  // Studio also bumps studio-stamp.ts on save, which reloads this module.
  const isProd = process.env.NODE_ENV === "production";
  const fingerprint = isProd ? "prod" : contentFingerprint();
  if (cache && cacheFingerprint === fingerprint) return cache;

  const registry = readJson<LocaleRegistryFile>(
    path.join(contentRoot, "locales", "registry.json")
  );
  const hubs = walkJsonFiles(path.join(contentRoot, "hubs")).map((f) =>
    readJson<HubRecord>(f)
  );
  const intents = walkJsonFiles(path.join(contentRoot, "intents")).flatMap(
    (f) => readJson<IntentsFile>(f).intents
  );
  const documents = walkJsonFiles(path.join(contentRoot, "documents")).map(
    (f) => readJson<SeoDocument>(f)
  );

  const next = {
    defaultLocale: registry.defaultLocale,
    locales: registry.locales,
    hubs,
    intents,
    documents,
  };
  cache = next;
  cacheFingerprint = fingerprint;
  return next;
}

export function getDefaultLocale(): string {
  return loadAll().defaultLocale;
}

export function getLocales(): LocaleRecord[] {
  return loadAll().locales;
}

export function getEnabledLocales(): LocaleRecord[] {
  return getLocales().filter((l) => l.enabled);
}

export function getLocale(code: string): LocaleRecord | undefined {
  return getLocales().find((l) => l.code === code || l.urlSegment === code);
}

export function getDocuments(): SeoDocument[] {
  return loadAll().documents;
}

export function getIntents(): Intent[] {
  return loadAll().intents;
}

export function getIntent(id: string): Intent | undefined {
  return getIntents().find((i) => i.id === id);
}

export function getDocumentById(id: string): SeoDocument | undefined {
  return getDocuments().find((d) => d.id === id);
}

export function getDocument(locale: string, slug: string): SeoDocument | undefined {
  return getDocuments().find((d) => d.locale === locale && d.slug === slug);
}

export function getDocumentsForLocale(locale: string): SeoDocument[] {
  return getDocuments().filter((d) => d.locale === locale);
}

export function documentPath(doc: SeoDocument): string {
  const locale = getLocale(doc.locale);
  const segment = locale?.urlSegment ?? doc.locale;
  // Trailing slash matches Astro trailingSlash:'always' + sitemap loc
  return `/${segment}/${doc.slug}/`;
}

/**
 * Public link destination for a document. Tool-backed redirect stubs
 * (e.g. position-size-calculator -> /{locale}/tools/position-size/)
 * resolve directly to the tool route so hubs and related lists never
 * link to a redirect.
 */
export function documentLinkPath(doc: SeoDocument): string {
  const intent = getIntent(doc.intentId);
  if (intent?.surface === "tool" && intent.canonicalPath) {
    const locale = getLocale(doc.locale);
    const segment = locale?.urlSegment ?? doc.locale;
    return intent.canonicalPath.replace("{locale}", segment);
  }
  return documentPath(doc);
}

export function absoluteUrl(doc: SeoDocument): string {
  return new URL(documentPath(doc), SITE_URL).toString();
}

export function getHrefLangAlternates(doc: SeoDocument) {
  return buildHrefLangGroup(
    getDocuments(),
    doc.translationKey,
    getLocales()
  ).map((item) => {
    const sibling = getDocuments().find(
      (d) =>
        d.translationKey === doc.translationKey && d.locale === item.locale
    );
    if (sibling) {
      return { locale: item.locale, href: documentPath(sibling) };
    }
    const loc = getLocale(item.locale);
    const segment = loc?.urlSegment ?? item.locale;
    const slug = item.path.split("/").filter(Boolean).pop() ?? doc.slug;
    return { locale: item.locale, href: `/${segment}/${slug}/` };
  });
}

function localizeDoc(
  fromLocale: string,
  target: SeoDocument
): SeoDocument {
  return (
    getDocument(fromLocale, target.slug) ??
    getDocuments().find(
      (d) =>
        d.translationKey === target.translationKey && d.locale === fromLocale
    ) ??
    target
  );
}

const RELATED_TYPE_ORDER: Record<string, number> = {
  next_step: 0,
  defines: 1,
  deepens: 2,
  compares: 3,
  related: 4,
};

export function resolveRelated(
  doc: SeoDocument
): { href: string; label: string; description: string; type: string }[] {
  const results: {
    href: string;
    label: string;
    description: string;
    type: string;
  }[] = [];
  const seen = new Set<string>();
  for (const rel of doc.relations) {
    // Breadcrumb already surfaces the hub; keep related reading for next hops.
    if (rel.type === "parent_hub") continue;
    const target = getDocumentById(rel.toDocumentId);
    if (!target) continue;
    const sameLocale = localizeDoc(doc.locale, target);
    if (sameLocale.state !== "published") continue;
    const href = documentLinkPath(sameLocale);
    if (seen.has(href)) continue;
    seen.add(href);
    results.push({
      href,
      label: sameLocale.h1,
      description: sameLocale.description,
      type: rel.type,
    });
  }
  results.sort(
    (a, b) =>
      (RELATED_TYPE_ORDER[a.type] ?? 9) - (RELATED_TYPE_ORDER[b.type] ?? 9)
  );
  return results;
}

/** Parent hub for breadcrumb / IA — via parent_hub relation, else reverse map/relations. */
export function resolveHub(
  doc: SeoDocument
): { href: string; label: string; document: SeoDocument } | undefined {
  if (doc.template === "hub") return undefined;

  const parentRel = doc.relations.find((r) => r.type === "parent_hub");
  if (parentRel) {
    const hub = getDocumentById(parentRel.toDocumentId);
    if (hub) {
      const local = localizeDoc(doc.locale, hub);
      return {
        href: documentPath(local),
        label: local.h1,
        document: local,
      };
    }
  }

  const hubs = getDocumentsForLocale(doc.locale).filter(
    (d) => d.template === "hub" && d.state === "published"
  );
  for (const hub of hubs) {
    const docLink = documentLinkPath(doc);
    const mapHit = resolveMapLinks(hub).some(
      (item) => !item.missing && item.href === docLink
    );
    const relHit = hub.relations.some((r) => {
      const t = getDocumentById(r.toDocumentId);
      return t && localizeDoc(doc.locale, t).id === doc.id;
    });
    if (mapHit || relHit) {
      return {
        href: documentPath(hub),
        label: hub.h1,
        document: hub,
      };
    }
  }
  return undefined;
}

/** Spoke docs under a hub (map + outward relations), locale-local, published+index. */
export function resolveHubChildren(hub: SeoDocument): SeoDocument[] {
  const seen = new Set<string>();
  const out: SeoDocument[] = [];

  const push = (target: SeoDocument | undefined) => {
    if (!target) return;
    const local = localizeDoc(hub.locale, target);
    if (local.state !== "published" || local.indexPolicy !== "index") return;
    if (local.id === hub.id || seen.has(local.id)) return;
    seen.add(local.id);
    out.push(local);
  };

  for (const item of resolveMapLinks(hub)) {
    if (item.missing) continue;
    const match = getDocumentsForLocale(hub.locale).find(
      (d) => documentLinkPath(d) === item.href || documentPath(d) === item.href
    );
    push(match);
  }
  for (const rel of hub.relations) {
    push(getDocumentById(rel.toDocumentId));
  }
  return out;
}

export function resolveMapLinks(doc: SeoDocument) {
  const map = doc.blocks.find((b) => b.type === "map");
  if (!map || map.type !== "map") return [];
  return map.items.map((item) => {
    const target = getDocumentById(item.documentId);
    const sameLocale = target
      ? getDocument(doc.locale, target.slug) ??
        getDocuments().find(
          (d) =>
            d.translationKey === target.translationKey &&
            d.locale === doc.locale
        ) ??
        target
      : undefined;
    return {
      label: item.label,
      relation: item.relation,
      href: sameLocale ? documentLinkPath(sameLocale) : "#",
      missing: !sameLocale,
      /** Target page summary, so a hub reader can pick a page without opening it. */
      description:
        sameLocale && sameLocale.locale === doc.locale
          ? sameLocale.description
          : "",
    };
  });
}

export function validateAll(): {
  doc: SeoDocument;
  issues: ValidationIssue[];
}[] {
  return getDocuments().map((doc) => ({
    doc,
    issues: validateDocument({
      document: doc,
      intent: getIntent(doc.intentId),
      locale: getLocale(doc.locale),
    }),
  }));
}

export function getSitemapEntries() {
  const docs = getDocuments();
  return docs
    .filter((d) => canEnterSitemap(d, getLocale(d.locale), docs))
    .map((d) => documentPath(d));
}

/** Whether this locale may appear in sitemap / hreflang (thin locales are excluded). */
export function localeAllowsIndex(code: string): boolean {
  return isLocaleSitemapEligible(getLocale(code), getDocuments());
}

export function assertPublishableOrThrow(): void {
  const bad = validateAll().filter(({ doc, issues }) => {
    if (doc.state !== "published" || doc.indexPolicy !== "index") return false;
    return issues.some((i) => i.severity === "error");
  });
  if (bad.length) {
    const msg = bad
      .map(
        ({ doc, issues }) =>
          `${doc.id}: ${issues
            .filter((i) => i.severity === "error")
            .map((i) => i.code)
            .join(", ")}`
      )
      .join("\n");
    throw new Error(`Publish validation failed:\n${msg}`);
  }
}

export interface SearchIndexEntry {
  id: string;
  href: string;
  title: string;
  h1: string;
  description: string;
  template: string;
  category: string;
  reviewedAt: string;
  /** Flattened text for client-side matching (title/h1/desc/answer/faq). */
  haystack: string;
}

function blockSearchText(doc: SeoDocument): string {
  const parts: string[] = [];
  for (const block of doc.blocks) {
    if (block.type === "answer") parts.push(block.text);
    else if (block.type === "facts") {
      for (const item of block.items) parts.push(item.label, item.value);
    } else if (block.type === "steps") {
      if (block.context) parts.push(block.context);
      for (const step of block.items) {
        parts.push(step.text);
        if (step.verify) parts.push(step.verify);
      }
    } else if (block.type === "faq") {
      for (const item of block.items) parts.push(item.question, item.answer);
    } else if (block.type === "comparison") {
      parts.push(block.optionA, block.optionB, block.verdict);
      for (const row of block.rows) {
        parts.push(row.dimension, row.a, row.b);
      }
    } else if (block.type === "boundaries") {
      parts.push(...block.items);
    } else if (block.type === "map") {
      for (const item of block.items) parts.push(item.label);
    }
  }
  return parts.join(" ");
}

/** Locale-scoped published index for header / list search (UX only — pages stay crawlable). */
export function buildSearchIndex(locale: string): SearchIndexEntry[] {
  const docs = getDocumentsForLocale(locale)
    .filter((d) => d.state === "published" && d.indexPolicy === "index")
    .map((d) => ({
      id: d.id,
      href: documentPath(d),
      title: d.title,
      h1: d.h1,
      description: d.description,
      template: d.template,
      category: d.category,
      reviewedAt: d.reviewedAt,
      haystack: [
        d.title,
        d.h1,
        d.description,
        d.slug,
        d.category,
        blockSearchText(d),
      ]
        .join(" ")
        .toLowerCase(),
    }));

  const segment = getLocale(locale)?.urlSegment ?? locale;
  /** Search words per tool: the registered intent phrases, so tools are found the way people ask. */
  const toolWords: Record<string, string> = {
    position: "I_PS_CALCULATOR",
    slang: "I_TOOL_TRADING_SLANG",
  };
  const tools: SearchIndexEntry[] = siteToolLinks({
    localeSegment: segment,
    locale,
  }).map((tool) => {
    const intent = getIntent(toolWords[tool.id] ?? "");
    return {
      id: `tool_${tool.id}`,
      href: tool.href,
      title: tool.label,
      h1: tool.label,
      description: tool.description,
      template: "tool",
      category: "tools",
      // Tools sort ahead of articles.
      reviewedAt: "2099-01-01",
      haystack: [
        tool.label,
        tool.description,
        intent?.canonicalPhrase ?? "",
        ...(intent?.synonymCluster ?? []),
      ]
        .join(" ")
        .toLowerCase(),
    };
  });

  return [...tools, ...docs].sort((a, b) =>
    a.reviewedAt < b.reviewedAt ? 1 : -1
  );
}

/** Public path for the lazy-loaded search index JSON file. */
export function searchIndexPath(localeOrSegment: string): string {
  const segment =
    getLocale(localeOrSegment)?.urlSegment ?? localeOrSegment;
  return `/search/${segment}.json`;
}
