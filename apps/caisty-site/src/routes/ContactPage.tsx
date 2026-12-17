import { useEffect, useState } from "react";
import { Clock, Headphones, Mail, Timer } from "lucide-react";
import { useLanguage } from "../lib/LanguageContext";
import { translations } from "../lib/translations/index";
import { useTheme } from "../lib/theme";
import { Button } from "../components/ui/Button";
import { Link } from "react-router-dom";
import { LEGAL_PATHS } from "../config/marketingRoutes";
import { applyCompanySiteMeta, applyContactSiteMeta } from "../lib/siteDocumentMeta";

const sectionShell = "w-full max-w-[1100px] mx-auto px-4 sm:px-6 lg:px-8";
const sectionPad = "py-16 sm:py-20";

function cardShell(isLight: boolean) {
  return `rounded-2xl border p-6 sm:p-8 flex flex-col h-full transition-shadow hover:shadow-lg ${
    isLight ? "border-slate-200 bg-white shadow-sm hover:border-orange-100" : "border-white/10 bg-[#141416]/60 hover:border-white/15"
  }`;
}

function inputClass(isLight: boolean) {
  return `w-full rounded-xl border px-4 py-2.5 text-sm outline-none transition-colors focus:ring-2 focus:ring-orange-500/40 focus:border-orange-400 ${
    isLight
      ? "border-slate-200 bg-white text-slate-900 placeholder:text-slate-400"
      : "border-white/10 bg-white/[0.04] text-slate-100 placeholder:text-slate-500"
  }`;
}

export default function ContactPage() {
  const { language } = useLanguage();
  const { theme } = useTheme();
  const isLight = theme === "light";
  const t = translations[language].contact;

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [formNotice, setFormNotice] = useState<string | null>(null);
  // UI.10: validation messages in the site language (native browser bubbles follow the OS language).
  const [errors, setErrors] = useState<Partial<Record<"name" | "email" | "subject" | "message", string>>>({});

  useEffect(() => {
    applyContactSiteMeta();
    return () => {
      applyCompanySiteMeta();
    };
  }, []);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (!name.trim()) next.name = t.form.errors.required;
    if (!email.trim()) next.email = t.form.errors.required;
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = t.form.errors.email;
    if (!subject.trim()) next.subject = t.form.errors.required;
    if (!message.trim()) next.message = t.form.errors.required;
    setErrors(next);
    if (Object.keys(next).length > 0) {
      setFormNotice(null);
      const first = (["name", "email", "subject", "message"] as const).find((k) => next[k]);
      if (first) document.getElementById(`contact-${first}`)?.focus();
      return;
    }

    const body = [`Name: ${name.trim()}`, `Email: ${email.trim()}`, "", message.trim()].join("\n");
    const mailto = `mailto:info@caisty.com?subject=${encodeURIComponent(subject.trim())}&body=${encodeURIComponent(body)}`;
    window.location.href = mailto;
    setFormNotice(t.form.success);
  }

  return (
    <div
      className={`contact-page landing-page min-h-screen w-full max-w-[100vw] overflow-x-clip ${isLight ? "landing-page--light bg-[#f7f7f8]" : "bg-[#0b0b0d]"}`}
    >
      {/* Hero */}
      <section className={`relative overflow-x-clip border-b ${isLight ? "border-slate-200/80" : "border-white/[0.06]"}`}>
        <div
          className={`pointer-events-none absolute inset-0 ${isLight ? "bg-gradient-to-br from-orange-500/[0.12] via-transparent to-slate-200/40" : "bg-gradient-to-br from-orange-500/10 via-transparent to-transparent"}`}
          aria-hidden
        />
        <div className={`${sectionShell} relative z-[1] pt-12 pb-14 sm:pt-16 sm:pb-16 max-w-3xl`}>
          <h1 className="text-3xl sm:text-4xl lg:text-[2.5rem] font-bold tracking-tight text-[var(--color-text-primary)] lp-font-heading leading-[1.12] mb-4">
            {t.hero.title}
          </h1>
          <p className="m-0 text-base sm:text-lg leading-relaxed text-[var(--color-text-muted)]">{t.hero.subtitle}</p>
        </div>
      </section>

      {/* Contact cards */}
      <section className={`${sectionShell} ${sectionPad} border-b ${isLight ? "border-slate-200/90" : "border-white/[0.06]"}`}>
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-start" data-testid="contact-layout">
        <div className="flex flex-col gap-6 min-w-0">
          <article className={cardShell(isLight)}>
            <div
              className={`mb-5 inline-flex h-11 w-11 items-center justify-center rounded-xl border ${isLight ? "border-orange-200/80 bg-orange-50 text-[#bb350d]" : "border-orange-500/25 bg-orange-500/10 text-orange-200"}`}
              aria-hidden
            >
              <Mail className="h-5 w-5" strokeWidth={2} />
            </div>
            <h2 className={`text-lg font-bold lp-font-heading mb-2 ${isLight ? "text-slate-900" : "text-slate-100"}`}>{t.cards.general.title}</h2>
            <a
              href={`mailto:${t.cards.general.email}`}
              className="text-base font-semibold text-[#f4511e] hover:text-[#d94312] no-underline mb-3 inline-block"
            >
              {t.cards.general.email}
            </a>
            <p className={`m-0 text-sm leading-relaxed mt-auto ${isLight ? "text-slate-600" : "text-slate-400"}`}>{t.cards.general.description}</p>
          </article>

          <article className={cardShell(isLight)}>
            <div
              className={`mb-5 inline-flex h-11 w-11 items-center justify-center rounded-xl border ${isLight ? "border-orange-200/80 bg-orange-50 text-[#bb350d]" : "border-orange-500/25 bg-orange-500/10 text-orange-200"}`}
              aria-hidden
            >
              <Headphones className="h-5 w-5" strokeWidth={2} />
            </div>
            <h2 className={`text-lg font-bold lp-font-heading mb-2 ${isLight ? "text-slate-900" : "text-slate-100"}`}>{t.cards.support.title}</h2>
            <a
              href={`mailto:${t.cards.support.email}`}
              className="text-base font-semibold text-[#f4511e] hover:text-[#d94312] no-underline mb-3 inline-block"
            >
              {t.cards.support.email}
            </a>
            <p className={`m-0 text-sm leading-relaxed mt-auto ${isLight ? "text-slate-600" : "text-slate-400"}`}>{t.cards.support.description}</p>
          </article>

        <div className="grid gap-4 sm:grid-cols-2">
          <div
            className={`flex items-start gap-4 rounded-xl border p-4 sm:p-5 ${isLight ? "border-slate-200 bg-slate-50/80" : "border-white/10 bg-white/[0.03]"}`}
          >
            <Clock className={`h-5 w-5 shrink-0 mt-0.5 ${isLight ? "text-slate-500" : "text-slate-400"}`} strokeWidth={2} aria-hidden />
            <div>
              <h3 className={`text-sm font-bold mb-1 ${isLight ? "text-slate-900" : "text-slate-100"}`}>{t.hours.title}</h3>
              <p className={`m-0 text-sm ${isLight ? "text-slate-600" : "text-slate-400"}`}>{t.hours.schedule}</p>
              <p className={`m-0 text-sm font-medium ${isLight ? "text-slate-800" : "text-slate-200"}`}>{t.hours.time}</p>
            </div>
          </div>
          <div
            className={`flex items-start gap-4 rounded-xl border p-4 sm:p-5 ${isLight ? "border-slate-200 bg-slate-50/80" : "border-white/10 bg-white/[0.03]"}`}
          >
            <Timer className={`h-5 w-5 shrink-0 mt-0.5 ${isLight ? "text-slate-500" : "text-slate-400"}`} strokeWidth={2} aria-hidden />
            <div>
              <h3 className={`text-sm font-bold mb-1 ${isLight ? "text-slate-900" : "text-slate-100"}`}>{t.response.title}</h3>
              <p className={`m-0 text-sm ${isLight ? "text-slate-600" : "text-slate-400"}`}>{t.response.body}</p>
            </div>
          </div>
        </div>
        </div>
        <div className="min-w-0">
          <div className={cardShell(isLight)} data-testid="contact-form-card">
            <h2 className={`text-lg font-bold lp-font-heading mb-6 ${isLight ? "text-slate-900" : "text-slate-100"}`}>{t.form.title}</h2>

            {formNotice && (
              <div
                className={`mb-5 rounded-xl border px-4 py-3 text-sm ${isLight ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"}`}
                role="status"
              >
                {formNotice}
              </div>
            )}

            <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
              <div className="flex flex-col gap-2">
                <label htmlFor="contact-name" className={`text-sm font-medium ${isLight ? "text-slate-700" : "text-slate-300"}`}>
                  {t.form.name}
                </label>
                <input
                  id="contact-name"
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? "contact-name-error" : undefined}
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  autoComplete="name"
                  className={inputClass(isLight)}
                />
              {errors.name ? (
                <p id="contact-name-error" className="m-0 text-xs font-medium text-red-600 dark:text-red-400" role="alert">
                  {errors.name}
                </p>
              ) : null}
              </div>

              <div className="flex flex-col gap-2">
                <label htmlFor="contact-email" className={`text-sm font-medium ${isLight ? "text-slate-700" : "text-slate-300"}`}>
                  {t.form.email}
                </label>
                <input
                  id="contact-email"
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={errors.email ? "contact-email-error" : undefined}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                  className={inputClass(isLight)}
                />
              {errors.email ? (
                <p id="contact-email-error" className="m-0 text-xs font-medium text-red-600 dark:text-red-400" role="alert">
                  {errors.email}
                </p>
              ) : null}
              </div>

              <div className="flex flex-col gap-2">
                <label htmlFor="contact-subject" className={`text-sm font-medium ${isLight ? "text-slate-700" : "text-slate-300"}`}>
                  {t.form.subject}
                </label>
                <input
                  id="contact-subject"
                aria-invalid={errors.subject ? true : undefined}
                aria-describedby={errors.subject ? "contact-subject-error" : undefined}
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  required
                  className={inputClass(isLight)}
                />
              {errors.subject ? (
                <p id="contact-subject-error" className="m-0 text-xs font-medium text-red-600 dark:text-red-400" role="alert">
                  {errors.subject}
                </p>
              ) : null}
              </div>

              <div className="flex flex-col gap-2">
                <label htmlFor="contact-message" className={`text-sm font-medium ${isLight ? "text-slate-700" : "text-slate-300"}`}>
                  {t.form.message}
                </label>
                <textarea
                  id="contact-message"
                aria-invalid={errors.message ? true : undefined}
                aria-describedby={errors.message ? "contact-message-error" : undefined}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  required
                  rows={5}
                  className={`min-h-[8rem] resize-y ${inputClass(isLight)}`}
                />
              {errors.message ? (
                <p id="contact-message-error" className="m-0 text-xs font-medium text-red-600 dark:text-red-400" role="alert">
                  {errors.message}
                </p>
              ) : null}
              </div>

              <div className="pt-1">
                <Button type="submit" fullWidth className="min-h-[48px]">
                  {t.form.submit}
                </Button>
                <p className={`mt-3 mb-0 text-xs leading-relaxed ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                  {t.form.privacyBefore}{" "}
                  <Link to={LEGAL_PATHS.privacy} className="text-[#c73d15] dark:text-[#ff9a76] underline underline-offset-2">
                    {t.form.privacyLink}
                  </Link>
                  {t.form.privacyAfter}
                </p>
              </div>
            </form>
          </div>
        </div>
        </div>
      </section>

    </div>
  );
}
