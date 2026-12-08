import React from "react";
import {
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
  useOutletContext,
} from "react-router-dom";
import {
  Building2,
  CreditCard,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Menu,
  Monitor,
  Package,
  ShoppingBag,
  BarChart3,
  User,
  X,
  ScrollText,
  Share2,
  Undo2,
  Users,
  ShieldCheck,
} from "lucide-react";
import {
  fetchPortalMe,
  clearPortalToken,
  type PortalCustomer,
} from "../lib/portalApi";
import ThemeToggle from "../components/ThemeToggle";
import LanguageSelector from "../components/LanguageSelector";
import { useTheme } from "../lib/theme";
import { useLanguage } from "../lib/LanguageContext";
import { getPortalTranslations } from "../lib/translations";
import { translations } from "../lib/translations/index";
import CookieBanner from "../components/CookieBanner";

const PORTAL_MARK_LIGHT_SRC = "/branding/caisty-company-mark-tight.png";
const PORTAL_MARK_DARK_SRC = "/branding/caisty-company-mark-dark-tight.png";

export interface PortalOutletContext {
  customer: PortalCustomer;
  setCustomer: React.Dispatch<React.SetStateAction<PortalCustomer | null>>;
}

export function usePortalOutlet() {
  return useOutletContext<PortalOutletContext>();
}

export function usePortalCustomer() {
  return usePortalOutlet().customer;
}

type NavItem = {
  to: string;
  label: string;
  icon: React.ReactNode;
  end?: boolean;
};

type NavSection = {
  label: string;
  items: NavItem[];
};

type PortalNav = {
  dashboard: NavItem;
  sections: NavSection[];
};

function usePortalNav(): PortalNav {
  const { language } = useLanguage();
  const t = getPortalTranslations(language);
  return {
    dashboard: {
      to: "/portal",
      label: t.layout.navDashboard,
      icon: <LayoutDashboard size={18} />,
      end: true,
    },
    sections: [
      {
        label: t.layout.navSectionBusiness,
        items: [
          { to: "/portal/business", label: t.layout.navBusiness, icon: <Building2 size={18} /> },
          { to: "/portal/products", label: t.layout.navProducts, icon: <Package size={18} /> },
          { to: "/portal/channels", label: t.layout.navChannels, icon: <Share2 size={18} /> },
          { to: "/portal/employees", label: t.layout.navEmployees, icon: <Users size={18} /> },
          { to: "/portal/security-activity", label: t.layout.navSecurityActivity, icon: <ShieldCheck size={18} /> },
          { to: "/portal/account", label: t.layout.navAccount, icon: <User size={18} /> },
        ],
      },
      {
        label: t.layout.navSectionSales,
        items: [
          { to: "/portal/orders", label: t.layout.navOrders, icon: <ShoppingBag size={18} /> },
          { to: "/portal/receipts", label: t.layout.navReceipts, icon: <ScrollText size={18} /> },
          { to: "/portal/refunds", label: t.layout.navRefunds, icon: <Undo2 size={18} /> },
          { to: "/portal/reports", label: t.layout.navReports, icon: <BarChart3 size={18} /> },
        ],
      },
      {
        label: t.layout.navSectionSubscription,
        items: [
          { to: "/portal/licenses", label: t.layout.navLicenses, icon: <KeyRound size={18} /> },
          { to: "/portal/devices", label: t.layout.navDevices, icon: <HardDrive size={18} /> },
          { to: "/portal/billing", label: t.layout.navPlans, icon: <CreditCard size={18} /> },
        ],
      },
      {
        label: t.layout.navSectionHelp,
        items: [{ to: "/portal/support", label: t.layout.navSupport, icon: <LifeBuoy size={18} /> }],
      },
      {
        label: t.layout.navSectionPos,
        items: [{ to: "/portal/pos", label: t.layout.navPos, icon: <Monitor size={18} /> }],
      },
    ],
  };
}

function flattenNavItems(nav: PortalNav): NavItem[] {
  return [nav.dashboard, ...nav.sections.flatMap((section) => section.items)];
}

function pageTitle(pathname: string, items: NavItem[]): string {
  const match = items.find((item) =>
    item.end ? pathname === item.to : pathname.startsWith(item.to),
  );
  return match?.label ?? "Portal";
}

export default function PortalLayout() {
  const { language } = useLanguage();
  const t = getPortalTranslations(language);
  const commonT = translations[language].common;
  const { theme } = useTheme();
  const nav = usePortalNav();
  const navItems = flattenNavItems(nav);
  const [customer, setCustomer] = React.useState<PortalCustomer | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  React.useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const me = await fetchPortalMe();
        if (cancelled) return;

        if (!me) {
          clearPortalToken();
          navigate("/login", {
            replace: true,
            state: { from: location.pathname },
          });
          return;
        }

        setCustomer(me);
      } catch (err) {
        console.error(err);
        if (!cancelled) {
          clearPortalToken();
          navigate("/login", {
            replace: true,
            state: { from: location.pathname },
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [navigate, location.pathname]);

  React.useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  React.useEffect(() => {
    if (!mobileOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileOpen]);

  React.useEffect(() => {
    if (!mobileOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  React.useEffect(() => {
    const assignTableLabels = () => {
      const tables = Array.from(
        document.querySelectorAll<HTMLTableElement>(".portal-table"),
      );
      for (const table of tables) {
        const headers = Array.from(table.querySelectorAll("thead th")).map((th) =>
          (th.textContent || "").trim(),
        );
        const rows = Array.from(table.querySelectorAll("tbody tr"));
        for (const row of rows) {
          const cells = Array.from(row.querySelectorAll("td"));
          cells.forEach((cell, i) => {
            if (!cell.getAttribute("data-label")) {
              const label = headers[i] || "Value";
              cell.setAttribute("data-label", label);
            }
          });
        }
      }
    };

    assignTableLabels();
    const timer = window.setTimeout(assignTableLabels, 120);
    window.addEventListener("resize", assignTableLabels);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", assignTableLabels);
    };
  }, [location.pathname, loading, customer]);

  function handleLogout() {
    clearPortalToken();
    navigate("/login", { replace: true });
  }

  if (loading || !customer) {
    return (
      <div className={`portal-loading portal-root portal-root--${theme}`}>
        <div className="space-y-3 text-center">
          <div className="h-9 w-9 rounded-full border-2 border-orange-500 border-t-transparent animate-spin mx-auto" />
          <p className="text-sm" style={{ color: "var(--portal-muted)" }}>
            {t.layout.loading}
          </p>
        </div>
      </div>
    );
  }

  const title = pageTitle(location.pathname, navItems);

  return (
    <div className={`portal-root portal-root--${theme}`}>
      <aside
        id="portal-mobile-drawer"
        className={`portal-sidebar ${mobileOpen ? "is-open" : ""}`}
      >
        <div className="portal-brand" aria-label={t.layout.taglineTitle}>
          <span className="portal-logo-mark-slot brand-mark-slot">
            <img
              src={PORTAL_MARK_LIGHT_SRC}
              alt=""
              className="portal-logo-mark brand-mark brand-mark--light"
              width={46}
              height={46}
              decoding="async"
            />
            <img
              src={PORTAL_MARK_DARK_SRC}
              alt=""
              className="portal-logo-mark brand-mark brand-mark--dark"
              width={46}
              height={46}
              decoding="async"
              aria-hidden="true"
            />
          </span>
          <div className="portal-brand-copy" aria-hidden="true">
            <span className="portal-brand-main">{t.layout.taglineTitle}</span>
            <span className="portal-brand-sub">{t.layout.taglineSubtitle}</span>
          </div>
          <button
            type="button"
            className="portal-icon-btn portal-mobile-only portal-drawer-close"
            onClick={() => setMobileOpen(false)}
            aria-label={commonT.layout.menuClose}
          >
            <X size={18} />
          </button>
        </div>
        <nav className="portal-nav">
          <NavLink
            to={nav.dashboard.to}
            end={nav.dashboard.end}
            className={({ isActive }) =>
              `portal-nav-link${isActive ? " is-active" : ""}`
            }
          >
            {nav.dashboard.icon}
            <span>{nav.dashboard.label}</span>
          </NavLink>

          {nav.sections.map((section) => (
            <div key={section.label} className="portal-nav-section" role="group" aria-label={section.label}>
              <div className="portal-nav-section-label">{section.label}</div>
              {section.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `portal-nav-link${isActive ? " is-active" : ""}`
                  }
                >
                  {item.icon}
                  <span>{item.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
      </aside>

      <div
        className={`portal-backdrop ${mobileOpen ? "is-open" : ""}`}
        onClick={() => setMobileOpen(false)}
        aria-hidden
      />

      <div className="portal-main">
        <header className="portal-topbar">
          <div className="portal-topbar-left">
            <button
              type="button"
              className="portal-icon-btn portal-mobile-only"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label={t.layout.menuOpenAria}
              aria-expanded={mobileOpen}
              aria-controls="portal-mobile-drawer"
            >
              {mobileOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
            <div className="portal-page-meta">
              <LayoutDashboard size={16} />
              <span>{title}</span>
            </div>
          </div>

          <div className="portal-topbar-right">
            <LanguageSelector variant="compact" />
            <ThemeToggle variant="compact" />
            <button
              type="button"
              onClick={handleLogout}
              className="portal-icon-btn portal-icon-btn--danger"
              title={t.layout.logout}
              aria-label={t.layout.logout}
            >
              <LogOut size={16} />
            </button>
            <div className="portal-user-chip">
              <span className="portal-user-name">{customer.name}</span>
              <span className="portal-user-email">{customer.email}</span>
            </div>
          </div>
        </header>

        <main className="portal-content">
          <div className="portal-content-inner">
            <Outlet context={{ customer, setCustomer }} />
          </div>
        </main>
      </div>
      <CookieBanner />
    </div>
  );
}
