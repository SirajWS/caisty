/**
 * BUG-06 — the admin session is read synchronously from storage, so the very
 * first render after F5 / a direct URL already knows the signed-in user and
 * route guards do not redirect to /login before the session is restored.
 */
export const TOKEN_KEY = "caisty.admin.token";
export const USER_KEY = "caisty.admin.user";

export type StoredAuthUser = {
  id: string;
  email: string;
  name: string;
  role: "superadmin" | "admin" | "support";
};

type StorageLike = Pick<Storage, "getItem" | "removeItem">;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readStoredAuth(
  storage: StorageLike | null = defaultStorage(),
): { token: string | null; user: StoredAuthUser | null } {
  if (!storage) return { token: null, user: null };
  try {
    const token = storage.getItem(TOKEN_KEY);
    const rawUser = storage.getItem(USER_KEY);
    if (!token || !rawUser) return { token: null, user: null };
    const user = JSON.parse(rawUser) as StoredAuthUser | null;
    if (!user || typeof user !== "object" || typeof user.role !== "string") {
      throw new Error("invalid_user");
    }
    return { token, user };
  } catch {
    try {
      storage.removeItem(TOKEN_KEY);
      storage.removeItem(USER_KEY);
    } catch {
      // ignore
    }
    return { token: null, user: null };
  }
}
