/**
 * UI.06 — Caisty Core, fiscal packages and Caisty Vision on the pricing page.
 *
 * Presentation only: no purchase buttons, no checkout, no Stripe IDs. Fiscal
 * packages and Vision modules are not orderable. A provisional fiscal price is
 * rendered ONLY when the build sets VITE_PRICING_PREVIEW=1 (design review),
 * never in a normal production build, and is labelled non-binding.
 */
import type { BaseLanguage } from "../../lib/translations/types";

type Status = "available" | "optional" | "planned" | "comingSoon";

type Copy = {
  title: string;
  intro: string;
  status: Record<Status, string>;
  core: { name: string; text: string };
  fiscal: { name: string; text: string; de: string; notice: string };
  vision: { name: string; text: string; modules: string[] };
  timeline: string;
};

const COPY: Record<BaseLanguage, Copy> = {
  de: {
    title: "Basis, Erweiterungen und Ausblick",
    intro: "Caisty Core ist das Basis-Abonnement aus den obigen Plänen. Erweiterungen werden schrittweise ergänzt und sind erst buchbar, wenn sie freigegeben sind.",
    status: { available: "Verfügbar", optional: "Optional", planned: "Geplant", comingSoon: "Demnächst" },
    core: { name: "Caisty Core", text: "Kasse, Business-Portal, Belege, Berichte und Gerätefreigabe – enthalten in Starter, Pro und Business." },
    fiscal: {
      name: "Fiskal-Pakete",
      text: "Länderspezifische Fiskalisierung als separat kostenpflichtige Zusatzleistung zum Core-Abonnement – nicht Teil der kostenlosen Software-Testphase.",
      de: "Fiskal-Paket Deutschland",
      notice: "Noch nicht buchbar. Es wird keine Zertifizierung, TSE-Verfügbarkeit oder Konformität zugesichert.",
    },
    vision: { name: "Caisty Vision", text: "Geplante kostenpflichtige Erweiterung: Bildschirm-Lösungen rund um die Kasse.", modules: ["Digitales Menü", "Digitale Werbung", "Küchenmonitor", "Abholmonitor", "Vision Box"] },
    timeline: "Die Integration beginnt schrittweise ab Januar 2027.",
  },
  en: {
    title: "Core, add-ons and outlook",
    intro: "Caisty Core is the base subscription from the plans above. Add-ons are introduced step by step and can only be booked once they are released.",
    status: { available: "Available", optional: "Optional", planned: "Planned", comingSoon: "Coming soon" },
    core: { name: "Caisty Core", text: "Register, Business portal, receipts, reports and device approval – included in Starter, Pro and Business." },
    fiscal: {
      name: "Fiscal packages",
      text: "Country-specific fiscalisation as a separately paid service on top of the Core subscription – not part of the free software trial.",
      de: "Fiscal package Germany",
      notice: "Not yet available to book. No certification, TSE availability or compliance is claimed.",
    },
    vision: { name: "Caisty Vision", text: "Planned paid extension: screen solutions around the register.", modules: ["Digital Menu", "Digital Advertising", "Kitchen Display", "Pickup Monitor", "Vision Box"] },
    timeline: "Integration begins progressively from January 2027.",
  },
  fr: {
    title: "Base, extensions et perspectives",
    intro: "Caisty Core est l’abonnement de base des formules ci-dessus. Les extensions arrivent progressivement et ne sont réservables qu’une fois disponibles.",
    status: { available: "Disponible", optional: "Optionnel", planned: "Prévu", comingSoon: "Bientôt" },
    core: { name: "Caisty Core", text: "Caisse, portail Business, tickets, rapports et validation des appareils – inclus dans Starter, Pro et Business." },
    fiscal: {
      name: "Packs fiscaux",
      text: "Fiscalisation spécifique au pays, service payant séparé en complément de l’abonnement Core – non inclus dans l’essai gratuit du logiciel.",
      de: "Pack fiscal Allemagne",
      notice: "Pas encore réservable. Aucune certification, disponibilité TSE ni conformité n’est revendiquée.",
    },
    vision: { name: "Caisty Vision", text: "Extension payante prévue : solutions d’affichage autour de la caisse.", modules: ["Menu numérique", "Publicité numérique", "Écran cuisine", "Écran de retrait", "Vision Box"] },
    timeline: "L’intégration commence progressivement à partir de janvier 2027.",
  },
  ar: {
    title: "الأساس والإضافات والخطط القادمة",
    intro: "Caisty Core هو الاشتراك الأساسي ضمن الخطط أعلاه. تُضاف الإضافات تدريجيًا ولا يمكن حجزها إلا بعد إتاحتها.",
    status: { available: "متاح", optional: "اختياري", planned: "مخطط", comingSoon: "قريبًا" },
    core: { name: "Caisty Core", text: "نقطة البيع، بوابة الأعمال، الإيصالات، التقارير واعتماد الأجهزة – مضمّنة في Starter وPro وBusiness." },
    fiscal: {
      name: "الحزم الضريبية",
      text: "امتثال ضريبي خاص بكل دولة كخدمة مدفوعة منفصلة إضافةً إلى اشتراك Core – غير مشمولة في الفترة التجريبية المجانية للبرنامج.",
      de: "الحزمة الضريبية – ألمانيا",
      notice: "غير متاح للحجز بعد. لا يُدّعى وجود أي شهادة أو توفر TSE أو امتثال تنظيمي.",
    },
    vision: { name: "Caisty Vision", text: "إضافة مدفوعة مخطط لها: حلول شاشات حول نقطة البيع.", modules: ["القائمة الرقمية", "الإعلانات الرقمية", "شاشة المطبخ", "شاشة الاستلام", "Vision Box"] },
    timeline: "يبدأ الدمج تدريجيًا اعتبارًا من يناير 2027.",
  },
};

/**
 * Provisional, non-binding fiscal price — design-review builds only. Vite inlines
 * the env flag, so in normal builds this is `null` and the strings are dropped.
 */
const PROVISIONAL_FISCAL_PRICE: Record<BaseLanguage, { price: string; note: string }> | null =
  import.meta.env.VITE_PRICING_PREVIEW === "1"
    ? {
      de: { price: "vorläufig 19,99 € / Monat", note: "Vorschau – kein verbindliches Angebot" },
      en: { price: "provisional €19.99 / month", note: "Preview – not a binding offer" },
      fr: { price: "provisoire 19,99 € / mois", note: "Aperçu – offre non contractuelle" },
      ar: { price: "مبدئيًا 19.99 € / شهريًا", note: "معاينة – ليس عرضًا ملزمًا" },
      }
    : null;

function StatusBadge({ kind, label }: { kind: Status; label: string }) {
  return <span className={`pricing-addon-status pricing-addon-status--${kind}`}>{label}</span>;
}

export function PricingAddOns({ language: rawLanguage, isLight }: { language: string; isLight: boolean }) {
  // it/es/pt fall back to English like the other marketing copy.
  const language = (rawLanguage in COPY ? rawLanguage : "en") as BaseLanguage;
  const c = COPY[language];
  return (
    <section
      className={`pricing-addons ${isLight ? "pricing-addons--light" : "pricing-addons--dark"}`}
      aria-labelledby="pricing-addons-title"
      data-testid="pricing-addons"
    >
      <header className="pricing-addons__head">
        <h2 id="pricing-addons-title">{c.title}</h2>
        <p>{c.intro}</p>
      </header>
      <div className="pricing-addons__grid">
        <article className="pricing-addon-card">
          <div className="pricing-addon-card__top">
            <h3>{c.core.name}</h3>
            <StatusBadge kind="available" label={c.status.available} />
          </div>
          <p>{c.core.text}</p>
        </article>
        <article className="pricing-addon-card">
          <div className="pricing-addon-card__top">
            <h3>{c.fiscal.name}</h3>
            <StatusBadge kind="optional" label={c.status.optional} />
          </div>
          <p>{c.fiscal.text}</p>
          <ul className="pricing-addon-list">
            <li>
              <span>{c.fiscal.de}</span>
              <StatusBadge kind="planned" label={c.status.planned} />
            </li>
          </ul>
          {PROVISIONAL_FISCAL_PRICE ? (
            <p className="pricing-addon-preview" data-testid="pricing-addon-provisional">
              <strong>{(PROVISIONAL_FISCAL_PRICE[language] ?? PROVISIONAL_FISCAL_PRICE.en).price}</strong> ·{" "}
              {(PROVISIONAL_FISCAL_PRICE[language] ?? PROVISIONAL_FISCAL_PRICE.en).note}
            </p>
          ) : null}
          <p className="pricing-addon-notice">{c.fiscal.notice}</p>
        </article>
        <article className="pricing-addon-card">
          <div className="pricing-addon-card__top">
            <h3>{c.vision.name}</h3>
            <StatusBadge kind="comingSoon" label={c.status.comingSoon} />
          </div>
          <p>{c.vision.text}</p>
          <ul className="pricing-addon-list">
            {c.vision.modules.map((m) => (
              <li key={m}>
                <span>{m}</span>
                <StatusBadge kind="planned" label={c.status.planned} />
              </li>
            ))}
          </ul>
        </article>
      </div>
      <p className="pricing-addons__timeline">{c.timeline}</p>
    </section>
  );
}
