import { describe, expect, it } from "vitest";

import { parseCatalogListPayload } from "./portalProductApi";
import { createSubmitGuard } from "./submitGuard";
import { portalAr, portalDe, portalEn, portalFr } from "../translations/portal";

describe("portal catalog API payload", () => {
  it("requires ok:true and an array before treating the catalog as loaded", () => {
    expect(parseCatalogListPayload({ ok: true, products: [] }, "products")).toEqual({
      ok: true,
      products: [],
      categories: [],
    });
    expect(parseCatalogListPayload({ ok: false, products: [] }, "products").ok).toBe(false);
    expect(parseCatalogListPayload({ ok: true }, "products").ok).toBe(false);
    expect(
      parseCatalogListPayload(
        { ok: false, message: "Failed to load products.", products: [] },
        "products",
      ).ok,
    ).toBe(false);
  });

  it("maps category conflict payloads", () => {
    const parsed = parseCatalogListPayload(
      { ok: false, code: "CATEGORY_NAME_CONFLICT", message: "A category with this name already exists." },
      "categories",
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.code).toBe("CATEGORY_NAME_CONFLICT");
  });
});

describe("product submit guard", () => {
  it("prevents overlapping submissions", async () => {
    const guard = createSubmitGuard();
    let started = 0;
    let finished = 0;
    const slow = () =>
      new Promise<string>((resolve) => {
        started += 1;
        setTimeout(() => {
          finished += 1;
          resolve("ok");
        }, 20);
      });
    const first = guard.run(slow);
    const second = await guard.run(slow);
    expect(second).toBeNull();
    expect(await first).toBe("ok");
    expect(started).toBe(1);
    expect(finished).toBe(1);
  });
});

describe("portal products navigation i18n", () => {
  it("exposes Products in all portal languages", () => {
    expect(portalEn.layout.navProducts).toBe("Products");
    expect(portalDe.layout.navProducts).toBe("Produkte");
    expect(portalFr.layout.navProducts).toBe("Produits");
    expect(portalAr.layout.navProducts).toBe("المنتجات");
    expect(portalEn.products.title).toBe("Products");
  });

  it("keeps the Products route under protected portal navigation copy", () => {
    expect(portalEn.layout.navProducts).toBe(portalEn.products.title);
  });

  it("describes Cloud sync and explicit import of existing POS catalogs", () => {
    expect(portalEn.products.subtitle).toMatch(/automatically/i);
    expect(portalEn.products.subtitle).toMatch(/explicit import/i);
    expect(portalDe.products.subtitle).toMatch(/automatisch/i);
    expect(portalDe.products.subtitle).toMatch(/ausdrücklichen Import/i);
    expect(portalFr.products.subtitle).toMatch(/automatiquement/i);
    expect(portalFr.products.subtitle).toMatch(/import explicite/i);
    expect(portalAr.products.subtitle).toMatch(/تلقائي/);
    expect(portalAr.products.subtitle).toMatch(/استيرادًا صريحًا/);
  });

  it("exposes product image upload and new-category copy in all languages", () => {
    expect(portalEn.products.formImageChoose).toBeTruthy();
    expect(portalDe.products.formNewCategory).toBe("Neue Kategorie");
    expect(portalFr.products.formActive).toBe("Actif");
    expect(portalAr.products.formDescriptionToggle).toMatch(/اختياري/);
    expect(portalEn.products.formImageHint).not.toMatch(/not available/i);
  });

  it("exposes product deletion and quick availability copy in all portal languages", () => {
    expect(portalEn.products.deleteConfirm).toBe("Delete");
    expect(portalDe.products.deleteTitle).toMatch(/löschen/i);
    expect(portalFr.products.deleteNotice).toMatch(/reçus/i);
    expect(portalAr.products.delete).toBe("حذف");
    expect(portalEn.products.deleteDescription).toMatch(/every cash register/i);
    expect(portalEn.products.deleteNotice).toMatch(/receipts remain unchanged/i);
    expect(portalDe.products.errorDevicesUnavailable).toMatch(/Kassen/);
    expect(portalFr.products.toastAvailabilityUpdated).toMatch(/Disponibilité/);
    expect(portalAr.products.errorProductDeleted).toMatch(/حذف/);
  });

  it("exposes product availability copy in all portal languages", () => {
    expect(portalEn.products.formAvailabilityAll).toMatch(/All cash registers/i);
    expect(portalDe.products.formAvailabilitySelected).toMatch(/Ausgewählte Kassen/);
    expect(portalFr.products.colAvailability).toBe("Disponibilité");
    expect(portalAr.products.availabilityNone).toMatch(/لا أجهزة/);
    expect(portalEn.products.availabilityHint).toMatch(/empty selection/i);
  });
});
