# STAGING.CHECKPOINT.1 — Safe Development Checkpoint

Local staging-only checkpoint before workstation restart. **No push. No deploy. No merge to main.**

## Included workstreams

- PRODUCT catalog / portal product flows already on staging HEAD, plus accumulated portal/admin/API finance surfaces.
- **REFUND.4a–4e** — portal cancellations & refunds page, financial reporting loaders, POS receipt history / daily & sales report cloud finance, PDF/CSV export paths, correction/refund UI wiring.
- **I18N.1** — unified Latin digits (`numberingSystem: latn` / `-u-nu-latn`) across `@caisty/business-currency`, Business Portal, Admin, and POS shared formatters; input digit normalization at parse boundary only.

## Explicitly excluded from this commit

- `.tmp-*` QA folders and ad-hoc e2e/hotfix scripts at repo root.
- Untracked live/runtime scripts under `apps/cloud-api/scripts/` that embed local JWT/dev secrets (`refund2a-live.mjs`, `runtime-*-verify.mjs`, etc.).
- `apps/cloud-api/.tmp-query-channels.mjs`, untracked `package-lock.json`.
- Probe/screenshot assets under `apps/caisty-site/public/`.
- `apps/caisty-site/scripts/generate-refund-4c61-exports.mjs` (export tooling).

Existing Git stashes were **not** dropped or modified.

## Known defects / deferred (not fixed here)

- **REFUND.4.V** consolidated merchant acceptance still pending.
- Cancellations & Refunds unpaid-cancellation sync; Receipt History duplicate currency / register filter; historical refund dialog; original/correction reprints acceptance; remaining PDF/CSV merchant checks; portal refunds layout/filter/nav polish.
- **CASH.1** calculation defects remain out of scope.
- **PDF.1** full Arabic PDF font embedding / shaping deferred.
- Secondary POS date call sites still using bare `toLocaleString()` on some license/cloud pages.
- Known baseline: Cloud API `tsc` NodeNext/`TS5110` style issues; unit tests may log local DB connection warnings when Postgres is down (focused unit suites still pass).

## Remaining Core 1.0 (high level)

- REFUND.4.V merchant acceptance.
- CASH.1, PAY, EMP, ADMIN redesign, CURRENCY migration, PDF.1, NACEF — deferred packages.
