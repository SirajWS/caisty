# STAGING.CHECKPOINT.2 — Companion Checkpoint Before System Restart

Local **staging-only** companion to POS `STAGING.CHECKPOINT.2`. **No push. No deploy. No merge.**

## Linked commits

| Repo | CHECKPOINT.1 (source) | Notes |
|---|---|---|
| `Caisty-Pos` | `bf07df7` | REFUND.4 reporting, Receipt History, I18N.1 Latin digits, PDF/CSV helpers |
| `caisty` (Cloud) | `e5e727e` | Portal/API finance, refunds page, POS history API, I18N.1 packages |

This document does **not** add Cloud source changes. Untracked `.tmp-*`, live verify scripts, screenshots, and export tooling remain **excluded** (see CHECKPOINT.1).

## Stashes

All existing Cloud stashes preserved untouched.

## Merchant acceptance defects (shared register)

Authoritative list lives in POS `docs/STAGING.CHECKPOINT.2.md`:

1. Incorrect Back to original receipt navigation  
2. Future side-by-side original + correction preview  
3. Duplicate currency in Receipt History  
4. Receipt History date / register filters  
5. Historical refund and reprint acceptance  
6. Daily Report quick-print consistency  
7. Cloud credential initialization and fallback  
8. CASH.1 issues  
9. PDF/CSV acceptance limitations (+ PDF.1 Arabic deferred)  
10. Remaining I18N.1 formatting paths  

## Restart readiness

Cloud staging source is already checkpointed at `e5e727e`. After workstation restart: stay on `staging`, do not reset PostgreSQL, do not clear browser storage, restart `caisty-cloud-api` only if needed for local verification.
