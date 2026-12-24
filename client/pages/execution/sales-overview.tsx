import { useTranslation } from '@nocobase/i18n/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { Link, useSearchParams } from 'react-router';
import { Handshake, Truck, Users } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import {
  DashboardMetric,
  DashboardMetricGrid,
  DashboardRefresh,
  DashboardStatus,
  DashboardTableCard,
  DashboardTodoCard,
  DashboardViewAll,
  formatDashboardDate,
  useDashboardCount,
  useDashboardList,
  useDashboardRefresh,
} from '#components/module-dashboard/index';
import { TableCell, TableRow } from '#components/ui/table';
import { SalesOverviewCharts } from '#components/module-charts';
import { useCurrentCompany } from '../../company/use-company-scope.js';
import { ProductBoard } from '../operations/product-board.js';
import { businessDate } from '#hooks/business-date';
import { SalesProjectCards } from './sales-project-cards.js';
import { SalesAnalyticsPanel } from './sales-analytics-panel.js';

type OrderRow = {
  id: string;
  code: string;
  status: string;
  occurredOn: string;
  display?: { partner?: { name?: string } | null };
};

export default function SalesOverviewPage() {
  const { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const subjectId = params.get('subjectId') ?? '';
  const current = useCurrentCompany();
  const { refresh, busy } = useDashboardRefresh();
  const orders = useCan({
    resource: { type: 'composite', id: 'sales.orders' },
    action: 'read',
  });
  const ordersCreate = useCan({
    resource: { type: 'composite', id: 'sales.orders' },
    action: 'create',
  });
  const customers = useCan({
    resource: { type: 'composite', id: 'sales.customers' },
    action: 'read',
  });
  const documentsCreate = useCan({
    resource: { type: 'composite', id: 'warehouse.documents' },
    action: 'create',
  });
  const enabled = Boolean(subjectId);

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
    'sales/customers',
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

  return (
    <PageContainer>
      <PageHeader
        title={t('dashboard.sales.title')}
        description={t('dashboard.sales.description')}
        actions={<DashboardRefresh busy={busy} onClick={refresh} />}
      />
      {orders.can && <ProductBoard key={subjectId} salesOnly subjectId={subjectId} date={businessDate()}/>}
      {orders.can && <SalesProjectCards subjectId={subjectId} />}
      <h2
        id='sales-company-detail'
        className='scroll-mt-20 text-base font-semibold'
      >
        {t('dashboard.sales.projects.detail', {
          name:
            current?.name ||
            current?.code ||
            t('dashboard.sales.projects.current'),
        })}
      </h2>
      <DashboardMetricGrid>
        {orders.can ? (
          <DashboardMetric
            label={t('dashboard.sales.metrics.orders')}
            value={recentOrders.total}
            isLoading={recentOrders.isPending}
            icon={Handshake}
            to={withCompany('/functions/sales/orders')}
          />
        ) : null}
        {orders.can ? (
          <DashboardMetric
            label={t('dashboard.sales.metrics.pendingOrders')}
            value={pendingOrders.data}
            isLoading={pendingOrders.isPending}
            icon={Handshake}
            to={withCompany('/functions/sales/orders?status=pending')}
          />
        ) : null}
        {orders.can ? (
          <DashboardMetric
            label={t('dashboard.sales.metrics.approvedOrders')}
            value={approvedOrders.data}
            isLoading={approvedOrders.isPending}
            icon={Handshake}
            to={withCompany('/functions/sales/orders?status=approved')}
          />
        ) : null}
        {customers.can ? (
          <DashboardMetric
            label={t('dashboard.sales.metrics.customers')}
            value={customerCount.data}
            isLoading={customerCount.isPending}
            icon={Users}
            to={withCompany('/functions/sales/customers')}
          />
        ) : null}
      </DashboardMetricGrid>
      <SalesAnalyticsPanel
        key={JSON.stringify([
          subjectId,
          params.get('skuId'),
          params.get('customerId'),
        ])}
        subjectId={subjectId}
        enabled={orders.can}
      />
      <SalesOverviewCharts subjectId={subjectId} canOrders={orders.can} />
      {orders.can ? (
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
      ) : null}
      <DashboardTodoCard
        title={t('dashboard.sales.todos')}
        description={t('dashboard.sales.todosDescription')}
        items={[
          ...(orders.can
            ? [
                {
                  label: t('dashboard.sales.metrics.pendingOrders'),
                  to: withCompany('/functions/sales/orders?status=pending'),
                  icon: Handshake,
                  count: pendingOrders.data,
                },
              ]
            : []),
          ...(ordersCreate.can
            ? [
                {
                  label: t('dashboard.sales.todo.order'),
                  to: withCompany('/functions/sales/orders/new'),
                  icon: Handshake,
                },
              ]
            : []),
          ...(customers.can
            ? [
                {
                  label: t('dashboard.sales.todo.customers'),
                  to: withCompany('/functions/sales/customers'),
                  icon: Users,
                  count: customerCount.data,
                },
              ]
            : []),
          ...(documentsCreate.can
            ? [
                {
                  label: t('dashboard.sales.todo.shipments'),
                  to: withCompany(
                    '/functions/warehouse/outbounds/new?kind=salesShipment',
                  ),
                  icon: Truck,
                },
              ]
            : []),
        ]}
      />
    </PageContainer>
  );
}
