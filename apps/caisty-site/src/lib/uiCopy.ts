/** UI.08 — small presentation-only strings for new UI elements (all site languages). */
type Lang = "de" | "en" | "fr" | "ar" | "it" | "es" | "pt";
export function uiLang(language: string): Lang {
  const k = String(language || "en").slice(0, 2).toLowerCase();
  return (["de", "en", "fr", "ar", "it", "es", "pt"].includes(k) ? k : "en") as Lang;
}
const COPY = {
  howCalculated: {
    de: "So werden diese Werte berechnet", en: "How these figures are calculated", fr: "Comment ces valeurs sont calculées",
    ar: "كيف تُحسب هذه القيم", it: "Come vengono calcolati questi valori", es: "Cómo se calculan estas cifras", pt: "Como estes valores são calculados",
  },
  paymentShare: {
    de: "Verteilung nach Zahlungsart (bereinigt)", en: "Distribution by payment method (adjusted)", fr: "Répartition par moyen de paiement (ajusté)",
    ar: "التوزيع حسب طريقة الدفع (بعد التعديل)", it: "Distribuzione per metodo di pagamento (rettificato)", es: "Distribución por método de pago (ajustado)", pt: "Distribuição por método de pagamento (ajustado)",
  },
  notes: {
    de: "Hinweise", en: "Notes", fr: "Remarques", ar: "ملاحظات", it: "Note", es: "Notas", pt: "Notas",
  },
  themeToDark: {
    de: "Dunkles Design aktivieren", en: "Switch to dark mode", fr: "Activer le mode sombre", ar: "تفعيل الوضع الداكن",
    it: "Passa alla modalità scura", es: "Cambiar a modo oscuro", pt: "Mudar para modo escuro",
  },
  themeToLight: {
    de: "Helles Design aktivieren", en: "Switch to light mode", fr: "Activer le mode clair", ar: "تفعيل الوضع الفاتح",
    it: "Passa alla modalità chiara", es: "Cambiar a modo claro", pt: "Mudar para modo claro",
  },
} as const;
export type UiCopyKey = keyof typeof COPY;
export function uiCopy(key: UiCopyKey, language: string): string {
  return COPY[key][uiLang(language)];
}
