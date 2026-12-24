import { useReadIdentity } from '#hooks/use-read-identity';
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
  weighbillTons: number | null;
  processedTons: number | null;
}

export function OperationsTrendChart({
  subjectId,
  date,
  points,
}: {
  points?: TrendPoint[];
  date: string;
  subjectId?: string | null;
}) {
  const { t } = useTranslation();
  const api = useApiClient();
  const { identity, ready } = useReadIdentity();
  const [days, setDays] = useState<7 | 14 | 30>(30);
  const themeVersion = useChartThemeVersion();

  const query = useQuery({
    enabled: ready && !points,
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

  const series = useMemo(
    () => points?.slice(-days) ?? query.data?.data?.series ?? [],
    [points, days, query.data?.data?.series],
  );

  const hasAnyValues = useMemo(
    () =>
      series.some((p) => p.weighbillTons != null || p.processedTons != null),
    [series],
  );

  const option: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    return {
      color: [tokens.mutedColor, tokens.palette[0]],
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
          splitLine: {
            lineStyle: { color: tokens.borderColor, opacity: 0.35 },
          },
        },
      ],
      series: [
        {
          name: t('enterprise.charts.weighbillTons'),
          type: 'bar',
          barMaxWidth: 16,
          itemStyle: { opacity: 0.36, borderRadius: [3, 3, 0, 0] },
          data: series.map((p) => p.weighbillTons),
        },
        {
          name: t('enterprise.charts.processedTons'),
          type: 'line',
          symbolSize: 5,
          data: series.map((p) => p.processedTons),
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
      ],
      rows: series.map((p) => ({
        date: p.date,
        weighbillTons: p.weighbillTons,
        processedTons: p.processedTons,
      })),
    }),
    [days, series, t],
  );

  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2 pb-2'>
        <div>
          <CardTitle className='text-base'>
            {t('operations.flowTitle', { days, date })}
          </CardTitle>
          <CardDescription>{t('operations.flowHint')}</CardDescription>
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
          loading={!points && query.isPending}
          empty={
            !!(points || !query.isPending) && (!series.length || !hasAnyValues)
          }
          exportFileName={`operations-trend-${days}d`}
          csvExport={csvExport}
        />
      </CardContent>
    </Card>
  );
}
