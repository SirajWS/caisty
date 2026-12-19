# CLOUD.01 – Commercial & UI Completion – Bericht

Stand 2026-12-19 · Session B (Cloud & Website) · parallel zu Session A (FIX.03A.1, POS-Repo – nicht berührt).

## Arbeitsumgebung
- Repo `SirajWS/caisty`, Worktree `C:\Users\LenovoT560\Desktop\caisty-wt\CLOUD01-cloud`
- Branch `feature/cloud01-commercial-ui`, Basis `staging` @ `255bf68`, HEAD siehe Commit-Liste
- QA-Worktree `SR1-INT-cloud` (staging 255bf68) und alle QA-Dienste (5274/5275/5276/3433/58080) **unberührt**
- Kein Push, kein Merge, kein Vercel, kein main, keine Produktions-API, keine Backend-/DB-Änderung

## Commits (lokal)
| Commit | Inhalt |
|---|---|
| c32111e | Produktkatalog, `/products`, `/caisty-web`, `/caisty-vision`, Navigation/Footer/Startseite, Sitemap, Meta |
| 7d4f50d | Gemeinsame Preisdarstellung (live/Vorschau), Pricing- und POS-Desktop-Seite, ehrliche Plan-Features, Fiscal Pack ohne Preis, Scanner-/„kompatibel“-Aussagen entfernt |
| aa27fb3 | Business „Pläne & Abrechnung“: Kassenkontingent, Fiscal Pack Coming Soon, Vision-Karte, Vorschau-Preise mit gesperrtem Checkout |
| 9f3dd55 | Download nur bei offiziellem Release (kein Legacy-EXE-Fallback), Geräte-Seite nutzt Cloud-Release, neue Tests |
| 7594229 | Fixes aus visueller Prüfung (Datum ohne Uhrzeit, „Vision Box“ entfernt, Footer, RTL-Grafik, Eyebrow) |
| 9625e73 | Admin: eine aktive Navigation, POS-Releases-Seite, Kundendetail (Kontrast, Umbruch, Banner), Datumsformat |
| (docs)  | robots.txt `/portal/` gesperrt + diese Berichte unter `docs/cloud01/` |

## Änderungen je Seite
**Website**
- **Startseite/Company:** Produktliste aus zentralem Katalog (POS Desktop, Web, Business, Vision, Staff), alle verlinkt.
- **/products (neu):** „Eine Kasse. Zwei Plattformen. Verwaltung inklusive.“ – Core-Karten mit Status (Verfügbar / In Vorbereitung / Inklusive), Lizenz-Hinweis, Bereich „Demnächst“ (Vision, Fiscal Pack Germany) ohne Preise.
- **/caisty-pos (POS Desktop):** Meta-Titel „Caisty POS Desktop – Kassensoftware für Windows“, 10 verifizierte Funktionen, Hardware-Hinweis (nicht zertifiziert), Download-Abschnitt über Caisty Business (kein EXE-Link), Preise wie /pricing.
- **/caisty-web (neu, in CLOUD.01B korrigiert):** ~~„In Vorbereitung“~~ – **Korrektur CLOUD.01B:** Caisty Web ist ein bestehendes, lizenziertes Produkt (Produktion: `VITE_POS_WEB_ENABLED=true`, `VITE_POS_WEB_URL=https://pos.caisty.com` seit Commit 7e8ed25). Die Seite zeigt jetzt „Verfügbar“, Funktionen, Zugangsschritte, knappe Kompatibilität und „Caisty Business öffnen“. Der frühere Stand beruhte auf einer Dev-Vorschau ohne `.env.production` und war falsch.
- **/caisty-vision (neu):** Coming Soon, abstrakte Konzeptgrafik (ein öffentlicher Bildschirm mit Bereichen + separates Küchendisplay), 4 Module, „Verwaltet über Caisty Vision Web“, kein Preis, kein Checkout.
- **/pricing:** Vorschau-Badge, Umschalter, effektiver Monatspreis + Jahresbetrag + Ersparnis (Vorschau), Kassen je Plan, Block „In jedem Plan enthalten“, Netto-Hinweis; Ausblick ohne „Vision Box“, einheitlich „Fiscal Pack Germany“.
- **Navigation/Footer:** Produkte-Menü datengetrieben mit genau einer aktiven Markierung; Footer mit allen Produkten + Status-Badges; „Über Caisty“ in gleicher Schriftgröße.
- **SEO:** Titel/Description/OG je neuer Seite, Sitemap 8 URLs, robots sperrt `/portal/`, genau ein `h1` je Seite.

**Caisty Business**
- **Pläne & Abrechnung:** Karte „Kassen in Ihrem Plan“ (belegt/frei/Fortschritt aus `GET /portal/devices/management`, Hinweis geteiltes Kontingent, Link Geräte), Zusatzmodule: Fiscal Pack Germany (Demnächst, nichts buchbar) + Caisty-Vision-Karte mit „Mehr erfahren“. Plan-Karten mit gemeinsamer Preisdarstellung; in der Vorschau Checkout deaktiviert. „Gültig bis“ jetzt als Datum.
- **POS / Geräte:** Download-Buttons nur bei offiziellem Release, sonst „Noch keine freigegebene Version verfügbar“ (DE/EN/FR/AR).

**Caisty Admin**
- Navigation: `/licenses/portal` markiert nicht mehr zusätzlich „Licenses“; `aria-current`; eigenes Icon für POS releases.
- POS releases: einheitliche Formularfelder, Fehlertexte an Felder gebunden, Hinweis-/Fehler-/Erfolgsbanner, Leer- und Ladezeile in der Tabelle, Datum en-GB.
- Kundendetail: Theme-Farben statt festem Grau (Kontrast im Hellmodus), Erfolgsmeldung grün statt Fehler-Klasse, lange Werte brechen um, Archiv-Raster einspaltig < 900 px.
- Abo-Lebenszyklus-Karte: en-GB statt Browser-Locale. Admin bleibt bewusst englisch (kein neues Sprachsystem).

## Tests
| Prüfung | Ergebnis |
|---|---|
| Website `tsc -p tsconfig.app.json` | 0 Fehler |
| Website Vitest | **84 Dateien / 584 Tests grün** (inkl. 15 neue CLOUD.01-Tests) |
| Admin `tsc -p tsconfig.app.json` | 0 Fehler (KI-10 auf diesem Stand bereits behoben) |
| Admin Vitest | **14 Dateien / 69 Tests grün** (inkl. 3 neue Navigationstests) |
| Website `vite build` | OK (bekannte Chunk-Warnung KI-15) |
| Admin `vite build` | OK (bekannte Chunk-Warnung KI-15) |
| Visuelle Prüfung | 216 Screenshots: 9 Ansichten × 4 Auflösungen × Hell/Dunkel × DE/EN/AR; 0 Seitenfehler, 0 horizontaler Überlauf, keine externen Anfragen außer Google Fonts |

Angepasste Alt-Tests (bewusste Änderungen): `MarketingChrome.test.ts` (Katalog statt `#products`), `CompanyPage.test.ts` (Katalog-Links), `FiscalPackAddonCard.test.tsx` (Produktname „Fiscal Pack Germany“ + „keine Fiskalisierung“), `derivePosHubState.test.ts` (Feld `available`).

## Screenshots
`C:\Users\LenovoT560\Desktop\caisty-verify\CLOUD01\screenshots\` – Dateiname `<ansicht>_<preview|live>_<sprache>_<theme>_<BxH>.png`.
Ansichten: home, products, pos-desktop, caisty-web, caisty-vision, pricing (Vorschau + live), portal-billing (Vorschau + live, mit Fixture-Daten „Fixture Café GmbH“).
**Admin wurde nicht per Screenshot geprüft** (keine Admin-Fixture-API; Prüfung über Code, Typecheck, Tests, Build). Visuelle Admin-Abnahme in der Retest-Checkliste.

## Zu ersetzende Bilder/Assets (Inhaber)
- POS-Screenshots auf `/caisty-pos` zeigen Fixture-Zustand „Nicht synchronisiert“ (KI-09) → Neuaufnahme aus synchronisierter QA-Kasse.
- `og:image` ist `/og/company-default.svg` – viele soziale Netzwerke zeigen SVG nicht → PNG 1200×630 je Produkt erstellen.
- Caisty Web und Vision verwenden bewusst abstrakte Grafiken; echte Screenshots erst nach Implementierung.

## Rechtstexte – zur Prüfung durch den Inhaber markiert
- Nicht verändert. Keine Platzhalter gefunden.
- **Google Fonts** werden ohne Einwilligung von Google geladen und sind weder in der Datenschutzerklärung noch in der Unterauftragsverarbeiter-Liste genannt → Selbsthosting empfohlen (BE-10).
- Unterauftragsverarbeiter-Liste nennt Vercel/Hetzner/Stripe/PayPal/Google OAuth – bei Netto-Umstellung und Caisty Web/Vision ggf. ergänzen.
- AGB/EULA: prüfen, ob Testphase 60 Tage, Kassenkontingent und Nettopreise dort korrekt beschrieben sind (nicht in CLOUD.01 geändert).

## Offene Inhaber-Entscheidungen
1. Freigabe Nettopreise + Jahrespreise → Startschuss FIX.03B (BE-01/02).
2. TND-Preise (Starter/Pro/Business).
3. Caisty Staff (`/worktrack`) bleibt als „Demnächst“ in Navigation/Footer? (nicht Teil der Produktentscheidung)
4. Entfernen der Legacy-EXE-URL aus `.env.production` nach dem ersten offiziellen Release; Umgang mit `public/downloads` (0.3.1–0.3.8).
5. Selbsthosting der Schriften (Download der Font-Dateien).
6. QA-Pro-Lizenzen von 4 auf 3 Kassen korrigieren.
7. Ob `/products` „Caisty Core“ als Oberbegriff behalten soll (aktuell so auf /pricing und /products).

## Bereitschaft für Staging-Integration
Technisch bereit zum Merge nach `staging` (sauberer Branch, alle Tests/Builds grün, nur Frontend). Empfehlung: erst mergen, wenn Session A (FIX.03A.1) abgeschlossen ist und der Inhaber die Vorschau abgenommen hat. **Live-Schaltung der Preise erst nach FIX.03B** – bis dahin `VITE_PRICING_PREVIEW` nur in isolierten Vorschauen setzen.
