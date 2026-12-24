import { useReadIdentity } from '#hooks/use-read-identity';
import { useApiClient } from '@nocobase/app-client';
import { useQuery } from '@tanstack/react-query';

type Mapping = {
  skuId: string;
  code: string;
  name: string;
  symbol: string | null;
  version: number;
};
export type Config = { symbols: string[]; mappings: Mapping[] };
type Quotes = { monthly: Record<string, number>; lastDate: string };

export function useSalesFutures(
  subjectId: string,
  skuId: string,
  enabled: boolean,
) {
  const api = useApiClient();
  const { identity, ready } = useReadIdentity();
  const config = useQuery({
    queryKey: ['moduleDashboard', 'sales', 'futures', subjectId, identity],
    enabled: enabled && ready,
    queryFn: ({ signal }) =>
      api.request<{ data: Config }>({
        path: 'sales/futures',
        query: { subjectId },
        signal,
      }),
  });
  const settings = config.data?.data;
  const symbol = settings?.mappings.find((m) => m.skuId === skuId)?.symbol;
  const prices = useFuturesPrices(symbol, enabled);
  return {
    settings,
    symbol,
    quotes: prices.data?.data.quotes,
    loading: prices.isPending,
    error: config.isError,
  };
}

export function useFuturesPrices(
  symbol: string | null | undefined,
  enabled = true,
) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['moduleDashboard', 'sales', 'quotes', symbol],
    enabled: enabled && !!symbol,
    retry: false,
    staleTime: 300000,
    queryFn: ({ signal }) =>
      api.request<{ data: { quotes: Quotes | null } }>({
        path: 'sales/futures/quotes',
        query: { symbol: symbol! },
        signal,
      }),
  });
}
