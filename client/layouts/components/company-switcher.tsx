import { useQuery } from '@tanstack/react-query';
import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { Building2 } from 'lucide-react';
import { useLocation, useSearchParams } from 'react-router';
import { companyNames } from '../../company/company-labels.js';
import { CompanyName, CompanySelect } from '../../company/company-names.js';
import type { CompanyReference } from '../../company/use-company-scope.js';
import { COMPANY_QUERY_PARAM } from '#lib/company-scope';
import {
  useCompanyLock,
  useCompanyScopeEndpoint,
} from '../../company/company-route-scope.js';

/**
 * The header shows the company the current page works in. Its list is the
 * page's own authorised endpoint, so switching never offers a company the
 * module cannot access; the URL stays the source of truth.
 */
export function CompanySwitcher() {
  const location = useLocation(),
    endpoint = useCompanyScopeEndpoint(location.pathname),
    locked = useCompanyLock(location.pathname);
  if (!endpoint || locked) return null;
  return <CompanySwitcherMenu endpoint={endpoint} />;
}

function CompanySwitcherMenu({ endpoint }: { endpoint: string }) {
  const { t } = useTranslation(),
    [params, setParams] = useSearchParams(),
    api = useApiClient(),
    subjectId =
      params.get(COMPANY_QUERY_PARAM) ?? params.get('reviewSubjectId') ?? '',
    reviewSubjectId = params.get('reviewSubjectId') ?? '',
    companies = useQuery({
      queryKey: ['companyGate', endpoint],
      queryFn: ({ signal }) =>
        api.request<{ data: CompanyReference[]; meta: { total: number } }>({
          path: endpoint,
          query: { page: 1, pageSize: 100, q: '' },
          signal,
        }),
      staleTime: 30_000,
    });
  if (companies.isPending || companies.error) return null;
  const items = companies.data?.data ?? [];
  const select = (id: string) =>
    setParams(
      () => {
        // A company switch starts a fresh view; filters from the old company
        // (warehouse, sku, search, page) must not leak into the new one.
        const next = new URLSearchParams();
        next.set(COMPANY_QUERY_PARAM, id);
        if (reviewSubjectId) next.set('reviewSubjectId', id);
        if (params.has('tab')) next.set('tab', params.get('tab')!);
        return next;
      },
      { replace: true },
    );
  if (items.length <= 1) {
    return (
      <div className='flex min-w-0 max-w-44 shrink items-center gap-1.5 px-2 py-1 text-sm font-medium text-muted-foreground lg:max-w-56 sm:gap-2'>
        <Building2 className='size-4 shrink-0' />
        <span className='truncate'>
          <CompanyName
            caption={companyNames(items).get(subjectId)}
            fallback={t('companyScope.chooseReference')}
          />
        </span>
      </div>
    );
  }
  return (
    <CompanySelect
      header
      items={items}
      value={subjectId}
      onChange={select}
      label={t('companyScope.switchCompany')}
    />
  );
}
