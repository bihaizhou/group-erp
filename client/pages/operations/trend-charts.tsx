import { useMemo, useState } from 'react';
import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQuery } from '@tanstack/react-query';
import type { EChartsOption } from 'echarts';
import { Button } from '#components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import { EChartBox } from '#components/echart-box';
import { resolveChartTokens, useChartThemeVersion } from '#lib/chart-tokens';

interface TrendPoint {
  date: string;
  weighbillTons: number;
  processedTons: number;
  metalTons: number;
  sandTons: number;
  metalRatePct: number;
}

export function OperationsTrendChart({
  subjectId,
}: {
  subjectId?: string | null;
}) {
  const { t } = useTranslation();
  const api = useApiClient();
  const [days, setDays] = useState<7 | 14 | 30>(14);
  const themeVersion = useChartThemeVersion();

  const query = useQuery({
    retry: false,
    staleTime: 60_000,
    queryKey: ['slag-trends', subjectId || 'all', days],
    queryFn: ({ signal }) =>
      api.request<{ data: { days: number; series: TrendPoint[] } }>({
        path: 'slag/trends',
        query: {
          ...(subjectId ? { subjectId } : {}),
          days,
        },
        signal,
      }),
  });

  const series = useMemo(
    () => query.data?.data?.series ?? [],
    [query.data?.data?.series],
  );

  const hasAnyValues = useMemo(
    () =>
      series.some(
        (p) =>
          p.weighbillTons > 0 ||
          p.processedTons > 0 ||
          p.metalTons > 0 ||
          p.sandTons > 0,
      ),
    [series],
  );

  const option: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    return {
      color: tokens.palette,
      tooltip: { trigger: 'axis' },
      legend: {
        bottom: 0,
        textStyle: { color: tokens.mutedColor, fontSize: 11 },
      },
      grid: { top: 28, left: 12, right: 16, bottom: 38, containLabel: true },
      xAxis: {
        type: 'category',
        data: series.map((p) => p.date.slice(5)),
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      yAxis: [
        {
          type: 'value',
          name: t('operations.unitTon'),
          nameTextStyle: { color: tokens.mutedColor, fontSize: 11 },
          axisLabel: { color: tokens.mutedColor, fontSize: 11 },
          splitLine: { lineStyle: { color: tokens.borderColor, opacity: 0.35 } },
        },
        {
          type: 'value',
          name: '%',
          max: 100,
          nameTextStyle: { color: tokens.mutedColor, fontSize: 11 },
          axisLabel: { color: tokens.mutedColor, fontSize: 11 },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: t('enterprise.charts.weighbillTons'),
          type: 'bar',
          barMaxWidth: 16,
          data: series.map((p) => p.weighbillTons),
        },
        {
          name: t('enterprise.charts.processedTons'),
          type: 'bar',
          barMaxWidth: 16,
          data: series.map((p) => p.processedTons),
        },
        {
          name: t('enterprise.charts.metalTons'),
          type: 'line',
          smooth: true,
          data: series.map((p) => p.metalTons),
        },
        {
          name: t('enterprise.charts.metalRate'),
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          data: series.map((p) => p.metalRatePct),
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { type: 'dashed', opacity: 0.6 },
            label: {
              position: 'insideEndTop',
              formatter: `${t('enterprise.charts.avgLine')} {c}%`,
              fontSize: 10,
              color: tokens.mutedColor,
              backgroundColor: 'transparent',
              padding: [2, 4],
            },
            data: [{ type: 'average' }],
          },
        },
      ],
    };
  }, [series, t, themeVersion]);

  const csvExport = useMemo(
    () => ({
      fileName: `operations-trend-${days}d`,
      columns: [
        { key: 'date', label: t('enterprise.print.date') },
        { key: 'weighbillTons', label: t('enterprise.charts.weighbillTons') },
        { key: 'processedTons', label: t('enterprise.charts.processedTons') },
        { key: 'metalTons', label: t('enterprise.charts.metalTons') },
        { key: 'metalRatePct', label: t('enterprise.charts.metalRate') },
      ],
      rows: series.map((p) => ({
        date: p.date,
        weighbillTons: p.weighbillTons,
        processedTons: p.processedTons,
        metalTons: p.metalTons,
        metalRatePct: p.metalRatePct,
      })),
    }),
    [days, series, t],
  );

  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2 pb-2'>
        <div>
          <CardTitle className='text-base'>
            {t('enterprise.charts.operationsTrendTitle', { days })}
          </CardTitle>
          <CardDescription>
            {t('enterprise.charts.operationsTrendDesc')}
          </CardDescription>
        </div>
        <div className='inline-flex items-center gap-1'>
          {([7, 14, 30] as const).map((d) => (
            <Button
              key={d}
              type='button'
              size='sm'
              variant={days === d ? 'secondary' : 'outline'}
              onClick={() => setDays(d)}
            >
              {t(`enterprise.charts.days${d}`)}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent>
        <EChartBox
          option={option}
          height={265}
          loading={query.isPending}
          empty={!query.isPending && (!series.length || !hasAnyValues)}
          exportFileName={`operations-trend-${days}d`}
          csvExport={csvExport}
        />
      </CardContent>
    </Card>
  );
}

export function CompanyComparisonChart({
  items,
  onSelectCompany,
}: {
  items: {
    subjectId?: string | null;
    subjectName?: string | null;
    production?: {
      processed: number | string;
      metalRate: number | string | null;
    } | null;
  }[];
  onSelectCompany?: (subjectId: string) => void;
}) {
  const { t } = useTranslation();
  const themeVersion = useChartThemeVersion();

  const option: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    const names = items.map((i) => i.subjectName || '—');
    const processed = items.map(
      (i) => Number(i.production?.processed ?? 0) || 0,
    );
    const rates = items.map((i) => {
      if (i.production?.metalRate == null) return 0;
      const raw = Number(i.production.metalRate);
      return Number.isFinite(raw) ? Number(raw.toFixed(2)) : 0;
    });
    return {
      color: tokens.palette,
      tooltip: { trigger: 'axis' },
      legend: {
        bottom: 0,
        textStyle: { color: tokens.mutedColor, fontSize: 11 },
      },
      grid: { top: 28, left: 12, right: 16, bottom: 42, containLabel: true },
      xAxis: {
        type: 'category',
        data: names,
        axisLabel: {
          color: tokens.mutedColor,
          fontSize: 11,
          interval: 0,
          rotate: names.length > 6 ? 20 : 0,
        },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      yAxis: [
        {
          type: 'value',
          name: t('operations.unitTon'),
          axisLabel: { color: tokens.mutedColor, fontSize: 11 },
          splitLine: { lineStyle: { color: tokens.borderColor, opacity: 0.35 } },
        },
        {
          type: 'value',
          name: '%',
          max: 100,
          axisLabel: { color: tokens.mutedColor, fontSize: 11 },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: t('enterprise.charts.processedTons'),
          type: 'bar',
          barMaxWidth: 28,
          data: processed,
        },
        {
          name: t('enterprise.charts.metalRate'),
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          data: rates,
        },
      ],
    };
  }, [items, t, themeVersion]);

  const csvExport = useMemo(
    () => ({
      fileName: 'company-output-comparison',
      columns: [
        { key: 'company', label: t('enterprise.print.company') },
        { key: 'processed', label: t('enterprise.charts.processedTons') },
        { key: 'metalRate', label: t('enterprise.charts.metalRate') },
      ],
      rows: items.map((i) => ({
        company: i.subjectName || '—',
        processed: Number(i.production?.processed ?? 0) || 0,
        metalRate:
          i.production?.metalRate != null
            ? Number(Number(i.production.metalRate).toFixed(2))
            : 0,
      })),
    }),
    [items, t],
  );

  if (items.length === 0) return null;

  return (
    <Card>
      <CardHeader className='pb-2'>
        <CardTitle className='text-base'>
          {t('enterprise.charts.companyOutputTitle')}
        </CardTitle>
        <CardDescription>{t('enterprise.charts.drillDownHint')}</CardDescription>
      </CardHeader>
      <CardContent>
        <EChartBox
          option={option}
          height={250}
          exportFileName='company-output-comparison'
          csvExport={csvExport}
          onItemClick={
            onSelectCompany
              ? ({ dataIndex }) => {
                  const targetId = items[dataIndex]?.subjectId;
                  if (targetId) onSelectCompany(targetId);
                }
              : undefined
          }
        />
      </CardContent>
    </Card>
  );
}
