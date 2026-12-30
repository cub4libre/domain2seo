---
name: seo-check
description: >-
  Pre-ship verification for domain2seo: automated content/i18n/build/HTML gates,
  editorial & funnel contract checks, and desktop + mobile browser verification.
---

# Pre-Ship Verification (`seo-check`)

Run all three stages before shipping any new/edited pages, funnel changes, or UI updates:

## Stage 1 — Automated Hard Gates

```bash
npm run audit:content
npm run i18n:check
npm run audit
```

Pass criteria:
- `audit:content`: 0 errors, no near-synonym collisions or funnel leaks.
- `i18n:check`: 0 missing, 0 stale, 0 wrong-locale link leaks across enabled locales.
- `audit` (`audit:content` -> `astro check` -> `astro build` -> `audit:html`): 0 errors, 0 new title/description length or duplicate warnings on edited routes.

## Stage 2 — Contract & Information Gain Check

1. **Answer-first**: opening `answer` block resolves the user's primary question in 2–4 sentences.
2. **Information Gain**: facts, worked examples, verification checks, and explicit boundaries exist; zero `[CHECK]` / `TODO` placeholders; zero ungrounded claims.
3. **Two-Hop Funnel**: when `funnel.enabled` is true, promo codes and coded partner URLs appear only on `conversion` pages (with voluntary + commission + live-terms disclosures) and never leak into `reminder` / `hub` / `concept` pages or `llms.txt`.

## Stage 3 — Rendered Browser Check (Desktop + Mobile)

Preview locally (`npm run preview` or `npm run dev`) at **Desktop (`1280×800`)** and **Mobile (`390×844`)**:
- HTTP 200, 0 console errors, 0 broken images (`naturalWidth > 0`).
- Zero horizontal overflow (`scrollWidth <= clientWidth`), including comparison tables, CTA boxes, and interactive calculators.
- Top nav stays single-row without wrapping; `ConversionCta` copy button toggles state; `RegisterNudge` links stay on-site.
