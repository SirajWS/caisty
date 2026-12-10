// I18N.INTL.1: Italian, Spanish and Portuguese for the portal application UI and auth screens.
// Rows are [key, it, es, pt]. Keys not translated yet fall back to the English text (never a raw key).
// Reviewed by native speaker: NO. Marketing and legal copy is intentionally NOT translated here.
import { portalEn } from "../portal/en";
import { auth } from "../auth";
import rows01 from "./rows01";
import rowsAuth from "./rowsAuth";

export type IntlLanguage = "it" | "es" | "pt";
export const INTL_LANGUAGES: IntlLanguage[] = ["it", "es", "pt"];
const COLUMN: Record<IntlLanguage, number> = { it: 1, es: 2, pt: 3 };

export const INTL_ROWS: string[][] = [...rows01, ...rowsAuth];

type Tree = Record<string, unknown>;

function setDeep(target: Tree, path: string[], value: unknown): void {
  let node = target;
  for (let i = 0; i < path.length - 1; i += 1) {
    const next = node[path[i]];
    if (!next || typeof next !== "object") node[path[i]] = {};
    node = node[path[i]] as Tree;
  }
  node[path[path.length - 1]] = value;
}

function cloneWithOverlay(base: unknown, overlay: unknown): unknown {
  if (typeof base === "string") return typeof overlay === "string" ? overlay : base;
  if (Array.isArray(base)) return base.map((item, i) => cloneWithOverlay(item, Array.isArray(overlay) ? overlay[i] : undefined));
  if (base && typeof base === "object") {
    const out: Tree = {};
    for (const [k, v] of Object.entries(base as Tree)) {
      out[k] = cloneWithOverlay(v, overlay && typeof overlay === "object" ? (overlay as Tree)[k] : undefined);
    }
    return out;
  }
  return base;
}

function overlayFor(lang: IntlLanguage, prefix: "portal" | "auth"): Tree {
  const tree: Tree = {};
  for (const row of INTL_ROWS) {
    const [key] = row;
    if (!key.startsWith(prefix + ".")) continue;
    setDeep(tree, key.slice(prefix.length + 1).split("."), row[COLUMN[lang]]);
  }
  return tree;
}

export function buildPortalIntl<T>(lang: IntlLanguage): T {
  return cloneWithOverlay(portalEn, overlayFor(lang, "portal")) as T;
}

export function buildAuthIntl<T>(lang: IntlLanguage): T {
  return cloneWithOverlay(auth.en, overlayFor(lang, "auth")) as T;
}
