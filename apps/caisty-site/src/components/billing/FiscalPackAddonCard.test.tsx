import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { portalDe } from "../../lib/translations/portal/de";
import { portalEn } from "../../lib/translations/portal/en";
import { FiscalPackAddonCard } from "./FiscalPackAddonCard";

const render = (c: typeof portalEn.billing.center) =>
  renderToStaticMarkup(
    <FiscalPackAddonCard
      title={c.addonsTitle}
      packTitle={c.fiscalPackTitle}
      description={c.fiscalPackDescription}
      badge={c.addonComingSoon}
    />,
  );

describe("F-06 Fiscal Pack add-on card", () => {
  it("shows 'Coming soon' and nothing to buy: no price, no button, no link, no input", () => {
    const html = render(portalEn.billing.center);
    expect(html).toContain("Fiscal Pack");
    expect(html).toContain("Coming soon");
    expect(html).not.toMatch(/<button|<a |<input|<select/);
    expect(html).not.toMatch(/[€$]|\d+[.,]\d{2}/);
  });

  it("German wording", () => {
    const html = render(portalDe.billing.center);
    expect(html).toContain("Fiskal-Paket");
    expect(html).toContain("Demnächst");
  });
});
