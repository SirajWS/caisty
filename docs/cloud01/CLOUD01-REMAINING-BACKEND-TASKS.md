# CLOUD.01 – Offene Backend-Abhängigkeiten (für FIX.03B)

In CLOUD.01 wurde **kein** API-Code, kein Schema, keine Migration und keine QA-Daten geändert. Folgende Punkte brauchen Backend- oder Konfigurationsarbeit, bevor die Frontend-Vorschau live gehen darf.

| ID | Prio | Abhängigkeit | Genaue Stelle | Was zu tun ist | Frontend-Gegenstück (fertig) |
|---|---|---|---|---|---|
| BE-01 | **P0** | Netto- statt Bruttopreise | `apps/cloud-api/src/config/pricing.ts` (`grossPlanAmountCents`, `netPlanAmountCents`, `PORTAL_CHECKOUT_VAT_RATE`), `StripeProvider.ts:73`, `PayPalProvider` | Planpreise als Netto führen, MwSt. aufschlagen; Stripe Tax-Behaviour `exclusive` bzw. neue Preis-IDs; PayPal-Beträge anpassen; Rechnungs-Breakdown prüfen. | `COMMERCIAL_PREVIEW` zeigt „netto zzgl. MwSt.“, Checkout gesperrt. |
| BE-02 | **P0** | Jahrespreise 119,88 / 239,88 / 359,88 € | wie BE-01 + `inferPaidBillingPeriodFromPriceCents.ts`, `portalInvoiceDisplayAmount.ts` | Neue Stripe-/PayPal-Jahrespreise anlegen (keine bestehenden Preise ändern), Erkennung alter Beträge (149/299/349) für Bestandskunden beibehalten. | `presentPlanPrice` zeigt Monatsäquivalent, Jahresbetrag, Ersparnis. |
| BE-03 | P1 | TND-Preisliste | Backend `pricing.ts` vs. Website `config/pricing.ts` | Inhaber legt TND für Starter/Pro/Business fest; beide Seiten angleichen. | Website fällt bei fehlendem Preis auf EUR zurück. |
| BE-04 | P1 | Öffentlicher Release-Endpunkt | heute nur `GET /portal/pos/release` (mit Login) | Öffentlichen, nur lesenden Endpunkt (z. B. `GET /public/pos/release`) für die Website-Downloadseite bereitstellen – oder bewusst beim Download nur über Caisty Business bleiben. | Website verlinkt kein EXE; Download über Business. Business zeigt „Noch keine freigegebene Version“, solange nichts veröffentlicht ist. |
| BE-05 | P1 | `.env.production` verlinkt Legacy-EXE | `apps/caisty-site/.env.production`: `VITE_POS_WINDOWS_URL=https://www.caisty.com/downloads/Caisty.PoS_0.3.8_x64-setup.exe` | Nach Veröffentlichung des ersten offiziellen Releases (POS.RELEASE.1) Eintrag entfernen; dann kommt der Download nur noch aus der Cloud. **Produktionskonfiguration – nicht in CLOUD.01 geändert.** Legacy-EXEs 0.3.1–0.3.8 liegen weiter in `public/downloads` (nicht gelöscht). | `installer.available` ist nur bei expliziter URL oder Cloud-Release wahr. |
| BE-06 | P1 | Caisty Web Hosting | `VITE_POS_WEB_ENABLED`, `VITE_POS_WEB_URL` (Platzhalter `https://pos.caisty.com`) | WEB.01: Hosting, Domain, Lizenz-/Kassenzählung für Web-Kassen verifizieren, dann Flag einschalten. | Seite `/caisty-web` zeigt „In Vorbereitung“; Link erscheint erst mit Flag + URL. |
| BE-07 | P2 | QA-Pro-Lizenzen `max_devices = 4` | QA-Datenbank (Altbestand) | Auf 3 korrigieren (Inhaber-Freigabe, Datenänderung). | Business zeigt Kontingent direkt aus der Cloud – zeigt also 4, bis korrigiert. |
| BE-08 | P2 | Fiskal-Benennung | `cloud-api` / Portal-Key `providerGermanyFiskaly` „Fiskal-Paket Deutschland (geplant)“ | Einheitlich „Fiscal Pack Germany“, sobald das Fiskal-Modul geplant wird. | Website + Billing nutzen „Fiscal Pack Germany“, Coming Soon, kein Preis. |
| BE-09 | P2 | Caisty Vision | – | Nichts implementiert (wie beauftragt). Preise, Auth, Module Store später. | Nur Info-Seite + Entdeckungskarte. |
| BE-10 | P3 | Google Fonts | `apps/caisty-site/src/index.css:1` (`@import fonts.googleapis.com`) | Schriften selbst hosten (DSGVO; Google Fonts lädt ohne Einwilligung und steht nicht in Datenschutz/Unterauftragsliste). Download der Schriftdateien braucht Inhaber-OK. | – |

## Reihenfolge-Vorschlag FIX.03B
BE-01 + BE-02 (gemeinsam, ein Abrechnungs-Change) → BE-03 → BE-05 nach POS.RELEASE.1 → BE-04 optional → BE-06 mit WEB.01 → BE-07 Datenkorrektur.
