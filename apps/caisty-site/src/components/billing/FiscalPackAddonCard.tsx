// F-06 (FIX.03A) — Fiscal Pack add-on, announced only: Core 1.0 has no
// fiscalisation. "Coming soon" badge, no price, nothing selectable, no
// checkout or cart.
export function FiscalPackAddonCard({
  title,
  packTitle,
  description,
  badge,
}: {
  title: string;
  packTitle: string;
  description: string;
  badge: string;
}) {
  return (
    <section className="dashboard-panel" data-testid="billing-fiscal-pack-addon" aria-disabled="true">
      <h2 className="dashboard-panel-title">{title}</h2>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{packTitle}</span>
        <span className="rounded-full border px-2 py-0.5 text-xs opacity-80" data-testid="billing-fiscal-pack-badge">
          {badge}
        </span>
      </div>
      <p className="dashboard-muted mt-1 text-sm">{description}</p>
    </section>
  );
}
