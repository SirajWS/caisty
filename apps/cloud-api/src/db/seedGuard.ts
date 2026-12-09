// DB.TEST.SAFETY.1 - the demo seed (src/db/seed.ts) deletes every invoice,
// subscription, device, customer, user and organization before inserting its
// fixtures. It may therefore only run against a database that declares itself
// disposable at database level (same mechanism as the live PostgreSQL tests):
//
//   ALTER DATABASE <db> SET caisty.disposable_test_db = 'on';
//
// Authorized admin provisioning is NOT a seed concern: use `pnpm db:seed:admin`
// (src/db/seedAdminUsers.ts), which only inserts/updates admin users and
// deletes nothing.
import {
  assertDisposablePgTargets,
  DISPOSABLE_DB_QUERY,
  type DisposableProbe,
} from "./__tests__/pgTestTarget.js";

export async function assertSeedTargetDisposable(
  env: Record<string, string | undefined>,
  probe: DisposableProbe,
): Promise<void> {
  try {
    await assertDisposablePgTargets(
      { CAISTY_PG_INTEGRATION: "1", DATABASE_URL: env.DATABASE_URL },
      probe,
    );
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `SEED_GUARD: db:seed deletes all organizations, users, customers, devices, subscriptions and invoices ` +
        `and only runs against a database declared disposable. ${detail}. ` +
        `For authorized admin provisioning use "pnpm db:seed:admin" (non-destructive).`,
    );
  }
}

export const defaultDisposableProbe: DisposableProbe = async (url) => {
  const { default: postgres } = await import("postgres");
  const client = postgres(url, { max: 1, connect_timeout: 8, onnotice: () => {} });
  try {
    const [row] = await client.unsafe<{ db: string; disposable: boolean }[]>(DISPOSABLE_DB_QUERY);
    return { db: row.db, disposable: row.disposable === true };
  } finally {
    await client.end({ timeout: 2 }).catch(() => undefined);
  }
};
