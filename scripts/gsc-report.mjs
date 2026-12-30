/**
 * Join Google Search Console CSV exports with site content, intents,
 * funnel roles, and 90-day freshness checks to guide the next BUILD.md batch.
 *
 * Reusable module (`analyzeGsc`) + CLI:
 *   node scripts/gsc-report.mjs <pages.csv> [--queries <queries.csv>] [--prev <prev-pages.csv>] [--out <report.md>]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const content = path.join(root, "content");

/** RFC-4180 CSV parser (handles BOM, quoted commas, doubled quotes, CRLF/LF). */
export function parseCsv(text) {
  const clean = String(text ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (clean[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

function parseNumber(val) {
  const s = String(val ?? "").trim().replace(/,/g, "");
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function parseCtr(val) {
  const s = String(val ?? "").trim();
  if (!s) return 0;
  if (s.endsWith("%")) {
    const n = Number(s.slice(0, -1).replace(/,/g, ""));
    return Number.isFinite(n) ? n / 100 : 0;
  }
  const n = Number(s.replace(/,/g, ""));
  if (!Number.isFinite(n)) return 0;
  return n > 1 ? n / 100 : n;
}

function findCol(headers, candidates) {
  const norm = headers.map((h) => h.trim().toLowerCase());
  for (const c of candidates) {
    const idx = norm.indexOf(c);
    if (idx >= 0) return idx;
  }
  return -1;
}

function parseGscTable(csvText, kind, sourceLabel = "") {
  const rows = parseCsv(csvText);
  if (rows.length < 2) return [];
  const headers = rows[0];
  const keyIdx =
    kind === "pages"
      ? findCol(headers, [
          "top pages",
          "page",
          "url",
          "排名靠前的网页",
          "热门网页",
          "网页",
          "排名靠前的網頁",
          "熱門網頁",
          "網頁",
        ])
      : findCol(headers, [
          "top queries",
          "query",
          "排名靠前的查询",
          "热门查询",
          "查询",
          "查询数",
          "排名靠前的查詢",
          "熱門查詢",
          "查詢",
          "查詢數",
        ]);
  const clicksIdx = findCol(headers, ["clicks", "点击次数", "点击", "點擊次數", "點擊"]);
  const impIdx = findCol(headers, ["impressions", "展示次数", "展示", "展示次數"]);
  const ctrIdx = findCol(headers, ["ctr", "点击率", "點擊率"]);
  const posIdx = findCol(headers, ["position", "平均排名", "排名"]);

  if (keyIdx < 0 || clicksIdx < 0 || impIdx < 0) {
    throw new Error(
      `无法识别 GSC ${kind} 表头${sourceLabel ? ` (${sourceLabel})` : ""}：${headers.join(", ")}`
    );
  }

  return rows.slice(1).map((r) => {
    const clicks = parseNumber(r[clicksIdx]);
    const impressions = parseNumber(r[impIdx]);
    const ctr = ctrIdx >= 0 ? parseCtr(r[ctrIdx]) : impressions > 0 ? clicks / impressions : 0;
    const position = posIdx >= 0 ? parseNumber(r[posIdx]) : 0;
    return {
      key: String(r[keyIdx] ?? "").trim(),
      clicks,
      impressions,
      ctr,
      position,
    };
  });
}

import { loadSiteConfig, pickLocaleValue } from "./lib/load-config.mjs";

const SITE_CFG = loadSiteConfig();
const FRESHNESS_CATS = new Set(SITE_CFG.gsc?.freshnessCategories || []);

function normalizePath(rawUrl) {
  const s = String(rawUrl ?? "").trim();
  if (!s) return "/";
  try {
    const u =
      s.startsWith("http://") || s.startsWith("https://")
        ? new URL(s)
        : new URL(s.startsWith("/") ? s : `/${s}`, SITE_CFG.siteUrl);
    let p = u.pathname || "/";
    if (!p.endsWith("/")) p += "/";
    return p;
  } catch {
    return s.startsWith("/") ? (s.endsWith("/") ? s : `${s}/`) : `/${s}/`;
  }
}

function walkJson(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkJson(full));
    else if (ent.name.endsWith(".json")) out.push(full);
  }
  return out;
}

/** Run full 7-dimension GSC analysis against live site content & funnel metadata. */
export function analyzeGsc({
  pagesCsv,
  queriesCsv = "",
  prevCsv = "",
  pagesLabel = "Pages.csv",
  queriesLabel = "",
  prevLabel = "",
}) {
  if (!String(pagesCsv ?? "").trim()) {
    throw new Error("请提供 Pages.csv 内容");
  }

  const registry = JSON.parse(
    fs.readFileSync(path.join(content, "locales", "registry.json"), "utf8")
  );
  const funnelMeta = JSON.parse(
    fs.readFileSync(path.join(content, "meta", "funnel-roles.json"), "utf8")
  );
  const funnelRoles = funnelMeta.roles || {};
  const nudgeSet = new Set(funnelMeta.registerNudgeSlugs || []);
  const intents = walkJson(path.join(content, "intents")).flatMap((f) => {
    const data = JSON.parse(fs.readFileSync(f, "utf8"));
    return data.intents || [];
  });
  const intentById = new Map(intents.map((i) => [i.id, i]));
  const localeByCode = new Map(registry.locales.map((l) => [l.code, l]));

  const docByPath = new Map();
  const docsList = [];
  for (const file of walkJson(path.join(content, "documents"))) {
    const d = JSON.parse(fs.readFileSync(file, "utf8"));
    if (d.state !== "published" || d.indexPolicy !== "index") continue;
    const loc = localeByCode.get(d.locale);
    if (!loc?.enabled) continue;
    const seg = loc.urlSegment || d.locale;
    const urlPath = `/${seg}/${d.slug}/`;
    const intent = intentById.get(d.intentId);
    const role = d.funnelRole || funnelRoles[d.slug] || "unknown";
    const item = {
      path: urlPath,
      editKey: `${d.locale}/${d.slug}`,
      locale: d.locale,
      slug: d.slug,
      template: d.template,
      category: d.category,
      funnelRole: role,
      hasNudge: nudgeSet.has(d.slug),
      reviewedAt: d.reviewedAt || "",
      riskLevel: intent?.riskLevel || "medium",
      h1: d.h1 || d.title || d.slug,
    };
    docByPath.set(urlPath, item);
    docsList.push(item);
  }

  // Register non-document indexable pages so they are recognized cleanly.
  for (const loc of registry.locales.filter((l) => l.enabled && l.defaultIndexPolicy === "index")) {
    const seg = loc.urlSegment || loc.code;
    const specials = [
      { path: `/${seg}/`, template: "home", role: "hub", h1: `${loc.code} Home` },
      { path: `/${seg}/about/`, template: "brand", role: "concept", h1: `${loc.code} About` },
    ];
    if (SITE_CFG.tools?.enabled && (SITE_CFG.tools.items || []).length > 0) {
      specials.push({ path: `/${seg}/tools/`, template: "hub", role: "hub", h1: `${loc.code} Tools` });
      for (const tool of SITE_CFG.tools.items) {
        specials.push({
          path: `/${seg}/tools/${tool.slug}/`,
          template: "tool",
          role: "concept",
          h1: `${loc.code} ${pickLocaleValue(tool.label, loc.code, tool.slug)}`,
        });
      }
    }
    for (const s of specials) {
      if (!docByPath.has(s.path)) {
        docByPath.set(s.path, {
          path: s.path,
          editKey: "",
          locale: loc.code,
          slug: s.path,
          template: s.template,
          category: "site",
          funnelRole: s.role,
          hasNudge: false,
          reviewedAt: "",
          riskLevel: "low",
          h1: s.h1,
        });
      }
    }
  }

  const pagesRows = parseGscTable(pagesCsv, "pages", pagesLabel);
  const pageStats = new Map();
  for (const r of pagesRows) {
    const p = normalizePath(r.key);
    const existing = pageStats.get(p);
    if (!existing) {
      pageStats.set(p, { ...r, path: p });
    } else {
      const impressions = existing.impressions + r.impressions;
      const clicks = existing.clicks + r.clicks;
      const position =
        impressions > 0
          ? (existing.position * existing.impressions + r.position * r.impressions) / impressions
          : existing.position;
      pageStats.set(p, {
        path: p,
        clicks,
        impressions,
        ctr: impressions > 0 ? clicks / impressions : 0,
        position,
      });
    }
  }

  const enrichedPages = [...pageStats.values()].map((s) => {
    const meta = docByPath.get(s.path);
    const guessedLocale = s.path.split("/").filter(Boolean)[0] || "other";
    return {
      ...s,
      locale: meta?.locale || (localeByCode.has(guessedLocale) ? guessedLocale : "other"),
      funnelRole: meta?.funnelRole || "other",
      template: meta?.template || "other",
      hasNudge: Boolean(meta?.hasNudge),
      h1: meta?.h1 || "",
      editKey: meta?.editKey || "",
      known: Boolean(meta),
    };
  });

  const fmtPct = (v) => `${(v * 100).toFixed(2)}%`;
  const fmtPos = (v) => (v > 0 ? v.toFixed(1) : "-");
  const totalClicks = enrichedPages.reduce((a, b) => a + b.clicks, 0);
  const totalImp = enrichedPages.reduce((a, b) => a + b.impressions, 0);
  const totalCtr = totalImp > 0 ? totalClicks / totalImp : 0;
  const avgPos =
    totalImp > 0
      ? enrichedPages.reduce((a, b) => a + b.position * b.impressions, 0) / totalImp
      : 0;

  const generatedAt = new Date().toISOString().slice(0, 10);

  // 1. Locale x FunnelRole summary
  const bucketMap = new Map();
  for (const p of enrichedPages) {
    const k = `${p.locale}::${p.funnelRole}`;
    if (!bucketMap.has(k)) {
      bucketMap.set(k, {
        locale: p.locale,
        role: p.funnelRole,
        count: 0,
        clicks: 0,
        impressions: 0,
        posSum: 0,
      });
    }
    const b = bucketMap.get(k);
    b.count += 1;
    b.clicks += p.clicks;
    b.impressions += p.impressions;
    b.posSum += p.position * p.impressions;
  }
  const buckets = [...bucketMap.values()]
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .map((b) => ({
      locale: b.locale,
      role: b.role,
      count: b.count,
      clicks: b.clicks,
      impressions: b.impressions,
      ctr: b.impressions > 0 ? b.clicks / b.impressions : 0,
      position: b.impressions > 0 ? b.posSum / b.impressions : 0,
    }));

  // 2. Striking distance
  const striking = enrichedPages
    .filter((p) => p.impressions >= 20 && p.position >= 8 && p.position <= 20)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 15);

  // 3. Low CTR at high rank
  const lowCtr = enrichedPages
    .filter((p) => p.impressions >= 50 && p.position > 0 && p.position <= 12 && p.ctr < 0.02)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 15);

  // 4. Internal link pass candidates
  const linkPass = enrichedPages
    .filter(
      (p) =>
        p.known &&
        p.funnelRole !== "conversion" &&
        p.funnelRole !== "other" &&
        (p.clicks > 0 || p.impressions >= 30)
    )
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, 15)
    .map((p) => ({
      ...p,
      tip: p.hasNudge
        ? "已有引导条；检查 answer 内链是否直达对应转化文"
        : "考虑加入 registerNudgeSlugs 或强化 answer 站内两跳链接",
    }));

  // 5. Stale 90-day review & decay sweep
  const STALE_DAYS = 90;
  const staleDocs = docsList
    .filter((d) => FRESHNESS_CATS.has(d.category) || d.riskLevel === "high")
    .map((d) => {
      const ms = d.reviewedAt ? Date.now() - Date.parse(`${d.reviewedAt}T00:00:00Z`) : Infinity;
      const days = Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : 999;
      return { ...d, days };
    })
    .filter((d) => d.days > STALE_DAYS)
    .sort((a, b) => b.days - a.days)
    .slice(0, 20);

  let decayed = [];
  if (String(prevCsv ?? "").trim()) {
    const prevRows = parseGscTable(prevCsv, "pages", prevLabel);
    const prevMap = new Map();
    for (const r of prevRows) {
      const p = normalizePath(r.key);
      const ex = prevMap.get(p);
      prevMap.set(p, {
        clicks: (ex?.clicks ?? 0) + r.clicks,
        impressions: (ex?.impressions ?? 0) + r.impressions,
      });
    }
    decayed = enrichedPages
      .map((cur) => {
        const prev = prevMap.get(cur.path) || { clicks: 0, impressions: 0 };
        const action =
          cur.funnelRole === "conversion" || cur.funnelRole === "reminder"
            ? "优先刷新官方规则/截图与 title"
            : cur.position > 15
              ? "评估强化内链或与近义页合并"
              : "微调 title/answer 提升 CTR";
        return {
          ...cur,
          prevClicks: prev.clicks,
          deltaClicks: cur.clicks - prev.clicks,
          deltaImp: cur.impressions - prev.impressions,
          action,
        };
      })
      .filter((x) => x.deltaClicks < 0)
      .sort((a, b) => a.deltaClicks - b.deltaClicks)
      .slice(0, 15);
  }

  // 6. High-intent query opportunities
  let highIntent = [];
  if (String(queriesCsv ?? "").trim()) {
    const queries = parseGscTable(queriesCsv, "queries", queriesLabel);
    const HIGH_INTENT_RE = new RegExp(
      SITE_CFG.gsc?.highIntentPattern ||
        "pricing|setup|how to|compare|vs|calculator|alternative|billing|deploy|教程|定价|对比|计算器",
      "i"
    );
    const knownPhrases = intents
      .flatMap((i) => [i.canonicalPhrase, ...(i.synonymCluster || [])])
      .map((s) => String(s || "").toLowerCase().trim())
      .filter(Boolean);

    highIntent = queries
      .filter((q) => HIGH_INTENT_RE.test(q.key))
      .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks)
      .slice(0, 25)
      .map((q) => {
        const ql = q.key.toLowerCase();
        const covered = knownPhrases.some((p) => p === ql || (ql.length >= 4 && p.includes(ql)));
        return {
          query: q.key,
          clicks: q.clicks,
          impressions: q.impressions,
          ctr: q.ctr,
          position: q.position,
          covered,
        };
      });
  }

  // 7. Zero-impression coverage by locale
  const zeroByLocaleMap = new Map();
  for (const d of docsList) {
    const s = pageStats.get(d.path);
    if (!s || s.impressions === 0) {
      zeroByLocaleMap.set(d.locale, (zeroByLocaleMap.get(d.locale) || 0) + 1);
    }
  }
  const zeroByLocale = registry.locales
    .filter((l) => l.enabled)
    .map((loc) => ({
      locale: loc.code,
      totalDocs: docsList.filter((d) => d.locale === loc.code).length,
      zeroImpressions: zeroByLocaleMap.get(loc.code) || 0,
    }));

  // Render Markdown brief
  const lines = [];
  lines.push(`# GSC 数据分析简报（${SITE_CFG.siteName}）`);
  lines.push("");
  lines.push(`- 生成时间：${generatedAt}`);
  lines.push(`- 数据源 Pages：\`${pagesLabel}\`（${enrichedPages.length} 条路径）`);
  if (queriesLabel || queriesCsv) lines.push(`- 数据源 Queries：\`${queriesLabel || "Queries.csv"}\``);
  if (prevLabel || prevCsv) lines.push(`- 上期对比 Pages：\`${prevLabel || "Prev-Pages.csv"}\``);
  lines.push(
    `- 汇总：**${totalClicks}** 点击 · **${totalImp}** 展示 · CTR **${fmtPct(totalCtr)}** · 加权平均排名 **${fmtPos(avgPos)}**`
  );
  lines.push("");

  lines.push("## 1. 语种 × 漏斗角色表现");
  lines.push("");
  lines.push("| 语种 | 漏斗角色 | 有数据页数 | 点击 | 展示 | CTR | 加权排名 |");
  lines.push("|---|---|---:|---:|---:|---:|---:|");
  for (const b of buckets) {
    lines.push(
      `| ${b.locale} | ${b.role} | ${b.count} | ${b.clicks} | ${b.impressions} | ${fmtPct(b.ctr)} | ${fmtPos(b.position)} |`
    );
  }
  lines.push("");

  lines.push("## 2. 冲首页机会池（排名 8–20 且展示 ≥ 20）");
  lines.push("");
  if (!striking.length) {
    lines.push("_当前数据中暂无满足条件的页面。_");
  } else {
    lines.push("| 页面 | 角色 | 点击 | 展示 | CTR | 排名 |");
    lines.push("|---|---|---:|---:|---:|---:|");
    for (const p of striking) {
      lines.push(
        `| \`${p.path}\` | ${p.funnelRole} | ${p.clicks} | ${p.impressions} | ${fmtPct(p.ctr)} | ${fmtPos(p.position)} |`
      );
    }
  }
  lines.push("");

  lines.push("## 3. 高曝光低点击优化池（排名 ≤ 12、展示 ≥ 50、CTR < 2%）");
  lines.push("");
  if (!lowCtr.length) {
    lines.push("_当前数据中暂无满足条件的页面。_");
  } else {
    lines.push("| 页面 | 角色 | 点击 | 展示 | CTR | 排名 |");
    lines.push("|---|---|---:|---:|---:|---:|");
    for (const p of lowCtr) {
      lines.push(
        `| \`${p.path}\` | ${p.funnelRole} | ${p.clicks} | ${p.impressions} | ${fmtPct(p.ctr)} | ${fmtPos(p.position)} |`
      );
    }
  }
  lines.push("");

  lines.push("## 4. 内链回流候选（有流量的非转化页 → 加强向注册页两跳）");
  lines.push("");
  if (!linkPass.length) {
    lines.push("_暂无明显有流量的非转化页。_");
  } else {
    lines.push("| 页面 | 角色 | 已有 Nudge? | 点击 | 展示 | 建议 |");
    lines.push("|---|---|---|---:|---:|---|");
    for (const p of linkPass) {
      lines.push(
        `| \`${p.path}\` | ${p.funnelRole} | ${p.hasNudge ? "是" : "否"} | ${p.clicks} | ${p.impressions} | ${p.tip} |`
      );
    }
  }
  lines.push("");

  lines.push("## 5. 衰减清扫 & 90 天复核提醒");
  lines.push("");
  lines.push(`### 5.1 交易所/高风险页复核超 ${STALE_DAYS} 天（共 ${staleDocs.length} 篇，展示前 20）`);
  lines.push("");
  if (!staleDocs.length) {
    lines.push(`_全部交易所与高风险页面均在 ${STALE_DAYS} 天内复核过。_`);
  } else {
    lines.push("| 页面 | 最近复核 | 已过天数 |");
    lines.push("|---|---|---:|");
    for (const d of staleDocs) {
      lines.push(`| \`${d.path}\` | ${d.reviewedAt || "未填"} | ${d.days} |`);
    }
  }
  lines.push("");

  if (String(prevCsv ?? "").trim()) {
    lines.push("### 5.2 较上期点击下滑页面（Decay Sweep Top 15）");
    lines.push("");
    if (!decayed.length) {
      lines.push("_未发现较上期点击下滑的页面。_");
    } else {
      lines.push("| 页面 | 上期点击 | 本期点击 | 变化 | 本期排名 | 建议动作 |");
      lines.push("|---|---:|---:|---:|---:|---|");
      for (const d of decayed) {
        lines.push(
          `| \`${d.path}\` | ${d.prevClicks} | ${d.clicks} | ${d.deltaClicks} | ${fmtPos(d.position)} | ${d.action} |`
        );
      }
    }
    lines.push("");
  }

  if (String(queriesCsv ?? "").trim()) {
    lines.push("## 6. 高转化意图搜索词（按展示 Top 25，用于 BUILD.md 选题）");
    lines.push("");
    if (!highIntent.length) {
      lines.push("_Queries CSV 中未匹配到高转化意向词根。_");
    } else {
      lines.push("| 搜索词 | 点击 | 展示 | CTR | 排名 | 站内意图库是否已登记相近说法 |");
      lines.push("|---|---:|---:|---:|---:|---|");
      for (const q of highIntent) {
        lines.push(
          `| ${q.query.replace(/\|/g, "\\|")} | ${q.clicks} | ${q.impressions} | ${fmtPct(q.ctr)} | ${fmtPos(q.position)} | ${q.covered ? "已有近似登记（先查近义再决定扩/改）" : "未见完全匹配（候选新词或补 FAQ）"} |`
        );
      }
    }
    lines.push("");
  }

  lines.push("## 7. 0 曝光文档数（按语种统计）");
  lines.push("");
  lines.push("| 语种 | 已发布可索引文档 | 0 曝光文档数 |");
  lines.push("|---|---:|---:|");
  for (const z of zeroByLocale) {
    lines.push(`| ${z.locale} | ${z.totalDocs} | ${z.zeroImpressions} |`);
  }
  lines.push("");

  return {
    ok: true,
    generatedAt,
    summary: {
      paths: enrichedPages.length,
      clicks: totalClicks,
      impressions: totalImp,
      ctr: totalCtr,
      avgPosition: avgPos,
    },
    buckets,
    striking,
    lowCtr,
    linkPass,
    staleDocs,
    decayed,
    highIntent,
    zeroByLocale,
    markdown: `${lines.join("\n")}\n`,
  };
}

/* ---------- CLI entrypoint ---------- */

function printUsage() {
  console.log(`${SITE_CFG.siteName} GSC 作战简报生成器

用法:
  npm run gsc:report -- <Pages.csv> [--queries <Queries.csv>] [--prev <Prev-Pages.csv>] [--out <tmp/gsc-report.md>]

步骤:
  1. 在 Google Search Console -> 效果(Performance) -> 导出 CSV (Pages.csv / Queries.csv)
  2. 运行上面命令（仅传 Pages.csv 也可；传 --queries 可识别高转化搜索词缺口；传 --prev 可做衰减对比）
  3. 输出默认写入 tmp/gsc-report.md，可直接把结果贴进 BUILD.md 选下一批页面`);
}

function resolveInput(p) {
  const full = path.resolve(process.cwd(), p);
  if (!fs.existsSync(full)) {
    console.error(`Error: file not found: ${full}`);
    process.exit(1);
  }
  return full;
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const rawArgs = process.argv.slice(2);
  if (rawArgs.includes("--help") || rawArgs.includes("-h")) {
    printUsage();
    process.exit(0);
  }

  let pagesPath = "";
  let queriesPath = "";
  let prevPath = "";
  let outPath = path.join(root, "tmp", "gsc-report.md");

  for (let i = 0; i < rawArgs.length; i += 1) {
    const a = rawArgs[i];
    if (a === "--queries" && rawArgs[i + 1]) {
      queriesPath = rawArgs[++i];
    } else if (a === "--prev" && rawArgs[i + 1]) {
      prevPath = rawArgs[++i];
    } else if (a === "--out" && rawArgs[i + 1]) {
      outPath = rawArgs[++i];
    } else if (!a.startsWith("-") && !pagesPath) {
      pagesPath = a;
    }
  }

  if (!pagesPath) {
    printUsage();
    process.exit(0);
  }

  try {
    const pFull = resolveInput(pagesPath);
    const qFull = queriesPath ? resolveInput(queriesPath) : "";
    const prevFull = prevPath ? resolveInput(prevPath) : "";
    const result = analyzeGsc({
      pagesCsv: fs.readFileSync(pFull, "utf8"),
      queriesCsv: qFull ? fs.readFileSync(qFull, "utf8") : "",
      prevCsv: prevFull ? fs.readFileSync(prevFull, "utf8") : "",
      pagesLabel: path.relative(root, pFull),
      queriesLabel: qFull ? path.relative(root, qFull) : "",
      prevLabel: prevFull ? path.relative(root, prevFull) : "",
    });
    const resolvedOut = path.resolve(process.cwd(), outPath);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, result.markdown, "utf8");
    console.log(
      `GSC report written → ${path.relative(root, resolvedOut)} (${result.summary.clicks} clicks, ${result.summary.impressions} impressions; striking=${result.striking.length}, lowCtr=${result.lowCtr.length}, linkPass=${result.linkPass.length}, stale=${result.staleDocs.length})`
    );
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
