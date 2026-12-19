# CLOUD.01 – Preisprüfung (nur lesend)

Stand: 2026-12-19 · Branch `feature/cloud01-commercial-ui` (Basis staging `255bf68`).
Backend, Stripe, PayPal und Datenbank wurden **nur gelesen**, nichts geändert. Stripe-Preis-IDs stehen in Umgebungsvariablen (`STRIPE_PRICE_{PLAN}_{PERIOD}_{CUR}`); deren Werte wurden nicht gelesen.

## 1. Freigegebene Preise (Inhaber) vs. Implementierung

| Plan | Kassen | Monat (freigegeben) | Jahr / Monat (freigegeben) | Jahresbetrag (freigegeben) | Backend monatlich | Backend jährlich | Website Live-Build | Website Vorschau |
|---|---|---|---|---|---|---|---|---|
| Starter | 1 | 14,99 € netto | 9,99 € | 119,88 € | 14,99 € **brutto** | **149 €** brutto | 14,99 / 149 € | 14,99 / 9,99 (119,88) € |
| Pro | 3 | 24,99 € netto | 19,99 € | 239,88 € | 24,99 € brutto | **299 €** brutto | 24,99 / 299 € | 24,99 / 19,99 (239,88) € |
| Business | 5 | 34,99 € netto | 29,99 € | 359,88 € | 34,99 € brutto | **349 €** brutto | 34,99 / 349 € | 34,99 / 29,99 (359,88) € |

Testphase: freigegeben 60 Tage. Backend `subscriptionLifecycle.ts:17 TRIAL_DAYS = 60` auf diesem Stand ✅ (KI-01 aus UI.10 ist auf staging 255bf68 bereits behoben). Website zeigt 60 Tage ✅.

Kassen: `licensePlans.ts` maxDevices trial 1 / starter 1 / pro 3 / business 5 ✅. **Abweichung:** QA-Pro-Lizenzen in der QA-DB haben `max_devices = 4` (Altbestand) – Datenkorrektur nur durch den Inhaber/FIX.03B.

## 2. Befunde

| ID | Prio | Befund | Quelle | Konsequenz |
|---|---|---|---|---|
| PR-01 | **P0** | Backend rechnet Planpreise als **Brutto** (`grossPlanAmountCents = price*100`, `net = gross/1.19`, `PORTAL_CHECKOUT_VAT_RATE = 0.19`); Stripe-Kommentar „live prices are tax-inclusive“; PayPal nutzt dieselben Bruttobeträge. Inhaber-Entscheidung: **Nettopreise zzgl. MwSt.** | `cloud-api/src/config/pricing.ts`, `StripeProvider.ts:73`, `PayPalProvider` | Ohne Backend-Änderung würde ein Kunde bei „14,99 € netto“ tatsächlich 14,99 € brutto (12,60 € netto) zahlen. Vorschau deaktiviert daher jeden Checkout. |
| PR-02 | **P0** | Widerspruch in der UI: Live-Website sagt „zzgl. MwSt.“, Business-Portal (live) sagt „inkl. MwSt.“. | `PricingPage`, `BillingPlansPanel` | In der Vorschau einheitlich „netto zzgl. MwSt.“; Live-Build unverändert gelassen (spiegelt Backend). Muss mit PR-01 gemeinsam umgestellt werden. |
| PR-03 | P1 | Jahrespreise Backend 149/299/349 € ≠ freigegeben 119,88/239,88/359,88 €. Ersparnis live wäre ungleich (30,88 / 0,88 / 70,88 €). | `cloud-api/src/config/pricing.ts`, `inferPaidBillingPeriodFromPriceCents.ts`, `portalInvoiceDisplayAmount.ts` | Live-Build zeigt Jahresbetrag ohne Ersparnis. Neue Stripe-Preise + Erkennung bestehender Beträge in FIX.03B. |
| PR-04 | P1 | TND: Backend Starter 39/398, Pro 99/1010; Website Starter 29/296, Pro 49/500; Business-TND nirgends festgelegt. | Backend-Config vs. `config/pricing.ts` | Inhaber muss TND-Preise festlegen; danach Abgleich. Website fällt bei fehlendem Preis ehrlich auf EUR zurück. |
| PR-05 | P2 | Plan-Features versprachen „Priority support“, „Advanced analytics (planned)“, „Advanced reports“. | Website/Portal-Texte | Entfernt; nur verifizierter Umfang. |
| PR-06 | P2 | Fiskal-Vorschaupreis 19,99 € in der Website-Vorschau. | `Showcase.tsx` | Entfernt – kein Preis für Fiscal Pack Germany. |
| PR-07 | Info | Gerätekontingent serverseitig korrekt (`GET /portal/devices/management` → summary). | `portalDeviceApi.ts` | Business zeigt belegte/freie Kassen direkt aus dieser Quelle. |

## 3. Was die Vorschau (`VITE_PRICING_PREVIEW=1`) zeigt

- Monat/Jahr-Umschalter (aria-pressed), Jahr: effektiver Monatspreis als Hauptpreis, darunter „119,88 € jährlich abgerechnet“ und „60 € sparen“ (gleich für alle Pläne).
- Hinweis „Desktop und Web teilen das Kassenkontingent“, „Caisty Business inklusive“, keine „unbegrenzt“-Aussage.
- Badge „Staging-Vorschau – finale Bestätigung durch den Inhaber ausstehend“.
- Business-Portal: alle Plan-Buttons deaktiviert + Hinweis „Checkout in dieser Vorschau deaktiviert, bis die Abrechnung an diese Preise angepasst ist“.

## 4. Freigabebedingungen für Live

1. PR-01 + PR-02: Netto-Logik in API, Stripe (Tax-Behaviour `exclusive` bzw. neue Preise), PayPal, Rechnungsdarstellung.
2. PR-03: neue Stripe-/PayPal-Jahrespreise, Erkennung alter Beträge für Bestandskunden.
3. PR-04: TND-Entscheidung.
4. Danach `VITE_PRICING_PREVIEW` entfernen bzw. Werte in `config/pricing.ts` als Live-Werte übernehmen und Checkout-Sperre aufheben (ein Schalter, `COMMERCIAL_PREVIEW`).
