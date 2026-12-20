import { useReadIdentity } from '#hooks/use-read-identity';
import { useApiClient } from '@nocobase/app-client';
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';

type DashboardQuery = Record<string, string | number>;
type CountResponse = { meta?: { total?: number } };
type DashboardPage<T> = CountResponse & { data: T[] };
type ListEnvelope<T> = DashboardPage<T> | { data: DashboardPage<T> };

/** Countable records behind a module dashboard, independent of the page that renders them. */
const keyFor = (module: string, ...parts: unknown[]) => [
  'moduleDashboard',
  module,
  ...parts,
];

/**
 * Count records through the module's own list endpoint. The endpoint applies
 * the signed-in account's data scope, so a dashboard never widens access.
 */
export function useDashboardCount(
  module: string,
  key: string,
  path: string,
  query: DashboardQuery = {},
  enabled = true,
) {
  const api = useApiClient();
  const { identity, ready } = useReadIdentity();
  return useQuery({
    queryKey: keyFor(module, 'count', key, path, query, identity),
    queryFn: ({ signal }) =>
      api.request<CountResponse>({
        path,
        query: { ...query, page: 1, pageSize: 1 },
        signal,
      }),
    select: (payload) => payload.meta?.total ?? 0,
    enabled: ready && enabled,
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

/**
 * Read the most recent records of one list. `nested` covers the production
 * endpoints whose body is `{ data: { data, meta } }`.
 */
export function useDashboardList<T>(
  module: string,
  key: string,
  path: string,
  query: DashboardQuery = {},
  enabled = true,
  shape: 'flat' | 'nested' = 'flat',
) {
  const api = useApiClient();
  const { identity, ready } = useReadIdentity();
  const result = useQuery({
    queryKey: keyFor(module, 'list', key, path, query, shape, identity),
    queryFn: async ({ signal }) => {
      const payload = await api.request<ListEnvelope<T>>({
        path,
        query: { ...query, page: 1, pageSize: 5 },
        signal,
      });
      return shape === 'nested'
        ? (payload.data as DashboardPage<T>)
        : (payload as DashboardPage<T>);
    },
    enabled: ready && enabled,
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  // Read totals from the same authorized page as the rows. A filtered
  // statistic still needs its own count if the list uses different filters.
  return {
    data: result.data?.data,
    total: result.data?.meta?.total,
    isPending: result.isPending,
    isLoading: result.isLoading,
    isError: result.isError,
    refetch: result.refetch,
  };
}

/** Refresh every card of a dashboard in one pass. */
export function useDashboardRefresh() {
  const client = useQueryClient();
  const busy = useIsFetching({ queryKey: ['moduleDashboard'] }) > 0;
  return {
    busy,
    refresh: () =>
      void client.invalidateQueries({ queryKey: ['moduleDashboard'] }),
  };
}
