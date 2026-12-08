// apps/cloud-admin/src/pages/ForgotPasswordPage.tsx
import { useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import { apiPost } from "../lib/api";

type ForgotPasswordResponse = {
  ok: boolean;
  message?: string;
  error?: string;
};

function LoginBrand({ subtitle }: { subtitle: string }) {
  return (
    <div className="login-brand">
      <div className="login-brand-row">
        <div className="admin-logo-mark" aria-hidden>
          C
        </div>
        <div className="login-brand-wordmark">
          <span className="login-brand-main">Caisty</span>
          <span className="login-brand-sub">Admin</span>
        </div>
      </div>
      <p className="login-subtitle">{subtitle}</p>
    </div>
  );
}

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await apiPost<{ email: string }, ForgotPasswordResponse>(
        "/admin/auth/forgot-password",
        { email },
      );

      if (!res.ok) {
        setError(res.error || "Failed to request reset link.");
        return;
      }

      // ADMIN.AUTH.SECURITY.1: the reset link is delivered by e-mail only.
      setSuccess(true);
    } catch (err: any) {
      setError(err.message || "Failed to request reset link.");
    } finally {
      setLoading(false);
    }
  }

  if (success) {
    return (
      <div className="login-page">
        <div className="login-card" style={{ textAlign: "center" }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>✅</div>
          <h1 className="login-title">Email sent</h1>
          <p className="login-subtitle" style={{ marginBottom: 24 }}>
            If an account exists for this email, we sent a link to reset your
            password.
          </p>

          <Link to="/login" className="login-link">
            ← Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <LoginBrand subtitle="Reset your password" />

        <p
          className="ds-muted"
          style={{ marginBottom: 24, textAlign: "center", fontSize: 14 }}
        >
          Enter your email address and we will send you a link to reset your
          password.
        </p>

        <form className="login-form" onSubmit={handleSubmit}>
          <label className="ds-form-field">
            Email
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              className="ds-input login-input"
            />
          </label>

          {error ? <div className="login-error">{error}</div> : null}

          <button type="submit" className="login-button" disabled={loading}>
            {loading ? "Sending…" : "Request reset link"}
          </button>

          <div style={{ textAlign: "center", marginTop: 8 }}>
            <Link to="/login" className="login-link">
              ← Back to sign in
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
