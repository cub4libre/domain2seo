# Domain & Niche Rules (`docs/domain-rules.md`)

Fill this file with the professional boundaries, compliance rules, and fact-checking standards specific to your niche. AI agents reading `AGENTS.md` follow these constraints automatically.

## 1. Scope & Positioning

- **What this site covers**: _(e.g., independent SaaS pricing guides, developer tools, workflow checklists)_
- **What this site does NOT do**: _(e.g., no paid reviews, no guaranteed revenue claims, no legal/tax advice)_

## 2. Official Source & Freshness Rules

- Mark time-sensitive categories in `site.config.json` -> `gsc.freshnessCategories`.
- Every time-sensitive or `riskLevel: "high"` page must include `sources[]` with official URLs and `reviewedAt` stamped within 90 days.

## 3. Regional / Localization Notes

- Document any locale-specific rules, currencies, regulations, or banned phrases here so multi-locale rewrites stay accurate.
