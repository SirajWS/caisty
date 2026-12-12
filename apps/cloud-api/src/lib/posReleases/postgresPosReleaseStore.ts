import type { Sql } from "postgres";
import type { PosRelease } from "./posReleaseModel.js";
import type { PosReleaseStore } from "./posReleaseStore.js";

type ReleaseRow = Omit<PosRelease, "pubDate" | "createdAt" | "updatedAt"> & {
  pubDate: Date;
  createdAt: Date;
  updatedAt: Date;
};

function release(row: ReleaseRow): PosRelease {
  return { ...row, pubDate: row.pubDate.toISOString(), createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

export function createPostgresPosReleaseStore(sql: Sql): PosReleaseStore {
  const columns = sql`id, version, platform, channel, status, artifact_url AS "artifactUrl",
    file_name AS "fileName", size_bytes::integer AS "sizeBytes", sha256, signature,
    signature_key_id AS "signatureKeyId", notes, minimum_os AS "minimumOs",
    minimum_updatable_version AS "minimumUpdatableVersion", pub_date AS "pubDate",
    created_at AS "createdAt", updated_at AS "updatedAt",
    created_by_admin_id AS "createdByAdminId", updated_by_admin_id AS "updatedByAdminId"`;

  return {
    persistence: "database",
    async list() {
      return (await sql<ReleaseRow[]>`SELECT ${columns} FROM pos_releases`).map(release);
    },
    async get(id) {
      const [row] = await sql<ReleaseRow[]>`SELECT ${columns} FROM pos_releases WHERE id = ${id}`;
      return row ? release(row) : null;
    },
    async create(input, adminId) {
      const [row] = await sql<ReleaseRow[]>`INSERT INTO pos_releases
        (version, platform, channel, status, artifact_url, file_name, size_bytes, sha256,
         signature, signature_key_id, notes, minimum_os, minimum_updatable_version, pub_date,
         created_by_admin_id, updated_by_admin_id)
        VALUES (${input.version}, ${input.platform}, ${input.channel}, ${input.status},
          ${input.artifactUrl}, ${input.fileName}, ${input.sizeBytes}, ${input.sha256},
          ${input.signature}, ${input.signatureKeyId}, ${input.notes}, ${input.minimumOs},
          ${input.minimumUpdatableVersion}, ${input.pubDate}, ${adminId}, ${adminId})
        ON CONFLICT (platform, version) DO NOTHING RETURNING ${columns}`;
      return row ? { ok: true, release: release(row) } : { ok: false, code: "duplicate_version" };
    },
    async update(id, patch, adminId, expectedStatus) {
      const [row] = await sql<ReleaseRow[]>`UPDATE pos_releases SET
        channel = COALESCE(${patch.channel ?? null}, channel),
        status = COALESCE(${patch.status ?? null}, status),
        notes = COALESCE(${patch.notes ?? null}, notes),
        minimum_os = COALESCE(${patch.minimumOs ?? null}, minimum_os),
        minimum_updatable_version = ${patch.minimumUpdatableVersion === undefined
          ? sql`minimum_updatable_version` : patch.minimumUpdatableVersion},
        updated_by_admin_id = ${adminId}
        WHERE id = ${id} AND status = ${expectedStatus}
        RETURNING ${columns}`;
      return row ? release(row) : null;
    },
  };
}
