import { useProjectNames } from '../../company/company-labels.js';
import { useQueries } from '@tanstack/react-query';
import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import type { EChartsOption, LineSeriesOption } from 'echarts';
import { EChartBox } from '#components/echart-box';
import { resolveChartTokens, useChartThemeVersion } from '#lib/chart-tokens';
import type { SalesProject } from './use-sales-analytics.js';
import type { ProjectView } from './use-project-view.js';

const k = 'dashboard.sales.projects.';
type Quote = { monthly: Record<string, number>; lastDate: string };
export function ProjectPriceChart({
  projects,
  view,
  compact = false,
}: {
  projects: SalesProject[];
  view: ProjectView;
  compact?: boolean;
}) {
  const api = useApiClient();
  const projectNames = useProjectNames();
  const { t, i18n } = useTranslation();
  useChartThemeVersion();
  const tokens = resolveChartTokens();
  const futuresColor = tokens.isDark ? '#ffb35c' : '#d66a10';
  const salesPalette = tokens.isDark
    ? ['#67b1ff', '#48dfc9', '#c4a2ff', '#ff829f', '#8acf68']
    : ['#1462d2', '#008878', '#8157be', '#c5436a', '#608820'];
  const { metric, product } = view;
  const rows = projects.flatMap((co) => {
    const sku = co.products.find((p) => p.id === product);
    if (!sku) return [];
    const repeated = projects.some((p) => p.id !== co.id && p.name === co.name);
    const name =
      repeated && co.name ? co.name + ' (' + co.code + ')' : co.name || co.code;
    return [{ name, sku, caption: projectNames.get(co.id) }];
  });
  const first = rows[0]?.sku;
  const overlay = metric === 'price' && view.futures;
  const symbols =
    overlay || metric === 'futures'
      ? [
          ...new Set(
            rows.flatMap((row) => (row.sku.symbol ? [row.sku.symbol] : [])),
          ),
        ]
      : [];
  const quotes = useQueries({
    queries: symbols.map((symbol) => ({
      queryKey: ['moduleDashboard', 'sales', 'quotes', symbol],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.request<{ data: { quotes: Quote | null } }>({
          path: 'sales/futures/quotes',
          query: { symbol },
          signal,
        }),
      retry: false,
      staleTime: 300000,
    })),
  });
  if (!first)
    return (
      <p className='text-sm text-muted-foreground'>{t(k + 'noProduct')}</p>
    );
  const months = first.trend.map((m) => m.month);
  const label =
    metric === 'price'
      ? first.unit
        ? t(k + 'price', { unit: first.unit })
        : t(k + 'priceWithoutUnit')
      : metric === 'qty'
        ? [t(k + 'qty'), first.unit].join(' ')
        : t(k + 'metric_' + metric);
  // The full series key is also the CSV column. Only shorten display text.
  const labels = new Map(
    compact
      ? []
      : rows.flatMap(({ name, caption }) =>
          caption ? [[name + ' · ' + label, caption] as const] : [],
        ),
  );
  const lines: LineSeriesOption[] = [];
  const dataRows: (number | null)[][] = [];
  const add = (
    name: string,
    values: (number | null)[],
    axis = 0,
    style: 'solid' | 'dashed' = 'solid',
    color?: string,
  ) => {
    const single = values.filter((v) => v !== null).length === 1;
    lines.push({
      name,
      type: 'line',
      connectNulls: false,
      symbol: axis ? 'diamond' : 'circle',
      symbolSize: style === 'dashed' ? (single ? 16 : 9) : single ? 10 : 6,
      z: style === 'dashed' ? 1 : 3,
      yAxisIndex: axis,
      lineStyle: { width: style === 'dashed' ? 1.8 : 2.5, type: style },
      itemStyle: color ? { color } : undefined,
      label:
        single && style === 'solid'
          ? { show: true, position: 'top', fontSize: 11, formatter: '{c}' }
          : undefined,
      data: values,
    });
    dataRows.push(values);
  };
  if (metric !== 'futures') {
    for (const row of rows)
      add(
        compact ? label : row.name + ' · ' + label,
        row.sku.trend.map((point) => point[metric]),
      );
  }
  if (metric === 'price' && view.average) {
    add(
      t(k + 'allAvg'),
      first.trend.map((m) => m.avg),
      0,
      'dashed',
      tokens.mutedColor,
    );
  }
  const notes: string[] = [];
  for (const [i, symbol] of symbols.entries()) {
    const quote = quotes[i].data?.data.quotes;
    const name = t('enterprise.salesAnalytics.' + symbol);
    if (quote) {
      add(
        t(k + 'futures', { name }),
        months.map((m) => quote.monthly[m] ?? null),
        overlay ? 1 : 0,
        'solid',
        [futuresColor, ...tokens.palette.slice(1)][i % tokens.palette.length],
      );
      notes.push(
        t(k + 'source', { symbol: name + ' ' + symbol, date: quote.lastDate }),
      );
    } else
      notes.push(
        name +
          ' · ' +
          t(
            'enterprise.salesAnalytics.' +
              (quotes[i].isPending ? 'loadingQuotes' : 'noQuotes'),
          ),
      );
  }
  if ((overlay || metric === 'futures') && !symbols.length)
    notes.push(t(k + 'noLink'));
  if (
    metric === 'price' &&
    rows.some(
      (row) => row.sku.trend.filter((m) => m.price !== null).length === 1,
    )
  )
    notes.push(t(k + 'onePoint'));
  if (metric === 'price' && view.average) notes.push(t(k + 'avgHelp'));
  if (metric === 'perTon') notes.push(t(k + 'tonHelp'));
  const option: EChartsOption = {
    color: salesPalette,
    tooltip: { trigger: 'axis', confine: true, renderMode: 'richText' },
    legend: {
      type: 'scroll',
      // Keep the contract and the benchmark on the first legend page.
      data: [
        ...lines.filter(
          (l) => l.yAxisIndex === 1 || l.lineStyle?.type === 'dashed',
        ),
        ...lines.filter(
          (l) => l.yAxisIndex !== 1 && l.lineStyle?.type !== 'dashed',
        ),
      ].map((l) => String(l.name)),
      formatter: (name: string) =>
        labels.get(name)?.label ??
        (name.endsWith(' · ' + label)
          ? name.slice(0, -label.length - 3)
          : name),
      tooltip: {
        show: labels.size > 0,
        formatter: ({ name }) => labels.get(name)?.full || name,
      },
      bottom: 0,
      textStyle: { fontSize: 11, color: tokens.mutedColor },
    },
    grid: { top: 32, bottom: 40, left: 8, right: 12, containLabel: true },
    xAxis: { type: 'category', data: months, axisLabel: { fontSize: 10 } },
    yAxis: [
      {
        type: 'value',
        name: metric === 'futures' ? '' : label,
        nameTextStyle: {
          align: 'left',
          color: tokens.mutedColor,
          fontSize: 11,
        },
        scale: true,
        axisLabel: { fontSize: 10 },
        splitNumber: 4,
        splitLine: { lineStyle: { type: 'dashed', color: tokens.borderColor } },
      },
      ...(overlay && symbols.length
        ? [
            {
              type: 'value' as const,
              position: 'right' as const,
              name: t(k + 'metric_futures'),
              nameTextStyle: {
                align: 'right' as const,
                color: futuresColor,
                fontSize: 11,
              },
              scale: true,
              splitNumber: 4,
              axisLabel: { color: futuresColor, fontSize: 10 },
              splitLine: { show: false },
            },
          ]
        : []),
    ],
    series: lines,
  };
  const file = 'project-sales-' + metric + '-' + view.months + 'm';
  return (
    <div className='min-w-0 space-y-1' data-project-chart={metric}>
      <EChartBox
        option={option}
        height={compact ? 220 : 285}
        empty={!dataRows.some((series) => series.some((v) => v !== null))}
        emptyText={t(k + 'missing')}
        exportFileName={compact ? undefined : file}
        csvExport={
          compact
            ? undefined
            : {
                fileName: file,
                columns: [
                  { key: 'month', label: t(k + 'month') },
                  ...lines.map((line, i) => ({
                    key: String(i),
                    label: String(line.name),
                  })),
                ],
                rows: months.map((month, i) =>
                  Object.assign(
                    { month },
                    Object.fromEntries(
                      dataRows.map((values, j) => [String(j), values[i] ?? '']),
                    ),
                  ),
                ),
              }
        }
      />
      {!compact && lines.length > 0 && (
        <details className='my-2 text-xs'>
          <summary className='cursor-pointer font-medium text-primary'>
            {t(k + 'matrix')}
          </summary>
          <div className='mt-2 max-h-72 overflow-auto'>
            <table className='w-full text-right whitespace-nowrap tabular-nums'>
              <thead>
                <tr className='border-b text-muted-foreground'>
                  <th className='p-2 text-left'>{t(k + 'indicator')}</th>
                  {months.map((month) => (
                    <th className='p-2' key={month}>
                      {month}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => (
                  <tr
                    key={String(line.name)}
                    className='border-b last:border-0'
                  >
                    <th
                      className='p-2 text-left font-medium'
                      title={labels.get(String(line.name))?.full}
                    >
                      {labels.get(String(line.name))?.label ??
                        String(line.name)}
                    </th>
                    {dataRows[index].map((value, i) => (
                      <td key={months[i]} className='p-2'>
                        {value?.toLocaleString(i18n.language, {
                          maximumFractionDigits: 4,
                        }) ?? '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {notes.map((note) => (
        <p key={note} className='text-xs text-muted-foreground'>
          {note}
        </p>
      ))}
    </div>
  );
}
