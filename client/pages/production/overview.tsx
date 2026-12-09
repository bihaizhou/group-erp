import { useMemo, useState } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useApiClient } from '@nocobase/app-client';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import {
  CalendarDays,
  ClipboardCheck,
  FileText,
  Settings2,
} from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import {
  DashboardMetric,
  DashboardMetricGrid,
  DashboardRefresh,
  DashboardStatus,
  DashboardTableCard,
  DashboardTodoCard,
  DashboardViewAll,
  formatDashboardDate,
  useDashboardList,
  useDashboardRefresh,
} from '#components/module-dashboard/index';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#components/ui/select';
import { TableCell, TableRow } from '#components/ui/table';
import { businessDate } from '#lib/business-date';

type Unit = {
  id: string;
  subjectId?: string;
  code: string;
  name: string;
};

type ShiftReport = {
  id: string;
  reportDate: string;
  shift: string;
  status: string;
  runtimeMinutes: number | string;
  materials?: {
    role: string;
    skuName?: string | null;
    skuCode?: string | null;
    unit?: string;
    quantity: string;
  }[];
};

const processed = (row: ShiftReport) =>
  (row.materials ?? [])
    .filter((material) => material.role === 'feedstock')
    .reduce((total, material) => total + Number(material.quantity || 0), 0);

const outputSummary = (row: ShiftReport) => {
  const parts = (row.materials ?? [])
    .filter(
      (material) =>
        (material.role === 'product' || material.role === 'byproduct') &&
        Number(material.quantity || 0) > 0,
    )
    .map(
      (material) =>
        `${material.skuName ?? material.skuCode ?? ''} ${material.quantity}${material.unit ?? ''}`,
    );
  return parts.length ? parts.join('；') : '—';
};

const sum = (
  rows: readonly ShiftReport[] | undefined,
  field: keyof ShiftReport,
) => (rows ?? []).reduce((total, row) => total + Number(row[field] || 0), 0);

const round = (value: number) => Math.round(value * 100) / 100;

export default function ProductionOverviewPage() {
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const canShiftReports = useCan({
    resource: { type: 'page', id: 'production-shift-reports' },
    action: 'access',
  });
  const canReport = useCan({
    resource: { type: 'page', id: 'production-report' },
    action: 'access',
  });
  const canSchedules = useCan({
    resource: { type: 'page', id: 'production-schedules' },
    action: 'access',
  });
  const canSetup = useCan({
    resource: { type: 'page', id: 'production-setup' },
    action: 'access',
  });
  const pageFields = usePageFieldVisibility('production-overview');
  const showField = (field: string) =>
    pageFields.visible('production.overview', field);
  const [params] = useSearchParams();
  const subjectId = params.get('subjectId') ?? '';
  const { refresh, busy } = useDashboardRefresh();
  const [selectedUnitId, setSelectedUnitId] = useState('');
  const setup = useQuery({
    queryKey: ['moduleDashboard', 'production', 'setup', subjectId],
    queryFn: ({ signal }) =>
      api.request<{ data: { units: Unit[] } }>({
        path: 'production/setup',
        query: { subjectId },
        signal,
      }),
    enabled: Boolean(subjectId),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const allUnits = setup.data?.data.units ?? [];
  const units = subjectId
    ? allUnits.filter((unit) => !unit.subjectId || unit.subjectId === subjectId)
    : allUnits;
  const unitId =
    selectedUnitId && units.some((unit) => unit.id === selectedUnitId)
      ? selectedUnitId
      : (units[0]?.id ?? '');
  const [today] = useState(() => businessDate());

  const todayReports = useDashboardList<ShiftReport>(
    'production',
    `today-${unitId}`,
    'production/shift-reports',
    { unitId, reportDate: today },
    Boolean(unitId),
    'nested',
  );
  const recentReports = useDashboardList<ShiftReport>(
    'production',
    `recent-${unitId}`,
    'production/shift-reports',
    { unitId },
    Boolean(unitId),
    'nested',
  );

  const totals = useMemo(
    () => ({
      processed: round(
        (todayReports.data ?? []).reduce(
          (total, row) => total + processed(row),
          0,
        ),
      ),
      reports: todayReports.data?.length ?? 0,
      confirmed:
        todayReports.data?.filter((row) => row.status === 'confirmed').length ??
        0,
      runtime: round(sum(todayReports.data, 'runtimeMinutes')),
    }),
    [todayReports.data],
  );
  const unitName = units.find((unit) => unit.id === unitId)?.name;

  return (
    <PageContainer>
      <PageHeader
        title={t('dashboard.production.title')}
        description={t('dashboard.production.description')}
        actions={
          <div className='flex flex-wrap items-center gap-2'>
            {units.length > 1 ? (
              <Select
                items={units.map((unit) => ({
                  value: unit.id,
                  label: unit.name,
                }))}
                value={unitId}
                onValueChange={(value) => setSelectedUnitId(value ?? '')}
              >
                <SelectTrigger aria-label={t('dashboard.production.unit')}>
                  <SelectValue>{unitName}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {units.map((unit) => (
                      <SelectItem key={unit.id} value={unit.id}>
                        {unit.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            ) : null}
            <DashboardRefresh busy={busy} onClick={refresh} />
          </div>
        }
      />
      {setup.isError ? (
        <p className='text-sm text-muted-foreground'>
          {t('dashboard.loadFailed')}
        </p>
      ) : !setup.isPending && !units.length ? (
        <p className='text-sm text-muted-foreground'>
          {t('dashboard.production.noUnits')}
        </p>
      ) : (
        <>
          <DashboardMetricGrid>
            {showField('processed') ? (
              <DashboardMetric
                label={t('dashboard.production.metrics.processed')}
                value={totals.processed}
                isLoading={todayReports.isPending}
                icon={ClipboardCheck}
              />
            ) : null}
            {showField('reports') ? (
              <DashboardMetric
                label={t('dashboard.production.metrics.reports')}
                value={totals.reports}
                isLoading={todayReports.isPending}
                icon={FileText}
              />
            ) : null}
            {showField('confirmed') ? (
              <DashboardMetric
                label={t('dashboard.production.metrics.confirmed')}
                value={totals.confirmed}
                isLoading={todayReports.isPending}
                icon={ClipboardCheck}
              />
            ) : null}
            {showField('runtime') ? (
              <DashboardMetric
                label={t('dashboard.production.metrics.runtime')}
                value={totals.runtime}
                isLoading={todayReports.isPending}
                icon={CalendarDays}
              />
            ) : null}
          </DashboardMetricGrid>
          <DashboardTableCard
            title={t('dashboard.production.recentReports')}
            description={
              unitName
                ? `${unitName} · ${t('dashboard.production.recentReportsDescription')}`
                : t('dashboard.production.recentReportsDescription')
            }
            columns={[
              t('dashboard.common.date'),
              t('dashboard.common.shift'),
              ...(showField('processed')
                ? [t('dashboard.common.processed')]
                : []),
              t('production.outputSummaryCol'),
              t('dashboard.common.status'),
            ]}
            isLoading={recentReports.isPending}
            isError={recentReports.isError}
            onRetry={() => void recentReports.refetch()}
            isEmpty={recentReports.data?.length === 0}
            footer={
              canShiftReports.can ? (
                <DashboardViewAll to='/functions/production/shift-reports'>
                  {t('dashboard.viewAll')}
                </DashboardViewAll>
              ) : undefined
            }
          >
            {recentReports.data?.map((row) => (
              <TableRow key={row.id}>
                <TableCell className='font-medium'>
                  {formatDashboardDate(row.reportDate, i18n.language)}
                </TableCell>
                <TableCell>{t(`production.shifts.${row.shift}`)}</TableCell>
                {showField('processed') ? (
                  <TableCell className='tabular-nums'>
                    {processed(row).toLocaleString(i18n.language)}
                  </TableCell>
                ) : null}
                <TableCell className='max-w-72 truncate text-sm'>
                  {outputSummary(row)}
                </TableCell>
                <TableCell>
                  <DashboardStatus status={row.status} />
                </TableCell>
              </TableRow>
            ))}
          </DashboardTableCard>
          <DashboardTodoCard
            title={t('dashboard.production.todos')}
            description={t('dashboard.production.todosDescription')}
            items={[
              ...(canReport.can
                ? [
                    {
                      label: t('dashboard.production.todo.report'),
                      to: '/functions/production/report',
                      icon: ClipboardCheck,
                    },
                  ]
                : []),
              ...(canShiftReports.can
                ? [
                    {
                      label: t('production.shiftReports'),
                      to: '/functions/production/shift-reports',
                      icon: FileText,
                    },
                  ]
                : []),
              ...(canSchedules.can
                ? [
                    {
                      label: t('dashboard.production.todo.schedules'),
                      to: '/functions/production/schedules',
                      icon: CalendarDays,
                    },
                  ]
                : []),
              ...(canSetup.can
                ? [
                    {
                      label: t('production.setup'),
                      to: '/functions/production/setup',
                      icon: Settings2,
                    },
                  ]
                : []),
            ]}
          />
        </>
      )}
    </PageContainer>
  );
}
