/**
 * UI.08 — copy for the product showcase (homepage hero, /caisty-business,
 * POS gallery, device showcase, trial + fiscal promo cards).
 *
 * Claims are limited to verified, existing capabilities:
 * - Caisty POS Desktop ships as a Windows desktop application (touch-optimised).
 * - Caisty Web (CLOUD.01B) is the same register in the browser, opened from Caisty
 *   Business; no tablet/phone, PWA or offline cold-start claim.
 * - Caisty Business runs in the browser on phones, tablets, laptops, desktops.
 * - No native Android / iOS / macOS / Linux apps exist.
 * Trial days are interpolated from config ({{days}}), never hard-coded.
 */
import type { BaseLanguage } from "./types";

type Item = { title: string; body: string };

export type ShowcaseCopy = {
  hero: { posAlt: string; businessAlt: string; caption: string; posLabel: string; businessLabel: string };
  devices: {
    eyebrow: string;
    title: string;
    subtitle: string;
    items: Array<{ id: "terminal" | "desktop" | "laptop" | "tablet" | "phone"; name: string; line: string; badge: "pos" | "browser" | "both" }>;
    badges: { pos: string; browser: string; both: string };
    facts: string[];
  };
  trial: {
    badge: string;
    title: string;
    text: string;
    items: string[];
    fiscalNote: string;
    cta: string;
  };
  fiscal: {
    eyebrow: string;
    name: string;
    sub: string;
    status: string;
    intro: string;
    items: string[];
    paidNote: string;
    priceSuffix: string;
    priceNote: string;
    disclaimer: string;
    more: string;
  };
  business: {
    eyebrow: string;
    title: string;
    subtitle: string;
    /** UI.10: short browser-tab title suffix. */
    metaTitle: string;
    heroAlt: string;
    ctaPrimary: string;
    ctaSecondary: string;
    overview: { title: string; intro: string; items: Item[]; alt: string };
    products: { title: string; intro: string; items: Item[]; alt: string };
    team: { title: string; intro: string; items: Item[]; alt: string };
    devicesLicenses: { title: string; intro: string; items: Item[]; alt: string };
    multi: { title: string; subtitle: string };
    connection: { title: string; intro: string; steps: Item[] };
    cta: { title: string; text: string; register: string; login: string; pricing: string; pos: string };
  };
  pos: {
    galleryEyebrow: string;
    galleryTitle: string;
    gallerySubtitle: string;
    enlarge: string;
    close: string;
    prev: string;
    next: string;
    shots: Array<{ id: string; title: string; body: string; alt: string }>;
    useCasesTitle: string;
    useCasesSubtitle: string;
    useCases: Item[];
  };
  links: { businessPage: string; posPage: string; learnMore: string };
};

const en: ShowcaseCopy = {
  hero: {
    posAlt: "Caisty POS sales screen with product catalog and shopping cart",
    businessAlt: "Caisty Business dashboard with revenue, orders and payment overview",
    caption: "One connected software ecosystem for sales and business operations.",
    posLabel: "Caisty POS",
    businessLabel: "Caisty Business",
  },
  devices: {
    eyebrow: "Multi-device",
    title: "Your business. Your devices. One connected system.",
    subtitle: "Sell at the touchscreen register and manage everything else from the browser — on whichever screen is at hand.",
    items: [
      { id: "terminal", name: "Touchscreen register", line: "Caisty POS desktop app for Windows, built for touch.", badge: "pos" },
      { id: "desktop", name: "Desktop computer", line: "Caisty POS Desktop on Windows or Caisty Web in the browser, plus Caisty Business.", badge: "both" },
      { id: "laptop", name: "Laptop", line: "Caisty Web as a register and Caisty Business for reports, products and team — both in the browser.", badge: "browser" },
      { id: "tablet", name: "Tablet", line: "Caisty Business in the browser, responsive layout.", badge: "browser" },
      { id: "phone", name: "Smartphone", line: "Caisty Business in the browser for quick checks on the go.", badge: "browser" },
    ],
    badges: { pos: "Caisty POS · Windows app", browser: "Browser", both: "POS app + Business" },
    facts: [
      "Caisty POS Desktop runs as a Windows application; Caisty Web runs the same register in a current browser. There are no native Android, iOS, macOS or Linux apps.",
      "Caisty Business needs no installation: a current web browser is enough.",
      "Receipt printers and cash drawers depend on the model — please test your hardware before going live. Card terminals are not integrated; card payments are recorded in the POS.",
    ],
  },
  trial: {
    badge: "{{days}} days free",
    title: "Try Caisty free for {{days}} days",
    text: "Explore Caisty POS and Caisty Business free of charge for {{days}} days.",
    items: [
      "Full Starter software functionality",
      "One POS device",
      "Caisty POS and Caisty Business access",
      "No payment details required",
    ],
    fiscalNote: "Paid fiscal packages are excluded from the free trial.",
    cta: "Start for free",
  },
  fiscal: {
    eyebrow: "Planned add-on",
    name: "Fiscal Pack Germany",
    sub: "Cloud TSE for Germany",
    status: "Coming soon",
    intro: "Extend Caisty with the planned cloud TSE for Germany.",
    items: ["Cloud TSE integration", "Digital receipt signing", "Fiscal data management", "Planned fiscal export"],
    paidNote: "Paid add-on – also during the free software trial.",
    priceSuffix: "/ month",
    priceNote: "Provisional planning price, not a binding offer.",
    disclaimer: "In planning. Not yet bookable. No certification, provider integration or legal compliance is claimed.",
    more: "Details on pricing",
  },
  business: {
    eyebrow: "Caisty Business",
    title: "Caisty Business",
    subtitle: "Revenue, products, team and devices in one place — in your browser and connected to Caisty POS. The professional cloud management for owners and managers.",
    metaTitle: "Cloud management for owners and managers",
    heroAlt: "Caisty Business dashboard showing revenue, orders, average receipt and payment distribution",
    ctaPrimary: "Start for free",
    ctaSecondary: "View pricing",
    overview: {
      title: "Your business at a glance",
      intro: "Figures from your registers, synchronised through Caisty Cloud.",
      items: [
        { title: "Revenue overview", body: "Original, refunded and adjusted revenue side by side." },
        { title: "Sales performance", body: "Orders, receipts and average receipt value by period." },
        { title: "Orders", body: "Register and online orders in one list." },
        { title: "Receipts", body: "Search and review synchronised POS receipts." },
        { title: "Refunds & corrections", body: "Read-only overview of confirmed refunds and cancellations." },
        { title: "Reports & exports", body: "Period reports with PDF and CSV export." },
      ],
      alt: "Caisty Business reports with revenue, orders and VAT for the selected period",
    },
    products: {
      title: "Product management",
      intro: "Maintain your catalog once and keep your registers up to date.",
      items: [
        { title: "Products & categories", body: "Create, edit and organise your range." },
        { title: "Product images", body: "Show recognisable products on the register." },
        { title: "Catalog management", body: "Prices, status and availability per register." },
        { title: "POS synchronisation", body: "Approved POS devices receive Cloud products automatically." },
      ],
      alt: "Caisty Business product list with categories, prices and availability",
    },
    team: {
      title: "Team management",
      intro: "Give every employee the right access.",
      items: [
        { title: "Employees", body: "Add, edit and deactivate team members." },
        { title: "Roles & permissions", body: "Administrator, manager and cashier with adjustable permissions." },
        { title: "Register assignments", body: "Decide which POS devices an employee may use." },
      ],
      alt: "Caisty Business employee list with roles, status and device assignments",
    },
    devicesLicenses: {
      title: "Devices & licenses",
      intro: "Keep control over which registers use your license.",
      items: [
        { title: "Device overview", body: "All POS devices with status and version." },
        { title: "Device approval", body: "New devices only work after you approve them." },
        { title: "Subscription management", body: "Plan, billing and invoices in one place." },
        { title: "License management", body: "Seats in use and available at a glance." },
      ],
      alt: "Caisty Business device management with approval and license seats",
    },
    multi: {
      title: "Access from different devices",
      subtitle: "The same Caisty Business — adapted to smartphone, tablet, laptop and desktop.",
    },
    connection: {
      title: "Connected with Caisty POS",
      intro: "Caisty POS and Caisty Business work together through Caisty Cloud.",
      steps: [
        { title: "Sell at the register", body: "Caisty POS records sales, payments and receipts — also offline." },
        { title: "Synchronise", body: "As soon as a connection is available, data is transferred to Caisty Cloud." },
        { title: "Manage in Business", body: "Evaluate figures, maintain products and manage your team and devices." },
        { title: "Back to the register", body: "Approved devices receive products and settings from the Cloud." },
      ],
    },
    cta: {
      title: "Ready to connect your business?",
      text: "Create your account, install Caisty POS and manage everything in Caisty Business.",
      register: "Create account",
      login: "Log in",
      pricing: "Pricing",
      pos: "Caisty POS",
    },
  },
  pos: {
    galleryEyebrow: "Product tour",
    galleryTitle: "Caisty POS in action",
    gallerySubtitle: "Real screens from the current Caisty POS. Select a view to enlarge it.",
    enlarge: "Enlarge screenshot",
    close: "Close",
    prev: "Previous",
    next: "Next",
    shots: [
      { id: "pos-sales", title: "Sales & shopping cart", body: "Large product tiles, categories and a clear cart with discounts.", alt: "Caisty POS sales screen with product tiles and cart" },
      { id: "pos-tables", title: "Open tables", body: "Occupancy, amounts and duration per table — pay directly by cash or card.", alt: "Caisty POS open tables overview" },
      { id: "pos-calc", title: "Touch cash calculator", body: "Numeric keypad and quick amounts show the change instantly.", alt: "Caisty POS cash calculator with touch keypad" },
      { id: "pos-count", title: "Cash count", body: "Banknotes and coins counted separately with a running total.", alt: "Caisty POS cash count with banknotes and coins" },
      { id: "pos-catalog", title: "Product catalog", body: "Manage products, prices and categories directly at the register.", alt: "Caisty POS product management" },
      { id: "pos-admin", title: "Administration", body: "Reports, store, operations, users, cloud and system in one dashboard.", alt: "Caisty POS administration dashboard" },
      { id: "pos-inventory", title: "Inventory", body: "Stock levels, minimum stock and restocking.", alt: "Caisty POS inventory management" },
      { id: "biz-reports", title: "Daily reports", body: "Synchronised sales appear in Caisty Business reports.", alt: "Caisty Business daily report" },
      { id: "biz-receipts", title: "Receipt management", body: "Find and review receipts from every register.", alt: "Caisty Business receipt management" },
    ],
    useCasesTitle: "Made for everyday trade",
    useCasesSubtitle: "One register, adapted to how you sell.",
    useCases: [
      { title: "Restaurants", body: "Open tables with amount and duration, payment straight from the table overview." },
      { title: "Cafés", body: "Fast tiles for drinks and pastries, discounts at a tap." },
      { title: "Bakeries", body: "Quick sales at the counter with cash calculator and cash count." },
      { title: "Fast food", body: "Queue numbers on the receipt and fast checkout." },
      { title: "Retail", body: "Product catalog, categories and inventory." },
    ],
  },
  links: { businessPage: "Caisty Business", posPage: "Caisty POS", learnMore: "Learn more" },
};

const de: ShowcaseCopy = {
  hero: {
    posAlt: "Caisty POS Verkaufsansicht mit Produktkatalog und Warenkorb",
    businessAlt: "Caisty Business Dashboard mit Umsatz, Bestellungen und Zahlungsübersicht",
    caption: "Ein verbundenes Software-Ökosystem für Verkauf und Unternehmensführung.",
    posLabel: "Caisty POS",
    businessLabel: "Caisty Business",
  },
  devices: {
    eyebrow: "Alle Geräte",
    title: "Dein Unternehmen. Deine Geräte. Ein verbundenes System.",
    subtitle: "Verkaufe an der Touchscreen-Kasse und verwalte alles Weitere im Browser – auf dem Bildschirm, der gerade zur Hand ist.",
    items: [
      { id: "terminal", name: "Touchscreen-Kasse", line: "Caisty POS als Desktop-App für Windows, für Touch gebaut.", badge: "pos" },
      { id: "desktop", name: "Desktop-Computer", line: "Caisty POS Desktop unter Windows oder Caisty Web im Browser, dazu Caisty Business.", badge: "both" },
      { id: "laptop", name: "Laptop", line: "Caisty Web als Kasse und Caisty Business für Berichte, Produkte und Team – beides im Browser.", badge: "browser" },
      { id: "tablet", name: "Tablet", line: "Caisty Business im Browser, angepasstes Layout.", badge: "browser" },
      { id: "phone", name: "Smartphone", line: "Caisty Business im Browser für den schnellen Blick unterwegs.", badge: "browser" },
    ],
    badges: { pos: "Caisty POS · Windows-App", browser: "Browser", both: "POS-App + Business" },
    facts: [
      "Caisty POS Desktop läuft als Windows-Anwendung, Caisty Web bringt dieselbe Kasse in einen aktuellen Browser. Native Apps für Android, iOS, macOS oder Linux gibt es nicht.",
      "Caisty Business braucht keine Installation – ein aktueller Webbrowser genügt.",
      "Bondrucker und Kassenschubladen hängen vom Modell ab – bitte Hardware vor dem Start testen. Kartenterminals sind nicht angebunden; Kartenzahlungen werden in der Kasse erfasst.",
    ],
  },
  trial: {
    badge: "{{days}} Tage kostenlos",
    title: "{{days}} Tage kostenlos testen",
    text: "Entdecke Caisty POS und Caisty Business {{days}} Tage lang kostenlos.",
    items: [
      "Voller Starter-Funktionsumfang",
      "Ein POS-Gerät",
      "Zugang zu Caisty POS und Caisty Business",
      "Keine Zahlungsdaten erforderlich",
    ],
    fiscalNote: "Kostenpflichtige Fiskal-Pakete sind von der kostenlosen Testphase ausgeschlossen.",
    cta: "Kostenlos starten",
  },
  fiscal: {
    eyebrow: "Geplante Erweiterung",
    name: "Fiscal Pack Germany",
    sub: "Cloud-TSE Deutschland",
    status: "Demnächst verfügbar",
    intro: "Erweitere Caisty um die geplante Cloud-TSE für Deutschland.",
    items: ["Cloud-TSE-Anbindung", "Digitale Belegsignierung", "Verwaltung der Fiskaldaten", "Geplanter Fiskal-Export"],
    paidNote: "Kostenpflichtige Erweiterung – auch während der kostenlosen Software-Testphase.",
    priceSuffix: "/ Monat",
    priceNote: "Vorläufiger Planungspreis, kein verbindliches Angebot.",
    disclaimer: "In Planung. Noch nicht buchbar. Es wird keine Zertifizierung, Anbieter-Anbindung oder Rechtskonformität zugesichert.",
    more: "Details zu den Preisen",
  },
  business: {
    eyebrow: "Caisty Business",
    title: "Caisty Business",
    subtitle: "Umsatz, Produkte, Team und Geräte an einem Ort — im Browser und direkt mit Caisty POS verbunden. Die professionelle Cloud-Verwaltung für Inhaber und Führungskräfte.",
    metaTitle: "Cloud-Verwaltung für Inhaber und Führungskräfte",
    heroAlt: "Caisty Business Dashboard mit Umsatz, Bestellungen, Durchschnittsbon und Zahlungsverteilung",
    ctaPrimary: "Kostenlos starten",
    ctaSecondary: "Preise ansehen",
    overview: {
      title: "Dein Geschäft auf einen Blick",
      intro: "Zahlen aus deinen Kassen, synchronisiert über Caisty Cloud.",
      items: [
        { title: "Umsatzübersicht", body: "Ursprünglicher, erstatteter und bereinigter Umsatz nebeneinander." },
        { title: "Verkaufsleistung", body: "Bestellungen, Belege und Durchschnittsbon je Zeitraum." },
        { title: "Bestellungen", body: "Kassen- und Online-Bestellungen in einer Liste." },
        { title: "Belege", body: "Synchronisierte POS-Belege suchen und prüfen." },
        { title: "Erstattungen & Korrekturen", body: "Lesende Übersicht bestätigter Erstattungen und Stornos." },
        { title: "Berichte & Exporte", body: "Zeitraumberichte mit PDF- und CSV-Export." },
      ],
      alt: "Caisty Business Berichte mit Umsatz, Bestellungen und MwSt. für den gewählten Zeitraum",
    },
    products: {
      title: "Produktverwaltung",
      intro: "Sortiment einmal pflegen – Kassen bleiben aktuell.",
      items: [
        { title: "Produkte & Kategorien", body: "Sortiment anlegen, bearbeiten und ordnen." },
        { title: "Produktbilder", body: "Erkennbare Produkte an der Kasse." },
        { title: "Katalogverwaltung", body: "Preise, Status und Verfügbarkeit je Kasse." },
        { title: "POS-Synchronisierung", body: "Freigegebene Kassen erhalten Cloud-Produkte automatisch." },
      ],
      alt: "Caisty Business Produktliste mit Kategorien, Preisen und Verfügbarkeit",
    },
    team: {
      title: "Teamverwaltung",
      intro: "Jedem Mitarbeitenden den passenden Zugang geben.",
      items: [
        { title: "Mitarbeitende", body: "Teammitglieder anlegen, bearbeiten und deaktivieren." },
        { title: "Rollen & Berechtigungen", body: "Administrator, Manager und Kassierer mit anpassbaren Rechten." },
        { title: "Kassenzuordnung", body: "Festlegen, welche POS-Geräte jemand nutzen darf." },
      ],
      alt: "Caisty Business Mitarbeiterliste mit Rollen, Status und Gerätezuordnung",
    },
    devicesLicenses: {
      title: "Geräte & Lizenzen",
      intro: "Behalte im Blick, welche Kassen deine Lizenz nutzen.",
      items: [
        { title: "Geräteübersicht", body: "Alle POS-Geräte mit Status und Version." },
        { title: "Gerätefreigabe", body: "Neue Geräte arbeiten erst nach deiner Freigabe." },
        { title: "Abo-Verwaltung", body: "Plan, Abrechnung und Rechnungen an einem Ort." },
        { title: "Lizenzverwaltung", body: "Belegte und freie Plätze auf einen Blick." },
      ],
      alt: "Caisty Business Geräteverwaltung mit Freigabe und Lizenzplätzen",
    },
    multi: {
      title: "Zugriff von verschiedenen Geräten",
      subtitle: "Dasselbe Caisty Business – angepasst an Smartphone, Tablet, Laptop und Desktop.",
    },
    connection: {
      title: "Verbunden mit Caisty POS",
      intro: "Caisty POS und Caisty Business arbeiten über Caisty Cloud zusammen.",
      steps: [
        { title: "An der Kasse verkaufen", body: "Caisty POS erfasst Verkäufe, Zahlungen und Belege – auch offline." },
        { title: "Synchronisieren", body: "Sobald eine Verbindung besteht, werden die Daten an Caisty Cloud übertragen." },
        { title: "In Business verwalten", body: "Zahlen auswerten, Produkte pflegen, Team und Geräte verwalten." },
        { title: "Zurück an die Kasse", body: "Freigegebene Geräte erhalten Produkte und Einstellungen aus der Cloud." },
      ],
    },
    cta: {
      title: "Bereit, dein Geschäft zu verbinden?",
      text: "Konto anlegen, Caisty POS installieren und alles in Caisty Business verwalten.",
      register: "Konto erstellen",
      login: "Anmelden",
      pricing: "Preise",
      pos: "Caisty POS",
    },
  },
  pos: {
    galleryEyebrow: "Produkttour",
    galleryTitle: "Caisty POS im Einsatz",
    gallerySubtitle: "Echte Ansichten der aktuellen Caisty-POS-Version. Ansicht wählen und vergrößern.",
    enlarge: "Screenshot vergrößern",
    close: "Schließen",
    prev: "Zurück",
    next: "Weiter",
    shots: [
      { id: "pos-sales", title: "Verkauf & Warenkorb", body: "Große Produktkacheln, Kategorien und ein übersichtlicher Warenkorb mit Rabatten.", alt: "Caisty POS Verkaufsansicht mit Produktkacheln und Warenkorb" },
      { id: "pos-tables", title: "Offene Tische", body: "Belegung, Betrag und Dauer je Tisch – direkt bar oder mit Karte bezahlen.", alt: "Caisty POS Übersicht offener Tische" },
      { id: "pos-calc", title: "Touch-Bargeldrechner", body: "Ziffernblock und Schnellbeträge zeigen das Rückgeld sofort.", alt: "Caisty POS Bargeldrechner mit Touch-Ziffernblock" },
      { id: "pos-count", title: "Kassenzählung", body: "Banknoten und Münzen getrennt gezählt, mit laufender Summe.", alt: "Caisty POS Kassenzählung mit Banknoten und Münzen" },
      { id: "pos-catalog", title: "Produktkatalog", body: "Produkte, Preise und Kategorien direkt an der Kasse verwalten.", alt: "Caisty POS Produktverwaltung" },
      { id: "pos-admin", title: "Administration", body: "Berichte, Filiale, Betrieb, Benutzer, Cloud und System in einem Dashboard.", alt: "Caisty POS Administrations-Dashboard" },
      { id: "pos-inventory", title: "Bestand", body: "Lagerbestände, Mindestbestand und Nachbuchen.", alt: "Caisty POS Bestandsverwaltung" },
      { id: "biz-reports", title: "Tagesberichte", body: "Synchronisierte Verkäufe erscheinen in den Berichten von Caisty Business.", alt: "Caisty Business Tagesbericht" },
      { id: "biz-receipts", title: "Belegverwaltung", body: "Belege aller Kassen finden und prüfen.", alt: "Caisty Business Belegverwaltung" },
    ],
    useCasesTitle: "Für den Alltag im Handel und in der Gastronomie",
    useCasesSubtitle: "Eine Kasse, angepasst an deine Art zu verkaufen.",
    useCases: [
      { title: "Restaurants", body: "Offene Tische mit Betrag und Dauer, Zahlung direkt aus der Tischübersicht." },
      { title: "Cafés", body: "Schnelle Kacheln für Getränke und Gebäck, Rabatte per Fingertipp." },
      { title: "Bäckereien", body: "Zügiger Verkauf an der Theke mit Bargeldrechner und Kassenzählung." },
      { title: "Fast Food", body: "Wartenummern auf dem Beleg und schneller Abschluss." },
      { title: "Einzelhandel", body: "Produktkatalog, Kategorien und Bestand." },
    ],
  },
  links: { businessPage: "Caisty Business", posPage: "Caisty POS", learnMore: "Mehr erfahren" },
};

const fr: ShowcaseCopy = {
  hero: {
    posAlt: "Écran de vente Caisty POS avec catalogue et panier",
    businessAlt: "Tableau de bord Caisty Business avec chiffre d’affaires, commandes et paiements",
    caption: "Un écosystème logiciel connecté pour la vente et la gestion de l’entreprise.",
    posLabel: "Caisty POS",
    businessLabel: "Caisty Business",
  },
  devices: {
    eyebrow: "Multi-appareils",
    title: "Votre entreprise. Vos appareils. Un système connecté.",
    subtitle: "Encaissez sur la caisse tactile et gérez le reste dans le navigateur — sur l’écran que vous avez sous la main.",
    items: [
      { id: "terminal", name: "Caisse tactile", line: "Application Caisty POS pour Windows, pensée pour le tactile.", badge: "pos" },
      { id: "desktop", name: "Ordinateur de bureau", line: "Caisty POS Desktop sous Windows ou Caisty Web dans le navigateur, avec Caisty Business.", badge: "both" },
      { id: "laptop", name: "Ordinateur portable", line: "Caisty Web comme caisse et Caisty Business pour les rapports, les produits et l’équipe — tous deux dans le navigateur.", badge: "browser" },
      { id: "tablet", name: "Tablette", line: "Caisty Business dans le navigateur, mise en page adaptée.", badge: "browser" },
      { id: "phone", name: "Smartphone", line: "Caisty Business dans le navigateur pour un coup d’œil en déplacement.", badge: "browser" },
    ],
    badges: { pos: "Caisty POS · App Windows", browser: "Navigateur", both: "App POS + Business" },
    facts: [
      "Caisty POS Desktop fonctionne comme application Windows ; Caisty Web offre la même caisse dans un navigateur récent. Il n’existe pas d’applications natives Android, iOS, macOS ou Linux.",
      "Caisty Business ne nécessite aucune installation : un navigateur récent suffit.",
      "Imprimantes de tickets et tiroirs-caisses dépendent du modèle — testez votre matériel avant la mise en service. Les terminaux de paiement ne sont pas intégrés ; les paiements par carte sont enregistrés dans la caisse.",
    ],
  },
  trial: {
    badge: "{{days}} jours gratuits",
    title: "Essayez Caisty gratuitement pendant {{days}} jours",
    text: "Découvrez Caisty POS et Caisty Business gratuitement pendant {{days}} jours.",
    items: [
      "Toutes les fonctions Starter",
      "Un appareil POS",
      "Accès à Caisty POS et Caisty Business",
      "Aucune donnée de paiement requise",
    ],
    fiscalNote: "Les packs fiscaux payants sont exclus de l’essai gratuit.",
    cta: "Commencer gratuitement",
  },
  fiscal: {
    eyebrow: "Extension prévue",
    name: "Fiscal Pack Germany",
    sub: "TSE cloud pour l’Allemagne",
    status: "Bientôt disponible",
    intro: "Complétez Caisty avec la TSE cloud prévue pour l’Allemagne.",
    items: ["Intégration TSE cloud", "Signature numérique des tickets", "Gestion des données fiscales", "Export fiscal prévu"],
    paidNote: "Extension payante – également pendant l’essai gratuit du logiciel.",
    priceSuffix: "/ mois",
    priceNote: "Prix de planification provisoire, sans engagement.",
    disclaimer: "En préparation. Pas encore réservable. Aucune certification, intégration de fournisseur ou conformité légale n’est revendiquée.",
    more: "Détails des tarifs",
  },
  business: {
    eyebrow: "Caisty Business",
    title: "Caisty Business",
    subtitle: "Chiffre d’affaires, produits, équipe et appareils au même endroit — dans votre navigateur et connectés à Caisty POS. La gestion cloud professionnelle pour dirigeants et responsables.",
    metaTitle: "Gestion cloud pour dirigeants et responsables",
    heroAlt: "Tableau de bord Caisty Business avec chiffre d’affaires, commandes, ticket moyen et répartition des paiements",
    ctaPrimary: "Commencer gratuitement",
    ctaSecondary: "Voir les tarifs",
    overview: {
      title: "Votre activité en un coup d’œil",
      intro: "Les chiffres de vos caisses, synchronisés via Caisty Cloud.",
      items: [
        { title: "Chiffre d’affaires", body: "Initial, remboursé et ajusté côte à côte." },
        { title: "Performance des ventes", body: "Commandes, tickets et ticket moyen par période." },
        { title: "Commandes", body: "Commandes en caisse et en ligne dans une seule liste." },
        { title: "Tickets", body: "Rechercher et consulter les tickets POS synchronisés." },
        { title: "Remboursements & corrections", body: "Vue en lecture seule des remboursements et annulations confirmés." },
        { title: "Rapports & exports", body: "Rapports par période avec export PDF et CSV." },
      ],
      alt: "Rapports Caisty Business avec chiffre d’affaires, commandes et TVA",
    },
    products: {
      title: "Gestion des produits",
      intro: "Gérez votre catalogue une fois, vos caisses restent à jour.",
      items: [
        { title: "Produits & catégories", body: "Créer, modifier et organiser votre offre." },
        { title: "Images produit", body: "Des produits reconnaissables en caisse." },
        { title: "Gestion du catalogue", body: "Prix, statut et disponibilité par caisse." },
        { title: "Synchronisation POS", body: "Les caisses autorisées reçoivent automatiquement les produits du cloud." },
      ],
      alt: "Liste de produits Caisty Business avec catégories, prix et disponibilité",
    },
    team: {
      title: "Gestion de l’équipe",
      intro: "Donnez à chacun le bon accès.",
      items: [
        { title: "Employés", body: "Ajouter, modifier et désactiver des membres." },
        { title: "Rôles & autorisations", body: "Administrateur, manager et caissier avec droits ajustables." },
        { title: "Affectation aux caisses", body: "Choisir les appareils POS qu’un employé peut utiliser." },
      ],
      alt: "Liste des employés Caisty Business avec rôles, statut et appareils",
    },
    devicesLicenses: {
      title: "Appareils & licences",
      intro: "Gardez le contrôle des caisses qui utilisent votre licence.",
      items: [
        { title: "Vue des appareils", body: "Tous les appareils POS avec statut et version." },
        { title: "Validation des appareils", body: "Un nouvel appareil ne fonctionne qu’après votre validation." },
        { title: "Gestion de l’abonnement", body: "Formule, facturation et factures au même endroit." },
        { title: "Gestion des licences", body: "Postes utilisés et disponibles en un coup d’œil." },
      ],
      alt: "Gestion des appareils Caisty Business avec validation et postes de licence",
    },
    multi: {
      title: "Accès depuis différents appareils",
      subtitle: "Le même Caisty Business — adapté au smartphone, à la tablette, au portable et au poste fixe.",
    },
    connection: {
      title: "Connecté à Caisty POS",
      intro: "Caisty POS et Caisty Business fonctionnent ensemble via Caisty Cloud.",
      steps: [
        { title: "Vendre en caisse", body: "Caisty POS enregistre ventes, paiements et tickets — même hors ligne." },
        { title: "Synchroniser", body: "Dès qu’une connexion est disponible, les données sont transmises à Caisty Cloud." },
        { title: "Gérer dans Business", body: "Analyser les chiffres, gérer produits, équipe et appareils." },
        { title: "Retour en caisse", body: "Les appareils autorisés reçoivent produits et paramètres depuis le cloud." },
      ],
    },
    cta: {
      title: "Prêt à connecter votre entreprise ?",
      text: "Créez votre compte, installez Caisty POS et gérez tout dans Caisty Business.",
      register: "Créer un compte",
      login: "Se connecter",
      pricing: "Tarifs",
      pos: "Caisty POS",
    },
  },
  pos: {
    galleryEyebrow: "Visite produit",
    galleryTitle: "Caisty POS en action",
    gallerySubtitle: "De vrais écrans de la version actuelle de Caisty POS. Sélectionnez une vue pour l’agrandir.",
    enlarge: "Agrandir la capture",
    close: "Fermer",
    prev: "Précédent",
    next: "Suivant",
    shots: [
      { id: "pos-sales", title: "Vente & panier", body: "Grandes tuiles produits, catégories et panier clair avec remises.", alt: "Écran de vente Caisty POS avec tuiles produits et panier" },
      { id: "pos-tables", title: "Tables ouvertes", body: "Occupation, montant et durée par table — paiement direct en espèces ou par carte.", alt: "Vue des tables ouvertes Caisty POS" },
      { id: "pos-calc", title: "Calculatrice tactile", body: "Pavé numérique et montants rapides affichent la monnaie à rendre.", alt: "Calculatrice d’espèces Caisty POS avec pavé tactile" },
      { id: "pos-count", title: "Comptage de caisse", body: "Billets et pièces comptés séparément avec total en direct.", alt: "Comptage de caisse Caisty POS avec billets et pièces" },
      { id: "pos-catalog", title: "Catalogue produits", body: "Gérer produits, prix et catégories directement en caisse.", alt: "Gestion des produits Caisty POS" },
      { id: "pos-admin", title: "Administration", body: "Rapports, magasin, opérations, utilisateurs, cloud et système dans un tableau de bord.", alt: "Tableau de bord d’administration Caisty POS" },
      { id: "pos-inventory", title: "Stock", body: "Niveaux de stock, stock minimum et réassort.", alt: "Gestion du stock Caisty POS" },
      { id: "biz-reports", title: "Rapports journaliers", body: "Les ventes synchronisées apparaissent dans les rapports Caisty Business.", alt: "Rapport journalier Caisty Business" },
      { id: "biz-receipts", title: "Gestion des tickets", body: "Retrouver et consulter les tickets de toutes les caisses.", alt: "Gestion des tickets Caisty Business" },
    ],
    useCasesTitle: "Pensé pour le commerce au quotidien",
    useCasesSubtitle: "Une caisse, adaptée à votre façon de vendre.",
    useCases: [
      { title: "Restaurants", body: "Tables ouvertes avec montant et durée, paiement depuis la vue des tables." },
      { title: "Cafés", body: "Tuiles rapides pour boissons et viennoiseries, remises d’un geste." },
      { title: "Boulangeries", body: "Vente rapide au comptoir avec calculatrice et comptage de caisse." },
      { title: "Restauration rapide", body: "Numéros d’attente sur le ticket et encaissement rapide." },
      { title: "Commerce de détail", body: "Catalogue, catégories et stock." },
    ],
  },
  links: { businessPage: "Caisty Business", posPage: "Caisty POS", learnMore: "En savoir plus" },
};

const ar: ShowcaseCopy = {
  hero: {
    posAlt: "شاشة البيع في Caisty POS مع كتالوج المنتجات وسلة المشتريات",
    businessAlt: "لوحة Caisty Business مع الإيرادات والطلبات ونظرة عامة على المدفوعات",
    caption: "منظومة برمجية متصلة واحدة لإدارة المبيعات وعمليات النشاط التجاري.",
    posLabel: "Caisty POS",
    businessLabel: "Caisty Business",
  },
  devices: {
    eyebrow: "أجهزة متعددة",
    title: "نشاطك التجاري. أجهزتك. نظام واحد متصل.",
    subtitle: "بِع على الكاشير باللمس وأدِر كل ما عدا ذلك من المتصفح — على الشاشة المتاحة لديك.",
    items: [
      { id: "terminal", name: "كاشير باللمس", line: "تطبيق Caisty POS لسطح المكتب على Windows، مصمم للمس.", badge: "pos" },
      { id: "desktop", name: "حاسوب مكتبي", line: "Caisty POS Desktop على Windows أو Caisty Web في المتصفح، مع Caisty Business.", badge: "both" },
      { id: "laptop", name: "حاسوب محمول", line: "Caisty Web كنقطة بيع وCaisty Business للتقارير والمنتجات والفريق — كلاهما في المتصفح.", badge: "browser" },
      { id: "tablet", name: "جهاز لوحي", line: "Caisty Business في المتصفح بتخطيط متجاوب.", badge: "browser" },
      { id: "phone", name: "هاتف ذكي", line: "Caisty Business في المتصفح لنظرة سريعة أثناء التنقل.", badge: "browser" },
    ],
    badges: { pos: "Caisty POS · تطبيق Windows", browser: "المتصفح", both: "تطبيق POS + Business" },
    facts: [
      "يعمل Caisty POS Desktop كتطبيق على Windows، ويقدّم Caisty Web نقطة البيع نفسها في متصفح حديث. لا توجد تطبيقات أصلية لأنظمة Android أو iOS أو macOS أو Linux.",
      "لا يحتاج Caisty Business إلى تثبيت: يكفي متصفح ويب حديث.",
      "تعتمد طابعات الإيصالات وأدراج النقود على الطراز — يُرجى اختبار أجهزتك قبل التشغيل. أجهزة الدفع بالبطاقة غير مدمجة؛ تُسجَّل مدفوعات البطاقة في الكاشير.",
    ],
  },
  trial: {
    badge: "{{days}} يومًا مجانًا",
    title: "جرّب Caisty مجانًا لمدة {{days}} يومًا",
    text: "اكتشف Caisty POS و Caisty Business مجانًا لمدة {{days}} يومًا.",
    items: [
      "جميع ميزات خطة Starter",
      "جهاز POS واحد",
      "الوصول إلى Caisty POS و Caisty Business",
      "لا حاجة إلى بيانات الدفع",
    ],
    fiscalNote: "الحزم الضريبية المدفوعة غير مشمولة في الفترة التجريبية المجانية.",
    cta: "ابدأ مجانًا",
  },
  fiscal: {
    eyebrow: "إضافة مخططة",
    name: "Fiscal Pack Germany",
    sub: "TSE سحابية لألمانيا",
    status: "قريبًا",
    intro: "وسّع Caisty بوحدة TSE السحابية المخططة لألمانيا.",
    items: ["ربط TSE السحابية", "توقيع رقمي للإيصالات", "إدارة البيانات الضريبية", "تصدير ضريبي مخطط"],
    paidNote: "إضافة مدفوعة – حتى خلال الفترة التجريبية المجانية للبرنامج.",
    priceSuffix: "/ شهريًا",
    priceNote: "سعر تخطيطي مؤقت وليس عرضًا ملزمًا.",
    disclaimer: "قيد التخطيط. غير متاح للحجز بعد. لا يُدّعى أي اعتماد أو تكامل مع مزوّد أو امتثال قانوني.",
    more: "تفاصيل الأسعار",
  },
  business: {
    eyebrow: "Caisty Business",
    title: "Caisty Business",
    subtitle: "الإيرادات والمنتجات والفريق والأجهزة في مكان واحد — من المتصفح ومتصلة مباشرة بـ Caisty POS. منصة إدارة سحابية احترافية لأصحاب الأعمال والمديرين.",
    metaTitle: "إدارة سحابية لأصحاب الأعمال والمديرين",
    heroAlt: "لوحة Caisty Business تعرض الإيرادات والطلبات ومتوسط الإيصال وتوزيع المدفوعات",
    ctaPrimary: "ابدأ مجانًا",
    ctaSecondary: "عرض الأسعار",
    overview: {
      title: "نشاطك في لمحة",
      intro: "أرقام من أجهزة الكاشير لديك، تتم مزامنتها عبر Caisty Cloud.",
      items: [
        { title: "نظرة على الإيرادات", body: "الإيرادات الأصلية والمستردة والمعدّلة جنبًا إلى جنب." },
        { title: "أداء المبيعات", body: "الطلبات والإيصالات ومتوسط الإيصال حسب الفترة." },
        { title: "الطلبات", body: "طلبات الكاشير والطلبات عبر الإنترنت في قائمة واحدة." },
        { title: "الإيصالات", body: "البحث في إيصالات POS المتزامنة ومراجعتها." },
        { title: "المرتجعات والتصحيحات", body: "عرض للقراءة فقط للمرتجعات والإلغاءات المؤكدة." },
        { title: "التقارير والتصدير", body: "تقارير حسب الفترة مع تصدير PDF و CSV." },
      ],
      alt: "تقارير Caisty Business مع الإيرادات والطلبات وضريبة القيمة المضافة",
    },
    products: {
      title: "إدارة المنتجات",
      intro: "حدّث الكتالوج مرة واحدة لتبقى أجهزة الكاشير محدّثة.",
      items: [
        { title: "المنتجات والفئات", body: "إنشاء التشكيلة وتعديلها وتنظيمها." },
        { title: "صور المنتجات", body: "منتجات سهلة التعرف على الكاشير." },
        { title: "إدارة الكتالوج", body: "الأسعار والحالة والتوفر لكل جهاز كاشير." },
        { title: "مزامنة POS", body: "تتلقى أجهزة POS المعتمدة منتجات السحابة تلقائيًا." },
      ],
      alt: "قائمة منتجات Caisty Business مع الفئات والأسعار والتوفر",
    },
    team: {
      title: "إدارة الفريق",
      intro: "امنح كل موظف صلاحية الوصول المناسبة.",
      items: [
        { title: "الموظفون", body: "إضافة أعضاء الفريق وتعديلهم وإيقافهم." },
        { title: "الأدوار والصلاحيات", body: "مسؤول ومدير وكاشير بصلاحيات قابلة للتعديل." },
        { title: "تعيين أجهزة الكاشير", body: "تحديد أجهزة POS التي يمكن للموظف استخدامها." },
      ],
      alt: "قائمة موظفي Caisty Business مع الأدوار والحالة وتعيين الأجهزة",
    },
    devicesLicenses: {
      title: "الأجهزة والتراخيص",
      intro: "تحكّم في أجهزة الكاشير التي تستخدم ترخيصك.",
      items: [
        { title: "نظرة على الأجهزة", body: "جميع أجهزة POS مع الحالة والإصدار." },
        { title: "اعتماد الأجهزة", body: "لا يعمل الجهاز الجديد إلا بعد اعتمادك." },
        { title: "إدارة الاشتراك", body: "الخطة والفوترة والفواتير في مكان واحد." },
        { title: "إدارة التراخيص", body: "المقاعد المستخدمة والمتاحة في لمحة." },
      ],
      alt: "إدارة أجهزة Caisty Business مع الاعتماد ومقاعد الترخيص",
    },
    multi: {
      title: "الوصول من أجهزة مختلفة",
      subtitle: "نفس Caisty Business — مُكيَّف للهاتف والجهاز اللوحي والحاسوب المحمول والمكتبي.",
    },
    connection: {
      title: "متصل مع Caisty POS",
      intro: "يعمل Caisty POS و Caisty Business معًا عبر Caisty Cloud.",
      steps: [
        { title: "البيع على الكاشير", body: "يسجّل Caisty POS المبيعات والمدفوعات والإيصالات — حتى دون اتصال." },
        { title: "المزامنة", body: "عند توفر الاتصال تُنقل البيانات إلى Caisty Cloud." },
        { title: "الإدارة في Business", body: "تحليل الأرقام وإدارة المنتجات والفريق والأجهزة." },
        { title: "العودة إلى الكاشير", body: "تتلقى الأجهزة المعتمدة المنتجات والإعدادات من السحابة." },
      ],
    },
    cta: {
      title: "مستعد لربط نشاطك التجاري؟",
      text: "أنشئ حسابك وثبّت Caisty POS وأدِر كل شيء في Caisty Business.",
      register: "إنشاء حساب",
      login: "تسجيل الدخول",
      pricing: "الأسعار",
      pos: "Caisty POS",
    },
  },
  pos: {
    galleryEyebrow: "جولة في المنتج",
    galleryTitle: "Caisty POS أثناء العمل",
    gallerySubtitle: "شاشات حقيقية من الإصدار الحالي لـ Caisty POS. اختر عرضًا لتكبيره.",
    enlarge: "تكبير لقطة الشاشة",
    close: "إغلاق",
    prev: "السابق",
    next: "التالي",
    shots: [
      { id: "pos-sales", title: "البيع وسلة المشتريات", body: "مربعات منتجات كبيرة وفئات وسلة واضحة مع الخصومات.", alt: "شاشة البيع في Caisty POS مع مربعات المنتجات والسلة" },
      { id: "pos-tables", title: "الطاولات المفتوحة", body: "الإشغال والمبلغ والمدة لكل طاولة — والدفع نقدًا أو بالبطاقة مباشرة.", alt: "نظرة على الطاولات المفتوحة في Caisty POS" },
      { id: "pos-calc", title: "حاسبة النقد باللمس", body: "لوحة أرقام ومبالغ سريعة تعرض الباقي فورًا.", alt: "حاسبة النقد في Caisty POS مع لوحة أرقام باللمس" },
      { id: "pos-count", title: "عدّ النقد", body: "عدّ الأوراق النقدية والقطع المعدنية بشكل منفصل مع المجموع.", alt: "عدّ النقد في Caisty POS" },
      { id: "pos-catalog", title: "كتالوج المنتجات", body: "إدارة المنتجات والأسعار والفئات مباشرة على الكاشير.", alt: "إدارة المنتجات في Caisty POS" },
      { id: "pos-admin", title: "الإدارة", body: "التقارير والمتجر والعمليات والمستخدمون والسحابة والنظام في لوحة واحدة.", alt: "لوحة الإدارة في Caisty POS" },
      { id: "pos-inventory", title: "المخزون", body: "مستويات المخزون والحد الأدنى وإعادة التزويد.", alt: "إدارة المخزون في Caisty POS" },
      { id: "biz-reports", title: "التقارير اليومية", body: "تظهر المبيعات المتزامنة في تقارير Caisty Business.", alt: "تقرير يومي في Caisty Business" },
      { id: "biz-receipts", title: "إدارة الإيصالات", body: "العثور على إيصالات جميع أجهزة الكاشير ومراجعتها.", alt: "إدارة الإيصالات في Caisty Business" },
    ],
    useCasesTitle: "مصمم للتجارة اليومية",
    useCasesSubtitle: "كاشير واحد يتكيّف مع طريقة بيعك.",
    useCases: [
      { title: "المطاعم", body: "طاولات مفتوحة مع المبلغ والمدة، والدفع من نظرة الطاولات." },
      { title: "المقاهي", body: "مربعات سريعة للمشروبات والمعجنات، وخصومات بلمسة." },
      { title: "المخابز", body: "بيع سريع على المنضدة مع حاسبة النقد وعدّ الصندوق." },
      { title: "الوجبات السريعة", body: "أرقام انتظار على الإيصال وإتمام سريع للدفع." },
      { title: "متاجر التجزئة", body: "كتالوج المنتجات والفئات والمخزون." },
    ],
  },
  links: { businessPage: "Caisty Business", posPage: "Caisty POS", learnMore: "اعرف المزيد" },
};

const SHOWCASE: Record<BaseLanguage, ShowcaseCopy> = { en, de, fr, ar };

/** it/es/pt fall back to English, like the other marketing pages. */
export function showcaseCopy(language: string): ShowcaseCopy {
  const k = String(language || "en").slice(0, 2) as BaseLanguage;
  return SHOWCASE[k] ?? en;
}

export function withDays(text: string, days: number): string {
  return text.replace(/\{\{days\}\}/g, String(days));
}
