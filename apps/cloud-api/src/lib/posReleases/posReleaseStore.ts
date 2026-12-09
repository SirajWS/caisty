/**
 * POS.UPDATE.1 — release metadata storage.
 *
 * PERSISTENCE IS BLOCKED on a migration (proposed SQL: docs/WAVE1-C-PROPOSED-MIGRATION.sql,
 * number to be allocated by Group D). Until then the Cloud runs an in-memory store,
 * optionally seeded at start-up from a JSON file named by POS_RELEASES_SEED_FILE.
 * Admin changes are lost on restart; every admin response says so (`persistence: "memory"`).
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  validateNewRelease,
  type NewReleaseInput,
  type PosRelease,
  type ReleasePatch,
  type ReleaseValidationOptions,
} from "./posReleaseModel.js";

export type PosReleaseStore = {
  readonly persistence: "memory" | "database";
  list(): Promise<PosRelease[]>;
  get(id: string): Promise<PosRelease | null>;
  /** Fails with "duplicate_version" when (platform, version) already exists. */
  create(input: NewReleaseInput, adminId: string | null): Promise<{ ok: true; release: PosRelease } | { ok: false; code: "duplicate_version" }>;
  update(id: string, patch: ReleasePatch, adminId: string | null): Promise<PosRelease | null>;
};

export function createMemoryPosReleaseStore(seed: PosRelease[] = [], now: () => Date = () => new Date()): PosReleaseStore {
  const rows = new Map<string, PosRelease>();
  for (const r of seed) rows.set(r.id, { ...r });

  return {
    persistence: "memory",
    async list() {
      return [...rows.values()].map((r) => ({ ...r }));
    },
    async get(id) {
      const r = rows.get(id);
      return r ? { ...r } : null;
    },
    async create(input, adminId) {
      for (const r of rows.values()) {
        if (r.platform === input.platform && r.version === input.version) return { ok: false, code: "duplicate_version" };
      }
      const ts = now().toISOString();
      const release: PosRelease = {
        ...input,
        id: randomUUID(),
        createdAt: ts,
        updatedAt: ts,
        createdByAdminId: adminId,
        updatedByAdminId: adminId,
      };
      rows.set(release.id, release);
      return { ok: true, release: { ...release } };
    },
    async update(id, patch, adminId) {
      const r = rows.get(id);
      if (!r) return null;
      const next: PosRelease = { ...r, ...patch, updatedAt: now().toISOString(), updatedByAdminId: adminId };
      rows.set(id, next);
      return { ...next };
    },
  };
}

/**
 * Seed entries use the same validation as the admin API. Invalid entries are
 * skipped (and reported), never served.
 */
export function loadPosReleaseSeed(
  json: unknown,
  opts: ReleaseValidationOptions = {},
): { releases: PosRelease[]; rejected: number } {
  const list = Array.isArray(json) ? json : [];
  const releases: PosRelease[] = [];
  let rejected = 0;
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== "object") {
      rejected += 1;
      continue;
    }
    const v = validateNewRelease(item as Record<string, unknown>, opts);
    const key = v.ok ? `${v.value.platform}@${v.value.version}` : "";
    if (!v.ok || seen.has(key)) {
      rejected += 1;
      continue;
    }
    seen.add(key);
    const ts = v.value.pubDate;
    releases.push({ ...v.value, id: randomUUID(), createdAt: ts, updatedAt: ts, createdByAdminId: null, updatedByAdminId: null });
  }
  return { releases, rejected };
}

export function readPosReleaseSeedFile(path: string | undefined, opts: ReleaseValidationOptions = {}) {
  if (!path) return { releases: [] as PosRelease[], rejected: 0, error: null as string | null };
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return { ...loadPosReleaseSeed(parsed, opts), error: null };
  } catch {
    return { releases: [] as PosRelease[], rejected: 0, error: "seed_unreadable" };
  }
}
