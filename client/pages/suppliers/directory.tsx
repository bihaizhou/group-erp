import { Link, Outlet, useLocation } from 'react-router';
import { useTranslation as useBaseTranslation } from '@nocobase/i18n/client';
import { usePartnerTranslation as useTranslation } from './partner-domain.js';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { Truck } from 'lucide-react';
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
} from '#components/ui/empty';
import { useUrlSearch } from '#hooks/use-url-search';
import { RouteChildPage } from '#components/route-child-page';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { BackButton } from '#components/back-button';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '#components/ui/card';
import { StatusBadge } from '#components/status-badge';
import { useSupplierCan, useSupplierQuery, useCapabilities } from './hooks.js';
import { SupplierError, SupplierLoading, Pagination } from './controls.js';
import { pageNumber, type Identity, type Page } from './model.js';
export default function SupplierDirectory() {
  const { t } = useTranslation(),
    location = useLocation(),
    sales = location.pathname.includes('/sales/customers'),
    pageFields = usePageFieldVisibility(
      sales ? 'sales-customers-directory' : 'procurement-suppliers-directory',
    ),
    search = useUrlSearch({
      param: 'directoryQ',
      resetParams: ['directoryPage'],
    });
  const scope = useSupplierCan('configureApplicability'),
    identity = useSupplierCan('updateIdentity');
  const page = pageNumber(search.searchParams.get('directoryPage'));
  const records = useSupplierQuery<Page<Identity>>(
    scope.can ? 'supplierScopeIdentities' : 'supplierIdentities',
    { q: search.search, page, pageSize: 20 },
    scope.can || identity.can,
  );
  return (
    <>
      <RouteChildPage>
        <PageContainer>
          <BackButton />
          <PageHeader
            title={t('procurement.directory')}
            description={t('procurement.directoryHint')}
          />
          <Input
            aria-label={t('procurement.search')}
            placeholder={t('procurement.search')}
            maxLength={200}
            {...search.inputProps}
          />
          {search.search && Boolean(records.data?.data.length) && (
            <Button
              variant='ghost'
              onClick={() => search.clear((p) => p.delete('directoryPage'))}
            >
              {t('procurement.clear')}
            </Button>
          )}
          {records.error ? (
            <SupplierError
              error={records.error}
              retry={() => void records.refetch()}
            />
          ) : records.isPending ? (
            scope.can || identity.can ? (
              <SupplierLoading />
            ) : (
              <p>{t('procurement.http403')}</p>
            )
          ) : (
            <>
              <div className='grid gap-4 lg:grid-cols-2'>
                {records.data?.data.map((row) => (
                  <DirectoryCard
                    key={row.id}
                    row={row}
                    pageFields={pageFields}
                    sales={sales}
                  />
                ))}
              </div>
              {!records.data?.data.length && (
                <Empty className='min-h-48 border border-dashed'>
                  <EmptyHeader>
                    <EmptyMedia variant='icon'>
                      <Truck />
                    </EmptyMedia>
                    <EmptyTitle>
                      {t(
                        search.search || page > 1
                          ? 'procurement.noResults'
                          : 'procurement.empty',
                      )}
                    </EmptyTitle>
                    <EmptyDescription>
                      {t(
                        search.search || page > 1
                          ? 'procurement.noResultsHint'
                          : 'procurement.directoryEmptyHint',
                      )}
                    </EmptyDescription>
                  </EmptyHeader>
                  {(search.search || page > 1) && (
                    <EmptyContent>
                      <Button
                        variant='outline'
                        onClick={() =>
                          search.clear((p) => p.delete('directoryPage'))
                        }
                      >
                        {t('procurement.clear')}
                      </Button>
                    </EmptyContent>
                  )}
                </Empty>
              )}
              <Pagination
                page={page}
                total={records.data?.meta.total ?? 0}
                onPage={(v) =>
                  search.updateParams((p) => p.set('directoryPage', String(v)))
                }
                busy={records.isFetching}
              />
            </>
          )}
        </PageContainer>
      </RouteChildPage>
      <Outlet />
    </>
  );
}
function DirectoryCard({
  row,
  pageFields,
  sales,
}: {
  row: Identity;
  pageFields: ReturnType<typeof usePageFieldVisibility>;
  sales: boolean;
}) {
  const { t } = useTranslation(),
    { t: tBase } = useBaseTranslation(),
    location = useLocation(),
    resource = sales ? 'sales.customer' : 'procurement.supplier.identity',
    capabilities = useCapabilities(row.id),
    can = capabilities.data?.data;
  const link = (path: string) => ({
    pathname: `${row.id}/${path}`,
    search: location.search,
  });
  return (
    <Card>
      <CardHeader>
        <div className='flex flex-wrap items-start justify-between gap-2'>
          <CardTitle className='break-words'>{row.name}</CardTitle>
          {row.roles?.length ? (
            <div className='flex shrink-0 flex-wrap gap-1'>
              {row.roles.includes('supplier') ? (
                <StatusBadge tone='info' size='sm'>
                  {tBase('enterprise.print.supplier')}
                </StatusBadge>
              ) : null}
              {row.roles.includes('customer') ? (
                <StatusBadge tone='success' size='sm'>
                  {tBase('enterprise.print.customer')}
                </StatusBadge>
              ) : null}
            </div>
          ) : null}
        </div>
        <CardDescription className='break-all'>
          {row.code}
          {pageFields.visible(resource, 'registrationCode')
            ? ` · ${row.registrationCode || '—'}`
            : ''}
        </CardDescription>
      </CardHeader>
      <CardContent className='flex flex-wrap gap-2'>
        {can?.updateIdentity && (
          <Button
            variant='outline'
            nativeButton={false}
            render={<Link to={link('identity')} />}
          >
            {t('procurement.editIdentity')}
          </Button>
        )}
        {can?.configureApplicability && (
          <Button
            variant='outline'
            nativeButton={false}
            render={<Link to={link('scope')} />}
          >
            {t('procurement.editScope')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
