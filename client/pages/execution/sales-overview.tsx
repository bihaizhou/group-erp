import { useTranslation } from '@nocobase/i18n/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { Link, useLocation, useSearchParams } from 'react-router';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { Button } from '#components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#components/ui/tabs';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { useSalesAnalytics } from './use-sales-analytics.js';
import { path as marketPath } from './use-market.js';
import './sales-overview.css';
import { PageContainer } from '#components/page-container';
import { DashboardBanner } from '#components/dashboard-banner';
import {
  DashboardStatus,
  DashboardTableCard,
  DashboardViewAll,
  formatDashboardDate,
  useDashboardCount,
  useDashboardList,
} from '#components/module-dashboard/index';
import { TableCell, TableRow } from '#components/ui/table';
import { SalesOverviewCharts } from '#components/module-charts';
import { useCurrentCompany } from '../../company/use-company-scope.js';
import { ProductBoard } from '../operations/product-board.js';
import { businessDate, businessMonth } from '#hooks/business-date';
import { SalesProjectCards } from './sales-project-cards.js';
import { SalesAnalyticsPanel } from './sales-analytics-panel.js';
import { SalesMarket } from './sales-market.js';

type OrderRow = {
  id: string;
  code: string;
  status: string;
  occurredOn: string;
  display?: { partner?: { name?: string } | null };
};

export default function SalesOverviewPage() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const { hash } = useLocation();
  const client = useQueryClient();
  const busy = useIsFetching({ queryKey: ['moduleDashboard', 'sales'] }) > 0;
  const refresh = () => {
    for (const queryKey of [
      ['moduleDashboard', 'sales'],
      ['product-board'],
      ['execution', marketPath],
      ['execution', marketPath + '/inventory'],
    ])
      void client.invalidateQueries({ queryKey });
  };
  const section = params.get('salesView');
  const view =
    hash === '#sales-price-volume-analytics' ||
    (!section && (params.has('customerId') || params.has('lotId')) && !hash)
      ? 'analytics'
      : section === 'orders' ||
          section === 'products' ||
          section === 'analytics'
        ? section
        : 'prices';
  const changeView = (value: string) => {
    const next = new URLSearchParams(params);
    next.set('salesView', value);
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const subjectId = params.get('subjectId') ?? '';
  const current = useCurrentCompany();
  const orders = useCan({
    resource: { type: 'composite', id: 'sales.orders' },
    action: 'read',
  });
  const customers = useCan({
    resource: { type: 'composite', id: 'sales.customers' },
    action: 'read',
  });
  const productView = Boolean(
    subjectId && orders.can && params.get('dealProduct'),
  );
  const publishing = Boolean(
    subjectId && orders.can && params.get('marketPublish'),
  );
  const enabled = Boolean(subjectId) && !productView && !publishing;
  const orderPage = useCan({
    resource: { type: 'page', id: 'sales-orders' },
    action: 'access',
  });
  const customerPage = useCan({
    resource: { type: 'page', id: 'sales-customers' },
    action: 'access',
  });
  const receivables = useCan({
    resource: { type: 'page', id: 'sales-receivables' },
    action: 'access',
  });
  const fields = usePageFieldVisibility(
    receivables.can && orders.can ? 'sales-receivables' : '',
  );
  const showBalance =
    enabled &&
    orders.can &&
    receivables.can &&
    !fields.loading &&
    fields.visible('sales.receivable', 'status');
  const unpaid = useDashboardCount(
    'sales',
    'openInvoices',
    'sales/receivables',
    { subjectId, status: 'open' },
    showBalance,
  );
  const partial = useDashboardCount(
    'sales',
    'partialInvoices',
    'sales/receivables',
    { subjectId, status: 'partially_paid' },
    showBalance,
  );
  const analytics = useSalesAnalytics(subjectId, enabled && orders.can);
  const report =
    !analytics.isError &&
    analytics.data?.data.subjectId === subjectId &&
    analytics.data.data.scope === 'company'
      ? analytics.data.data
      : undefined;
  const month = businessMonth();
  const series = report?.monthlyTrend ?? [];
  const index = series.findIndex((row) => row.month === month);
  const now = series[index],
    last = series[index - 1];

  const pendingOrders = useDashboardCount(
    'sales',
    'pendingOrders',
    'sales/orders',
    { subjectId, status: 'pending', projection: 'links' },
    enabled && orders.can,
  );
  const approvedOrders = useDashboardCount(
    'sales',
    'approvedOrders',
    'sales/orders',
    { subjectId, status: 'approved', projection: 'links' },
    enabled && orders.can,
  );
  const customerCount = useDashboardCount(
    'sales',
    'customers',
    'sales/customerAvailability',
    { subjectId },
    enabled && customers.can,
  );
  const recentOrders = useDashboardList<OrderRow>(
    'sales',
    'recentOrders',
    'sales/orders',
    { subjectId, projection: 'list' },
    enabled && orders.can,
  );

  const withCompany = (path: string) =>
    `${path}${path.includes('?') ? '&' : '?'}subjectId=${subjectId}`;

  const companyDisplay =
    current?.shortName?.trim() || current?.name || current?.code || '';
  const company = companyDisplay || t('dashboard.sales.projects.current');
  const label = (key: string, options: Record<string, unknown> = {}) =>
    t('dashboard.sales.summary.' + key, options);
  const count = (n: number | null | undefined, loading = false) =>
    loading ? '…' : (n?.toLocaleString(i18n.language) ?? '—');
  const money = (n: number | null | undefined) =>
    n == null
      ? '—'
      : n.toLocaleString(i18n.language, { maximumFractionDigits: 2 });
  const metrics: {
    label: string;
    value: string;
    note: string;
    to?: string;
    attention?: boolean;
  }[] = [];
  if (enabled && orders.can) {
    if (report && !report.priceMasked)
      metrics.push({
        label: label('amount'),
        value: money(now?.amount),
        note: label('previous', { value: money(last?.amount) }),
      });
    metrics.push(
      {
        label: label('orders'),
        value: count(now?.orderCount, analytics.isPending),
        note: label('previous', { value: count(last?.orderCount) }),
      },
      {
        label: t('dashboard.sales.metrics.pendingOrders'),
        value: count(
          pendingOrders.isError ? null : pendingOrders.data,
          pendingOrders.isPending,
        ),
        attention: !pendingOrders.isError && !!pendingOrders.data,
        to: orderPage.can
          ? withCompany('/functions/sales/orders?status=pending')
          : undefined,
        note: label('allPeriods'),
      },
      {
        label: t('dashboard.sales.metrics.approvedOrders'),
        value: count(
          approvedOrders.isError ? null : approvedOrders.data,
          approvedOrders.isPending,
        ),
        to: orderPage.can
          ? withCompany('/functions/sales/orders?status=approved')
          : undefined,
        note: label('allPeriods'),
      },
    );
  }
  if (showBalance) {
    const known =
      !unpaid.isError &&
      !partial.isError &&
      unpaid.data != null &&
      partial.data != null;
    metrics.push({
      label: label('outstanding'),
      value: count(
        known ? unpaid.data + partial.data : null,
        unpaid.isPending || partial.isPending,
      ),
      note: known
        ? label('breakdown', {
            open: count(unpaid.data),
            partial: count(partial.data),
          })
        : label('allPeriods'),
      to: withCompany('/functions/sales/receivables'),
    });
  }
  if (enabled && customers.can)
    metrics.push({
      label: t('dashboard.sales.metrics.customers'),
      value: count(
        customerCount.isError ? null : customerCount.data,
        customerCount.isPending,
      ),
      note: t('dashboard.sales.todo.customers'),
      to: customerPage.can
        ? withCompany('/functions/sales/customers')
        : undefined,
    });
  const failed =
    (orders.can &&
      (analytics.isError ||
        pendingOrders.isError ||
        approvedOrders.isError ||
        recentOrders.isError)) ||
    (customers.can && customerCount.isError) ||
    (showBalance && (unpaid.isError || partial.isError));

  const market =
    orders.can && subjectId ? (
      <SalesMarket company={companyDisplay} subjectId={subjectId} />
    ) : null;
  return (
    <PageContainer
      className={publishing ? undefined : 'performance-board space-y-4'}
      data-sales-dashboard={publishing ? undefined : ''}
    >
      {!publishing && (
        <DashboardBanner
          title={t('dashboard.sales.title')}
          metrics={[]}
          scope={enabled ? label('scope', { company, month }) : company}
          actions={
            enabled && (
              <div className='flex items-center gap-2'>
                {orders.can && orderPage.can && (
                  <Button
                    size='sm'
                    variant='outline'
                    nativeButton={false}
                    render={
                      <Link to={withCompany('/functions/sales/orders')} />
                    }
                  >
                    {t('dashboard.sales.metrics.orders')}{' '}
                    {count(
                      recentOrders.isError ? null : recentOrders.total,
                      recentOrders.isPending,
                    )}
                  </Button>
                )}
                <Button
                  size='sm'
                  variant='outline'
                  disabled={busy}
                  onClick={refresh}
                >
                  <RefreshCw
                    aria-hidden
                    className={busy ? 'animate-spin' : ''}
                  />
                  {t('operations.refresh')}
                </Button>
              </div>
            )
          }
        />
      )}
      {metrics.length > 0 && (
        <div
          data-metric-strip=''
          className='sales-metrics'
          role='group'
          aria-label={label('overview', { company })}
        >
          {metrics.map(({ label, value, to, attention, note }) => {
            const body = (
              <>
                <span className='metric-label'>{label}</span>
                <strong
                  data-metric-value=''
                  data-alert={attention || undefined}
                >
                  {value}
                </strong>
                <span className='text-xs text-muted-foreground'>{note}</span>
              </>
            );
            return to ? (
              <Link key={label} to={to} className='metric-item'>
                {body}
              </Link>
            ) : (
              <div className='metric-item' key={label}>
                {body}
              </div>
            );
          })}
        </div>
      )}
      {enabled && failed && (
        <p className='text-sm text-muted-foreground' role='alert'>
          {label('incomplete')}
        </p>
      )}
      {market}
      {enabled && orders.can && (
        <Tabs className='gap-4' value={view} onValueChange={changeView}>
          <div
            id='sales-company-detail'
            className='sales-sections scroll-mt-20'
          >
            <TabsList
              variant='line'
              aria-label={label('views')}
              className='max-w-full flex-wrap'
            >
              {(['prices', 'products', 'analytics', 'orders'] as const).map(
                (key) => (
                  <TabsTrigger key={key} value={key}>
                    {label('view_' + key)}
                  </TabsTrigger>
                ),
              )}
            </TabsList>
          </div>
          <TabsContent value='prices' className='space-y-4'>
            <SalesProjectCards subjectId={subjectId} />
          </TabsContent>
          <TabsContent value='products' className='space-y-4'>
            <ProductBoard
              key={subjectId}
              salesOnly
              subjectId={subjectId}
              date={businessDate()}
            />
          </TabsContent>
          <TabsContent value='analytics'>
            <SalesAnalyticsPanel
              key={JSON.stringify([
                subjectId,
                params.get('skuId'),
                params.get('lotId'),
                params.get('customerId'),
              ])}
              subjectId={subjectId}
              enabled={orders.can}
            />
          </TabsContent>
          <TabsContent value='orders' className='space-y-4'>
            <p className='text-xs text-muted-foreground'>
              {label(
                report && !report.priceMasked ? 'sample' : 'sampleStatus',
                { company },
              )}
            </p>
            <SalesOverviewCharts
              subjectId={subjectId}
              canOrders={orders.can}
              showAmounts={report?.priceMasked === false}
              canOpenOrders={orderPage.can}
            />
            {orderPage.can && (
              <DashboardTableCard
                title={t('dashboard.sales.recentOrders')}
                description={t('dashboard.sales.recentOrdersDescription')}
                columns={[
                  t('dashboard.common.code'),
                  t('dashboard.common.partner'),
                  t('dashboard.common.status'),
                  t('dashboard.common.date'),
                ]}
                isLoading={recentOrders.isPending}
                isError={recentOrders.isError}
                onRetry={() => void recentOrders.refetch()}
                isEmpty={recentOrders.data?.length === 0}
                footer={
                  <DashboardViewAll to={withCompany('/functions/sales/orders')}>
                    {t('dashboard.viewAll')}
                  </DashboardViewAll>
                }
              >
                {recentOrders.data?.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className='font-medium'>
                      <Link
                        to={withCompany(`/functions/sales/orders/${row.id}`)}
                        className='text-primary underline-offset-4 hover:underline'
                      >
                        {row.code}
                      </Link>
                    </TableCell>
                    <TableCell>{row.display?.partner?.name ?? '—'}</TableCell>
                    <TableCell>
                      <DashboardStatus status={row.status} />
                    </TableCell>
                    <TableCell className='text-muted-foreground'>
                      {formatDashboardDate(row.occurredOn, i18n.language)}
                    </TableCell>
                  </TableRow>
                ))}
              </DashboardTableCard>
            )}
          </TabsContent>
        </Tabs>
      )}
    </PageContainer>
  );
}
