# Impact Analysis Contract (Pre-Edit Global Check)

Before editing, refactoring, deleting, or adding features to code or configuration, follow two mandatory stages:

## Stage 1 — Global Impact Assessment (Blocking)

Inspect references across the codebase and output a concise **Impact Checklist**:
1. **Direct call chain**: which files, components, scripts, or routes consume the module being changed?
2. **State & data flow**: do `site.config.json`, document schema, `funnel-roles.json`, or API payloads change shape? Are downstream consumers compatible?
3. **Boundaries & leakage**: could Studio code leak into `dist/`, could promo codes leak into non-conversion pages or `llms.txt`, or could thin locales enter the sitemap?
4. **High-risk side effects**: list 1–3 concrete places that would break if edited in isolation.

## Stage 2 — Closed-Loop Implementation & Self-Check

1. Update all affected callers, types, configs, and scripts together — leave no half-wired code.
2. Run `npm run audit` (and `npm run i18n:check` when multi-locale docs change) and check off (✅) every Stage 1 item.

## High-Frequency Anchors in `domain2seo`

| Change Area | Linked Files & Gates to Check |
|---|---|
| `site.config.json` | `src/lib/site-config.ts`, `scripts/lib/load-config.mjs`, `astro.config.mjs`, `npm run audit` |
| Layouts / Routes / CTAs | `src/layouts/BaseLayout.astro`, `src/lib/{categories,conversion-cta,funnel-roles}.ts`, `scripts/check-html.mjs` |
| Funnel roles / New intents | `content/meta/funnel-roles.json`, `content/intents/*.json`, hub `map` & `relations`, `npm run audit:content` |
| Multi-locale docs | `content/locales/registry.json`, `scripts/i18n-sync.mjs` (`npm run i18n:check` / `npm run i18n:stamp`) |
| Local Studio | `integrations/studio-api.mjs`, `src/studio/`, `src/styles/studio*.css` (verify dev-only, 0 files in `dist/studio/`) |
