# Writing & Two-Hop Funnel Contract (`10-writing-contract.md`)

## 1. One Intent = One Page

- Every document maps to a unique `intentId` in `content/intents/*.json`.
- Synonym phrasings stay in `synonymCluster` and FAQ blocks — never spin separate pages for minor wording variants.

## 2. Two-Hop Monetization Funnel (Optional via `site.config.json`)

When `funnel.enabled` is `true`, every published slug is registered in `content/meta/funnel-roles.json` with one of four roles:

| Role | Allowed to print `promoCode` / coded URLs? | UI Component | Linking Behavior |
|---|---|---|---|
| `conversion` | **Yes** (must include transparent disclosure) | Auto `ConversionCta` | Official partner entry + clear opt-out disclosure |
| `reminder` | **No** | Auto `RegisterNudge` (if listed) | Links on-site to a `conversion` guide |
| `hub` | **No** | Auto `RegisterNudge` (if listed) | Routes readers to spokes & `conversion` guides |
| `concept` | **No** | Auto `RegisterNudge` (if listed) | Pure education/comparison + on-site next step |

### Required Disclosures on `conversion` Pages
1. Using the promo code / partner link is **voluntary / optional**.
2. The site **may earn a commission** at no extra cost to the reader.
3. Live pricing, eligibility, and terms on the **official provider page always prevail**.
4. Outbound partner links automatically receive `rel="sponsored nofollow noopener noreferrer"`.
