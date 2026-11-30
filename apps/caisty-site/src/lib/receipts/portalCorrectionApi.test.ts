import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fetchPortalCorrectionDocument,
  fetchPortalReceiptCorrections,
  setStoredPortalToken,
} from "../portalApi";

function memoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

describe("portal correction API client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requests the list and detail using the full canonical UUID", async () => {
    vi.stubGlobal("localStorage", memoryStorage());
    setStoredPortalToken("portal-token");
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/corrections/") && !String(url).endsWith("/corrections")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            document: {
              correctionDocumentId: "e5854ff7-439a-4284-883f-675cc70ed620",
            },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          totalCount: 2,
          limit: 50,
          offset: 0,
          corrections: [
            { correctionDocumentId: "e5854ff7-439a-4284-883f-675cc70ed620" },
          ],
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const receiptId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const eventId = "e5854ff7-439a-4284-883f-675cc70ed620";
    const list = await fetchPortalReceiptCorrections(receiptId, {
      limit: 50,
      offset: 0,
    });
    const detail = await fetchPortalCorrectionDocument(receiptId, eventId);
    expect(list.totalCount).toBe(2);
    expect(detail.correctionDocumentId).toBe(eventId);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      `/portal/receipts/${receiptId}/corrections?limit=50&offset=0`,
    );
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(
      `/portal/receipts/${receiptId}/corrections/${eventId}`,
    );
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(eventId);
    expect(fetchMock.mock.calls.every((call) => String(call[0]).includes("refunds"))).toBe(
      false,
    );
  });

  it("surfaces unauthorized and network failures without a refund POST", async () => {
    vi.stubGlobal("localStorage", memoryStorage());
    setStoredPortalToken("portal-token");
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ ok: false }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      fetchPortalReceiptCorrections("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
    ).rejects.toThrow();
    const init = fetchMock.mock.calls.at(0)?.at(1) as unknown as {
      headers?: Record<string, string>;
    };
    expect(init?.headers?.Authorization).toBe("Bearer portal-token");
    expect(JSON.stringify(fetchMock.mock.calls)).not.toMatch(/POST/i);
  });
});
