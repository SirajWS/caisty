// DB.TEST.SAFETY.1 — vitest setup file: before any live PostgreSQL test file
// runs, every configured database must declare itself disposable (see
// pgTestTarget.ts). Without CAISTY_PG_INTEGRATION=1 this is a no-op.
import { assertDisposablePgTargets, DISPOSABLE_DB_QUERY } from "./pgTestTarget.js";

if (process.env.CAISTY_PG_INTEGRATION === "1") {
  const { default: postgres } = await import("postgres");
  await assertDisposablePgTargets(process.env, async (url) => {
    const client = postgres(url, { max: 1, connect_timeout: 8, onnotice: () => {} });
    try {
      const [row] = await client.unsafe<{ db: string; disposable: boolean }[]>(DISPOSABLE_DB_QUERY);
      return { db: row.db, disposable: row.disposable === true };
    } finally {
      await client.end({ timeout: 2 }).catch(() => undefined);
    }
  });
}
