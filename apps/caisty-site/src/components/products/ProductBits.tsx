/**
 * CLOUD.01 — small shared pieces for the product marketing pages.
 */
import type { ReactNode } from "react";
import type { ProductAvailability } from "../../config/products";
import type { ProductPagesCopy } from "../../lib/translations/productPages";

export function ProductStatusBadge({
  availability,
  copy,
  testId,
}: {
  availability: ProductAvailability;
  copy: ProductPagesCopy["status"];
  testId?: string;
}) {
  const label =
    availability === "available" ? copy.available : availability === "preparing" ? copy.preparing : copy.soon;
  return (
    <span className={`pp-status pp-status--${availability}`} data-testid={testId}>
      {label}
    </span>
  );
}

/** Marketing page wrapper: shared theme class + background tokens. */
export function MarketingPage({
  className,
  isLight,
  children,
}: {
  className: string;
  isLight: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`${className} marketing-site ${isLight ? "" : "marketing-site--dark"}`}
      style={{ background: "var(--mkt-bg)", color: "var(--mkt-text)" }}
    >
      {children}
    </div>
  );
}
