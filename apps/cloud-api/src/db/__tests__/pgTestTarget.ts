/**
 * DB.TEST.SAFETY.1 — live PostgreSQL tests (CAISTY_PG_INTEGRATION=1) write and
 * delete fixture rows. They may only run against a database that declares
 * itself disposable, at database level:
 *
 *   ALTER DATABASE <db> SET caisty.disposable_test_db = 'on';
 *
 * This is an explicit setting of the target database (owner / superuser only),
 * not a hostname heuristic, and a URL or session option cannot fake it: only
 * the database-level entry in pg_db_role_setting counts. Staging and
 * production never carry it. Migration 055 uses the same declaration to allow
 * fixture cleanup of receipts and payments.
 */
export const DISPOSABLE_DB_SETTING = "caisty.disposable_test_db=on";

export const DISPOSABLE_DB_QUERY = `
  SELECT current_database() AS db,
         EXISTS (
           SELECT 1 FROM pg_db_role_setting s
           JOIN pg_database d ON d.oid = s.setdatabase
           WHERE d.datname = current_database()
             AND s.setrole = 0
             AND '${DISPOSABLE_DB_SETTING}' = ANY (s.setconfig)
         ) AS disposable`;

export type DisposableProbe = (url: string) => Promise<{ db: string; disposable: boolean }>;

/** Throws unless every configured test database URL targets a declared disposable database. */
export async function assertDisposablePgTargets(
  env: Record<string, string | undefined>,
  probe: DisposableProbe,
): Promise<void> {
  if (env.CAISTY_PG_INTEGRATION !== "1") return;
  const urls = (["DATABASE_URL", "FIXTURE_DATABASE_URL"] as const)
    .map((key) => [key, env[key]] as const)
    .filter((entry): entry is readonly [typeof entry[0], string] => Boolean(entry[1]));
  if (urls.length === 0) {
    throw new Error("PG_TEST_TARGET_GUARD: CAISTY_PG_INTEGRATION=1 requires DATABASE_URL");
  }
  for (const [key, url] of urls) {
    let result: { db: string; disposable: boolean };
    try {
      result = await probe(url);
    } catch (err) {
      throw new Error(
        `PG_TEST_TARGET_GUARD: ${key} could not be checked (${err instanceof Error ? err.message.split("\n")[0] : "unknown error"})`,
      );
    }
    if (result.disposable !== true) {
      throw new Error(
        `PG_TEST_TARGET_GUARD: ${key} database "${result.db}" is not declared disposable ` +
          `(ALTER DATABASE ... SET caisty.disposable_test_db = 'on'); refusing to run live PostgreSQL tests`,
      );
    }
  }
}
