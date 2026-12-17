import { useTranslation } from '@nocobase/i18n/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useApiClient } from '@nocobase/app-client';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { ClipboardList, FileText, Truck } from 'lucide-react';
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
import { ProcurementOverviewCharts } from '#components/module-charts';
import {
  supplierCompanyAllowed,
  type CompanyPage,
} from './dashboard-access.js';

type OrderRow = {
  id: string;
  code: string;
  status: string;
  occurredOn: string;
  display?: { partner?: { name?: string } | null };
};

type RequestRow = {
  id: string;
  code: string;
  status: string;
  neededOn: string;
  display?: { requester?: { name?: string } | null };
};

export default function ProcurementOverviewPage() {
  const { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const subjectId = params.get('subjectId') ?? '';
  const { refresh, busy } = useDashboardRefresh();
  const api = useApiClient();
  const requests = useCan({
    resource: { type: 'composite', id: 'procurement.requests' },
    action: 'read',
  });
  const requestsCreate = useCan({
    resource: { type: 'composite', id: 'procurement.requests' },
    action: 'create',
  });
  const orders = useCan({
    resource: { type: 'composite', id: 'procurement.orders' },
    action: 'read',
  });
  const ordersCreate = useCan({
    resource: { type: 'composite', id: 'procurement.orders' },
    action: 'create',
  });
  const suppliers = useCan({
    resource: { type: 'composite', id: 'procurement.suppliers' },
    action: 'read',
  });
  const enabled = Boolean(subjectId);
  const supplierAccess = useQuery({
    queryKey: [
      'moduleDashboard',
      'procurement',
      'supplierCompanies',
      subjectId,
    ],
    enabled: enabled && suppliers.can,
    queryFn: ({ signal }) =>
      supplierCompanyAllowed(subjectId, (page, pageSize) =>
        api.request<CompanyPage>({
          path: 'procurement/supplierCompanies',
          query: { page, pageSize },
          signal,
        }),
      ),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const showSuppliers =
    suppliers.can && supplierAccess.isSuccess && supplierAccess.data;
  const newRequest = requests.can && requestsCreate.can;
  const newOrder = orders.can && ordersCreate.can;

  const orderCount = useDashboardCount(
    'procurement',
    'orders',
    'procurement/orders',
    { subjectId, projection: 'links' },
    enabled && orders.can,
  );
  const pendingRequests = useDashboardCount(
    'procurement',
    'pendingRequests',
    'procurement/requests',
    { subjectId, status: 'pending' },
    enabled && requests.can,
  );
  const approvedRequests = useDashboardCount(
    'procurement',
    'approvedRequests',
    'procurement/requests',
    { subjectId, status: 'approved' },
    enabled && requests.can,
  );
  const supplierCount = useDashboardCount(
    'procurement',
    'suppliers',
    'procurement/suppliers',
    { subjectId },
    enabled && showSuppliers,
  );
  const recentOrders = useDashboardList<OrderRow>(
    'procurement',
    'recentOrders',
    'procurement/orders',
    { subjectId, projection: 'list' },
    enabled && orders.can,
  );
  const recentRequests = useDashboardList<RequestRow>(
    'procurement',
    'recentRequests',
    'procurement/requests',
    { subjectId },
    enabled && requests.can,
  );

  const withCompany = (path: string) =>
    `${path}${path.includes('?') ? '&' : '?'}subjectId=${subjectId}`;

  return (
    <PageContainer>
      <PageHeader
        title={t('dashboard.procurement.title')}
        description={t('dashboard.procurement.description')}
        actions={<DashboardRefresh busy={busy} onClick={refresh} />}
      />
      <DashboardMetricGrid>
        {orders.can ? (
          <DashboardMetric
            label={t('dashboard.procurement.metrics.orders')}
            value={orderCount.data}
            isLoading={orderCount.isPending}
            icon={FileText}
            to={withCompany('/functions/procurement/orders')}
          />
        ) : null}
        {requests.can ? (
          <DashboardMetric
            label={t('dashboard.procurement.metrics.pendingRequests')}
            value={pendingRequests.data}
            isLoading={pendingRequests.isPending}
            icon={ClipboardList}
            to={withCompany('/functions/procurement/requests?status=pending')}
          />
        ) : null}
        {requests.can ? (
          <DashboardMetric
            label={t('dashboard.procurement.metrics.approvedRequests')}
            value={approvedRequests.data}
            isLoading={approvedRequests.isPending}
            icon={ClipboardList}
            to={withCompany('/functions/procurement/requests?status=approved')}
          />
        ) : null}
        {showSuppliers ? (
          <DashboardMetric
            label={t('dashboard.procurement.metrics.suppliers')}
            value={supplierCount.data}
            isLoading={supplierCount.isPending}
            icon={Truck}
            to={withCompany('/functions/procurement/suppliers')}
          />
        ) : null}
      </DashboardMetricGrid>
      <ProcurementOverviewCharts
        subjectId={subjectId}
        canOrders={orders.can}
        pendingPr={pendingRequests.data}
        approvedPr={approvedRequests.data}
        totalPo={orderCount.data}
      />
      <div className='grid gap-4 2xl:grid-cols-2'>
        {orders.can ? (
          <DashboardTableCard
            title={t('dashboard.procurement.recentOrders')}
            description={t('dashboard.procurement.recentOrdersDescription')}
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
              <DashboardViewAll
                to={withCompany('/functions/procurement/orders')}
              >
                {t('dashboard.viewAll')}
              </DashboardViewAll>
            }
          >
            {recentOrders.data?.map((row) => (
              <TableRow key={row.id}>
                <TableCell className='font-medium'>
                  <Link
                    to={withCompany(`/functions/procurement/orders/${row.id}`)}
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
        {requests.can ? (
          <DashboardTableCard
            title={t('dashboard.procurement.recentRequests')}
            description={t('dashboard.procurement.recentRequestsDescription')}
            columns={[
              t('dashboard.common.code'),
              t('dashboard.common.requester'),
              t('dashboard.common.status'),
              t('dashboard.common.neededOn'),
            ]}
            isLoading={recentRequests.isPending}
            isError={recentRequests.isError}
            onRetry={() => void recentRequests.refetch()}
            isEmpty={recentRequests.data?.length === 0}
            footer={
              <DashboardViewAll
                to={withCompany('/functions/procurement/requests')}
              >
                {t('dashboard.viewAll')}
              </DashboardViewAll>
            }
          >
            {recentRequests.data?.map((row) => (
              <TableRow key={row.id}>
                <TableCell className='font-medium'>
                  <Link
                    to={withCompany(
                      `/functions/procurement/requests/${row.id}`,
                    )}
                    className='text-primary underline-offset-4 hover:underline'
                  >
                    {row.code}
                  </Link>
                </TableCell>
                <TableCell>{row.display?.requester?.name ?? '—'}</TableCell>
                <TableCell>
                  <DashboardStatus status={row.status} />
                </TableCell>
                <TableCell className='text-muted-foreground'>
                  {formatDashboardDate(row.neededOn, i18n.language)}
                </TableCell>
              </TableRow>
            ))}
          </DashboardTableCard>
        ) : null}
      </div>
      {(newRequest || newOrder || showSuppliers) && (
        <DashboardTodoCard
          title={t('dashboard.procurement.todos')}
          description={t('dashboard.procurement.todosDescription')}
          items={[
            ...(newRequest
              ? [
                  {
                    label: t('dashboard.procurement.todo.request'),
                    to: withCompany('/functions/procurement/requests/new'),
                    icon: ClipboardList,
                  },
                ]
              : []),
            ...(newOrder
              ? [
                  {
                    label: t('dashboard.procurement.todo.order'),
                    to: withCompany('/functions/procurement/orders/new'),
                    icon: FileText,
                  },
                ]
              : []),
            ...(showSuppliers
              ? [
                  {
                    label: t('dashboard.procurement.todo.suppliers'),
                    to: withCompany('/functions/procurement/suppliers'),
                    icon: Truck,
                    count: supplierCount.data,
                  },
                ]
              : []),
          ]}
        />
      )}
    </PageContainer>
  );
}
