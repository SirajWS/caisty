import React from "react";
import type {
  PortalCorrectionDocumentSummary,
  PortalCorrectionReceiptDocument,
} from "../portalApi";
import {
  fetchAllPortalReceiptCorrections,
  loadCorrectionDocument,
} from "./correctionDocuments";

export type PortalReceiptCorrectionsState = {
  loading: boolean;
  error: boolean;
  totalCount: number;
  corrections: PortalCorrectionDocumentSummary[];
  detail: PortalCorrectionReceiptDocument | null;
  detailId: string | null;
  detailLoading: boolean;
  detailError: boolean;
  reload: () => void;
  openDetail: (eventId: string) => Promise<PortalCorrectionReceiptDocument | null>;
  closeDetail: () => void;
};

export function usePortalReceiptCorrections(
  receiptId: string | null,
): PortalReceiptCorrectionsState {
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [totalCount, setTotalCount] = React.useState(0);
  const [corrections, setCorrections] = React.useState<
    PortalCorrectionDocumentSummary[]
  >([]);
  const [detail, setDetail] = React.useState<PortalCorrectionReceiptDocument | null>(
    null,
  );
  const [detailId, setDetailId] = React.useState<string | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [detailError, setDetailError] = React.useState(false);
  const [tick, setTick] = React.useState(0);

  const reload = React.useCallback(() => {
    setTick((value) => value + 1);
  }, []);

  React.useEffect(() => {
    if (!receiptId) {
      setLoading(false);
      setError(false);
      setTotalCount(0);
      setCorrections([]);
      setDetail(null);
      setDetailId(null);
      setDetailLoading(false);
      setDetailError(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(false);
    void fetchAllPortalReceiptCorrections(receiptId)
      .then((page) => {
        if (cancelled) return;
        setCorrections(page.corrections);
        setTotalCount(page.totalCount);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setCorrections([]);
        setTotalCount(0);
        setError(true);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [receiptId, tick]);

  const openDetail = React.useCallback(
    async (eventId: string) => {
      if (!receiptId) return null;
      setDetailId(eventId);
      setDetailLoading(true);
      setDetailError(false);
      try {
        const document = await loadCorrectionDocument(receiptId, eventId);
        setDetail(document);
        setDetailLoading(false);
        return document;
      } catch {
        setDetail(null);
        setDetailError(true);
        setDetailLoading(false);
        return null;
      }
    },
    [receiptId],
  );

  const closeDetail = React.useCallback(() => {
    setDetail(null);
    setDetailId(null);
    setDetailLoading(false);
    setDetailError(false);
  }, []);

  return {
    loading,
    error,
    totalCount,
    corrections,
    detail,
    detailId,
    detailLoading,
    detailError,
    reload,
    openDetail,
    closeDetail,
  };
}
