/**
 * POS.UPDATE.1 / POS.RELEASE.1 — Caisty POS release metadata.
 *
 *   GET   /public/pos/updates/:target/:arch/:currentVersion?channel=stable|beta
 *         Tauri updater feed (no auth: the answer is public and the installer is
 *         signed; the register verifies the signature with its pinned key).
 *         200 = Tauri update JSON, 204 = no update for this register.
 *   GET   /portal/pos/release        Caisty Business customer (portal JWT): latest stable installer.
 *   GET   /admin/pos/releases        platform superadmin: list + storage mode.
 *   POST  /admin/pos/releases        platform superadmin: add release metadata (URL + sha256 + signature).
 *   PATCH /admin/pos/releases/:id    platform superadmin: channel / status / notes.
 *
 * `/public/*` and `/portal/*` pass the global auth hook; `/admin/*` is already
 * superadmin-only there and is checked again here.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { assertPlatformSuperadmin } from "../lib/platformAdminAuth.js";
import { verifyPortalToken } from "../lib/portalJwt.js";
import { parseTauriPublicKey } from "../lib/posReleases/minisign.js";
import {
  decideUpdate,
  latestPublishedRelease,
  platformFromTauri,
  toPortalRelease,
  toTauriUpdateResponse,
} from "../lib/posReleases/posReleaseFeed.js";
import {
  POS_RELEASE_CHANNELS,
  validateNewRelease,
  validateReleasePatch,
  type PosReleaseChannel,
  type ReleaseValidationOptions,
} from "../lib/posReleases/posReleaseModel.js";
import {
  createMemoryPosReleaseStore,
  readPosReleaseSeedFile,
  type PosReleaseStore,
} from "../lib/posReleases/posReleaseStore.js";
import { isValidVersion } from "../lib/posReleases/posReleaseVersion.js";

function describeErrors(errors: Array<{ field: string; code: string }>): string {
  return errors.map((e) => `${e.field}: ${e.code}`).join(", ");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PosReleaseRouteDeps = {
  store?: PosReleaseStore;
  validation?: ReleaseValidationOptions;
  verifyPortal?: (token: string) => { customerId: string; orgId: string };
  assertAdmin?: (request: FastifyRequest, reply: FastifyReply) => Promise<boolean>;
};

function defaultValidation(): ReleaseValidationOptions {
  const production = process.env.NODE_ENV === "production";
  return {
    updaterPublicKey: process.env.POS_UPDATER_PUBKEY?.trim() || null,
    allowInsecureLocalUrls: !production,
    requirePinnedKey: production,
  };
}

let defaultStore: PosReleaseStore | null = null;
function getDefaultStore(app: FastifyInstance, validation: ReleaseValidationOptions): PosReleaseStore {
  if (!defaultStore) {
    const seed = readPosReleaseSeedFile(process.env.POS_RELEASES_SEED_FILE?.trim() || undefined, validation);
    if (seed.error || seed.rejected > 0) {
      app.log.warn({ error: seed.error, rejected: seed.rejected }, "POS.UPDATE.1 release seed entries rejected");
    }
    defaultStore = createMemoryPosReleaseStore(seed.releases);
  }
  return defaultStore;
}

export async function registerPosReleaseRoutes(app: FastifyInstance, deps: PosReleaseRouteDeps = {}) {
  const validation = deps.validation ?? defaultValidation();
  const store = deps.store ?? getDefaultStore(app, validation);
  const verifyPortal = deps.verifyPortal ?? verifyPortalToken;
  const assertAdmin = deps.assertAdmin ?? assertPlatformSuperadmin;
  const pinnedKeyId = validation.updaterPublicKey ? parseTauriPublicKey(validation.updaterPublicKey)?.keyId ?? null : null;

  app.get("/public/pos/updates/:target/:arch/:currentVersion", async (request, reply) => {
    const { target, arch, currentVersion } = request.params as Record<string, string>;
    const q = (request.query ?? {}) as Record<string, unknown>;
    const channelRaw = typeof q.channel === "string" && q.channel ? q.channel : "stable";
    reply.header("Cache-Control", "no-store");
    if (!(POS_RELEASE_CHANNELS as readonly string[]).includes(channelRaw)) {
      reply.code(400);
      return { ok: false, code: "invalid_channel" };
    }
    if (!isValidVersion(currentVersion)) {
      reply.code(400);
      return { ok: false, code: "invalid_version" };
    }
    const platform = platformFromTauri(target, arch);
    if (!platform) return reply.code(204).send();
    try {
      const decision = decideUpdate(await store.list(), {
        platform,
        channel: channelRaw as PosReleaseChannel,
        currentVersion,
      });
      if (decision.kind !== "update") return reply.code(204).send();
      return toTauriUpdateResponse(decision.release);
    } catch (err) {
      request.log.error({ errorName: err instanceof Error ? err.name : "Error" }, "POS update feed failed");
      // No update offered on failure: the register simply keeps its version.
      return reply.code(204).send();
    }
  });

  app.get("/portal/pos/release", async (request, reply) => {
    const auth = request.headers.authorization;
    if (!auth || !auth.startsWith("Bearer ")) {
      reply.code(401);
      return { ok: false, code: "unauthorized" };
    }
    try {
      verifyPortal(auth.slice("Bearer ".length));
    } catch {
      reply.code(401);
      return { ok: false, code: "unauthorized" };
    }
    reply.header("Cache-Control", "no-store");
    const latest = latestPublishedRelease(await store.list(), "windows-x86_64", "stable");
    if (!latest) {
      reply.code(404);
      return { ok: false, code: "no_release" };
    }
    return { ok: true, release: toPortalRelease(latest) };
  });

  app.get("/admin/pos/releases", async (request, reply) => {
    if (!(await assertAdmin(request, reply))) return reply;
    reply.header("Cache-Control", "no-store");
    const releases = (await store.list()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { ok: true, persistence: store.persistence, updaterKeyId: pinnedKeyId, releases };
  });

  app.post("/admin/pos/releases", async (request, reply) => {
    if (!(await assertAdmin(request, reply))) return reply;
    const adminId = (request as { user?: { adminUserId?: string } }).user?.adminUserId ?? null;
    const body = (request.body && typeof request.body === "object" ? request.body : {}) as Record<string, unknown>;
    const v = validateNewRelease(body, validation);
    if (!v.ok) {
      reply.code(400);
      return { ok: false, code: "invalid_request", errors: v.errors, message: describeErrors(v.errors) };
    }
    const created = await store.create(v.value, adminId);
    if (!created.ok) {
      reply.code(409);
      return { ok: false, code: created.code, message: "This version already exists for this platform." };
    }
    request.log.info(
      { releaseId: created.release.id, version: created.release.version, channel: created.release.channel, status: created.release.status, adminId },
      "POS.UPDATE.1 release added",
    );
    reply.code(201);
    return { ok: true, persistence: store.persistence, release: created.release, warnings: v.warnings };
  });

  app.patch("/admin/pos/releases/:id", async (request, reply) => {
    if (!(await assertAdmin(request, reply))) return reply;
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) {
      reply.code(400);
      return { ok: false, code: "invalid_id" };
    }
    const current = await store.get(id);
    if (!current) {
      reply.code(404);
      return { ok: false, code: "not_found" };
    }
    const body = (request.body && typeof request.body === "object" ? request.body : {}) as Record<string, unknown>;
    const v = validateReleasePatch(current, body);
    if (!v.ok) {
      reply.code(v.errors.some((e) => e.code === "invalid_transition" || e.code === "release_revoked") ? 409 : 400);
      return { ok: false, code: "invalid_request", errors: v.errors, message: describeErrors(v.errors) };
    }
    if (v.patch.status === "published" && validation.requirePinnedKey && !pinnedKeyId) {
      reply.code(409);
      return { ok: false, code: "updater_public_key_not_configured" };
    }
    const adminId = (request as { user?: { adminUserId?: string } }).user?.adminUserId ?? null;
    const updated = await store.update(id, v.patch, adminId);
    request.log.info({ releaseId: id, patch: Object.keys(v.patch), adminId }, "POS.UPDATE.1 release changed");
    return { ok: true, persistence: store.persistence, release: updated };
  });
}
