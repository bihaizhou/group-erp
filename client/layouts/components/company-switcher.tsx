import { useQuery } from '@tanstack/react-query';
import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { Building2, Check } from 'lucide-react';
import { useLocation, useSearchParams } from 'react-router';
import { Button } from '#components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#components/ui/dropdown-menu';
import { COMPANY_QUERY_PARAM } from '#lib/company-scope';
import {
  useCompanyLock,
  useCompanyScopeEndpoint,
} from '../../company/company-route-scope.js';

type Company = { id: string; code?: string; name?: string };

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
        api.request<{ data: Company[]; meta: { total: number } }>({
          path: endpoint,
          query: { page: 1, pageSize: 100, q: '' },
          signal,
        }),
      staleTime: 30_000,
    });
  if (companies.isPending || companies.error) return null;
  const items = companies.data?.data ?? [],
    current = items.find((item) => item.id === subjectId),
    fullLabel = current
      ? [current.code, current.name].filter(Boolean).join(' · ')
      : t('companyScope.chooseReference'),
    label = current
      ? current.name || current.code || fullLabel
      : t('companyScope.chooseReference');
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
      <div
        className='flex min-w-0 max-w-44 shrink items-center gap-1.5 px-2 py-1 text-sm font-medium text-muted-foreground lg:max-w-56 sm:gap-2'
        title={fullLabel}
      >
        <Building2 className='size-4 shrink-0' />
        <span className='truncate'>{label}</span>
      </div>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant='ghost'
            className='min-w-0 max-w-44 shrink gap-1.5 lg:max-w-56 sm:gap-2'
            title={fullLabel}
            aria-label={t('companyScope.switchCompany')}
          >
            <Building2 className='shrink-0' />
            <span className='truncate'>{label}</span>
          </Button>
        }
      />
      <DropdownMenuContent
        align='start'
        className='max-h-80 w-80 overflow-y-auto'
      >
        {items.map((item) => (
          <DropdownMenuItem
            key={item.id}
            onClick={() => select(item.id)}
            className='justify-between gap-3'
          >
            <span className='truncate'>
              {[item.code, item.name].filter(Boolean).join(' · ')}
            </span>
            {item.id === subjectId && <Check />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
