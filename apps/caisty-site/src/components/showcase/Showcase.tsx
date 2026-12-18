/**
 * UI.08 — product showcase building blocks for the public marketing pages.
 *
 * Screenshots are real application views captured from isolated preview data
 * (fictional demo business "Olivia Bistro" / demo register), stored as WebP in
 * /public/screenshots/ui08 with 800 / 1600 px variants.
 *
 * Commercial safety: trial days come from TRIAL_DAYS (60 since QA-043,
 * 60 only in the pricing preview). The provisional fiscal price is rendered
 * only when VITE_PRICING_PREVIEW=1; normal builds drop it at compile time.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Laptop,
  Maximize2,
  Monitor,
  MonitorSmartphone,
  ShieldCheck,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";
import { TRIAL_DAYS } from "../../config/pricing";
import { useTheme } from "../../lib/theme";
import { showcaseCopy, withDays, type ShowcaseCopy } from "../../lib/translations/showcase";

const SHOT_DIR = "/screenshots/ui08";

/**
 * UI.09 — screenshots that also exist as genuine dark-theme captures
 * (`{id}-dark-{w}.webp`, taken from the app in dark mode, never colour-inverted).
 */
const DARK_SHOTS = new Set([
  "pos-sales", "pos-tables", "pos-calc", "pos-count", "pos-catalog", "pos-admin", "pos-inventory",
  "biz-dashboard", "biz-reports", "biz-receipts", "biz-products", "biz-employees", "biz-devices",
  "biz-laptop", "biz-tablet",
]);

function useShotBase(id: string): string {
  const { theme } = useTheme();
  return theme === "dark" && DARK_SHOTS.has(id) ? `${SHOT_DIR}/${id}-dark` : `${SHOT_DIR}/${id}`;
}

/** Intrinsic capture sizes (CSS px) of each screenshot. */
const SHOT_SIZE: Record<string, [number, number]> = {
  "biz-mobile": [390, 844],
  "biz-tablet": [768, 1024],
  "biz-laptop": [1366, 768],
};

export function Shot({
  id,
  alt,
  sizes = "(min-width: 1024px) 60vw, 100vw",
  className,
  priority = false,
}: {
  id: string;
  alt: string;
  sizes?: string;
  className?: string;
  priority?: boolean;
}) {
  const [w, h] = SHOT_SIZE[id] ?? [1440, 900];
  const base = useShotBase(id);
  return (
    <img
      src={`${base}-1600.webp`}
      srcSet={`${base}-800.webp 800w, ${base}-1600.webp 1600w`}
      sizes={sizes}
      width={w}
      height={h}
      alt={alt}
      className={className}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      fetchPriority={priority ? "high" : "auto"}
    />
  );
}

/* ---------------- Homepage hero composition ---------------- */

export function HeroShowcase({ language }: { language: string }) {
  const c = showcaseCopy(language);
  return (
    <figure className="sc-hero" aria-label={c.hero.caption}>
      <div className="sc-hero__back">
        <AppFrame label={c.hero.businessLabel}>
          <Shot id="biz-dashboard" alt={c.hero.businessAlt} sizes="(min-width: 1024px) 40vw, 80vw" priority />
        </AppFrame>
      </div>
      <div className="sc-hero__front">
        <AppFrame label={c.hero.posLabel}>
          <Shot id="pos-sales" alt={c.hero.posAlt} sizes="(min-width: 1024px) 42vw, 90vw" priority />
        </AppFrame>
      </div>
      <figcaption className="sr-only">{c.hero.caption}</figcaption>
    </figure>
  );
}

export function AppFrame({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="sc-app-frame">
      <div className="sc-app-frame__bar" aria-hidden>
        <span />
        <span />
        <span />
        {label ? <em>{label}</em> : null}
      </div>
      <div className="sc-app-frame__media">{children}</div>
    </div>
  );
}

/* ---------------- Device frames ---------------- */

type DeviceKind = "terminal" | "desktop" | "laptop" | "tablet" | "phone";

export function DeviceFrame({ kind, children }: { kind: DeviceKind; children: ReactNode }) {
  return (
    <div className={`sc-device sc-device--${kind}`}>
      <div className="sc-device__screen">{children}</div>
      {kind === "laptop" ? <div className="sc-device__base" aria-hidden /> : null}
      {kind === "desktop" || kind === "terminal" ? <div className="sc-device__stand" aria-hidden /> : null}
    </div>
  );
}

const DEVICE_SHOT: Record<DeviceKind, string> = {
  terminal: "pos-sales",
  desktop: "biz-dashboard",
  laptop: "biz-laptop",
  tablet: "biz-tablet",
  phone: "biz-mobile",
};

const DEVICE_ICON = {
  terminal: MonitorSmartphone,
  desktop: Monitor,
  laptop: Laptop,
  tablet: Tablet,
  phone: Smartphone,
} as const;

export function DeviceShowcase({ language, compact = false }: { language: string; compact?: boolean }) {
  const c = showcaseCopy(language).devices;
  const altFor = (kind: DeviceKind) => {
    const h = showcaseCopy(language).hero;
    return kind === "terminal" ? h.posAlt : h.businessAlt;
  };
  return (
    <section className="mkt-section sc-devices" aria-labelledby="sc-devices-title">
      <div className="mkt-shell">
        <div className="sc-section-intro">
          <p className="sc-eyebrow">{c.eyebrow}</p>
          <h2 id="sc-devices-title" className="mkt-section-title m-0">{c.title}</h2>
          <p className="mkt-section-desc m-0">{c.subtitle}</p>
        </div>
        <div className="sc-devices__stage" aria-hidden={compact ? undefined : true}>
          {/* UI.09: no miniature phone mockup — smartphone support stays listed below. */}
          {(["desktop", "terminal", "laptop", "tablet"] as DeviceKind[]).map((kind) => (
            <div key={kind} className={`sc-devices__slot sc-devices__slot--${kind}`}>
              <DeviceFrame kind={kind}>
                <Shot id={DEVICE_SHOT[kind]} alt={altFor(kind)} sizes="(min-width: 1024px) 30vw, 60vw" />
              </DeviceFrame>
            </div>
          ))}
        </div>
        <ul className="sc-devices__list">
          {c.items.map((item) => {
            const Icon = DEVICE_ICON[item.id];
            return (
              <li key={item.id} className="sc-devices__item">
                <Icon className="sc-devices__icon" aria-hidden />
                <div>
                  <h3 className="m-0">{item.name}</h3>
                  <p className="m-0">{item.line}</p>
                  <span className={`sc-badge sc-badge--${item.badge}`}>{c.badges[item.badge]}</span>
                </div>
              </li>
            );
          })}
        </ul>
        {compact ? null : (
          <ul className="sc-devices__facts">
            {c.facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/* ---------------- Trial + fiscal promo cards ---------------- */

// CLOUD.01: Fiscal Pack Germany is Coming Soon without any price — also in the
// pricing preview (owner brief: no active price, no checkout).
const PROVISIONAL_FISCAL_PRICE: string | null = null;

function provisionalPrice(language: string): string | null {
  if (!PROVISIONAL_FISCAL_PRICE) return null;
  const [comma, dot] = PROVISIONAL_FISCAL_PRICE.split("|");
  return language.startsWith("en") ? dot : comma;
}

export function TrialCard({ language, variant = "full" }: { language: string; variant?: "full" | "compact" }) {
  const c = showcaseCopy(language).trial;
  const d = TRIAL_DAYS;
  return (
    <article className={`sc-promo sc-trial sc-promo--${variant}`} data-testid="sc-trial-card">
      <div className="sc-promo__art" aria-hidden>
        <CalendarArt days={d} />
      </div>
      <div className="sc-promo__body">
        <span className="sc-promo__badge">{withDays(c.badge, d)}</span>
        <h3 className="sc-promo__title">{withDays(c.title, d)}</h3>
        <p className="sc-promo__text">{withDays(c.text, d)}</p>
        {variant === "full" ? (
          <ul className="sc-promo__list">
            {c.items.map((item) => (
              <li key={item}>
                <Check aria-hidden />
                {item}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="sc-promo__note">{c.fiscalNote}</p>
        <Link to="/register" className="mkt-btn-primary sc-promo__cta">
          {c.cta}
        </Link>
      </div>
    </article>
  );
}

export function FiscalGermanyCard({ language, variant = "full" }: { language: string; variant?: "full" | "compact" }) {
  const c = showcaseCopy(language).fiscal;
  const price = provisionalPrice(language);
  return (
    <article className={`sc-promo sc-fiscal sc-promo--${variant}`} data-testid="sc-fiscal-card">
      <div className="sc-promo__art" aria-hidden>
        <ShieldArt />
      </div>
      <div className="sc-promo__body">
        <div className="sc-fiscal__head">
          <span className="sc-promo__badge sc-promo__badge--soon">{c.status}</span>
          <span className="sc-flag-de" title="Deutschland" aria-label="Deutschland" role="img" />
        </div>
        <h3 className="sc-promo__title">{c.name}</h3>
        <p className="sc-fiscal__sub">{c.sub}</p>
        <p className="sc-promo__text">{c.intro}</p>
        {variant === "full" ? (
          <ul className="sc-promo__list">
            {c.items.map((item) => (
              <li key={item}>
                <ShieldCheck aria-hidden />
                {item}
              </li>
            ))}
          </ul>
        ) : null}
        {price ? (
          <p className="sc-fiscal__price" data-testid="sc-fiscal-price">
            <strong>{price}</strong> <span>{c.priceSuffix}</span>
            <small>{c.priceNote}</small>
          </p>
        ) : null}
        <p className="sc-promo__note">{c.paidNote}</p>
        {variant === "full" ? <p className="sc-fiscal__disclaimer">{c.disclaimer}</p> : null}
        {variant === "compact" ? (
          <Link to="/pricing" className="sc-text-link">
            {c.more} →
          </Link>
        ) : null}
      </div>
    </article>
  );
}

export function PromoPair({ language, variant = "compact" }: { language: string; variant?: "full" | "compact" }) {
  return (
    <section className={`mkt-section sc-promo-pair sc-promo-pair--${variant}`}>
      <div className="mkt-shell sc-promo-pair__grid">
        <TrialCard language={language} variant={variant} />
        <FiscalGermanyCard language={language} variant={variant} />
      </div>
    </section>
  );
}

/** Calendar illustration (matte orange, no gradients). */
function CalendarArt({ days }: { days: number }) {
  return (
    <svg viewBox="0 0 120 120" className="sc-art">
      <rect x="14" y="22" width="92" height="84" rx="16" className="sc-art__card" />
      <rect x="14" y="22" width="92" height="26" rx="16" className="sc-art__accent" />
      <rect x="14" y="36" width="92" height="12" className="sc-art__accent" />
      <rect x="34" y="12" width="8" height="22" rx="4" className="sc-art__ink" />
      <rect x="78" y="12" width="8" height="22" rx="4" className="sc-art__ink" />
      <text x="60" y="88" textAnchor="middle" className="sc-art__num">{days}</text>
    </svg>
  );
}

/** Shield illustration for the planned fiscal add-on. */
function ShieldArt() {
  return (
    <svg viewBox="0 0 120 120" className="sc-art">
      <path d="M60 12 100 26v30c0 25-17 43-40 52C37 99 20 81 20 56V26Z" className="sc-art__card" />
      <path d="M60 24 89 34v22c0 18-12 32-29 39-17-7-29-21-29-39V34Z" className="sc-art__accent" />
      <path d="m46 60 10 10 19-21" fill="none" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" className="sc-art__check" />
    </svg>
  );
}

/* ---------------- Screenshot gallery + lightbox ---------------- */

/* UI.10 — shared accessible lightbox: focus moves into the dialog on open and back to the trigger on close. */
function Lightbox({
  src,
  alt,
  label,
  closeLabel,
  onClose,
  nav,
}: {
  src: string;
  alt: string;
  label: string;
  closeLabel: string;
  onClose: () => void;
  nav?: { prevLabel: string; nextLabel: string; position: string; go: (delta: number) => void };
}) {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (nav && e.key === "ArrowRight") nav.go(document.dir === "rtl" ? -1 : 1);
      if (nav && e.key === "ArrowLeft") nav.go(document.dir === "rtl" ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      opener?.focus?.();
    };
  }, [onClose, nav]);
  return (
    <div className="sc-lightbox" role="dialog" aria-modal="true" aria-label={label} onClick={onClose}>
      <div className="sc-lightbox__inner" onClick={(e) => e.stopPropagation()}>
        <img src={src} alt={alt} />
        <div className="sc-lightbox__bar">
          {nav ? (
            <button type="button" onClick={() => nav.go(-1)} aria-label={nav.prevLabel}>
              <ChevronLeft className="sc-flip-rtl" />
            </button>
          ) : null}
          <span>
            {label}
            {nav ? ` · ${nav.position}` : ""}
          </span>
          {nav ? (
            <button type="button" onClick={() => nav.go(1)} aria-label={nav.nextLabel}>
              <ChevronRight className="sc-flip-rtl" />
            </button>
          ) : null}
          <button ref={closeRef} type="button" onClick={onClose} aria-label={closeLabel} className="sc-lightbox__close">
            <X />
          </button>
        </div>
      </div>
    </div>
  );
}

/** UI.10 — a framed screenshot that opens a single-image lightbox. */
export function ZoomableShot({
  id,
  alt,
  label,
  language,
  sizes,
  priority,
}: {
  id: string;
  alt: string;
  label?: string;
  language: string;
  sizes?: string;
  priority?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const base = useShotBase(id);
  const g = showcaseCopy(language).pos;
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button type="button" className="sc-zoomable" onClick={() => setOpen(true)} aria-label={`${g.enlarge}: ${label ?? alt}`}>
        <AppFrame label={label}>
          <Shot id={id} alt={alt} sizes={sizes} priority={priority} />
        </AppFrame>
        <span className="sc-gallery__zoom" aria-hidden>
          <Maximize2 />
        </span>
      </button>
      {open ? <Lightbox src={`${base}-1600.webp`} alt={alt} label={label ?? alt} closeLabel={g.close} onClose={close} /> : null}
    </>
  );
}

export function ShotGallery({ copy }: { copy: ShowcaseCopy["pos"] }) {
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const shots = copy.shots;
  const go = useCallback((delta: number) => setActive((i) => (i + delta + shots.length) % shots.length), [shots.length]);
  const close = useCallback(() => setOpen(false), []);

  const shot = shots[active];
  const lightboxBase = useShotBase(shot.id);
  const nav = useMemo(
    () => ({ prevLabel: copy.prev, nextLabel: copy.next, position: `${active + 1}/${shots.length}`, go }),
    [copy.prev, copy.next, active, shots.length, go],
  );
  return (
    <div className="sc-gallery" data-testid="sc-gallery">
      <div className="sc-gallery__main">
        <button type="button" className="sc-gallery__stage" onClick={() => setOpen(true)} aria-label={`${copy.enlarge}: ${shot.title}`}>
          <AppFrame label={shot.title}>
            <Shot id={shot.id} alt={shot.alt} sizes="(min-width: 1024px) 62vw, 100vw" />
          </AppFrame>
          <span className="sc-gallery__zoom" aria-hidden>
            <Maximize2 />
          </span>
        </button>
        <div className="sc-gallery__caption">
          <h3 className="m-0">{shot.title}</h3>
          <p className="m-0">{shot.body}</p>
        </div>
      </div>
      <ul className="sc-gallery__thumbs" role="tablist">
        {shots.map((s, i) => (
          <li key={s.id}>
            <button
              type="button"
              role="tab"
              aria-selected={i === active}
              className={`sc-gallery__thumb${i === active ? " is-active" : ""}`}
              onClick={() => setActive(i)}
            >
              <Shot id={s.id} alt="" sizes="160px" />
              <span>{s.title}</span>
            </button>
          </li>
        ))}
      </ul>
      {open ? (
        <Lightbox
          src={`${lightboxBase}-1600.webp`}
          alt={shot.alt}
          label={shot.title}
          closeLabel={copy.close}
          onClose={close}
          nav={nav}
        />
      ) : null}
    </div>
  );
}

/* ---------------- Alternating feature section ---------------- */

export function FeatureSplit({
  title,
  intro,
  items,
  shotId,
  alt,
  reverse = false,
  muted = false,
  zoomLanguage,
}: {
  title: string;
  intro: string;
  items: Array<{ title: string; body: string }>;
  shotId: string;
  alt: string;
  reverse?: boolean;
  muted?: boolean;
  /** UI.10: when set, the screenshot can be enlarged (lightbox copy in this language). */
  zoomLanguage?: string;
}) {
  return (
    <section className={`mkt-section sc-split${reverse ? " sc-split--reverse" : ""}`} style={muted ? { background: "var(--mkt-bg-muted)" } : undefined}>
      <div className="mkt-shell sc-split__grid">
        <div className="sc-split__copy">
          <h2 className="mkt-section-title m-0">{title}</h2>
          <p className="mkt-section-desc m-0">{intro}</p>
          <ul className="sc-split__items">
            {items.map((item) => (
              <li key={item.title}>
                <Check aria-hidden />
                <div>
                  <strong>{item.title}</strong>
                  <span>{item.body}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className="sc-split__media">
          {zoomLanguage ? (
            <ZoomableShot id={shotId} alt={alt} label={title} language={zoomLanguage} />
          ) : (
            <AppFrame>
              <Shot id={shotId} alt={alt} />
            </AppFrame>
          )}
        </div>
      </div>
    </section>
  );
}
