import { useSalesFutures } from './use-sales-futures.js';
import { useMarket } from './use-market.js';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useSalesAnalytics } from './use-sales-analytics.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { EChartsOption } from 'echarts';
import {
  Building2,
  ChevronDown,
  EyeOff,
  Layers,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { Button } from '#components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#components/ui/tabs';
import { StatusBadge } from '#components/status-badge';
import { nativeSelectClass } from '#components/native-controls';
import { EChartBox } from '#components/echart-box';
import { useChartThemeVersion } from '#lib/chart-tokens';
import { resolveQuietChartTones } from '../operations/chart-tones.js';

function DeltaBadge({
  pct,
  upText,
  downText,
  flatText,
}: {
  pct: number | null;
  upText: string;
  downText: string;
  flatText: string;
}) {
  if (pct === null) return null;
  const tone = pct > 0 ? 'success' : pct < 0 ? 'warning' : 'neutral';
  return (
    <StatusBadge tone={tone} size='sm'>
      {pct > 0 ? (
        <TrendingUp className='mr-1 inline size-3' />
      ) : pct < 0 ? (
        <TrendingDown className='mr-1 inline size-3' />
      ) : null}
      {pct > 0 ? upText : pct < 0 ? downText : flatText}
    </StatusBadge>
  );
}

/**
 * Sales Price & Volume Analytics Panel:
 * 1. Longitudinal historical comparison (monthly quantity, weighted avg price,
 *    group monthly benchmark price overlay, and period-over-period deltas).
 * 2. Cross-company horizontal comparison (sister project companies' volume,
 *    weighted avg price, price band, share of group volume, and variance vs group avg).
 * 3. Per-SKU breakdown table with 1-click SKU drill-filter.
 */
export function SalesAnalyticsPanel({
  subjectId,
  enabled = true,
}: {
  subjectId: string;
  enabled?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [urlParams] = useSearchParams();
  const themeVersion = useChartThemeVersion();

  const [months, setMonths] = useState<3 | 6 | 12>(6);
  const [metricMode, setMetricMode] = useState<'ordered' | 'shipped'>(
    'ordered',
  );
  const [groupMode, setGroupMode] = useState(false);
  const [showSingleProject, setShowSingleProject] = useState(false);
  const [skuId, setSkuId] = useState(() => urlParams.get('skuId') ?? '');
  const [customerId, setCustomerId] = useState(
    () => urlParams.get('customerId') ?? '',
  );

  const query = useSalesAnalytics(
    subjectId,
    enabled,
    months,
    metricMode,
    groupMode,
    skuId,
    customerId,
  );
  const data = query.data?.data;
  const priceMasked = data?.priceMasked ?? false;
  const companyPrices =
    enabled && !!subjectId && data?.scope === 'company' && !priceMasked;
  const futures = useSalesFutures(subjectId, skuId, companyPrices);
  const lotId = urlParams.get('lotId');
  const market = useMarket(subjectId, !!lotId && companyPrices);
  const lot =
    companyPrices && !groupMode && !market.isError && market.data?.visible
      ? market.data.lots.find(
          (l) => l.id === lotId && l.skuId === skuId && !l.issue,
        )
      : undefined;
  const referencePrice = lot?.snapshot?.price;
  const referenceLabel = t(
    lot?.snapshot?.status === '2'
      ? 'execution.market.sold'
      : lot?.snapshot?.status === '3'
        ? 'execution.market.lastOffer'
        : 'execution.market.offer',
  );
  const symbol = companyPrices ? futures.symbol : null;
  const linkedSymbols = useMemo(
    () =>
      new Map(
        companyPrices
          ? futures.settings?.mappings.map((m) => [m.skuId, m.symbol])
          : [],
      ),
    [companyPrices, futures.settings],
  );
  const quotes = symbol ? futures.quotes : null;
  const futureLabel = symbol
    ? t('enterprise.salesAnalytics.futuresLabel', {
        name: t('enterprise.salesAnalytics.' + symbol),
        symbol,
      })
    : '';
  const unitSuffix = data?.summary.unitName ? ` ${data.summary.unitName}` : '';

  const fmtNum = (val: number | null | undefined, digits = 2) => {
    if (val === null || val === undefined || !Number.isFinite(val)) return '—';
    return val.toLocaleString(i18n.language, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  };
  const fmtMoney = (val: number | null | undefined) => {
    if (val === null || val === undefined || !Number.isFinite(val)) return '—';
    return `¥${fmtNum(val, 2)}`;
  };

  const monthlyTrend = useMemo(
    () => data?.monthlyTrend ?? [],
    [data?.monthlyTrend],
  );
  const benchmark = monthlyTrend.some((m) => quotes?.monthly[m.month] != null)
    ? quotes
    : null;
  const companyComparison = useMemo(
    () => data?.companyComparison ?? [],
    [data?.companyComparison],
  );
  const showComparison =
    companyComparison.length > 1 ||
    (companyComparison.length === 1 && showSingleProject);
  const skuBreakdown = useMemo(
    () => data?.skuBreakdown ?? [],
    [data?.skuBreakdown],
  );

  const hasLongitudinalData = useMemo(
    () => monthlyTrend.some((m) => m.quantity > 0 || (m.avgUnitPrice ?? 0) > 0),
    [monthlyTrend],
  );

  // Mixed products have comparable amounts but no common selling price.
  const hasPrices =
    !priceMasked &&
    monthlyTrend.some(
      (row) => row.avgUnitPrice != null || row.groupAvgUnitPrice != null,
    );
  const companyPricesAvailable =
    !priceMasked && companyComparison.some((row) => row.avgUnitPrice != null);
  const hasPricesAxis =
    hasPrices ||
    !!benchmark ||
    (!!referencePrice && data?.summary.unitName === lot?.unit);
  const longitudinalOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveQuietChartTones();
    const yAxes: EChartsOption['yAxis'] = !hasPricesAxis
      ? {
          type: 'value',
          name:
            data?.summary.unitName || t('enterprise.salesAnalytics.seriesQty'),
          nameTextStyle: { color: tokens.mutedColor, fontSize: 11 },
          axisLabel: { color: tokens.mutedColor, fontSize: 11 },
          splitLine: {
            lineStyle: { color: tokens.borderColor, opacity: 0.35 },
          },
        }
      : [
          {
            type: 'value',
            name:
              data?.summary.unitName ||
              t('enterprise.salesAnalytics.seriesQty'),
            nameTextStyle: { color: tokens.mutedColor, fontSize: 11 },
            axisLabel: { color: tokens.mutedColor, fontSize: 11 },
            splitLine: {
              lineStyle: { color: tokens.borderColor, opacity: 0.35 },
            },
          },
          {
            type: 'value',
            name: '¥',
            nameTextStyle: { color: tokens.mutedColor, fontSize: 11 },
            axisLabel: { color: tokens.mutedColor, fontSize: 11 },
            splitLine: { show: false },
          },
        ];

    if (benchmark && Array.isArray(yAxes)) {
      yAxes.push({
        type: 'value',
        position: 'right',
        offset: 68,
        scale: true,
        name: t('enterprise.salesAnalytics.perTon'),
        nameTextStyle: { color: tokens.refLine, fontSize: 11 },
        axisLabel: { color: tokens.refLine, fontSize: 11 },
        splitLine: { show: false },
      });
    }
    const series: EChartsOption['series'] = [
      {
        name: t('enterprise.salesAnalytics.seriesQty'),
        type: 'bar',
        barMaxWidth: 22,
        data: monthlyTrend.map((m) => m.quantity),
      },
      ...(hasPrices
        ? [
            {
              name: t('enterprise.salesAnalytics.seriesAvgPrice'),
              type: 'line' as const,
              yAxisIndex: 1,
              smooth: true,
              connectNulls: false,
              data: monthlyTrend.map((m) => m.avgUnitPrice),
            },
            {
              name: t('enterprise.salesAnalytics.seriesGroupAvgPrice'),
              type: 'line' as const,
              yAxisIndex: 1,
              smooth: true,
              connectNulls: false,
              lineStyle: { type: 'dashed' as const, width: 2 },
              data: monthlyTrend.map((m) => m.groupAvgUnitPrice),
            },
          ]
        : []),
      ...(referencePrice && data?.summary.unitName === lot?.unit
        ? [
            {
              type: 'line' as const,
              name: referenceLabel + ' #' + lot?.goodsId,
              yAxisIndex: 1,
              showSymbol: false,
              lineStyle: { type: 'dotted' as const, width: 3 },
              data: monthlyTrend.map(() => Number(referencePrice)),
            },
          ]
        : []),
      ...(benchmark
        ? [
            {
              type: 'line' as const,
              name: futureLabel,
              yAxisIndex: 2,
              symbol: 'diamond',
              symbolSize: 8,
              connectNulls: false,
              data: monthlyTrend.map((m) => benchmark.monthly[m.month] ?? null),
            },
          ]
        : []),
    ];

    return {
      color: [tokens.blue, tokens.ink, tokens.slate, tokens.refLine],
      tooltip: { trigger: 'axis' },
      legend: {
        show: hasPricesAxis,
        bottom: 0,
        textStyle: { color: tokens.mutedColor, fontSize: 11 },
      },
      grid: {
        top: hasPricesAxis ? 50 : 28,
        left: 12,
        right: benchmark ? 82 : 16,
        bottom: benchmark ? 62 : hasPricesAxis ? 38 : 12,
        containLabel: true,
      },
      xAxis: {
        type: 'category',
        data: monthlyTrend.map((m) => m.month),
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      yAxis: yAxes,
      series,
    };
  }, [
    benchmark,
    referencePrice,
    referenceLabel,
    lot?.unit,
    lot?.goodsId,
    futureLabel,
    data?.summary.unitName,
    monthlyTrend,
    hasPrices,
    hasPricesAxis,
    t,
    themeVersion,
  ]);

  const horizontalOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveQuietChartTones();
    const names = companyComparison.map((c) => c.companyName);
    const groupAvg = data?.summary.groupAvgUnitPrice ?? null;

    const yAxes: EChartsOption['yAxis'] = !companyPricesAvailable
      ? {
          type: 'value',
          name:
            data?.summary.unitName || t('enterprise.salesAnalytics.seriesQty'),
          nameTextStyle: { color: tokens.mutedColor, fontSize: 11 },
          axisLabel: { color: tokens.mutedColor, fontSize: 11 },
          splitLine: {
            lineStyle: { color: tokens.borderColor, opacity: 0.35 },
          },
        }
      : [
          {
            type: 'value',
            name:
              data?.summary.unitName ||
              t('enterprise.salesAnalytics.seriesQty'),
            nameTextStyle: { color: tokens.mutedColor, fontSize: 11 },
            axisLabel: { color: tokens.mutedColor, fontSize: 11 },
            splitLine: {
              lineStyle: { color: tokens.borderColor, opacity: 0.35 },
            },
          },
          {
            type: 'value',
            name: '¥',
            nameTextStyle: { color: tokens.mutedColor, fontSize: 11 },
            axisLabel: { color: tokens.mutedColor, fontSize: 11 },
            splitLine: { show: false },
          },
        ];

    const series: EChartsOption['series'] = [
      {
        name: t('enterprise.salesAnalytics.seriesQty'),
        type: 'bar',
        barMaxWidth: 28,
        data: companyComparison.map((c) => ({
          value: c.quantity,
          itemStyle: {
            color: c.isCurrentCompany ? tokens.blue : tokens.slate,
          },
        })),
      },
      ...(companyPricesAvailable
        ? [
            {
              name: t('enterprise.salesAnalytics.seriesCompanyAvgPrice'),
              type: 'line' as const,
              lineStyle: { opacity: 0 },
              showAllSymbol: true,
              yAxisIndex: 1,
              symbolSize: 9,
              data: companyComparison.map((c) => c.avgUnitPrice),
              ...(groupAvg !== null
                ? {
                    markLine: {
                      silent: true,
                      symbol: 'none',
                      lineStyle: { type: 'dashed' as const, opacity: 0.7 },
                      label: {
                        position: 'insideStartTop' as const,
                        formatter: `${t('enterprise.salesAnalytics.groupAvgLabel')} ¥${groupAvg}`,
                        fontSize: 10,
                        color: tokens.mutedColor,
                      },
                      data: [{ yAxis: groupAvg }],
                    },
                  }
                : {}),
            },
          ]
        : []),
    ];

    return {
      color: [tokens.blue, tokens.ink],
      tooltip: { trigger: 'axis' },
      legend: {
        show: companyPricesAvailable,
        bottom: 0,
        textStyle: { color: tokens.mutedColor, fontSize: 11 },
      },
      grid: {
        top: companyPricesAvailable ? 50 : 28,
        left: 12,
        right: 16,
        bottom: companyPricesAvailable ? 42 : 12,
        containLabel: true,
      },
      xAxis: {
        type: 'category',
        data: names,
        axisLabel: {
          color: tokens.mutedColor,
          fontSize: 11,
          interval: 0,
          rotate: names.length > 5 ? 18 : 0,
        },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      yAxis: yAxes,
      series,
    };
  }, [
    companyComparison,
    data?.summary.groupAvgUnitPrice,
    data?.summary.unitName,
    companyPricesAvailable,
    t,
    themeVersion,
  ]);

  const longitudinalCsv = useMemo(
    () => ({
      fileName: `sales-longitudinal-${months}m`,
      columns: [
        { key: 'month', label: t('enterprise.print.date') },
        { key: 'quantity', label: t('enterprise.salesAnalytics.colQty') },
        ...(!priceMasked
          ? [
              {
                key: 'amount',
                label: t('enterprise.salesAnalytics.colAmount'),
              },
              {
                key: 'avgUnitPrice',
                label: t('enterprise.salesAnalytics.colAvgPrice'),
              },
              {
                key: 'groupAvgUnitPrice',
                label: t('enterprise.salesAnalytics.colGroupAvg'),
              },
            ]
          : []),
        ...(benchmark ? [{ key: 'futures', label: futureLabel }] : []),
      ],
      rows: monthlyTrend.map((m) => ({
        month: m.month,
        quantity: m.quantity,
        amount: m.amount ?? '',
        avgUnitPrice: m.avgUnitPrice ?? '',
        groupAvgUnitPrice: m.groupAvgUnitPrice ?? '',
        futures: benchmark?.monthly[m.month] ?? '',
      })),
    }),
    [benchmark, futureLabel, months, monthlyTrend, priceMasked, t],
  );

  const horizontalCsv = useMemo(
    () => ({
      fileName: `sales-cross-company-${months}m`,
      columns: [
        {
          key: 'companyName',
          label: t('enterprise.salesAnalytics.colCompany'),
        },
        { key: 'orderCount', label: t('enterprise.salesAnalytics.colOrders') },
        { key: 'quantity', label: t('enterprise.salesAnalytics.colQty') },
        {
          key: 'shareOfGroupQtyPct',
          label: t('enterprise.salesAnalytics.colShare'),
        },
        ...(!priceMasked
          ? [
              {
                key: 'amount',
                label: t('enterprise.salesAnalytics.colAmount'),
              },
              {
                key: 'avgUnitPrice',
                label: t('enterprise.salesAnalytics.colAvgPrice'),
              },
              {
                key: 'vsGroupPricePct',
                label: t('enterprise.salesAnalytics.colVsGroup'),
              },
            ]
          : []),
      ],
      rows: companyComparison.map((c) => ({
        companyName: c.companyName,
        orderCount: c.orderCount,
        quantity: c.quantity,
        shareOfGroupQtyPct: `${c.shareOfGroupQtyPct}%`,
        amount: c.amount ?? '',
        avgUnitPrice: c.avgUnitPrice ?? '',
        vsGroupPricePct:
          c.vsGroupPricePct !== null ? `${c.vsGroupPricePct}%` : '',
      })),
    }),
    [companyComparison, months, priceMasked, t],
  );

  if (!enabled || !subjectId) return null;
  if (query.isError || !data)
    return (
      <div
        id='sales-price-volume-analytics'
        role={query.isError ? 'alert' : 'status'}
        className='flex items-center gap-2 text-sm text-muted-foreground'
      >
        {t(
          query.isError
            ? 'dashboard.sales.projects.failed'
            : 'dashboard.sales.projects.loading',
        )}
        {query.isError && (
          <Button
            variant='outline'
            size='sm'
            onClick={() => void query.refetch()}
          >
            {t('companyScope.retry')}
          </Button>
        )}
      </div>
    );

  return (
    <div id='sales-price-volume-analytics' className='space-y-4'>
      {lot && referencePrice && (
        <div className='flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm'>
          <strong>
            {lot.product} · #{lot.goodsId} · {referenceLabel} ¥{referencePrice}/
            {lot.unit}
          </strong>
          <a className='underline' href={'#lot-' + lot.id}>
            {t('execution.market.back')}
          </a>
        </div>
      )}
      <Card>
        <CardHeader className='flex flex-col gap-3 pb-3'>
          <div className='flex flex-wrap items-start justify-between gap-3'>
            <div>
              <CardTitle className='text-base'>
                {t('enterprise.salesAnalytics.title')}
              </CardTitle>
              <CardDescription>
                {t('enterprise.salesAnalytics.description')}
              </CardDescription>
            </div>
            <div className='flex flex-wrap items-center gap-2'>
              <div className='inline-flex items-center gap-1'>
                {([3, 6, 12] as const).map((m) => (
                  <Button
                    key={m}
                    type='button'
                    size='sm'
                    variant={months === m ? 'secondary' : 'outline'}
                    onClick={() => setMonths(m)}
                  >
                    {t(`enterprise.charts.months${m}`)}
                  </Button>
                ))}
              </div>
              <div className='inline-flex items-center gap-1'>
                <Button
                  type='button'
                  size='sm'
                  variant={metricMode === 'ordered' ? 'secondary' : 'outline'}
                  onClick={() => setMetricMode('ordered')}
                >
                  {t('enterprise.salesAnalytics.metricOrdered')}
                </Button>
                <Button
                  type='button'
                  size='sm'
                  variant={metricMode === 'shipped' ? 'secondary' : 'outline'}
                  onClick={() => setMetricMode('shipped')}
                >
                  {t('enterprise.salesAnalytics.metricShipped')}
                </Button>
              </div>
              {data?.canCompareAllCompanies ? (
                <div className='inline-flex items-center gap-1'>
                  <Button
                    type='button'
                    size='sm'
                    variant={!groupMode ? 'secondary' : 'outline'}
                    onClick={() => setGroupMode(false)}
                  >
                    <Building2 className='size-3.5' />
                    {t('enterprise.charts.singleCompanyMode')}
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    variant={groupMode ? 'secondary' : 'outline'}
                    onClick={() => {
                      setGroupMode(true);
                      setCustomerId('');
                    }}
                  >
                    <Layers className='size-3.5' />
                    {t('enterprise.charts.groupConsolidatedMode')}
                  </Button>
                </div>
              ) : null}
            </div>
          </div>

          <div className='flex flex-wrap items-center gap-2'>
            <select
              aria-label={t('enterprise.salesAnalytics.colSku')}
              className={`${nativeSelectClass} h-8 w-full text-xs sm:w-64`}
              value={skuId}
              onChange={(e) => setSkuId(e.target.value)}
            >
              <option value=''>{t('enterprise.salesAnalytics.allSkus')}</option>
              {(data?.skuOptions ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {[s.code, s.name, s.specification]
                    .filter(Boolean)
                    .join(' · ')}
                  {s.unitName ? ` (${s.unitName})` : ''}
                  {linkedSymbols.get(s.id)
                    ? ' · ' +
                      t('enterprise.salesAnalytics.' + linkedSymbols.get(s.id))
                    : ''}
                </option>
              ))}
            </select>
            <select
              aria-label={t('enterprise.print.customer')}
              className={`${nativeSelectClass} h-8 w-full text-xs sm:w-52`}
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
            >
              <option value=''>
                {t('enterprise.salesAnalytics.allCustomers')}
              </option>
              {(data?.customerOptions ?? []).map((cu) => (
                <option key={cu.id} value={cu.id}>
                  {cu.name} ({cu.orderCount})
                </option>
              ))}
            </select>
            {companyPrices && futures.error && (
              <span role='alert' className='text-sm'>
                {t('enterprise.salesAnalytics.configError')}
              </span>
            )}
            {skuId ? (
              <Button
                type='button'
                size='sm'
                variant='ghost'
                className='h-8 px-2 text-xs'
                onClick={() => setSkuId('')}
              >
                <X className='mr-1 size-3.5' />
                {t('enterprise.salesAnalytics.clearSkuFilter')}
              </Button>
            ) : (
              !priceMasked && (
                <span className='text-xs text-muted-foreground'>
                  {t('enterprise.salesAnalytics.skuHint')}
                </span>
              )
            )}
          </div>

          {priceMasked ? (
            <div className='flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground'>
              <EyeOff className='size-3.5 shrink-0' />
              <span>{t('enterprise.salesAnalytics.priceMaskedNotice')}</span>
            </div>
          ) : null}
        </CardHeader>

        <CardContent className='space-y-4 pt-0'>
          <div data-metric-strip='' className='grid'>
            <div className='metric-item'>
              <div className='text-xs text-muted-foreground'>
                {t('enterprise.salesAnalytics.kpiQty')}
              </div>
              <div className='text-xl font-semibold tabular-nums'>
                {fmtNum(data?.summary.totalQty ?? 0, 2)}
                {unitSuffix}
              </div>
              <div className='flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground'>
                <span>
                  {t('enterprise.salesAnalytics.orderCountSuffix', {
                    count: data?.summary.orderCount ?? 0,
                  })}
                </span>
                <DeltaBadge
                  pct={data?.summary.qtyChangePct ?? null}
                  upText={t('enterprise.salesAnalytics.vsPrevUp', {
                    pct: data?.summary.qtyChangePct ?? 0,
                  })}
                  downText={t('enterprise.salesAnalytics.vsPrevDown', {
                    pct: data?.summary.qtyChangePct ?? 0,
                  })}
                  flatText={t('enterprise.salesAnalytics.vsPrevFlat')}
                />
              </div>
            </div>

            {!priceMasked ? (
              <>
                {data.summary.avgUnitPrice != null && (
                  <div className='metric-item'>
                    <div className='text-xs text-muted-foreground'>
                      {t('enterprise.salesAnalytics.kpiAvgPrice')}
                    </div>
                    <div className='text-xl font-semibold tabular-nums'>
                      {fmtMoney(data?.summary.avgUnitPrice)}
                      {data?.summary.unitName
                        ? ` / ${data.summary.unitName}`
                        : ''}
                    </div>
                    <div className='flex flex-wrap items-center gap-1.5'>
                      <DeltaBadge
                        pct={data?.summary.priceChangePct ?? null}
                        upText={t('enterprise.salesAnalytics.vsPrevUp', {
                          pct: data?.summary.priceChangePct ?? 0,
                        })}
                        downText={t('enterprise.salesAnalytics.vsPrevDown', {
                          pct: data?.summary.priceChangePct ?? 0,
                        })}
                        flatText={t('enterprise.salesAnalytics.vsPrevFlat')}
                      />
                      <DeltaBadge
                        pct={data?.summary.vsGroupPricePct ?? null}
                        upText={t('enterprise.salesAnalytics.vsGroupUp', {
                          pct: data?.summary.vsGroupPricePct ?? 0,
                        })}
                        downText={t('enterprise.salesAnalytics.vsGroupDown', {
                          pct: data?.summary.vsGroupPricePct ?? 0,
                        })}
                        flatText={t('enterprise.salesAnalytics.vsGroupFlat')}
                      />
                    </div>
                  </div>
                )}

                <div className='metric-item'>
                  <div className='text-xs text-muted-foreground'>
                    {t('enterprise.salesAnalytics.kpiAmount')}
                  </div>
                  <div className='text-xl font-semibold tabular-nums'>
                    {fmtMoney(data?.summary.totalAmount)}
                  </div>
                  <div className='flex flex-wrap items-center gap-1.5'>
                    <DeltaBadge
                      pct={data?.summary.amountChangePct ?? null}
                      upText={t('enterprise.salesAnalytics.vsPrevUp', {
                        pct: data?.summary.amountChangePct ?? 0,
                      })}
                      downText={t('enterprise.salesAnalytics.vsPrevDown', {
                        pct: data?.summary.amountChangePct ?? 0,
                      })}
                      flatText={t('enterprise.salesAnalytics.vsPrevFlat')}
                    />
                  </div>
                </div>

                {data.summary.avgUnitPrice != null && (
                  <div className='metric-item'>
                    <div className='text-xs text-muted-foreground'>
                      {t('enterprise.salesAnalytics.kpiPriceBand')}
                    </div>
                    <div className='text-lg font-semibold tabular-nums'>
                      {data?.summary.minUnitPrice != null &&
                      data?.summary.maxUnitPrice != null
                        ? `${fmtMoney(data.summary.minUnitPrice)} ~ ${fmtMoney(data.summary.maxUnitPrice)}`
                        : '—'}
                    </div>
                    <div className='text-xs text-muted-foreground tabular-nums'>
                      {t('enterprise.salesAnalytics.groupAvgLabel')}:{' '}
                      {fmtMoney(data?.summary.groupAvgUnitPrice)}
                    </div>
                  </div>
                )}
              </>
            ) : null}
          </div>

          <div
            className={
              showComparison ? 'grid gap-4 lg:grid-cols-2' : 'grid gap-4'
            }
          >
            <Card className='shadow-none'>
              <CardHeader className='pb-2'>
                <CardTitle className='flex flex-wrap items-center justify-between gap-2 text-sm font-semibold'>
                  {t('enterprise.salesAnalytics.longitudinalTitle', { months })}
                  {companyComparison.length === 1 && (
                    <Button
                      type='button'
                      size='sm'
                      variant='ghost'
                      className='h-6 text-xs font-normal'
                      aria-expanded={showComparison}
                      onClick={() => setShowSingleProject((value) => !value)}
                    >
                      {t('enterprise.salesAnalytics.horizontalTitle')}
                      <ChevronDown
                        className={
                          showComparison ? 'size-3.5 rotate-180' : 'size-3.5'
                        }
                      />
                    </Button>
                  )}
                </CardTitle>
                <CardDescription className='text-xs'>
                  {hasPrices
                    ? t('enterprise.salesAnalytics.longitudinalDesc')
                    : t('enterprise.salesAnalytics.byMonth')}
                  {symbol && (
                    <span className='mt-1 block'>
                      {futureLabel} ·{' '}
                      {benchmark
                        ? t('enterprise.salesAnalytics.quoteSource', {
                            date: benchmark.lastDate,
                          })
                        : t(
                            futures.loading
                              ? 'enterprise.salesAnalytics.loadingQuotes'
                              : 'enterprise.salesAnalytics.noQuotes',
                          )}
                    </span>
                  )}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <EChartBox
                  option={longitudinalOption}
                  height={benchmark ? 325 : 265}
                  loading={query.isPending}
                  empty={!query.isPending && !hasLongitudinalData}
                  exportFileName={`sales-longitudinal-${months}m`}
                  csvExport={longitudinalCsv}
                />
              </CardContent>
            </Card>

            {showComparison && (
              <Card className='shadow-none'>
                <CardHeader className='pb-2'>
                  <CardTitle className='text-sm font-semibold'>
                    {t('enterprise.salesAnalytics.horizontalTitle')}
                  </CardTitle>
                  <CardDescription className='text-xs'>
                    {t('enterprise.salesAnalytics.horizontalDesc')}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <EChartBox
                    option={horizontalOption}
                    height={265}
                    loading={query.isPending}
                    empty={!query.isPending && companyComparison.length === 0}
                    exportFileName={`sales-cross-company-${months}m`}
                    csvExport={horizontalCsv}
                    onItemClick={({ dataIndex }) => {
                      const picked = companyComparison[dataIndex];
                      if (picked && picked.canDrillDown) {
                        setGroupMode(false);
                        void navigate(
                          `/functions/sales/overview?subjectId=${encodeURIComponent(picked.subjectId)}&salesView=analytics`,
                        );
                      }
                    }}
                  />
                </CardContent>
              </Card>
            )}
          </div>

          <Tabs defaultValue='companies' className='w-full'>
            <TabsList>
              <TabsTrigger value='companies'>
                {t('enterprise.salesAnalytics.tabCompanyCompare', {
                  count: companyComparison.length,
                })}
              </TabsTrigger>
              <TabsTrigger value='skus'>
                {t('enterprise.salesAnalytics.tabSkuBreakdown', {
                  count: skuBreakdown.length,
                })}
              </TabsTrigger>
            </TabsList>

            <TabsContent value='companies' className='mt-3'>
              {companyComparison.length === 0 ? (
                <p className='py-6 text-center text-sm text-muted-foreground'>
                  {t('enterprise.salesAnalytics.emptyComparison')}
                </p>
              ) : (
                <div className='overflow-x-auto rounded-lg border'>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>
                          {t('enterprise.salesAnalytics.colCompany')}
                        </TableHead>
                        <TableHead className='text-right'>
                          {t('enterprise.salesAnalytics.colOrders')}
                        </TableHead>
                        <TableHead className='text-right'>
                          {t('enterprise.salesAnalytics.colQty')}
                        </TableHead>
                        <TableHead className='w-36'>
                          {t('enterprise.salesAnalytics.colShare')}
                        </TableHead>
                        {!priceMasked ? (
                          <>
                            <TableHead className='text-right'>
                              {t('enterprise.salesAnalytics.colAmount')}
                            </TableHead>
                            {companyPricesAvailable && (
                              <>
                                <TableHead className='text-right'>
                                  {t('enterprise.salesAnalytics.colAvgPrice')}
                                </TableHead>
                                <TableHead className='text-right'>
                                  {t('enterprise.salesAnalytics.colPriceRange')}
                                </TableHead>
                                <TableHead className='text-right'>
                                  {t('enterprise.salesAnalytics.colVsGroup')}
                                </TableHead>
                              </>
                            )}
                          </>
                        ) : null}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {companyComparison.map((co) => (
                        <TableRow
                          key={co.subjectId}
                          className={
                            co.canDrillDown
                              ? 'cursor-pointer hover:bg-muted/50'
                              : undefined
                          }
                          onClick={() => {
                            if (!co.canDrillDown) return;
                            setGroupMode(false);
                            void navigate(
                              `/functions/sales/overview?subjectId=${encodeURIComponent(co.subjectId)}&salesView=analytics`,
                            );
                          }}
                        >
                          <TableCell className='font-medium'>
                            <span
                              className={
                                co.canDrillDown
                                  ? 'text-primary underline-offset-4 hover:underline'
                                  : undefined
                              }
                            >
                              {co.companyName}
                            </span>
                            {co.isCurrentCompany ? (
                              <StatusBadge
                                tone='info'
                                size='sm'
                                className='ml-2'
                              >
                                {t(
                                  'enterprise.salesAnalytics.currentCompanyBadge',
                                )}
                              </StatusBadge>
                            ) : null}
                          </TableCell>
                          <TableCell className='text-right tabular-nums'>
                            {co.orderCount}
                          </TableCell>
                          <TableCell className='text-right font-medium tabular-nums'>
                            {fmtNum(co.quantity, 2)}
                            {unitSuffix}
                          </TableCell>
                          <TableCell>
                            <div className='flex items-center gap-2'>
                              <div className='h-2 flex-1 overflow-hidden rounded-full bg-muted'>
                                <div
                                  className={`h-full rounded-full ${
                                    co.isCurrentCompany
                                      ? 'bg-primary'
                                      : 'bg-muted-foreground/60'
                                  }`}
                                  style={{
                                    width: `${Math.max(0, Math.min(100, co.shareOfGroupQtyPct))}%`,
                                  }}
                                />
                              </div>
                              <span className='w-11 text-right text-xs tabular-nums'>
                                {co.shareOfGroupQtyPct}%
                              </span>
                            </div>
                          </TableCell>
                          {!priceMasked ? (
                            <>
                              <TableCell className='text-right tabular-nums'>
                                {fmtMoney(co.amount)}
                              </TableCell>
                              {companyPricesAvailable && (
                                <>
                                  <TableCell className='text-right font-medium tabular-nums'>
                                    {fmtMoney(co.avgUnitPrice)}
                                  </TableCell>
                                  <TableCell className='text-right text-xs text-muted-foreground tabular-nums'>
                                    {co.minUnitPrice != null &&
                                    co.maxUnitPrice != null
                                      ? `${fmtNum(co.minUnitPrice, 2)} ~ ${fmtNum(co.maxUnitPrice, 2)}`
                                      : '—'}
                                  </TableCell>
                                  <TableCell className='text-right tabular-nums'>
                                    {co.vsGroupPricePct !== null ? (
                                      <StatusBadge
                                        size='sm'
                                        tone={
                                          co.vsGroupPricePct > 0
                                            ? 'success'
                                            : co.vsGroupPricePct < 0
                                              ? 'warning'
                                              : 'neutral'
                                        }
                                      >
                                        {co.vsGroupPriceDiff != null
                                          ? `${co.vsGroupPriceDiff > 0 ? '+' : ''}${fmtNum(co.vsGroupPriceDiff, 2)} (${co.vsGroupPricePct > 0 ? '+' : ''}${co.vsGroupPricePct}%)`
                                          : `${co.vsGroupPricePct > 0 ? '+' : ''}${co.vsGroupPricePct}%`}
                                      </StatusBadge>
                                    ) : (
                                      '—'
                                    )}
                                  </TableCell>
                                </>
                              )}
                            </>
                          ) : null}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </TabsContent>

            <TabsContent value='skus' className='mt-3'>
              {skuBreakdown.length === 0 ? (
                <p className='py-6 text-center text-sm text-muted-foreground'>
                  {t('enterprise.salesAnalytics.emptyComparison')}
                </p>
              ) : (
                <div className='overflow-x-auto rounded-lg border'>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>
                          {t('enterprise.salesAnalytics.colSku')}
                        </TableHead>
                        <TableHead className='text-right'>
                          {t('enterprise.salesAnalytics.colOrders')}
                        </TableHead>
                        <TableHead className='text-right'>
                          {t('enterprise.salesAnalytics.colQty')}
                        </TableHead>
                        {!priceMasked ? (
                          <>
                            <TableHead className='text-right'>
                              {t('enterprise.salesAnalytics.colAmount')}
                            </TableHead>
                            <TableHead className='text-right'>
                              {t('enterprise.salesAnalytics.colAvgPrice')}
                            </TableHead>
                            <TableHead className='text-right'>
                              {t('enterprise.salesAnalytics.colLatestPrice')}
                            </TableHead>
                            <TableHead className='text-right'>
                              {t('enterprise.salesAnalytics.colPriceTrend')}
                            </TableHead>
                            <TableHead className='text-right'>
                              {t('enterprise.salesAnalytics.colGroupAvg')}
                            </TableHead>
                            <TableHead className='text-right'>
                              {t('enterprise.salesAnalytics.colVsGroup')}
                            </TableHead>
                          </>
                        ) : null}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {skuBreakdown.map((item) => {
                        const active = skuId === item.skuId;
                        return (
                          <TableRow
                            key={item.skuId}
                            title={t(
                              'enterprise.salesAnalytics.clickToFilterSku',
                            )}
                            className={`cursor-pointer hover:bg-muted/50 ${
                              active ? 'bg-muted/70' : ''
                            }`}
                            onClick={() =>
                              setSkuId((cur) =>
                                cur === item.skuId ? '' : item.skuId,
                              )
                            }
                          >
                            <TableCell className='font-medium'>
                              <div className='text-primary underline-offset-4 hover:underline'>
                                {item.skuName}
                              </div>
                              {item.skuCode ? (
                                <div className='text-xs text-muted-foreground'>
                                  {item.skuCode}
                                </div>
                              ) : null}
                            </TableCell>
                            <TableCell className='text-right tabular-nums'>
                              {item.orderCount}
                            </TableCell>
                            <TableCell className='text-right font-medium tabular-nums'>
                              {fmtNum(item.quantity, 2)}
                              {item.unitName ? ` ${item.unitName}` : ''}
                            </TableCell>
                            {!priceMasked ? (
                              <>
                                <TableCell className='text-right tabular-nums'>
                                  {fmtMoney(item.amount)}
                                </TableCell>
                                <TableCell className='text-right font-medium tabular-nums'>
                                  {fmtMoney(item.avgUnitPrice)}
                                </TableCell>
                                <TableCell className='text-right tabular-nums'>
                                  {fmtMoney(item.latestUnitPrice)}
                                </TableCell>
                                <TableCell className='text-right tabular-nums'>
                                  {item.priceTrendPct !== null ? (
                                    <StatusBadge
                                      size='sm'
                                      tone={
                                        item.priceTrendPct > 0
                                          ? 'success'
                                          : item.priceTrendPct < 0
                                            ? 'warning'
                                            : 'neutral'
                                      }
                                    >
                                      {item.priceTrendPct > 0 ? '+' : ''}
                                      {item.priceTrendPct}%
                                    </StatusBadge>
                                  ) : (
                                    '—'
                                  )}
                                </TableCell>
                                <TableCell className='text-right text-muted-foreground tabular-nums'>
                                  {fmtMoney(item.groupAvgUnitPrice)}
                                </TableCell>
                                <TableCell className='text-right tabular-nums'>
                                  {item.vsGroupPricePct !== null ? (
                                    <StatusBadge
                                      size='sm'
                                      tone={
                                        item.vsGroupPricePct > 0
                                          ? 'success'
                                          : item.vsGroupPricePct < 0
                                            ? 'warning'
                                            : 'neutral'
                                      }
                                    >
                                      {item.vsGroupPricePct > 0 ? '+' : ''}
                                      {item.vsGroupPricePct}%
                                    </StatusBadge>
                                  ) : (
                                    '—'
                                  )}
                                </TableCell>
                              </>
                            ) : null}
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}
