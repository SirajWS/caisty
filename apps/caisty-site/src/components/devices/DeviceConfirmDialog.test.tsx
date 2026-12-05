import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-dom")>()),
  createPortal: (node: unknown) => node,
}));

// SSR render: the portal target only needs to exist.
vi.stubGlobal("document", { body: {} });

import { DeviceConfirmDialog } from "./DeviceConfirmDialog";

const render = (theme?: "light" | "dark") =>
  renderToStaticMarkup(
    <DeviceConfirmDialog
      open
      title="Deactivate khalil?"
      description="khalil can no longer sign in."
      cancelLabel="Cancel"
      confirmLabel="Deactivate"
      variant="destructive"
      theme={theme}
      onCancel={() => {}}
      onConfirm={() => {}}
    />,
  );

describe("DeviceConfirmDialog theme (EMP.PORTAL.2)", () => {
  it("renders the dark variant when the page is dark", () => {
    expect(render("dark")).toContain('class="devices-release-dialog devices-confirm-dialog is-dark"');
  });

  it("keeps the original light look by default and in light mode", () => {
    expect(render()).toContain('class="devices-release-dialog devices-confirm-dialog"');
    expect(render("light")).toContain('class="devices-release-dialog devices-confirm-dialog"');
  });
});
