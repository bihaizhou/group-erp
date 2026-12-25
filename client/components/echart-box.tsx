import { useEffect, useMemo, useRef } from 'react';
import * as echarts from 'echarts/core';
import {
  BarChart,
  FunnelChart,
  GaugeChart,
  LineChart,
  PieChart,
  RadarChart,
  ScatterChart,
} from 'echarts/charts';
import {
  DatasetComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  MarkPointComponent,
  TitleComponent,
  TooltipComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsOption } from 'echarts';
import { useTranslation } from '@nocobase/i18n/client';
import { Download, ImageDown } from 'lucide-react';
import { Button } from '#components/ui/button';
import { Skeleton } from '#components/ui/skeleton';
import { buildExcelCsv, downloadCsvFile } from '#lib/data-exchange';
import { resolveChartTokens, useChartThemeVersion } from '#lib/chart-tokens';

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  RadarChart,
  FunnelChart,
  GaugeChart,
  ScatterChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  TitleComponent,
  MarkLineComponent,
  MarkPointComponent,
  DatasetComponent,
  CanvasRenderer,
]);

export interface ChartClickPayload {
  name: string;
  seriesName?: string;
  dataIndex: number;
  value?: unknown;
}

export interface ChartCsvExport {
  fileName: string;
  columns: { key: string; label: string }[];
  rows: Record<string, unknown>[];
}

function mergeThemedOption(raw: EChartsOption): EChartsOption {
  const tokens = resolveChartTokens();
  const existingTooltip =
    raw.tooltip && !Array.isArray(raw.tooltip) ? raw.tooltip : undefined;
  const themedTooltip = existingTooltip
    ? {
        backgroundColor: tokens.popoverBg,
        borderColor: tokens.borderColor,
        borderWidth: 1,
        textStyle: {
          color: tokens.popoverFg,
          fontSize: 12,
        },
        ...existingTooltip,
      }
    : raw.tooltip;

  const existingGrid =
    raw.grid && !Array.isArray(raw.grid) ? raw.grid : undefined;
  const themedGrid = existingGrid
    ? {
        containLabel: true,
        ...existingGrid,
      }
    : raw.grid;

  return {
    backgroundColor: 'transparent',
    ...raw,
    ...(themedTooltip ? { tooltip: themedTooltip } : {}),
    ...(themedGrid ? { grid: themedGrid } : {}),
  };
}

/**
 * Enterprise responsive ECharts container built on tree-shaken `echarts/core`.
 * Features automatic dark-mode token syncing, `containLabel` clipping guard,
 * loading skeletons, empty state, interactive click drill-down, and PNG/CSV export.
 */
export function EChartBox({
  option,
  height = 260,
  className = '',
  loading = false,
  empty = false,
  emptyText,
  onItemClick,
  exportFileName,
  csvExport,
}: {
  option: EChartsOption;
  height?: number;
  className?: string;
  loading?: boolean;
  empty?: boolean;
  emptyText?: string;
  onItemClick?: (payload: ChartClickPayload) => void;
  exportFileName?: string;
  csvExport?: ChartCsvExport;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const onItemClickRef = useRef(onItemClick);

  useEffect(() => {
    onItemClickRef.current = onItemClick;
  }, [onItemClick]);

  const themeVersion = useChartThemeVersion();
  const finalOption = useMemo(() => {
    void themeVersion;
    return mergeThemedOption(option);
  }, [option, themeVersion]);

  useEffect(() => {
    const el = ref.current;
    if (!el || loading || empty) return;
    let chart: echarts.ECharts;
    try {
      chart = echarts.init(el, undefined, { renderer: 'canvas' });
    } catch {
      return;
    }
    chartRef.current = chart;
    const handleClick = (params: Record<string, unknown>) => {
      if (!onItemClickRef.current) return;
      onItemClickRef.current({
        name: typeof params.name === 'string' ? params.name : '',
        seriesName:
          typeof params.seriesName === 'string' ? params.seriesName : undefined,
        dataIndex: typeof params.dataIndex === 'number' ? params.dataIndex : -1,
        value: params.value,
      });
    };
    chart.on('click', handleClick as never);

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => chart.resize())
        : null;
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      chart.off('click', handleClick);
      chart.dispose();
      chartRef.current = null;
    };
  }, [loading, empty]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || loading || empty) return;
    chart.setOption(finalOption, true);
  }, [finalOption, loading, empty]);

  const handleExportPng = () => {
    const chart = chartRef.current;
    if (!chart) return;
    try {
      const tokens = resolveChartTokens();
      const url = chart.getDataURL({
        type: 'png',
        pixelRatio: 2,
        backgroundColor: tokens.cardBg,
      });
      const link = document.createElement('a');
      link.href = url;
      link.download = `${exportFileName || 'chart'}.png`;
      link.click();
    } catch {
      // ignore canvas export errors in headless environments
    }
  };

  const handleExportCsv = () => {
    if (!csvExport || csvExport.rows.length === 0) return;
    const csv = buildExcelCsv(
      csvExport.rows,
      csvExport.columns.map((c) => ({
        key: c.key,
        label: c.label,
        value: (row) => {
          const v = row[c.key];
          if (typeof v === 'string') return v;
          if (typeof v === 'number' || typeof v === 'boolean') return String(v);
          return '';
        },
      })),
    );
    downloadCsvFile(
      csvExport.fileName.endsWith('.csv')
        ? csvExport.fileName
        : `${csvExport.fileName}.csv`,
      csv,
    );
  };

  if (loading) {
    return (
      <div
        style={{ height }}
        className={`flex w-full flex-col justify-end gap-2 p-2 ${className}`.trim()}
      >
        <Skeleton className='h-full w-full rounded-md' />
      </div>
    );
  }

  if (empty) {
    return (
      <div
        style={{ height }}
        className={`flex w-full items-center justify-center text-sm text-muted-foreground ${className}`.trim()}
      >
        {emptyText ?? t('enterprise.charts.noData')}
      </div>
    );
  }

  const showTools = Boolean(
    exportFileName || (csvExport && csvExport.rows.length > 0),
  );

  return (
    <div className={`group relative w-full min-w-0 ${className}`.trim()}>
      {showTools ? (
        <div className='pointer-events-auto absolute top-0 right-0 z-10 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100'>
          {exportFileName ? (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='h-7 px-2 text-xs text-muted-foreground hover:text-foreground'
              title={t('enterprise.charts.exportPng')}
              aria-label={t('enterprise.charts.exportPng')}
              onClick={handleExportPng}
            >
              <ImageDown className='size-3.5' />
            </Button>
          ) : null}
          {csvExport && csvExport.rows.length > 0 ? (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='h-7 px-2 text-xs text-muted-foreground hover:text-foreground'
              title={t('enterprise.charts.exportCsv')}
              aria-label={t('enterprise.charts.exportCsv')}
              onClick={handleExportCsv}
            >
              <Download className='size-3.5' />
            </Button>
          ) : null}
        </div>
      ) : null}
      <div
        ref={ref}
        style={{ height }}
        className={`w-full min-w-0 ${onItemClick ? 'cursor-pointer' : ''}`.trim()}
      />
    </div>
  );
}
