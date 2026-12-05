#!/usr/bin/env node
// SECURITY.SECRETS.1 — secret scan for tracked (or staged) files.
//
//   node scripts/secret-scan.mjs            scan every tracked file in the working tree
//   node scripts/secret-scan.mjs --staged   scan the staged content (use as a pre-commit check)
//
// Prints only "file:line rule" — never the matched value. Exit code 1 when anything
// is found. Obvious placeholders (CHANGE_ME…, <…>, ${…}, empty, example/dummy/test
// markers) are allowed. A deliberate exception can be marked on the same line with
// "secret-scan: allow" (use sparingly, explain why in the line or commit).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const staged = process.argv.includes("--staged");
const git = (args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

const SKIP = [
  /(^|\/)node_modules\//, /(^|\/)pnpm-lock\.yaml$/, /(^|\/)package-lock\.json$/,
  /\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|woff2?|ttf|eot|mp4|dump|exe|dll)$/i,
  /^apps\/cloud-api\/src\/lib\/employees\/employees\//,
];

const PLACEHOLDER = /^(|change[_-]?me.*|<[^>]*>|\$\{[^}]*\}|\$[A-Z_]+|x{3,}|\*{3,}|\.{3}|(your|my|dein|deine|ihr|ihre)[_-].*|.*(example|placeholder|dummy|sample|redacted|fake).*|test[_-]?.*|dev[_-]?placeholder.*|null|undefined|true|false|\d{1,6})$/i;

const CODE_FILE = /\.(c|m)?(t|j)sx?$/;

const RULES = [
  { id: "private-key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { id: "stripe-key", re: /\b(sk|rk)_(live|test)_[A-Za-z0-9]{12,}/ },
  { id: "stripe-webhook-secret", re: /\bwhsec_[A-Za-z0-9]{16,}/ },
  { id: "google-oauth-secret", re: /\bGOCSPX-[A-Za-z0-9_-]{20,}/ },
  { id: "aws-access-key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: "github-token", re: /\bgh[pousr]_[A-Za-z0-9]{30,}/ },
  { id: "scram-verifier", re: /SCRAM-SHA-256\$\d+:[A-Za-z0-9+/=]{16,}\$/ },
  {
    // postgres://user:<password>@host — the password must be a placeholder.
    id: "db-url-password",
    re: /postgres(?:ql)?:\/\/[^:/\s'"`]+:([^@\s'"`]+)@/g,
    value: (m) => m[1],
  },
  {
    // KEY=value / KEY: value for secret-like names (env files, compose, docs, code literals).
    id: "secret-assignment",
    re: /\b([A-Z][A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|API_KEY|PRIVATE_KEY|CLIENT_SECRET))\b["']?\s*[:=]\s*["'`]?([^"'`\s,;)]*)/g,
    value: (m) => m[2],
  },
];

function files() {
  const out = staged
    ? git(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"])
    : git(["ls-files", "-z"]);
  return out.split("\0").filter(Boolean).filter((f) => !SKIP.some((re) => re.test(f)));
}

function content(file) {
  try {
    return staged ? git(["show", `:${file}`]) : readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

const findings = [];
for (const file of files()) {
  const text = content(file);
  if (text == null || text.includes("\u0000")) continue;
  text.split(/\r?\n/).forEach((line, i) => {
    if (line.includes("secret-scan: allow")) return;
    for (const rule of RULES) {
      if (!rule.value) {
        if (rule.re.test(line)) findings.push(`${file}:${i + 1} ${rule.id}`);
        continue;
      }
      rule.re.lastIndex = 0;
      for (const m of line.matchAll(rule.re)) {
        const v = (rule.value(m) ?? "").trim();
        if (PLACEHOLDER.test(v)) continue;
        // A password inside a connection URL is always literal. Elsewhere, references to
        // other variables or code expressions are not secrets — but only in code files,
        // where an unquoted identifier is a reference. In env/YAML/Markdown it is a value.
        if (rule.id !== "db-url-password") {
          if (/^(process\.env|env\.|ENV\.|import\.meta|\$\{)/.test(v)) continue;
          const quoted = /[:=]\s*["'`]/.test(m[0]);
          if (CODE_FILE.test(file) && !quoted && /^[A-Za-z_$][A-Za-z0-9_$]*(\.|\(|$)/.test(v)) continue;
        }
        findings.push(`${file}:${i + 1} ${rule.id}`);
      }
    }
  });
}

if (findings.length) {
  console.error(`secret-scan: ${findings.length} possible secret(s) (values not shown):`);
  for (const f of [...new Set(findings)]) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`secret-scan: OK (${staged ? "staged" : "tracked"} files, no literal secrets found)`);
