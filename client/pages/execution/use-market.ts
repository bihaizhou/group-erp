import { useQuery } from '@tanstack/react-query';
import { ApiClientError, useApiClient } from '@nocobase/app-client';
import { useReadIdentity } from '#hooks/use-read-identity';
export type Product = {
  id: string;
  name: string;
  code: string;
  unit: string;
  active: boolean;
  kind: 'sand' | 'metal' | 'unknown';
  quantity: string;
  reserved: string;
  available: string;
  baseUnitId?: string;
  publishable?: string;
  offered?: string;
};
export type Warehouse = {
  id: string;
  name: string;
  used: string | null;
  capacity: string;
  unit: string;
  unitId: string;
  physicalUnitId: string;
  remaining: string | null;
  percent: number | null;
  warning: string;
  mixed: boolean;
  warnPercent: number;
  version: number;
  products: Product[];
};
export type Lot = {
  id: string;
  goodsId: string;
  warehouseId: string;
  skuId: string;
  product: string;
  quantity: string;
  unit: string;
  state: string;
  issue: string;
  method: string;
  close: string;
  owner: boolean;
  order?: { id: string; code: string };
  snapshot: null | {
    decision?: string;
    status: string;
    deadline?: number;
    price?: string;
    commentId?: string;
    buyer?: string;
    inviteOpen?: boolean;
  };
};
export type Board = {
  warehouses: Warehouse[];
  units: { id: string; name: string }[];
  visible: boolean;
  connected: boolean;
  lots: Lot[];
};
export const path = 'sales/market';
export function useMarket(subjectId: string, enabled = true) {
  const api = useApiClient();
  const { ready, identity } = useReadIdentity();
  return useQuery({
    queryKey: ['execution', path, { subjectId }, identity],
    enabled: ready && enabled && !!subjectId,
    retry: false,
    refetchInterval: 30000,
    queryFn: async ({ signal }) =>
      (
        await api.request<{ data: Board }>({
          path,
          query: { subjectId },
          signal,
        })
      ).data,
  });
}

type StockRow = Pick<
  Warehouse,
  | 'id'
  | 'name'
  | 'unit'
  | 'used'
  | 'capacity'
  | 'remaining'
  | 'percent'
  | 'warning'
  | 'mixed'
> & {
  subjectId: string;
  company: string;
  products: Pick<Product, 'id' | 'name' | 'code' | 'unit' | 'quantity'>[];
};
export const isAlert = (warehouse: Pick<Warehouse, 'warning'>) =>
  ['near', 'full', 'over'].includes(warehouse.warning);
export const stockDenied = (error: unknown) =>
  error instanceof ApiClientError && [401, 403].includes(error.status);
export function useProjectStock(enabled: boolean) {
  const api = useApiClient(),
    { identity, ready } = useReadIdentity();
  return useQuery<StockRow[]>({
    queryKey: ['execution', path + '/inventory', identity],
    enabled: enabled && ready,
    retry: false,
    refetchInterval: (q) => (stockDenied(q.state.error) ? false : 30000),
    queryFn: async ({ signal }) =>
      (
        await api.request<{ data: StockRow[] }>({
          path: path + '/inventory',
          signal,
        })
      ).data,
  });
}
export function scrollToStockSection(id: string) {
  const target = document.getElementById(id);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView?.({ block: 'start' });
}

export function selectStockProduct(
  params: URLSearchParams,
  warehouseId: string,
  skuId: string,
) {
  if (params.get('skuId') !== skuId) params.delete('customerId');
  if (params.get('dealProduct') !== warehouseId + ':' + skuId)
    params.delete('lotId');
  params.delete('priceSku');
  params.set('skuId', skuId);
  params.set('dealProduct', warehouseId + ':' + skuId);
}
