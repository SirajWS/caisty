import { useEffect, useId, useRef, useState, type FocusEvent } from "react";
import { NavLink, useLocation } from "react-router-dom";
import {
  BUSINESS_LANDING_PATH,
  POS_LANDING_PATH,
  PRODUCTS_PATH,
  STAFF_LANDING_PATH,
  VISION_LANDING_PATH,
  WEB_LANDING_PATH,
} from "../config/marketingRoutes";

const CLOSE_DELAY_MS = 140;

export type ProductsNavCopy = {
  productsLabel: string;
  posTitle: string;
  posStatus: string;
  webTitle: string;
  webStatus: string;
  /** CLOUD.01B: Caisty Web is an available product; kept for a uniform menu entry shape. */
  webSoon: boolean;
  overviewTitle: string;
  overviewHint: string;
  businessTitle: string;
  businessStatus: string;
  staffTitle: string;
  staffStatus: string;
  visionTitle: string;
  visionStatus: string;
};

type MenuEntry = { to: string; name: string; status: string; soon: boolean; testId: string };

/** CLOUD.01 — one ordered list for desktop and mobile: overview, POS Desktop, Web, Business, Vision, Staff. */
function menuEntries(copy: ProductsNavCopy): MenuEntry[] {
  return [
    { to: PRODUCTS_PATH, name: copy.overviewTitle, status: copy.overviewHint, soon: false, testId: "nav-products-overview" },
    { to: POS_LANDING_PATH, name: copy.posTitle, status: copy.posStatus, soon: false, testId: "nav-products-pos" },
    { to: WEB_LANDING_PATH, name: copy.webTitle, status: copy.webStatus, soon: copy.webSoon, testId: "nav-products-web" },
    { to: BUSINESS_LANDING_PATH, name: copy.businessTitle, status: copy.businessStatus, soon: false, testId: "nav-products-business" },
    { to: VISION_LANDING_PATH, name: copy.visionTitle, status: copy.visionStatus, soon: true, testId: "nav-products-vision" },
    { to: STAFF_LANDING_PATH, name: copy.staffTitle, status: copy.staffStatus, soon: true, testId: "nav-products-staff" },
  ];
}

export const PRODUCT_MENU_PATHS = [
  PRODUCTS_PATH,
  POS_LANDING_PATH,
  WEB_LANDING_PATH,
  BUSINESS_LANDING_PATH,
  VISION_LANDING_PATH,
  STAFF_LANDING_PATH,
];

function useMenuOpenState() {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const leaveTimer = useRef<number | null>(null);

  const clearLeave = () => {
    if (leaveTimer.current) window.clearTimeout(leaveTimer.current);
    leaveTimer.current = null;
  };

  const scheduleClose = () => {
    clearLeave();
    leaveTimer.current = window.setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onPointer = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointer);
    };
  }, [open]);

  const openMenu = () => {
    clearLeave();
    setOpen(true);
  };

  const handleFocusOut = (e: FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as Node | null;
    if (wrapRef.current && next && wrapRef.current.contains(next)) return;
    scheduleClose();
  };

  return { open, setOpen, wrapRef, openMenu, scheduleClose, clearLeave, handleFocusOut };
}

function statusClass(soon: boolean): string {
  return soon ? "mkt-products-menu__status mkt-products-menu__status--soon" : "mkt-products-menu__status";
}

/** Desktop Products dropdown: overview, POS Desktop, Web, Business, Vision, Staff. */
export function DesktopProductsNavMenu(props: { copy: ProductsNavCopy }) {
  const { pathname } = useLocation();
  const menuId = useId();
  const { open, setOpen, wrapRef, openMenu, scheduleClose, clearLeave, handleFocusOut } =
    useMenuOpenState();
  const productsActive = PRODUCT_MENU_PATHS.includes(pathname);

  return (
    <div
      ref={wrapRef}
      className="relative"
      onMouseEnter={openMenu}
      onMouseLeave={scheduleClose}
      onFocus={openMenu}
      onBlur={handleFocusOut}
    >
      <button
        type="button"
        className={["mkt-nav-link mkt-nav-link--button", productsActive ? "is-active" : ""]
          .filter(Boolean)
          .join(" ")}
        aria-expanded={open}
        aria-controls={menuId}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        <span>{props.copy.productsLabel}</span>
        <svg
          className="mkt-products-menu__chevron"
          width="12"
          height="12"
          viewBox="0 0 12 12"
          aria-hidden
        >
          <path
            d="M3 4.5 6 7.5 9 4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open ? (
        <div
          className="absolute start-0 top-full z-50 pt-1.5"
          onMouseEnter={clearLeave}
          onMouseLeave={scheduleClose}
        >
          <ul
            id={menuId}
            className="mkt-products-menu"
            role="menu"
            style={{
              borderColor: "var(--mkt-border)",
              background: "var(--mkt-bg-elevated)",
              boxShadow: "var(--mkt-shadow)",
            }}
          >
            {menuEntries(props.copy).map((entry) => (
              <li role="none" key={entry.to}>
                <NavLink
                  to={entry.to}
                  end
                  role="menuitem"
                  data-testid={entry.testId}
                  className={`mkt-products-menu__item${entry.soon ? " mkt-products-menu__item--soon" : ""}`}
                  onClick={() => setOpen(false)}
                >
                  <span className="mkt-products-menu__name">{entry.name}</span>
                  <span className={statusClass(entry.soon)}>{entry.status}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Mobile Products accordion list. */
export function MobileProductsNavMenu(props: {
  copy: ProductsNavCopy;
  onNavigate: () => void;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();

  return (
    <div className="mkt-products-mobile">
      <button
        type="button"
        className="mkt-nav-link mkt-nav-link--button mkt-products-mobile__trigger"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{props.copy.productsLabel}</span>
        <svg
          className={`mkt-products-menu__chevron${open ? " is-open" : ""}`}
          width="12"
          height="12"
          viewBox="0 0 12 12"
          aria-hidden
        >
          <path
            d="M3 4.5 6 7.5 9 4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open ? (
        <ul id={menuId} className="mkt-products-mobile__list">
          {menuEntries(props.copy).map((entry) => (
            <li key={entry.to}>
              <NavLink
                to={entry.to}
                end
                className={`mkt-products-menu__item${entry.soon ? " mkt-products-menu__item--soon" : ""}`}
                onClick={props.onNavigate}
              >
                <span className="mkt-products-menu__name">{entry.name}</span>
                <span className={statusClass(entry.soon)}>{entry.status}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
