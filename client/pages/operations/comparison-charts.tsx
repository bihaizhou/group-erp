import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import type { BarSeriesOption, EChartsOption, LineSeriesOption } from 'echarts';
import { EChartBox } from '#components/echart-box';
import { useChartThemeVersion } from '#lib/chart-tokens';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import type {
  PerformanceReport,
  ProjectPerformance,
} from '../../../shared/operations.js';
import { useProjectNames } from '../../company/company-labels.js';
import { resolveQuietChartTones, type QuietChartTones } from './chart-tones.js';
import {
  projectComparison,
  type Contribution,
  type ProductFlowGroup,
  type ProjectComparisonRow,
} from './performance-model.js';

const round = (v: number | null | undefined, digits = 2) =>
  v == null ? null : Number(v.toFixed(digits));

interface LegendMetricItem<K extends string> {
  key: K;
  label: string;
  color: string;
  kind?: 'bar' | 'line';
}

function MetricRefLegend<K extends string>({
  items,
  activeKey,
  onSelect,
  refSummary,
}: {
  items: LegendMetricItem<K>[];
  activeKey?: K;
  onSelect?: (key: K) => void;
  refSummary?: string | null;
}) {
  return (
    <div className='ops-metric-legend' data-metric-legend=''>
      {items.map((item) => {
        const active = activeKey === item.key;
        const swatch =
          item.kind === 'line' ? (
            <svg aria-hidden width={18} height={12} className='shrink-0'>
              <line
                x1={0}
                y1={6}
                x2={18}
                y2={6}
                stroke={item.color}
                strokeWidth={1.5}
              />
              <circle
                cx={9}
                cy={6}
                r={2.5}
                fill='var(--card)'
                stroke={item.color}
                strokeWidth={1.5}
              />
            </svg>
          ) : (
            <span
              aria-hidden
              className='ops-legend-swatch'
              style={{ background: item.color }}
            />
          );
        if (!onSelect) {
          return (
            <span key={item.key} className='ops-legend-static'>
              {swatch}
              {item.label}
            </span>
          );
        }
        return (
          <button
            key={item.key}
            type='button'
            className='ops-legend-btn'
            aria-pressed={active}
            data-ref-metric={item.key}
            onClick={() => onSelect(item.key)}
          >
            {swatch}
            {item.label}
          </button>
        );
      })}
      {refSummary && (
        <span className='ops-legend-ref' data-active-ref-summary=''>
          <span aria-hidden className='ops-legend-dash' />
          {refSummary}
        </span>
      )}
    </div>
  );
}

function refMarkLine(
  value: number | null,
  labelText: string,
  tones: QuietChartTones,
  showLabel = true,
): BarSeriesOption['markLine'] {
  if (value == null) return undefined;
  return {
    silent: true,
    symbol: 'none',
    lineStyle: {
      type: 'dashed',
      width: 1.25,
      color: tones.refLine,
    },
    label: showLabel
      ? {
          show: true,
          position: 'end',
          distance: 6,
          formatter: labelText,
          color: tones.mutedColor,
          fontSize: 11,
        }
      : { show: false },
    data: [{ yAxis: value }],
  };
}

type SlagMetric = 'intake' | 'processed' | 'slagStock';

/**
 * Combined raw-slag production, inbound, and raw-slag inventory chart (tons).
 * Monthly target is surfaced in the card header summary and tooltip so large
 * full-month targets (e.g. 15,000 t) never crush early-month daily/MTD bars.
 * Clicking any metric bar or legend item dynamically switches the horizontal
 * dashed consolidated reference line.
 */
export function SlagOverviewChart({
  report,
  allProjects,
  single,
}: {
  report: PerformanceReport;
  allProjects: ProjectPerformance[];
  single: boolean;
}) {
  const { t, i18n } = useTranslation();
  const names = useProjectNames();
  const themeVersion = useChartThemeVersion();
  const [activeMetric, setActiveMetric] = useState<SlagMetric>('processed');

  const c = useCallback(
    (key: string, options?: Record<string, unknown>) =>
      t('operations.insights.charts.' + key, options),
    [t],
  );
  const ton = t('operations.unitTon');
  const fmt = useCallback(
    (v: number, digits = 0) =>
      v.toLocaleString(i18n.language, { maximumFractionDigits: digits }),
    [i18n.language],
  );

  const model = useMemo(
    () =>
      projectComparison(
        allProjects,
        report.projects,
        [],
        report.date,
        report.horizon,
      ),
    [allProjects, report.projects, report.date, report.horizon],
  );

  const labelFor = useCallback(
    (id: string) => {
      const caption = names.get(id);
      const found = allProjects.find((p) => p.id === id);
      return caption?.label || found?.name || found?.code || id;
    },
    [names, allProjects],
  );
  const fullFor = useCallback(
    (id: string) => {
      const caption = names.get(id);
      const found = allProjects.find((p) => p.id === id);
      return caption?.full || found?.name || found?.code || id;
    },
    [names, allProjects],
  );

  const rows = useMemo(
    () =>
      model.rows
        .filter(
          (r) =>
            r.intake != null ||
            r.processed != null ||
            r.slagStock != null ||
            r.target != null,
        )
        .sort(
          (a, b) =>
            (b.processed ?? -1) - (a.processed ?? -1) ||
            (b.intake ?? -1) - (a.intake ?? -1),
        ),
    [model.rows],
  );

  const showStock = rows.some((r) => r.slagStock != null);
  const showTarget =
    report.horizon === 'month' &&
    report.access.targets &&
    rows.some((r) => r.target != null);

  const availableKeys = useMemo<SlagMetric[]>(() => {
    const keys: SlagMetric[] = ['intake', 'processed'];
    if (showStock) keys.push('slagStock');
    return keys;
  }, [showStock]);

  const effectiveMetric: SlagMetric = availableKeys.includes(activeMetric)
    ? activeMetric
    : 'processed';

  const { option, csvExport, legendItems, refSummary, seriesKeyByName } =
    useMemo(() => {
      void themeVersion;
      const tones = resolveQuietChartTones();
      const labelsMap: Record<SlagMetric, string> = {
        intake: c('slagInbound'),
        processed: c('slagProcessed'),
        slagStock: c('slagStock'),
      };
      const colorsMap: Record<SlagMetric, string> = {
        intake: tones.slate,
        processed: tones.blue,
        slagStock: tones.ink,
      };
      const refsMap: Record<SlagMetric, number | null> = {
        intake: round(model.references.intake, 1),
        processed: round(model.references.processed, 1),
        slagStock: round(model.references.slagStock, 1),
      };
      const items: LegendMetricItem<SlagMetric>[] = availableKeys.map((k) => ({
        key: k,
        label: labelsMap[k],
        color: colorsMap[k],
        kind: 'bar',
      }));
      const byName = new Map<string, SlagMetric>(
        availableKeys.map((k) => [labelsMap[k], k]),
      );

      if (single) {
        const row = rows[0];
        const categories = availableKeys.map((k) => labelsMap[k]);
        const own = availableKeys.map((k) => (row ? round(row[k], 1) : null));
        const refs = availableKeys.map((k) => refsMap[k]);
        const hasRef = refs.some((v) => v != null);
        const series: EChartsOption['series'] = [
          {
            name: row ? labelFor(row.id) : c('slagProcessed'),
            type: 'bar',
            barMaxWidth: 38,
            data: own.map((v, idx) => ({
              value: v,
              itemStyle: {
                color: colorsMap[availableKeys[idx]],
                borderRadius: [2, 2, 0, 0],
              },
            })),
            label: {
              show: true,
              position: 'top',
              color: tones.textColor,
              textBorderColor: tones.cardBg,
              textBorderWidth: 3,
              fontSize: 11,
              formatter: ({ value }: { value: unknown }) =>
                typeof value === 'number' ? fmt(value) : '',
            },
          },
        ];
        if (hasRef) {
          series.push({
            name: c('refAvg'),
            type: 'scatter',
            symbol: 'rect',
            symbolSize: [28, 3],
            z: 10,
            itemStyle: { color: tones.refLine },
            data: refs,
          });
        }
        return {
          legendItems: items,
          refSummary: hasRef ? c('refAvg') : null,
          seriesKeyByName: byName,
          option: {
            animation: false,
            tooltip: {
              trigger: 'axis',
              confine: true,
              renderMode: 'richText',
              valueFormatter: (v) =>
                typeof v === 'number' ? `${fmt(v, 1)} ${ton}` : '—',
            },
            legend: { show: false },
            grid: {
              top: 26,
              left: 12,
              right: 20,
              bottom: 12,
              containLabel: true,
            },
            xAxis: {
              type: 'category',
              data: categories,
              axisLabel: { color: tones.textColor, fontSize: 12 },
              axisLine: { lineStyle: { color: tones.borderColor } },
              axisTick: { show: false },
            },
            yAxis: {
              type: 'value',
              name: ton,
              nameTextStyle: { color: tones.mutedColor, fontSize: 11 },
              axisLabel: { color: tones.mutedColor, fontSize: 11 },
              splitLine: {
                lineStyle: { color: tones.borderColor, opacity: 0.55 },
              },
            },
            series,
          } satisfies EChartsOption,
          csvExport: {
            fileName: `operations-slag-single-${report.horizon}`,
            columns: [
              { key: 'metric', label: t('operations.insights.item') },
              { key: 'value', label: `${ton}` },
              ...(hasRef ? [{ key: 'ref', label: c('refAvg') }] : []),
            ],
            rows: [
              ...categories.map((metric, idx) => ({
                metric,
                value: own[idx],
                ...(hasRef ? { ref: refs[idx] } : {}),
              })),
              ...(showTarget && row?.target != null
                ? [
                    {
                      metric: c('slagTarget'),
                      value: round(row.target, 1),
                      ...(hasRef
                        ? { ref: round(model.references.target, 1) }
                        : {}),
                    },
                  ]
                : []),
            ],
          },
        };
      }

      const activeRefVal = refsMap[effectiveMetric];
      const activeRefText =
        activeRefVal != null
          ? `${labelsMap[effectiveMetric]} ${fmt(activeRefVal)}`
          : null;
      const summary =
        activeRefVal != null
          ? c('metricRefSummary', {
              metric: labelsMap[effectiveMetric],
              value: `${fmt(activeRefVal)} ${ton}`,
            })
          : null;
      const labels = rows.map((r) => labelFor(r.id));
      const rotate = labels.length > 6 ? 20 : 0;

      const series: BarSeriesOption[] = availableKeys.map((key) => ({
        name: labelsMap[key],
        type: 'bar',
        barMaxWidth: 22,
        barGap: '20%',
        itemStyle: {
          color: colorsMap[key],
          borderRadius: [2, 2, 0, 0],
        },
        data: rows.map((r) => round(r[key], 1)),
        markLine:
          key === effectiveMetric && activeRefVal != null
            ? refMarkLine(
                activeRefVal,
                c('meanShort', { value: fmt(activeRefVal) }),
                tones,
              )
            : undefined,
      }));

      return {
        legendItems: items,
        refSummary: summary,
        seriesKeyByName: byName,
        option: {
          animation: false,
          tooltip: {
            trigger: 'axis',
            axisPointer: { type: 'shadow' },
            confine: true,
            renderMode: 'richText',
            formatter: (params) => {
              const list = Array.isArray(params) ? params : [params];
              const idx =
                (list[0] as { dataIndex?: number } | undefined)?.dataIndex ??
                -1;
              const row = rows[idx];
              if (!row) return '';
              const lines = [fullFor(row.id)];
              for (const k of availableKeys) {
                const val = row[k];
                const ref = refsMap[k];
                const refPart =
                  ref != null
                    ? ` (${c('meanShort', { value: fmt(ref) })})`
                    : '';
                lines.push(
                  `${labelsMap[k]}: ${val != null ? `${fmt(val, 1)} ${ton}` : '—'}${refPart}`,
                );
              }
              if (showTarget && row.target != null) {
                lines.push(`${c('slagTarget')}: ${fmt(row.target, 1)} ${ton}`);
              }
              if (row.targetPct != null) {
                lines.push(
                  `${c('targetCardTitle')}: ${fmt(row.targetPct, 1)}%`,
                );
              }
              return lines.join('\n');
            },
          },
          legend: { show: false },
          grid: {
            top: 24,
            left: 10,
            right: activeRefText ? 84 : 18,
            bottom: 12,
            containLabel: true,
          },
          xAxis: {
            type: 'category',
            data: labels,
            axisLabel: {
              color: tones.textColor,
              fontSize: 12,
              interval: 0,
              rotate,
            },
            axisLine: { lineStyle: { color: tones.borderColor } },
            axisTick: { show: false },
          },
          yAxis: {
            type: 'value',
            name: ton,
            nameTextStyle: { color: tones.mutedColor, fontSize: 11 },
            axisLabel: { color: tones.mutedColor, fontSize: 11 },
            splitLine: {
              lineStyle: { color: tones.borderColor, opacity: 0.55 },
            },
          },
          series,
        } satisfies EChartsOption,
        csvExport: {
          fileName: `operations-slag-${report.horizon}`,
          columns: [
            { key: 'company', label: t('operations.board.company') },
            ...availableKeys.map((k) => ({ key: k, label: labelsMap[k] })),
            ...(showTarget ? [{ key: 'target', label: c('slagTarget') }] : []),
          ],
          rows: rows.map((r) => ({
            company: fullFor(r.id),
            intake: round(r.intake, 1),
            processed: round(r.processed, 1),
            slagStock: round(r.slagStock, 1),
            ...(showTarget ? { target: round(r.target, 1) } : {}),
          })),
        },
      };
    }, [
      themeVersion,
      availableKeys,
      effectiveMetric,
      showTarget,
      model.references,
      rows,
      single,
      report.horizon,
      labelFor,
      fullFor,
      c,
      fmt,
      ton,
      t,
    ]);

  const singleRow = single ? rows[0] : undefined;
  const headerProgress = single
    ? [
        showTarget && singleRow?.target != null
          ? `${c('slagTarget')} ${fmt(singleRow.target)} ${ton}`
          : null,
        singleRow?.targetPct != null
          ? `${c('targetCardTitle')} ${fmt(singleRow.targetPct, 1)}%`
          : null,
        singleRow?.targetPct != null
          ? c('paceShort', { value: `${fmt(model.pace, 1)}%` })
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : [
        refSummary,
        showTarget && model.references.targetPct != null
          ? `${c('targetCardTitle')} ${fmt(model.references.targetPct, 1)}%`
          : null,
      ]
        .filter(Boolean)
        .join(' · ');

  return (
    <Card className='ops-panel' data-slag-overview-chart=''>
      <CardHeader className='flex flex-row flex-wrap items-baseline justify-between gap-2 pb-1'>
        <div className='min-w-0'>
          <CardTitle className='text-sm font-semibold'>
            {c('slagTitle')}
          </CardTitle>
          <CardDescription>
            {single ? c('slagSingleHint') : c('slagMultiHint')}
          </CardDescription>
        </div>
        {headerProgress ? (
          <span className='text-xs text-muted-foreground tabular-nums'>
            {headerProgress}
          </span>
        ) : null}
      </CardHeader>
      <CardContent className='space-y-2.5'>
        <EChartBox
          option={option}
          height={252}
          empty={!rows.length}
          emptyText={t('operations.insights.noData')}
          exportFileName={csvExport.fileName}
          csvExport={csvExport}
          onItemClick={
            !single
              ? ({ seriesName }) => {
                  const key = seriesName
                    ? seriesKeyByName.get(seriesName)
                    : undefined;
                  if (key) setActiveMetric(key);
                }
              : undefined
          }
        />
        {rows.length > 0 && (
          <MetricRefLegend
            items={legendItems}
            activeKey={single ? undefined : effectiveMetric}
            onSelect={single ? undefined : setActiveMetric}
            refSummary={refSummary}
          />
        )}
      </CardContent>
    </Card>
  );
}

type ProductMetric = 'inbound' | 'sales' | 'stock' | 'rate';

/**
 * Per-product monthly inbound, monthly sales, current stock (left axis bars)
 * and recovery rate (right axis line) in a single restrained combo chart.
 * Products stay strictly separated by SKU (no combined metal recovery rate).
 * Clicking any metric switches the consolidated dashed reference line to that
 * metric's axis and value.
 */
export function ProductFlowRateChart({
  groups,
  allProjects,
  single,
}: {
  groups: ProductFlowGroup[];
  allProjects: ProjectPerformance[];
  single: boolean;
}) {
  const { t, i18n } = useTranslation();
  const names = useProjectNames();
  const themeVersion = useChartThemeVersion();
  const [selectedId, setSelectedId] = useState<string>('');
  const [activeMetric, setActiveMetric] = useState<ProductMetric>('rate');

  const c = useCallback(
    (key: string, options?: Record<string, unknown>) =>
      t('operations.insights.charts.' + key, options),
    [t],
  );
  const fmt = useCallback(
    (v: number, digits = 2) =>
      v.toLocaleString(i18n.language, { maximumFractionDigits: digits }),
    [i18n.language],
  );

  const current = useMemo(() => {
    if (!groups.length) return null;
    return groups.find((g) => g.id === selectedId) ?? groups[0];
  }, [groups, selectedId]);

  const labelFor = useCallback(
    (id: string) => {
      const caption = names.get(id);
      const found = allProjects.find((p) => p.id === id);
      return caption?.label || found?.name || found?.code || id;
    },
    [names, allProjects],
  );
  const fullFor = useCallback(
    (id: string) => {
      const caption = names.get(id);
      const found = allProjects.find((p) => p.id === id);
      return caption?.full || found?.name || found?.code || id;
    },
    [names, allProjects],
  );

  const availableKeys = useMemo<ProductMetric[]>(() => {
    if (!current) return [];
    const keys: ProductMetric[] = [];
    if (current.rows.some((r) => r.inbound != null)) keys.push('inbound');
    if (current.rows.some((r) => r.sales != null)) keys.push('sales');
    if (current.rows.some((r) => r.stock != null)) keys.push('stock');
    if (!single && current.rows.some((r) => r.rate != null)) keys.push('rate');
    return keys;
  }, [current, single]);

  const effectiveMetric: ProductMetric = availableKeys.includes(activeMetric)
    ? activeMetric
    : availableKeys.includes('rate')
      ? 'rate'
      : (availableKeys[0] ?? 'inbound');

  const { option, csvExport, legendItems, refSummary, seriesKeyByName } =
    useMemo(() => {
      void themeVersion;
      const tones = resolveQuietChartTones();
      const emptyResult = {
        option: {} as EChartsOption,
        csvExport: undefined,
        legendItems: [] as LegendMetricItem<ProductMetric>[],
        refSummary: null as string | null,
        seriesKeyByName: new Map<string, ProductMetric>(),
      };
      if (!current) return emptyResult;

      const unit = current.unit || t('operations.unitTon');
      const rateDigits = current.isMetal ? 3 : 2;
      const labelsMap: Record<ProductMetric, string> = {
        inbound: c('productInbound'),
        sales: c('productSales'),
        stock: c('productStock'),
        rate: c('productRate'),
      };
      const colorsMap: Record<ProductMetric, string> = {
        inbound: tones.blue,
        sales: tones.slate,
        stock: tones.mist,
        rate: tones.ink,
      };
      const refsMap: Record<ProductMetric, number | null> = {
        inbound: round(current.references.inbound, 2),
        sales: round(current.references.sales, 2),
        stock: round(current.references.stock, 2),
        rate: round(current.references.rate, rateDigits),
      };

      const items: LegendMetricItem<ProductMetric>[] = availableKeys.map(
        (k) => ({
          key: k,
          label: labelsMap[k],
          color: colorsMap[k],
          kind: k === 'rate' ? 'line' : 'bar',
        }),
      );
      const byName = new Map<string, ProductMetric>(
        availableKeys.map((k) => [labelsMap[k], k]),
      );

      if (single) {
        const row = current.rows[0];
        const qtyKeys = availableKeys.filter((k) => k !== 'rate');
        const categories = qtyKeys.map((k) => labelsMap[k]);
        const own = qtyKeys.map((k) => (row ? round(row[k], 2) : null));
        const refs = qtyKeys.map((k) => refsMap[k]);
        const hasRef = refs.some((v) => v != null);
        const series: EChartsOption['series'] = [
          {
            name: current.name,
            type: 'bar',
            barMaxWidth: 38,
            data: own.map((v, idx) => ({
              value: v,
              itemStyle: {
                color: colorsMap[qtyKeys[idx]],
                borderRadius: [2, 2, 0, 0],
              },
            })),
            label: {
              show: true,
              position: 'top',
              color: tones.textColor,
              textBorderColor: tones.cardBg,
              textBorderWidth: 3,
              fontSize: 11,
              formatter: ({ value }: { value: unknown }) =>
                typeof value === 'number' ? fmt(value, 2) : '',
            },
          },
        ];
        if (hasRef) {
          series.push({
            name: c('refAvg'),
            type: 'scatter',
            symbol: 'rect',
            symbolSize: [28, 3],
            z: 10,
            itemStyle: { color: tones.refLine },
            data: refs,
          });
        }
        return {
          legendItems: items,
          refSummary: hasRef ? c('refAvg') : null,
          seriesKeyByName: byName,
          option: {
            animation: false,
            tooltip: {
              trigger: 'axis',
              confine: true,
              renderMode: 'richText',
              valueFormatter: (v) =>
                typeof v === 'number' ? `${fmt(v, 2)} ${unit}` : '—',
            },
            legend: { show: false },
            grid: {
              top: 26,
              left: 12,
              right: 20,
              bottom: 12,
              containLabel: true,
            },
            xAxis: {
              type: 'category',
              data: categories,
              axisLabel: { color: tones.textColor, fontSize: 12 },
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
          } satisfies EChartsOption,
          csvExport: {
            fileName: `operations-product-single-${current.code || current.id}`,
            columns: [
              { key: 'metric', label: t('operations.insights.item') },
              { key: 'value', label: unit },
              ...(hasRef ? [{ key: 'ref', label: c('refAvg') }] : []),
            ],
            rows: categories.map((metric, idx) => ({
              metric,
              value: own[idx],
              ...(hasRef ? { ref: refs[idx] } : {}),
            })),
          },
        };
      }

      const hasRate = availableKeys.includes('rate');
      const qtyKeys = availableKeys.filter((k) => k !== 'rate');
      const activeRefVal = refsMap[effectiveMetric];
      const activeRefUnit = effectiveMetric === 'rate' ? '%' : ` ${unit}`;
      const activeRefDigits = effectiveMetric === 'rate' ? rateDigits : 1;
      const summary =
        activeRefVal != null
          ? c('metricRefSummary', {
              metric: labelsMap[effectiveMetric],
              value: `${fmt(activeRefVal, activeRefDigits)}${activeRefUnit}`,
            })
          : null;
      const labels = current.rows.map((r) => labelFor(r.projectId));
      const rotate = labels.length > 6 ? 20 : 0;

      const series: (BarSeriesOption | LineSeriesOption)[] = qtyKeys.map(
        (key) => ({
          name: labelsMap[key],
          type: 'bar',
          yAxisIndex: 0,
          barMaxWidth: 22,
          barGap: '20%',
          itemStyle: {
            color: colorsMap[key],
            borderRadius: [2, 2, 0, 0],
          },
          data: current.rows.map((r) => round(r[key], 2)),
          markLine:
            key === effectiveMetric && activeRefVal != null
              ? refMarkLine(
                  activeRefVal,
                  `${fmt(activeRefVal, 1)}`,
                  tones,
                  !hasRate,
                )
              : undefined,
        }),
      );

      if (hasRate) {
        series.push({
          name: labelsMap.rate,
          type: 'line',
          yAxisIndex: qtyKeys.length ? 1 : 0,
          symbol: 'circle',
          symbolSize: 6,
          itemStyle: {
            color: tones.cardBg,
            borderColor: tones.ink,
            borderWidth: 1.6,
          },
          lineStyle: {
            color: tones.ink,
            width: 1.5,
          },
          label: {
            show: true,
            position: 'top',
            distance: 5,
            color: tones.textColor,
            textBorderColor: tones.cardBg,
            textBorderWidth: 2.5,
            fontSize: 11,
            formatter: ({ value }: { value: unknown }) =>
              typeof value === 'number' ? `${fmt(value, rateDigits)}%` : '',
          },
          data: current.rows.map((r) => round(r.rate, rateDigits)),
          markLine:
            effectiveMetric === 'rate' && activeRefVal != null
              ? refMarkLine(
                  activeRefVal,
                  `${fmt(activeRefVal, rateDigits)}%`,
                  tones,
                  !qtyKeys.length,
                )
              : undefined,
        });
      }

      const yAxes: EChartsOption['yAxis'] = [];
      if (qtyKeys.length) {
        yAxes.push({
          type: 'value',
          name: unit,
          nameTextStyle: { color: tones.mutedColor, fontSize: 11 },
          axisLabel: { color: tones.mutedColor, fontSize: 11 },
          splitLine: { lineStyle: { color: tones.borderColor, opacity: 0.55 } },
        });
      }
      if (hasRate) {
        yAxes.push({
          type: 'value',
          name: '%',
          scale: true,
          nameTextStyle: { color: tones.mutedColor, fontSize: 11 },
          axisLabel: {
            color: tones.mutedColor,
            fontSize: 11,
            formatter: (v: number) => `${fmt(v, current.isMetal ? 2 : 1)}%`,
          },
          splitLine: { show: !qtyKeys.length },
        });
      }

      return {
        legendItems: items,
        refSummary: summary,
        seriesKeyByName: byName,
        option: {
          animation: false,
          tooltip: {
            trigger: 'axis',
            axisPointer: { type: 'shadow' },
            confine: true,
            renderMode: 'richText',
            formatter: (params) => {
              const list = Array.isArray(params) ? params : [params];
              const idx =
                (list[0] as { dataIndex?: number } | undefined)?.dataIndex ??
                -1;
              const row = current.rows[idx];
              if (!row) return '';
              const lines = [`${fullFor(row.projectId)} · ${current.name}`];
              for (const k of availableKeys) {
                const val = row[k];
                const ref = refsMap[k];
                const suffix = k === 'rate' ? '%' : ` ${unit}`;
                const d = k === 'rate' ? rateDigits : 2;
                const refPart =
                  ref != null
                    ? ` (${c('refShort', { value: `${fmt(ref, d)}${suffix}` })})`
                    : '';
                lines.push(
                  `${labelsMap[k]}: ${val != null ? `${fmt(val, d)}${suffix}` : '—'}${refPart}`,
                );
              }
              return lines.join('\n');
            },
          },
          legend: { show: false },
          grid: {
            top: 26,
            left: 10,
            right: activeRefVal != null && !hasRate ? 70 : 18,
            bottom: 12,
            containLabel: true,
          },
          xAxis: {
            type: 'category',
            data: labels,
            axisLabel: {
              color: tones.textColor,
              fontSize: 12,
              interval: 0,
              rotate,
            },
            axisLine: { lineStyle: { color: tones.borderColor } },
            axisTick: { show: false },
          },
          yAxis: yAxes,
          series,
        } satisfies EChartsOption,
        csvExport: {
          fileName: `operations-product-flow-${current.code || current.id}`,
          columns: [
            { key: 'company', label: t('operations.board.company') },
            ...availableKeys.map((k) => ({ key: k, label: labelsMap[k] })),
          ],
          rows: current.rows.map((r) => ({
            company: fullFor(r.projectId),
            inbound: round(r.inbound, 2),
            sales: round(r.sales, 2),
            stock: round(r.stock, 2),
            rate: round(r.rate, rateDigits),
          })),
        },
      };
    }, [
      themeVersion,
      current,
      availableKeys,
      effectiveMetric,
      single,
      labelFor,
      fullFor,
      c,
      fmt,
      t,
    ]);

  if (!groups.length || !current) return null;

  const singleRow = single ? current.rows[0] : undefined;
  const singleRateDigits = current.isMetal ? 3 : 2;
  const singleDelta =
    single && singleRow?.rate != null && current.references.rate != null
      ? singleRow.rate - current.references.rate
      : null;

  return (
    <Card className='ops-panel' data-product-flow-chart=''>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3'>
        <div className='min-w-0'>
          <CardTitle className='text-sm font-semibold'>
            {c('productFlowTitle')}
          </CardTitle>
          <CardDescription>
            {single ? c('productFlowSingleHint') : c('productFlowMultiHint')}
          </CardDescription>
        </div>
        <div
          className='ops-tab-line'
          role='group'
          aria-label={c('productFlowTitle')}
        >
          {groups.map((g) => (
            <button
              key={g.id}
              type='button'
              aria-pressed={g.id === current.id}
              data-product-tab={g.code || g.id}
              onClick={() => setSelectedId(g.id)}
            >
              {g.name}
            </button>
          ))}
        </div>
      </CardHeader>
      <CardContent className='space-y-2.5 pt-1'>
        {single && singleRow?.rate != null && (
          <div className='flex flex-wrap items-baseline justify-between gap-2 text-xs tabular-nums'>
            <span className='font-medium text-foreground'>
              {current.name} · {c('ownRate')}{' '}
              <b>{fmt(singleRow.rate, singleRateDigits)}%</b>
            </span>
            {current.references.rate != null && (
              <span className='text-muted-foreground'>
                {c('refShort', {
                  value: `${fmt(current.references.rate, singleRateDigits)}%`,
                })}
                {singleDelta != null
                  ? ` (${singleDelta >= 0 ? '+' : ''}${fmt(singleDelta, singleRateDigits)} pp)`
                  : ''}
              </span>
            )}
          </div>
        )}
        <EChartBox
          option={option}
          height={252}
          empty={!availableKeys.length}
          emptyText={t('operations.insights.noData')}
          exportFileName={csvExport?.fileName}
          csvExport={csvExport}
          onItemClick={
            !single
              ? ({ seriesName }) => {
                  const key = seriesName
                    ? seriesKeyByName.get(seriesName)
                    : undefined;
                  if (key) setActiveMetric(key);
                }
              : undefined
          }
        />
        {availableKeys.length > 0 && (
          <MetricRefLegend
            items={legendItems}
            activeKey={single ? undefined : effectiveMetric}
            onSelect={single ? undefined : setActiveMetric}
            refSummary={refSummary}
          />
        )}
      </CardContent>
    </Card>
  );
}

type EconMetric = 'value' | 'unitCost' | 'margin';

/**
 * Combined per-ton economics chart showing 吨渣产值, 吨支出, and 吨利润
 * side by side in CNY/ton. Clicking any metric bar or legend item switches
 * the horizontal dashed consolidated reference line to that metric.
 */
export function UnitEconomicsChart({
  report,
  allProjects,
  products,
  canValue,
  single,
}: {
  report: PerformanceReport;
  allProjects: ProjectPerformance[];
  products: Contribution[];
  canValue: boolean;
  single: boolean;
}) {
  const { t, i18n } = useTranslation();
  const names = useProjectNames();
  const themeVersion = useChartThemeVersion();
  const [activeMetric, setActiveMetric] = useState<EconMetric>('margin');

  const c = useCallback(
    (key: string, options?: Record<string, unknown>) =>
      t('operations.insights.charts.' + key, options),
    [t],
  );
  const unitPerTon = t('operations.insights.unit');
  const fmt = useCallback(
    (v: number, digits = 2) =>
      v.toLocaleString(i18n.language, { maximumFractionDigits: digits }),
    [i18n.language],
  );

  const model = useMemo(
    () =>
      projectComparison(
        allProjects,
        report.projects,
        products,
        report.date,
        report.horizon,
      ),
    [allProjects, report.projects, products, report.date, report.horizon],
  );

  const labelFor = useCallback(
    (id: string) => {
      const caption = names.get(id);
      const found = allProjects.find((p) => p.id === id);
      return caption?.label || found?.name || found?.code || id;
    },
    [names, allProjects],
  );
  const fullFor = useCallback(
    (id: string) => {
      const caption = names.get(id);
      const found = allProjects.find((p) => p.id === id);
      return caption?.full || found?.name || found?.code || id;
    },
    [names, allProjects],
  );

  const metricValue = useCallback(
    (r: ProjectComparisonRow, key: EconMetric): number | null => {
      if (key === 'value') {
        if (canValue && report.horizon === 'month' && r.value != null) {
          return r.value;
        }
        return report.access.ledger ? r.unitRevenue : null;
      }
      return r[key];
    },
    [canValue, report.horizon, report.access.ledger],
  );

  const availableKeys = useMemo<EconMetric[]>(() => {
    const keys: EconMetric[] = [];
    if (model.rows.some((r) => metricValue(r, 'value') != null)) {
      keys.push('value');
    }
    if (report.access.ledger && model.rows.some((r) => r.unitCost != null)) {
      keys.push('unitCost');
    }
    if (report.access.ledger && model.rows.some((r) => r.margin != null)) {
      keys.push('margin');
    }
    return keys;
  }, [metricValue, report.access.ledger, model.rows]);

  const rows = useMemo(
    () =>
      model.rows
        .filter((r) => availableKeys.some((k) => metricValue(r, k) != null))
        .sort(
          (a, b) =>
            (b.margin ?? -Infinity) - (a.margin ?? -Infinity) ||
            (metricValue(b, 'value') ?? -Infinity) -
              (metricValue(a, 'value') ?? -Infinity),
        ),
    [model.rows, availableKeys, metricValue],
  );

  const effectiveMetric: EconMetric = availableKeys.includes(activeMetric)
    ? activeMetric
    : availableKeys.includes('margin')
      ? 'margin'
      : (availableKeys[0] ?? 'value');

  const { option, csvExport, legendItems, refSummary, seriesKeyByName } =
    useMemo(() => {
      void themeVersion;
      const tones = resolveQuietChartTones();
      const labelsMap: Record<EconMetric, string> = {
        value: c('valueCardTitle'),
        unitCost: c('tonExpense'),
        margin: c('tonProfit'),
      };
      const colorsMap: Record<EconMetric, string> = {
        value: tones.blue,
        unitCost: tones.slate,
        margin: tones.ink,
      };
      const valueRef =
        canValue && report.horizon === 'month' && model.references.value != null
          ? model.references.value
          : report.access.ledger
            ? model.references.unitRevenue
            : null;
      const refsMap: Record<EconMetric, number | null> = {
        value: round(valueRef, 2),
        unitCost: round(model.references.unitCost, 2),
        margin: round(model.references.margin, 2),
      };
      const items: LegendMetricItem<EconMetric>[] = availableKeys.map((k) => ({
        key: k,
        label: labelsMap[k],
        color: colorsMap[k],
        kind: 'bar',
      }));
      const byName = new Map<string, EconMetric>(
        availableKeys.map((k) => [labelsMap[k], k]),
      );

      if (single) {
        const row = rows[0];
        const categories = availableKeys.map((k) => labelsMap[k]);
        const own = availableKeys.map((k) =>
          row ? round(metricValue(row, k), 2) : null,
        );
        const refs = availableKeys.map((k) => refsMap[k]);
        const hasRef = refs.some((v) => v != null);
        const series: EChartsOption['series'] = [
          {
            name: row ? labelFor(row.id) : c('unitEconTitle'),
            type: 'bar',
            barMaxWidth: 38,
            data: own.map((v, idx) => ({
              value: v,
              itemStyle: {
                color: colorsMap[availableKeys[idx]],
                borderRadius: v != null && v < 0 ? [0, 0, 2, 2] : [2, 2, 0, 0],
              },
            })),
            label: {
              show: true,
              position: 'top',
              color: tones.textColor,
              textBorderColor: tones.cardBg,
              textBorderWidth: 3,
              fontSize: 11,
              formatter: ({ value }: { value: unknown }) =>
                typeof value === 'number' ? fmt(value, 1) : '',
            },
          },
        ];
        if (hasRef) {
          series.push({
            name: c('refWeighted'),
            type: 'scatter',
            symbol: 'rect',
            symbolSize: [28, 3],
            z: 10,
            itemStyle: { color: tones.refLine },
            data: refs,
          });
        }
        return {
          legendItems: items,
          refSummary: hasRef ? c('refWeighted') : null,
          seriesKeyByName: byName,
          option: {
            animation: false,
            tooltip: {
              trigger: 'axis',
              confine: true,
              renderMode: 'richText',
              valueFormatter: (v) =>
                typeof v === 'number' ? `${fmt(v, 2)} ${unitPerTon}` : '—',
            },
            legend: { show: false },
            grid: {
              top: 26,
              left: 12,
              right: 20,
              bottom: 12,
              containLabel: true,
            },
            xAxis: {
              type: 'category',
              data: categories,
              axisLabel: { color: tones.textColor, fontSize: 12 },
              axisLine: { lineStyle: { color: tones.borderColor } },
              axisTick: { show: false },
            },
            yAxis: {
              type: 'value',
              name: unitPerTon,
              nameTextStyle: { color: tones.mutedColor, fontSize: 11 },
              axisLabel: { color: tones.mutedColor, fontSize: 11 },
              splitLine: {
                lineStyle: { color: tones.borderColor, opacity: 0.55 },
              },
            },
            series,
          } satisfies EChartsOption,
          csvExport: {
            fileName: 'operations-single-unit-economics',
            columns: [
              { key: 'metric', label: t('operations.insights.item') },
              { key: 'value', label: unitPerTon },
              ...(hasRef ? [{ key: 'ref', label: c('refWeighted') }] : []),
            ],
            rows: categories.map((metric, idx) => ({
              metric,
              value: own[idx],
              ...(hasRef ? { ref: refs[idx] } : {}),
            })),
          },
        };
      }

      const activeRefVal = refsMap[effectiveMetric];
      const summary =
        activeRefVal != null
          ? c('metricRefSummary', {
              metric: labelsMap[effectiveMetric],
              value: `${fmt(activeRefVal, 1)} ${unitPerTon}`,
            })
          : null;
      const labels = rows.map((r) => labelFor(r.id));
      const rotate = labels.length > 6 ? 20 : 0;

      const series: BarSeriesOption[] = availableKeys.map((key) => ({
        name: labelsMap[key],
        type: 'bar',
        barMaxWidth: 20,
        barGap: '20%',
        itemStyle: {
          color: colorsMap[key],
          borderRadius: [2, 2, 0, 0],
        },
        data: rows.map((r) => {
          const v = round(metricValue(r, key), 2);
          return {
            value: v,
            itemStyle: {
              color: colorsMap[key],
              borderRadius: v != null && v < 0 ? [0, 0, 2, 2] : [2, 2, 0, 0],
            },
          };
        }),
        markLine:
          key === effectiveMetric && activeRefVal != null
            ? refMarkLine(activeRefVal, fmt(activeRefVal, 1), tones)
            : undefined,
      }));

      return {
        legendItems: items,
        refSummary: summary,
        seriesKeyByName: byName,
        option: {
          animation: false,
          tooltip: {
            trigger: 'axis',
            axisPointer: { type: 'shadow' },
            confine: true,
            renderMode: 'richText',
            formatter: (params) => {
              const list = Array.isArray(params) ? params : [params];
              const idx =
                (list[0] as { dataIndex?: number } | undefined)?.dataIndex ??
                -1;
              const row = rows[idx];
              if (!row) return '';
              const lines = [fullFor(row.id)];
              for (const k of availableKeys) {
                const val = metricValue(row, k);
                const ref = refsMap[k];
                const refPart =
                  ref != null
                    ? ` (${c('refShort', { value: `${fmt(ref, 2)}` })})`
                    : '';
                lines.push(
                  `${labelsMap[k]}: ${val != null ? `${fmt(val, 2)} ${unitPerTon}` : '—'}${refPart}`,
                );
              }
              return lines.join('\n');
            },
          },
          legend: { show: false },
          grid: {
            top: 24,
            left: 10,
            right: activeRefVal != null ? 58 : 18,
            bottom: 12,
            containLabel: true,
          },
          xAxis: {
            type: 'category',
            data: labels,
            axisLabel: {
              color: tones.textColor,
              fontSize: 12,
              interval: 0,
              rotate,
            },
            axisLine: { lineStyle: { color: tones.borderColor } },
            axisTick: { show: false },
          },
          yAxis: {
            type: 'value',
            name: unitPerTon,
            nameTextStyle: { color: tones.mutedColor, fontSize: 11 },
            axisLabel: { color: tones.mutedColor, fontSize: 11 },
            splitLine: {
              lineStyle: { color: tones.borderColor, opacity: 0.55 },
            },
          },
          series,
        } satisfies EChartsOption,
        csvExport: {
          fileName: `operations-unit-economics-${report.horizon}`,
          columns: [
            { key: 'company', label: t('operations.board.company') },
            ...availableKeys.map((k) => ({ key: k, label: labelsMap[k] })),
          ],
          rows: rows.map((r) => ({
            company: fullFor(r.id),
            value: round(metricValue(r, 'value'), 2),
            unitCost: round(r.unitCost, 2),
            margin: round(r.margin, 2),
          })),
        },
      };
    }, [
      themeVersion,
      availableKeys,
      effectiveMetric,
      canValue,
      report.access.ledger,
      metricValue,
      model.references,
      rows,
      single,
      report.horizon,
      labelFor,
      fullFor,
      c,
      fmt,
      unitPerTon,
      t,
    ]);

  if (!availableKeys.length) return null;

  return (
    <Card className='ops-panel' data-unit-economics-chart=''>
      <CardHeader className='flex flex-row flex-wrap items-baseline justify-between gap-2 pb-1'>
        <div className='min-w-0'>
          <CardTitle className='text-sm font-semibold'>
            {c('unitEconTitle')}
          </CardTitle>
          <CardDescription>
            {single ? c('unitEconSingleHint') : c('unitEconMultiHint')}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className='space-y-2.5'>
        <EChartBox
          option={option}
          height={240}
          empty={!rows.length}
          emptyText={t('operations.insights.noData')}
          exportFileName={csvExport.fileName}
          csvExport={csvExport}
          onItemClick={
            !single
              ? ({ seriesName }) => {
                  const key = seriesName
                    ? seriesKeyByName.get(seriesName)
                    : undefined;
                  if (key) setActiveMetric(key);
                }
              : undefined
          }
        />
        {rows.length > 0 && (
          <MetricRefLegend
            items={legendItems}
            activeKey={single ? undefined : effectiveMetric}
            onSelect={single ? undefined : setActiveMetric}
            refSummary={refSummary}
          />
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Restrained vertical bar chart for hourly throughput (Production tab),
 * matching the same monochrome + steel-blue palette.
 */
export function ProductionHourlyChart({
  report,
  allProjects,
}: {
  report: PerformanceReport;
  allProjects: ProjectPerformance[];
}) {
  const { t, i18n } = useTranslation();
  const names = useProjectNames();
  const themeVersion = useChartThemeVersion();

  const c = useCallback(
    (key: string, options?: Record<string, unknown>) =>
      t('operations.insights.charts.' + key, options),
    [t],
  );
  const unit = `${t('operations.unitTon')}/h`;
  const fmt = useCallback(
    (v: number) =>
      v.toLocaleString(i18n.language, { maximumFractionDigits: 2 }),
    [i18n.language],
  );

  const model = useMemo(
    () =>
      projectComparison(
        allProjects,
        report.projects,
        [],
        report.date,
        report.horizon,
      ),
    [allProjects, report.projects, report.date, report.horizon],
  );

  const rows = useMemo(
    () =>
      model.rows
        .filter((r) => r.hourly != null)
        .sort((a, b) => (b.hourly ?? -1) - (a.hourly ?? -1)),
    [model.rows],
  );

  const labelFor = useCallback(
    (id: string) => {
      const caption = names.get(id);
      const found = allProjects.find((p) => p.id === id);
      return caption?.label || found?.name || found?.code || id;
    },
    [names, allProjects],
  );
  const fullFor = useCallback(
    (id: string) => {
      const caption = names.get(id);
      const found = allProjects.find((p) => p.id === id);
      return caption?.full || found?.name || found?.code || id;
    },
    [names, allProjects],
  );

  const { option, csvExport, refVal } = useMemo(() => {
    void themeVersion;
    const tones = resolveQuietChartTones();
    const ref = round(model.references.hourly, 2);
    const labels = rows.map((r) => labelFor(r.id));
    const rotate = labels.length > 6 ? 20 : 0;
    return {
      refVal: ref,
      option: {
        animation: false,
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          confine: true,
          renderMode: 'richText',
          valueFormatter: (v) =>
            typeof v === 'number' ? `${fmt(v)} ${unit}` : '—',
        },
        legend: { show: false },
        grid: {
          top: 24,
          left: 10,
          right: ref != null ? 62 : 18,
          bottom: 12,
          containLabel: true,
        },
        xAxis: {
          type: 'category',
          data: labels,
          axisLabel: {
            color: tones.textColor,
            fontSize: 12,
            interval: 0,
            rotate,
          },
          axisLine: { lineStyle: { color: tones.borderColor } },
          axisTick: { show: false },
        },
        yAxis: {
          type: 'value',
          name: unit,
          nameTextStyle: { color: tones.mutedColor, fontSize: 11 },
          axisLabel: { color: tones.mutedColor, fontSize: 11 },
          splitLine: { lineStyle: { color: tones.borderColor, opacity: 0.55 } },
        },
        series: [
          {
            name: c('hourlyCardTitle'),
            type: 'bar',
            barMaxWidth: 28,
            itemStyle: { color: tones.blue, borderRadius: [2, 2, 0, 0] },
            data: rows.map((r) => round(r.hourly, 2)),
            label: {
              show: true,
              position: 'top',
              color: tones.textColor,
              textBorderColor: tones.cardBg,
              textBorderWidth: 3,
              fontSize: 11,
              formatter: ({ value }: { value: unknown }) =>
                typeof value === 'number' ? fmt(value) : '',
            },
            markLine:
              ref != null ? refMarkLine(ref, fmt(ref), tones) : undefined,
          },
        ],
      } satisfies EChartsOption,
      csvExport: {
        fileName: `operations-production-hourly-${report.horizon}`,
        columns: [
          { key: 'company', label: t('operations.board.company') },
          { key: 'hourly', label: `${c('hourlyCardTitle')} (${unit})` },
        ],
        rows: rows.map((r) => ({
          company: fullFor(r.id),
          hourly: round(r.hourly, 2),
        })),
      },
    };
  }, [
    themeVersion,
    model.references.hourly,
    rows,
    report.horizon,
    labelFor,
    fullFor,
    c,
    fmt,
    unit,
    t,
  ]);

  if (!report.access.shifts || !rows.length) return null;

  return (
    <Card className='ops-panel' data-production-hourly-chart=''>
      <CardHeader className='flex flex-row flex-wrap items-baseline justify-between gap-2 pb-1'>
        <div className='min-w-0'>
          <CardTitle className='text-sm font-semibold'>
            {c('hourlyCardTitle')}
          </CardTitle>
          <CardDescription>{c('hourlyHint')}</CardDescription>
        </div>
        {refVal != null && (
          <span className='text-xs text-muted-foreground tabular-nums'>
            {c('refShort', { value: `${fmt(refVal)} ${unit}` })}
          </span>
        )}
      </CardHeader>
      <CardContent>
        <EChartBox
          option={option}
          height={232}
          empty={!rows.length}
          emptyText={t('operations.insights.noData')}
          exportFileName={csvExport.fileName}
          csvExport={csvExport}
        />
      </CardContent>
    </Card>
  );
}

type CashMetric = 'revenue' | 'cost' | 'paid';

/**
 * Multi-project total revenue / cost / collected cash comparison chart
 * (Cost tab) with clickable consolidated reference line switching.
 */
export function CostTotalsChart({
  report,
  allProjects,
}: {
  report: PerformanceReport;
  allProjects: ProjectPerformance[];
}) {
  const { t, i18n } = useTranslation();
  const names = useProjectNames();
  const themeVersion = useChartThemeVersion();
  const [activeMetric, setActiveMetric] = useState<CashMetric>('revenue');

  const c = useCallback(
    (key: string, options?: Record<string, unknown>) =>
      t('operations.insights.charts.' + key, options),
    [t],
  );
  const l = useCallback((key: string) => t('operations.insights.' + key), [t]);
  const money = l('money');
  const fmt = useCallback(
    (v: number) =>
      v.toLocaleString(i18n.language, { maximumFractionDigits: 0 }),
    [i18n.language],
  );

  const model = useMemo(
    () =>
      projectComparison(
        allProjects,
        report.projects,
        [],
        report.date,
        report.horizon,
      ),
    [allProjects, report.projects, report.date, report.horizon],
  );

  const rows = useMemo(
    () =>
      model.rows
        .filter((r) => r.revenue != null || r.cost != null || r.paid != null)
        .sort((a, b) => (b.revenue ?? -Infinity) - (a.revenue ?? -Infinity)),
    [model.rows],
  );

  const labelFor = useCallback(
    (id: string) => {
      const caption = names.get(id);
      const found = allProjects.find((p) => p.id === id);
      return caption?.label || found?.name || found?.code || id;
    },
    [names, allProjects],
  );
  const fullFor = useCallback(
    (id: string) => {
      const caption = names.get(id);
      const found = allProjects.find((p) => p.id === id);
      return caption?.full || found?.name || found?.code || id;
    },
    [names, allProjects],
  );

  const { option, csvExport, legendItems, refSummary, seriesKeyByName } =
    useMemo(() => {
      void themeVersion;
      const tones = resolveQuietChartTones();
      const keys: CashMetric[] = ['revenue', 'cost', 'paid'];
      const labelsMap: Record<CashMetric, string> = {
        revenue: l('revenue'),
        cost: l('costs'),
        paid: l('receipt'),
      };
      const colorsMap: Record<CashMetric, string> = {
        revenue: tones.blue,
        cost: tones.slate,
        paid: tones.mist,
      };
      const refsMap: Record<CashMetric, number | null> = {
        revenue: round(model.references.revenue, 0),
        cost: round(model.references.cost, 0),
        paid: round(model.references.paid, 0),
      };
      const items: LegendMetricItem<CashMetric>[] = keys.map((k) => ({
        key: k,
        label: labelsMap[k],
        color: colorsMap[k],
        kind: 'bar',
      }));
      const byName = new Map<string, CashMetric>(
        keys.map((k) => [labelsMap[k], k]),
      );
      const activeRefVal = refsMap[activeMetric];
      const summary =
        activeRefVal != null
          ? c('metricRefSummary', {
              metric: labelsMap[activeMetric],
              value: `${fmt(activeRefVal)} ${money}`,
            })
          : null;
      const labels = rows.map((r) => labelFor(r.id));
      const rotate = labels.length > 6 ? 20 : 0;

      const series: BarSeriesOption[] = keys.map((key) => ({
        name: labelsMap[key],
        type: 'bar',
        barMaxWidth: 20,
        barGap: '20%',
        itemStyle: { color: colorsMap[key], borderRadius: [2, 2, 0, 0] },
        data: rows.map((r) => round(r[key], 0)),
        markLine:
          key === activeMetric && activeRefVal != null
            ? refMarkLine(activeRefVal, fmt(activeRefVal), tones)
            : undefined,
      }));

      return {
        legendItems: items,
        refSummary: summary,
        seriesKeyByName: byName,
        option: {
          animation: false,
          tooltip: {
            trigger: 'axis',
            axisPointer: { type: 'shadow' },
            confine: true,
            renderMode: 'richText',
            valueFormatter: (v) =>
              typeof v === 'number' ? `${fmt(v)} ${money}` : '—',
          },
          legend: { show: false },
          grid: {
            top: 24,
            left: 10,
            right: activeRefVal != null ? 74 : 18,
            bottom: 12,
            containLabel: true,
          },
          xAxis: {
            type: 'category',
            data: labels,
            axisLabel: {
              color: tones.textColor,
              fontSize: 12,
              interval: 0,
              rotate,
            },
            axisLine: { lineStyle: { color: tones.borderColor } },
            axisTick: { show: false },
          },
          yAxis: {
            type: 'value',
            name: money,
            nameTextStyle: { color: tones.mutedColor, fontSize: 11 },
            axisLabel: { color: tones.mutedColor, fontSize: 11 },
            splitLine: {
              lineStyle: { color: tones.borderColor, opacity: 0.55 },
            },
          },
          series,
        } satisfies EChartsOption,
        csvExport: {
          fileName: 'operations-cost-totals',
          columns: [
            { key: 'company', label: t('operations.board.company') },
            { key: 'revenue', label: l('revenue') },
            { key: 'cost', label: l('costs') },
            { key: 'paid', label: l('receipt') },
          ],
          rows: rows.map((r) => ({
            company: fullFor(r.id),
            revenue: round(r.revenue, 2),
            cost: round(r.cost, 2),
            paid: round(r.paid, 2),
          })),
        },
      };
    }, [
      themeVersion,
      activeMetric,
      model.references,
      rows,
      labelFor,
      fullFor,
      c,
      l,
      fmt,
      money,
      t,
    ]);

  if (!report.access.ledger || !rows.length) return null;

  return (
    <Card className='ops-panel' data-cost-totals-chart=''>
      <CardHeader className='flex flex-row flex-wrap items-baseline justify-between gap-2 pb-1'>
        <div className='min-w-0'>
          <CardTitle className='text-sm font-semibold'>
            {c('costTotals')}
          </CardTitle>
          <CardDescription>{c('costTotalsHint')}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className='space-y-2.5'>
        <EChartBox
          option={option}
          height={240}
          empty={!rows.length}
          emptyText={t('operations.insights.noData')}
          exportFileName={csvExport.fileName}
          csvExport={csvExport}
          onItemClick={({ seriesName }) => {
            const key = seriesName
              ? seriesKeyByName.get(seriesName)
              : undefined;
            if (key) setActiveMetric(key);
          }}
        />
        <MetricRefLegend
          items={legendItems}
          activeKey={activeMetric}
          onSelect={setActiveMetric}
          refSummary={refSummary}
        />
      </CardContent>
    </Card>
  );
}
