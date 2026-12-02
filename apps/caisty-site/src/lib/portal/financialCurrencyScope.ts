export type FinancialCurrencySummary = {
  financialCurrency?: string | null;
  currency?: string | null;
  mixedCurrency?: boolean;
  excludedTransactionCount?: number;
  hasCurrencyInconsistencies?: boolean;
  paymentSummary?: { currency?: string | null };
  posFinancial?: {
    exclusions: {
      foreignCurrency: number;
      missingCurrency: number;
      unsupportedCurrency: number;
      invalidFinancial: number;
      inconsistentCurrency: number;
    };
  } | null;
};

export function financialCurrencyScope(summary?: FinancialCurrencySummary | null) {
  const financialCurrency = (
    summary?.financialCurrency ||
    summary?.currency ||
    summary?.paymentSummary?.currency ||
    ""
  )
    .trim()
    .toUpperCase();
  const exclusions = summary?.posFinancial?.exclusions;
  const excludedTransactionCount = exclusions
    ? exclusions.foreignCurrency +
      exclusions.missingCurrency +
      exclusions.unsupportedCurrency +
      exclusions.invalidFinancial +
      exclusions.inconsistentCurrency
    : summary?.excludedTransactionCount ?? 0;
  return {
    financialCurrency,
    showMoney: financialCurrency.length > 0,
    showExclusionBanner:
      excludedTransactionCount > 0 ||
      Boolean(summary?.hasCurrencyInconsistencies),
    excludedTransactionCount,
    hasCurrencyInconsistencies: Boolean(summary?.hasCurrencyInconsistencies),
    exclusions,
  };
}

export function formatTemplate(
  template: string,
  values: Record<string, string | number>,
): string {
  let result = template;
  for (const [key, value] of Object.entries(values)) {
    result = result.replaceAll(`{{${key}}}`, String(value));
  }
  return result;
}

export function formatCurrencyExclusionBanner(input: {
  summary?: FinancialCurrencySummary | null;
  warning: string;
  inconsistencyWarning?: string;
  detailed?: {
    foreign: string;
    missing: string;
    unsupported: string;
    invalid: string;
    inconsistent: string;
  };
}): string | null {
  const scope = financialCurrencyScope(input.summary);
  if (!scope.showExclusionBanner) return null;
  if (input.detailed && scope.exclusions) {
    const parts: string[] = [];
    const push = (count: number, template: string) => {
      if (count > 0) parts.push(formatTemplate(template, { count }));
    };
    push(scope.exclusions.foreignCurrency, input.detailed.foreign);
    push(scope.exclusions.missingCurrency, input.detailed.missing);
    push(scope.exclusions.unsupportedCurrency, input.detailed.unsupported);
    push(scope.exclusions.invalidFinancial, input.detailed.invalid);
    push(scope.exclusions.inconsistentCurrency, input.detailed.inconsistent);
    if (parts.length) return parts.join(" ");
  }
  const warning = formatTemplate(input.warning, {
    currency: scope.financialCurrency,
    count: scope.excludedTransactionCount,
  });
  if (scope.hasCurrencyInconsistencies && input.inconsistencyWarning) {
    return `${warning} ${input.inconsistencyWarning}`;
  }
  return warning;
}
