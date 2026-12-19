/**
 * CLOUD.01 — copy for the product overview (/products), Caisty Web (/caisty-web),
 * Caisty Vision (/caisty-vision), the Caisty POS Desktop additions and the
 * pricing additions. en / de / fr / ar; it / es / pt fall back to English like
 * the other marketing pages (KI-12).
 *
 * Claim rules (owner brief CLOUD.01):
 * - Only verified, implemented capabilities are described as available.
 * - Caisty Web (CLOUD.01B): existing licensed browser platform of the Caisty register,
 *   opened from Caisty Business. No claim of offline cold start, PWA, tablet/phone
 *   layout or direct hardware control. The Business launch itself follows
 *   VITE_POS_WEB_ENABLED / VITE_POS_WEB_URL (config/posConfig.ts).
 * - No verified hardware compatibility claims.
 * - Caisty Vision and Fiscal Pack Germany: Coming Soon, no price, not purchasable,
 *   no compliance or certification claims.
 * - Brand names are never translated.
 */
import type { BaseLanguage } from "./types";

type Item = { title: string; body: string };

export type ProductPagesCopy = {
  status: { available: string; soon: string; included: string };
  nav: { overview: string; overviewHint: string };
  products: Record<"posDesktop" | "web" | "business" | "vision", { tagline: string; body: string }>;
  overview: {
    metaTitle: string;
    metaDescription: string;
    eyebrow: string;
    title: string;
    subtitle: string;
    coreTitle: string;
    coreSubtitle: string;
    licence: { title: string; body: string; points: string[] };
    futureTitle: string;
    futureSubtitle: string;
    fiscalBody: string;
    learnMore: string;
    cta: { title: string; text: string; primary: string; secondary: string };
  };
  posDesktop: {
    metaTitle: string;
    metaDescription: string;
    featuresEyebrow: string;
    featuresTitle: string;
    featuresSubtitle: string;
    features: Item[];
    hardwareNote: string;
    download: {
      eyebrow: string;
      title: string;
      text: string;
      steps: string[];
      primary: string;
      secondary: string;
      note: string;
    };
  };
  web: {
    metaTitle: string;
    metaDescription: string;
    eyebrow: string;
    title: string;
    subtitle: string;
    statusAvailable: string;
    openBusiness: string;
    sharedTitle: string;
    sharedBody: string;
    sharedPoints: string[];
    scopeTitle: string;
    scopeSubtitle: string;
    scope: Item[];
    accessTitle: string;
    accessSteps: string[];
    compatTitle: string;
    compatPoints: string[];
    cta: { title: string; text: string; primary: string; secondary: string };
  };
  vision: {
    metaTitle: string;
    metaDescription: string;
    eyebrow: string;
    title: string;
    subtitle: string;
    conceptTitle: string;
    conceptBody: string;
    conceptPoints: string[];
    screenLabel: string;
    kitchenLabel: string;
    zoneMenu: string;
    zoneAds: string;
    zonePickup: string;
    illustrationAlt: string;
    modulesTitle: string;
    modulesSubtitle: string;
    modules: Array<Item & { id: "menu" | "ads" | "pickup" | "kitchen" }>;
    managedTitle: string;
    managedBody: string;
    noteTitle: string;
    note: string;
    cta: { title: string; text: string; primary: string; secondary: string };
  };
  pricing: {
    previewBadge: string;
    netNote: string;
    perMonth: string;
    effectiveMonthly: string;
    billedAnnually: string;
    billedMonthly: string;
    registers: (count: number) => string;
    includedTitle: string;
    included: string[];
    sharedLicence: string;
    planFeatures: { starter: string[]; pro: string[]; business: string[] };
  };
};

const en: ProductPagesCopy = {
  status: { available: "Available", soon: "Coming soon", included: "Included" },
  nav: { overview: "All products", overviewHint: "Overview and status" },
  products: {
    posDesktop: {
      tagline: "The Windows cash register",
      body: "Sales, payments, receipts, shifts and reports in a touch-optimised Windows application that keeps selling while offline.",
    },
    web: {
      tagline: "The register in your browser",
      body: "The Caisty register as a browser application. It shares the register licence allowance with Caisty POS Desktop.",
    },
    business: {
      tagline: "Management in the browser",
      body: "Products, employees, devices, licences, reports, subscription and invoices — included with every POS plan.",
    },
    vision: {
      tagline: "Digital screens for your business",
      body: "Digital menus, advertising, pickup numbers and kitchen displays — our next product, managed centrally through Caisty Vision Web.",
    },
  },
  overview: {
    metaTitle: "Products – Caisty",
    metaDescription:
      "Caisty POS Desktop, Caisty Web and Caisty Business: one cash register product on two platforms with browser-based management. Caisty Vision coming soon.",
    eyebrow: "Caisty products",
    title: "One cash register. Two platforms. Management included.",
    subtitle:
      "Caisty POS Desktop and Caisty Web are the same cash register product on two platforms. Caisty Business is included with every plan.",
    coreTitle: "Caisty Core",
    coreSubtitle: "Everything you need to sell and to run your business.",
    licence: {
      title: "One licence for Desktop and Web",
      body: "Your plan defines how many registers you can use. Every approved register counts towards the same allowance — whether it runs on Caisty POS Desktop or Caisty Web.",
      points: [
        "Starter: 1 register · Pro: 3 registers · Business: 5 registers",
        "Caisty Business is included with every plan",
        "New registers only work after you approve them in Caisty Business",
      ],
    },
    futureTitle: "Coming soon",
    futureSubtitle: "Products in development. They are not available for purchase yet.",
    fiscalBody:
      "A planned add-on for fiscal requirements in Germany. Caisty Core 1.0 does not provide fiscalisation; no certification or compliance is claimed.",
    learnMore: "Learn more",
    cta: {
      title: "Start with Caisty Core",
      text: "Create your account, try Caisty free of charge and manage everything in Caisty Business.",
      primary: "Start for free",
      secondary: "View pricing",
    },
  },
  posDesktop: {
    metaTitle: "Caisty POS Desktop – Cash register software for Windows",
    metaDescription:
      "Caisty POS Desktop: Windows cash register with employee PIN login, shifts, refunds, inventory, queue numbers, reports and cloud synchronisation with Caisty Business.",
    featuresEyebrow: "Caisty POS Desktop",
    featuresTitle: "Everything at the register",
    featuresSubtitle: "The functions of the current Caisty POS Desktop release.",
    features: [
      { title: "Sales & checkout", body: "Product tiles, categories, cart, discounts and a fast checkout." },
      { title: "Employee PIN login", body: "Every employee signs in at the register with a personal PIN." },
      { title: "Products & categories", body: "Maintain your range at the register or centrally in Caisty Business." },
      { title: "Shift management", body: "Open and close shifts with opening float, cash count and difference." },
      { title: "Cash & card payments", body: "Record cash and card payments. Card terminals are not integrated." },
      { title: "Refunds & corrections", body: "Refunds confirmed with the employee's own PIN and recorded in the audit trail." },
      { title: "Reports & receipts", body: "Daily reports, receipt history and printable receipts." },
      { title: "Inventory", body: "Stock levels, minimum stock and restocking." },
      { title: "Cloud synchronisation", body: "Sales are stored locally and synchronised with Caisty Cloud when online." },
      { title: "Queue numbers", body: "Queue numbers on the receipt for counter and pickup service." },
    ],
    hardwareNote:
      "Hardware compatibility (receipt printers, cash drawers, scanners) has not been certified yet. Please test your devices before going live.",
    download: {
      eyebrow: "Download",
      title: "Caisty POS Desktop for Windows",
      text: "The installer is provided through Caisty Business. After signing in you always receive the current official release with its checksum.",
      steps: [
        "Create your Caisty account",
        "Open Caisty Business → Caisty POS",
        "Download and install the current Windows release",
        "Approve the new register in Caisty Business",
      ],
      primary: "Create account",
      secondary: "Log in to download",
      note: "Windows 64-bit. There are no native macOS, Linux, Android or iOS apps.",
    },
  },
  web: {
    metaTitle: "Caisty Web – The Caisty cash register in your browser",
    metaDescription: "Caisty Web is the browser platform of the Caisty cash register. Same licence, same register allowance and the same data as Caisty POS Desktop – opened from Caisty Business.",
    eyebrow: "Caisty Web",
    title: "The Caisty register in your browser",
    subtitle: "Caisty Web is the same cash register as Caisty POS Desktop, running in the browser. You open it from Caisty Business – with your existing licence and no separate subscription.",
    statusAvailable: "Included in every Caisty plan",
    openBusiness: "Open Caisty Business",
    sharedTitle: "One licence, two platforms",
    sharedBody: "Caisty Web needs no separate subscription. Each Caisty Web register uses one register of your plan, exactly like a Caisty POS Desktop register.",
    sharedPoints: [
      "Starter 1 · Pro 3 · Business 5 registers in total",
      "Combine Desktop and Web registers freely within your allowance",
      "Approve, block and release registers in Caisty Business",
    ],
    scopeTitle: "Everything your counter needs",
    scopeSubtitle: "Caisty Web uses the same application and the same processes as Caisty POS Desktop.",
    scope: [
      { title: "Access in the browser", body: "Open the register in a new browser tab directly from Caisty Business – no installation needed." },
      { title: "Licence activation", body: "The register is activated with your existing Caisty licence, just like on the desktop." },
      { title: "Device approval", body: "Every new browser register appears in Caisty Business and only works after you approve it." },
      { title: "Employee PIN", body: "Employees sign in with their PIN; permissions are managed centrally in Caisty Business." },
      { title: "Sales and receipts", body: "Products, cart, discounts, payments, refunds, shifts and receipts – the same workflow as on the desktop." },
      { title: "Synchronised with Caisty Business", body: "Sales, receipts and stock movements synchronise with Caisty Cloud and appear in your reports." },
    ],
    accessTitle: "How to open Caisty Web",
    accessSteps: [
      "Sign in to Caisty Business.",
      "Go to “POS” and choose “Open Caisty Web”.",
      "Activate the register with your licence and approve it under “Devices”.",
      "Employees sign in with their PIN and start selling.",
    ],
    compatTitle: "Good to know",
    compatPoints: [
      "Recommended: a current version of Google Chrome or Microsoft Edge on a desktop or laptop computer.",
      "An internet connection is needed to activate the register and to synchronise with Caisty Business.",
      "Receipts are printed through the browser’s print dialog.",
      "Each browser counts as its own register. Clearing the browser data requires a new approval.",
    ],
    cta: { title: "Start with Caisty today", text: "Create your account, try Caisty free of charge and use the register on the desktop or in the browser.", primary: "Start for free", secondary: "Caisty POS Desktop" },
  },
  vision: {
    metaTitle: "Caisty Vision – Coming soon",
    metaDescription:
      "Caisty Vision is our next product: digital menus, advertising, pickup monitor and kitchen display on your screens. Coming soon.",
    eyebrow: "Caisty Vision · Coming soon",
    title: "Your screens, working for your business",
    subtitle:
      "Caisty Vision is our next independent SaaS product. It turns TVs, monitors and projectors into digital menus, advertising areas, pickup monitors and kitchen displays.",
    conceptTitle: "One screen, several areas",
    conceptBody:
      "Divide a single TV, monitor or projector into configurable display areas. Your menu, an advertisement and the current pickup numbers can share the same public screen.",
    conceptPoints: [
      "Configurable areas on one public screen",
      "Kitchen Display on a separate internal kitchen screen",
      "Managed centrally through Caisty Vision Web",
    ],
    screenLabel: "Public screen",
    kitchenLabel: "Kitchen screen",
    zoneMenu: "Digital Menu",
    zoneAds: "Advertising",
    zonePickup: "Pickup",
    illustrationAlt:
      "Concept illustration: one public screen divided into menu, advertising and pickup areas, and a separate kitchen screen",
    modulesTitle: "Planned modules",
    modulesSubtitle: "Every module is in development and not available yet.",
    modules: [
      { id: "menu", title: "Digital Menu", body: "Menu boards with products, categories and prices on your screens." },
      { id: "ads", title: "Advertising", body: "Promotions and images in a dedicated screen area." },
      { id: "pickup", title: "Pickup Monitor", body: "Shows customers which orders are ready for pickup." },
      { id: "kitchen", title: "Kitchen Display", body: "Orders for the kitchen on a separate internal screen." },
    ],
    managedTitle: "Managed through Caisty Vision Web",
    managedBody:
      "Screens, areas and content will be managed centrally in the browser through Caisty Vision Web.",
    noteTitle: "Status",
    note: "Caisty Vision is in development. It cannot be booked yet and has no published prices. Details may change before launch.",
    cta: {
      title: "Interested in Caisty Vision?",
      text: "Tell us about your screens and your business — we will keep you informed.",
      primary: "Contact us",
      secondary: "All products",
    },
  },
  pricing: {
    previewBadge: "Staging preview — pending final owner confirmation",
    netNote: "All prices are net, excluding applicable VAT.",
    perMonth: " / month",
    effectiveMonthly: "per month, billed annually",
    billedAnnually: "{{amount}} billed annually",
    billedMonthly: "Billed monthly",
    registers: (n) => (n === 1 ? "1 register" : `${n} registers`),
    includedTitle: "Included in every plan",
    included: [
      "Caisty POS Desktop for Windows",
      "Caisty Web – the register in your browser, same register allowance",
      "Caisty Business for management in the browser",
      "Free trial before you decide",
    ],
    sharedLicence:
      "Caisty POS Desktop and Caisty Web share your plan's register allowance: every approved register counts once, whichever platform it runs on.",
    planFeatures: {
      starter: [
        "1 register",
        "Caisty Business included",
        "Sales, shifts, refunds, reports, inventory",
        "Email support",
      ],
      pro: [
        "3 registers",
        "Caisty Business included",
        "Sales, shifts, refunds, reports, inventory",
        "Email support",
      ],
      business: [
        "5 registers",
        "Caisty Business included",
        "Sales, shifts, refunds, reports, inventory",
        "Email support",
      ],
    },
  },
};

const de: ProductPagesCopy = {
  status: { available: "Verfügbar", soon: "Demnächst", included: "Inklusive" },
  nav: { overview: "Alle Produkte", overviewHint: "Übersicht und Status" },
  products: {
    posDesktop: {
      tagline: "Die Windows-Kasse",
      body: "Verkauf, Zahlungen, Belege, Schichten und Berichte in einer touch-optimierten Windows-Anwendung, die auch offline weiterverkauft.",
    },
    web: {
      tagline: "Die Kasse im Browser",
      body: "Die Caisty-Kasse als Browser-Anwendung. Sie teilt das Kassenkontingent der Lizenz mit Caisty POS Desktop.",
    },
    business: {
      tagline: "Verwaltung im Browser",
      body: "Produkte, Mitarbeiter, Geräte, Lizenzen, Berichte, Abonnement und Rechnungen – in jedem POS-Plan enthalten.",
    },
    vision: {
      tagline: "Digitale Bildschirme für Ihr Geschäft",
      body: "Digitale Menüs, Werbung, Abholnummern und Küchendisplays – unser nächstes Produkt, zentral verwaltet über Caisty Vision Web.",
    },
  },
  overview: {
    metaTitle: "Produkte – Caisty",
    metaDescription:
      "Caisty POS Desktop, Caisty Web und Caisty Business: ein Kassenprodukt auf zwei Plattformen mit Verwaltung im Browser. Caisty Vision demnächst.",
    eyebrow: "Caisty Produkte",
    title: "Eine Kasse. Zwei Plattformen. Verwaltung inklusive.",
    subtitle:
      "Caisty POS Desktop und Caisty Web sind dasselbe Kassenprodukt auf zwei Plattformen. Caisty Business ist in jedem Plan enthalten.",
    coreTitle: "Caisty Core",
    coreSubtitle: "Alles, was Sie zum Verkaufen und Führen Ihres Geschäfts brauchen.",
    licence: {
      title: "Eine Lizenz für Desktop und Web",
      body: "Ihr Plan legt fest, wie viele Kassen Sie nutzen können. Jede freigegebene Kasse zählt zum selben Kontingent – egal ob sie mit Caisty POS Desktop oder Caisty Web läuft.",
      points: [
        "Starter: 1 Kasse · Pro: 3 Kassen · Business: 5 Kassen",
        "Caisty Business ist in jedem Plan enthalten",
        "Neue Kassen arbeiten erst nach Ihrer Freigabe in Caisty Business",
      ],
    },
    futureTitle: "Demnächst",
    futureSubtitle: "Produkte in Entwicklung. Sie sind noch nicht buchbar.",
    fiscalBody:
      "Ein geplantes Add-on für fiskalische Anforderungen in Deutschland. Caisty Core 1.0 bietet keine Fiskalisierung; es werden keine Zertifizierung oder Konformität zugesagt.",
    learnMore: "Mehr erfahren",
    cta: {
      title: "Starten Sie mit Caisty Core",
      text: "Konto anlegen, Caisty kostenlos testen und alles in Caisty Business verwalten.",
      primary: "Kostenlos starten",
      secondary: "Preise ansehen",
    },
  },
  posDesktop: {
    metaTitle: "Caisty POS Desktop – Kassensoftware für Windows",
    metaDescription:
      "Caisty POS Desktop: Windows-Kasse mit Mitarbeiter-PIN, Schichten, Erstattungen, Lager, Wartenummern, Berichten und Cloud-Synchronisation mit Caisty Business.",
    featuresEyebrow: "Caisty POS Desktop",
    featuresTitle: "Alles an der Kasse",
    featuresSubtitle: "Die Funktionen der aktuellen Version von Caisty POS Desktop.",
    features: [
      { title: "Verkauf & Kassieren", body: "Produktkacheln, Kategorien, Warenkorb, Rabatte und schneller Bezahlvorgang." },
      { title: "Mitarbeiter-PIN-Anmeldung", body: "Jeder Mitarbeiter meldet sich mit einer persönlichen PIN an der Kasse an." },
      { title: "Produkte & Kategorien", body: "Sortiment an der Kasse oder zentral in Caisty Business pflegen." },
      { title: "Schichtverwaltung", body: "Schichten mit Anfangsbestand, Kassenzählung und Differenz öffnen und schließen." },
      { title: "Bar- & Kartenzahlungen", body: "Bar- und Kartenzahlungen erfassen. Kartenterminals sind nicht angebunden." },
      { title: "Erstattungen & Korrekturen", body: "Erstattungen mit der eigenen Mitarbeiter-PIN bestätigt und im Prüfprotokoll erfasst." },
      { title: "Berichte & Belege", body: "Tagesberichte, Belegverlauf und druckbare Belege." },
      { title: "Lager", body: "Bestände, Mindestbestand und Nachbestellung." },
      { title: "Cloud-Synchronisation", body: "Verkäufe werden lokal gespeichert und online mit Caisty Cloud synchronisiert." },
      { title: "Wartenummern", body: "Wartenummern auf dem Beleg für Theken- und Abholservice." },
    ],
    hardwareNote:
      "Die Hardware-Kompatibilität (Bondrucker, Kassenladen, Scanner) ist noch nicht zertifiziert. Bitte testen Sie Ihre Geräte vor dem Echtbetrieb.",
    download: {
      eyebrow: "Download",
      title: "Caisty POS Desktop für Windows",
      text: "Das Installationsprogramm erhalten Sie über Caisty Business. Nach der Anmeldung bekommen Sie stets die aktuelle offizielle Version mit Prüfsumme.",
      steps: [
        "Caisty-Konto anlegen",
        "Caisty Business → Caisty POS öffnen",
        "Aktuelle Windows-Version herunterladen und installieren",
        "Neue Kasse in Caisty Business freigeben",
      ],
      primary: "Konto anlegen",
      secondary: "Anmelden und herunterladen",
      note: "Windows 64-Bit. Es gibt keine nativen Apps für macOS, Linux, Android oder iOS.",
    },
  },
  web: {
    metaTitle: "Caisty Web – Die Caisty-Kasse im Browser",
    metaDescription: "Caisty Web ist die Browser-Plattform der Caisty-Kasse. Gleiche Lizenz, gleiches Kassenkontingent und dieselben Daten wie Caisty POS Desktop – geöffnet über Caisty Business.",
    eyebrow: "Caisty Web",
    title: "Die Caisty-Kasse im Browser",
    subtitle: "Caisty Web ist dieselbe Kasse wie Caisty POS Desktop – im Browser. Sie öffnen sie über Caisty Business, mit Ihrer bestehenden Lizenz und ohne eigenes Abonnement.",
    statusAvailable: "In jedem Caisty-Plan enthalten",
    openBusiness: "Caisty Business öffnen",
    sharedTitle: "Eine Lizenz, zwei Plattformen",
    sharedBody: "Caisty Web braucht kein eigenes Abonnement. Jede Caisty-Web-Kasse belegt eine Kasse Ihres Plans – genau wie eine Kasse mit Caisty POS Desktop.",
    sharedPoints: [
      "Starter 1 · Pro 3 · Business 5 Kassen insgesamt",
      "Desktop- und Web-Kassen frei kombinierbar innerhalb des Kontingents",
      "Kassen in Caisty Business freigeben, sperren und freistellen",
    ],
    scopeTitle: "Alles, was Ihre Kasse braucht",
    scopeSubtitle: "Caisty Web nutzt dieselbe Anwendung und dieselben Abläufe wie Caisty POS Desktop.",
    scope: [
      { title: "Zugang im Browser", body: "Die Kasse öffnet sich direkt aus Caisty Business in einem neuen Browser-Tab – ohne Installation." },
      { title: "Lizenzaktivierung", body: "Die Kasse wird mit Ihrer bestehenden Caisty-Lizenz aktiviert, genau wie am Desktop." },
      { title: "Gerätefreigabe", body: "Jede neue Browser-Kasse erscheint in Caisty Business und funktioniert erst nach Ihrer Freigabe." },
      { title: "Mitarbeiter-PIN", body: "Mitarbeitende melden sich mit ihrer PIN an; Berechtigungen verwalten Sie zentral in Caisty Business." },
      { title: "Verkauf und Belege", body: "Produkte, Warenkorb, Rabatte, Zahlungen, Erstattungen, Schichten und Belege – derselbe Ablauf wie am Desktop." },
      { title: "Synchron mit Caisty Business", body: "Verkäufe, Belege und Bestandsbewegungen werden mit der Caisty Cloud synchronisiert und erscheinen in Ihren Berichten." },
    ],
    accessTitle: "So öffnen Sie Caisty Web",
    accessSteps: [
      "In Caisty Business anmelden.",
      "Unter „POS“ auf „Caisty Web öffnen“ klicken.",
      "Kasse mit Ihrer Lizenz aktivieren und unter „Geräte“ freigeben.",
      "Mitarbeitende melden sich mit ihrer PIN an und verkaufen.",
    ],
    compatTitle: "Gut zu wissen",
    compatPoints: [
      "Empfohlen: eine aktuelle Version von Google Chrome oder Microsoft Edge auf einem Desktop- oder Laptop-Computer.",
      "Für die Aktivierung und die Synchronisation mit Caisty Business ist eine Internetverbindung nötig.",
      "Belege werden über den Druckdialog des Browsers gedruckt.",
      "Jeder Browser zählt als eigene Kasse. Nach dem Löschen der Browserdaten ist eine neue Freigabe nötig.",
    ],
    cta: { title: "Starten Sie heute mit Caisty", text: "Konto anlegen, Caisty kostenlos testen und die Kasse am Desktop oder im Browser nutzen.", primary: "Kostenlos starten", secondary: "Caisty POS Desktop" },
  },
  vision: {
    metaTitle: "Caisty Vision – Demnächst",
    metaDescription:
      "Caisty Vision ist unser nächstes Produkt: digitales Menü, Werbung, Abholmonitor und Küchendisplay auf Ihren Bildschirmen. Demnächst.",
    eyebrow: "Caisty Vision · Demnächst",
    title: "Ihre Bildschirme arbeiten für Ihr Geschäft",
    subtitle:
      "Caisty Vision ist unser nächstes eigenständiges SaaS-Produkt. Es macht Fernseher, Monitore und Projektoren zu digitalen Menüs, Werbeflächen, Abholmonitoren und Küchendisplays.",
    conceptTitle: "Ein Bildschirm, mehrere Bereiche",
    conceptBody:
      "Teilen Sie einen Fernseher, Monitor oder Projektor in konfigurierbare Anzeigebereiche. Menü, Werbung und aktuelle Abholnummern können sich denselben öffentlichen Bildschirm teilen.",
    conceptPoints: [
      "Konfigurierbare Bereiche auf einem öffentlichen Bildschirm",
      "Küchendisplay auf einem separaten internen Küchenbildschirm",
      "Zentral verwaltet über Caisty Vision Web",
    ],
    screenLabel: "Öffentlicher Bildschirm",
    kitchenLabel: "Küchenbildschirm",
    zoneMenu: "Digitales Menü",
    zoneAds: "Werbung",
    zonePickup: "Abholung",
    illustrationAlt:
      "Konzeptgrafik: ein öffentlicher Bildschirm mit Menü-, Werbe- und Abholbereich sowie ein separater Küchenbildschirm",
    modulesTitle: "Geplante Module",
    modulesSubtitle: "Alle Module sind in Entwicklung und noch nicht verfügbar.",
    modules: [
      { id: "menu", title: "Digital Menu", body: "Menütafeln mit Produkten, Kategorien und Preisen auf Ihren Bildschirmen." },
      { id: "ads", title: "Advertising", body: "Aktionen und Bilder in einem eigenen Bildschirmbereich." },
      { id: "pickup", title: "Pickup Monitor", body: "Zeigt Kunden, welche Bestellungen zur Abholung bereit sind." },
      { id: "kitchen", title: "Kitchen Display", body: "Bestellungen für die Küche auf einem separaten internen Bildschirm." },
    ],
    managedTitle: "Verwaltet über Caisty Vision Web",
    managedBody:
      "Bildschirme, Bereiche und Inhalte werden zentral im Browser über Caisty Vision Web verwaltet.",
    noteTitle: "Status",
    note: "Caisty Vision ist in Entwicklung. Es ist noch nicht buchbar und hat keine veröffentlichten Preise. Details können sich bis zum Start ändern.",
    cta: {
      title: "Interesse an Caisty Vision?",
      text: "Erzählen Sie uns von Ihren Bildschirmen und Ihrem Geschäft – wir halten Sie auf dem Laufenden.",
      primary: "Kontakt aufnehmen",
      secondary: "Alle Produkte",
    },
  },
  pricing: {
    previewBadge: "Staging-Vorschau – finale Bestätigung durch den Inhaber ausstehend",
    netNote: "Alle Preise netto, zzgl. der gesetzlichen MwSt.",
    perMonth: " / Monat",
    effectiveMonthly: "pro Monat, jährliche Abrechnung",
    billedAnnually: "{{amount}} jährlich abgerechnet",
    billedMonthly: "Monatliche Abrechnung",
    registers: (n) => (n === 1 ? "1 Kasse" : `${n} Kassen`),
    includedTitle: "In jedem Plan enthalten",
    included: [
      "Caisty POS Desktop für Windows",
      "Caisty Web – die Kasse im Browser, gleiches Kassenkontingent",
      "Caisty Business für die Verwaltung im Browser",
      "Kostenlose Testphase vor Ihrer Entscheidung",
    ],
    sharedLicence:
      "Caisty POS Desktop und Caisty Web teilen das Kassenkontingent Ihres Plans: Jede freigegebene Kasse zählt einmal, egal auf welcher Plattform.",
    planFeatures: {
      starter: [
        "1 Kasse",
        "Caisty Business inklusive",
        "Verkauf, Schichten, Erstattungen, Berichte, Lager",
        "E-Mail-Support",
      ],
      pro: [
        "3 Kassen",
        "Caisty Business inklusive",
        "Verkauf, Schichten, Erstattungen, Berichte, Lager",
        "E-Mail-Support",
      ],
      business: [
        "5 Kassen",
        "Caisty Business inklusive",
        "Verkauf, Schichten, Erstattungen, Berichte, Lager",
        "E-Mail-Support",
      ],
    },
  },
};

const fr: ProductPagesCopy = {
  status: { available: "Disponible", soon: "Bientôt", included: "Inclus" },
  nav: { overview: "Tous les produits", overviewHint: "Aperçu et statut" },
  products: {
    posDesktop: {
      tagline: "La caisse pour Windows",
      body: "Ventes, paiements, tickets, services et rapports dans une application Windows tactile qui continue de vendre hors ligne.",
    },
    web: {
      tagline: "La caisse dans votre navigateur",
      body: "La caisse Caisty en application navigateur. Elle partage le quota de caisses de la licence avec Caisty POS Desktop.",
    },
    business: {
      tagline: "La gestion dans le navigateur",
      body: "Produits, employés, appareils, licences, rapports, abonnement et factures — inclus dans chaque offre POS.",
    },
    vision: {
      tagline: "Des écrans numériques pour votre commerce",
      body: "Menus numériques, publicité, numéros de retrait et écrans de cuisine — notre prochain produit, géré de façon centralisée via Caisty Vision Web.",
    },
  },
  overview: {
    metaTitle: "Produits – Caisty",
    metaDescription:
      "Caisty POS Desktop, Caisty Web et Caisty Business : une seule caisse sur deux plateformes, avec la gestion dans le navigateur. Caisty Vision bientôt.",
    eyebrow: "Produits Caisty",
    title: "Une caisse. Deux plateformes. Gestion incluse.",
    subtitle:
      "Caisty POS Desktop et Caisty Web sont le même produit de caisse sur deux plateformes. Caisty Business est inclus dans chaque offre.",
    coreTitle: "Caisty Core",
    coreSubtitle: "Tout ce qu’il faut pour vendre et piloter votre activité.",
    licence: {
      title: "Une licence pour Desktop et Web",
      body: "Votre offre définit le nombre de caisses utilisables. Chaque caisse approuvée compte dans le même quota, qu’elle fonctionne sous Caisty POS Desktop ou Caisty Web.",
      points: [
        "Starter : 1 caisse · Pro : 3 caisses · Business : 5 caisses",
        "Caisty Business est inclus dans chaque offre",
        "Une nouvelle caisse ne fonctionne qu’après votre approbation dans Caisty Business",
      ],
    },
    futureTitle: "Bientôt",
    futureSubtitle: "Produits en développement. Ils ne peuvent pas encore être achetés.",
    fiscalBody:
      "Module complémentaire prévu pour les exigences fiscales en Allemagne. Caisty Core 1.0 ne fournit pas de fiscalisation ; aucune certification ni conformité n’est revendiquée.",
    learnMore: "En savoir plus",
    cta: {
      title: "Commencez avec Caisty Core",
      text: "Créez votre compte, essayez Caisty gratuitement et gérez tout dans Caisty Business.",
      primary: "Commencer gratuitement",
      secondary: "Voir les tarifs",
    },
  },
  posDesktop: {
    metaTitle: "Caisty POS Desktop – Logiciel de caisse pour Windows",
    metaDescription:
      "Caisty POS Desktop : caisse Windows avec connexion par PIN, services, remboursements, stock, numéros d’attente, rapports et synchronisation cloud avec Caisty Business.",
    featuresEyebrow: "Caisty POS Desktop",
    featuresTitle: "Tout à la caisse",
    featuresSubtitle: "Les fonctions de la version actuelle de Caisty POS Desktop.",
    features: [
      { title: "Vente & encaissement", body: "Tuiles produits, catégories, panier, remises et encaissement rapide." },
      { title: "Connexion par PIN", body: "Chaque employé se connecte à la caisse avec son code PIN personnel." },
      { title: "Produits & catégories", body: "Gérez votre assortiment à la caisse ou dans Caisty Business." },
      { title: "Gestion des services", body: "Ouverture et clôture avec fond de caisse, comptage et écart." },
      { title: "Paiements espèces & carte", body: "Enregistrez les paiements espèces et carte. Les terminaux de paiement ne sont pas intégrés." },
      { title: "Remboursements & corrections", body: "Remboursements confirmés avec le PIN de l’employé et tracés dans le journal d’audit." },
      { title: "Rapports & tickets", body: "Rapports journaliers, historique et tickets imprimables." },
      { title: "Stock", body: "Niveaux de stock, stock minimum et réapprovisionnement." },
      { title: "Synchronisation cloud", body: "Les ventes sont enregistrées localement et synchronisées avec Caisty Cloud en ligne." },
      { title: "Numéros d’attente", body: "Numéros d’attente sur le ticket pour le comptoir et le retrait." },
    ],
    hardwareNote:
      "La compatibilité matérielle (imprimantes, tiroirs-caisses, scanners) n’est pas encore certifiée. Testez vos appareils avant la mise en service.",
    download: {
      eyebrow: "Téléchargement",
      title: "Caisty POS Desktop pour Windows",
      text: "Le programme d’installation est fourni via Caisty Business. Une fois connecté, vous obtenez toujours la version officielle actuelle avec sa somme de contrôle.",
      steps: [
        "Créez votre compte Caisty",
        "Ouvrez Caisty Business → Caisty POS",
        "Téléchargez et installez la version Windows actuelle",
        "Approuvez la nouvelle caisse dans Caisty Business",
      ],
      primary: "Créer un compte",
      secondary: "Se connecter pour télécharger",
      note: "Windows 64 bits. Il n’existe pas d’application native macOS, Linux, Android ou iOS.",
    },
  },
  web: {
    metaTitle: "Caisty Web – La caisse Caisty dans votre navigateur",
    metaDescription: "Caisty Web est la plateforme navigateur de la caisse Caisty. Même licence, même quota de caisses et mêmes données que Caisty POS Desktop – ouverte depuis Caisty Business.",
    eyebrow: "Caisty Web",
    title: "La caisse Caisty dans votre navigateur",
    subtitle: "Caisty Web est la même caisse que Caisty POS Desktop, dans le navigateur. Vous l’ouvrez depuis Caisty Business, avec votre licence existante et sans abonnement séparé.",
    statusAvailable: "Inclus dans chaque offre Caisty",
    openBusiness: "Ouvrir Caisty Business",
    sharedTitle: "Une licence, deux plateformes",
    sharedBody: "Caisty Web ne nécessite aucun abonnement séparé. Chaque caisse Caisty Web utilise une caisse de votre offre, exactement comme une caisse Caisty POS Desktop.",
    sharedPoints: [
      "Starter 1 · Pro 3 · Business 5 caisses au total",
      "Combinez librement caisses Desktop et Web dans votre quota",
      "Approuvez, bloquez et libérez les caisses dans Caisty Business",
    ],
    scopeTitle: "Tout ce dont votre comptoir a besoin",
    scopeSubtitle: "Caisty Web utilise la même application et les mêmes processus que Caisty POS Desktop.",
    scope: [
      { title: "Accès dans le navigateur", body: "Ouvrez la caisse dans un nouvel onglet directement depuis Caisty Business – sans installation." },
      { title: "Activation de la licence", body: "La caisse est activée avec votre licence Caisty existante, comme sur le poste de travail." },
      { title: "Approbation des appareils", body: "Chaque nouvelle caisse navigateur apparaît dans Caisty Business et ne fonctionne qu’après votre approbation." },
      { title: "Code PIN des employés", body: "Les employés se connectent avec leur code PIN ; les droits sont gérés de façon centralisée dans Caisty Business." },
      { title: "Ventes et tickets", body: "Produits, panier, remises, paiements, remboursements, sessions et tickets – le même déroulement que sur le poste de travail." },
      { title: "Synchronisé avec Caisty Business", body: "Ventes, tickets et mouvements de stock se synchronisent avec Caisty Cloud et apparaissent dans vos rapports." },
    ],
    accessTitle: "Comment ouvrir Caisty Web",
    accessSteps: [
      "Connectez-vous à Caisty Business.",
      "Dans « POS », choisissez « Ouvrir Caisty Web ».",
      "Activez la caisse avec votre licence et approuvez-la dans « Appareils ».",
      "Les employés se connectent avec leur code PIN et commencent à vendre.",
    ],
    compatTitle: "Bon à savoir",
    compatPoints: [
      "Recommandé : une version récente de Google Chrome ou Microsoft Edge sur un ordinateur de bureau ou portable.",
      "Une connexion Internet est nécessaire pour activer la caisse et se synchroniser avec Caisty Business.",
      "Les tickets s’impriment via la boîte de dialogue d’impression du navigateur.",
      "Chaque navigateur compte comme une caisse distincte. Après suppression des données du navigateur, une nouvelle approbation est nécessaire.",
    ],
    cta: { title: "Commencez dès aujourd’hui avec Caisty", text: "Créez votre compte, essayez Caisty gratuitement et utilisez la caisse sur le poste de travail ou dans le navigateur.", primary: "Commencer gratuitement", secondary: "Caisty POS Desktop" },
  },
  vision: {
    metaTitle: "Caisty Vision – Bientôt disponible",
    metaDescription:
      "Caisty Vision est notre prochain produit : menu numérique, publicité, écran de retrait et écran de cuisine sur vos écrans. Bientôt.",
    eyebrow: "Caisty Vision · Bientôt",
    title: "Vos écrans au service de votre commerce",
    subtitle:
      "Caisty Vision est notre prochain produit SaaS indépendant. Il transforme téléviseurs, moniteurs et projecteurs en menus numériques, espaces publicitaires, écrans de retrait et écrans de cuisine.",
    conceptTitle: "Un écran, plusieurs zones",
    conceptBody:
      "Divisez un téléviseur, un moniteur ou un projecteur en zones d’affichage configurables. Menu, publicité et numéros de retrait peuvent partager le même écran public.",
    conceptPoints: [
      "Zones configurables sur un écran public",
      "Écran de cuisine sur un écran interne séparé",
      "Géré de façon centralisée via Caisty Vision Web",
    ],
    screenLabel: "Écran public",
    kitchenLabel: "Écran de cuisine",
    zoneMenu: "Menu numérique",
    zoneAds: "Publicité",
    zonePickup: "Retrait",
    illustrationAlt:
      "Illustration du concept : un écran public divisé en zones menu, publicité et retrait, et un écran de cuisine séparé",
    modulesTitle: "Modules prévus",
    modulesSubtitle: "Tous les modules sont en développement et pas encore disponibles.",
    modules: [
      { id: "menu", title: "Digital Menu", body: "Tableaux de menu avec produits, catégories et prix sur vos écrans." },
      { id: "ads", title: "Advertising", body: "Promotions et visuels dans une zone d’écran dédiée." },
      { id: "pickup", title: "Pickup Monitor", body: "Indique aux clients quelles commandes sont prêtes à être retirées." },
      { id: "kitchen", title: "Kitchen Display", body: "Commandes pour la cuisine sur un écran interne séparé." },
    ],
    managedTitle: "Géré via Caisty Vision Web",
    managedBody:
      "Écrans, zones et contenus seront gérés de façon centralisée dans le navigateur via Caisty Vision Web.",
    noteTitle: "Statut",
    note: "Caisty Vision est en développement. Il ne peut pas encore être réservé et n’a pas de prix publié. Les détails peuvent évoluer avant le lancement.",
    cta: {
      title: "Caisty Vision vous intéresse ?",
      text: "Parlez-nous de vos écrans et de votre commerce — nous vous tiendrons informé.",
      primary: "Nous contacter",
      secondary: "Tous les produits",
    },
  },
  pricing: {
    previewBadge: "Aperçu staging — confirmation finale du propriétaire en attente",
    netNote: "Tous les prix sont nets, hors TVA applicable.",
    perMonth: " / mois",
    effectiveMonthly: "par mois, facturé annuellement",
    billedAnnually: "{{amount}} facturés annuellement",
    billedMonthly: "Facturation mensuelle",
    registers: (n) => (n === 1 ? "1 caisse" : `${n} caisses`),
    includedTitle: "Inclus dans chaque offre",
    included: [
      "Caisty POS Desktop pour Windows",
      "Caisty Web – la caisse dans le navigateur, même quota de caisses",
      "Caisty Business pour la gestion dans le navigateur",
      "Essai gratuit avant de vous décider",
    ],
    sharedLicence:
      "Caisty POS Desktop et Caisty Web partagent le quota de caisses de votre offre : chaque caisse approuvée compte une fois, quelle que soit la plateforme.",
    planFeatures: {
      starter: [
        "1 caisse",
        "Caisty Business inclus",
        "Ventes, services, remboursements, rapports, stock",
        "Support par e-mail",
      ],
      pro: [
        "3 caisses",
        "Caisty Business inclus",
        "Ventes, services, remboursements, rapports, stock",
        "Support par e-mail",
      ],
      business: [
        "5 caisses",
        "Caisty Business inclus",
        "Ventes, services, remboursements, rapports, stock",
        "Support par e-mail",
      ],
    },
  },
};

const ar: ProductPagesCopy = {
  status: { available: "متاح", soon: "قريبًا", included: "مشمول" },
  nav: { overview: "جميع المنتجات", overviewHint: "نظرة عامة والحالة" },
  products: {
    posDesktop: {
      tagline: "نقطة البيع لنظام Windows",
      body: "المبيعات والمدفوعات والإيصالات والورديات والتقارير في تطبيق Windows مُهيأ للّمس يواصل البيع دون اتصال.",
    },
    web: {
      tagline: "نقطة البيع في المتصفح",
      body: "نقطة بيع Caisty كتطبيق في المتصفح. تتشارك حصة نقاط البيع في الترخيص مع Caisty POS Desktop.",
    },
    business: {
      tagline: "الإدارة في المتصفح",
      body: "المنتجات والموظفون والأجهزة والتراخيص والتقارير والاشتراك والفواتير — مشمولة في كل خطة POS.",
    },
    vision: {
      tagline: "شاشات رقمية لنشاطك التجاري",
      body: "قوائم طعام رقمية وإعلانات وأرقام الاستلام وشاشات المطبخ — منتجنا القادم، يُدار مركزيًا عبر Caisty Vision Web.",
    },
  },
  overview: {
    metaTitle: "المنتجات – Caisty",
    metaDescription:
      "Caisty POS Desktop وCaisty Web وCaisty Business: منتج نقطة بيع واحد على منصتين مع إدارة في المتصفح. Caisty Vision قريبًا.",
    eyebrow: "منتجات Caisty",
    title: "نقطة بيع واحدة. منصتان. والإدارة مشمولة.",
    subtitle:
      "Caisty POS Desktop وCaisty Web هما منتج نقطة البيع نفسه على منصتين. Caisty Business مشمول في كل خطة.",
    coreTitle: "Caisty Core",
    coreSubtitle: "كل ما تحتاجه للبيع وإدارة نشاطك.",
    licence: {
      title: "ترخيص واحد لـ Desktop وWeb",
      body: "تحدد خطتك عدد نقاط البيع التي يمكنك استخدامها. كل نقطة بيع معتمدة تُحتسب من الحصة نفسها، سواء كانت تعمل بـ Caisty POS Desktop أو Caisty Web.",
      points: [
        "Starter: نقطة بيع واحدة · Pro: 3 نقاط بيع · Business: 5 نقاط بيع",
        "Caisty Business مشمول في كل خطة",
        "لا تعمل نقطة البيع الجديدة إلا بعد اعتمادها في Caisty Business",
      ],
    },
    futureTitle: "قريبًا",
    futureSubtitle: "منتجات قيد التطوير. لا يمكن شراؤها بعد.",
    fiscalBody:
      "إضافة مخطط لها للمتطلبات الضريبية في ألمانيا. لا يوفر Caisty Core 1.0 أي ربط ضريبي، ولا يُدّعى أي اعتماد أو امتثال.",
    learnMore: "اعرف المزيد",
    cta: {
      title: "ابدأ مع Caisty Core",
      text: "أنشئ حسابك، وجرّب Caisty مجانًا، وأدِر كل شيء في Caisty Business.",
      primary: "ابدأ مجانًا",
      secondary: "عرض الأسعار",
    },
  },
  posDesktop: {
    metaTitle: "Caisty POS Desktop – برنامج نقطة بيع لنظام Windows",
    metaDescription:
      "Caisty POS Desktop: نقطة بيع لنظام Windows مع تسجيل دخول الموظفين برمز PIN والورديات والاسترداد والمخزون وأرقام الانتظار والتقارير والمزامنة السحابية مع Caisty Business.",
    featuresEyebrow: "Caisty POS Desktop",
    featuresTitle: "كل شيء عند نقطة البيع",
    featuresSubtitle: "وظائف الإصدار الحالي من Caisty POS Desktop.",
    features: [
      { title: "البيع والدفع", body: "مربعات المنتجات والفئات وسلة المشتريات والخصومات ودفع سريع." },
      { title: "تسجيل دخول الموظف برمز PIN", body: "يسجّل كل موظف دخوله إلى نقطة البيع برمز PIN شخصي." },
      { title: "المنتجات والفئات", body: "إدارة التشكيلة عند نقطة البيع أو مركزيًا في Caisty Business." },
      { title: "إدارة الورديات", body: "فتح الورديات وإغلاقها مع الرصيد الافتتاحي وعدّ النقد والفرق." },
      { title: "المدفوعات النقدية وبالبطاقة", body: "تسجيل المدفوعات النقدية وبالبطاقة. أجهزة الدفع بالبطاقة غير مدمجة." },
      { title: "الاسترداد والتصحيحات", body: "استرداد يؤكده الموظف برمز PIN الخاص به ويُسجَّل في سجل التدقيق." },
      { title: "التقارير والإيصالات", body: "تقارير يومية وسجل الإيصالات وإيصالات قابلة للطباعة." },
      { title: "المخزون", body: "مستويات المخزون والحد الأدنى وإعادة التزويد." },
      { title: "المزامنة السحابية", body: "تُحفظ المبيعات محليًا وتُزامَن مع Caisty Cloud عند الاتصال." },
      { title: "أرقام الانتظار", body: "أرقام انتظار على الإيصال لخدمة الكاونتر والاستلام." },
    ],
    hardwareNote:
      "لم يتم اعتماد توافق الأجهزة (طابعات الإيصالات وأدراج النقد والماسحات) بعد. يُرجى اختبار أجهزتك قبل التشغيل الفعلي.",
    download: {
      eyebrow: "التنزيل",
      title: "Caisty POS Desktop لنظام Windows",
      text: "يتوفر برنامج التثبيت عبر Caisty Business. بعد تسجيل الدخول تحصل دائمًا على الإصدار الرسمي الحالي مع المجموع الاختباري.",
      steps: [
        "أنشئ حساب Caisty",
        "افتح Caisty Business ← Caisty POS",
        "نزّل إصدار Windows الحالي وثبّته",
        "اعتمد نقطة البيع الجديدة في Caisty Business",
      ],
      primary: "إنشاء حساب",
      secondary: "سجّل الدخول للتنزيل",
      note: "Windows 64 بت. لا توجد تطبيقات أصلية لأنظمة macOS أو Linux أو Android أو iOS.",
    },
  },
  web: {
    metaTitle: "Caisty Web – نقطة بيع Caisty في متصفحك",
    metaDescription: "Caisty Web هو منصة المتصفح لنقطة بيع Caisty. الترخيص نفسه وحصة نقاط البيع نفسها والبيانات نفسها مثل Caisty POS Desktop – ويُفتح من Caisty Business.",
    eyebrow: "Caisty Web",
    title: "نقطة بيع Caisty في متصفحك",
    subtitle: "Caisty Web هو نقطة البيع نفسها مثل Caisty POS Desktop، لكن في المتصفح. تفتحه من Caisty Business بترخيصك الحالي ودون اشتراك منفصل.",
    statusAvailable: "مشمول في كل خطط Caisty",
    openBusiness: "فتح Caisty Business",
    sharedTitle: "ترخيص واحد، منصتان",
    sharedBody: "لا يحتاج Caisty Web إلى اشتراك منفصل. كل نقطة بيع على Caisty Web تستخدم نقطة بيع واحدة من خطتك، تمامًا مثل نقطة بيع Caisty POS Desktop.",
    sharedPoints: [
      "Starter 1 · Pro 3 · Business 5 نقاط بيع إجمالًا",
      "اجمع بين نقاط بيع Desktop وWeb بحرية ضمن حصتك",
      "اعتمد نقاط البيع وأوقفها وحررها في Caisty Business",
    ],
    scopeTitle: "كل ما يحتاجه مكان البيع",
    scopeSubtitle: "يستخدم Caisty Web التطبيق نفسه والإجراءات نفسها مثل Caisty POS Desktop.",
    scope: [
      { title: "الوصول عبر المتصفح", body: "افتح نقطة البيع في علامة تبويب جديدة مباشرة من Caisty Business – دون تثبيت." },
      { title: "تفعيل الترخيص", body: "تُفعَّل نقطة البيع بترخيص Caisty الحالي، تمامًا كما على سطح المكتب." },
      { title: "اعتماد الأجهزة", body: "تظهر كل نقطة بيع جديدة في المتصفح في Caisty Business ولا تعمل إلا بعد اعتمادك لها." },
      { title: "رمز PIN للموظفين", body: "يسجّل الموظفون الدخول برمز PIN؛ وتُدار الصلاحيات مركزيًا في Caisty Business." },
      { title: "المبيعات والإيصالات", body: "المنتجات والسلة والخصومات والمدفوعات والاستردادات والورديات والإيصالات – سير العمل نفسه كما على سطح المكتب." },
      { title: "متزامن مع Caisty Business", body: "تتزامن المبيعات والإيصالات وحركات المخزون مع Caisty Cloud وتظهر في تقاريرك." },
    ],
    accessTitle: "كيفية فتح Caisty Web",
    accessSteps: [
      "سجّل الدخول إلى Caisty Business.",
      "انتقل إلى «POS» واختر «فتح Caisty Web».",
      "فعّل نقطة البيع بترخيصك واعتمدها من «الأجهزة».",
      "يسجّل الموظفون الدخول برمز PIN ويبدؤون البيع.",
    ],
    compatTitle: "معلومات مفيدة",
    compatPoints: [
      "يُنصح بإصدار حديث من Google Chrome أو Microsoft Edge على حاسوب مكتبي أو محمول.",
      "يلزم اتصال بالإنترنت لتفعيل نقطة البيع وللمزامنة مع Caisty Business.",
      "تُطبع الإيصالات عبر نافذة الطباعة في المتصفح.",
      "يُحتسب كل متصفح نقطة بيع مستقلة. بعد حذف بيانات المتصفح يلزم اعتماد جديد.",
    ],
    cta: { title: "ابدأ مع Caisty اليوم", text: "أنشئ حسابك وجرّب Caisty مجانًا واستخدم نقطة البيع على سطح المكتب أو في المتصفح.", primary: "ابدأ مجانًا", secondary: "Caisty POS Desktop" },
  },
  vision: {
    metaTitle: "Caisty Vision – قريبًا",
    metaDescription:
      "Caisty Vision هو منتجنا القادم: قائمة طعام رقمية وإعلانات وشاشة استلام وشاشة مطبخ على شاشاتك. قريبًا.",
    eyebrow: "Caisty Vision · قريبًا",
    title: "شاشاتك تعمل لصالح نشاطك",
    subtitle:
      "Caisty Vision هو منتج SaaS المستقل القادم لدينا. يحوّل أجهزة التلفاز والشاشات وأجهزة العرض إلى قوائم طعام رقمية ومساحات إعلانية وشاشات استلام وشاشات مطبخ.",
    conceptTitle: "شاشة واحدة، عدة مناطق",
    conceptBody:
      "قسّم تلفازًا أو شاشة أو جهاز عرض واحدًا إلى مناطق عرض قابلة للتهيئة. يمكن لقائمة الطعام والإعلان وأرقام الاستلام الحالية أن تتشارك الشاشة العامة نفسها.",
    conceptPoints: [
      "مناطق قابلة للتهيئة على شاشة عامة واحدة",
      "شاشة المطبخ على شاشة داخلية منفصلة",
      "إدارة مركزية عبر Caisty Vision Web",
    ],
    screenLabel: "الشاشة العامة",
    kitchenLabel: "شاشة المطبخ",
    zoneMenu: "القائمة الرقمية",
    zoneAds: "الإعلانات",
    zonePickup: "الاستلام",
    illustrationAlt:
      "رسم توضيحي للفكرة: شاشة عامة مقسمة إلى مناطق القائمة والإعلانات والاستلام، وشاشة مطبخ منفصلة",
    modulesTitle: "الوحدات المخطط لها",
    modulesSubtitle: "جميع الوحدات قيد التطوير وغير متاحة بعد.",
    modules: [
      { id: "menu", title: "Digital Menu", body: "لوحات قوائم بالمنتجات والفئات والأسعار على شاشاتك." },
      { id: "ads", title: "Advertising", body: "عروض وصور في منطقة مخصصة من الشاشة." },
      { id: "pickup", title: "Pickup Monitor", body: "تُظهر للعملاء الطلبات الجاهزة للاستلام." },
      { id: "kitchen", title: "Kitchen Display", body: "طلبات المطبخ على شاشة داخلية منفصلة." },
    ],
    managedTitle: "تُدار عبر Caisty Vision Web",
    managedBody: "ستُدار الشاشات والمناطق والمحتوى مركزيًا في المتصفح عبر Caisty Vision Web.",
    noteTitle: "الحالة",
    note: "Caisty Vision قيد التطوير. لا يمكن حجزه بعد وليست له أسعار منشورة. قد تتغير التفاصيل قبل الإطلاق.",
    cta: {
      title: "هل يهمك Caisty Vision؟",
      text: "أخبرنا عن شاشاتك ونشاطك — وسنبقيك على اطلاع.",
      primary: "تواصل معنا",
      secondary: "جميع المنتجات",
    },
  },
  pricing: {
    previewBadge: "معاينة تجريبية — بانتظار التأكيد النهائي من المالك",
    netNote: "جميع الأسعار صافية، دون ضريبة القيمة المضافة المطبقة.",
    perMonth: " / شهريًا",
    effectiveMonthly: "شهريًا، بفوترة سنوية",
    billedAnnually: "{{amount}} تُفوتر سنويًا",
    billedMonthly: "فوترة شهرية",
    registers: (n) => (n === 1 ? "نقطة بيع واحدة" : `${n} نقاط بيع`),
    includedTitle: "مشمول في كل خطة",
    included: [
      "Caisty POS Desktop لنظام Windows",
      "Caisty Web – نقطة البيع في المتصفح، بالحصة نفسها",
      "Caisty Business للإدارة في المتصفح",
      "فترة تجريبية مجانية قبل أن تقرر",
    ],
    sharedLicence:
      "يتشارك Caisty POS Desktop وCaisty Web حصة نقاط البيع في خطتك: كل نقطة بيع معتمدة تُحتسب مرة واحدة، أيًا كانت المنصة.",
    planFeatures: {
      starter: [
        "نقطة بيع واحدة",
        "Caisty Business مشمول",
        "المبيعات والورديات والاسترداد والتقارير والمخزون",
        "دعم عبر البريد الإلكتروني",
      ],
      pro: [
        "3 نقاط بيع",
        "Caisty Business مشمول",
        "المبيعات والورديات والاسترداد والتقارير والمخزون",
        "دعم عبر البريد الإلكتروني",
      ],
      business: [
        "5 نقاط بيع",
        "Caisty Business مشمول",
        "المبيعات والورديات والاسترداد والتقارير والمخزون",
        "دعم عبر البريد الإلكتروني",
      ],
    },
  },
};

const PRODUCT_PAGES: Record<BaseLanguage, ProductPagesCopy> = { en, de, fr, ar };

/** it/es/pt fall back to English, like the other marketing pages. */
export function productPagesCopy(language: string): ProductPagesCopy {
  const k = String(language || "en").slice(0, 2) as BaseLanguage;
  return PRODUCT_PAGES[k] ?? en;
}

export const __productPagesForTest = PRODUCT_PAGES;
