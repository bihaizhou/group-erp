import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQuery } from '@tanstack/react-query';
import type { EChartsOption } from 'echarts';
import { Building2, Layers } from 'lucide-react';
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
import { EChartBox } from '#components/echart-box';
import { resolveChartTokens, useChartThemeVersion } from '#lib/chart-tokens';

interface FinanceAnalyticsData {
  consolidated: boolean;
  canReadAll: boolean;
  monthlyTrend: {
    month: string;
    revenue: number;
    cost: number;
    margin: number;
    weighbillTons: number;
  }[];
  aging: {
    receivable: {
      d0_30: number;
      d31_60: number;
      d61_90: number;
      d90_plus: number;
    };
    payable: {
      d0_30: number;
      d31_60: number;
      d61_90: number;
      d90_plus: number;
    };
  };
  costBreakdown: { source: string; amount: number }[];
  companyConsolidation: {
    subjectId: string;
    companyName: string;
    revenue: number;
    cost: number;
    margin: number;
    outstandingAr: number;
    outstandingAp: number;
  }[];
}

export function FinanceExecutiveAnalytics({
  subjectId,
}: {
  subjectId?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const navigate = useNavigate();
  const [groupMode, setGroupMode] = useState(false);
  const [months, setMonths] = useState<3 | 6 | 12>(6);
  const themeVersion = useChartThemeVersion();

  const query = useQuery({
    retry: false,
    staleTime: 60_000,
    queryKey: [
      'finance-analytics',
      groupMode ? 'group' : subjectId || 'group',
      months,
    ],
    queryFn: ({ signal }) =>
      api.request<{ data: FinanceAnalyticsData }>({
        path: 'finance/analytics',
        query: {
          ...(!groupMode && subjectId ? { subjectId } : {}),
          months,
        },
        signal,
      }),
  });

  const data = query.data?.data;

  const trendOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    const list = data?.monthlyTrend ?? [];
    return {
      color: tokens.palette,
      tooltip: { trigger: 'axis' },
      legend: {
        bottom: 0,
        textStyle: { color: tokens.mutedColor, fontSize: 11 },
      },
      grid: { top: 24, left: 12, right: 16, bottom: 36, containLabel: true },
      xAxis: {
        type: 'category',
        data: list.map((r) => r.month),
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        splitLine: { lineStyle: { color: tokens.borderColor, opacity: 0.35 } },
      },
      series: [
        {
          name: t('enterprise.charts.revenue'),
          type: 'bar',
          barMaxWidth: 20,
          data: list.map((r) => r.revenue),
        },
        {
          name: t('enterprise.charts.cost'),
          type: 'bar',
          barMaxWidth: 20,
          data: list.map((r) => r.cost),
        },
        {
          name: t('enterprise.charts.margin'),
          type: 'line',
          smooth: true,
          data: list.map((r) => r.margin),
        },
      ],
    };
  }, [data?.monthlyTrend, t, themeVersion]);

  const agingOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    const ar = data?.aging.receivable;
    const ap = data?.aging.payable;
    return {
      color: [tokens.palette[1], tokens.palette[0]],
      tooltip: { trigger: 'axis' },
      legend: {
        bottom: 0,
        textStyle: { color: tokens.mutedColor, fontSize: 11 },
      },
      grid: { top: 24, left: 12, right: 16, bottom: 36, containLabel: true },
      xAxis: {
        type: 'category',
        data: [
          t('enterprise.charts.aging0_30'),
          t('enterprise.charts.aging31_60'),
          t('enterprise.charts.aging61_90'),
          t('enterprise.charts.aging90Plus'),
        ],
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        splitLine: { lineStyle: { color: tokens.borderColor, opacity: 0.35 } },
      },
      series: [
        {
          name: t('enterprise.charts.receivable'),
          type: 'bar',
          barMaxWidth: 22,
          data: ar
            ? [ar.d0_30, ar.d31_60, ar.d61_90, ar.d90_plus]
            : [0, 0, 0, 0],
        },
        {
          name: t('enterprise.charts.payable'),
          type: 'bar',
          barMaxWidth: 22,
          data: ap
            ? [ap.d0_30, ap.d31_60, ap.d61_90, ap.d90_plus]
            : [0, 0, 0, 0],
        },
      ],
    };
  }, [data?.aging, t, themeVersion]);

  const costRows = useMemo(
    () =>
      (data?.costBreakdown ?? [])
        .filter((item) => item.amount > 0)
        .map((item) => ({
          source: item.source,
          name: t(`enterprise.charts.costSource.${item.source}`, {
            defaultValue: item.source,
          }),
          value: Number(item.amount.toFixed(2)),
        })),
    [data?.costBreakdown, t],
  );

  const costOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    const totalCost = costRows.reduce((sum, item) => sum + item.value, 0);
    const shareByName = new Map(
      costRows.map((item) => [
        item.name,
        totalCost > 0 ? Math.round((item.value / totalCost) * 1000) / 10 : 0,
      ]),
    );
    const totalFormatted =
      i18n.language.startsWith('zh') && totalCost >= 10_000
        ? `¥${(totalCost / 10_000).toFixed(2)}万`
        : `¥${Math.round(totalCost).toLocaleString(i18n.language)}`;
    return {
      color: tokens.palette,
      tooltip: {
        trigger: 'item',
        formatter: '{b}: ¥{c} ({d}%)',
      },
      title:
        costRows.length > 0
          ? {
              text: totalFormatted,
              subtext: t('enterprise.charts.cost'),
              left: 'center',
              top: '34%',
              itemGap: 4,
              textStyle: {
                color: tokens.textColor,
                fontSize: 16,
                fontWeight: 600,
              },
              subtextStyle: {
                color: tokens.mutedColor,
                fontSize: 11,
              },
            }
          : undefined,
      legend: {
        type: 'scroll',
        bottom: 0,
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: tokens.mutedColor, fontSize: 11 },
        formatter: (name: string) => {
          const pct = shareByName.get(name);
          return pct !== undefined ? `${name} ${pct}%` : name;
        },
      },
      series: [
        {
          name: t('enterprise.charts.financeCostTitle'),
          type: 'pie',
          radius: ['54%', '76%'],
          center: ['50%', '41%'],
          avoidLabelOverlap: true,
          label: { show: false },
          labelLine: { show: false },
          emphasis: { scale: true, scaleSize: 4 },
          data: costRows.map((r) => ({ name: r.name, value: r.value })),
        },
      ],
    };
  }, [costRows, i18n.language, t, themeVersion]);

  const trendCsv = useMemo(
    () => ({
      fileName: `finance-trend-${months}m`,
      columns: [
        { key: 'month', label: t('enterprise.print.date') },
        { key: 'revenue', label: t('enterprise.charts.revenue') },
        { key: 'cost', label: t('enterprise.charts.cost') },
        { key: 'margin', label: t('enterprise.charts.margin') },
      ],
      rows: (data?.monthlyTrend ?? []).map((r) => ({
        month: r.month,
        revenue: r.revenue,
        cost: r.cost,
        margin: r.margin,
      })),
    }),
    [data?.monthlyTrend, months, t],
  );

  if (!data && !query.isPending) return null;

  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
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
        {data?.canReadAll && subjectId ? (
          <div className='flex items-center gap-1.5'>
            <Button
              size='sm'
              variant={!groupMode ? 'secondary' : 'outline'}
              onClick={() => setGroupMode(false)}
            >
              <Building2 className='size-3.5' />
              {t('enterprise.charts.singleCompanyMode')}
            </Button>
            <Button
              size='sm'
              variant={groupMode ? 'secondary' : 'outline'}
              onClick={() => setGroupMode(true)}
            >
              <Layers className='size-3.5' />
              {t('enterprise.charts.groupConsolidatedMode')}
            </Button>
          </div>
        ) : null}
      </div>

      <div className='grid gap-4 lg:grid-cols-3'>
        <Card className='lg:col-span-2'>
          <CardHeader className='pb-2'>
            <CardTitle className='text-base'>
              {t('enterprise.charts.financeTrendTitle', { months })}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <EChartBox
              option={trendOption}
              height={250}
              loading={query.isPending}
              empty={!query.isPending && !data?.monthlyTrend.length}
              exportFileName={`finance-trend-${months}m`}
              csvExport={trendCsv}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-base'>
              {t('enterprise.charts.financeCostTitle')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <EChartBox
              option={costOption}
              height={250}
              loading={query.isPending}
              empty={!query.isPending && costRows.length === 0}
              exportFileName='finance-cost-breakdown'
              csvExport={{
                fileName: 'finance-cost-breakdown',
                columns: [
                  {
                    key: 'name',
                    label: t('enterprise.charts.financeCostTitle'),
                  },
                  { key: 'value', label: t('enterprise.charts.cost') },
                ],
                rows: costRows,
              }}
            />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-base'>
            {t('enterprise.charts.financeAgingTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <EChartBox
            option={agingOption}
            height={230}
            loading={query.isPending}
            exportFileName='finance-ar-ap-aging'
          />
        </CardContent>
      </Card>

      {data?.consolidated && data.companyConsolidation.length > 1 ? (
        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-base'>
              {t('enterprise.charts.financeConsolidatedTitle')}
            </CardTitle>
            <CardDescription>
              {t('enterprise.charts.drillDownHint')}
            </CardDescription>
          </CardHeader>
          <CardContent className='overflow-x-auto'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('enterprise.print.company')}</TableHead>
                  <TableHead className='text-right'>
                    {t('enterprise.charts.revenue')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('enterprise.charts.cost')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('enterprise.charts.margin')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('enterprise.charts.receivable')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('enterprise.charts.payable')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.companyConsolidation.map((co) => (
                  <TableRow
                    key={co.subjectId}
                    className='cursor-pointer hover:bg-muted/50'
                    onClick={() => {
                      setGroupMode(false);
                      void navigate(
                        `/functions/finance?subjectId=${encodeURIComponent(co.subjectId)}`,
                      );
                    }}
                  >
                    <TableCell className='font-medium text-primary underline-offset-4 hover:underline'>
                      {co.companyName}
                    </TableCell>
                    <TableCell
                      data-figure='key'
                      className='text-right tabular-nums'
                    >
                      ¥{co.revenue.toLocaleString(i18n.language)}
                    </TableCell>
                    <TableCell
                      data-figure='value'
                      className='text-right tabular-nums'
                    >
                      ¥{co.cost.toLocaleString(i18n.language)}
                    </TableCell>
                    <TableCell
                      data-figure='key'
                      className='text-right font-medium tabular-nums'
                    >
                      ¥{co.margin.toLocaleString(i18n.language)}
                    </TableCell>
                    <TableCell
                      data-figure='value'
                      className='text-right tabular-nums'
                    >
                      ¥{co.outstandingAr.toLocaleString(i18n.language)}
                    </TableCell>
                    <TableCell
                      data-figure='value'
                      className='text-right tabular-nums'
                    >
                      ¥{co.outstandingAp.toLocaleString(i18n.language)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
