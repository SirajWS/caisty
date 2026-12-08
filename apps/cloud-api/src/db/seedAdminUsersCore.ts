/**
 * SEED.ADMIN.PASSWORD.1 — admin seed without plaintext password output.
 *
 * - The initial password is never in the source, never on the command line
 *   and never printed: it is read from a file (`--password-file <path>` or
 *   CAISTY_ADMIN_SEED_PASSWORD_FILE) that the operator creates and deletes.
 * - Existing admin accounts are preserved: their password, name, role,
 *   status and permissions are never changed. Only missing accounts are
 *   created (and get their default permissions).
 * - Logs and errors contain e-mails / roles / counts only — never the
 *   password, its hash or query parameters.
 */
import { readFile } from "node:fs/promises";

export const ADMIN_SEED_PASSWORD_MIN_LENGTH = 12;
export const ADMIN_SEED_PASSWORD_FILE_ENV = "CAISTY_ADMIN_SEED_PASSWORD_FILE";

export type SeedAdminRole = "superadmin" | "admin" | "support";

export type SeedAdminAccount = {
  email: string;
  name: string;
  role: SeedAdminRole;
  permissions?: {
    canManageCustomers: boolean;
    canManageSubscriptions: boolean;
    canManageInvoices: boolean;
    canAccessTechnicalSettings: boolean;
  };
};

/** Default accounts (superadmin permissions are enforced in middleware, not in the DB). */
export const SEED_ADMIN_ACCOUNTS: SeedAdminAccount[] = [
  { email: "siraj@caisty.com", name: "Siraj Bettaieb", role: "superadmin" },
  {
    email: "admin@caisty.com",
    name: "Admin User",
    role: "admin",
    permissions: { canManageCustomers: true, canManageSubscriptions: true, canManageInvoices: true, canAccessTechnicalSettings: false },
  },
  {
    email: "support@caisty.com",
    name: "Support User",
    role: "support",
    permissions: { canManageCustomers: true, canManageSubscriptions: false, canManageInvoices: false, canAccessTechnicalSettings: false },
  },
];

export class AdminSeedError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = "AdminSeedError";
  }
}

/** Path from `--password-file <path>` / `--password-file=<path>` or the env variable. Refuses `--password`. */
export function resolvePasswordFile(argv: string[], env: Record<string, string | undefined>): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--password" || arg.startsWith("--password=")) {
      throw new AdminSeedError(
        "password_argument_refused",
        "Passwords are not accepted on the command line. Use --password-file <path>.",
      );
    }
    if (arg === "--password-file") {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) return next;
    }
    if (arg.startsWith("--password-file=")) return arg.slice("--password-file=".length);
  }
  const fromEnv = env[ADMIN_SEED_PASSWORD_FILE_ENV];
  if (fromEnv) return fromEnv;
  throw new AdminSeedError(
    "password_file_required",
    `No initial password file. Use --password-file <path> or ${ADMIN_SEED_PASSWORD_FILE_ENV}.`,
  );
}

/** Read and validate the initial password (first line, trimmed). Messages never include the content. */
export async function readSeedPassword(
  path: string,
  read: (p: string) => Promise<string> = (p) => readFile(p, "utf8"),
): Promise<string> {
  let raw: string;
  try {
    raw = await read(path);
  } catch {
    throw new AdminSeedError("password_file_unreadable", "The password file could not be read.");
  }
  const password = raw.split(/\r?\n/)[0]?.trim() ?? "";
  if (password.length < ADMIN_SEED_PASSWORD_MIN_LENGTH) {
    throw new AdminSeedError(
      "password_too_short",
      `The initial password must have at least ${ADMIN_SEED_PASSWORD_MIN_LENGTH} characters.`,
    );
  }
  return password;
}

export type AdminSeedStore = {
  /** Insert the account only if the e-mail does not exist; returns the new id, or null when it existed. */
  insertAdminIfMissing(input: { email: string; name: string; role: SeedAdminRole; passwordHash: string }): Promise<string | null>;
  /** Insert default permissions only if none exist for the user. */
  insertPermissionsIfMissing(adminUserId: string, permissions: NonNullable<SeedAdminAccount["permissions"]>): Promise<void>;
};

export type AdminSeedResult = { created: string[]; preserved: string[] };

export async function seedAdminUsers(deps: {
  store: AdminSeedStore;
  password: string;
  hashPassword: (plain: string) => Promise<string>;
  log: (line: string) => void;
  accounts?: SeedAdminAccount[];
}): Promise<AdminSeedResult> {
  const { store, password, hashPassword, log, accounts = SEED_ADMIN_ACCOUNTS } = deps;
  const passwordHash = await hashPassword(password);
  const result: AdminSeedResult = { created: [], preserved: [] };
  for (const account of accounts) {
    const id = await store.insertAdminIfMissing({
      email: account.email,
      name: account.name,
      role: account.role,
      passwordHash,
    });
    if (id) {
      if (account.permissions) await store.insertPermissionsIfMissing(id, account.permissions);
      result.created.push(account.email);
      log(`Created ${account.role}: ${account.email}`);
    } else {
      result.preserved.push(account.email);
      log(`Exists (unchanged): ${account.email}`);
    }
  }
  log(`Admin seed finished: ${result.created.length} created, ${result.preserved.length} unchanged.`);
  if (result.created.length) {
    log("New accounts use the password from the password file. Delete that file now and change the password after the first sign-in.");
  }
  return result;
}

/** Safe one-line error description: code / name only — never messages that could echo query parameters. */
export function describeSeedError(err: unknown): string {
  if (err instanceof AdminSeedError) return `${err.code}: ${err.message}`;
  const e = err as { code?: unknown; name?: unknown } | null;
  const code = e && typeof e.code === "string" ? e.code : "";
  const name = e && typeof e.name === "string" ? e.name : "Error";
  return code ? `${name} (${code})` : name;
}
