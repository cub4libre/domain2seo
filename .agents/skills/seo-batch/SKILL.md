---
name: seo-batch
description: >-
  Run a data-driven domain2seo content batch end-to-end: inspect GSC data via
  gsc:report, draft a single-owner BUILD.md contract, author/localize pages
  with real Information Gain, verify with seo-check, and log a 28-day handoff.
---

# Data-Driven SEO Batch Workflow (`seo-batch`)

1. **Inspect Search Signals**: run `npm run gsc:report -- <Pages.csv> --queries <Queries.csv>` (or inspect `tmp/gsc-report.md`) to pick 1–3 high-ROI strike-zone pages (pos 8–20), CTR fixes, or uncovered intent gaps.
2. **Draft a Single-Owner Contract**: copy `docs/templates/BUILD.template.md`, lock one intent per URL, assign `funnelRole`, and specify the exact original proof (worked math, checkable steps, tool, or verified screenshots) before writing.
3. **Author & Sync**:
   - Write in `sourceLocale` first (`site.config.json`), then rewrite natively (never raw machine translation) into other enabled locales.
   - Sync `content/intents/*.json`, `content/meta/funnel-roles.json`, hub `map` items, and `relations`.
   - Generate covers via `npm run cover:auto` (or custom artwork at `1280×720`).
   - Run `npm run i18n:stamp` when all locales are synced.
4. **Verify**: run every stage of `.agents/skills/seo-check/SKILL.md`.
5. **Log 28-Day Review**: copy `docs/handoff/TEMPLATE.md` to `docs/handoff/YYYY-MM-<topic>.md` with baseline GSC clicks/impressions/position and review date `+28 days`.
