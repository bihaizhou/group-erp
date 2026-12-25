import { useCallback, useMemo, useState } from 'react';
import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQuery } from '@tanstack/react-query';
import type { EChartsOption, LineSeriesOption } from 'echarts';
import { SlidersHorizontal } from 'lucide-react';
import { useReadIdentity } from '#hooks/use-read-identity';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '#components/ui/popover';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import { EChartBox } from '#components/echart-box';
import { useChartThemeVersion } from '#lib/chart-tokens';
import type {
  PerformanceReport,
  ProjectPerformance,
} from '../../../shared/operations.js';
import { useProjectNames } from '../../company/company-labels.js';
import { CompanyName } from '../../company/company-names.js';
import { resolveQuietChartTones } from './chart-tones.js';
import { projectDailySeries } from './performance-model.js';

interface TrendPoint {
  date: string;
  weighbillTons: number | null;
  processedTons: number | null;
}

type MultiMetric = 'processed' | 'intake' | 'hourly';
type SingleMetric = 'flow' | 'hourly';

const MAX_DEFAULT_PROJECTS = 6;

const round = (v: number | null, digits = 2) =>
  v == null ? null : Number(v.toFixed(digits));

export function OperationsTrendChart({
  subjectId,
  date,
  points,
  projects,
  allProjects,
  access,
  picked,
}: {
  points?: TrendPoint[];
  projects?: ProjectPerformance[];
  allProjects?: ProjectPerformance[];
  access?: PerformanceReport['access'];
  picked?: string[];
  date: string;
  subjectId?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const { identity, ready } = useReadIdentity();
  const names = useProjectNames();
  const [days, setDays] = useState<7 | 14 | 30>(30);
  const [multiMetric, setMultiMetric] = useState<MultiMetric>('processed');
  const [singleMetric, setSingleMetric] = useState<SingleMetric>('flow');
  const [customSelection, setCustomSelection] = useState<string[] | null>(null);
  const themeVersion = useChartThemeVersion();

  const hasProjects = Array.isArray(projects);
  const multi = hasProjects && projects.length > 1;
  const singleProject =
    hasProjects && projects.length === 1 ? projects[0] : undefined;
  const pool = useMemo(
    () => (allProjects?.length ? allProjects : (projects ?? [])),
    [allProjects, projects],
  );

  const query = useQuery({
    enabled: ready && !points && !hasProjects,
    placeholderData: undefined,
    retry: false,
    staleTime: 60_000,
    queryKey: ['slag-trends', subjectId || 'all', days, date, identity],
    queryFn: ({ signal }) =>
      api.request<{ data: { days: number; series: TrendPoint[] } }>({
        path: 'slag/trends',
        query: {
          ...(subjectId ? { subjectId } : {}),
          days,
          date,
        },
        signal,
      }),
  });

  const c = useCallback(
    (key: string, options?: Record<string, unknown>) =>
      t('operations.insights.charts.' + key, options),
    [t],
  );

  const visibleProjects = useMemo(() => {
    if (!projects) return [];
    if (picked?.length) return projects.filter((p) => picked.includes(p.id));
    return projects;
  }, [projects, picked]);

  const activeMultiMetric: MultiMetric =
    multiMetric === 'hourly' && !access?.shifts ? 'processed' : multiMetric;
  const activeSingleMetric: SingleMetric =
    singleMetric === 'hourly' && !access?.shifts ? 'flow' : singleMetric;

  const multiModel = useMemo(() => {
    if (!multi) return null;
    return projectDailySeries(
      pool,
      visibleProjects,
      date,
      days,
      activeMultiMetric,
    );
  }, [multi, pool, visibleProjects, date, days, activeMultiMetric]);

  const activeProjects = useMemo(() => {
    if (!multiModel) return [];
    return [...multiModel.projects]
      .filter((s) => s.hasData)
      .sort((a, b) => b.total - a.total);
  }, [multiModel]);

  const selectedIds = useMemo(() => {
    if (!activeProjects.length) return [];
    if (customSelection !== null) {
      const valid = new Set(activeProjects.map((p) => p.id));
      return customSelection.filter((id) => valid.has(id));
    }
    return activeProjects
      .slice(0, picked?.length ? activeProjects.length : MAX_DEFAULT_PROJECTS)
      .map((p) => p.id);
  }, [activeProjects, customSelection, picked?.length]);

  const singleProcessedModel = useMemo(() => {
    if (!singleProject) return null;
    return projectDailySeries(pool, [singleProject], date, days, 'processed');
  }, [singleProject, pool, date, days]);

  const singleIntakeModel = useMemo(() => {
    if (!singleProject) return null;
    return projectDailySeries(pool, [singleProject], date, days, 'intake');
  }, [singleProject, pool, date, days]);

  const singleHourlyModel = useMemo(() => {
    if (!singleProject || activeSingleMetric === 'flow') return null;
    return projectDailySeries(pool, [singleProject], date, days, 'hourly');
  }, [singleProject, pool, date, days, activeSingleMetric]);

  const legacySeries = useMemo(
    () => points?.slice(-days) ?? query.data?.data?.series ?? [],
    [points, days, query.data?.data?.series],
  );

  const labelFor = useCallback(
    (id: string) => {
      const caption = names.get(id);
      if (caption?.label) return caption.label;
      const found = pool.find((p) => p.id === id);
      return found?.name || found?.code || id;
    },
    [names, pool],
  );
  const fullNameFor = useCallback(
    (id: string) => {
      const caption = names.get(id);
      if (caption?.full) return caption.full;
      const found = pool.find((p) => p.id === id);
      return found?.name || found?.code || id;
    },
    [names, pool],
  );

  const multiUnit =
    activeMultiMetric === 'hourly'
      ? t('operations.unitTon') + '/h'
      : t('operations.unitTon');

  const multiRefLabel =
    activeMultiMetric === 'hourly' ? c('refWeighted') : c('refAvg');

  const { option, empty, emptyText, csvExport } = useMemo(() => {
    void themeVersion;
    const tones = resolveQuietChartTones();
    const linePalette = [
      { color: tones.blue, type: 'solid' as const },
      { color: tones.ink, type: 'solid' as const },
      { color: tones.ink, type: [2, 3] as number[] },
      { color: tones.slate, type: [6, 3] as number[] },
      { color: tones.blue, type: [7, 3] as number[] },
      { color: tones.mutedColor, type: 'solid' as const },
    ];
    const formatNum = (v: unknown) =>
      typeof v === 'number'
        ? v.toLocaleString(i18n.language, { maximumFractionDigits: 2 })
        : '—';

    if (multi && multiModel) {
      const chosen = activeProjects.filter((s) => selectedIds.includes(s.id));
      const fullByLabel = new Map(
        chosen.map((s) => [labelFor(s.id), fullNameFor(s.id)]),
      );
      const lineSeries: LineSeriesOption[] = chosen.map((s, idx) => {
        const st = linePalette[idx % linePalette.length];
        return {
          name: labelFor(s.id),
          type: 'line',
          connectNulls: false,
          symbol: 'circle',
          // With gaps on both sides there is no line segment to draw.
          showAllSymbol: true,
          symbolSize: (_, { dataIndex: i }) =>
            s.values[i - 1] == null && s.values[i + 1] == null ? 8 : 0,
          itemStyle: { color: st.color },
          lineStyle: { width: 1.5, color: st.color, type: st.type },
          data: s.values.map((v) => round(v)),
        };
      });
      if (multiModel.hasReference) {
        lineSeries.push({
          name: multiRefLabel,
          type: 'line',
          connectNulls: false,
          symbol: 'none',
          z: 1,
          itemStyle: { color: tones.refLine },
          lineStyle: {
            width: 1.25,
            type: 'dashed',
            color: tones.refLine,
          },
          data: multiModel.reference.map((v) => round(v)),
        });
      }
      const opt: EChartsOption = {
        animation: false,
        tooltip: {
          trigger: 'axis',
          confine: true,
          renderMode: 'richText',
          valueFormatter: (v) =>
            typeof v === 'number' ? `${formatNum(v)} ${multiUnit}` : '—',
        },
        legend: {
          bottom: 0,
          type: 'scroll',
          textStyle: { color: tones.mutedColor, fontSize: 11 },
          tooltip: {
            show: true,
            formatter: (params: { name: string }) =>
              fullByLabel.get(params.name) || params.name,
          },
        },
        grid: { top: 24, left: 10, right: 14, bottom: 34, containLabel: true },
        xAxis: {
          type: 'category',
          data: multiModel.dates.map((d) => d.slice(5)),
          axisLabel: { color: tones.mutedColor, fontSize: 11 },
          axisLine: { lineStyle: { color: tones.borderColor } },
          axisTick: { show: false },
        },
        yAxis: {
          type: 'value',
          name: multiUnit,
          nameTextStyle: { color: tones.mutedColor, fontSize: 11 },
          axisLabel: { color: tones.mutedColor, fontSize: 11 },
          splitLine: {
            lineStyle: { color: tones.borderColor, opacity: 0.55 },
          },
        },
        series: lineSeries,
      };
      const csv = {
        fileName: `operations-project-trend-${activeMultiMetric}-${days}d`,
        columns: [
          { key: 'date', label: t('enterprise.print.date') },
          ...chosen.map((s) => ({ key: s.id, label: fullNameFor(s.id) })),
          ...(multiModel.hasReference
            ? [{ key: 'ref', label: multiRefLabel }]
            : []),
        ],
        rows: multiModel.dates.map((dt, idx) => {
          const row: Record<string, unknown> = { date: dt };
          for (const s of chosen) row[s.id] = round(s.values[idx]);
          if (multiModel.hasReference)
            row.ref = round(multiModel.reference[idx]);
          return row;
        }),
      };
      const noPick = activeProjects.length > 0 && chosen.length === 0;
      return {
        option: opt,
        empty: !activeProjects.length || noPick,
        emptyText: noPick ? c('pickProjects') : undefined,
        csvExport: csv,
      };
    }

    if (singleProject && singleProcessedModel && singleIntakeModel) {
      if (activeSingleMetric === 'flow') {
        const intakeVals = singleIntakeModel.projects[0]?.values ?? [];
        const procVals = singleProcessedModel.projects[0]?.values ?? [];
        const refLabel = c('refAvg');
        const hasAny =
          intakeVals.some((v) => v !== null) ||
          procVals.some((v) => v !== null);
        const series: EChartsOption['series'] = [
          {
            name: t('enterprise.charts.weighbillTons'),
            type: 'bar',
            barMaxWidth: 16,
            itemStyle: {
              color: tones.mist,
              borderRadius: [2, 2, 0, 0],
            },
            data: intakeVals.map((v) => round(v)),
          },
          {
            name: t('enterprise.charts.processedTons'),
            type: 'line',
            showAllSymbol: true,
            symbolSize: (_, { dataIndex: i }) =>
              procVals[i - 1] == null && procVals[i + 1] == null ? 7 : 4,
            itemStyle: { color: tones.blue },
            lineStyle: { width: 1.75, color: tones.blue },
            data: procVals.map((v) => round(v)),
          },
        ];
        if (singleProcessedModel.hasReference) {
          series.push({
            name: refLabel,
            type: 'line',
            connectNulls: false,
            symbol: 'none',
            z: 1,
            itemStyle: { color: tones.refLine },
            lineStyle: {
              width: 1.25,
              type: 'dashed',
              color: tones.refLine,
            },
            data: singleProcessedModel.reference.map((v) => round(v)),
          });
        }
        const opt: EChartsOption = {
          animation: false,
          tooltip: {
            trigger: 'axis',
            confine: true,
            renderMode: 'richText',
          },
          legend: {
            bottom: 0,
            type: 'scroll',
            textStyle: { color: tones.mutedColor, fontSize: 11 },
          },
          grid: {
            top: 24,
            left: 10,
            right: 14,
            bottom: 34,
            containLabel: true,
          },
          xAxis: {
            type: 'category',
            data: singleProcessedModel.dates.map((d) => d.slice(5)),
            axisLabel: { color: tones.mutedColor, fontSize: 11 },
            axisLine: { lineStyle: { color: tones.borderColor } },
            axisTick: { show: false },
          },
          yAxis: {
            type: 'value',
            name: t('operations.unitTon'),
            nameTextStyle: { color: tones.mutedColor, fontSize: 11 },
            axisLabel: { color: tones.mutedColor, fontSize: 11 },
            splitLine: {
              lineStyle: { color: tones.borderColor, opacity: 0.55 },
            },
          },
          series,
        };
        const csv = {
          fileName: `operations-trend-${days}d`,
          columns: [
            { key: 'date', label: t('enterprise.print.date') },
            {
              key: 'weighbillTons',
              label: t('enterprise.charts.weighbillTons'),
            },
            {
              key: 'processedTons',
              label: t('enterprise.charts.processedTons'),
            },
            ...(singleProcessedModel.hasReference
              ? [{ key: 'ref', label: refLabel }]
              : []),
          ],
          rows: singleProcessedModel.dates.map((dt, idx) => ({
            date: dt,
            weighbillTons: round(intakeVals[idx]),
            processedTons: round(procVals[idx]),
            ...(singleProcessedModel.hasReference
              ? { ref: round(singleProcessedModel.reference[idx]) }
              : {}),
          })),
        };
        return {
          option: opt,
          empty: !hasAny,
          emptyText: undefined,
          csvExport: csv,
        };
      }

      if (singleHourlyModel) {
        const vals = singleHourlyModel.projects[0]?.values ?? [];
        const unit = t('operations.unitTon') + '/h';
        const seriesName = c('metricHourly');
        const refLabel = c('refWeighted');
        const series: LineSeriesOption[] = [
          {
            name: seriesName,
            type: 'line',
            connectNulls: false,
            showAllSymbol: true,
            symbolSize: (_, { dataIndex: i }) =>
              vals[i - 1] == null && vals[i + 1] == null ? 7 : 4,
            itemStyle: { color: tones.blue },
            lineStyle: { width: 1.75, color: tones.blue },
            data: vals.map((v) => round(v)),
          },
        ];
        if (singleHourlyModel.hasReference) {
          series.push({
            name: refLabel,
            type: 'line',
            connectNulls: false,
            symbol: 'none',
            z: 1,
            itemStyle: { color: tones.refLine },
            lineStyle: {
              width: 1.25,
              type: 'dashed',
              color: tones.refLine,
            },
            data: singleHourlyModel.reference.map((v) => round(v)),
          });
        }
        const opt: EChartsOption = {
          animation: false,
          tooltip: {
            trigger: 'axis',
            confine: true,
            renderMode: 'richText',
            valueFormatter: (v) =>
              typeof v === 'number' ? `${formatNum(v)} ${unit}` : '—',
          },
          legend: {
            bottom: 0,
            textStyle: { color: tones.mutedColor, fontSize: 11 },
          },
          grid: {
            top: 24,
            left: 10,
            right: 14,
            bottom: 34,
            containLabel: true,
          },
          xAxis: {
            type: 'category',
            data: singleHourlyModel.dates.map((d) => d.slice(5)),
            axisLabel: { color: tones.mutedColor, fontSize: 11 },
            axisLine: { lineStyle: { color: tones.borderColor } },
            axisTick: { show: false },
          },
          yAxis: {
            type: 'value',
            name: unit,
            nameTextStyle: { color: tones.mutedColor, fontSize: 11 },
            axisLabel: { color: tones.mutedColor, fontSize: 11 },
            splitLine: {
              lineStyle: { color: tones.borderColor, opacity: 0.55 },
            },
          },
          series,
        };
        const csv = {
          fileName: `operations-trend-hourly-${days}d`,
          columns: [
            { key: 'date', label: t('enterprise.print.date') },
            { key: 'value', label: seriesName },
            ...(singleHourlyModel.hasReference
              ? [{ key: 'ref', label: refLabel }]
              : []),
          ],
          rows: singleHourlyModel.dates.map((dt, idx) => ({
            date: dt,
            value: round(vals[idx]),
            ...(singleHourlyModel.hasReference
              ? { ref: round(singleHourlyModel.reference[idx]) }
              : {}),
          })),
        };
        return {
          option: opt,
          empty: !vals.some((v) => v !== null),
          emptyText: undefined,
          csvExport: csv,
        };
      }
    }

    const hasAnyValues = legacySeries.some(
      (p) => p.weighbillTons != null || p.processedTons != null,
    );
    const opt: EChartsOption = {
      animation: false,
      tooltip: { trigger: 'axis', confine: true, renderMode: 'richText' },
      legend: {
        bottom: 0,
        textStyle: { color: tones.mutedColor, fontSize: 11 },
      },
      grid: { top: 24, left: 10, right: 14, bottom: 34, containLabel: true },
      xAxis: {
        type: 'category',
        data: legacySeries.map((p) => p.date.slice(5)),
        axisLabel: { color: tones.mutedColor, fontSize: 11 },
        axisLine: { lineStyle: { color: tones.borderColor } },
        axisTick: { show: false },
      },
      yAxis: [
        {
          type: 'value',
          name: t('operations.unitTon'),
          nameTextStyle: { color: tones.mutedColor, fontSize: 11 },
          axisLabel: { color: tones.mutedColor, fontSize: 11 },
          splitLine: {
            lineStyle: { color: tones.borderColor, opacity: 0.55 },
          },
        },
      ],
      series: [
        {
          name: t('enterprise.charts.weighbillTons'),
          type: 'bar',
          barMaxWidth: 16,
          itemStyle: { color: tones.mist, borderRadius: [2, 2, 0, 0] },
          data: legacySeries.map((p) => p.weighbillTons),
        },
        {
          name: t('enterprise.charts.processedTons'),
          type: 'line',
          symbolSize: 4,
          itemStyle: { color: tones.blue },
          lineStyle: { width: 1.75, color: tones.blue },
          data: legacySeries.map((p) => p.processedTons),
        },
      ],
    };
    return {
      option: opt,
      empty:
        !!(points || !query.isPending) &&
        (!legacySeries.length || !hasAnyValues),
      emptyText: undefined,
      csvExport: {
        fileName: `operations-trend-${days}d`,
        columns: [
          { key: 'date', label: t('enterprise.print.date') },
          { key: 'weighbillTons', label: t('enterprise.charts.weighbillTons') },
          { key: 'processedTons', label: t('enterprise.charts.processedTons') },
        ],
        rows: legacySeries.map((p) => ({
          date: p.date,
          weighbillTons: p.weighbillTons,
          processedTons: p.processedTons,
        })),
      },
    };
  }, [
    themeVersion,
    multi,
    multiModel,
    activeProjects,
    selectedIds,
    multiRefLabel,
    multiUnit,
    activeMultiMetric,
    days,
    singleProject,
    singleProcessedModel,
    singleIntakeModel,
    singleHourlyModel,
    activeSingleMetric,
    legacySeries,
    points,
    query.isPending,
    i18n.language,
    t,
    c,
    labelFor,
    fullNameFor,
  ]);

  const multiMetrics: { key: MultiMetric; label: string }[] = [
    { key: 'processed', label: c('metricProcessed') },
    { key: 'intake', label: c('metricIntake') },
    ...(access?.shifts
      ? [{ key: 'hourly' as const, label: c('metricHourly') }]
      : []),
  ];

  const singleMetrics: { key: SingleMetric; label: string }[] = [
    { key: 'flow', label: c('metricFlow') },
    ...(access?.shifts
      ? [{ key: 'hourly' as const, label: c('metricHourly') }]
      : []),
  ];

  const toggleProject = (id: string) => {
    const next = selectedIds.includes(id)
      ? selectedIds.filter((item) => item !== id)
      : [...selectedIds, id];
    setCustomSelection(next);
  };

  return (
    <Card className='ops-panel' data-operations-trend-chart=''>
      <CardHeader className='flex flex-row flex-wrap items-start justify-between gap-2 pb-2'>
        <div className='min-w-0 space-y-1'>
          <CardTitle className='text-base'>
            {multi
              ? c('trendTitle', { days, date })
              : t('operations.flowTitle', { days, date })}
          </CardTitle>
          <CardDescription>
            {multi
              ? c('trendHint')
              : singleProject && pool.length > 1
                ? c('singleTrendHint')
                : t('operations.flowHint')}
          </CardDescription>
        </div>
        <div className='flex flex-wrap items-center gap-4'>
          {multi && (
            <div className='ops-tab-line' role='group'>
              {multiMetrics.map((m) => (
                <button
                  key={m.key}
                  type='button'
                  aria-pressed={activeMultiMetric === m.key}
                  onClick={() => {
                    setMultiMetric(m.key);
                    setCustomSelection(null);
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}
          {singleProject && singleMetrics.length > 1 && (
            <div className='ops-tab-line' role='group'>
              {singleMetrics.map((m) => (
                <button
                  key={m.key}
                  type='button'
                  aria-pressed={activeSingleMetric === m.key}
                  onClick={() => setSingleMetric(m.key)}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}
          <div className='ops-tab-line' role='group'>
            {([7, 14, 30] as const).map((d) => (
              <button
                key={d}
                type='button'
                aria-pressed={days === d}
                onClick={() => setDays(d)}
              >
                {t(`enterprise.charts.days${d}`)}
              </button>
            ))}
          </div>
          {multi && activeProjects.length > MAX_DEFAULT_PROJECTS && (
            <Popover>
              <PopoverTrigger render={<Button variant='outline' size='sm' />}>
                <SlidersHorizontal />
                {c('pickProjectsBtn', {
                  n: selectedIds.length,
                  total: activeProjects.length,
                })}
              </PopoverTrigger>
              <PopoverContent align='end' className='w-64 space-y-2 p-3'>
                <div className='flex items-center justify-between text-xs'>
                  <Button
                    type='button'
                    size='sm'
                    variant='ghost'
                    onClick={() =>
                      setCustomSelection(activeProjects.map((p) => p.id))
                    }
                  >
                    {c('selectAll')}
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    variant='ghost'
                    onClick={() => setCustomSelection([])}
                  >
                    {c('selectNone')}
                  </Button>
                </div>
                <div className='max-h-56 space-y-1 overflow-auto'>
                  {activeProjects.map((s) => (
                    <label
                      key={s.id}
                      className='flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-muted'
                    >
                      <Checkbox
                        checked={selectedIds.includes(s.id)}
                        onCheckedChange={() => toggleProject(s.id)}
                      />
                      <CompanyName
                        caption={names.get(s.id)}
                        fallback={labelFor(s.id)}
                      />
                    </label>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
          )}
        </div>
      </CardHeader>
      <CardContent>
        <EChartBox
          option={option}
          height={252}
          loading={!points && !hasProjects && query.isPending}
          empty={empty}
          emptyText={emptyText}
          exportFileName={csvExport.fileName}
          csvExport={csvExport}
        />
      </CardContent>
    </Card>
  );
}
