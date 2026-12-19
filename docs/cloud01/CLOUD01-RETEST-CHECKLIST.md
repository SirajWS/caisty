# CLOUD.01 – Retest-Checkliste (Inhaber)

Alles läuft isoliert aus `C:\Users\LenovoT560\Desktop\caisty-wt\CLOUD01-cloud`. Die QA-Dienste (5274/5275/5276/3433/58080) bleiben unberührt.

## Vorschau starten (PowerShell, je ein Fenster)

1. Fixture-API (nur lesend, nur 127.0.0.1, fiktive Daten):
```powershell
node C:\Users\LenovoT560\Desktop\caisty-verify\CLOUD01\fixture-api.mjs 3481
```
2. Website + Business **mit Preis-Vorschau** (Port 5382):
```powershell
cd C:\Users\LenovoT560\Desktop\caisty-wt\CLOUD01-cloud\apps\caisty-site; $env:VITE_CLOUD_API_URL='http://127.0.0.1:3481'; $env:VITE_PRICING_PREVIEW='1'; npx vite --host 127.0.0.1 --port 5382 --strictPort
```
3. Website + Business **wie Live-Build** (Port 5381):
```powershell
cd C:\Users\LenovoT560\Desktop\caisty-wt\CLOUD01-cloud\apps\caisty-site; $env:VITE_CLOUD_API_URL='http://127.0.0.1:3481'; $env:VITE_PRICING_PREVIEW=''; npx vite --host 127.0.0.1 --port 5381 --strictPort
```
Business mit Fixture: im Browser auf 127.0.0.1:5382 in der Konsole `localStorage.setItem("caisty.portal.token","fixture")` ausführen, dann `/portal/billing` öffnen.

Screenshots erneut erzeugen: `node C:\Users\LenovoT560\Desktop\caisty-verify\CLOUD01\shoot.mjs "" de,en,ar` (benötigt laufende Server).

## Website
- [ ] `/products`: 3 Core-Karten (POS Desktop „Verfügbar“, Web „Verfügbar“ – korrigiert in CLOUD.01B, Business „Inklusive“), Lizenz-Hinweis, „Demnächst“: Vision + Fiscal Pack Germany ohne Preis.
- [ ] Produkte-Menü: Übersicht, POS Desktop, Web, Business, Vision, Staff; nur ein Eintrag aktiv.
- [ ] `/caisty-pos`: Funktionsliste, Hardware-Hinweis, Download-Abschnitt ohne EXE-Link (Registrieren / Login).
- [ ] `/caisty-web` (CLOUD.01B): Status „Verfügbar“, Hauptaktion „Caisty Business öffnen“ → `/portal/pos`, kein direkter Kassen-Link, keine Aussagen zu Offline-Kaltstart/PWA/Tablet/Smartphone/Hardware.
- [ ] Business `/portal/pos` (CLOUD.01B): bei gesetztem Schalter „Caisty Web öffnen“ (neuer Tab, konfigurierte URL, keine Token/Lizenzschlüssel in der URL); ohne Schalter „Nicht konfiguriert“, nie „Demnächst“.
- [ ] `/caisty-vision`: Coming Soon, Grafik (öffentlicher Bildschirm mit Bereichen + separates Küchendisplay), 4 Module, kein Preis.
- [ ] `/pricing` (5382): Badge „Staging-Vorschau“; Monat 14,99/24,99/34,99 €; Jahr 9,99/19,99/29,99 € mit 119,88/239,88/359,88 € jährlich und „60 € sparen“; 1/3/5 Kassen; „netto zzgl. MwSt.“.
- [ ] `/pricing` (5381): Jahr 149/299/349 € ohne Ersparnis, keine Vorschau-Badge.
- [ ] Testphase überall 60 Tage.
- [ ] Footer: alle Produkte, Status-Badges, gleiche Schriftgröße.
- [ ] AR: Layout rechts-nach-links, Grafik-Beschriftungen vollständig sichtbar, Markennamen unübersetzt.
- [ ] Dark/Light auf allen Seiten, 390 px Breite ohne horizontales Scrollen.

## Caisty Business – Pläne & Abrechnung
- [ ] Karte „Kassen in Ihrem Plan“: 2 von 3 belegt, 1 frei, Hinweis Desktop+Web teilen, Link „Geräte verwalten“.
- [ ] „Gültig bis“ als Datum ohne Uhrzeit.
- [ ] Vorschau (5382): Plan-Buttons deaktiviert, gelber Hinweis „Checkout deaktiviert“, „Preise netto zzgl. MwSt.“.
- [ ] Live (5381): Buttons wie bisher, Hinweis „inkl. MwSt.“ (spiegelt Backend – siehe PR-02).
- [ ] Fiscal Pack Germany: „Demnächst“, kein Button, kein Preis.
- [ ] Caisty Vision Karte: „Demnächst“, „Mehr erfahren“ → `/caisty-vision`.
- [ ] POS-Seite und Geräte-Leerzustand: ohne Release „Noch keine freigegebene Version verfügbar“ (nur wenn `VITE_POS_WINDOWS_URL` leer – siehe BE-05).

## Caisty Admin (gegen QA nach Merge, oder lokale Vorschau)
- [ ] `/licenses/portal`: nur „Portal licenses“ markiert; `/licenses`: nur „Licenses“.
- [ ] POS releases: Formular zweispaltig, Fehlermeldungen unter den Feldern, Leerzeile in der Tabelle, Datum z. B. „19 Dec 2026“.
- [ ] Kundendetail im Hellmodus: graue Beschriftungen gut lesbar; Erfolgsmeldung grün; schmales Fenster (< 900 px) einspaltig.
- [ ] Abo-Lebenszyklus-Karte: Datum im en-GB-Format.

## Nicht in CLOUD.01 abnehmbar (Backend)
Netto-Checkout, neue Jahrespreise, TND, offizieller Release-Download, Caisty Web Start → siehe `CLOUD01-REMAINING-BACKEND-TASKS.md`.
