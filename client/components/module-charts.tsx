import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router';
import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQuery } from '@tanstack/react-query';
import type { EChartsOption } from 'echarts';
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
import { EChartBox } from '#components/echart-box';
import { resolveChartTokens, useChartThemeVersion } from '#lib/chart-tokens';
import { businessDate } from '#lib/business-date';

type GenericOrderRow = {
  id: string;
  code?: string;
  status: string;
  occurredOn?: string;
  totalAmount?: string | number | null;
  display?: { partner?: { name?: string } | null };
};

type GenericDocRow = {
  id: string;
  status: string;
  occurredOn?: string;
};

type GenericInventoryRow = {
  quality?: string;
};

type DowntimeEventRow = {
  category?: string;
  durationMinutes?: number | string;
  status?: string;
};

type TrendPoint = {
  date: string;
  weighbillTons: number;
  processedTons: number;
  metalTons: number;
  sandTons: number;
  metalRatePct: number;
};

const companySuffix = (subjectId?: string | null) =>
  subjectId ? `?subjectId=${encodeURIComponent(subjectId)}` : '';

const withParam = (path: string, subjectId?: string | null) => {
  if (!subjectId) return path;
  return `${path}${path.includes('?') ? '&' : '?'}subjectId=${encodeURIComponent(subjectId)}`;
};

function daysBetweenYmd(fromYmd: string, toYmd: string): number {
  const a = Date.parse(`${fromYmd.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${toYmd.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 999;
  return Math.round((b - a) / 86_400_000);
}

/** Sales Overview: Order Status Donut + Top Customers Horizontal Bar */
export function SalesOverviewCharts({
  subjectId,
  canOrders,
}: {
  subjectId: string;
  canOrders: boolean;
}) {
  const { t } = useTranslation();
  const api = useApiClient();
  const navigate = useNavigate();
  const themeVersion = useChartThemeVersion();

  const ordersQuery = useQuery({
    retry: false,
    staleTime: 60_000,
    enabled: Boolean(subjectId) && canOrders,
    queryKey: ['moduleDashboard', 'sales', 'analytics-orders', subjectId],
    queryFn: ({ signal }) =>
      api
        .request<{ data?: GenericOrderRow[] }>({
          path: 'sales/orders',
          query: { subjectId, projection: 'list', page: 1, pageSize: 100 },
          signal,
        })
        .catch(() => ({ data: [] as GenericOrderRow[] })),
  });

  const rows = useMemo(
    () => ordersQuery.data?.data ?? [],
    [ordersQuery.data?.data],
  );

  const statusData = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of rows) {
      counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
    }
    return [...counts.entries()].map(([status, value]) => ({
      status,
      name: t(`execution.states.${status}`, { defaultValue: status }),
      value,
    }));
  }, [rows, t]);

  const topCustomers = useMemo(() => {
    const totals = new Map<string, number>();
    for (const r of rows) {
      if (r.status === 'cancelled') continue;
      const name = r.display?.partner?.name || '—';
      const amt = Number(r.totalAmount) || 0;
      totals.set(name, (totals.get(name) ?? 0) + amt);
    }
    return [...totals.entries()]
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .reverse();
  }, [rows]);

  const statusOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    return {
      color: tokens.palette,
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      legend: {
        bottom: 0,
        textStyle: { color: tokens.mutedColor, fontSize: 11 },
      },
      series: [
        {
          type: 'pie',
          radius: ['46%', '70%'],
          center: ['50%', '44%'],
          label: { color: tokens.textColor, fontSize: 11 },
          data: statusData.map((d) => ({ name: d.name, value: d.value })),
        },
      ],
    };
  }, [statusData, themeVersion]);

  const customerOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    return {
      color: [tokens.palette[1]],
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { top: 12, left: 12, right: 20, bottom: 20, containLabel: true },
      xAxis: {
        type: 'value',
        splitNumber: 3,
        axisLabel: { color: tokens.mutedColor, fontSize: 11, hideOverlap: true },
        splitLine: { lineStyle: { color: tokens.borderColor, opacity: 0.35 } },
      },
      yAxis: {
        type: 'category',
        data: topCustomers.map(([name]) => name),
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      series: [
        {
          name: t('enterprise.charts.amountYuan'),
          type: 'bar',
          barMaxWidth: 18,
          data: topCustomers.map(([, val]) => Number(val.toFixed(2))),
        },
      ],
    };
  }, [topCustomers, t, themeVersion]);

  if (!canOrders || !subjectId) return null;

  return (
    <div className='grid gap-4 lg:grid-cols-2'>
      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-base'>
            {t('enterprise.charts.salesStatusTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <EChartBox
            option={statusOption}
            height={230}
            loading={ordersQuery.isPending}
            empty={!ordersQuery.isPending && statusData.length === 0}
            exportFileName='sales-order-status'
            onItemClick={({ dataIndex }) => {
              const st = statusData[dataIndex]?.status;
              if (st) {
                void navigate(
                  withParam(
                    `/functions/sales/orders?status=${encodeURIComponent(st)}`,
                    subjectId,
                  ),
                );
              }
            }}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-base'>
            {t('enterprise.charts.salesTopCustomersTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <EChartBox
            option={customerOption}
            height={230}
            loading={ordersQuery.isPending}
            empty={!ordersQuery.isPending && topCustomers.length === 0}
            exportFileName='sales-top-customers'
          />
        </CardContent>
      </Card>
    </div>
  );
}

/** Procurement Overview: PR->PO Pipeline Bar + Top Suppliers Horizontal Bar */
export function ProcurementOverviewCharts({
  subjectId,
  canOrders,
  pendingPr,
  approvedPr,
  totalPo,
}: {
  subjectId: string;
  canOrders: boolean;
  pendingPr?: number;
  approvedPr?: number;
  totalPo?: number;
}) {
  const { t } = useTranslation();
  const api = useApiClient();
  const navigate = useNavigate();
  const themeVersion = useChartThemeVersion();

  const ordersQuery = useQuery({
    retry: false,
    staleTime: 60_000,
    enabled: Boolean(subjectId) && canOrders,
    queryKey: ['moduleDashboard', 'procurement', 'analytics-orders', subjectId],
    queryFn: ({ signal }) =>
      api
        .request<{ data?: GenericOrderRow[] }>({
          path: 'procurement/orders',
          query: { subjectId, projection: 'list', page: 1, pageSize: 100 },
          signal,
        })
        .catch(() => ({ data: [] as GenericOrderRow[] })),
  });

  const rows = useMemo(
    () => ordersQuery.data?.data ?? [],
    [ordersQuery.data?.data],
  );

  const pipelineItems = useMemo(() => {
    const approvedPo = rows.filter(
      (r) => r.status === 'approved' || r.status === 'posted',
    ).length;
    return [
      {
        label: t('dashboard.procurement.metrics.pendingRequests'),
        value: pendingPr ?? 0,
        to: '/functions/procurement/requests?status=pending',
      },
      {
        label: t('dashboard.procurement.metrics.approvedRequests'),
        value: approvedPr ?? 0,
        to: '/functions/procurement/requests?status=approved',
      },
      {
        label: t('dashboard.procurement.metrics.orders'),
        value: totalPo ?? rows.length,
        to: '/functions/procurement/orders',
      },
      {
        label: t('execution.states.approved'),
        value: approvedPo,
        to: '/functions/procurement/orders?status=approved',
      },
    ];
  }, [approvedPr, pendingPr, rows, t, totalPo]);

  const topSuppliers = useMemo(() => {
    const totals = new Map<string, number>();
    for (const r of rows) {
      if (r.status === 'cancelled') continue;
      const name = r.display?.partner?.name || '—';
      const amt = Number(r.totalAmount) || 0;
      totals.set(name, (totals.get(name) ?? 0) + amt);
    }
    return [...totals.entries()]
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .reverse();
  }, [rows]);

  const pipelineOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    return {
      color: tokens.palette,
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { top: 20, left: 12, right: 16, bottom: 28, containLabel: true },
      xAxis: {
        type: 'category',
        data: pipelineItems.map((i) => i.label),
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        splitLine: { lineStyle: { color: tokens.borderColor, opacity: 0.35 } },
      },
      series: [
        {
          name: t('enterprise.charts.orderCount'),
          type: 'bar',
          barMaxWidth: 32,
          data: pipelineItems.map((item, idx) => ({
            value: item.value,
            itemStyle: { color: tokens.palette[idx % tokens.palette.length] },
          })),
        },
      ],
    };
  }, [pipelineItems, t, themeVersion]);

  const supplierOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    return {
      color: [tokens.palette[0]],
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { top: 12, left: 12, right: 20, bottom: 20, containLabel: true },
      xAxis: {
        type: 'value',
        splitNumber: 3,
        axisLabel: { color: tokens.mutedColor, fontSize: 11, hideOverlap: true },
        splitLine: { lineStyle: { color: tokens.borderColor, opacity: 0.35 } },
      },
      yAxis: {
        type: 'category',
        data: topSuppliers.map(([name]) => name),
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      series: [
        {
          name: t('enterprise.charts.amountYuan'),
          type: 'bar',
          barMaxWidth: 18,
          data: topSuppliers.map(([, val]) => Number(val.toFixed(2))),
        },
      ],
    };
  }, [topSuppliers, t, themeVersion]);

  if (!canOrders || !subjectId) return null;

  return (
    <div className='grid gap-4 lg:grid-cols-2'>
      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-base'>
            {t('enterprise.charts.procurementStatusTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <EChartBox
            option={pipelineOption}
            height={230}
            loading={ordersQuery.isPending}
            exportFileName='procurement-pipeline'
            onItemClick={({ dataIndex }) => {
              const target = pipelineItems[dataIndex]?.to;
              if (target) void navigate(withParam(target, subjectId));
            }}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-base'>
            {t('enterprise.charts.procurementTopSuppliersTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <EChartBox
            option={supplierOption}
            height={230}
            loading={ordersQuery.isPending}
            empty={!ordersQuery.isPending && topSuppliers.length === 0}
            exportFileName='procurement-top-suppliers'
          />
        </CardContent>
      </Card>
    </div>
  );
}

/** Warehouse Overview: Inbound vs Outbound Flow + Inventory Quality Mix */
export function WarehouseOverviewCharts({
  subjectId,
  canDocuments,
  canInventory,
}: {
  subjectId: string;
  canDocuments: boolean;
  canInventory: boolean;
}) {
  const { t } = useTranslation();
  const api = useApiClient();
  const navigate = useNavigate();
  const themeVersion = useChartThemeVersion();

  const docsQuery = useQuery({
    retry: false,
    staleTime: 60_000,
    enabled: Boolean(subjectId) && canDocuments,
    queryKey: ['moduleDashboard', 'warehouse', 'analytics-docs', subjectId],
    queryFn: async ({ signal }) => {
      const [inRes, outRes] = await Promise.all([
        api
          .request<{ data?: GenericDocRow[] }>({
            path: 'warehouse/documents',
            query: {
              subjectId,
              direction: 'inbound',
              projection: 'list',
              page: 1,
              pageSize: 100,
            },
            signal,
          })
          .catch(() => ({ data: [] as GenericDocRow[] })),
        api
          .request<{ data?: GenericDocRow[] }>({
            path: 'warehouse/documents',
            query: {
              subjectId,
              direction: 'outbound',
              projection: 'list',
              page: 1,
              pageSize: 100,
            },
            signal,
          })
          .catch(() => ({ data: [] as GenericDocRow[] })),
      ]);
      return { inbounds: inRes.data ?? [], outbounds: outRes.data ?? [] };
    },
  });

  const invQuery = useQuery({
    retry: false,
    staleTime: 60_000,
    enabled: Boolean(subjectId) && canInventory,
    queryKey: ['moduleDashboard', 'warehouse', 'analytics-inv', subjectId],
    queryFn: ({ signal }) =>
      api
        .request<{ data?: GenericInventoryRow[] }>({
          path: 'warehouse/inventory',
          query: { subjectId, page: 1, pageSize: 100 },
          signal,
        })
        .catch(() => ({ data: [] as GenericInventoryRow[] })),
  });

  const flowSeries = useMemo(() => {
    const map = new Map<string, { inCnt: number; outCnt: number }>();
    for (const d of docsQuery.data?.inbounds ?? []) {
      const dk = (d.occurredOn ?? '').slice(0, 10);
      if (!dk) continue;
      const cur = map.get(dk) ?? { inCnt: 0, outCnt: 0 };
      cur.inCnt += 1;
      map.set(dk, cur);
    }
    for (const d of docsQuery.data?.outbounds ?? []) {
      const dk = (d.occurredOn ?? '').slice(0, 10);
      if (!dk) continue;
      const cur = map.get(dk) ?? { inCnt: 0, outCnt: 0 };
      cur.outCnt += 1;
      map.set(dk, cur);
    }
    return [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-10);
  }, [docsQuery.data]);

  const qualityData = useMemo(() => {
    const counts = { qualified: 0, inspection: 0, frozen: 0 };
    for (const row of invQuery.data?.data ?? []) {
      if (row.quality === 'inspection') counts.inspection += 1;
      else if (row.quality === 'frozen') counts.frozen += 1;
      else counts.qualified += 1;
    }
    return [
      {
        key: 'qualified',
        name: t('enterprise.charts.qualifiedStock'),
        value: counts.qualified,
      },
      {
        key: 'inspection',
        name: t('enterprise.charts.inspectionStock'),
        value: counts.inspection,
      },
      {
        key: 'frozen',
        name: t('enterprise.charts.frozenStock'),
        value: counts.frozen,
      },
    ].filter((item) => item.value > 0);
  }, [invQuery.data?.data, t]);

  const flowOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    return {
      color: [tokens.palette[1], tokens.palette[0]],
      tooltip: { trigger: 'axis' },
      legend: {
        bottom: 0,
        textStyle: { color: tokens.mutedColor, fontSize: 11 },
      },
      grid: { top: 20, left: 12, right: 16, bottom: 36, containLabel: true },
      xAxis: {
        type: 'category',
        data: flowSeries.map(([dk]) => dk.slice(5)),
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        splitLine: { lineStyle: { color: tokens.borderColor, opacity: 0.35 } },
      },
      series: [
        {
          name: t('enterprise.charts.inboundDocs'),
          type: 'bar',
          barMaxWidth: 18,
          data: flowSeries.map(([, v]) => v.inCnt),
        },
        {
          name: t('enterprise.charts.outboundDocs'),
          type: 'bar',
          barMaxWidth: 18,
          data: flowSeries.map(([, v]) => v.outCnt),
        },
      ],
    };
  }, [flowSeries, t, themeVersion]);

  const qualityOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    return {
      color: [tokens.palette[1], tokens.palette[3], tokens.palette[0]],
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      legend: {
        bottom: 0,
        textStyle: { color: tokens.mutedColor, fontSize: 11 },
      },
      series: [
        {
          type: 'pie',
          radius: ['46%', '70%'],
          center: ['50%', '44%'],
          label: { color: tokens.textColor, fontSize: 11 },
          data: qualityData.map((d) => ({ name: d.name, value: d.value })),
        },
      ],
    };
  }, [qualityData, themeVersion]);

  if (!subjectId || (!canDocuments && !canInventory)) return null;

  return (
    <div className='grid gap-4 lg:grid-cols-2'>
      {canDocuments ? (
        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-base'>
              {t('enterprise.charts.warehouseFlowTitle')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <EChartBox
              option={flowOption}
              height={230}
              loading={docsQuery.isPending}
              empty={!docsQuery.isPending && flowSeries.length === 0}
              exportFileName='warehouse-flow'
            />
          </CardContent>
        </Card>
      ) : null}
      {canInventory ? (
        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-base'>
              {t('enterprise.charts.warehouseQualityTitle')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <EChartBox
              option={qualityOption}
              height={230}
              loading={invQuery.isPending}
              empty={!invQuery.isPending && qualityData.length === 0}
              exportFileName='warehouse-quality-mix'
              onItemClick={({ dataIndex }) => {
                const q = qualityData[dataIndex]?.key;
                if (q) {
                  void navigate(
                    withParam(
                      `/functions/warehouse/inventory?quality=${encodeURIComponent(q)}`,
                      subjectId,
                    ),
                  );
                }
              }}
            />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

/** Production Overview: 14d Throughput & Recovery Trend + Downtime Pareto */
export function ProductionOverviewCharts({
  subjectId,
  unitId,
}: {
  subjectId: string;
  unitId: string;
}) {
  const { t } = useTranslation();
  const api = useApiClient();
  const themeVersion = useChartThemeVersion();

  const trendQuery = useQuery({
    retry: false,
    staleTime: 60_000,
    enabled: Boolean(subjectId),
    queryKey: ['slag-trends', subjectId || 'all', 14],
    queryFn: ({ signal }) =>
      api
        .request<{ data: { series: TrendPoint[] } }>({
          path: 'slag/trends',
          query: { ...(subjectId ? { subjectId } : {}), days: 14 },
          signal,
        })
        .catch(() => ({ data: { series: [] as TrendPoint[] } })),
  });

  const downtimeQuery = useQuery({
    retry: false,
    staleTime: 60_000,
    enabled: Boolean(unitId),
    queryKey: ['moduleDashboard', 'production', 'analytics-downtime', unitId],
    queryFn: ({ signal }) =>
      api
        .request<{
          data?:
            | { data?: DowntimeEventRow[]; rows?: DowntimeEventRow[] }
            | DowntimeEventRow[];
        }>({
          path: 'production/downtime-events',
          query: { unitId },
          signal,
        })
        .catch(() => ({ data: [] as DowntimeEventRow[] })),
  });

  const series = useMemo(
    () => trendQuery.data?.data?.series ?? [],
    [trendQuery.data?.data?.series],
  );
  const hasTrendValues = useMemo(
    () =>
      series.some((p) => p.processedTons > 0 || p.weighbillTons > 0 || p.metalTons > 0),
    [series],
  );

  const downtimeBars = useMemo(() => {
    const raw = downtimeQuery.data?.data;
    const rows = Array.isArray(raw) ? raw : (raw?.data ?? raw?.rows ?? []);
    const map = new Map<string, number>();
    for (const r of rows) {
      if (r.status === 'cancelled') continue;
      const cat = r.category || 'other';
      const mins = Number(r.durationMinutes) || 0;
      if (mins > 0) map.set(cat, (map.get(cat) ?? 0) + mins);
    }
    return [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([cat, mins]) => ({
        name: t(`production.downtimeCategory_${cat}`, { defaultValue: cat }),
        value: Math.round(mins),
      }));
  }, [downtimeQuery.data?.data, t]);

  const trendOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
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
        data: series.map((p) => p.date.slice(5)),
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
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
        },
      ],
    };
  }, [series, t, themeVersion]);

  const downtimeOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    return {
      color: [tokens.palette[0]],
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { top: 18, left: 12, right: 16, bottom: 26, containLabel: true },
      xAxis: {
        type: 'category',
        data: downtimeBars.map((d) => d.name),
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      yAxis: {
        type: 'value',
        name: t('production.minuteUnit'),
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        splitLine: { lineStyle: { color: tokens.borderColor, opacity: 0.35 } },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 28,
          data: downtimeBars.map((d) => d.value),
        },
      ],
    };
  }, [downtimeBars, t, themeVersion]);

  return (
    <div className='grid gap-4 lg:grid-cols-2'>
      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-base'>
            {t('enterprise.charts.productionTrendTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <EChartBox
            option={trendOption}
            height={235}
            loading={trendQuery.isPending}
            empty={!trendQuery.isPending && !hasTrendValues}
            exportFileName='production-14d-trend'
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-base'>
            {t('enterprise.charts.productionDowntimeTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <EChartBox
            option={downtimeOption}
            height={235}
            loading={downtimeQuery.isPending}
            empty={!downtimeQuery.isPending && downtimeBars.length === 0}
            exportFileName='production-downtime-pareto'
          />
        </CardContent>
      </Card>
    </div>
  );
}

/** HSE Overview: Risk Status Bar + Certificate Expiry Horizon Histogram */
export function HseOverviewCharts({
  subjectId,
  counts,
  expiringCertificates,
}: {
  subjectId: string;
  counts: {
    incidentsOpen: number;
    hazardsOpen: number;
    hazardsOverdue: number;
    workPermitsActive?: number;
    actionsOpen?: number;
    actionsOverdue?: number;
  };
  expiringCertificates: { expiresAt: string }[];
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const themeVersion = useChartThemeVersion();
  const today = businessDate();

  const riskItems = useMemo(
    () => [
      {
        label: t('hse.metrics.incidentsOpen'),
        value: counts.incidentsOpen,
        to: '/functions/hse/incidents',
      },
      {
        label: t('hse.metrics.hazardsOpen'),
        value: counts.hazardsOpen,
        to: '/functions/hse/hazards',
      },
      {
        label: t('hse.metrics.hazardsOverdue'),
        value: counts.hazardsOverdue,
        to: '/functions/hse/hazards',
      },
      {
        label: t('hse.metrics.workPermitsActive'),
        value: counts.workPermitsActive ?? 0,
        to: '/functions/hse/work-permits',
      },
      {
        label: t('hse.metrics.actionsOpen'),
        value: counts.actionsOpen ?? 0,
        to: '/functions/hse/actions',
      },
      {
        label: t('hse.metrics.actionsOverdue'),
        value: counts.actionsOverdue ?? 0,
        to: '/functions/hse/actions',
      },
    ],
    [counts, t],
  );

  const certBuckets = useMemo(() => {
    const b = { d30: 0, d60: 0, d90: 0, d90p: 0 };
    for (const c of expiringCertificates) {
      const diff = daysBetweenYmd(today, c.expiresAt);
      if (diff <= 30) b.d30 += 1;
      else if (diff <= 60) b.d60 += 1;
      else if (diff <= 90) b.d90 += 1;
      else b.d90p += 1;
    }
    return [
      { label: t('enterprise.charts.within30d'), value: b.d30 },
      { label: t('enterprise.charts.days31_60'), value: b.d60 },
      { label: t('enterprise.charts.days61_90'), value: b.d90 },
      { label: t('enterprise.charts.beyond90d'), value: b.d90p },
    ];
  }, [expiringCertificates, t, today]);

  const riskOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    return {
      color: tokens.palette,
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { top: 18, left: 12, right: 16, bottom: 28, containLabel: true },
      xAxis: {
        type: 'category',
        data: riskItems.map((i) => i.label),
        axisLabel: {
          color: tokens.mutedColor,
          fontSize: 11,
          interval: 0,
          rotate: 12,
        },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        splitLine: { lineStyle: { color: tokens.borderColor, opacity: 0.35 } },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 28,
          data: riskItems.map((i, idx) => ({
            value: i.value,
            itemStyle: { color: tokens.palette[idx % tokens.palette.length] },
          })),
        },
      ],
    };
  }, [riskItems, themeVersion]);

  const certOption: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    return {
      color: [tokens.palette[0]],
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { top: 18, left: 12, right: 16, bottom: 26, containLabel: true },
      xAxis: {
        type: 'category',
        data: certBuckets.map((b) => b.label),
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        splitLine: { lineStyle: { color: tokens.borderColor, opacity: 0.35 } },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 28,
          data: certBuckets.map((b, idx) => ({
            value: b.value,
            itemStyle: {
              color:
                idx === 0
                  ? tokens.palette[0]
                  : idx === 1
                    ? tokens.palette[3]
                    : tokens.palette[1],
            },
          })),
        },
      ],
    };
  }, [certBuckets, themeVersion]);

  return (
    <div className='grid gap-4 lg:grid-cols-2'>
      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-base'>
            {t('enterprise.charts.hseRiskTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <EChartBox
            option={riskOption}
            height={230}
            exportFileName='hse-risk-status'
            onItemClick={({ dataIndex }) => {
              const target = riskItems[dataIndex]?.to;
              if (target) void navigate(`${target}${companySuffix(subjectId)}`);
            }}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-base'>
            {t('enterprise.charts.hseCertExpiryTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <EChartBox
            option={certOption}
            height={230}
            empty={expiringCertificates.length === 0}
            exportFileName='hse-cert-expiry-horizon'
            onItemClick={() => {
              void navigate(
                `/functions/hse/certificates${companySuffix(subjectId)}`,
              );
            }}
          />
        </CardContent>
      </Card>
    </div>
  );
}

/** HR Overview: Stacked Company Headcount Horizontal Bar */
export function PeopleCompanyHeadcountChart({
  companies,
}: {
  companies: { name: string; primary: number; partTime: number }[];
}) {
  const { t } = useTranslation();
  const themeVersion = useChartThemeVersion();

  const option: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    const sorted = [...companies]
      .sort((a, b) => a.primary + a.partTime - (b.primary + b.partTime))
      .slice(-12);
    return {
      color: [tokens.palette[1], tokens.palette[3]],
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: {
        bottom: 0,
        textStyle: { color: tokens.mutedColor, fontSize: 11 },
      },
      grid: { top: 12, left: 12, right: 20, bottom: 34, containLabel: true },
      xAxis: {
        type: 'value',
        minInterval: 1,
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        splitLine: { lineStyle: { color: tokens.borderColor, opacity: 0.35 } },
      },
      yAxis: {
        type: 'category',
        data: sorted.map((c) => c.name),
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      series: [
        {
          name: t('people.primaryColumn'),
          type: 'bar',
          stack: 'total',
          barMaxWidth: 20,
          data: sorted.map((c) => c.primary),
        },
        {
          name: t('people.partTimeColumn'),
          type: 'bar',
          stack: 'total',
          barMaxWidth: 20,
          data: sorted.map((c) => c.partTime),
        },
      ],
    };
  }, [companies, t, themeVersion]);

  if (companies.length === 0) return null;

  return (
    <EChartBox
      option={option}
      height={Math.max(200, Math.min(360, companies.length * 36 + 60))}
      exportFileName='people-company-headcount'
    />
  );
}

/** Personnel Overview: Contract Expiry Horizon Histogram */
export function PersonnelContractChart({
  contracts,
  loading = false,
}: {
  contracts: { daysLeft: number }[];
  loading?: boolean;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const themeVersion = useChartThemeVersion();

  const buckets = useMemo(() => {
    const b = { d30: 0, d60: 0, d90: 0 };
    for (const c of contracts) {
      if (c.daysLeft <= 30) b.d30 += 1;
      else if (c.daysLeft <= 60) b.d60 += 1;
      else b.d90 += 1;
    }
    return [
      { label: t('enterprise.charts.within30d'), value: b.d30 },
      { label: t('enterprise.charts.days31_60'), value: b.d60 },
      { label: t('enterprise.charts.days61_90'), value: b.d90 },
    ];
  }, [contracts, t]);

  const option: EChartsOption = useMemo(() => {
    void themeVersion;
    const tokens = resolveChartTokens();
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { top: 18, left: 12, right: 16, bottom: 26, containLabel: true },
      xAxis: {
        type: 'category',
        data: buckets.map((b) => b.label),
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        axisLine: { lineStyle: { color: tokens.borderColor } },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        axisLabel: { color: tokens.mutedColor, fontSize: 11 },
        splitLine: { lineStyle: { color: tokens.borderColor, opacity: 0.35 } },
      },
      series: [
        {
          name: t('enterprise.charts.headcount'),
          type: 'bar',
          barMaxWidth: 32,
          data: buckets.map((b, idx) => ({
            value: b.value,
            itemStyle: {
              color:
                idx === 0
                  ? tokens.palette[0]
                  : idx === 1
                    ? tokens.palette[3]
                    : tokens.palette[1],
            },
          })),
        },
      ],
    };
  }, [buckets, t, themeVersion]);

  if (!loading && contracts.length === 0) return null;

  return (
    <Card>
      <CardHeader className='pb-2'>
        <CardTitle className='text-base'>
          {t('enterprise.charts.peopleContractTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <EChartBox
          option={option}
          height={210}
          loading={loading}
          exportFileName='personnel-contract-expiry'
          onItemClick={() => void navigate('/functions/personnel/employments')}
        />
      </CardContent>
    </Card>
  );
}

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
      if (prev <= 0) return curr > 0 ? 100 : 0;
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
        value: `${Math.round(procCurr).toLocaleString(i18n.language)} ${tonUnit}`,
        wow: delta(procCurr, procPrev),
        spark: last7.map((p) => p.processedTons),
      },
      {
        key: 'weighbill',
        label: t('enterprise.charts.pulseWeighbill'),
        value: `${Math.round(wbCurr).toLocaleString(i18n.language)} ${tonUnit}`,
        wow: delta(wbCurr, wbPrev),
        spark: last7.map((p) => p.weighbillTons),
      },
      {
        key: 'metal',
        label: t('enterprise.charts.pulseMetal'),
        value: `${Math.round(metCurr * 10) / 10} ${tonUnit}`,
        wow: delta(metCurr, metPrev),
        spark: last7.map((p) => p.metalTons),
      },
      {
        key: 'rate',
        label: t('enterprise.charts.pulseRate'),
        value: `${rateCurr.toFixed(1)}%`,
        wow: delta(rateCurr, ratePrev),
        spark: last7.map((p) => p.metalRatePct),
      },
    ];
  }, [i18n.language, query.data?.data?.series, t]);

  if (!enabled || !metrics) return null;

  return (
    <Card className='mb-4'>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2 pb-3'>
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
      <CardContent className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
        {metrics.map((m) => (
          <div
            key={m.key}
            className='flex items-end justify-between gap-2 rounded-lg border bg-card p-3'
          >
            <div className='min-w-0 space-y-1'>
              <div className='text-xs text-muted-foreground'>{m.label}</div>
              <div className='text-xl font-semibold tabular-nums'>
                {m.value}
              </div>
              <StatusBadge
                size='sm'
                tone={m.wow > 0 ? 'success' : m.wow < 0 ? 'warning' : 'neutral'}
              >
                {m.wow > 0 ? (
                  <TrendingUp className='mr-1 inline size-3' />
                ) : m.wow < 0 ? (
                  <TrendingDown className='mr-1 inline size-3' />
                ) : null}
                {m.wow > 0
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
