import { useEffect, useState } from "react";
import { Outlet, Link, NavLink } from "react-router-dom";
import LanguageSelector from "../components/LanguageSelector";
import ThemeToggle from "../components/ThemeToggle";
import { FooterModals } from "../components/FooterModals";
import CookieBanner from "../components/CookieBanner";
import { useTheme } from "../lib/theme";
import { useLanguage } from "../lib/LanguageContext";
import { translations } from "../lib/translations/index";
import { tunisiaWhatsappUrl } from "../config/marketContact";
import {
  COMPANY_HOME,
  CONTACT_PATH,
  LEGAL_PATHS,
  POS_LANDING_PATH,
  BUSINESS_LANDING_PATH,
  PRODUCTS_PATH,
  STAFF_LANDING_PATH,
  VISION_LANDING_PATH,
  WEB_LANDING_PATH,
} from "../config/marketingRoutes";
import { DesktopProductsNavMenu, MobileProductsNavMenu } from "../components/ProductsNavMenu";
import { CaistyLogo } from "../components/CaistyLogo";
import { productPagesCopy } from "../lib/translations/productPages";
import { PRODUCT_NAMES, isCaistyWebLaunched } from "../config/products";

/**
 * Phase 1B.2 / 1C.4 — header uses mark PNG + HTML wordmark/tagline.
 * Light/dark marks swap via CSS on marketing-site--dark (no theme logic here).
 */
const LOGO_MARK_LIGHT_SRC = "/brand/caisty-symbol-square.svg";
const LOGO_MARK_DARK_SRC = "/brand/caisty-symbol-square.svg";

export default function SiteLayout() {
  const { theme } = useTheme();
  const { language } = useLanguage();
  const t = translations[language].common;
  const productMenu = t.productMenu;
  const isLight = theme === "light";
  const [mobileOpen, setMobileOpen] = useState(false);
  const [footerModal, setFooterModal] = useState<null | "company" | "contact">(null);

  const host = typeof window !== "undefined" ? window.location.hostname : "";
  const isTN = host === "tn.caisty.com";
  const waUrl = typeof window !== "undefined" ? tunisiaWhatsappUrl() : null;

  const closeMobile = () => setMobileOpen(false);


  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    ["mkt-nav-link", isActive ? "is-active" : ""].filter(Boolean).join(" ");

  // CLOUD.01: product names come from the central catalog (brand names, never translated).
  const pp = productPagesCopy(language);
  const webLaunched = isCaistyWebLaunched();
  const productsCopy = {
    productsLabel: t.nav.product,
    overviewTitle: pp.nav.overview,
    overviewHint: pp.nav.overviewHint,
    posTitle: PRODUCT_NAMES.posDesktop,
    posStatus: productMenu.posStatus,
    webTitle: PRODUCT_NAMES.web,
    webStatus: webLaunched ? pp.status.available : pp.status.preparing,
    webSoon: !webLaunched,
    businessTitle: PRODUCT_NAMES.business,
    businessStatus: productMenu.businessStatus,
    staffTitle: productMenu.worktrackTitle,
    staffStatus: productMenu.worktrackStatus,
    visionTitle: PRODUCT_NAMES.vision,
    visionStatus: pp.status.soon,
  };

  const footerTextClass = "text-sm transition-colors no-underline";
  const footerMuted = { color: "var(--mkt-footer-muted)" } as const;
  const footerLinkStyle = {
    ...footerMuted,
    background: "transparent",
    border: 0,
    padding: 0,
    cursor: "pointer",
    // CLOUD.01: keep the text-sm size of the other footer links (font: inherit reset it).
    fontFamily: "inherit",
    textAlign: "start" as const,
  };

  return (
    <div
      className={`marketing-site min-h-screen flex flex-col w-full min-w-0 ${isLight ? "" : "marketing-site--dark"}`}
      style={{ background: "var(--mkt-bg)", color: "var(--mkt-text)" }}
    >
      <header
        className="sticky top-0 z-40 border-b"
        style={{
          borderColor: "var(--mkt-border)",
          background: isLight
            ? "color-mix(in srgb, var(--mkt-bg) 94%, transparent)"
            : "color-mix(in srgb, var(--mkt-bg) 94%, transparent)",
        }}
      >
        <div className="mkt-shell py-3">
          <div className="flex items-center justify-between gap-3 min-w-0">
            <Link
              to={COMPANY_HOME}
              className="mkt-brand-link flex min-w-0 shrink-0 items-center no-underline"
              onClick={closeMobile}
              aria-label="Caisty – Home"
            >
              <span className="mkt-brand" dir="ltr">
                <span className="mkt-brand__mark-slot brand-mark-slot">
                  <img
                    src={LOGO_MARK_LIGHT_SRC}
                    alt=""
                    className="mkt-brand__mark brand-mark brand-mark--light"
                    width={56}
                    height={56}
                    decoding="async"
                  />
                  <img
                    src={LOGO_MARK_DARK_SRC}
                    alt=""
                    className="mkt-brand__mark brand-mark brand-mark--dark"
                    width={56}
                    height={56}
                    decoding="async"
                    aria-hidden="true"
                  />
                </span>
                <span className="mkt-brand__text" aria-hidden="true">
                  <span className="mkt-brand__name">
                    <span className="mkt-brand__name-c">C</span>
                    <span className="mkt-brand__name-rest">aisty</span>
                  </span>
                  <span className="mkt-brand__tagline">SaaS products & digital solutions</span>
                </span>
              </span>
            </Link>

            <nav className="hidden lg:flex items-center gap-6 xl:gap-8" aria-label={t.layout.headerBrand}>
              <NavLink to={COMPANY_HOME} end className={navLinkClass}>
                {t.nav.company}
              </NavLink>
              <DesktopProductsNavMenu copy={productsCopy} />
              <NavLink to="/pricing" className={navLinkClass}>
                {t.nav.pricing}
              </NavLink>
              <NavLink to={CONTACT_PATH} className={navLinkClass}>
                {t.nav.contact}
              </NavLink>
            </nav>

            <div className="hidden lg:flex items-center gap-3 shrink-0">
              <Link to="/login" className="mkt-nav-link">
                {t.buttons.login}
              </Link>
              <Link to="/register" className="mkt-btn-primary !min-h-[2.25rem] !px-4 !text-xs !shadow-none">
                {t.buttons.register}
              </Link>
              <LanguageSelector />
              <ThemeToggle />
              {isTN && waUrl && (
                <a href={waUrl} target="_blank" rel="noopener noreferrer" className="mkt-nav-link text-xs">
                  WhatsApp
                </a>
              )}
            </div>

            <button
              type="button"
              className="lg:hidden inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border"
              style={{
                borderColor: "var(--mkt-border)",
                background: "var(--mkt-bg-elevated)",
                color: "var(--mkt-text)",
              }}
              aria-expanded={mobileOpen}
              aria-controls="mkt-mobile-nav"
              aria-label={mobileOpen ? t.layout.menuClose : t.layout.menuOpen}
              onClick={() => setMobileOpen((o) => !o)}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                {mobileOpen ? (
                  <path d="M6 18L18 6M6 6l12 12" strokeLinecap="round" strokeLinejoin="round" />
                ) : (
                  <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" strokeLinejoin="round" />
                )}
              </svg>
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div
            id="mkt-mobile-nav"
            className="lg:hidden border-t"
            style={{ borderColor: "var(--mkt-border)", background: "var(--mkt-bg-elevated)" }}
          >
            <div className="mkt-shell pb-4 pt-3 space-y-1">
              <NavLink to={COMPANY_HOME} end onClick={closeMobile} className={navLinkClass}>
                {t.nav.company}
              </NavLink>
              <MobileProductsNavMenu copy={productsCopy} onNavigate={closeMobile} />
              <NavLink to="/pricing" onClick={closeMobile} className={navLinkClass}>
                {t.nav.pricing}
              </NavLink>
              <NavLink to={CONTACT_PATH} onClick={closeMobile} className={navLinkClass}>
                {t.nav.contact}
              </NavLink>
              <div className="pt-2 flex flex-col gap-2">
                <Link to="/register" onClick={closeMobile} className="mkt-btn-primary !min-h-[2.5rem] !text-sm">
                  {t.buttons.register}
                </Link>
                <Link to="/login" onClick={closeMobile} className="mkt-btn-secondary !min-h-[2.5rem] !text-sm">
                  {t.buttons.login}
                </Link>
              </div>
              {isTN && waUrl && (
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={closeMobile}
                  className={`${footerTextClass} block py-2`}
                  style={{ color: "var(--mkt-text-muted)" }}
                >
                  WhatsApp
                </a>
              )}
              <div
                className="flex flex-wrap items-center gap-3 pt-3 border-t"
                style={{ borderColor: "var(--mkt-border)" }}
              >
                <LanguageSelector />
                <ThemeToggle />
              </div>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1 w-full min-w-0 overflow-x-hidden">
        <Outlet />
      </main>

      {/* UI.10: the generic pre-footer (product card, benefits, tech stack) duplicated page content and was removed. */}

      <footer className="mkt-site-footer border-t" style={{ borderColor: "var(--mkt-footer-border)" }}>
        <div className="mkt-shell py-14 lg:py-16">
          <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4 lg:gap-12">
            <div className="space-y-4 min-w-0">
              <h2 className="mkt-footer-brand m-0" style={{ color: "var(--mkt-footer-text)" }}>
                <CaistyLogo className="mkt-footer-brand__mark" />
                <span>{t.footer.companyBrand}</span>
              </h2>
              <p className="text-sm leading-relaxed max-w-md m-0" style={{ color: "var(--mkt-footer-muted)" }}>
                {t.footer.companyTagline}
              </p>
            </div>

            <div className="space-y-3 min-w-0">
              <h3
                className="text-xs font-bold uppercase tracking-wider m-0"
                style={{ color: "var(--mkt-footer-subtle)" }}
              >
                {t.footer.colCompany}
              </h3>
              <nav className="flex flex-col gap-2" aria-label={t.footer.colCompany}>
                <Link to={COMPANY_HOME} className={footerTextClass} style={footerMuted}>
                  {t.footer.linkCompany}
                </Link>
                <Link to={CONTACT_PATH} className={footerTextClass} style={footerMuted}>
                  {t.footer.linkContact}
                </Link>
                <button
                  type="button"
                  className={footerTextClass}
                  style={footerLinkStyle}
                  onClick={() => setFooterModal("company")}
                >
                  {t.footer.companyModal.title}
                </button>
              </nav>
            </div>

            <div className="space-y-3 min-w-0">
              <h3
                className="text-xs font-bold uppercase tracking-wider m-0"
                style={{ color: "var(--mkt-footer-subtle)" }}
              >
                {t.footer.colProducts}
              </h3>
              <nav className="flex flex-col gap-2" aria-label={t.footer.colProducts}>
                <Link to={PRODUCTS_PATH} className={footerTextClass} style={footerMuted}>
                  {pp.nav.overview}
                </Link>
                <Link to={POS_LANDING_PATH} className={footerTextClass} style={footerMuted}>
                  {PRODUCT_NAMES.posDesktop}
                </Link>
                <Link
                  to={WEB_LANDING_PATH}
                  className={`${footerTextClass}${webLaunched ? "" : " mkt-footer-soon"}`}
                  style={footerMuted}
                >
                  <span>{PRODUCT_NAMES.web}</span>
                  {webLaunched ? null : <span className="mkt-footer-soon__badge">{pp.status.preparing}</span>}
                </Link>
                <Link to={BUSINESS_LANDING_PATH} className={footerTextClass} style={footerMuted}>
                  {PRODUCT_NAMES.business}
                </Link>
                <Link to={VISION_LANDING_PATH} className={`${footerTextClass} mkt-footer-soon`} style={footerMuted}>
                  <span>{PRODUCT_NAMES.vision}</span>
                  <span className="mkt-footer-soon__badge">{pp.status.soon}</span>
                </Link>
                <Link to={STAFF_LANDING_PATH} className={`${footerTextClass} mkt-footer-soon`} style={footerMuted}>
                  <span>{productMenu.worktrackTitle}</span>
                  <span className="mkt-footer-soon__badge">{productMenu.worktrackStatus}</span>
                </Link>
                <Link to="/pricing" className={footerTextClass} style={footerMuted}>
                  {t.nav.pricing}
                </Link>
              </nav>
            </div>

            <div className="space-y-3 min-w-0">
              <h3
                className="text-xs font-bold uppercase tracking-wider m-0"
                style={{ color: "var(--mkt-footer-subtle)" }}
              >
                {t.footer.colLegal}
              </h3>
              <nav className="flex flex-col gap-2" aria-label={t.footer.colLegal}>
                {(
                  [
                    [LEGAL_PATHS.terms, t.footer.terms],
                    [LEGAL_PATHS.privacy, t.footer.privacy],
                    [LEGAL_PATHS.cookie, t.footer.cookiePolicy],
                    [LEGAL_PATHS.eula, t.footer.eula],
                    [LEGAL_PATHS.dpa, t.footer.dpa],
                    [LEGAL_PATHS.imprint, t.footer.imprint],
                  ] as const
                ).map(([to, label]) => (
                  <Link
                    key={to}
                    to={to}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={footerTextClass}
                    style={footerMuted}
                  >
                    {label}
                  </Link>
                ))}
              </nav>
            </div>
          </div>

          <div
            className="mt-12 pt-8 border-t flex flex-col gap-2 text-xs sm:text-sm"
            style={{ borderColor: "var(--mkt-footer-border)", color: "var(--mkt-footer-subtle)" }}
          >
            <span>{t.footer.copyright}</span>
            <span className="leading-relaxed max-w-3xl">{t.footer.developedIn}</span>
          </div>
        </div>
      </footer>

      <FooterModals active={footerModal} onClose={() => setFooterModal(null)} isLight={isLight} copy={t.footer} />

      <CookieBanner />
    </div>
  );
}
