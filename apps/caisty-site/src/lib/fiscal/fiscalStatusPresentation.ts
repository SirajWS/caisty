// FISCAL.STATUS.1 — how a receipt's stored fiscal status is presented.
//
// Every receipt currently stores fiscal_status = "pending" because the
// International Edition has no fiscal adapter. "pending" there does not mean a
// signature is awaited, so the raw value must not be shown as-is. This helper maps
// (organization fiscal configuration + stored receipt status) to exactly four
// presentation states. Stored values and sync payloads are never changed.
//
//   non_fiscal           no fiscal integration is configured or required
//   required_unavailable a fiscal integration is required but cannot be used
//                        (not available yet, coming soon, or in error)
//   setup_pending        a fiscal integration is required and being set up
//   unavailable          the organization configuration could not be loaded
//                        (FISCAL.WORDING.1: never guess non-fiscal then)
//   active               an active integration exists: the real stored status
//                        (signed / failed / awaiting signature) is shown
//
// No wording here claims legal or fiscal compliance; only the `active` state may
// show a signature result, and only because an integration provides it.

export type FiscalPresentationState =
  | "non_fiscal"
  | "required_unavailable"
  | "setup_pending"
  | "unavailable"
  | "active";

/** Subset of the organization fiscal configuration the presentation needs. */
export type FiscalConfigInput = {
  fiscalRequired?: boolean | null;
  /** Customer-facing status: not_required | required | required_coming_soon | pending_setup | active | error. */
  fiscalStatus?: string | null;
  /** none | api_service | external | coming_soon */
  providerType?: string | null;
  /** none | fiskaly (display key). */
  provider?: string | null;
  /** FISCAL.WORDING.1 — true when the organization configuration could not be loaded. */
  unavailable?: boolean | null;
};

/** Derive-state inputs may carry the organization fiscal configuration (optional). */
export type WithFiscalConfig<T> = T & { fiscalConfig?: FiscalConfigInput | null };

export type FiscalStatusLabels = {
  nonFiscal: string;
  nonFiscalNote: string;
  requiredUnavailable: string;
  requiredUnavailableNote: string;
  setupPending: string;
  setupPendingNote: string;
  activePending: string;
  activeSigned: string;
  activeFailed: string;
  unavailable: string;
  unavailableNote: string;
};

export type FiscalTone = "neutral" | "attention" | "danger" | "success";

export type FiscalStatusPresentation = {
  state: FiscalPresentationState;
  /** Short text for the status cell / badge. */
  label: string;
  /** Longer explanation, or null when nothing needs explaining. */
  note: string | null;
  tone: FiscalTone;
  /** The unchanged stored value (trimmed lowercase), "" when empty. */
  storedStatus: string;
  /** True when `label` shows the real stored status of an active integration. */
  showsStoredStatus: boolean;
};

function norm(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function hasUsableProvider(config: FiscalConfigInput): boolean {
  const type = norm(config.providerType);
  const provider = norm(config.provider);
  if (type === "none" || type === "coming_soon") return false;
  if (!type && (!provider || provider === "none")) return false;
  return true;
}

/**
 * Which of the four states applies to an organization. Unknown or missing
 * configuration means that no fiscal integration is configured: non_fiscal.
 */
export function resolveFiscalPresentationState(
  config: FiscalConfigInput | null | undefined,
): FiscalPresentationState {
  if (!config) return "non_fiscal";
  if (config.unavailable === true) return "unavailable";
  const status = norm(config.fiscalStatus);
  const required = config.fiscalRequired === true;

  if (status === "active" && hasUsableProvider(config)) return "active";
  if (status === "pending_setup") return required ? "setup_pending" : "non_fiscal";
  if (status === "required" || status === "required_coming_soon" || status === "error") {
    return "required_unavailable";
  }
  // An "active" status without a usable provider, or an unknown status, is only
  // meaningful if a fiscal integration is required; it cannot then be in use.
  if (required) return "required_unavailable";
  return "non_fiscal";
}

/** Stored values that mean "nothing was ever signed" (the default of every receipt today). */
function isUnsignedPlaceholder(stored: string): boolean {
  return stored === "" || stored === "pending" || stored === "not_required" || stored === "none";
}

function capitalise(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

export function presentFiscalStatus(input: {
  config: FiscalConfigInput | null | undefined;
  storedStatus: string | null | undefined;
  labels: FiscalStatusLabels;
}): FiscalStatusPresentation {
  const { config, labels } = input;
  const stored = norm(input.storedStatus);
  const state = resolveFiscalPresentationState(config);

  // A receipt that really carries a signature result keeps showing it, whatever the
  // organization configuration is today (never hide or relabel a real result).
  if (!isUnsignedPlaceholder(stored)) {
    const signed = stored === "signed" || stored === "ok" || stored === "completed";
    const failed = stored === "failed" || stored === "error";
    return {
      state,
      label: signed ? labels.activeSigned : failed ? labels.activeFailed : capitalise(stored),
      note: null,
      tone: signed ? "success" : failed ? "danger" : "neutral",
      storedStatus: stored,
      showsStoredStatus: true,
    };
  }

  switch (state) {
    case "active":
      return {
        state,
        label: labels.activePending,
        note: null,
        tone: "attention",
        storedStatus: stored,
        showsStoredStatus: true,
      };
    case "setup_pending":
      return {
        state,
        label: labels.setupPending,
        note: labels.setupPendingNote,
        tone: "attention",
        storedStatus: stored,
        showsStoredStatus: false,
      };
    case "unavailable":
      return {
        state,
        label: labels.unavailable,
        note: labels.unavailableNote,
        tone: "neutral",
        storedStatus: stored,
        showsStoredStatus: false,
      };
    case "required_unavailable":
      return {
        state,
        label: labels.requiredUnavailable,
        note: labels.requiredUnavailableNote,
        tone: "attention",
        storedStatus: stored,
        showsStoredStatus: false,
      };
    default:
      return {
        state: "non_fiscal",
        label: labels.nonFiscal,
        note: labels.nonFiscalNote,
        tone: "neutral",
        storedStatus: stored,
        showsStoredStatus: false,
      };
  }
}
