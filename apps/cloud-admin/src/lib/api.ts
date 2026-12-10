// apps/cloud-admin/src/lib/api.ts

// Basis-URL für die API
// - Lokal: /api  (z.B. via Vite-Proxy)
// - Produktion: VITE_API_BASE_URL = https://api.caisty.com
const RAW_API_BASE = import.meta.env.VITE_API_BASE_URL ?? "/api";
// trailing Slashes am Ende wegnehmen, damit wir sauber `${API_BASE}/...` machen können
export const API_BASE = RAW_API_BASE.replace(/\/+$/, "");

/** Absolute URL for fetches that cannot use `apiGet` (e.g. HTML/binary). Same base as JSON API. */
export function buildAdminApiUrl(path: string): string {
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE}${p}`;
}

const TOKEN_KEY = "caisty.admin.token";

const USER_KEY = "caisty.admin.user";

/**
 * ADMIN.AUTH.SECURITY.1 — an invalid or revoked admin session (401 on a request
 * that carried a token) clears the stored session and returns to the login page.
 */
export function endAdminSession(reason: "expired" | "password-changed" = "expired"): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(USER_KEY);
  } catch {
    /* ignore */
  }
  if (window.location.pathname !== "/login") {
    window.location.replace(`/login?session=${reason}`);
  }
}

function getToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/** HTML-Rechnung für Admin (Auth-Header). Nutzt dieselbe Basis wie `apiGet` (wichtig für Produktion). */
export async function fetchAdminInvoiceHtml(invoiceId: string): Promise<string> {
  const token = getToken();
  if (!token) throw new Error("Nicht angemeldet");
  const url = buildAdminApiUrl(`/invoices/${encodeURIComponent(invoiceId)}/html`);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401) {
    endAdminSession();
    throw new Error("Nicht autorisiert (401)");
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.text();
}

type ApiErrorShape = { error?: string; message?: string; statusCode?: number };

function formatApiError(
  status: number,
  path: string,
  data: ApiErrorShape,
): string {
  const serverMessage = (data.message || data.error || "").trim();

  if (status === 403) {
    return (
      serverMessage ||
      "You do not have permission for this action (403). Please sign in again as admin."
    );
  }

  if (status === 404) {
    if (
      serverMessage.includes("Route") &&
      serverMessage.toLowerCase().includes("not found")
    ) {
      return `API route not found (404): ${path}. The cloud-api deployment may be outdated — redeploy and hard-reload the browser.`;
    }
    return serverMessage || `Resource not found (404): ${path}`;
  }

  if (status >= 500) {
    return (
      serverMessage ||
      `Server error (${status}). Check cloud-api logs or try again later.`
    );
  }

  return serverMessage || `Request failed (${status}): ${path}`;
}

export type ListResponse<T> = {
  items: T[];
  total: number;
  limit?: number;
  offset?: number;
};

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getToken();

  const headers: HeadersInit = {
    ...(options.headers || {}),
  };

  // Nur Content-Type setzen, wenn es wirklich einen Body gibt
  if (options.body !== undefined && !("Content-Type" in headers)) {
    (headers as any)["Content-Type"] = "application/json";
  }

  if (token) {
    (headers as any)["Authorization"] = `Bearer ${token}`;
  }

  // Pfad immer an die Basis hängen
  const url = `${API_BASE}${path}`;

  const res = await fetch(url, {
    ...options,
    headers,
  });

  if (res.status === 401) {
    if (token && !path.startsWith("/admin/auth/login")) {
      endAdminSession();
    }
    // Versuche Error-Message aus Response zu lesen
    try {
      const ct = res.headers.get("content-type") ?? "";
      if (ct.includes("application/json")) {
        const data = (await res.json()) as ApiErrorShape;
        throw new Error(data.error || data.message || "Nicht autorisiert (401)");
      }
    } catch (err) {
      if (err instanceof Error) throw err;
    }
    throw new Error("Nicht autorisiert (401)");
  }

  if (!res.ok) {
    let message = `Request to ${path} failed with status ${res.status}`;
    try {
      const ct = res.headers.get("content-type") ?? "";
      if (ct.includes("application/json")) {
        const data = (await res.json()) as ApiErrorShape;
        message = formatApiError(res.status, path, data);
      } else {
        message = formatApiError(res.status, path, {});
      }
    } catch {
      message = formatApiError(res.status, path, {});
    }
    throw new Error(message);
  }

  const ct = res.headers.get("content-type") ?? "";
  if (!ct.includes("application/json")) {
    // Wenn kein JSON zurückkommt, einfach undefined liefern
    return undefined as T;
  }

  return (await res.json()) as T;
}

export function apiGet<T>(path: string): Promise<T> {
  return request<T>(path, { method: "GET" });
}

export function apiPost<TReq, TRes>(
  path: string,
  body: TReq,
): Promise<TRes> {
  return request<TRes>(path, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function apiPatch<TReq, TRes>(
  path: string,
  body: TReq,
): Promise<TRes> {
  return request<TRes>(path, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function apiPut<TReq, TRes>(path: string, body: TReq): Promise<TRes> {
  return request<TRes>(path, { method: "PUT", body: JSON.stringify(body) });
}

export function apiDelete<T = any>(path: string): Promise<T> {
  return request<T>(path, { method: "DELETE" });
}

/** Admin: Device aus Lizenz entfernen (Slot freigeben). */
export function apiDeleteDevice(deviceId: string): Promise<{
  ok: boolean;
  message?: string;
}> {
  return apiDelete(`/admin/devices/${encodeURIComponent(deviceId)}`);
}

/** Admin: soft-archive a device from management lists. */
export function apiArchiveDevice(deviceId: string): Promise<{
  ok: boolean;
  message?: string;
  alreadyArchived?: boolean;
  stationCode?: string | null;
}> {
  return apiPost<Record<string, never>, {
    ok: boolean;
    message?: string;
    alreadyArchived?: boolean;
    stationCode?: string | null;
  }>(`/admin/devices/${encodeURIComponent(deviceId)}/archive`, {});
}

export function apiUnarchiveDevice(deviceId: string): Promise<{
  ok: boolean;
  message?: string;
  restored?: boolean;
  stationCode?: string | null;
}> {
  return apiPost<Record<string, never>, {
    ok: boolean;
    message?: string;
    restored?: boolean;
    stationCode?: string | null;
  }>(`/admin/devices/${encodeURIComponent(deviceId)}/unarchive`, {});
}

/** Admin: pending Subscription entfernen. */
export function apiDeletePendingSubscription(subscriptionId: string): Promise<{
  ok: boolean;
  message?: string;
}> {
  return apiDelete(
    `/admin/subscriptions/${encodeURIComponent(subscriptionId)}`,
  );
}

// ---------------------------------------------------------------------------
// Admin Auth – 👉 diese Funktionen solltest du im Login-Formular benutzen
// ---------------------------------------------------------------------------

export type AdminLoginResponse = {
  token: string;
  // hier kannst du bei Bedarf noch user-Daten ergänzen
  // user: { id: string; email: string; role: string; ... }
};

export function adminLogin(
  email: string,
  password: string,
): Promise<AdminLoginResponse> {
  return apiPost<{ email: string; password: string }, AdminLoginResponse>(
    "/admin/auth/login",
    { email, password },
  );
}

export function adminMe<TRes = any>(): Promise<TRes> {
  return apiGet<TRes>("/admin/auth/me");
}

// ---------------------------------------------------------------------------
// Notifications (Admin) – unverändert
// ---------------------------------------------------------------------------

export interface AdminNotification {
  id: string;
  type?: string;
  kind?: string;
  source?: string;
  subject?: string;
  title: string;
  body?: string;
  message?: string;
  description?: string;
  customerId?: string;
  licenseId?: string;
  customerName?: string;
  customerEmail?: string;
  createdAt: string;
  isRead?: boolean;
  data?: Record<string, unknown>;
  actionHref?: string | null;
  actionLabel?: string;
  category?: string;
}

export interface AdminSupportMessage {
  id: string;
  subject: string;
  message: string;
  status: string;
  createdAt: string;
  replyText: string | null;
  repliedAt: string | null;
  customerId: string;
  customerName?: string;
  customerEmail?: string;
}

export function fetchNotifications(params?: {
  limit?: number;
  onlyUnread?: boolean;
}): Promise<ListResponse<AdminNotification>> {
  const search = new URLSearchParams();
  if (params?.limit != null) search.set("limit", String(params.limit));
  if (params?.onlyUnread) search.set("onlyUnread", "1");
  const qs = search.toString();

  return apiGet<any>(`/admin/notifications${qs ? `?${qs}` : ""}`).then(
    (data) => {
      const items: AdminNotification[] = Array.isArray(data)
        ? data
        : (data.items as AdminNotification[]) ?? [];

      const total =
        typeof data.total === "number" ? data.total : items.length;

      return {
        items,
        total,
        limit: data.limit ?? params?.limit,
        offset: data.offset ?? 0,
      };
    },
  );
}

export function fetchSupportMessage(
  id: string,
): Promise<AdminSupportMessage> {
  return apiGet<AdminSupportMessage>(`/admin/support-messages/${id}`);
}

export function replySupportMessage(
  id: string,
  body: { replyText: string; status?: string },
): Promise<AdminSupportMessage> {
  return apiPost<typeof body, AdminSupportMessage>(
    `/admin/support-messages/${id}/reply`,
    body,
  );
}

export function markAllNotificationsRead(): Promise<{ ok: boolean; count: number }> {
  return apiPost<Record<string, never>, { ok: boolean; count: number }>(
    "/admin/notifications/read-all",
    {},
  );
}

export function markNotificationRead(
  id: string,
): Promise<{ item?: AdminNotification }> {
  return apiPost<Record<string, never>, { item?: AdminNotification }>(
    `/admin/notifications/${encodeURIComponent(id)}/read`,
    {},
  );
}

export function apiGetNotifications(): Promise<
  ListResponse<AdminNotification>
> {
  return fetchNotifications();
}

export function apiMarkNotificationRead(
  id: string,
): Promise<{ item: AdminNotification }> {
  return markNotificationRead(id).then((data) => ({
    item: (data.item ?? { id }) as AdminNotification,
  }));
}
