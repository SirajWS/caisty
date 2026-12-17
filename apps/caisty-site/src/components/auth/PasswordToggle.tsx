/** UI.10 — presentation-only show/hide control for password inputs (no auth logic). */
import { Eye, EyeOff } from "lucide-react";
import type { ReactNode } from "react";
import { uiCopy } from "../../lib/uiCopy";

export function PasswordField({
  shown,
  onToggle,
  language,
  children,
}: {
  shown: boolean;
  onToggle: () => void;
  language: string;
  children: ReactNode;
}) {
  const label = uiCopy(shown ? "hidePassword" : "showPassword", language);
  return (
    <div className="cs-password-field">
      {children}
      <button
        type="button"
        className="cs-password-toggle"
        onClick={onToggle}
        aria-label={label}
        aria-pressed={shown}
        title={label}
      >
        {shown ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
      </button>
    </div>
  );
}
