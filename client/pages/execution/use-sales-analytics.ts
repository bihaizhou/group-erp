import { useApiClient } from '@nocobase/app-client';
import { hashKey, useQuery } from '@tanstack/react-query';
import { useReadIdentity } from '#hooks/use-read-identity';

export interface ProjectMetrics {
  orderCount: number;
  amount: number | null;
  avgUnitPrice: number | null;
  quantities: { unit: string; value: number }[];
}
export interface SalesProject extends ProjectMetrics {
  id: string;
  code: string;
  name: string;
  shortName?: string;
  products: {
    id: string;
    name: string;
    code: string;
    unit: string;
    symbol: string | null;
    trend: {
      month: string;
      price: number | null;
      avg: number | null;
      amount: number | null;
      qty: number | null;
      pricedQty?: number | null;
      perTon: number | null;
    }[];
  }[];
  monthly: (ProjectMetrics & { month: string })[];
}

interface SalesAnalyticsResponse {
  boardItems?: import('../operations/product-model.js').Item[];
  boardLinks?: Record<string, string>;
  boards?: Record<
    string,
    {
      version: number;
      layout: import('../operations/product-model.js').Layout | null;
    }
  >;
  projectCards: SalesProject[];
  months: number;
  scope: 'company' | 'group';
  subjectId: string | null;
  metricMode: 'ordered' | 'shipped';
  priceMasked: boolean;
  canCompareAllCompanies: boolean;
  selectedSku: {
    id: string;
    code: string;
    name: string;
    unitName: string;
  } | null;
  skuOptions: {
    id: string;
    code: string;
    name: string;
    specification: string;
    unitName: string;
    totalQty: number;
    orderCount: number;
  }[];
  customerOptions: {
    id: string;
    name: string;
    orderCount: number;
  }[];
  summary: {
    totalQty: number;
    prevPeriodQty: number;
    qtyChangePct: number | null;
    totalAmount: number | null;
    prevPeriodAmount: number | null;
    amountChangePct: number | null;
    avgUnitPrice: number | null;
    prevAvgUnitPrice: number | null;
    priceChangePct: number | null;
    minUnitPrice: number | null;
    maxUnitPrice: number | null;
    orderCount: number;
    groupAvgUnitPrice: number | null;
    vsGroupPricePct: number | null;
    unitName: string;
  };
  monthlyTrend: {
    month: string;
    quantity: number;
    amount: number | null;
    avgUnitPrice: number | null;
    minUnitPrice: number | null;
    maxUnitPrice: number | null;
    orderCount: number;
    groupAvgUnitPrice: number | null;
  }[];
  companyComparison: {
    subjectId: string;
    companyName: string;
    isCurrentCompany: boolean;
    canDrillDown: boolean;
    orderCount: number;
    quantity: number;
    amount: number | null;
    avgUnitPrice: number | null;
    minUnitPrice: number | null;
    maxUnitPrice: number | null;
    vsGroupPriceDiff: number | null;
    vsGroupPricePct: number | null;
    shareOfGroupQtyPct: number;
  }[];
  skuBreakdown: {
    skuId: string;
    skuCode: string;
    skuName: string;
    unitName: string;
    quantity: number;
    amount: number | null;
    avgUnitPrice: number | null;
    groupAvgUnitPrice: number | null;
    vsGroupPricePct: number | null;
    orderCount: number;
    latestUnitPrice: number | null;
    priceTrendPct: number | null;
  }[];
}

export function useSalesAnalytics(
  subjectId: string,
  enabled: boolean,
  months: 3 | 6 | 12 = 6,
  metricMode: 'ordered' | 'shipped' = 'ordered',
  groupMode = false,
  skuId = '',
  customerId = '',
  cardsOnly = false,
  boardDate?: string,
) {
  const api = useApiClient();
  const { identity, ready } = useReadIdentity();
  return useQuery<{ data: SalesAnalyticsResponse }>({
    // Only the project directory is common across companies. The detail
    // panel must never display the previous company's data during a switch.
    placeholderData:
      cardsOnly && !boardDate
        ? (previous, query) =>
            query && hashKey([query.queryKey.at(-1)]) === hashKey([identity])
              ? previous
              : undefined
        : undefined,
    retry: false,
    staleTime: 60_000,
    enabled: ready && enabled && (cardsOnly || Boolean(subjectId)),
    queryKey: [
      'moduleDashboard',
      'sales',
      'price-volume-analytics',
      subjectId,
      groupMode ? 'group' : 'company',
      months,
      metricMode,
      skuId,
      customerId,
      ...(boardDate ? [boardDate] : []),
      identity,
    ],
    queryFn: ({ signal }) =>
      api.request<{ data: SalesAnalyticsResponse }>({
        path: 'sales/analytics',
        query: {
          ...(boardDate ? { boardDate } : {}),
          ...(subjectId ? { subjectId } : {}),
          scope: groupMode ? 'group' : 'company',
          months,
          metricMode,
          ...(skuId ? { skuId } : {}),
          ...(customerId ? { customerId } : {}),
        },
        signal,
      }),
  });
}
