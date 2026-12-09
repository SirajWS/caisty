// TAX.1 VAT policy — READ-ONLY transition readiness report (docs/TAX1-ORG-TRANSITION-PLAN.md).
// Lists organizations by financial class (version2 / legacy / legacy_blocked), their legacy-VAT
// receipt counts and what blocks or needs attention before the per-organization switch.
//
// Never writes: the session is opened with default_transaction_read_only=on and the report runs
// inside BEGIN READ ONLY; any write would fail. Prints JSON (organization ids and names, counts;
// no credentials). Usage (from apps/cloud-api, DATABASE_URL in the environment, never printed):
//   node node_modules/tsx/dist/cli.mjs scripts/tax1-transition-readiness.mts > readiness.json
// Run it only against an isolated copy or, after approval, read-only against staging/production.
import postgres from "postgres";
import { PgDialect } from "drizzle-orm/pg-core";

import { loadTax1TransitionReadiness } from "../src/lib/tax1TransitionReadiness.js";

const dialect = new PgDialect();

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const client = postgres(url, {
  max: 1,
  onnotice: () => {},
  connection: { application_name: "caisty-tax1-readiness", default_transaction_read_only: "on" },
});
try {
  const report = await client.begin("read only", async (tx) =>
    loadTax1TransitionReadiness(async (q) => {
      const { sql: text, params } = dialect.sqlToQuery(q);
      return tx.unsafe(text, params as never[]);
    }),
  );
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} finally {
  await client.end({ timeout: 5 });
}
