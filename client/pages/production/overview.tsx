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
import { ProductionOverviewCharts } from '#components/module-charts';
import { businessDate } from '#lib/business-date';

type Unit = {
  id: string;
  subjectId?: string;
  code: string;
  name: string;
};

type ShiftReportMaterial = {
  role: string;
  outputType?: 'metal' | 'sand' | null;
  skuName?: string | null;
  skuCode?: string | null;
  unit?: string;
  quantity: string;
};

type ShiftReport = {
  id: string;
  reportDate: string;
  shift: string;
  status: string;
  runtimeMinutes: number | string;
  materials?: ShiftReportMaterial[];
};

const processed = (row: ShiftReport) =>
  (row.materials ?? [])
    .filter((material) => material.role === 'feedstock')
    .reduce((total, material) => total + Number(material.quantity || 0), 0);

const outputPriority = (material: ShiftReportMaterial): number => {
  const label = `${material.skuName ?? ''} ${material.skuCode ?? ''}`;
  // Check high-value metals BEFORE sand keywords so e.g. 铜砂 sorts first.
  if (/铜|(?:^|[^a-z])cu(?:[^a-z]|$)/i.test(label)) return 0;
  if (/铝|(?:^|[^a-z])al(?:[^a-z]|$)/i.test(label)) return 1;
  if (
    /铁|金属|锌|铅|不锈钢|(?:^|[^a-z])(?:fe|zn)(?:[^a-z]|$)/i.test(label) ||
    material.outputType === 'metal'
  )
    return 2;
  if (
    material.outputType === 'sand' ||
    material.role === 'byproduct' ||
    /砂|沙|石|尾渣|sand/i.test(label)
  )
    return 4;
  return 3;
};

const outputParts = (row: ShiftReport): string[] =>
  (row.materials ?? [])
    .filter(
      (material) =>
        (material.role === 'product' || material.role === 'byproduct') &&
        Number(material.quantity || 0) > 0,
    )
    .map((material, index) => ({
      material,
      index,
      priority: outputPriority(material),
    }))
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .map(
      ({ material }) =>
        `${material.skuName ?? material.skuCode ?? ''} ${material.quantity}${material.unit ?? ''}`.trim(),
    );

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
  const productionLink = (page: string) =>
    `/functions/production/${page}?subjectId=${encodeURIComponent(subjectId)}`;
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

  const todayReportsQuery = useQuery({
    queryKey: ['moduleDashboard', 'production', `today-all-${unitId}`, today],
    queryFn: ({ signal }) =>
      api.request<{
        data: { data?: ShiftReport[]; rows?: ShiftReport[] } | ShiftReport[];
      }>({
        path: 'production/shift-reports',
        query: { unitId, reportDate: today, page: 1, pageSize: 100 },
        signal,
      }),
    enabled: Boolean(unitId),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const todayReportRows: ShiftReport[] = useMemo(() => {
    const raw = todayReportsQuery.data?.data;
    if (Array.isArray(raw)) return raw;
    return raw?.data ?? raw?.rows ?? [];
  }, [todayReportsQuery.data]);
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
        todayReportRows.reduce((total, row) => total + processed(row), 0),
      ),
      reports: todayReportRows.length,
      confirmed: todayReportRows.filter((row) => row.status === 'confirmed')
        .length,
      runtime: round(sum(todayReportRows, 'runtimeMinutes')),
    }),
    [todayReportRows],
  );
  const unitName = units.find((unit) => unit.id === unitId)?.name;

  return (
    <PageContainer className='performance-board space-y-4'>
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
          {todayReportsQuery.isSuccess &&
            todayReportRows.length === 0 &&
            unitName && (
              <p className='rounded-lg border bg-muted/40 p-3 text-sm'>
                {t('handoff.when', { date: today, unit: unitName })}
              </p>
            )}
          <DashboardMetricGrid>
            {showField('processed') ? (
              <DashboardMetric
                label={t('dashboard.production.metrics.processed')}
                value={totals.processed}
                unit={t('operations.unitTon')}
                isLoading={todayReportsQuery.isPending}
                icon={ClipboardCheck}
              />
            ) : null}
            {showField('reports') ? (
              <DashboardMetric
                label={t('dashboard.production.metrics.reports')}
                value={totals.reports}
                isLoading={todayReportsQuery.isPending}
                icon={FileText}
              />
            ) : null}
            {showField('confirmed') ? (
              <DashboardMetric
                label={t('dashboard.production.metrics.confirmed')}
                value={totals.confirmed}
                isLoading={todayReportsQuery.isPending}
                icon={ClipboardCheck}
              />
            ) : null}
            {showField('runtime') ? (
              <DashboardMetric
                label={t('dashboard.production.metrics.runtime')}
                value={totals.runtime}
                unit={t('production.minuteUnit')}
                isLoading={todayReportsQuery.isPending}
                icon={CalendarDays}
              />
            ) : null}
          </DashboardMetricGrid>
          <ProductionOverviewCharts subjectId={subjectId} unitId={unitId} />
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
                <DashboardViewAll to={productionLink('shift-reports')}>
                  {t('dashboard.viewAll')}
                </DashboardViewAll>
              ) : undefined
            }
          >
            {recentReports.data?.map((row) => {
              const parts = outputParts(row);
              const fullSummary = parts.length ? parts.join('；') : '—';
              return (
                <TableRow key={row.id}>
                  <TableCell className='font-medium'>
                    {formatDashboardDate(row.reportDate, i18n.language)}
                  </TableCell>
                  <TableCell>{t(`production.shifts.${row.shift}`)}</TableCell>
                  {showField('processed') ? (
                    <TableCell data-figure='key' className='tabular-nums'>
                      {processed(row).toLocaleString(i18n.language)}
                    </TableCell>
                  ) : null}
                  <TableCell
                    className='max-w-md whitespace-normal break-words text-sm'
                    title={parts.length ? fullSummary : undefined}
                  >
                    {parts.length ? (
                      <div className='flex flex-wrap gap-1'>
                        {parts.map((part, idx) => (
                          <span
                            key={`${idx}:${part}`}
                            className='inline-flex rounded bg-muted/60 px-1.5 py-0.5 text-xs tabular-nums'
                          >
                            {part}
                          </span>
                        ))}
                      </div>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell>
                    <DashboardStatus status={row.status} />
                  </TableCell>
                </TableRow>
              );
            })}
          </DashboardTableCard>
          <DashboardTodoCard
            title={t('dashboard.production.todos')}
            description={t('dashboard.production.todosDescription')}
            items={[
              ...(canReport.can
                ? [
                    {
                      label: t('dashboard.production.todo.report'),
                      to: productionLink('report'),
                      icon: ClipboardCheck,
                    },
                  ]
                : []),
              ...(canShiftReports.can
                ? [
                    {
                      label: t('production.shiftReports'),
                      to: productionLink('shift-reports'),
                      icon: FileText,
                    },
                  ]
                : []),
              ...(canSchedules.can
                ? [
                    {
                      label: t('dashboard.production.todo.schedules'),
                      to: productionLink('schedules'),
                      icon: CalendarDays,
                    },
                  ]
                : []),
              ...(canSetup.can
                ? [
                    {
                      label: t('production.setup'),
                      to: productionLink('setup'),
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
