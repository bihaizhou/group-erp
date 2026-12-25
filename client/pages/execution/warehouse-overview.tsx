import { useTranslation } from '@nocobase/i18n/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { Link, useSearchParams } from 'react-router';
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Boxes,
  ClipboardCheck,
} from 'lucide-react';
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
import { WarehouseOverviewCharts } from '#components/module-charts';

type DocumentRow = {
  id: string;
  code: string;
  kind: string;
  status: string;
  occurredOn: string;
};

export default function WarehouseOverviewPage() {
  const { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const subjectId = params.get('subjectId') ?? '';
  const { refresh, busy } = useDashboardRefresh();
  const documents = useCan({
    resource: { type: 'composite', id: 'warehouse.documents' },
    action: 'read',
  });
  const documentsCreate = useCan({
    resource: { type: 'composite', id: 'warehouse.documents' },
    action: 'create',
  });
  const inventory = useCan({
    resource: { type: 'composite', id: 'warehouse.inventory' },
    action: 'read',
  });
  const transfers = useCan({
    resource: { type: 'composite', id: 'warehouse.transfers' },
    action: 'read',
  });
  const counts = useCan({
    resource: { type: 'composite', id: 'warehouse.counts' },
    action: 'read',
  });
  const enabled = Boolean(subjectId);
  const approvedTransfers = useDashboardCount(
    'warehouse',
    'approvedTransfers',
    'warehouse/transfers',
    { subjectId, status: 'approved', projection: 'links' },
    enabled && transfers.can,
  );
  const counting = useDashboardCount(
    'warehouse',
    'counting',
    'warehouse/counts',
    { subjectId, status: 'counting', projection: 'links' },
    enabled && counts.can,
  );
  const approvedIn = useDashboardCount(
    'warehouse',
    'approvedIn',
    'warehouse/documents',
    {
      subjectId,
      direction: 'inbound',
      status: 'approved',
      projection: 'links',
    },
    enabled && documents.can,
  );
  const approvedOut = useDashboardCount(
    'warehouse',
    'approvedOut',
    'warehouse/documents',
    {
      subjectId,
      direction: 'outbound',
      status: 'approved',
      projection: 'links',
    },
    enabled && documents.can,
  );
  const draftCountsEnabled = enabled && documents.can && documentsCreate.can;

  const inventoryCount = useDashboardCount(
    'warehouse',
    'inventoryItems',
    'warehouse/inventory',
    { subjectId },
    enabled && inventory.can,
  );
  const pendingTransfers = useDashboardCount(
    'warehouse',
    'pendingTransfers',
    'warehouse/transfers',
    { subjectId, status: 'pending', projection: 'links' },
    enabled && transfers.can,
  );
  const draftInbounds = useDashboardCount(
    'warehouse',
    'draftInbounds',
    'warehouse/documents',
    { subjectId, direction: 'inbound', status: 'draft', projection: 'links' },
    draftCountsEnabled,
  );
  const draftOutbounds = useDashboardCount(
    'warehouse',
    'draftOutbounds',
    'warehouse/documents',
    { subjectId, direction: 'outbound', status: 'draft', projection: 'links' },
    draftCountsEnabled,
  );
  const recentInbounds = useDashboardList<DocumentRow>(
    'warehouse',
    'recentInbounds',
    'warehouse/documents',
    { subjectId, direction: 'inbound', projection: 'list' },
    enabled && documents.can,
  );
  const recentOutbounds = useDashboardList<DocumentRow>(
    'warehouse',
    'recentOutbounds',
    'warehouse/documents',
    { subjectId, direction: 'outbound', projection: 'list' },
    enabled && documents.can,
  );

  const withCompany = (path: string) =>
    `${path}${path.includes('?') ? '&' : '?'}subjectId=${subjectId}`;

  return (
    <PageContainer className='performance-board space-y-4'>
      <PageHeader
        title={t('dashboard.warehouse.title')}
        description={t('dashboard.warehouse.description')}
        actions={<DashboardRefresh busy={busy} onClick={refresh} />}
      />
      <DashboardMetricGrid>
        {documents.can ? (
          <DashboardMetric
            label={t('dashboard.warehouse.metrics.inboundDocuments')}
            value={recentInbounds.total}
            isLoading={recentInbounds.isLoading}
            icon={ArrowDownToLine}
            to={withCompany('/functions/warehouse/inbounds')}
          />
        ) : null}
        {documents.can ? (
          <DashboardMetric
            label={t('dashboard.warehouse.metrics.outboundDocuments')}
            value={recentOutbounds.total}
            isLoading={recentOutbounds.isLoading}
            icon={ArrowUpFromLine}
            to={withCompany('/functions/warehouse/outbounds')}
          />
        ) : null}
        {inventory.can ? (
          <DashboardMetric
            label={t('dashboard.warehouse.metrics.inventoryItems')}
            value={inventoryCount.data}
            isLoading={inventoryCount.isLoading}
            icon={Boxes}
            to={withCompany('/functions/warehouse/inventory')}
          />
        ) : null}
        {transfers.can ? (
          <DashboardMetric
            label={t('dashboard.warehouse.metrics.pendingTransfers')}
            value={pendingTransfers.data}
            isLoading={pendingTransfers.isLoading}
            icon={ArrowLeftRight}
            to={withCompany('/functions/warehouse/transfers?status=pending')}
          />
        ) : null}
      </DashboardMetricGrid>
      <DashboardTodoCard
        title={t('dashboard.warehouse.todos')}
        description={t('dashboard.warehouse.todosDescription')}
        items={[
          ...(draftCountsEnabled
            ? [
                {
                  label: t('dashboard.warehouse.todo.draftInbounds'),
                  to: withCompany('/functions/warehouse/inbounds?status=draft'),
                  icon: ArrowDownToLine,
                  count: draftInbounds.data,
                },
                {
                  label: t('dashboard.warehouse.todo.draftOutbounds'),
                  to: withCompany(
                    '/functions/warehouse/outbounds?status=draft',
                  ),
                  icon: ArrowUpFromLine,
                  count: draftOutbounds.data,
                },
              ]
            : []),
          ...(documents.can
            ? [
                {
                  label: t('dashboard.warehouse.todo.approvedIn'),
                  to: withCompany(
                    '/functions/warehouse/inbounds?status=approved',
                  ),
                  icon: ArrowDownToLine,
                  count: approvedIn.data,
                },
                {
                  label: t('dashboard.warehouse.todo.approvedOut'),
                  to: withCompany(
                    '/functions/warehouse/outbounds?status=approved',
                  ),
                  icon: ArrowUpFromLine,
                  count: approvedOut.data,
                },
              ]
            : []),
          ...(transfers.can
            ? [
                {
                  label: t('dashboard.warehouse.todo.executeTransfers'),
                  to: withCompany(
                    '/functions/warehouse/transfers?status=approved',
                  ),
                  icon: ArrowLeftRight,
                  count: approvedTransfers.data,
                },
              ]
            : []),
          ...(counts.can
            ? [
                {
                  label: t('dashboard.warehouse.todo.counting'),
                  to: withCompany(
                    '/functions/warehouse/counts?status=counting',
                  ),
                  icon: ClipboardCheck,
                  count: counting.data,
                },
              ]
            : []),
          ...(documentsCreate.can
            ? [
                {
                  label: t('dashboard.warehouse.todo.inbound'),
                  to: withCompany('/functions/warehouse/inbounds/new'),
                  icon: ArrowDownToLine,
                },
                {
                  label: t('dashboard.warehouse.todo.outbound'),
                  to: withCompany('/functions/warehouse/outbounds/new'),
                  icon: ArrowUpFromLine,
                },
              ]
            : []),
          ...(inventory.can
            ? [
                {
                  label: t('dashboard.warehouse.todo.inventory'),
                  to: withCompany('/functions/warehouse/inventory'),
                  icon: Boxes,
                  count: inventoryCount.data,
                },
              ]
            : []),
        ]}
      />
      <div className='grid gap-4 xl:grid-cols-2'>
        {documents.can ? (
          <DashboardTableCard
            title={t('dashboard.warehouse.recentInbounds')}
            description={t('dashboard.warehouse.recentInboundsDescription')}
            columns={[
              t('dashboard.common.code'),
              t('dashboard.common.type'),
              t('dashboard.common.status'),
              t('dashboard.common.date'),
            ]}
            isLoading={recentInbounds.isPending}
            isError={recentInbounds.isError}
            onRetry={() => void recentInbounds.refetch()}
            isEmpty={recentInbounds.data?.length === 0}
            footer={
              <DashboardViewAll
                to={withCompany('/functions/warehouse/inbounds')}
              >
                {t('dashboard.viewAll')}
              </DashboardViewAll>
            }
          >
            {recentInbounds.data?.map((row) => (
              <TableRow key={row.id}>
                <TableCell className='font-medium'>
                  <Link
                    to={withCompany(`/functions/warehouse/inbounds/${row.id}`)}
                    className='text-primary underline-offset-4 hover:underline'
                  >
                    {row.code}
                  </Link>
                </TableCell>
                <TableCell>{t(`execution.kinds.${row.kind}`)}</TableCell>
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
        {documents.can ? (
          <DashboardTableCard
            title={t('dashboard.warehouse.recentOutbounds')}
            description={t('dashboard.warehouse.recentOutboundsDescription')}
            columns={[
              t('dashboard.common.code'),
              t('dashboard.common.type'),
              t('dashboard.common.status'),
              t('dashboard.common.date'),
            ]}
            isLoading={recentOutbounds.isPending}
            isError={recentOutbounds.isError}
            onRetry={() => void recentOutbounds.refetch()}
            isEmpty={recentOutbounds.data?.length === 0}
            footer={
              <DashboardViewAll
                to={withCompany('/functions/warehouse/outbounds')}
              >
                {t('dashboard.viewAll')}
              </DashboardViewAll>
            }
          >
            {recentOutbounds.data?.map((row) => (
              <TableRow key={row.id}>
                <TableCell className='font-medium'>
                  <Link
                    to={withCompany(`/functions/warehouse/outbounds/${row.id}`)}
                    className='text-primary underline-offset-4 hover:underline'
                  >
                    {row.code}
                  </Link>
                </TableCell>
                <TableCell>{t(`execution.kinds.${row.kind}`)}</TableCell>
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
      </div>

      <WarehouseOverviewCharts
        subjectId={subjectId}
        canDocuments={documents.can}
        canInventory={inventory.can}
      />
    </PageContainer>
  );
}
