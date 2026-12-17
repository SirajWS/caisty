import { useState } from "react";
import type { FormEvent } from "react";
import { useLocation, useNavigate, Link } from "react-router-dom";
import { adminLogin } from "../lib/api";
import { useAuth } from "../auth/AuthContext";
import type { AuthUser } from "../auth/AuthContext";
import { Eye, EyeOff, Moon, Sun } from "lucide-react";
import { useTheme } from "../theme/ThemeContext";
import { Button } from "../components/ui";
import { demoLoginEmail } from "../lib/demoLogin";
const ADMIN_MARK_LIGHT_SRC = "/brand/caisty-symbol-square.svg";
const ADMIN_MARK_DARK_SRC = "/brand/caisty-symbol-square.svg";

type LoginResponse = {
  token: string;
  user: AuthUser;
  ok?: boolean;
  error?: string;
};

export default function LoginPage() {
  const { setAuth } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const demoEmail = demoLoginEmail(import.meta.env);
  const sessionReason = new URLSearchParams(location.search).get("session");
  const sessionNotice =
    sessionReason === "password-changed"
      ? "Password changed. All sessions were signed out — please sign in with your new password."
      : sessionReason === "expired"
        ? "Your session has expired or was revoked. Please sign in again."
        : null;

  const from = (location.state as { from?: { pathname?: string } })?.from?.pathname || "/";

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = (await adminLogin(email, password)) as LoginResponse;

      if (!res.token || !res.user) {
        // UI.10: a response without token/user and without an error (e.g. a frontend-only
        // preview mock) must not look like a silent failure.
        setError(res.error || "Sign-in failed: the server did not return a session. Check that the Admin app is connected to the correct API.");
        return;
      }

      setAuth(res.token, res.user);
      navigate(from, { replace: true });
    } catch (err: unknown) {
      console.error(err);
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <button
        type="button"
        className="login-theme-toggle"
        onClick={toggleTheme}
        aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
        title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
        data-testid="admin-login-theme-toggle"
      >
        {theme === "dark" ? <Sun size={20} strokeWidth={1.5} aria-hidden /> : <Moon size={20} strokeWidth={1.5} aria-hidden />}
      </button>
      <div className="login-card">
        <div className="login-brand" aria-label="Caisty Admin">
          <span className="login-logo-mark-slot brand-mark-slot">
            <img
              src={ADMIN_MARK_LIGHT_SRC}
              alt=""
              className="login-logo-mark brand-mark brand-mark--light"
              width={64}
              height={64}
              decoding="async"
            />
            <img
              src={ADMIN_MARK_DARK_SRC}
              alt=""
              className="login-logo-mark brand-mark brand-mark--dark"
              width={64}
              height={64}
              decoding="async"
              aria-hidden="true"
            />
          </span>
          <div className="login-brand-wordmark" aria-hidden="true">
            <span className="login-brand-main">Caisty</span>
            <span className="login-brand-sub">Admin</span>
          </div>
          <p className="login-subtitle">Sign in with your admin account</p>
        </div>

        <form className="login-form" onSubmit={handleSubmit}>
          <div className="ds-form-field">
            <label htmlFor="admin-login-email">Email</label>
            <input
              id="admin-login-email"
              type="email"
              className="ds-input login-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
          </div>

          <div className="ds-form-field">
            <label htmlFor="admin-login-password">Password</label>
            <div className="login-input-wrap">
              <input
                id="admin-login-password"
                type={showPassword ? "text" : "password"}
                className="ds-input login-input login-input--password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="login-password-toggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
              >
                {showPassword ? (
                  <EyeOff size={18} aria-hidden />
                ) : (
                  <Eye size={18} aria-hidden />
                )}
              </button>
            </div>
          </div>

          {sessionNotice && !error ? <div className="ds-muted" role="status">{sessionNotice}</div> : null}
          {error ? (
            <div className="login-error" role="alert">
              {error}
            </div>
          ) : null}

          <button type="submit" className="login-button" disabled={loading}>
            {loading ? "Signing in…" : "Sign in"}
          </button>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginTop: 4,
            }}
          >
            <Link to="/forgot-password" className="login-link">
              Forgot password?
            </Link>

            {demoEmail ? (
              <Button
                variant="secondary"
                type="button"
                onClick={() => {
                  setEmail(demoEmail);
                }}
                style={{ fontSize: 11, padding: "4px 8px" }}
              >
                Demo e-mail
              </Button>
            ) : null}
          </div>
        </form>
      </div>
    </div>
  );
}
