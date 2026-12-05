# Local secret files (SECURITY.SECRETS.1)

Real credentials live **outside the repository**, by default in `../caisty-secrets/`
(override with `CAISTY_SECRETS_DIR`). `docker-compose.yml` reads them through `env_file`,
and the API container never mounts that folder or the repository root.

| File (in `caisty-secrets/`) | Used by | Contents |
|---|---|---|
| `postgres.env` | `postgres` service (first init only) | `POSTGRES_PASSWORD` |
| `cloud-api.runtime.env` | `cloud-api` service | `DATABASE_URL` (restricted role `caisty_app`), `JWT_SECRET` |
| `postgres-superuser.env` | operator only (emergency, test fixtures) | superuser URLs — never given to the API |
| `dbrole1.env` | operator only | `caisty_app` / `caisty_migrator` passwords, `MIGRATION_DATABASE_URL` |

Copy the `*.example` files from this folder, fill in real values, keep the folder readable by
your user only, and never commit it (`caisty-secrets/` and `secrets/` are gitignored).
Run `pnpm secrets:scan` (or `node scripts/secret-scan.mjs --staged` before a commit).

## Secret scanner — known limitations

`scripts/secret-scan.mjs` is a pattern check, not a guarantee:

- It scans only **tracked** files (or the **staged** content with `--staged`). Untracked
  scratch scripts and the git **history** are not scanned.
- It finds known token formats (private keys, Stripe, Google OAuth, AWS, GitHub, SCRAM
  verifiers), passwords inside `postgres://` URLs, and values assigned to secret-named keys
  (`…PASSWORD`, `…SECRET`, `…TOKEN`, `…API_KEY`, …). A secret in free prose (for example
  "Passwort: `…`"), under a neutral name, or a bare high-entropy string is **not** detected.
- Values that look like placeholders are allowed (`CHANGE_ME…`, `<…>`, `${…}`, words such as
  example/placeholder/dummy, prefixes like `your-`/`dein-`/`test-`). A real secret shaped like
  that would be missed.
- In code files, an unquoted identifier after `KEY =` is treated as a variable reference.
- Lines marked `secret-scan: allow`, binaries, lockfiles, `node_modules` and the untracked
  nested `apps/cloud-api/src/lib/employees/employees/` copy are skipped.
- It is not enforced automatically: no git hook or CI step runs it yet.
