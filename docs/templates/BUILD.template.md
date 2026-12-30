# BUILD Contract Template

- **Batch ID**: `YYYY-MM-<slug-or-topic>`
- **Goal**: _(e.g., Strike-zone CTR optimization / New intent cluster / Funnel capture)_
- **GSC Evidence**: _(reference `tmp/gsc-report.md` baseline clicks, impressions, position)_

## Target Pages

| URL | Target Query | Template / Funnel Role | Planned Information Gain / Original Proof |
|---|---|---|---|
| `/en/<slug>/` | `<primary query>` | `do` / `concept` | _(worked math / checklist / calculator / verified steps)_ |

## Verification Checklist
- [ ] `npm run audit:content` (0 errors, 0 near-synonym collisions)
- [ ] `npm run i18n:check` (0 missing, 0 stale)
- [ ] `npm run audit` (0 errors, 0 new warnings)
- [ ] Desktop (`1280×800`) + Mobile (`390×844`) browser check passed
- [ ] Logged 28-day baseline in `docs/handoff/YYYY-MM-<topic>.md`
