import { refreshApprovals } from './approval-refresh.js';
import type { QueryClient } from '@tanstack/react-query';

type Domain = 'purchase' | 'issue';
const trim = (path: string) => path.replace(/\/+$/u, '');

// A list stays mounted under its full-page children. Keep its filters and
// selection in memory, but don't fetch or correct pagination behind them.
export const demandListVisible = (pathname: string, listPath: string) =>
  trim(pathname) === trim(listPath);

export function demandDetailCovered(pathname: string, detailPath: string) {
  const prefix = trim(detailPath) + '/';
  if (!pathname.startsWith(prefix)) return false;
  // Review and material governance dialogs need the visible parent record.
  return /^(?:edit|copy|related|versions)(?:\/|$)/u.test(
    pathname.slice(prefix.length),
  );
}

export function demandQueryKey(
  domain: Domain,
  path: string,
  query: Record<string, string | number>,
  pageKey?: string,
) {
  return pageKey ? [domain, path, query, pageKey] : [domain, path, query];
}

// A mutation result can contain fields unavailable on the list or detail
// page. Refetch visible views under their own policies, and mark other views
// stale so they refresh when their route is active again.
export function invalidateDemandQueries(cache: QueryClient, domain: Domain) {
  refreshApprovals(cache);
  if (domain === 'purchase') {
    void cache.invalidateQueries({
      queryKey: ['moduleDashboard', 'procurement'],
    });
    void cache.invalidateQueries({
      queryKey: ['execution', 'procurement/orders/requestOptions'],
    });
  }
  return cache.invalidateQueries({ queryKey: [domain], refetchType: 'active' });
}
