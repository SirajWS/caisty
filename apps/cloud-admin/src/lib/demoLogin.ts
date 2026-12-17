// QA-019 (FIX.03A) — the Admin login "Demo e-mail" helper exists only for a
// local developer who opts in: a dev build AND VITE_ADMIN_DEMO_EMAIL set. QA,
// staging and production never show it, and no address lives in the source.
export function demoLoginEmail(env: { DEV?: boolean; VITE_ADMIN_DEMO_EMAIL?: string }): string | null {
  if (env.DEV !== true) return null;
  const email = env.VITE_ADMIN_DEMO_EMAIL?.trim();
  return email ? email : null;
}
