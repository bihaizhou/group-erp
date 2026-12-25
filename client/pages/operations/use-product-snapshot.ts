import { useApiClient } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useReadIdentity } from '#hooks/use-read-identity';
import { useSalesAnalytics } from '../execution/use-sales-analytics.js';
import {
  autoLayout,
  inferProductOutputType,
  uses,
  type Layout,
  type Board,
  type Company,
  type Item,
  type Source,
} from './product-model.js';

export function useProductSnapshot(
  date: string,
  months: 1 | 3 | 6 | 12 = 1,
  salesOnly = false,
) {
  const { t } = useTranslation(),
    api = useApiClient(),
    { identity, ready } = useReadIdentity();
  const chart = months > 1;
  const period = months === 1 ? 3 : months;
  const canRead = useCan({
    resource: { type: 'settings', id: 'operations' },
    action: 'read',
  });
  const canPage = useCan({
    resource: { type: 'page', id: 'operations-overview' },
    action: 'access',
  });
  const withOps = !salesOnly || (canRead.can && canPage.can);
  const board = useQuery({
    enabled: ready && withOps,
    queryKey: ['product-board', date, months, identity],
    placeholderData: undefined,
    retry: false,
    staleTime: 60000,
    queryFn: ({ signal }) =>
      api.request<{ data: Board }>({
        path: 'operations/product-board',
        query: { date, months },
        signal,
      }),
  });
  const data =
    withOps &&
    board.data?.data?.date === date &&
    board.data.data.periods.length === months
      ? board.data.data
      : undefined;
  const wantSales = salesOnly || !!data?.access.sales;
  const sales = useSalesAnalytics(
    '',
    wantSales,
    chart ? period : 3,
    'ordered',
    false,
    '',
    '',
    true,
    date,
  );
  const payload = wantSales ? sales.data?.data : undefined;
  const cards =
    payload && !payload.priceMasked ? (payload.projectCards ?? []) : [];
  const sale = (id: string) => cards.find((c) => c.id === id);
  const catalog = new Map<string, Item>(
    [...(payload?.boardItems ?? []), ...(data?.catalog ?? [])].map((i) => [
      i.id,
      i,
    ]),
  );
  for (const c of cards)
    for (const p of c.products)
      if (!catalog.has(p.id))
        catalog.set(p.id, {
          id: p.id,
          code: p.code,
          name: p.name,
          unit: p.unit,
          active: true,
        });
  const boardTypes = (
    payload as
      | (typeof payload & { boardTypes?: Record<string, string> })
      | undefined
  )?.boardTypes;
  const resolveProductType = (
    companyId: string,
    skuId: string,
    explicit?: string | null,
  ) => {
    if (explicit === 'metal' || explicit === 'sand') return explicit;
    const fromBoard = boardTypes?.[companyId + '/' + skuId];
    if (fromBoard === 'metal' || fromBoard === 'sand') return fromBoard;
    const saleProd = sale(companyId)?.products.find((p) => p.id === skuId) as
      | { outputType?: string | null; name?: string; code?: string }
      | undefined;
    if (saleProd?.outputType === 'metal' || saleProd?.outputType === 'sand')
      return saleProd.outputType;
    const item = catalog.get(skuId);
    return inferProductOutputType(
      item?.name ?? saleProd?.name,
      item?.code ?? saleProd?.code,
    );
  };
  const companies: Company[] = withOps
    ? (data?.companies ?? [])
        .filter((c) => !salesOnly || !!sale(c.id))
        .map((c) => ({
          ...c,
          shortName: c.shortName || sale(c.id)?.shortName,
          products: c.products.map((p) => ({
            ...p,
            type: resolveProductType(c.id, p.id, p.type),
            symbol: payload?.boardLinks?.[c.id + '/' + p.id] ?? null,
          })),
        }))
    : cards.map((c) => ({
        id: c.id,
        name: c.name,
        shortName: c.shortName,
        code: c.code,
        products: (payload?.boards?.[c.id]?.layout?.products ?? [])
          .filter((p) => p.visible)
          .map((p) => ({
            id: p.id,
            stock: null,
            day: null,
            series: [],
            type: resolveProductType(c.id, p.id),
            symbol: payload?.boardLinks?.[c.id + '/' + p.id] ?? null,
          })),
        layout: payload?.boards?.[c.id]?.layout ?? null,
        version: payload?.boards?.[c.id]?.version ?? 0,
      }));
  const disallowed: Source[] = [];
  if (!data?.access.production)
    disallowed.push('day', 'output', 'processed', 'rate', 'perTon');
  if (!data?.access.stock) disallowed.push('stock');
  if (!wantSales || payload?.priceMasked)
    disallowed.push('price', 'qty', 'amount', 'futures', 'perTon');
  const symbolFor = (c: Company, id: string) =>
    sale(c.id)?.products.find((p) => p.id === id)?.symbol ??
    c.products.find((p) => p.id === id)?.symbol;

  const layouts = new Map(
    companies.map((c) => [
      c.id,
      c.layout ?? autoLayout(c, sale(c.id), t, catalog),
    ]),
  );
  const metricsFor = (layout: Layout) =>
    layout.metrics.filter((m) => m.visible && !uses(m, disallowed));
  const symbols = new Set<string>();
  for (const c of companies) {
    const layout = layouts.get(c.id)!;
    if (!metricsFor(layout).some((m) => uses(m, ['futures']))) continue;
    for (const p of layout.products) {
      const symbol = p.visible && symbolFor(c, p.id);
      if (symbol) symbols.add(symbol);
    }
  }
  const keys = [...symbols];
  const rates = useQueries({
    queries: keys.map((symbol) => ({
      queryKey: ['moduleDashboard', 'sales', 'quotes', symbol, identity],
      retry: false,
      staleTime: 300000,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.request<{
          data: { quotes: { monthly: Record<string, number> } | null };
        }>({ path: 'sales/futures/quotes', query: { symbol }, signal }),
    })),
  });
  const quotes = new Map(
    keys.map((s, i) => [s, rates[i].data?.data.quotes?.monthly ?? {}]),
  );

  const current = date.slice(0, 7);
  const failed = (withOps && board.isError) || (!withOps && sales.isError);
  const pending = (withOps && !data) || (!withOps && sales.isPending);
  return {
    companies,
    layouts,
    metricsFor,
    sale,
    symbolFor,
    catalog,
    quotes,
    keys,
    rates,
    current,
    failed,
    pending,
    retry: () => void (withOps ? board : sales).refetch(),
    data,
    sales,
    payload,
    wantSales,
  };
}
