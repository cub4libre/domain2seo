/**
 * Dev content-graph helpers: relations + body internal links + translationKey gaps.
 */
import type { SeoDocument } from "./types";
import { documentPath, getDocuments, getEnabledLocales } from "./content";

const LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g;

function proseOf(doc: SeoDocument): string {
  const out: string[] = [];
  for (const b of doc.blocks || []) {
    if (b.type === "answer") out.push(b.text);
    if (b.type === "facts") {
      for (const f of b.items || []) out.push(f.value, f.note || "");
    }
    if (b.type === "steps") {
      for (const s of b.items || []) out.push(s.text, s.verify || "");
    }
    if (b.type === "comparison") {
      out.push(b.verdict || "");
      for (const r of b.rows || []) out.push(r.a, r.b);
    }
    if (b.type === "boundaries") out.push(...(b.items || []));
    if (b.type === "faq") {
      for (const q of b.items || []) out.push(q.question, q.answer);
    }
  }
  return out.filter(Boolean).join("\n");
}

export interface GraphNode {
  id: string;
  key: string;
  locale: string;
  slug: string;
  h1: string;
  template: string;
  category: string;
  state: string;
  translationKey: string;
  href: string;
  inbound: number;
  outbound: number;
  orphan: boolean;
  outboundOnly: boolean;
}

export interface GraphEdge {
  fromId: string;
  toId: string;
  kind: "relation" | "body";
  relationType?: string;
}

export interface TranslationGap {
  translationKey: string;
  present: string[];
  missing: string[];
  sampleH1: string;
}

export function buildContentGraph(localeFilter?: string) {
  const all = getDocuments();
  const docs = localeFilter
    ? all.filter((d) => d.locale === localeFilter)
    : all;
  const byId = new Map(all.map((d) => [d.id, d]));
  const byKey = new Map(all.map((d) => [documentPath(d), d]));
  // Also index without trailing-slash variants
  for (const d of all) {
    const p = documentPath(d);
    byKey.set(p.replace(/\/$/, ""), d);
  }

  const edges: GraphEdge[] = [];
  const outCount = new Map<string, number>();
  const inCount = new Map<string, number>();
  const bump = (m: Map<string, number>, id: string) => m.set(id, (m.get(id) || 0) + 1);

  for (const d of docs) {
    for (const r of d.relations || []) {
      if (!r.toDocumentId || !byId.has(r.toDocumentId)) continue;
      // Cross-locale relations still count for the from-node in this filter.
      edges.push({
        fromId: d.id,
        toId: r.toDocumentId,
        kind: "relation",
        relationType: r.type,
      });
      bump(outCount, d.id);
      bump(inCount, r.toDocumentId);
    }

    for (const m of proseOf(d).matchAll(LINK_RE)) {
      const href = m[2];
      if (!href.startsWith("/")) continue;
      const pathOnly = href.split(/[?#]/)[0];
      const target =
        byKey.get(pathOnly.endsWith("/") ? pathOnly : `${pathOnly}/`) ||
        byKey.get(pathOnly);
      if (!target || target.id === d.id) continue;
      edges.push({ fromId: d.id, toId: target.id, kind: "body" });
      bump(outCount, d.id);
      bump(inCount, target.id);
    }
  }

  const nodes: GraphNode[] = docs.map((d) => {
    const inbound = inCount.get(d.id) || 0;
    const outbound = outCount.get(d.id) || 0;
    return {
      id: d.id,
      key: `${d.locale}/${d.slug}`,
      locale: d.locale,
      slug: d.slug,
      h1: d.h1,
      template: d.template,
      category: d.category,
      state: d.state,
      translationKey: d.translationKey,
      href: documentPath(d),
      inbound,
      outbound,
      orphan: inbound === 0 && outbound === 0 && d.template !== "hub",
      outboundOnly: outbound > 0 && inbound === 0 && d.template !== "hub",
    };
  });

  const enabled = getEnabledLocales().map((l) => l.code);
  const byTk = new Map<string, SeoDocument[]>();
  for (const d of all) {
    if (!d.translationKey) continue;
    if (!byTk.has(d.translationKey)) byTk.set(d.translationKey, []);
    byTk.get(d.translationKey)!.push(d);
  }
  const gaps: TranslationGap[] = [];
  for (const [tk, group] of byTk) {
    const present = [...new Set(group.map((d) => d.locale))];
    const missing = enabled.filter((c) => !present.includes(c));
    if (!missing.length) continue;
    gaps.push({
      translationKey: tk,
      present,
      missing,
      sampleH1: group[0]?.h1 || tk,
    });
  }
  gaps.sort((a, b) => b.missing.length - a.missing.length);

  const labels = Object.fromEntries(
    all.map((d) => [d.id, d.h1 || d.slug] as const)
  );

  return {
    nodes,
    edges,
    labels,
    gaps,
    stats: {
      docs: nodes.length,
      edges: edges.length,
      orphans: nodes.filter((n) => n.orphan).length,
      outboundOnly: nodes.filter((n) => n.outboundOnly).length,
      gaps: gaps.length,
    },
  };
}
