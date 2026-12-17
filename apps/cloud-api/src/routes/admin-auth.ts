// apps/cloud-api/src/routes/admin-auth.ts
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db/client.js";
import { adminUsers, type AdminUser } from "../db/schema/adminUsers.js";
import { adminPasswordResets } from "../db/schema/adminPasswordResets.js";
import { eq, and, sql, isNull } from "drizzle-orm";
import { verifyPassword, hashPassword } from "../lib/passwords.js";
import {
  adminPasswordFingerprint,
  signAdminToken,
  verifyAdminToken,
  type AdminJwtPayload,
} from "../lib/adminJwt.js";
import {
  ADMIN_PASSWORD_MAX_LENGTH,
  ADMIN_PASSWORD_MIN_LENGTH,
  adminChangePasswordFailureLimiter,
  ADMIN_LOGIN_WINDOW_MS,
  adminLoginFailureLimiter,
  adminLoginIpLimiter,
  adminResetEmailLimiter,
  adminResetIpLimiter,
  type SlidingWindowLimiter,
} from "../lib/adminAuthRateLimit.js";
import { resolveCurrentAdminSession } from "../lib/adminSession.js";
import crypto from "node:crypto";
import { addHours } from "date-fns";
import { env } from "../config/env.js";

/** Sinnvolle Textausgabe auch bei AggregateError / leerem message (z. B. DB-Verbindung). */
function formatLoginError(err: unknown): string {
  if (err instanceof AggregateError) {
    const parts = err.errors.map((e) =>
      e instanceof Error ? (e.message?.trim() || e.name) : String(e),
    ).filter(Boolean);
    if (parts.length) return parts.join("; ");
    if (err.message?.trim()) return err.message.trim();
    return "AggregateError (Details siehe Server-Log)";
  }
  if (err instanceof Error) {
    const m = err.message?.trim();
    if (m) return m;
    return err.name || "Unbekannter Fehler";
  }
  const s = String(err);
  return s && s !== "[object Object]" ? s : "Unbekannter Fehler";
}

// Helper: Token generieren und hashen
function generateToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function hashResetToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

// Middleware: Admin-Auth prüfen (Signatur/Payload; Kontostatus prüft der globale Auth-Hook)
export function getAdminAuth(request: FastifyRequest): AdminJwtPayload | null {
  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.substring(7);
  try {
    return verifyAdminToken(token);
  } catch {
    return null;
  }
}

// Middleware: Require Admin Auth
export function requireAdminAuth(request: FastifyRequest): AdminJwtPayload {
  const admin = getAdminAuth(request);
  if (!admin) {
    throw new Error("Unauthorized");
  }
  return admin;
}

// Middleware: Require Superadmin
export function requireSuperadmin(request: FastifyRequest): AdminJwtPayload {
  const admin = requireAdminAuth(request);
  if (admin.role !== "superadmin") {
    throw new Error("Forbidden: Superadmin access required");
  }
  return admin;
}

type DbWriter = Pick<typeof db, "update">;

/**
 * ADMIN.AUTH.SECURITY.1 — single-use claim: only an unused, unexpired token row
 * is updated, in one statement, so a token can be redeemed at most once.
 */
export function claimResetTokenQuery(database: DbWriter, tokenHash: string) {
  return database
    .update(adminPasswordResets)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(adminPasswordResets.tokenHash, tokenHash),
        isNull(adminPasswordResets.usedAt),
        sql`${adminPasswordResets.expiresAt} > NOW()`,
      ),
    )
    .returning({ adminUserId: adminPasswordResets.adminUserId });
}

class ResetRejected extends Error {}

export interface AdminAuthStore {
  findAdminByEmail(email: string): Promise<AdminUser | null>;
  /** Invalidates earlier unused tokens of the account and stores the new hash. */
  issueResetToken(adminUserId: string, tokenHash: string, expiresAt: Date): Promise<void>;
  /** Claims the token and sets the password atomically; null when not redeemable. */
  redeemResetToken(tokenHash: string, passwordHash: string): Promise<string | null>;
  /**
   * Replaces the hash only if it is still the one that was verified (no lost
   * update with a concurrent change/reset); false when nothing was updated.
   */
  replacePasswordHash(adminUserId: string, expectedHash: string, newHash: string): Promise<boolean>;
}

export const dbAdminAuthStore: AdminAuthStore = {
  async findAdminByEmail(email) {
    const [admin] = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.email, email))
      .limit(1);
    return admin ?? null;
  },

  async issueResetToken(adminUserId, tokenHash, expiresAt) {
    await db.transaction(async (tx) => {
      await tx
        .update(adminPasswordResets)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(adminPasswordResets.adminUserId, adminUserId),
            isNull(adminPasswordResets.usedAt),
          ),
        );
      await tx.insert(adminPasswordResets).values({ adminUserId, tokenHash, expiresAt });
    });
  },

  async replacePasswordHash(adminUserId, expectedHash, newHash) {
    const updated = await db
      .update(adminUsers)
      .set({ passwordHash: newHash, updatedAt: new Date() })
      .where(
        and(
          eq(adminUsers.id, adminUserId),
          eq(adminUsers.isActive, true),
          eq(adminUsers.passwordHash, expectedHash),
        ),
      )
      .returning({ id: adminUsers.id });
    return updated.length === 1;
  },

  async redeemResetToken(tokenHash, passwordHash) {
    try {
      return await db.transaction(async (tx) => {
        const [claimed] = await claimResetTokenQuery(tx, tokenHash);
        if (!claimed) return null;

        const [updated] = await tx
          .update(adminUsers)
          .set({ passwordHash, updatedAt: new Date() })
          .where(and(eq(adminUsers.id, claimed.adminUserId), eq(adminUsers.isActive, true)))
          .returning({ id: adminUsers.id });
        // Inactive/missing account: undo the token claim as well.
        if (!updated) throw new ResetRejected();

        // Any other outstanding reset tokens for this account become unusable.
        await tx
          .update(adminPasswordResets)
          .set({ usedAt: new Date() })
          .where(
            and(
              eq(adminPasswordResets.adminUserId, claimed.adminUserId),
              isNull(adminPasswordResets.usedAt),
            ),
          );
        return claimed.adminUserId;
      });
    } catch (err) {
      if (err instanceof ResetRejected) return null;
      throw err;
    }
  },
};

async function sendResetEmailDefault(to: string, resetLink: string): Promise<void> {
  const { sendAdminPasswordResetEmail } = await import("../lib/email.js");
  await sendAdminPasswordResetEmail(to, resetLink);
}

export type AdminAuthRouteDeps = {
  store?: AdminAuthStore;
  sendResetEmail?: (to: string, resetLink: string) => Promise<void>;
  resolveSession?: typeof resolveCurrentAdminSession;
  ipLimiter?: SlidingWindowLimiter;
  emailLimiter?: SlidingWindowLimiter;
  changeFailureLimiter?: SlidingWindowLimiter;
  loginIpLimiter?: SlidingWindowLimiter;
  loginFailureLimiter?: SlidingWindowLimiter;
};

const RESET_REQUEST_MESSAGE =
  "Wenn ein Konto mit dieser E-Mail existiert, haben wir dir einen Link zum Zurücksetzen des Passworts gesendet.";

export async function registerAdminAuthRoutes(
  app: FastifyInstance,
  deps: AdminAuthRouteDeps = {},
) {
  const store = deps.store ?? dbAdminAuthStore;
  const sendResetEmail = deps.sendResetEmail ?? sendResetEmailDefault;
  const resolveSession = deps.resolveSession ?? resolveCurrentAdminSession;
  const ipLimiter = deps.ipLimiter ?? adminResetIpLimiter;
  const emailLimiter = deps.emailLimiter ?? adminResetEmailLimiter;
  const changeFailureLimiter = deps.changeFailureLimiter ?? adminChangePasswordFailureLimiter;
  const loginIpLimiter = deps.loginIpLimiter ?? adminLoginIpLimiter;
  const loginFailureLimiter = deps.loginFailureLimiter ?? adminLoginFailureLimiter;
  const loginThrottled = (reply: FastifyReply) => {
    reply.code(429);
    reply.header("Retry-After", String(Math.ceil(ADMIN_LOGIN_WINDOW_MS / 1000)));
    return { ok: false, error: "Zu viele Anmeldeversuche. Bitte später erneut versuchen." };
  };

  // POST /admin/auth/login
  app.post("/admin/auth/login", async (request, reply) => {
    const body = request.body as { email?: string; password?: string };

    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";

    if (!email || !password) {
      reply.code(400);
      return { ok: false, error: "E-Mail und Passwort sind erforderlich" };
    }

    // CORE-38 — throttled before the account lookup and the password check;
    // same answer for existing and unknown accounts (no enumeration signal).
    const failureKey = `login:${email}`;
    if (!loginIpLimiter.hit(`login-ip:${request.ip}`) || loginFailureLimiter.isBlocked(failureKey)) {
      app.log.warn("Admin login rate-limited");
      return loginThrottled(reply);
    }

    try {
      const found = await store.findAdminByEmail(email);
      const admin = found && found.isActive ? found : null;

      const valid = admin ? await verifyPassword(password, admin.passwordHash) : false;
      if (!admin || !valid) {
        if (!loginFailureLimiter.hit(failureKey)) return loginThrottled(reply);
        reply.code(401);
        return { ok: false, error: "E-Mail oder Passwort falsch" };
      }
      loginFailureLimiter.clear(failureKey);

      const token = signAdminToken({
        adminUserId: admin.id,
        email: admin.email,
        role: admin.role,
        pwv: adminPasswordFingerprint(admin.passwordHash),
      });

      return {
        ok: true,
        token,
        user: {
          id: admin.id,
          email: admin.email,
          name: admin.name,
          role: admin.role,
        },
      };
    } catch (err) {
      const message = formatLoginError(err);
      app.log.error({ err, email, message }, "Error in admin login");
      reply.code(500);
      // In Entwicklung den Fehler anzeigen, um Debugging zu erleichtern
      const isDev = env.NODE_ENV === "development";
      return {
        ok: false,
        error: isDev ? `Fehler beim Login: ${message}` : "Fehler beim Login",
      };
    }
  });

  // POST /admin/auth/forgot-password
  app.post("/admin/auth/forgot-password", async (request, reply) => {
    const body = request.body as { email?: string };
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";

    if (!email) {
      reply.code(400);
      return { ok: false, error: "E-Mail ist erforderlich" };
    }

    // Rate limits apply before the account lookup (no enumeration signal).
    const ipAllowed = ipLimiter.hit(`ip:${request.ip}`);
    const emailAllowed = emailLimiter.hit(`email:${email}`);
    if (!ipAllowed || !emailAllowed) {
      app.log.warn("Admin password reset request rate-limited");
      reply.code(429);
      return { ok: false, error: "Zu viele Anfragen. Bitte später erneut versuchen." };
    }

    try {
      const admin = await store.findAdminByEmail(email);

      // E-Mail-Enumeration verhindern: identische Antwort, kein Warten auf den Mailversand.
      if (!admin || !admin.isActive) {
        app.log.info("Admin password reset requested for unknown or inactive account");
        return { ok: true, message: RESET_REQUEST_MESSAGE };
      }

      const token = generateToken();
      await store.issueResetToken(admin.id, hashResetToken(token), addHours(new Date(), 1));

      // ADMIN.AUTH.SECURITY.1: the link carries the token. It is delivered by
      // e-mail only — never returned in a response and never logged.
      const adminBaseUrl = env.ADMIN_BASE_URL || "http://localhost:5175";
      const resetLink = `${adminBaseUrl}/reset-password?token=${encodeURIComponent(token)}`;
      app.log.info({ adminUserId: admin.id }, "Admin password reset token issued");

      // Versand im Hintergrund: Antwortzeit unabhängig davon, ob das Konto existiert.
      void sendResetEmail(admin.email, resetLink).then(
        () => app.log.info({ adminUserId: admin.id }, "Admin password reset email sent"),
        (emailError: unknown) =>
          app.log.error(
            {
              adminUserId: admin.id,
              errorName: emailError instanceof Error ? emailError.name : "Error",
            },
            "Failed to send admin password reset email",
          ),
      );

      return { ok: true, message: RESET_REQUEST_MESSAGE };
    } catch (err) {
      app.log.error({ err }, "Error in admin forgot password");
      reply.code(500);
      return { ok: false, error: "Fehler beim Verarbeiten der Anfrage" };
    }
  });

  // POST /admin/auth/reset-password
  app.post("/admin/auth/reset-password", async (request, reply) => {
    const body = request.body as { token?: string; newPassword?: string };
    const token = typeof body?.token === "string" ? body.token.trim() : "";
    const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";

    if (
      !token ||
      newPassword.length < ADMIN_PASSWORD_MIN_LENGTH ||
      newPassword.length > ADMIN_PASSWORD_MAX_LENGTH
    ) {
      reply.code(400);
      return {
        ok: false,
        error: `Token und neues Passwort (min. ${ADMIN_PASSWORD_MIN_LENGTH} Zeichen) sind erforderlich`,
      };
    }

    try {
      const passwordHash = await hashPassword(newPassword);
      const adminUserId = await store.redeemResetToken(hashResetToken(token), passwordHash);

      if (!adminUserId) {
        app.log.warn("Admin password reset rejected: invalid, used or expired token");
        reply.code(400);
        return { ok: false, error: "Ungültiger oder abgelaufener Token" };
      }

      app.log.info({ adminUserId }, "Admin password reset completed; existing sessions revoked");
      return { ok: true, message: "Passwort wurde erfolgreich zurückgesetzt" };
    } catch (err) {
      app.log.error({ err }, "Error in admin reset password");
      reply.code(500);
      return { ok: false, error: "Fehler beim Zurücksetzen des Passworts" };
    }
  });

  // POST /admin/auth/change-password — signed-in admin, current password required.
  // Success changes the hash, so every existing session (this one included) ends.
  app.post("/admin/auth/change-password", async (request, reply) => {
    const payload = getAdminAuth(request);
    const admin = payload ? await resolveSession(payload) : null;
    if (!payload || !admin) {
      reply.code(401);
      return { ok: false, error: "Unauthorized" };
    }

    const body = request.body as { currentPassword?: unknown; newPassword?: unknown };
    const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
    const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";

    if (
      !currentPassword ||
      newPassword.length < ADMIN_PASSWORD_MIN_LENGTH ||
      newPassword.length > ADMIN_PASSWORD_MAX_LENGTH
    ) {
      reply.code(400);
      return {
        ok: false,
        error: `Aktuelles Passwort und neues Passwort (${ADMIN_PASSWORD_MIN_LENGTH}–${ADMIN_PASSWORD_MAX_LENGTH} Zeichen) sind erforderlich`,
      };
    }

    const limitKey = `admin:${admin.id}`;
    if (changeFailureLimiter.isBlocked(limitKey)) {
      app.log.warn({ adminUserId: admin.id }, "Admin change-password rate-limited");
      reply.code(429);
      return { ok: false, error: "Zu viele Fehlversuche. Bitte später erneut versuchen." };
    }

    try {
      // 400 (not 401) so a wrong current password does not end the session.
      if (!(await verifyPassword(currentPassword, admin.passwordHash))) {
        changeFailureLimiter.hit(limitKey);
        app.log.warn({ adminUserId: admin.id }, "Admin change-password: current password incorrect");
        reply.code(400);
        return { ok: false, error: "Aktuelles Passwort ist falsch" };
      }
      if (await verifyPassword(newPassword, admin.passwordHash)) {
        reply.code(400);
        return { ok: false, error: "Das neue Passwort muss sich vom aktuellen unterscheiden" };
      }

      const newHash = await hashPassword(newPassword);
      const changed = await store.replacePasswordHash(admin.id, admin.passwordHash, newHash);
      if (!changed) {
        reply.code(409);
        return { ok: false, error: "Passwort wurde zwischenzeitlich geändert. Bitte erneut anmelden." };
      }

      changeFailureLimiter.clear(limitKey);
      app.log.info({ adminUserId: admin.id }, "Admin password changed; existing sessions revoked");
      return { ok: true, reauthenticate: true };
    } catch (err) {
      app.log.error({ adminUserId: admin.id, errorName: err instanceof Error ? err.name : "Error" }, "Error in admin change password");
      reply.code(500);
      return { ok: false, error: "Fehler beim Ändern des Passworts" };
    }
  });

  // GET /admin/auth/me — token valid AND account active AND password unchanged.
  app.get("/admin/auth/me", async (request, reply) => {
    try {
      const payload = requireAdminAuth(request);
      const admin = await resolveSession(payload);
      if (!admin) throw new Error("Unauthorized");

      return {
        ok: true,
        user: { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
      };
    } catch {
      reply.code(401);
      return { ok: false, error: "Unauthorized" };
    }
  });
}
