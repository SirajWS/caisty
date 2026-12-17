import { describe, expect, it } from "vitest";

import { readStoredAuth, TOKEN_KEY, USER_KEY } from "./storedAuth";

function memoryStorage(init: Record<string, string> = {}) {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    removeItem: (k: string) => {
      data.delete(k);
    },
  };
}

const USER = { id: "u1", email: "a@example.test", name: "A", role: "superadmin" as const };

describe("readStoredAuth (BUG-06 admin session survives F5)", () => {
  it("restores token and user synchronously from storage", () => {
    const s = memoryStorage({ [TOKEN_KEY]: "t", [USER_KEY]: JSON.stringify(USER) });
    expect(readStoredAuth(s)).toEqual({ token: "t", user: USER });
  });

  it("is signed out when nothing is stored", () => {
    expect(readStoredAuth(memoryStorage())).toEqual({ token: null, user: null });
    expect(readStoredAuth(null)).toEqual({ token: null, user: null });
  });

  it("clears a corrupt stored user", () => {
    const s = memoryStorage({ [TOKEN_KEY]: "t", [USER_KEY]: "{not json" });
    expect(readStoredAuth(s)).toEqual({ token: null, user: null });
    expect(s.data.size).toBe(0);
  });
});
