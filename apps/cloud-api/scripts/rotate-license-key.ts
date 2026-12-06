// SECURITY.SECRETS.1c — rotate one license key in place (staging operations tool).
//
// Usage (inside the API container, runs as the API's runtime role):
//   npx tsx scripts/rotate-license-key.ts --license <license-id> --reason <text> --confirm \
//     [--post-check http://127.0.0.1:3333] \
//     | grep '^CAISTY_LICENSE_KEY_' >> <restricted file outside the repository>
//
// Output contract:
//   - stdout: exactly one line `CAISTY_LICENSE_KEY_<license-id>=<new key>` on success.
//     Pipe it straight into an access-restricted file; never display it.
//   - stderr: status JSON without any key value (license id, rotation id, checks).
// The old key is held in memory only for the post-checks and is never written.

import { sql } from "drizzle-orm";

import { db } from "../src/db/client.js";
import { authenticatePosDevice } from "../src/lib/posDeviceAuth.js";
import { rotateLicenseKey } from "../src/lib/licenseKeyRotation.js";
import { sanitizeText } from "../src/lib/logSanitizer.js";

type Args = { license?: string; reason?: string; confirm: boolean; postCheck?: string; actor: string };

function parseArgs(argv: string[]): Args {
  const args: Args = { confirm: false, actor: "ops:rotate-license-key" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--license") args.license = argv[++i];
    else if (a === "--reason") args.reason = argv[++i];
    else if (a === "--post-check") args.postCheck = argv[++i];
    else if (a === "--actor") args.actor = argv[++i];
    else if (a === "--confirm") args.confirm = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

const status = (o: Record<string, unknown>) => process.stderr.write(`${JSON.stringify(o)}\n`);

async function rows<T>(q: ReturnType<typeof sql>) {
  return (await db.execute(q)) as unknown as T[];
}

async function postCheck(base: string, licenseId: string, oldKey: string, newKey: string) {
  const checks: Record<string, unknown> = {};
  const [k] = await rows<{ old_rows: number; new_rows: number; new_id_matches: boolean }>(sql`
    SELECT (SELECT count(*)::int FROM licenses WHERE key = ${oldKey}) AS old_rows,
           (SELECT count(*)::int FROM licenses WHERE key = ${newKey}) AS new_rows,
           EXISTS (SELECT 1 FROM licenses WHERE key = ${newKey} AND id = ${licenseId}) AS new_id_matches`);
  checks.db = k;

  const [device] = await rows<{ id: string }>(sql`
    SELECT id FROM devices WHERE license_id = ${licenseId} AND status = 'active' ORDER BY created_at LIMIT 1`);
  if (!device) {
    checks.device = "no active device bound — device checks skipped";
    return checks;
  }
  const oldAuth = await authenticatePosDevice({ deviceId: device.id, licenseKey: oldKey });
  const newAuth = await authenticatePosDevice({ deviceId: device.id, licenseKey: newKey });
  checks.deviceAuth = {
    old: oldAuth.ok ? "accepted" : ("error" in oldAuth ? oldAuth.error : oldAuth.code),
    new: newAuth.ok ? "accepted" : ("error" in newAuth ? newAuth.error : newAuth.code),
    sameDevice: newAuth.ok ? newAuth.context.deviceId === device.id : false,
  };

  const verify = async (key: string) => {
    const res = await fetch(`${base}/licenses/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key, deviceId: device.id }),
    });
    const body = (await res.json().catch(() => null)) as Record<string, any> | null;
    return {
      status: res.status,
      ok: body?.ok === true,
      reason: body?.reason ?? null,
      sameDevice: body?.device?.id ? String(body.device.id) === device.id : null,
    };
  };
  // Deliberately no /pos/config probe: GET /pos/config assigns a station code to an
  // active device that has none (first-start behaviour), i.e. it writes. Every POS
  // route authenticates through authenticatePosDevice, which is checked above.

  checks.http = {
    verifyOld: await verify(oldKey),
    verifyNew: await verify(newKey),
  };
  return checks;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.license || !args.reason) throw new Error("--license and --reason are required");
  if (!args.confirm) throw new Error("Refusing to rotate without --confirm");

  const [who] = await rows<{ u: string }>(sql`select current_user as u`);
  const devicesBefore = await rows<{ id: string; station_code: string | null; status: string }>(sql`
    SELECT id, station_code, status FROM devices WHERE license_id = ${args.license} ORDER BY id`);
  const [deviceTotalBefore] = await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM devices`);

  const result = await rotateLicenseKey({
    licenseId: args.license,
    reason: args.reason,
    actor: args.actor,
    reference: "SECURITY.SECRETS.1c",
  });
  if (!result.ok) {
    status({ ok: false, licenseId: args.license, code: result.code, dbUser: who?.u });
    process.exitCode = 1;
    return;
  }

  // The only place the new key leaves this process.
  process.stdout.write(`CAISTY_LICENSE_KEY_${result.licenseId}=${result.newKey}\n`);

  const devicesAfter = await rows<{ id: string; station_code: string | null; status: string }>(sql`
    SELECT id, station_code, status FROM devices WHERE license_id = ${args.license} ORDER BY id`);
  const [deviceTotalAfter] = await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM devices`);

  const summary: Record<string, unknown> = {
    ok: true,
    dbUser: who?.u,
    licenseId: result.licenseId,
    rotationId: result.rotationId,
    devicesBound: result.devicesBound,
    sessionsRevoked: result.sessionsRevoked,
    deviceAssociationsUnchanged: JSON.stringify(devicesBefore) === JSON.stringify(devicesAfter),
    deviceTotal: { before: deviceTotalBefore?.n, after: deviceTotalAfter?.n },
  };
  if (args.postCheck) {
    summary.postCheck = await postCheck(args.postCheck, result.licenseId, result.previousKey, result.newKey);
  }
  status(summary);
}

main()
  .catch((err) => {
    // DB errors can echo values (e.g. unique-violation details): sanitize before printing.
    status({ ok: false, error: sanitizeText(err instanceof Error ? err.message : String(err)) });
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 50));
