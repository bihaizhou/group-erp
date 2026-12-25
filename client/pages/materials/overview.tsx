import { RecordLink } from '#components/record-link';
import { requestQueue, statusKey, pathFor, type Row } from './model.js';
import { useMaterialCan } from './hooks.js';
import { useTranslation } from '@nocobase/i18n/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import {
  BookOpen,
  ClipboardList,
  PackageOpen,
  Ruler,
  SlidersHorizontal,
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

type MaterialRow = {
  id: string;
  code: string;
  name: string;
  status: string;
  updatedAt: string;
};

type RequestRow = Row & { createdAt: string };

export default function MaterialsOverviewPage() {
  const { t, i18n } = useTranslation();
  const { refresh, busy } = useDashboardRefresh();
  const skusRead = useCan({
    resource: { type: 'composite', id: 'materials.skus' },
    action: 'read',
  });
  const catalogRead = useCan({
    resource: { type: 'composite', id: 'materials.catalog' },
    action: 'read',
  });
  const skusWrite = useCan({
    resource: { type: 'composite', id: 'materials.skus' },
    action: 'update',
  });
  const namesRead = useCan({
    resource: { type: 'composite', id: 'materials.names' },
    action: 'read',
  });
  const templatesRead = useCan({
    resource: { type: 'composite', id: 'materials.templates' },
    action: 'read',
  });
  const unitsRead = useCan({
    resource: { type: 'composite', id: 'materials.units' },
    action: 'read',
  });
  const requests = useCan({
    resource: { type: 'composite', id: 'materials.requests' },
    action: 'read',
  });

  const requestUpdate = useMaterialCan('requests'),
    requestReview = useMaterialCan('requests', 'review'),
    skuReview = useMaterialCan('skus', 'review'),
    ruleReview = useMaterialCan('unitRules', 'review'),
    referenceReview = useMaterialCan('references', 'review');
  const queue = requestQueue(
    skusWrite.can && requestUpdate.can,
    requestReview.can,
  );
  const matchQuery: Record<string, string> = queue
    ? { queue }
    : { status: 'pending' };
  const requestPath = (id: string) =>
    pathFor('requests') +
    '/' +
    id +
    '?from=overview&status=' +
    (queue || 'pending');
  const skuPath = (id: string) => pathFor('skus') + '/' + id + '?from=overview';
  const matchPath = pathFor('requests') + '?status=' + (queue || 'pending');
  const matchTitle = queue
    ? t('materials.flow.' + queue)
    : t('dashboard.materials.metrics.pendingRequests');
  const ready =
    requests.can &&
    !requestReview.isPending &&
    !requestUpdate.isPending &&
    !skusWrite.isPending;
  // Match the list's catalog fallback. The public catalog already filters out inactive SKUs.
  const catalogOnly = !skusRead.isPending && !skusRead.can && catalogRead.can;
  const materialPath = catalogOnly ? 'materials/catalog' : 'materials/skus';
  const canListMaterials = skusRead.can || catalogOnly;
  const skuCount = useDashboardCount(
    'materials',
    'activeSkus',
    materialPath,
    { status: 'active' },
    skusRead.can,
  );
  const nameCount = useDashboardCount(
    'materials',
    'names',
    'materials/names',
    { status: 'active' },
    namesRead.can,
  );
  const templateCount = useDashboardCount(
    'materials',
    'templates',
    'materials/templates',
    { status: 'active' },
    templatesRead.can,
  );
  const pendingRequests = useDashboardCount(
    'materials',
    'pendingRequests',
    'materials/requests',
    matchQuery,
    ready,
  );
  const recentSkus = useDashboardList<MaterialRow>(
    'materials',
    'recentSkus',
    materialPath,
    {},
    canListMaterials,
  );
  const recentRequests = useDashboardList<RequestRow>(
    'materials',
    'recentRequests',
    'materials/requests',
    matchQuery,
    ready,
  );

  return (
    <PageContainer className='performance-board space-y-4'>
      <PageHeader
        title={t('dashboard.materials.title')}
        description={t(
          catalogOnly && !requests.can
            ? 'dashboard.materials.catalogOverview'
            : 'dashboard.materials.description',
        )}
        actions={<DashboardRefresh busy={busy} onClick={refresh} />}
      />
      <DashboardMetricGrid>
        {requests.can ? (
          <DashboardMetric
            label={matchTitle}
            value={pendingRequests.data}
            isLoading={pendingRequests.isPending}
            icon={ClipboardList}
            to={matchPath}
          />
        ) : null}
        {canListMaterials ? (
          <DashboardMetric
            label={t('dashboard.materials.metrics.activeSkus')}
            value={catalogOnly ? recentSkus.total : skuCount.data}
            isLoading={catalogOnly ? recentSkus.isPending : skuCount.isPending}
            icon={PackageOpen}
            to={
              catalogOnly
                ? '/functions/warehouse/materials'
                : '/functions/warehouse/materials?status=active'
            }
          />
        ) : null}
        {namesRead.can ? (
          <DashboardMetric
            label={t('dashboard.materials.metrics.names')}
            value={nameCount.data}
            isLoading={nameCount.isPending}
            icon={BookOpen}
            to='/functions/warehouse/materials/names'
          />
        ) : null}
        {templatesRead.can ? (
          <DashboardMetric
            label={t('dashboard.materials.metrics.templates')}
            value={templateCount.data}
            isLoading={templateCount.isPending}
            icon={SlidersHorizontal}
            to='/functions/warehouse/materials/templates'
          />
        ) : null}
      </DashboardMetricGrid>
      <DashboardTodoCard
        title={t('dashboard.materials.todos')}
        description={t(
          catalogOnly && !requests.can
            ? 'materials.catalogDescription'
            : 'dashboard.materials.todosDescription',
        )}
        items={[
          ...(catalogOnly
            ? [
                {
                  label: t('materials.catalog'),
                  to: '/functions/warehouse/materials',
                  icon: BookOpen,
                },
              ]
            : []),
          ...(skusWrite.can
            ? [
                {
                  label: t('dashboard.materials.todo.newSku'),
                  to: '/functions/warehouse/materials/new',
                  icon: PackageOpen,
                },
              ]
            : []),
          ...(skusWrite.can
            ? [
                {
                  label: t('materials.flow.drafts'),
                  to: pathFor('skus') + '?status=draft',
                  icon: PackageOpen,
                },
              ]
            : []),
          ...(
            [
              ['skus', skuReview.can],
              ['unitRules', ruleReview.can],
              ['references', referenceReview.can],
            ] as const
          )
            .filter(([, can]) => can)
            .map(([kind]) => ({
              label: t('materials.flow.check', {
                kind: t('materials.kinds.' + kind),
              }),
              to: pathFor(kind) + '?status=pending',
              icon: ClipboardList,
            })),
          ...(namesRead.can
            ? [
                {
                  label: t('dashboard.materials.todo.names'),
                  to: '/functions/warehouse/materials/names',
                  icon: BookOpen,
                },
              ]
            : []),
          ...(unitsRead.can
            ? [
                {
                  label: t('dashboard.materials.todo.units'),
                  to: '/functions/warehouse/materials/units',
                  icon: Ruler,
                },
              ]
            : []),
          ...(requests.can
            ? [
                {
                  label: matchTitle,
                  to: matchPath,
                  icon: ClipboardList,
                  count: pendingRequests.data,
                },
              ]
            : []),
        ]}
      />
      <div className='grid gap-4 2xl:grid-cols-2'>
        {requests.can ? (
          <DashboardTableCard
            title={matchTitle}
            description={t('dashboard.materials.requestsDescription')}
            columns={[
              t('dashboard.common.code'),
              t('dashboard.common.name'),
              t('dashboard.common.status'),
              t('dashboard.common.date'),
            ]}
            isLoading={recentRequests.isPending}
            isError={recentRequests.isError}
            onRetry={() => void recentRequests.refetch()}
            isEmpty={recentRequests.data?.length === 0}
            footer={
              <DashboardViewAll to={matchPath}>
                {t('dashboard.viewAll')}
              </DashboardViewAll>
            }
          >
            {recentRequests.data?.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <RecordLink to={requestPath(row.id)}>{row.code}</RecordLink>
                </TableCell>
                <TableCell>
                  <RecordLink to={requestPath(row.id)}>{row.name}</RecordLink>
                  {row.source && (
                    <span className='block text-xs text-muted-foreground'>
                      {t('materials.flow.origin', {
                        code: row.source.documentCode,
                        line: row.source.lineNo,
                        attempt: row.source.attempt,
                      })}
                    </span>
                  )}
                </TableCell>
                <TableCell>{t(statusKey(row))}</TableCell>
                <TableCell className='text-muted-foreground'>
                  {formatDashboardDate(row.createdAt, i18n.language)}
                </TableCell>
              </TableRow>
            ))}
          </DashboardTableCard>
        ) : null}
        {canListMaterials ? (
          <DashboardTableCard
            title={t('dashboard.materials.recentSkus')}
            description={t('dashboard.materials.recentSkusDescription')}
            columns={[
              t('dashboard.common.materialCode'),
              t('dashboard.common.name'),
              t('dashboard.common.status'),
              t('dashboard.common.date'),
            ]}
            isLoading={recentSkus.isPending}
            isError={recentSkus.isError}
            onRetry={() => void recentSkus.refetch()}
            isEmpty={recentSkus.data?.length === 0}
            footer={
              <DashboardViewAll to='/functions/warehouse/materials'>
                {t('dashboard.viewAll')}
              </DashboardViewAll>
            }
          >
            {recentSkus.data?.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <RecordLink to={skuPath(row.id)}>{row.code}</RecordLink>
                </TableCell>
                <TableCell>
                  <RecordLink to={skuPath(row.id)}>{row.name}</RecordLink>
                </TableCell>
                <TableCell>
                  <DashboardStatus status={row.status} />
                </TableCell>
                <TableCell className='text-muted-foreground'>
                  {formatDashboardDate(row.updatedAt, i18n.language)}
                </TableCell>
              </TableRow>
            ))}
          </DashboardTableCard>
        ) : null}
      </div>
    </PageContainer>
  );
}
