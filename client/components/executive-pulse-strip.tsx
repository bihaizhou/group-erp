import { useMemo } from 'react';
import { Link } from 'react-router';
import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQuery } from '@tanstack/react-query';
import type { TrendPoint } from './module-charts.js';
import { ArrowRight, TrendingDown, TrendingUp } from 'lucide-react';
import { Button } from '#components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import { StatusBadge } from '#components/status-badge';

function MiniSparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = Math.max(max - min, 0.001);
  const width = 96;
  const height = 28;
  const points = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * width;
      const y = height - ((v - min) / span) * (height - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className='shrink-0 overflow-visible text-primary'
      aria-hidden='true'
    >
      <polyline
        fill='none'
        stroke='currentColor'
        strokeWidth='2'
        strokeLinecap='round'
        strokeLinejoin='round'
        points={points}
      />
    </svg>
  );
}

/** Executive Pulse Strip for Management Home Page (7d Totals + WoW Delta + Inline Sparklines) */
export function ExecutivePulseStrip({ enabled }: { enabled: boolean }) {
  const { t, i18n } = useTranslation();
  const api = useApiClient();

  const query = useQuery({
    retry: false,
    staleTime: 60_000,
    enabled,
    queryKey: ['home-executive-pulse-14d'],
    queryFn: ({ signal }) =>
      api
        .request<{ data?: { series?: TrendPoint[] } }>({
          path: 'slag/trends',
          query: { days: 14 },
          signal,
        })
        .catch(() => null),
  });

  const metrics = useMemo(() => {
    const series = query.data?.data?.series ?? [];
    if (series.length < 7) return null;
    const prev7 = series.slice(0, Math.max(0, series.length - 7));
    const last7 = series.slice(-7);
    const sum = (arr: TrendPoint[], pick: (p: TrendPoint) => number) =>
      arr.reduce((acc, p) => acc + pick(p), 0);
    const delta = (curr: number, prev: number) => {
      if (prev <= 0 || prev7.length < 7) return null;
      return Math.round(((curr - prev) / prev) * 1000) / 10;
    };

    const procCurr = sum(last7, (p) => p.processedTons);
    const procPrev = sum(prev7, (p) => p.processedTons);
    const wbCurr = sum(last7, (p) => p.weighbillTons);
    const wbPrev = sum(prev7, (p) => p.weighbillTons);
    const metCurr = sum(last7, (p) => p.metalTons);
    const metPrev = sum(prev7, (p) => p.metalTons);
    const rateCurr =
      procCurr > 0 ? Math.round((metCurr / procCurr) * 10000) / 100 : 0;
    const ratePrev =
      procPrev > 0 ? Math.round((metPrev / procPrev) * 10000) / 100 : 0;

    if (procCurr === 0 && wbCurr === 0 && metCurr === 0) return null;

    const tonUnit = t('operations.unitTon');
    return [
      {
        key: 'processed',
        label: t('enterprise.charts.pulseProcessed'),
        value: `${Math.round(procCurr).toLocaleString(i18n.language)}`,
        unit: tonUnit,
        wow: delta(procCurr, procPrev),
        spark: last7.map((p) => p.processedTons),
      },
      {
        key: 'weighbill',
        label: t('enterprise.charts.pulseWeighbill'),
        value: `${Math.round(wbCurr).toLocaleString(i18n.language)}`,
        unit: tonUnit,
        wow: delta(wbCurr, wbPrev),
        spark: last7.map((p) => p.weighbillTons),
      },
      {
        key: 'metal',
        label: t('enterprise.charts.pulseMetal'),
        value: `${Math.round(metCurr * 10) / 10}`,
        unit: tonUnit,
        wow: delta(metCurr, metPrev),
        spark: last7.map((p) => p.metalTons),
      },
      {
        key: 'rate',
        label: t('enterprise.charts.pulseRate'),
        value: procCurr > 0 ? rateCurr.toFixed(1) : '—',
        unit: procCurr > 0 ? '%' : null,
        wow: procCurr > 0 ? delta(rateCurr, ratePrev) : null,
        spark: last7.map((p) => p.metalRatePct),
      },
    ];
  }, [i18n.language, query.data?.data?.series, t]);

  if (!enabled || !metrics) return null;

  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2'>
        <div>
          <CardTitle className='text-base'>
            {t('enterprise.charts.pulseTitle')}
          </CardTitle>
          <CardDescription>
            {t('enterprise.charts.operationsTrendDesc')}
          </CardDescription>
        </div>
        <Button
          size='sm'
          variant='outline'
          nativeButton={false}
          render={<Link to='/functions/operations/overview' />}
        >
          {t('dashboard.viewAll')}
          <ArrowRight className='size-3.5' />
        </Button>
      </CardHeader>
      <CardContent
        data-metric-strip=''
        className='grid sm:grid-cols-2 lg:grid-cols-4'
      >
        {metrics.map((m) => (
          <div
            key={m.key}
            className='flex flex-wrap items-end justify-between gap-2'
          >
            <div className='min-w-0 space-y-1'>
              <div className='text-xs text-muted-foreground'>{m.label}</div>
              <div data-metric-value=''>
                {m.value}
                {m.unit && <small> {m.unit}</small>}
              </div>
              <StatusBadge
                size='sm'
                tone={
                  m.wow == null
                    ? 'neutral'
                    : m.wow > 0
                      ? 'success'
                      : m.wow < 0
                        ? 'warning'
                        : 'neutral'
                }
              >
                {m.wow == null ? null : m.wow > 0 ? (
                  <TrendingUp className='mr-1 inline size-3' />
                ) : m.wow < 0 ? (
                  <TrendingDown className='mr-1 inline size-3' />
                ) : null}
                {m.wow == null
                  ? t('enterprise.charts.noComparison')
                  : m.wow > 0
                    ? t('enterprise.charts.momUp', { pct: m.wow })
                    : m.wow < 0
                      ? t('enterprise.charts.momDown', { pct: m.wow })
                      : t('enterprise.charts.momFlat')}
              </StatusBadge>
            </div>
            <MiniSparkline values={m.spark} />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
