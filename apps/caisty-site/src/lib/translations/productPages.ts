/**
 * CLOUD.01 — copy for the product overview (/products), Caisty Web (/caisty-web),
 * Caisty Vision (/caisty-vision), the Caisty POS Desktop additions and the
 * pricing additions. en / de / fr / ar; it / es / pt fall back to English like
 * the other marketing pages (KI-12).
 *
 * Claim rules (owner brief CLOUD.01):
 * - Only verified, implemented capabilities are described as available.
 * - Caisty Web: no claim of offline restart, PWA, tablet compatibility or direct
 *   printer integration; availability follows VITE_POS_WEB_ENABLED.
 * - No verified hardware compatibility claims.
 * - Caisty Vision and Fiscal Pack Germany: Coming Soon, no price, not purchasable,
 *   no compliance or certification claims.
 * - Brand names are never translated.
 */
import type { BaseLanguage } from "./types";

type Item = { title: string; body: string };

export type ProductPagesCopy = {
  status: { available: string; preparing: string; soon: string; included: string };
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
    statusPreparing: string;
    statusAvailable: string;
    open: string;
    sharedTitle: string;
    sharedBody: string;
    sharedPoints: string[];
    scopeTitle: string;
    scopeSubtitle: string;
    scope: Item[];
    limitsTitle: string;
    limitsIntro: string;
    limits: string[];
    accessTitle: string;
    accessBody: string;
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
  status: { available: "Available", preparing: "In preparation", soon: "Coming soon", included: "Included" },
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
    metaTitle: "Caisty Web – The cash register in your browser",
    metaDescription:
      "Caisty Web is the browser version of the Caisty cash register. It shares the register licence allowance with Caisty POS Desktop.",
    eyebrow: "Caisty Web",
    title: "The Caisty register in your browser",
    subtitle:
      "Caisty Web brings the Caisty cash register to the browser — the same product as Caisty POS Desktop, on a second platform, under the same licence.",
    statusPreparing: "In preparation — not yet available",
    statusAvailable: "Available for your account",
    open: "Open Caisty Web",
    sharedTitle: "One licence, two platforms",
    sharedBody:
      "Caisty Web does not need a separate subscription. Each Caisty Web register uses one seat of your plan, exactly like a Caisty POS Desktop register.",
    sharedPoints: [
      "Starter 1 · Pro 3 · Business 5 registers in total",
      "Desktop and Web registers can be combined freely within the allowance",
      "Approval, blocking and release of registers in Caisty Business",
    ],
    scopeTitle: "Built on the same register",
    scopeSubtitle: "Caisty Web uses the same application as Caisty POS Desktop.",
    scope: [
      { title: "Same sales workflow", body: "Products, cart, discounts and payment recording as on the desktop." },
      { title: "Same employees", body: "Employee PIN login and the permissions you manage in Caisty Business." },
      { title: "Same data", body: "Sales synchronise with Caisty Cloud and appear in Caisty Business reports." },
    ],
    limitsTitle: "What Caisty Web does not promise yet",
    limitsIntro: "We only advertise what we have verified. At this stage Caisty Web makes no claim to:",
    limits: [
      "restart without an internet connection",
      "installation as an app (PWA)",
      "a verified tablet or phone layout",
      "direct control of receipt printers or cash drawers",
    ],
    accessTitle: "Access",
    accessBody:
      "As soon as Caisty Web is enabled, you open it from Caisty Business. Until then, please use Caisty POS Desktop.",
    cta: {
      title: "Start today with Caisty POS Desktop",
      text: "Your licence will cover Caisty Web as well once it is available.",
      primary: "Start for free",
      secondary: "Caisty POS Desktop",
    },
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
      "Caisty Web — shares the same register allowance (coming soon)",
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
  status: { available: "Verfügbar", preparing: "In Vorbereitung", soon: "Demnächst", included: "Inklusive" },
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
    metaTitle: "Caisty Web – Die Kasse im Browser",
    metaDescription:
      "Caisty Web ist die Browser-Version der Caisty-Kasse. Sie teilt das Kassenkontingent der Lizenz mit Caisty POS Desktop.",
    eyebrow: "Caisty Web",
    title: "Die Caisty-Kasse im Browser",
    subtitle:
      "Caisty Web bringt die Caisty-Kasse in den Browser – dasselbe Produkt wie Caisty POS Desktop, auf einer zweiten Plattform, unter derselben Lizenz.",
    statusPreparing: "In Vorbereitung – noch nicht verfügbar",
    statusAvailable: "Für Ihr Konto verfügbar",
    open: "Caisty Web öffnen",
    sharedTitle: "Eine Lizenz, zwei Plattformen",
    sharedBody:
      "Für Caisty Web brauchen Sie kein eigenes Abonnement. Jede Caisty-Web-Kasse belegt einen Platz Ihres Plans – genau wie eine Kasse mit Caisty POS Desktop.",
    sharedPoints: [
      "Insgesamt Starter 1 · Pro 3 · Business 5 Kassen",
      "Desktop- und Web-Kassen innerhalb des Kontingents frei kombinierbar",
      "Freigabe, Sperre und Entfernen von Kassen in Caisty Business",
    ],
    scopeTitle: "Auf derselben Kasse aufgebaut",
    scopeSubtitle: "Caisty Web nutzt dieselbe Anwendung wie Caisty POS Desktop.",
    scope: [
      { title: "Gleicher Verkaufsablauf", body: "Produkte, Warenkorb, Rabatte und Zahlungserfassung wie am Desktop." },
      { title: "Gleiche Mitarbeiter", body: "Mitarbeiter-PIN-Anmeldung und die Rechte aus Caisty Business." },
      { title: "Gleiche Daten", body: "Verkäufe synchronisieren mit Caisty Cloud und erscheinen in den Berichten von Caisty Business." },
    ],
    limitsTitle: "Was Caisty Web noch nicht verspricht",
    limitsIntro: "Wir bewerben nur, was wir geprüft haben. Derzeit sagt Caisty Web nicht zu:",
    limits: [
      "Neustart ohne Internetverbindung",
      "Installation als App (PWA)",
      "ein geprüftes Tablet- oder Smartphone-Layout",
      "direkte Ansteuerung von Bondruckern oder Kassenladen",
    ],
    accessTitle: "Zugang",
    accessBody:
      "Sobald Caisty Web freigeschaltet ist, öffnen Sie es aus Caisty Business. Bis dahin nutzen Sie bitte Caisty POS Desktop.",
    cta: {
      title: "Heute mit Caisty POS Desktop starten",
      text: "Ihre Lizenz gilt auch für Caisty Web, sobald es verfügbar ist.",
      primary: "Kostenlos starten",
      secondary: "Caisty POS Desktop",
    },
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
      "Caisty Web – teilt dasselbe Kassenkontingent (demnächst)",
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
  status: { available: "Disponible", preparing: "En préparation", soon: "Bientôt", included: "Inclus" },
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
    metaTitle: "Caisty Web – La caisse dans votre navigateur",
    metaDescription:
      "Caisty Web est la version navigateur de la caisse Caisty. Elle partage le quota de caisses de la licence avec Caisty POS Desktop.",
    eyebrow: "Caisty Web",
    title: "La caisse Caisty dans votre navigateur",
    subtitle:
      "Caisty Web apporte la caisse Caisty dans le navigateur — le même produit que Caisty POS Desktop, sur une seconde plateforme, sous la même licence.",
    statusPreparing: "En préparation — pas encore disponible",
    statusAvailable: "Disponible pour votre compte",
    open: "Ouvrir Caisty Web",
    sharedTitle: "Une licence, deux plateformes",
    sharedBody:
      "Caisty Web ne nécessite pas d’abonnement séparé. Chaque caisse Caisty Web occupe une place de votre offre, exactement comme une caisse Caisty POS Desktop.",
    sharedPoints: [
      "Au total Starter 1 · Pro 3 · Business 5 caisses",
      "Caisses Desktop et Web combinables librement dans le quota",
      "Approbation, blocage et libération des caisses dans Caisty Business",
    ],
    scopeTitle: "Basé sur la même caisse",
    scopeSubtitle: "Caisty Web utilise la même application que Caisty POS Desktop.",
    scope: [
      { title: "Même processus de vente", body: "Produits, panier, remises et enregistrement des paiements comme sur le poste." },
      { title: "Mêmes employés", body: "Connexion par PIN et droits gérés dans Caisty Business." },
      { title: "Mêmes données", body: "Les ventes se synchronisent avec Caisty Cloud et apparaissent dans les rapports de Caisty Business." },
    ],
    limitsTitle: "Ce que Caisty Web ne promet pas encore",
    limitsIntro: "Nous ne présentons que ce que nous avons vérifié. À ce stade, Caisty Web ne garantit pas :",
    limits: [
      "le redémarrage sans connexion Internet",
      "l’installation en tant qu’application (PWA)",
      "une mise en page vérifiée pour tablette ou smartphone",
      "le pilotage direct des imprimantes de tickets ou des tiroirs-caisses",
    ],
    accessTitle: "Accès",
    accessBody:
      "Dès que Caisty Web sera activé, vous l’ouvrirez depuis Caisty Business. D’ici là, utilisez Caisty POS Desktop.",
    cta: {
      title: "Commencez dès aujourd’hui avec Caisty POS Desktop",
      text: "Votre licence couvrira aussi Caisty Web dès sa disponibilité.",
      primary: "Commencer gratuitement",
      secondary: "Caisty POS Desktop",
    },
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
      "Caisty Web — partage le même quota de caisses (bientôt)",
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
  status: { available: "متاح", preparing: "قيد التحضير", soon: "قريبًا", included: "مشمول" },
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
    metaTitle: "Caisty Web – نقطة البيع في المتصفح",
    metaDescription:
      "Caisty Web هو إصدار المتصفح من نقطة بيع Caisty. يتشارك حصة نقاط البيع في الترخيص مع Caisty POS Desktop.",
    eyebrow: "Caisty Web",
    title: "نقطة بيع Caisty في متصفحك",
    subtitle:
      "يجلب Caisty Web نقطة بيع Caisty إلى المتصفح — المنتج نفسه مثل Caisty POS Desktop، على منصة ثانية، وبالترخيص نفسه.",
    statusPreparing: "قيد التحضير — غير متاح بعد",
    statusAvailable: "متاح لحسابك",
    open: "فتح Caisty Web",
    sharedTitle: "ترخيص واحد، منصتان",
    sharedBody:
      "لا يحتاج Caisty Web إلى اشتراك منفصل. كل نقطة بيع Caisty Web تشغل مقعدًا واحدًا من خطتك، تمامًا مثل نقطة بيع Caisty POS Desktop.",
    sharedPoints: [
      "إجمالي Starter 1 · Pro 3 · Business 5 نقاط بيع",
      "يمكن الجمع بحرية بين نقاط بيع Desktop وWeb ضمن الحصة",
      "اعتماد نقاط البيع وحظرها وتحريرها في Caisty Business",
    ],
    scopeTitle: "مبني على نقطة البيع نفسها",
    scopeSubtitle: "يستخدم Caisty Web التطبيق نفسه الذي يستخدمه Caisty POS Desktop.",
    scope: [
      { title: "مسار البيع نفسه", body: "المنتجات والسلة والخصومات وتسجيل المدفوعات كما في نسخة سطح المكتب." },
      { title: "الموظفون أنفسهم", body: "تسجيل الدخول برمز PIN والصلاحيات المُدارة في Caisty Business." },
      { title: "البيانات نفسها", body: "تُزامَن المبيعات مع Caisty Cloud وتظهر في تقارير Caisty Business." },
    ],
    limitsTitle: "ما لا يعد به Caisty Web بعد",
    limitsIntro: "نحن نعلن فقط عمّا تحققنا منه. في هذه المرحلة لا يَعِد Caisty Web بما يلي:",
    limits: [
      "إعادة التشغيل دون اتصال بالإنترنت",
      "التثبيت كتطبيق (PWA)",
      "تخطيط مُتحقق منه للأجهزة اللوحية أو الهواتف",
      "التحكم المباشر في طابعات الإيصالات أو أدراج النقد",
    ],
    accessTitle: "الوصول",
    accessBody:
      "بمجرد تفعيل Caisty Web ستفتحه من Caisty Business. حتى ذلك الحين، يُرجى استخدام Caisty POS Desktop.",
    cta: {
      title: "ابدأ اليوم مع Caisty POS Desktop",
      text: "سيشمل ترخيصك Caisty Web أيضًا عند توفره.",
      primary: "ابدأ مجانًا",
      secondary: "Caisty POS Desktop",
    },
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
      "Caisty Web — يتشارك حصة نقاط البيع نفسها (قريبًا)",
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
