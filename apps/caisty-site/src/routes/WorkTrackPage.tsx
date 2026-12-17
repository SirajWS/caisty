import { useEffect } from "react";
import { Link } from "react-router-dom";
import {
  BarChart3,
  CalendarDays,
  CalendarOff,
  Clock,
  Info,
  LineChart,
  LogIn,
  UserCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useLanguage } from "../lib/LanguageContext";
import { translations } from "../lib/translations/index";
import { useTheme } from "../lib/theme";
import { applyCompanySiteMeta } from "../lib/siteDocumentMeta";
import { COMPANY_HOME } from "../config/marketingRoutes";

const shell = "w-full max-w-[1100px] mx-auto px-4 sm:px-6 lg:px-8";

/** UI.10: one icon per planned capability, in the order of `features` (8 items, 4×2 on desktop). */
const FEATURE_ICONS: LucideIcon[] = [Clock, CalendarDays, LogIn, Users, UserCheck, BarChart3, CalendarOff, LineChart];

export default function WorkTrackPage() {
  const { language } = useLanguage();
  const { theme } = useTheme();
  const isLight = theme === "light";
  const t = translations[language].worktrackPage;

  useEffect(() => {
    document.title = `${t.documentTitle} | Caisty`;
    return () => {
      applyCompanySiteMeta();
    };
  }, [t.documentTitle]);

  const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4511e]";
  const primaryBtn = `inline-flex min-h-[48px] items-center justify-center rounded-full px-6 py-3 text-sm font-semibold no-underline transition-colors bg-[#e0461a] text-white hover:bg-[#c73d15] ${focus}`;
  const secondaryBtn = `inline-flex min-h-[48px] items-center justify-center rounded-full border px-6 py-3 text-sm font-semibold no-underline transition-colors ${focus} ${
    isLight ? "border-slate-300 text-slate-800 hover:border-slate-400" : "border-white/20 text-white hover:bg-white/10"
  }`;

  return (
    <div
      className={`worktrack-page min-h-screen w-full max-w-[100vw] overflow-x-clip ${isLight ? "bg-[#f7f7f8]" : "bg-[#0b0b0d]"}`}
    >
      <section className={`relative border-b ${isLight ? "border-slate-200/80" : "border-white/[0.06]"}`}>
        <div
          className={`pointer-events-none absolute inset-0 ${isLight ? "bg-gradient-to-br from-orange-500/[0.12] via-transparent to-slate-200/40" : "bg-gradient-to-br from-orange-500/10 via-transparent to-transparent"}`}
          aria-hidden
        />
        <div className={`${shell} relative z-[1] pt-14 pb-16 sm:pt-20 sm:pb-20`}>
          <div className="max-w-3xl flex flex-col items-start gap-5">
            <span
              className={`inline-flex w-auto items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-wide ${
                isLight ? "border-slate-200 bg-white text-slate-600" : "border-white/10 bg-white/[0.06] text-slate-300"
              }`}
              data-testid="staff-status-badge"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#f4511e]" aria-hidden />
              {t.hero.badge}
            </span>
            <h1 className={`m-0 text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight leading-tight ${isLight ? "text-slate-900" : "text-white"}`}>
              {t.hero.title}
            </h1>
            <p className={`m-0 text-base sm:text-lg leading-relaxed max-w-2xl ${isLight ? "text-slate-600" : "text-slate-400"}`}>
              {t.hero.subtitle}
            </p>
            <div className="mt-2 flex flex-col sm:flex-row flex-wrap gap-3">
              <a href="mailto:info@caisty.com?subject=Caisty%20Staff" className={primaryBtn} data-testid="staff-interest">
                {t.ctaInterest}
              </a>
              <Link to={`${COMPANY_HOME}#products`} className={secondaryBtn}>
                {t.ctaOverview}
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className={`${shell} py-12 sm:py-16`} aria-labelledby="staff-features-title">
        <h2
          id="staff-features-title"
          className={`m-0 mb-6 text-xl font-bold tracking-tight ${isLight ? "text-slate-900" : "text-white"}`}
        >
          {t.featuresTitle}
        </h2>
        <ul className="m-0 p-0 list-none grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4" data-testid="staff-capabilities">
          {t.features.map((f, i) => {
            const Icon = FEATURE_ICONS[i] ?? Clock;
            return (
              <li
                key={f}
                className={`flex flex-col gap-3 rounded-2xl border p-5 text-sm font-semibold ${
                  isLight ? "border-slate-200 bg-white text-slate-800" : "border-white/10 bg-[#141416]/70 text-slate-100"
                }`}
              >
                <span
                  className={`grid h-10 w-10 place-items-center rounded-xl ${
                    isLight ? "bg-orange-50 text-[#c73d15]" : "bg-orange-500/15 text-[#ff9a76]"
                  }`}
                  aria-hidden
                >
                  <Icon className="h-5 w-5" strokeWidth={1.8} />
                </span>
                {f}
              </li>
            );
          })}
        </ul>
      </section>

      <section
        className={`${shell} pb-16 sm:pb-20 border-t pt-12 ${isLight ? "border-slate-200/90" : "border-white/[0.06]"}`}
        aria-labelledby="staff-why-title"
      >
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:items-start">
          <div>
            <h2 id="staff-why-title" className={`m-0 mb-4 text-xl font-bold tracking-tight ${isLight ? "text-slate-900" : "text-white"}`}>
              {t.whyTitle}
            </h2>
            <ul className={`m-0 p-0 list-none space-y-3 text-sm leading-relaxed ${isLight ? "text-slate-600" : "text-slate-400"}`}>
              {t.whyBody.map((line) => (
                <li key={line} className="flex gap-2">
                  <span className="text-[#f4511e] shrink-0" aria-hidden>
                    •
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
          <aside
            className={`rounded-2xl border p-5 ${isLight ? "border-slate-200 bg-white" : "border-white/10 bg-[#141416]/70"}`}
            data-testid="staff-status"
          >
            <p className={`m-0 flex items-center gap-2 text-sm font-semibold ${isLight ? "text-slate-900" : "text-white"}`}>
              <Info className="h-4 w-4 text-[#f4511e]" aria-hidden />
              {t.ctaComingSoon}
            </p>
            <div className="mt-4 flex flex-col gap-3">
              <a href="mailto:info@caisty.com?subject=Caisty%20Staff" className={primaryBtn}>
                {t.ctaInterest}
              </a>
              <Link to="/contact" className={secondaryBtn}>
                {t.ctaContact}
              </Link>
            </div>
          </aside>
        </div>
      </section>
    </div>
  );
}
