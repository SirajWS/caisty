// apps/cloud-api/src/db/seedAdminUsers.ts
// SEED.ADMIN.PASSWORD.1 — creates missing admin accounts; existing accounts are never changed.
// Usage: npm run db:seed:admin -- --password-file <path>   (or CAISTY_ADMIN_SEED_PASSWORD_FILE=<path>)
// The password is read from the file and never printed. See seedAdminUsersCore.ts.
import { db } from "./client.js";
import { adminUsers, adminPermissions } from "./schema/index.js";
import { hashPassword } from "../lib/passwords.js";
import {
  describeSeedError,
  readSeedPassword,
  resolvePasswordFile,
  seedAdminUsers,
  type AdminSeedStore,
} from "./seedAdminUsersCore.js";

const store: AdminSeedStore = {
  async insertAdminIfMissing(input) {
    const rows = await db
      .insert(adminUsers)
      .values({ ...input, isActive: true })
      .onConflictDoNothing({ target: adminUsers.email })
      .returning({ id: adminUsers.id });
    return rows[0]?.id ?? null;
  },
  async insertPermissionsIfMissing(adminUserId, permissions) {
    await db
      .insert(adminPermissions)
      .values({ adminUserId, ...permissions })
      .onConflictDoNothing({ target: adminPermissions.adminUserId });
  },
};

async function main() {
  const password = await readSeedPassword(resolvePasswordFile(process.argv.slice(2), process.env));
  console.log("Seeding admin users…");
  await seedAdminUsers({ store, password, hashPassword, log: (line) => console.log(line) });
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(`Admin seed failed: ${describeSeedError(err)}`);
    process.exit(1);
  });
