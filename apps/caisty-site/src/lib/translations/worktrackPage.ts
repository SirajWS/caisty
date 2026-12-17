import type { BaseLanguage } from "./types";
import type { TranslationSchema } from "./types";

const worktrackLocales = {
  en: {
    documentTitle: "Caisty Staff",
    hero: {
      badge: "Coming soon",
      title: "Caisty Staff",
      subtitle: "Workforce management and employee time tracking for modern teams.",
    },
    featuresTitle: "Planned capabilities",
    features: [
      "Time tracking",
      "Shift planning",
      "Employee check-in",
      "Team management",
      "Attendance",
      "Reports",
      "Leave management",
      "Workforce insights",
    ],
    whyTitle: "Why Caisty Staff",
    whyBody: [
      "Planned as a standalone product in the Caisty ecosystem, alongside Caisty POS and Caisty Business.",
      "Designed for teams in hospitality and retail with shifts, part-time staff and several locations.",
      "No release date has been announced. Interested businesses will be informed first.",
    ],
    ctaComingSoon: "Planned — not yet available",
    ctaInterest: "Register interest",
    ctaOverview: "Product overview",
    ctaContact: "Contact us",
  },
  fr: {
    documentTitle: "Caisty Staff",
    hero: {
      badge: "Bientôt disponible",
      title: "Caisty Staff",
      subtitle: "Gestion des équipes et suivi du temps de travail pour les organisations modernes.",
    },
    featuresTitle: "Fonctionnalités prévues",
    features: [
      "Suivi du temps",
      "Planning des shifts",
      "Pointage employés",
      "Gestion d'équipe",
      "Présences",
      "Rapports",
      "Gestion des congés",
      "Indicateurs RH",
    ],
    whyTitle: "Pourquoi Caisty Staff",
    whyBody: [
      "Prévu comme produit autonome de l’écosystème Caisty, aux côtés de Caisty POS et Caisty Business.",
      "Conçu pour les équipes de la restauration et du commerce : shifts, temps partiel et plusieurs sites.",
      "Aucune date de sortie n’est annoncée. Les entreprises intéressées seront informées en premier.",
    ],
    ctaComingSoon: "Prévu — pas encore disponible",
    ctaInterest: "Manifester mon intérêt",
    ctaOverview: "Vue d’ensemble des produits",
    ctaContact: "Nous contacter",
  },
  de: {
    documentTitle: "Caisty Staff",
    hero: {
      badge: "Demnächst verfügbar",
      title: "Caisty Staff",
      subtitle: "Workforce-Management und Zeiterfassung für moderne Teams.",
    },
    featuresTitle: "Geplante Funktionen",
    features: [
      "Zeiterfassung",
      "Schichtplanung",
      "Mitarbeiter-Check-in",
      "Teamverwaltung",
      "Anwesenheit",
      "Berichte",
      "Urlaubsverwaltung",
      "Workforce-Insights",
    ],
    whyTitle: "Warum Caisty Staff",
    whyBody: [
      "Geplant als eigenständiges Produkt im Caisty-Ökosystem, neben Caisty POS und Caisty Business.",
      "Entwickelt für Teams in Gastronomie und Handel mit Schichten, Teilzeitkräften und mehreren Standorten.",
      "Ein Veröffentlichungstermin steht noch nicht fest. Interessierte Betriebe informieren wir zuerst.",
    ],
    ctaComingSoon: "Geplant – noch nicht verfügbar",
    ctaInterest: "Interesse melden",
    ctaOverview: "Produktübersicht",
    ctaContact: "Kontakt",
  },
  ar: {
    documentTitle: "Caisty Staff",
    hero: {
      badge: "قريباً",
      title: "Caisty Staff",
      subtitle: "إدارة القوى البشرية وتتبع الوقت للفرق الحديثة.",
    },
    featuresTitle: "القدرات المخططة",
    features: [
      "تتبع الوقت",
      "تخطيط الورديات",
      "تسجيل حضور الموظفين",
      "إدارة الفريق",
      "الحضور",
      "التقارير",
      "إدارة الإجازات",
      "رؤى القوى العاملة",
    ],
    whyTitle: "لماذا Caisty Staff",
    whyBody: [
      "مخطط كمنتج مستقل ضمن منظومة Caisty، إلى جانب Caisty POS وCaisty Business.",
      "مصمم لفرق المطاعم والتجزئة مع الورديات والعمل الجزئي وعدة فروع.",
      "لم يُعلن عن موعد إصدار بعد. سنُبلغ المنشآت المهتمة أولاً.",
    ],
    ctaComingSoon: "مخطط — غير متاح بعد",
    ctaInterest: "سجّل اهتمامك",
    ctaOverview: "نظرة عامة على المنتجات",
    ctaContact: "تواصل معنا",
  },
};

export type WorkTrackPageCopy = TranslationSchema<(typeof worktrackLocales)["en"]>;
export const worktrackPage: Record<BaseLanguage, WorkTrackPageCopy> = worktrackLocales;
