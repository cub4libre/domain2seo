# domain2seo

**Bring a domain. Ship a Google-proof, agent-native SEO & GEO site at \$0 hosting cost.**

[English](README.md) · [简体中文](README.zh-CN.md)

`domain2seo` is a lightweight Astro static-site engineering framework built specifically for **AI coding workflows** (Cursor, Antigravity, Claude Code) and **Google's modern ranking systems** (Information Gain, Query Fan-Out, Navboost, strict anti-cannibalization).

Instead of churning out fragile AI-slop blogs that get wiped out by Core/Spam updates, `domain2seo` wraps your content in **machine-enforced SEO gates**, a **dev-only local Studio + GSC Cockpit**, and **single-file configuration** (`site.config.json`) — with only **3 runtime dependencies** (`astro`, `@astrojs/sitemap`, `sharp`).

---

## Why `domain2seo`?

| Pain Point | Typical Blog / AI Auto-Blogger | `domain2seo` |
|---|---|---|
| **Keyword Cannibalization** | Multiple posts fight for the same query | **Hard intent gate** (`audit:content`) catches exact matches, substrings, and Jaccard near-synonyms before build |
| **AI Slop / Thin Content** | Generic paragraphs, zero proof, wiped by Core Updates | Structured blocks (`answer` / `facts` / `steps` + `verify` / `comparison` / `boundaries` / `faq`) + length & promise guards |
| **Multi-Locale Drift** | Broken cross-locale links & forgotten translations | Built-in **`i18n:check` / `--fix` / `--stamp`** hash ledger; single-locale works out of the box |
| **Monetization Spam** | Affiliate links blasted everywhere, hurting trust | Configurable **Two-Hop Funnel** (`conversion` / `reminder` / `hub` / `concept`) with automated leak audits & `rel="sponsored nofollow"` |
| **Operations & GSC Loop** | Spreadsheet chaos | Local dev-only **Studio** (`/studio/ops/`, Writer, Knowledge Graph, **GSC CSV Cockpit**) — strictly excluded from `dist/` |
| **Performance & Hosting Cost** | Heavy CMS + paid VPS | Static HTML, **Lighthouse 4×100**, `llms.txt` AI-ready, **Cloudflare Workers Static Assets free tier** (up to 20,000 files) |

---

## Production Showcase

This framework powers **[edge2trade.com](https://edge2trade.com)** in production:

- **100% Index Rate**: `246 / 246` sitemap URLs indexed in Google Search Console across 5 locales (`en`, `zh-CN`, `zh-TW`, `ko`, `vi`), with **0 pages dropped** across the December 2026 Core & Spam Updates.
- **PageSpeed Insights**: **100 / 100 / 100 / 100** (Performance, Accessibility, Best Practices, SEO) on both Desktop & Mobile, plus full AI agent crawlability (`llms.txt`, JSON-LD `Article` + `HowTo` + `FAQPage` + `BreadcrumbList`).
- **\$0/month Hosting**: deployed to Cloudflare Workers Static Assets via `npm run deploy:cf`.

---

## Quick Start (5 Minutes — Just Bring a Domain)

### 1. Clone & install

```bash
git clone https://github.com/cub4libre/domain2seo.git my-seo-site
cd my-seo-site
npm install
```

### 2. Run the interactive setup wizard

```bash
npm run init
```

Answer 6 prompts (brand name, your domain, locales — single-locale `en` or multi-locale like `en,zh-CN`, optional two-hop funnel & promo code, Cloudflare Worker name). It updates `site.config.json`, `content/locales/registry.json`, `wrangler.jsonc`, and `public/robots.txt` automatically.

### 3. Build brand icons & zero-API covers

```bash
npm run icons:build
npm run cover:auto
```

Uses `sharp` (already installed) to generate `favicon.svg`, `logo.png`, `og-default.png`, and crisp `1280×720` editorial covers for every article — no paid image API keys required.

### 4. Open Local Studio or write with your AI Agent

```bash
npm run work
```

Opens `http://127.0.0.1:4321/studio/ops/` locally (never exposed in production builds):
- **`/studio/ops/`** — Site health dashboard, funnel distribution, stale review alerts
- **`/studio/`** — Visual block editor with live SEO preflight rules
- **`/studio/gsc/`** — Drop Google Search Console `Pages.csv` & `Queries.csv` to spot strike-zone opportunities (pos 8–20) and decay
- **`/studio/graph/`** — Internal linking & cluster graph visualizer

Or simply open this repo in **Cursor / Antigravity / Claude Code** — `AGENTS.md`, `.agents/skills/seo-batch`, `.agents/skills/seo-check`, and `.agents/rules/impact-analysis-contract.md` are pre-wired so your AI agent writes clean, gate-passing pages out of the box.

### 5. Run all pre-deploy gates & ship to Cloudflare (\$0/mo)

```bash
npm run audit
npx wrangler login        # one-time auth
npm run deploy:cf
```

Bind your custom domain in Cloudflare Workers & Pages → submit `https://yourdomain.com/sitemap-index.xml` to Google Search Console → done.

---

## Single-File Configuration (`site.config.json`)

Everything specific to your brand lives in [`site.config.json`](site.config.json):
- `siteName`, `siteUrl`, `sourceLocale`, `defaultLocale`, `copy`
- `categories[]` — drives top nav, home sections, `/topics/{slug}/` SEO titles, and cover color palettes
- `funnel` — toggle `enabled: true | false`, configure `promoCode`, `codedUrlPatterns`, `conversionCtas`, and `nudge`
- `tools` — toggle `enabled: true | false` for browser-side interactive calculators (includes a working SaaS Pricing Calculator demo)
- `gsc` — customize `highIntentPattern` and `freshnessCategories` for your niche

---

## Architecture Overview

```text
domain2seo/
├── site.config.json               # Single source of truth for your domain & niche
├── AGENTS.md                      # AI-agent constitution & locked rules
├── .agents/
│   ├── rules/impact-analysis-contract.md
│   └── skills/{seo-batch,seo-check}/
├── content/
│   ├── locales/registry.json      # Toggle single or multi-locale editions
│   ├── meta/funnel-roles.json     # Two-hop funnel catalog
│   ├── hubs/ & intents/           # Anti-cannibalization intent registry
│   └── documents/{locale}/        # Structured JSON pages (demo: IndieKit)
├── content-framework/             # Schema, templates, validation rules
├── integrations/                  # Astro hooks: sitemap filter, WebP srcset, dev-only Studio API
├── scripts/                       # init, audit-content, check-html, i18n-sync, gsc-report, cover-auto
└── src/                           # Astro layouts, components, pages, tools, dev-only Studio UI
```

---

## Support & Sponsor

If `domain2seo` saved you weeks of SEO engineering or helped you launch a profitable site, buying the author a coffee (or server snacks) is deeply appreciated!

> **USDT · TRC20**: `TPJSPviHoXFsPfnjzmTbAZxpJNYvkVGksR`

```text
TPJSPviHoXFsPfnjzmTbAZxpJNYvkVGksR
```

---

## License

[MIT](LICENSE)
