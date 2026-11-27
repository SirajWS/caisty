import { describe, expect, it } from "vitest";

import {
  AVAILABILITY_ALL_DEVICES,
  AVAILABILITY_SELECTED_DEVICES,
  isProductAssignedToDevice,
  parseAvailabilityInput,
  stripAvailabilityWriteFields,
} from "../catalogAvailability.js";

describe("catalog availability", () => {
  it("treats omitted fields as preserve-existing", () => {
    expect(parseAvailabilityInput({})).toEqual({ omitted: true });
  });

  it("defaults new portal products to all devices", () => {
    expect(parseAvailabilityInput({ availabilityMode: AVAILABILITY_ALL_DEVICES })).toEqual({
      omitted: false,
      mode: AVAILABILITY_ALL_DEVICES,
      deviceIds: [],
    });
  });

  it("stores an empty selected-device list as unavailable on every device", () => {
    expect(
      parseAvailabilityInput({
        availabilityMode: AVAILABILITY_SELECTED_DEVICES,
        assignedDeviceIds: [],
      }),
    ).toEqual({
      omitted: false,
      mode: AVAILABILITY_SELECTED_DEVICES,
      deviceIds: [],
    });
    expect(
      isProductAssignedToDevice(AVAILABILITY_SELECTED_DEVICES, [], "33333333-3333-3333-3333-333333333333"),
    ).toBe(false);
  });

  it("assigns only explicit devices in selected mode", () => {
    const web = "11111111-1111-1111-1111-111111111111";
    const desktop = "22222222-2222-2222-2222-222222222222";
    expect(isProductAssignedToDevice(AVAILABILITY_SELECTED_DEVICES, [web], web)).toBe(true);
    expect(isProductAssignedToDevice(AVAILABILITY_SELECTED_DEVICES, [web], desktop)).toBe(false);
    expect(isProductAssignedToDevice(AVAILABILITY_ALL_DEVICES, [], desktop)).toBe(true);
  });

  it("does not treat future devices as assigned in selected mode", () => {
    const future = "99999999-9999-9999-9999-999999999999";
    expect(isProductAssignedToDevice(AVAILABILITY_SELECTED_DEVICES, [], future)).toBe(false);
    expect(isProductAssignedToDevice(AVAILABILITY_ALL_DEVICES, [], future)).toBe(true);
  });

  it("strips availability fields from POS product writes", () => {
    expect(
      stripAvailabilityWriteFields({
        name: "Coffee",
        availabilityMode: AVAILABILITY_ALL_DEVICES,
        assignedDeviceIds: ["11111111-1111-1111-1111-111111111111"],
        deviceIds: [],
        status: "inactive",
      }),
    ).toEqual({ name: "Coffee", status: "inactive" });
  });

  it("rejects an invalid availability mode", () => {
    const parsed = parseAvailabilityInput({ availabilityMode: "everywhere" });
    expect(parsed).toMatchObject({ ok: false, code: "invalid_availability" });
  });
});
