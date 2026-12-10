// WAVE2-A — subscription lifecycle / 30-day Free Trial (own block, read-only status).
// Languages: en, de, fr, ar. Group C adds it/es/pt after integration.
import type { Language } from "../types";

export type SubscriptionLifecycleCopy = {
  title: string;
  stateTrialing: string;
  stateTrialGrace: string;
  stateActive: string;
  statePastDue: string;
  stateCancelPending: string;
  stateSuspended: string;
  stateCancelled: string;
  stateExpired: string;
  planLabel: string;
  trialEndsLabel: string;
  periodEndsLabel: string;
  salesUntilLabel: string;
  devicesLabel: string;
  daysRemaining: string;
  noticeWarning: string;
  noticeBlocked: string;
  noticeNotEnforced: string;
  dataKept: string;
  loadError: string;
  planTrial: string;
  planStarter: string;
  planPro: string;
  planBusiness: string;
};

export const subscriptionLifecycleCopy: Record<"en" | "de" | "fr" | "ar", SubscriptionLifecycleCopy> = {
  en: {
    title: "Subscription status",
    stateTrialing: "Free trial",
    stateTrialGrace: "Trial ended — grace period",
    stateActive: "Active",
    statePastDue: "Payment overdue — grace period",
    stateCancelPending: "Cancelled — active until end date",
    stateSuspended: "Suspended",
    stateCancelled: "Cancelled",
    stateExpired: "Expired",
    planLabel: "Plan",
    trialEndsLabel: "Trial ends",
    periodEndsLabel: "Current period ends",
    salesUntilLabel: "New sales possible until",
    devicesLabel: "Devices included",
    daysRemaining: "{{days}} days remaining",
    noticeWarning: "Your registers can start new sales until {{date}}. Choose a plan to keep selling without interruption.",
    noticeBlocked: "New sales are paused on your registers. Choose a plan or contact Caisty support to continue.",
    noticeNotEnforced: "This status is shown for information; your registers are not restricted.",
    dataKept: "Your data is never deleted: completed sales keep synchronizing, and receipts, reports and history stay available.",
    loadError: "Subscription status could not be loaded.",
    planTrial: "Free trial",
    planStarter: "Starter",
    planPro: "Pro",
    planBusiness: "Business",
  },
  de: {
    title: "Abonnementstatus",
    stateTrialing: "Kostenloser Test",
    stateTrialGrace: "Test beendet — Kulanzzeit",
    stateActive: "Aktiv",
    statePastDue: "Zahlung überfällig — Kulanzzeit",
    stateCancelPending: "Gekündigt — aktiv bis zum Enddatum",
    stateSuspended: "Gesperrt",
    stateCancelled: "Gekündigt",
    stateExpired: "Abgelaufen",
    planLabel: "Tarif",
    trialEndsLabel: "Test endet",
    periodEndsLabel: "Aktueller Zeitraum endet",
    salesUntilLabel: "Neue Verkäufe möglich bis",
    devicesLabel: "Enthaltene Geräte",
    daysRemaining: "Noch {{days}} Tage",
    noticeWarning: "Ihre Kassen können bis {{date}} neue Verkäufe starten. Wählen Sie einen Tarif, um ohne Unterbrechung weiter zu verkaufen.",
    noticeBlocked: "Neue Verkäufe sind auf Ihren Kassen pausiert. Wählen Sie einen Tarif oder wenden Sie sich an den Caisty-Support.",
    noticeNotEnforced: "Dieser Status dient nur zur Information; Ihre Kassen sind nicht eingeschränkt.",
    dataKept: "Ihre Daten werden nie gelöscht: Abgeschlossene Verkäufe werden weiter synchronisiert, Belege, Berichte und Verlauf bleiben verfügbar.",
    loadError: "Der Abonnementstatus konnte nicht geladen werden.",
    planTrial: "Kostenloser Test",
    planStarter: "Starter",
    planPro: "Pro",
    planBusiness: "Business",
  },
  fr: {
    title: "Statut de l'abonnement",
    stateTrialing: "Essai gratuit",
    stateTrialGrace: "Essai terminé — période de grâce",
    stateActive: "Actif",
    statePastDue: "Paiement en retard — période de grâce",
    stateCancelPending: "Résilié — actif jusqu'à la date de fin",
    stateSuspended: "Suspendu",
    stateCancelled: "Résilié",
    stateExpired: "Expiré",
    planLabel: "Formule",
    trialEndsLabel: "Fin de l'essai",
    periodEndsLabel: "Fin de la période en cours",
    salesUntilLabel: "Nouvelles ventes possibles jusqu'au",
    devicesLabel: "Appareils inclus",
    daysRemaining: "{{days}} jours restants",
    noticeWarning: "Vos caisses peuvent démarrer de nouvelles ventes jusqu'au {{date}}. Choisissez une formule pour continuer à vendre sans interruption.",
    noticeBlocked: "Les nouvelles ventes sont suspendues sur vos caisses. Choisissez une formule ou contactez le support Caisty.",
    noticeNotEnforced: "Ce statut est affiché à titre informatif ; vos caisses ne sont pas restreintes.",
    dataKept: "Vos données ne sont jamais supprimées : les ventes terminées continuent d'être synchronisées, et les tickets, rapports et l'historique restent disponibles.",
    loadError: "Le statut de l'abonnement n'a pas pu être chargé.",
    planTrial: "Essai gratuit",
    planStarter: "Starter",
    planPro: "Pro",
    planBusiness: "Business",
  },
  ar: {
    title: "حالة الاشتراك",
    stateTrialing: "تجربة مجانية",
    stateTrialGrace: "انتهت التجربة — فترة سماح",
    stateActive: "نشط",
    statePastDue: "الدفع متأخر — فترة سماح",
    stateCancelPending: "تم الإلغاء — نشط حتى تاريخ الانتهاء",
    stateSuspended: "موقوف",
    stateCancelled: "ملغى",
    stateExpired: "منتهي",
    planLabel: "الخطة",
    trialEndsLabel: "تنتهي التجربة",
    periodEndsLabel: "تنتهي الفترة الحالية",
    salesUntilLabel: "المبيعات الجديدة ممكنة حتى",
    devicesLabel: "الأجهزة المشمولة",
    daysRemaining: "متبقي {{days}} يومًا",
    noticeWarning: "يمكن لصناديقك بدء مبيعات جديدة حتى {{date}}. اختر خطة لمواصلة البيع دون انقطاع.",
    noticeBlocked: "تم إيقاف المبيعات الجديدة مؤقتًا على صناديقك. اختر خطة أو تواصل مع دعم Caisty.",
    noticeNotEnforced: "تُعرض هذه الحالة للعلم فقط؛ صناديقك غير مقيدة.",
    dataKept: "لا يتم حذف بياناتك أبدًا: تستمر مزامنة المبيعات المكتملة، وتبقى الإيصالات والتقارير والسجل متاحة.",
    loadError: "تعذر تحميل حالة الاشتراك.",
    planTrial: "تجربة مجانية",
    planStarter: "Starter",
    planPro: "Pro",
    planBusiness: "Business",
  },
};

export function getSubscriptionLifecycleCopy(language: Language | string): SubscriptionLifecycleCopy {
  return (subscriptionLifecycleCopy as Record<string, SubscriptionLifecycleCopy>)[language] ?? subscriptionLifecycleCopy.en;
}
