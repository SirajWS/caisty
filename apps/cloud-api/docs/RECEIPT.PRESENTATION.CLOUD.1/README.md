# RECEIPT.PRESENTATION.CLOUD.1 — historical receipt presentation in Cloud

Status (2026-12-07): **implemented and tested; migration 049 NOT applied; nothing committed.**
Stops at the migration approval checkpoint. Both repositories on `staging`; both
financial gates `false`. No backfill, no financial calculation change, no production access.

Design source: POS `docs/RECEIPT.CONSISTENCY.1.md` §12 and §16.

## 1. What it does

Every receipt sold after this ships keeps its original presentation on every station,
Web POS, Desktop, Business Portal, preview, PDF and reprint:

- issuer: brand, legal name, address, postal code, city, country, phone, VAT ID, tax number;
- branding: logo / footer-image **references** (SHA-256 of the data URL), footer note, promo text, QR mode / link;
- station code and name, queue number.

Not included: money (financial values stay in `pos_receipts`) and seller (the Cloud-verified
seller stays in `pos_receipt_events`, EMP.SALES.1). A presentation containing any money-like key
is rejected as a whole; seller-like keys are dropped.

Receipts without a stored presentation (everything before 049, older outbox events, invalid
presentations) stay **"not recorded"**. No read path substitutes today's company settings.

## 2. Migration 049 (review)

Files: `drizzle/049_receipt_presentation_snapshots.sql`, `.down.sql`, `drizzle/049_verify.sql`,
self-test `docs/RECEIPT.PRESENTATION.CLOUD.1/049_dryrun_selftest.sql` (disposable DBs only).

| Object | Purpose / protection |
|---|---|
| `pos_receipt_presentation_snapshots` | PK `receipt_id` → `pos_receipts` (CASCADE); `org_id` → `orgs` (CASCADE); version = 1; JSON object ≤ 16 KiB; `snapshot_sha256` hex |
| `org_receipt_assets` | PK (`org_id`, `sha256`); PNG/JPEG/WebP only; 1 B – 512 KiB; `byte_size = octet_length(bytes)` |
| trigger `pos_receipt_presentation_check_owner` | the receipt must belong to the same org **and** the same selling device (cross-org / cross-device refused) |
| trigger `org_receipt_assets_check_hash` | the key must equal SHA-256 of the canonical data URL (recomputed by PostgreSQL) |
| trigger `receipt_presentation_append_only` | UPDATE / DELETE / TRUNCATE rejected, also for the owner; only CASCADE deletes of a whole org pass |
| grants | `caisty_app`: SELECT, INSERT only; PUBLIC revoked; functions revoked from PUBLIC |

Additive only; no existing table or row changes. `dbRole1` matrix and `AUDIT.DBROLE.1/03_grants.sql`
know the two tables (both present or both absent).

Known limits (same as 048): triggers do not restrain a superuser; an org deletion cascades.

### Dry run (disposable `postgres:16-alpine`, `--network none`, schema-only copy, roles without passwords)

- 049 applied as `caisty_migrator`; owner `caisty_owner`; 6 triggers; `caisty_app` = SELECT, INSERT.
- Self-test T1–T9 PASS (insert once, cross-org / cross-device refused, size / version / shape refused,
  hash computed in Node = PostgreSQL, wrong hash and SVG refused, `caisty_app` UPDATE/DELETE refused,
  totals unchanged, owner blocked by append-only triggers).
- Concurrent insert of the same receipt → 1 row. Org cascade removes only that org's rows.
- Down script drops both tables, keeps receipts; re-applying 049 is idempotent.
- The staging database was only read (schema-only dump). Container, network and dumps removed afterwards.

### Apply (only after explicit approval; local staging only)

```
psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f drizzle/049_receipt_presentation_snapshots.sql
psql -U caisty_migrator -d caisty -v ON_ERROR_STOP=1 -f drizzle/049_verify.sql
```

Then `docker restart caisty-cloud-api` (the availability check is cached; a missing table is
re-checked every 60 s, so a restart is only needed for immediate effect).
Rollback: `049_receipt_presentation_snapshots.down.sql` (drops presentation data recorded since apply).

## 3. Cloud code (inert until 049 exists)

- `src/lib/receiptPresentationSchema.ts` — pure validation (no DB): v1 shape, money-key refusal,
  text limits, control characters, http(s) links only, station code `[A-Za-z0-9-]{1,16}`, queue 0–99999,
  canonical JSON ≤ 16 KiB + SHA-256; canonical image data URLs (PNG/JPEG/WebP, magic bytes, canonical base64, ≤ 512 KiB).
- `src/lib/receiptPresentation.ts` — `to_regclass` availability check; store once (`ON CONFLICT DO NOTHING`);
  org-filtered load, re-validated on read; assets stored once per org, hash re-verified on read.
- `validateSyncBatch.ts` — invalid presentation → `presentationRejected`, the sale is accepted unchanged.
- `PosSyncService.ts` — new receipt: presentation stored in a savepoint inside the receipt transaction
  (a failure never rolls back the sale); duplicate / retried receipt: attached once if missing, never
  overwritten, `updatedAt` bumped so other stations' pulls re-deliver it.
- `receiptSnapshot.ts` (`hydrateReceiptSnapshots`) — `presentation` on pull, snapshot API, identity, refunds.
- `portalReceiptsPage.ts` — Portal detail `receipt.presentation` (`null` = not recorded).
- `routes/receipt-assets.ts` — `POST /pos/receipt-assets/check`, `POST /pos/receipt-assets`,
  `GET /pos/receipt-assets/:sha256` (device auth), `GET /portal/receipt-assets/:sha256` (portal token).
  The org always comes from authentication; 503 `storage_unavailable` before 049.

## 4. POS (Caisty-Pos)

- `buildSaleSyncEvents` sends `presentation` = frozen `presentationSnapshot` + `stationSnapshot` + `queueNumber`
  for sales that have one (new sales). Older sales and already queued outbox events are unchanged.
- `mapCloudReceiptToLocal` maps Cloud `presentation` to `presentationSnapshot` / `stationSnapshot` / `queueNumber`;
  the selling station's own frozen copy always wins (`keepFrozenLocalReceiptFields`); a re-delivered receipt
  whose pulled copy had none now receives it once.
- **Retention at checkout** (`retainReceiptAssetsForSale`, called by `POS.jsx` after the sale is recorded, never
  blocking it): the exact logo / customizable footer QR image whose SHA-256 the frozen presentation references is
  kept in `caisty.receiptAssets.v1` (localStorage, same durable storage as sales / outbox) as `pending` until Cloud
  holds it. Changing or removing the logo / QR image before the first sync therefore loses nothing. Pending entries
  are never evicted and survive restarts; offline / 503 retries on every cycle.
- **Storage safety (sales keep priority)**: an image larger than Cloud accepts (512 KiB) is not retained
  (`too_large`); the whole store stays ≤ 1 M chars (`store_budget`); nothing is written when the origin's
  localStorage would pass 4 M chars (`storage_headroom`, quota ≈ 5.2 M). A skipped image is reported, never
  substituted: in the same session the identical original still renders; after a change + restart the receipt shows
  no image rather than today's. Formats Cloud does not store (e.g. SVG) are kept locally as `rejected` and never
  uploaded.
- `syncReceiptAssets` (sync cycle, after push): uploads pending images (and, for sales from before retention, the
  current profile image only when a local sale references exactly its hash); checks format / size before sending;
  400 `invalid_asset` and 413 mark the image `rejected` (not retried, still rendered here). Never blocks the cycle.
- `receiptAssetCache` + `useReceiptAssetPrefetch` (Receipt page, Receipt & Corrections workspace): other stations
  fetch the original image; cached only when its SHA-256 equals the reference. Renderers (80 mm, A4, thermal ticket,
  reprint) use it via `buildReceiptPresentation`; today's logo is never substituted. The checkout / reprint brand
  badge uses the recorded issuer brand.
- The customizable footer QR image is a merchant image (not a signature, digital signature or fiscal QR code); it is
  stored, uploaded and printed byte-for-byte (no re-encoding), so readability / scannability are unchanged.

## 5. Business Portal (caisty-site)

- Receipt drawer: section "Issuer (as recorded at sale)" with issuer rows, station, queue, footer and the recorded
  logo (hash-verified in the browser), or "Company details not recorded for this receipt".
- Business / Store / Device rows in the drawer and the PDF header use the recorded identity
  (`historicalReceiptIdentity`), not the current account; not recorded → "not recorded", never today's values.
- Receipt PDF: same issuer section; logo verified by SHA-256, PNG / JPEG embedded as is, **WebP converted to PNG**
  in the browser (`prepareLogoForPdf`, canvas decode of the verified bytes, aspect-fit 30 × 15 mm); a conversion
  failure omits the logo (never a substitute).
- EN / DE / FR / AR labels.

## 6. Tests

| Suite | Result |
|---|---|
| Cloud focused (schema, platformAdminAuth, posSync, receiptSnapshot, portalReceipts*, posReceiptHistory, receiptIdentity, receiptEventService), isolated runner | 245 passed, 45 skipped (pg integration suites need a disposable DB) |
| Cloud `receiptPresentation049.pg.integration.test.ts` on a disposable 049 DB (real sync / pull / snapshot / Portal code as `caisty_app`) | 9 passed |
| Cloud type check (`tsc --module ESNext --moduleResolution Bundler`; the repo tsconfig itself fails TS5110, pre-existing) | no new errors vs a pristine HEAD copy (207 pre-existing) |
| POS `receiptPresentationCloud.test.js` | 29 passed |
| POS `Receipt.presentation.test.js` / `applyPullSnapshots.test.js` | 10 / 36 passed |
| POS full suite | 1883 passed; 2 failed = pre-existing (`channelsStore`, provider-order mapper; untouched files) |
| POS build | OK |
| Portal `tsc -p tsconfig.app.json` | 0 errors |
| Portal receipts / documents / pages | 77 passed |
| Portal full suite | 412 passed; 1 failed = pre-existing (`deriveDashboardState` sort; clock-dependent, passes with the clock at 2026-07-08) |
| Portal build | OK |

Covered: original and other station; offline checkout and delayed sync; logo / QR changed and removed before sync
(retained originals uploaded); offline / 503 pending across restarts; duplicate (same event ids) and changed retry;
concurrent sync; cross-station rendering; missing and invalid presentation; oversize image, 413, store budget and
storage headroom (sales untouched); cross-org reads, writes and assets; immutability as `caisty_app`; seller not
carried; financial totals unchanged; PDF issuer EN / DE / FR / AR incl. WebP → PNG; QR printed byte-for-byte.

Separately registered (not caused by this package; not changed): employee PIN tests "credential public meta never
includes the hash" / "26. atomic issueSessionAtomic" are timing-flaky (3.1–4.7 s against the 5 s default; 3/3 pass
alone); Portal `deriveDashboardState` is clock-dependent; POS `channelsStore` / `mapCloudSnapshots` provider-order.

## 6a. Runtime finding during implementation (fixed)

The POS dev servers on 5174 / 5177 hot-reloaded the new code while it was being written and started calling
`POST /pos/receipt-assets/check` after each sync cycle. Cloud answered **401** 78 times: the global
`registerCloudApiAuthHook` requires a platform JWT unless the route is on `isPublicUnauthenticatedRoute`'s list,
and the new device-authenticated routes were not on it. Effect: nothing uploaded or stored (049 not applied anyway);
the 401 body carries no authoritative auth code, so no station was locked or degraded; the sync cycle was not blocked.
Fix: `/pos/receipt-assets` + `/check` (POST) and `/pos/receipt-assets/:sha256` (GET) added to the allowlist (device
auth still enforced in the route; test in `platformAdminAuth.test.ts`); POS sends the credentials only as
`x-device-id` / `x-license-key` headers, not in the body (test in `cloudApi.deviceCredentialHeaders.test.js`).
Verified after the restart: 503 `storage_unavailable` before 049, **200** after 049.

## 6b. Runtime finding after 049 (fixed in POS)

The first upload after 049 got **413** (Fastify body limit): K19's configured logo / footer image are PNGs of
≈ 823 KiB and ≈ 1.1 MiB, above Cloud's 512 KiB asset limit. Before the fix the POS treated 413 as transient (retry
every cycle) and would have retained images of that size at checkout, although K19's localStorage already holds
≈ 3.97 M of ≈ 5.2 M chars (settings alone ≈ 2.7 M). Fixed with the storage-safety rules in §4. Nothing was stored
in Cloud; no sale, outbox event or device state was affected.

## 6c. Migration 049 on LOCAL STAGING (applied 2026-12-07 ≈ 22:47 UTC)

1. Backup (outside both repos): `Desktop/caisty-backups/caisty-20261207-234433-pre049.dump` (pg_dump -Fc, 1.0 MB)
   + `…-pre049-roles.sql` (roles without passwords).
2. Restore check: disposable `postgres:16-alpine`, `--network none`, roles + `pg_restore --exit-on-error` → exit 0;
   row count + content md5 of all 49 public tables **identical** to the live DB; container removed.
3. Pre-state: database `caisty`; 048 present (`employee_auth_events`, owner `caisty_owner`); 049 tables absent;
   `caisty_migrator` default role `caisty_owner`; `caisty_app` not superuser, no inherit.
4. Additive review: only `CREATE TABLE / INDEX / FUNCTION / TRIGGER` on the two new tables, `DROP TRIGGER IF EXISTS`
   on those tables, `REVOKE` / `GRANT`; no statement touches existing tables or rows; no backfill.
5. Apply: `psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1` → exit 0 (one transaction).
6. `049_verify.sql` → exit 0: both tables owned by `caisty_owner`; 6 triggers; `caisty_app` SELECT + INSERT only
   (UPDATE / DELETE / TRUNCATE / REFERENCES / TRIGGER false); live probes as `caisty_app`: UPDATE / DELETE / TRUNCATE
   "permission denied", ALTER / DROP "must be owner"; 0 rows in both tables.
7. Tenant isolation (rolled back, as `caisty_app`): snapshot for another org's receipt → rejected; right org but
   foreign device → rejected; asset with wrong hash → rejected; matching org + device control → accepted then rolled
   back; still 0 rows.
8. Financial fingerprint (count + md5, before → after): `pos_receipts` 191, `pos_receipt_events` 15,
   `pos_receipt_original_lines` 7, `pos_orders` 482, `pos_order_lines` 1158, `pos_sale_payments` 298,
   `pos_shifts` 4, `pos_sync_events` 839, `pos_sync_batches` 1010, `employee_auth_events` 96, `invoices` / `payments`
   0 — all **unchanged**. Only heartbeat traffic changed (`devices.last_seen_at`, `license_events` +1 heartbeat,
   `fiscal_configurations.last_sync_at`). Roles unchanged.
9. `docker restart caisty-cloud-api` (no compose, no container / log deletion) → `/health` 200; station check → 200.
10. Stations (read-only): K19 and K20 `deviceAuthState` active, `credentialsInvalid` / `syncPausedByAuth` false;
    outboxes intact (K19 480 synced / 39 pending / 2 failed, K20 330 synced / 16 pending — all pending / failed
    events date from 2026-07 / 2026-08, pre-existing).

Rollback (not needed): `049_receipt_presentation_snapshots.down.sql` as the migrator, or restore the dump above.

## 7. Limitations / not done

1. Practical acceptance (new approved sale on K19 → K20, Web POS, Desktop, Portal drawer + PDF) — not claimed from
   tests; see §8.
2. Images above 512 KiB (K19's current logo and footer image) cannot be stored in Cloud: other stations and the
   Portal show no image for those receipts (never a substitute); on the selling station they render while the
   profile is unchanged. Remedy: smaller images (merchant) or a later package raising the Cloud limit (new
   migration; not part of 049).
3. Receipts synced before 049 have no presentation row (no backfill): "not recorded" everywhere.
4. Native Desktop uses the same POS renderer; not verified on the native build.
5. Nothing committed or pushed; production untouched; both financial readiness gates false.

## 8. Manual acceptance checklist (needs explicit approval for the staging sale)

- [ ] **K19** (selling station): approved test sale with logo + customizable footer QR → receipt shows logo, issuer,
      QR scannable; sync completes; Portal row appears.
- [ ] **K19** change logo / QR *before* the next sync (offline), then sync → the sale's receipt still shows the
      original (needs images ≤ 512 KiB to reach other stations).
- [ ] **K20**: pull → same receipt shows original issuer, station K19, queue, footer, logo (after fetch), never K20's
      / today's branding; reprint identical.
- [ ] **Web POS**: open the receipt from history → same presentation; no 401 / 413 in the network log.
- [ ] **Native Desktop**: open / reprint the receipt → same presentation; print preview QR scannable.
- [ ] **Business Portal**: drawer issuer section + Business / Store / Device = recorded values; PDF (EN / DE / FR / AR)
      with logo (PNG / JPEG / WebP); older receipt → "not recorded".
- [ ] Totals, VAT, payment and verified seller identical on all surfaces; financial gates still false.
- [ ] Cloud: `org_receipt_assets` / `pos_receipt_presentation_snapshots` rows only for that org; no device locked.

## 9. Manual acceptance 1 (2026-12-08) — failed; root causes and fixes

Receipt `R20261208-K19-0001` (Cloud `e7a4366e…`, K19 device `7cb91eac`, cash, TND 18.000, cashier Abir, queue 1).

**Devices (Cloud, org `274feef2…`):** K17 `257d793b` "Kasse web", K18 `c655adfc` "Kasse desktop", K19 `7cb91eac`
"Caisse secondaire" (localhost:5174), K20 `b8dfe17d` "Caisse principale" (localhost:5177) — all active.
K17 / K18 run in origins not readable from this session (their branding not inspected). localhost:5176 is a stale
K02 session (`3de49655`, released), 5173 = Portal, 5175 = Admin.

**Branding per device (read-only):** K19 logo PNG 842 568 B `50cbc463…`, footer image PNG 1 166 778 B
`a8070182…` (the "Mamma" images); K20 logo PNG 46 161 B `474b072d…`, footer image PNG 5 946 B `fd690236…`
(the new CaisPoint images).

**Trace:** K19 local sale froze logo `50cbc463…` / footer `a8070182…`, footer mode upload → receipt outbox event
carried the presentation (synced) → Cloud `pos_receipt_presentation_snapshots` row with the same hashes, issuer
"Staging Siraj", station K19 → K19 retention skipped both images (`too_large`, > 512 KiB; nothing stored locally,
no upload; one pre-fix upload attempt at 23:21 got 413) → `org_receipt_assets` empty → other stations'
`GET /pos/receipt-assets/:sha` → 404 → renderer shows no image (no substitute).

**Root causes**
1. *Old logo / QR on K19:* not a capture bug. Logo and footer image are **device-local settings**
   (`dinaro_settings_v2`); only the company identity comes from Cloud (`business_profiles`). Changing them on K20
   changes only K20; K19 printed its own configured images, exactly as frozen (hashes match).
2. *No images on other devices:* K19's images exceed Cloud's 512 KiB limit, so they never reach Cloud.
3. *Interim "Company details not recorded":* `normalizeReceiptFromSnapshot` dropped Cloud's `presentation`, so a
   receipt opened from Cloud rendered without it until the pull cycle stored the local copy. **Fixed**: the Cloud
   presentation is mapped (a frozen copy wins); a history row whose snapshot is not loaded (offline fallback) now
   shows "Company details not loaded yet" (EN / DE / FR / AR), never "not recorded". Verified read-only on K20:
   the receipt opens directly with issuer, station K19, queue 1, cashier, footer text, totals 18000 / 3420 / 14580.
4. Pre-existing: Store settings accept images of any size without feedback, and `settingsStore` swallows quota
   errors silently (a large image can make the whole settings save fail unnoticed).

Tests: `receiptPresentationCloud.test.js` 33 passed (4 new for the root causes); receipt / print / pages / history /
refund / sync / i18n 841 passed, 1 pre-existing failure (`mapCloudSnapshots`); POS build OK.
Historical data untouched (read-only queries, GET only).

## 10. Proposed scope — organization-wide receipt branding

> Implemented as RECEIPT.BRANDING.CLOUD.1 — see `docs/RECEIPT.BRANDING.CLOUD.1/README.md` (050 not applied yet).

Target: logo, custom footer QR / image, footer and promo text managed once per organization in Cloud and synced to
all devices; hardware settings (printer, paper width, drawer, scale) stay device-local; history stays immutable.

- **DB (migration 050, needs approval):** `org_receipt_branding` (org_id PK, logo_sha256, footer_image_sha256,
  footer_qr_mode, footer_qr_link, footer_note, footer_promo_text, version, updated_at, updated_by) — images stay in
  the existing content-addressed `org_receipt_assets` (049), referenced by hash; append-only history table or
  version column; `caisty_app` SELECT / INSERT / UPDATE on the current row only.
- **Cloud:** Portal (owner / permission-checked) GET / PUT branding + image upload; POS GET branding (device auth)
  + existing asset GET.
- **Portal:** Receipt branding settings page with preview and validation.
- **POS:** pull branding into the effective profile like `business_profiles` (Cloud wins for branding fields;
  local fallback only when not configured in Cloud); Store settings show branding read-only / "managed in Portal";
  images cached by hash with the bounded cache; checkout keeps freezing hashes (unchanged history model).
- **Migration path:** none automatic — the owner chooses which device's images become the org branding.

## 11. Image optimization before saving

> Implemented in the Business Portal (`src/lib/receipts/brandingImage.ts`) — see RECEIPT.BRANDING.CLOUD.1 §4.

- Logo: decode in the browser, downscale to the print width (576 px for 80 mm @ 203 dpi, aspect kept), re-encode
  PNG (or WebP if smaller), show before / after size and a preview; reject only with a clear message, never drop.
- Custom footer QR / image: never lossy; only integer nearest-neighbour downscale that keeps module edges, then
  verify it still decodes (QR decoder) before accepting; otherwise ask for a smaller original with a clear message.
- Hard limit = Cloud limit (512 KiB) shown in the UI; settings save must report quota failures instead of
  swallowing them; sales / outbox writes keep priority (same headroom rule as the asset cache).

## 12. Closure (2026-12-08)

Completed together with RECEIPT.BRANDING.CLOUD.1; manual acceptance passed (new receipts carry the organization
branding; historical receipts unchanged). See `docs/RECEIPT.BRANDING.CLOUD.1/README.md` §2a and §10.
