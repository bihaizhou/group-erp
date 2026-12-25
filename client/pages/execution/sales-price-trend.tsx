import { useTranslation } from '@nocobase/i18n/client';
import type { EChartsOption, LineSeriesOption } from 'echarts';
import { format as chartFormat, use as registerCharts } from 'echarts/core';
import { LabelLayout } from 'echarts/features';
import { EChartBox } from '#components/echart-box';
import type { usePriceColors } from './use-project-view.js';
import {
  indexed,
  type Point,
  type PriceRow,
  type Scale,
} from './sales-price-model.js';

registerCharts([LabelLayout]);
const k = 'dashboard.sales.pricing.';
type Colors = ReturnType<typeof usePriceColors>;
function style(i: number, colors: Colors) {
  if (i === -2) {
    return {
      color: colors.muted,
      symbol: 'none',
      dash: [4, 4] as number[],
    };
  }
  const slot = i % 6;
  return {
    color: i < 0 ? colors.muted : colors.colors[slot],
    symbol:
      i < 0
        ? 'emptyCircle'
        : ['circle', 'rect', 'diamond', 'rect', 'triangle', 'diamond'][slot],
    dash:
      i < 0
        ? [6, 5]
        : [undefined, [2, 3], undefined, undefined, [7, 3], [6, 3, 1, 3]][slot],
  };
}
export function PriceKey({ id, colors }: { id: number; colors: Colors }) {
  const { color, symbol, dash } = style(id, colors);
  return (
    <svg aria-hidden className='shrink-0' width={23} height={14}>
      <path
        stroke={color}
        strokeWidth={1.25}
        strokeDasharray={dash?.join(' ')}
        d='M0 7H23'
      />
      {symbol === 'circle' ? (
        <circle fill={color} cx={11.5} cy={7} r={2.2} />
      ) : (
        <path
          fill={color}
          d={
            symbol === 'rect'
              ? 'M9 5h5v5H9z'
              : symbol === 'triangle'
                ? 'M11.5 4 15 10H8z'
                : 'M11.5 3.8 14.7 7 11.5 10.2 8.3 7z'
          }
        />
      )}
    </svg>
  );
}

export function SalesPriceTrend({
  rows,
  months,
  quotes,
  average,
  averageLabel,
  benchmark,
  mode,
  month,
  onMonth,
  colors,
  focus,
  unit,
  product,
}: {
  rows: PriceRow[];
  months: string[];
  quotes: Point[];
  average?: Point[];
  averageLabel?: string;
  benchmark: string;
  mode: Scale;
  month: number;
  onMonth: (month: number) => void;
  colors: Colors;
  focus: string;
  unit: string;
  product: string;
}) {
  const { t, i18n } = useTranslation();
  const { theme } = colors;
  const format = (v: number) =>
    v.toLocaleString(i18n.language, { maximumFractionDigits: 2 });
  const data = rows.map((r) => ({
    id: r.id,
    label: r.label,
    full: r.full,
    values: r.prices,
    style: r.style,
  }));
  const market = quotes.some((v) => v != null);
  if (market)
    data.unshift({
      id: '',
      label: benchmark,
      full: benchmark,
      values: quotes,
      style: -1,
    });
  if (average && average.some((v) => v != null))
    data.push({
      id: '__avg__',
      label: averageLabel || t(k + 'avgRef'),
      full: averageLabel || t(k + 'avgRef'),
      values: average,
      style: -2,
    });
  const split = mode === 'split' && market && rows.length > 0;
  const index = mode === 'index' ? indexed(data.map((d) => d.values)) : null;
  const separate = split ? [0, 1] : [0];
  // Keep the price intact even when the company has no short name. ECharts
  // moves close labels vertically, so reserve a column wide enough for each.
  const font = '11px sans-serif';
  const labels = data.map((d, j) => {
    const last = (index?.values[j] ?? d.values).at(-1);
    if (last == null || (data.length > 8 && (!focus || focus !== d.id)))
      return '';
    return (
      chartFormat.truncateText(d.label, 72, font, '…') + ' ' + format(last)
    );
  });
  const grid = {
    left: 55,
    right: Math.max(
      14,
      ...labels.map((label) =>
        label ? Math.ceil(chartFormat.getTextRect(label, font).width) + 16 : 0,
      ),
    ),
    containLabel: false,
  };
  const series: LineSeriesOption[] = data.map((d, j) => {
    const { color, symbol, dash } = style(d.style, colors);
    const axis = split && d.style !== -1 ? 1 : 0;
    const isRef = d.style < 0;
    const dim = !!focus && !isRef && focus !== d.id;
    const points = index?.values[j] ?? d.values;
    return {
      type: 'line',
      id: 'price-' + d.id,
      name: d.label,
      data: points,
      xAxisIndex: axis,
      yAxisIndex: axis,
      z: isRef ? 1 : 3,
      symbol,
      showSymbol: d.style !== -2,
      showAllSymbol: d.style !== -2,
      symbolSize: (_v, info) => (info.dataIndex === month ? 7 : 4.5),
      itemStyle: { color, opacity: dim ? 0.3 : 1 },
      lineStyle: {
        color,
        width: d.style === -1 ? 1 : d.style === -2 ? 1.5 : 1.25,
        type: dash ?? 'solid',
        opacity: dim ? 0.3 : 1,
      },
      emphasis: { focus: 'series', lineStyle: { width: 1.5 } },
      endLabel: {
        show: !!labels[j],
        formatter: () => labels[j],
        color: dim || isRef ? theme.mutedColor : theme.textColor,
        fontFamily: 'sans-serif',
        fontSize: 11,
        distance: 9,
        lineHeight: 17,
      },
      labelLayout: { moveOverlap: 'shiftY', hideOverlap: true },
    };
  });
  const option: EChartsOption = {
    animation: false,
    tooltip: {
      trigger: 'axis',
      renderMode: 'richText',
      confine: true,
      order: 'valueDesc',
      valueFormatter: (v) => (typeof v === 'number' ? format(v) : '—'),
    },
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    grid: split
      ? [
          { ...grid, top: 19, height: 66 },
          { ...grid, top: 122, bottom: 18 },
        ]
      : { ...grid, top: 20, bottom: 16 },
    xAxis: separate.map((gridIndex) => ({
      gridIndex,
      type: 'category' as const,
      data: months,
      boundaryGap: true,
      axisTick: { show: false },
      axisLine: { show: false },
      axisLabel: { show: false },
    })),
    yAxis: separate.map((gridIndex) => ({
      gridIndex,
      type: 'value' as const,
      scale: true,
      splitNumber: split && gridIndex === 0 ? 2 : 4,
      axisLabel: {
        fontSize: 11,
        color: theme.mutedColor,
        hideOverlap: true,
        formatter: (v: number) => format(v),
      },
      splitLine: { lineStyle: { color: theme.borderColor, width: 0.7 } },
    })),
    series,
  };
  const file = 'sales-price-' + months.length + 'm';
  return (
    <div className='min-w-0' data-price-series={series.length}>
      {index && index.base >= 0 && (
        <span className='text-xs text-muted-foreground'>
          {t(k + 'base', { month: months[index.base] })}
        </span>
      )}
      {split && (
        <span className='text-xs text-muted-foreground'>{t(k + 'scales')}</span>
      )}
      <EChartBox
        option={option}
        height={272}
        empty={!data.length || index?.base === -1}
        emptyText={t(k + (index && data.length ? 'noBase' : 'pick'))}
        exportFileName={file}
        onItemClick={(p) => {
          if (p.dataIndex >= 0 && p.dataIndex < months.length)
            onMonth(p.dataIndex);
        }}
        csvExport={{
          fileName: file,
          columns: [
            { key: 'month', label: t('dashboard.sales.projects.month') },
            ...data.map((d, j) => ({
              key: String(j),
              label: [product, d.full, unit].join(' · '),
            })),
          ],
          rows: months.map((m, i) => ({
            month: m,
            ...Object.fromEntries(
              data.map((d, j) => [String(j), d.values[i] ?? '']),
            ),
          })),
        }}
      />
      <div
        className='price-months'
        style={{
          gridTemplateColumns: 'repeat(' + months.length + ', minmax(0,1fr))',
          paddingLeft: grid.left,
          paddingRight: grid.right,
        }}
      >
        {months.map((m, i) => (
          <button
            key={m}
            type='button'
            aria-label={m}
            aria-pressed={i === month}
            onClick={() => onMonth(i)}
          >
            {t(k + 'month', { month: Number(m.slice(-2)) })}
          </button>
        ))}
      </div>
    </div>
  );
}
