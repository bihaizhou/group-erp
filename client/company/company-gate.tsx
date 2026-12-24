import { useQuery } from '@tanstack/react-query';
import { ApiClientError, useApiClient } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import { useCallback, useMemo, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';

import { AccessDenied } from '#components/access-denied';
import { CompanyEmpty, type CompanyChoice } from '#components/company-scope';
import { Button } from '#components/ui/button';
import { useDefaultCompany } from '#hooks/use-default-company';
import { COMPANY_QUERY_PARAM } from '#lib/company-scope';
import { useAccountCompanyId } from './use-account-company.js';
import { CompanyScopeContext } from './use-company-scope.js';

const PAGE_SIZE = 100;

/**
 * The route-level company gate. A page below a company-scoped path cannot
 * mount before a company is chosen, so pages no longer need their own picker.
 * The URL stays the source of truth; the header switcher edits the same value.
 */
export function CompanyGate({
  endpoint,
  children,
}: {
  readonly endpoint: string;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation(),
    ui = (key: string) => `companyScope.${key}`,
    api = useApiClient(),
    [params, setParams] = useSearchParams(),
    subjectId =
      params.get(COMPANY_QUERY_PARAM) ?? params.get('reviewSubjectId') ?? '',
    { can: canCreateCompany } = useCan({
      resource: { type: 'page', id: 'organization-subjects' },
      action: 'access',
    });

  const query = useQuery({
    queryKey: ['companyGate', endpoint],
    queryFn: ({ signal }) =>
      api.request<{ data: CompanyChoice[]; meta: { total: number } }>({
        path: endpoint,
        query: { page: 1, pageSize: PAGE_SIZE, q: '' },
        signal,
      }),
    retry: (count, error) =>
      !(error instanceof ApiClientError && [401, 403].includes(error.status)) &&
      count < 2,
    staleTime: 30_000,
  });
  const companies = useMemo(() => query.data?.data ?? [], [query.data]);
  const total = query.data?.meta.total ?? 0;
  const exhaustive = total <= companies.length;

  const selectCompany = useCallback(
    (id: string) =>
      setParams(
        (previous) => {
          if (!id) {
            const next = new URLSearchParams(previous);
            next.delete(COMPANY_QUERY_PARAM);
            next.delete('reviewSubjectId');
            next.delete('page');
            return next;
          }
          // A company switch starts a fresh view; filters from the old company
          // (warehouse, sku, search, page) must not leak into the new one.
          const next = new URLSearchParams();
          next.set(COMPANY_QUERY_PARAM, id);
          // A workbench shortcut can specify a status before a company is
          // known. Keep only that filter on first entry, never on recovery
          // from a stale company or when the user switches companies.
          const status = previous.get('status');
          if (
            status &&
            !previous.has(COMPANY_QUERY_PARAM) &&
            !previous.has('reviewSubjectId')
          ) {
            next.set('status', status);
          }
          if (previous.has('reviewSubjectId')) next.set('reviewSubjectId', id);
          if (previous.has('tab')) next.set('tab', previous.get('tab')!);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  const invalid =
    Boolean(subjectId) &&
    Boolean(query.data) &&
    exhaustive &&
    !companies.some((item) => item.id === subjectId);

  // The overview can aggregate the exact project list returned by its own
  // endpoint. An absent subjectId means all authorized projects on this route.
  const portfolio = endpoint === 'operations/projects';
  const showAll = portfolio && companies.length > 1 && !subjectId;

  // The account's home company is a default, never an authorisation: only use
  // it when the module's own list contains it. Wait for it before choosing the
  // first company, so a signed-in employee does not briefly land elsewhere.
  const needsDefault = !showAll && (!subjectId || invalid);
  const account = useAccountCompanyId(needsDefault);

  useDefaultCompany({
    subjectId,
    ready:
      !showAll && Boolean(query.data) && !(needsDefault && account.isPending),
    companies,
    preferredId: account.companyId,
    exhaustive,
    onChange: selectCompany,
  });

  if (query.isPending) {
    return (
      <div className='px-6 py-8'>
        <CompanyEmpty type='loading' />
      </div>
    );
  }

  if (query.error) {
    if (query.error instanceof ApiClientError && query.error.status === 403) {
      return (
        <div className='px-6 py-8'>
          <AccessDenied
            title={t('listFeedback.forbidden')}
            description={t('status.deniedCompany')}
          >
            <Button
              variant='outline'
              nativeButton={false}
              render={<Link to='/' />}
            >
              {t('navigation.backHome')}
            </Button>
          </AccessDenied>
        </div>
      );
    }
    return (
      <div className='mx-auto max-w-xl space-y-3 px-6 py-8' role='alert'>
        <p className='text-sm text-destructive'>{t(ui('loadFailed'))}</p>
        <Button variant='outline' onClick={() => void query.refetch()}>
          {t(ui('retry'))}
        </Button>
      </div>
    );
  }

  if (total === 0) {
    return (
      <div className='px-6 py-8'>
        <CompanyEmpty
          type='noCompany'
          createCompany={
            canCreateCompany ? (
              <Button
                variant='outline'
                nativeButton={false}
                render={<Link to='/organization/subjects' />}
              >
                {t(ui('createCompany'))}
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  if (
    (!subjectId && !showAll) ||
    invalid ||
    (needsDefault && account.isPending)
  ) {
    return (
      <div className='px-6 py-8'>
        <CompanyEmpty type='loading' />
      </div>
    );
  }

  const current = companies.find((company) => company.id === subjectId);
  return (
    <CompanyScopeContext.Provider
      value={{
        id: subjectId,
        ...(portfolio ? { projects: companies } : {}),
        code: current?.code,
        name: current?.name,
        shortName: current?.shortName,
      }}
    >
      {children}
    </CompanyScopeContext.Provider>
  );
}
