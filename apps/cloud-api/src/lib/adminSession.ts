// ADMIN.AUTH.SECURITY.1 — every admin request is checked against the current
// account state: active, and the token's password fingerprint still matches
// the stored hash. A password change/reset therefore revokes all sessions.
import type { AdminUser } from "../db/schema/adminUsers.js";
import {
  adminPasswordFingerprintMatches,
  type AdminJwtPayload,
} from "./adminJwt.js";
import { loadActiveAdminUser } from "./adminUsersLookup.js";

export type AdminUserLoader = (adminUserId: string) => Promise<AdminUser | null>;

export async function resolveCurrentAdminSession(
  payload: AdminJwtPayload,
  load: AdminUserLoader = loadActiveAdminUser,
): Promise<AdminUser | null> {
  const admin = await load(payload.adminUserId);
  if (!admin || !admin.isActive) return null;
  if (!adminPasswordFingerprintMatches(payload.pwv, admin.passwordHash)) return null;
  return admin;
}
