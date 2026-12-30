# AGENTS.md — domain2seo Site Contract

This repository runs on **domain2seo** (Astro SSG + local Studio + automated SEO/GEO gates).
One search intent × one locale = one JSON document under `content/documents/{locale}/{slug}.json`.

## Single Source of Truth

- Site domain, brand, categories, monetization funnel, tools, and GSC rules live in [`site.config.json`](site.config.json).
- Active languages live in [`content/locales/registry.json`](content/locales/registry.json).
- Industry-specific boundaries and compliance rules live in [`docs/domain-rules.md`](docs/domain-rules.md).
- Funnel role assignments (`conversion` / `reminder` / `hub` / `concept`) live in [`content/meta/funnel-roles.json`](content/meta/funnel-roles.json).

## Locked Engineering Rules

1. **URLs**: `/{locale}/{slug}/` with `trailingSlash: "always"`.
2. **Root `/` shell**: intentionally `noindex,follow` with canonical pointing to `/{defaultLocale}/`.
3. **Thin locales**: locales without a hub or with `< 3` indexable docs stay out of sitemap automatically.
4. **One intent = one page**: never create near-synonym duplicate pages; `npm run audit:content` checks exact matches, substrings, and Jaccard similarity.
5. **Two-hop funnel (when `funnel.enabled` is true)**: only `funnelRole: "conversion"` pages may print the configured `promoCode` or `codedUrlPatterns`. `reminder` / `hub` / `concept` pages link on-site to conversion guides instead. See [`docs/seo-core/10-writing-contract.md`](docs/seo-core/10-writing-contract.md).
6. **Information Gain**: every article must deliver original structure, worked math, checkable steps, or clear boundaries — never reworded boilerplate. See [`docs/seo-core/09-inject-human-value.md`](docs/seo-core/09-inject-human-value.md).
7. **Studio stays local**: `/studio/*` routes are injected only in `astro dev` and never bundled into `dist/`.
8. **Impact Analysis Contract**: before any code/schema/config refactor, run Stage 1 (global impact checklist) → Stage 2 (closed-loop edits & self-check) per [`.agents/rules/impact-analysis-contract.md`](.agents/rules/impact-analysis-contract.md).
9. **Deploy only `dist/`**: verify with `npm run audit` before running `npm run deploy:cf`.

## Commands

```bash
npm run init                    # interactive domain & site setup wizard
npm run icons:build             # generate favicon/logo/og-default from site.config.json
npm run cover:auto              # generate 1280x720 covers for articles missing a cover
npm run work                    # start local dev Studio (/studio/ops/) on 127.0.0.1:4321
npm run audit:content           # schema, intent anti-cannibalization, and funnel audit
npm run i18n:check              # verify multi-locale sync against sourceLocale
npm run i18n:stamp              # update translation sync ledger after multi-locale edits
npm run audit                   # pre-deploy gate: content -> check -> build -> html
npm run gsc:report -- Pages.csv # join GSC exports with content & funnel roles -> tmp/gsc-report.md
npm run deploy:cf               # deploy static dist/ to Cloudflare Workers Static Assets
```
