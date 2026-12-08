import React from "react";
import {
  fetchPortalRefunds,
  type PortalCustomer,
  type PortalRefundsResponse,
} from "../portalApi";
import { PORTAL_RECEIPTS_PAGE_SIZE } from "../portal/portalPagination";
import {
  DEFAULT_APPLIED_REFUNDS_PERIOD,
  mapRefundsPeriodToApi,
} from "./refundsPeriod";
import type {
  RefundsClassificationFilter,
  RefundsData,
  RefundsEventTab,
  RefundsPaymentFilter,
  RefundsQueryState,
} from "./types";

export type UsePortalRefundsDataResult = RefundsData & {
  reload: () => void;
  query: RefundsQueryState;
  setQuery: React.Dispatch<React.SetStateAction<RefundsQueryState>>;
  setPage: (page: number) => void;
  selectEvent: (eventId: string | null) => void;
};

export function refundsQueryFingerprint(query: RefundsQueryState): string {
  return JSON.stringify({
    period: query.period,
    eventType: query.eventType,
    refundType: query.refundType,
    paymentMethod: query.paymentMethod,
    originDeviceId: query.originDeviceId,
    search: query.search,
    page: query.page,
  });
}

export function beginRefundsFetchState(
  prev: RefundsData,
  request: { applied: RefundsQueryState["period"]; clearPage: boolean },
): RefundsData {
  return {
    ...prev,
    loading: request.clearPage,
    refreshing: !request.clearPage,
    error: false,
    applied: request.applied,
    page: request.clearPage ? null : prev.page,
  };
}

const emptyPage = (): PortalRefundsResponse => ({
  timezone: "Europe/Berlin",
  period: "today",
  from: null,
  to: null,
  summary: {
    confirmedRefundedGrossMinor: 0,
    confirmedRefundedNetMinor: 0,
    confirmedRefundedVatMinor: 0,
    confirmedRefundEventCount: 0,
    distinctAffectedReceipts: 0,
    fullyRefundedReceipts: 0,
    partiallyRefundedReceipts: 0,
    unpaidCancellationCount: 0,
    unpaidCancellationAvailable: true,
    unpaidCancellationNote: "",
    fullyRefundedCountSemantics: "sale_period_receipt_status",
    refundEventCountSemantics: "event_period",
    payments: {
      cashMinor: 0,
      cardMinor: 0,
      voucherMinor: 0,
      otherMinor: 0,
      unallocatedMinor: 0,
      totalMinor: 0,
    },
    // CURRENCY.INTL.1 — placeholder until the first response: no assumed currency.
    currency: "",
    currencyPrecision: 0,
    posFinancial: null as never,
  },
  events: [],
  pagination: {
    total: 0,
    limit: PORTAL_RECEIPTS_PAGE_SIZE,
    offset: 0,
    page: 1,
    totalPages: 0,
  },
  filterOptions: { devices: [] },
});

export function usePortalRefundsData(
  customer: PortalCustomer,
): UsePortalRefundsDataResult {
  const [query, setQuery] = React.useState<RefundsQueryState>({
    period: DEFAULT_APPLIED_REFUNDS_PERIOD,
    eventType: "all",
    refundType: "all",
    paymentMethod: "all",
    originDeviceId: "",
    search: "",
    page: 1,
  });
  const [data, setData] = React.useState<RefundsData>({
    loading: true,
    error: false,
    refreshing: false,
    applied: DEFAULT_APPLIED_REFUNDS_PERIOD,
    page: null,
    selectedEvent: null,
  });
  const [reloadToken, setReloadToken] = React.useState(0);
  const requestSeq = React.useRef(0);
  const debounceRef = React.useRef<number | null>(null);
  const [debouncedSearch, setDebouncedSearch] = React.useState(query.search);

  React.useEffect(() => {
    if (debounceRef.current != null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      setDebouncedSearch(query.search);
    }, 250);
    return () => {
      if (debounceRef.current != null) window.clearTimeout(debounceRef.current);
    };
  }, [query.search]);

  React.useEffect(() => {
    const seq = ++requestSeq.current;
    const fingerprint = refundsQueryFingerprint({
      ...query,
      search: debouncedSearch,
    });
    void fingerprint;
    const clearPage = true;
    setData((prev) =>
      beginRefundsFetchState(prev, {
        applied: query.period,
        clearPage,
      }),
    );

    const apiPeriod = mapRefundsPeriodToApi(query.period);
    fetchPortalRefunds({
      ...apiPeriod,
      search: debouncedSearch.trim() || undefined,
      eventType: query.eventType === "all" ? undefined : query.eventType,
      refundType: query.refundType === "all" ? undefined : query.refundType,
      paymentMethod:
        query.paymentMethod === "all" ? undefined : query.paymentMethod,
      originDeviceId: query.originDeviceId || undefined,
      page: query.page,
      limit: PORTAL_RECEIPTS_PAGE_SIZE,
    })
      .then((page) => {
        if (seq !== requestSeq.current) return;
        setData((prev) => ({
          ...prev,
          loading: false,
          refreshing: false,
          error: false,
          page,
          selectedEvent: prev.selectedEvent
            ? page.events.find((e) => e.eventId === prev.selectedEvent?.eventId) ||
              null
            : null,
        }));
      })
      .catch(() => {
        if (seq !== requestSeq.current) return;
        setData((prev) => ({
          ...prev,
          loading: false,
          refreshing: false,
          error: true,
          page: prev.page ?? emptyPage(),
        }));
      });
  }, [
    customer.id,
    customer.orgId,
    debouncedSearch,
    query.eventType,
    query.originDeviceId,
    query.page,
    query.paymentMethod,
    query.period,
    query.refundType,
    reloadToken,
  ]);

  const selectEvent = React.useCallback((eventId: string | null) => {
    setData((prev) => ({
      ...prev,
      selectedEvent: eventId
        ? prev.page?.events.find((e) => e.eventId === eventId) || null
        : null,
    }));
  }, []);

  return {
    ...data,
    query,
    setQuery,
    setPage: (page) => setQuery((q) => ({ ...q, page })),
    selectEvent,
    reload: () => setReloadToken((n) => n + 1),
  };
}

export type {
  RefundsEventTab,
  RefundsClassificationFilter,
  RefundsPaymentFilter,
};
