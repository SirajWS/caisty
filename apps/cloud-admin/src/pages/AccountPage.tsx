// ADMIN.AUTH.SECURITY.1 — My Account: change the signed-in admin's password.
// A successful change revokes every session (this one included) server-side,
// so the page ends the local session and returns to the login page.
import { useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import { apiPost, endAdminSession } from "../lib/api";
import { useAuth } from "../auth/AuthContext";

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

type ChangePasswordResponse = { ok: boolean; error?: string };

export function validateNewPassword(newPassword: string, confirmation: string): string | null {
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return `New password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (newPassword.length > MAX_PASSWORD_LENGTH) {
    return `New password must be at most ${MAX_PASSWORD_LENGTH} characters.`;
  }
  if (newPassword !== confirmation) return "New passwords do not match.";
  return null;
}

export default function AccountPage() {
  const { user } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!currentPassword) {
      setError("Current password is required.");
      return;
    }
    const invalid = validateNewPassword(newPassword, confirmation);
    if (invalid) {
      setError(invalid);
      return;
    }
    setLoading(true);
    try {
      const res = await apiPost<
        { currentPassword: string; newPassword: string },
        ChangePasswordResponse
      >("/admin/auth/change-password", { currentPassword, newPassword });
      if (!res.ok) {
        setError(res.error || "Password could not be changed.");
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmation("");
      endAdminSession("password-changed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password could not be changed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <h1 className="login-title">My Account</h1>
        <p className="login-subtitle" style={{ marginBottom: 16 }}>
          {user?.email} · {user?.role}
        </p>
        <h2 style={{ fontSize: 16, marginBottom: 8 }}>Change password</h2>
        <p className="ds-muted" style={{ fontSize: 13, marginBottom: 16 }}>
          After the change, all sessions of this account are signed out, including this one.
        </p>
        <form className="login-form" onSubmit={handleSubmit} autoComplete="off">
          <label className="ds-form-field">
            Current password
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              className="ds-input login-input"
            />
          </label>
          <label className="ds-form-field">
            New password ({MIN_PASSWORD_LENGTH}–{MAX_PASSWORD_LENGTH} characters)
            <input
              type="password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              maxLength={MAX_PASSWORD_LENGTH}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              className="ds-input login-input"
            />
          </label>
          <label className="ds-form-field">
            Confirm new password
            <input
              type="password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              maxLength={MAX_PASSWORD_LENGTH}
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
              autoComplete="new-password"
              className="ds-input login-input"
            />
          </label>
          {error ? <div className="login-error" role="alert">{error}</div> : null}
          <button type="submit" className="login-button" disabled={loading}>
            {loading ? "Saving…" : "Change password"}
          </button>
          <div style={{ textAlign: "center", marginTop: 8 }}>
            <Link to="/" className="login-link">← Back</Link>
          </div>
        </form>
      </div>
    </div>
  );
}
