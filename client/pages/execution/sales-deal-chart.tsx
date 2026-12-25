import { memo, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { ApiClientError, useApiClient } from '@nocobase/app-client';
import { useQuery } from '@tanstack/react-query';
import type { EChartsOption } from 'echarts';
import { ChevronLeft, ChevronRight, Sparkles } from 'lucide-react';
import { useReadIdentity } from '#hooks/use-read-identity';
import { EChartBox } from '#components/echart-box';
import { Button } from '#components/ui/button';
import { Badge } from '#components/ui/badge';
import { usePriceColors } from './use-project-view.js';
import { StaticSelect } from './controls.js';
import { ui } from './hooks.js';
import type { Product } from './use-market.js';
import type { DealBoard, Deal } from '../../../shared/sales-deals.js';

type Selection = { subjectId: string; warehouseId: string; skuId: string };
function useLabels() {
  const { t, i18n } = useTranslation();
  return {
    tr: (k: string) => t(ui('market.' + k)),
    fmt: (v: number | null | undefined) =>
      v == null
        ? '—'
        : v.toLocaleString(i18n.language, { maximumFractionDigits: 6 }),
  };
}
export const SalesDealChart = memo(function SalesDealChart({
  subjectId,
  warehouseId,
  product,
  writable,
}: {
  subjectId: string;
  warehouseId: string;
  product: Product;
  writable: boolean;
}) {
  const api = useApiClient(),
    { identity, ready } = useReadIdentity(),
    { tr } = useLabels();
  const input = { subjectId, warehouseId, skuId: product.id };
  const query = useQuery<DealBoard>({
    queryKey: ['execution', 'sales/market/deals', input, identity],
    enabled: ready,
    retry: false,
    refetchInterval: (query) =>
      query.state.error instanceof ApiClientError &&
      [401, 403].includes(query.state.error.status)
        ? false
        : 30000,
    queryFn: async ({ signal }) =>
      (
        await api.request<{ data: DealBoard }>({
          path: 'sales/market/deals',
          query: input,
          signal,
        })
      ).data,
  });
  // The chart can be taller than the initial loading state at the end of the page.
  useEffect(() => {
    if (!query.isSuccess) return;
    const target = document.getElementById('sales-deal');
    if (
      target &&
      document.activeElement === target &&
      target.getBoundingClientRect().bottom > window.innerHeight
    ) {
      target.scrollIntoView?.({ block: 'start' });
    }
  }, [query.isSuccess]);
  if (query.isPending)
    return (
      <p className='py-4 text-sm text-muted-foreground' role='status'>
        {tr('loadingDeal')}
      </p>
    );
  if (
    query.error instanceof ApiClientError &&
    [401, 403].includes(query.error.status)
  )
    return null;
  if (query.isError || !query.data)
    return (
      <p role='alert' className='text-sm text-muted-foreground'>
        {tr('unavailableItem')}{' '}
        <Button size='sm' variant='ghost' onClick={() => void query.refetch()}>
          {tr('retry')}
        </Button>
      </p>
    );
  return (
    <DealView
      key={JSON.stringify(identity)}
      data={query.data}
      input={input}
      unit={product.unit}
      writable={writable}
    />
  );
});
function Forecast({
  data,
  input,
  writable,
  unit,
}: {
  data: DealBoard;
  input: Selection;
  writable: boolean;
  unit: string;
}) {
  const api = useApiClient(),
    { tr, fmt } = useLabels();
  const [busy, setBusy] = useState(false),
    [price, setPrice] = useState<number | null>();
  async function request() {
    setBusy(true);
    try {
      const result = await api.request<{ data: { price: number | null } }>({
        path: 'sales/market/forecast',
        method: 'POST',
        json: input,
      });
      setPrice(result.data.price);
    } catch {
      setPrice(null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className='flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
      <Sparkles className='size-3.5' />
      {tr('aiPrice')}
      {data.forecast !== 'ready' ? (
        tr(data.forecast)
      ) : !writable ? (
        '—'
      ) : price != null ? (
        <span className='text-foreground'>
          ¥{fmt(price)}/{unit} · {tr('onlyEst')}
        </span>
      ) : (
        <Button
          size='sm'
          variant='outline'
          disabled={busy}
          onClick={() => void request()}
        >
          {busy ? tr('pending') : price === null ? tr('aiFailed') : tr('aiAsk')}
        </Button>
      )}
    </div>
  );
}
function DealView({
  data,
  input,
  unit,
  writable,
}: {
  data: DealBoard;
  input: Selection;
  unit: string;
  writable: boolean;
}) {
  const { tr, fmt } = useLabels(),
    { theme, colors } = usePriceColors();
  const [id, setId] = useState(''),
    [active, setActive] = useState(false);
  const rows = active ? data.rows.filter((d) => !d.complete) : data.rows;
  const index = rows.findIndex((d) => d.id === id);
  const at = index < 0 ? rows.length - 1 : index,
    selected = rows[at];
  const start = Math.max(0, Math.min(at - 5, rows.length - 10)),
    slice = rows.slice(start, start + 10);
  const blue = theme.palette[0],
    ink = colors[1],
    teal = theme.palette[1];
  const x = slice.map(
    (d, i) => d.date.slice(5).replace('-', '/') + ' · ' + (start + i + 1),
  );
  const quote = (row: Deal) => data.futures[row.date];
  const yStyle = {
    axisLabel: { color: theme.mutedColor, fontSize: 11 },
    splitLine: { lineStyle: { color: theme.borderColor, opacity: 0.65 } },
    nameTextStyle: { color: theme.mutedColor, fontSize: 11 },
  };
  const showFutures = slice.some((r) => quote(r));
  const hasPrice = slice.some((d) => d.price != null);
  const showPricePlot = showFutures || hasPrice;
  const legend = [
    ...(hasPrice ? [{ key: 'dealPrice', color: blue, line: true }] : []),
    ...(showFutures ? [{ key: 'futurePrice', color: ink, line: true }] : []),
    { key: 'shippedOut', color: blue },
    { key: 'estimateLeft', color: blue },
    { key: 'balanceDay', color: teal },
  ];
  const option: EChartsOption = {
    animation: false,
    grid: [
      {
        left: 72,
        right: 70,
        top: showPricePlot ? 36 : 0,
        height: showPricePlot ? 115 : 0,
      },
      { left: 72, right: 70, top: showPricePlot ? 204 : 34, bottom: 31 },
    ],
    tooltip: {
      trigger: 'axis',
      confine: true,
      renderMode: 'richText',
      formatter: (value) => {
        const first = Array.isArray(value) ? value[0] : value;
        const row = slice[first?.dataIndex ?? 0];
        if (!row) return '';
        const f = quote(row);
        return [
          row.date + '    ' + row.code,
          tr('dealPrice') +
            '   ' +
            fmt(row.price) +
            ' ' +
            tr('currencyPer') +
            unit,
          ...(f
            ? [
                tr('futurePrice') +
                  ' ' +
                  f.date +
                  '   ' +
                  fmt(f.price) +
                  ' ' +
                  tr('benchmarkPer'),
              ]
            : []),
          tr('shippedOut') + '   ' + fmt(row.shipped) + ' ' + unit,
          tr('estimateLeft') + '   ' + fmt(row.pending) + ' ' + unit,
          tr('balanceDay') + '   ' + fmt(row.stock) + ' ' + unit,
          ...(slice.some((d) => d.date === row.date && d.id !== row.id)
            ? [tr('sameDay')]
            : []),
        ].join('\n');
      },
    },
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    xAxis: [0, 1].map((gridIndex) => ({
      gridIndex,
      type: 'category' as const,
      data: x,
      name: gridIndex === 0 && showFutures ? tr('futurePrice') : '',
      nameLocation: 'start' as const,
      nameGap: 8,
      nameTextStyle: {
        verticalAlign: 'top' as const,
        padding: [11, 0, 0, 0] as [number, number, number, number],
        color: ink,
        fontSize: 10,
      },
      axisTick: { show: false },
      axisLine: { show: false },
      axisLabel: {
        show: gridIndex === 1 || showFutures,
        formatter: (value: string, i: number) =>
          gridIndex === 1 ? value : fmt(quote(slice[i])?.price),
        margin: gridIndex === 1 ? 8 : 11,
        hideOverlap: true,
        interval: 'auto' as const,
        fontSize: 11,
        color: theme.mutedColor,
      },
    })),
    yAxis: [
      {
        ...yStyle,
        type: 'value',
        name: tr('currencyPer') + unit,
        show: hasPrice,
        scale: true,
        splitNumber: 3,
      },
      {
        ...yStyle,
        type: 'value',
        name: tr('benchmarkPer'),
        show: showFutures,
        scale: true,
        position: 'right',
        splitNumber: 3,
        splitLine: { show: false },
      },
      { ...yStyle, type: 'value', gridIndex: 1, name: unit, splitNumber: 2 },
    ],
    series: [
      {
        type: 'line',
        name: tr('dealPrice'),
        symbol: 'circle',
        symbolSize: 7,
        itemStyle: { color: blue },
        lineStyle: { width: 2 },
        label: {
          show: true,
          fontSize: 11,
          fontWeight: 600,
          color: theme.textColor,
          position: 'top',
          backgroundColor: theme.cardBg,
          padding: [2, 3],
          borderRadius: 2,
          formatter: (p) => fmt(Number(p.value)),
        },
        labelLayout: { hideOverlap: true },
        data: slice.map((d) =>
          d.id === selected?.id && d.price != null
            ? {
                value: d.price,
                symbolSize: 10,
                itemStyle: { borderColor: theme.cardBg, borderWidth: 2 },
              }
            : d.price,
        ),
      },
      {
        type: 'line',
        name: tr('futurePrice'),
        yAxisIndex: 1,
        symbol: 'diamond',
        symbolSize: 7,
        lineStyle: { type: 'dashed', width: 1.5 },
        itemStyle: { color: ink },
        data: slice.map((d) => quote(d)?.price ?? null),
      },
      ...(['shipped', 'pending', 'stock'] as const).map((k, i) => ({
        type: 'bar' as const,
        name: tr(['shippedOut', 'estimateLeft', 'balanceDay'][i]),
        xAxisIndex: 1,
        yAxisIndex: 2,
        stack: k === 'stock' ? 'balance' : 'sale',
        barMaxWidth: 23,
        label: {
          show: true,
          position: 'top' as const,
          fontSize: 10,
          color: theme.textColor,
          formatter: (p: { dataIndex: number }) => {
            const row = slice[p.dataIndex];
            if (k === 'stock') return fmt(row.stock);
            if (
              k === 'pending'
                ? row.pending <= 0
                : row.pending > 0 || row.shipped <= 0
            )
              return '';
            return fmt(Number((row.shipped + row.pending).toFixed(6)));
          },
        },
        labelLayout: { hideOverlap: true },
        barGap: '22%',
        itemStyle: {
          color: k === 'stock' ? teal : blue,
          opacity: k === 'pending' ? 0.32 : 0.85,
          borderRadius: 2,
        },
        data: slice.map((d) => ({
          value: d[k] ?? '-',
          itemStyle: {
            opacity:
              (k === 'pending' ? 0.32 : 0.86) *
              (d.id === selected?.id ? 1 : 0.73),
          },
        })),
      })),
    ],
  };
  const stage =
    selected &&
    (selected.complete
      ? 'doneDeal'
      : selected.pending
        ? selected.shipped
          ? 'partialShip'
          : 'stageShip'
        : !selected.bills || selected.paid === null || !selected.due
          ? 'stageCheck'
          : selected.paid < selected.due
            ? selected.paid
              ? 'partialCash'
              : 'stageCash'
            : selected.billed === null
              ? 'stageCheck'
              : selected.billed < selected.bills
                ? selected.billed
                  ? 'partialInvoice'
                  : 'stageInvoice'
                : 'stageCheck');
  return (
    <>
      <div className='flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground'>
        <span>
          {tr('futurePrice')} · {data.symbol ?? tr('noSymbol')}{' '}
          {data.symbol &&
            (data.latest ? (
              <>
                <strong className='ml-1 text-sm text-foreground'>
                  {fmt(data.latest.price)} {tr('benchmarkPer')}
                </strong>{' '}
                · {data.latest.date}
              </>
            ) : (
              tr('noQuote')
            ))}
        </span>
        {data.symbol && writable && (
          <Forecast
            key={JSON.stringify([data.latest, data.rows.at(-1)?.id])}
            data={data}
            input={input}
            unit={unit}
            writable={writable}
          />
        )}
      </div>
      {data.rows.length > 0 && (
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground'>
            {legend.map((item) => (
              <span key={item.key} className='inline-flex items-center gap-1.5'>
                <span
                  aria-hidden
                  className={
                    item.line ? 'w-5 border-t-2' : 'h-2.5 w-3 rounded-sm'
                  }
                  style={{
                    color: item.color,
                    borderColor: item.color,
                    borderStyle:
                      item.key === 'futurePrice' ? 'dashed' : undefined,
                    background: item.line ? 'none' : item.color,
                    opacity: item.key === 'estimateLeft' ? 0.32 : 1,
                  }}
                />
                {tr(item.key)}
              </span>
            ))}
          </div>
          <Button
            size='sm'
            variant={active ? 'secondary' : 'ghost'}
            aria-pressed={active}
            onClick={() => {
              setActive(!active);
              setId('');
            }}
          >
            {tr(active ? 'allDeals' : 'activeOnly')} ·{' '}
            {active
              ? data.rows.length
              : data.rows.filter((r) => !r.complete).length}
          </Button>
        </div>
      )}
      {!selected ? (
        <p
          className='bg-muted/25 rounded-md py-7 text-center text-sm text-muted-foreground'
          role='status'
        >
          {tr(active ? 'noActive' : 'noDeal')}
        </p>
      ) : (
        <>
          <EChartBox
            height={showPricePlot ? 320 : 173}
            option={option}
            onItemClick={({ dataIndex }) => {
              if (slice[dataIndex]) setId(slice[dataIndex].id);
            }}
          />
          <div className='flex flex-wrap justify-between gap-2 text-xs text-muted-foreground'>
            <span>{tr(hasPrice ? 'dealsNote' : 'pricingMissing')}</span>
            <span>{tr('actualHelp')}</span>
          </div>
          <div className='space-y-3 rounded-lg bg-muted/40 p-3 text-sm tabular-nums'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex flex-wrap items-center gap-2'>
                <div className='flex max-w-full items-center gap-1'>
                  <Button
                    variant='ghost'
                    size='icon-sm'
                    aria-label={tr('previousDeal')}
                    disabled={at === 0}
                    onClick={() => setId(rows[at - 1].id)}
                  >
                    <ChevronLeft />
                  </Button>
                  <div className='w-52 max-w-[55vw]'>
                    <StaticSelect
                      label={tr('chooseDeal')}
                      value={selected.id}
                      items={rows
                        .map((r, i) => ({
                          value: r.id,
                          label: i + 1 + ' · ' + r.date + ' · ' + fmt(r.price),
                        }))
                        .reverse()}
                      onChange={setId}
                    />
                  </div>
                  <Button
                    variant='ghost'
                    size='icon-sm'
                    aria-label={tr('nextDeal')}
                    disabled={at === rows.length - 1}
                    onClick={() => setId(rows[at + 1].id)}
                  >
                    <ChevronRight />
                  </Button>
                </div>
                <Link
                  className='break-all font-medium text-primary hover:underline'
                  to={
                    '/functions/sales/orders/' +
                    selected.orderId +
                    '?subjectId=' +
                    input.subjectId
                  }
                >
                  {selected.code}
                </Link>
              </div>
              <Badge
                variant={selected.complete ? 'default' : 'outline'}
                aria-live='polite'
              >
                {selected.complete
                  ? tr('doneDeal')
                  : tr('activeDeal') + ' · ' + tr(stage)}
              </Badge>
            </div>
            <div className='grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5'>
              {[
                [
                  tr('totalSold'),
                  fmt(selected.sold) + ' ' + unit,
                  selected.price === null
                    ? tr('pricingMissing')
                    : '¥' + fmt(selected.price) + '/' + unit,
                ],
                [
                  tr('shippedOut'),
                  fmt(selected.shipped) + ' ' + unit,
                  tr('estimateLeft') + ' ' + fmt(selected.pending) + ' ' + unit,
                ],
                [
                  tr('balanceDay'),
                  fmt(selected.stock) + ' ' + unit,
                  quote(selected)
                    ? tr('futurePrice') +
                      ' ' +
                      fmt(quote(selected)?.price) +
                      ' · ' +
                      quote(selected)?.date
                    : '',
                ],
                [
                  tr('receivedCash'),
                  selected.paid == null || !selected.bills
                    ? '—'
                    : '¥' + fmt(selected.paid) + ' / ' + fmt(selected.due),
                  !selected.bills
                    ? tr(selected.shipped ? 'stageCheck' : 'cashNone')
                    : '',
                ],
                [
                  tr('billedOut'),
                  !selected.bills || selected.billed == null
                    ? '—'
                    : selected.billed +
                      ' / ' +
                      selected.bills +
                      ' ' +
                      tr('allBill'),
                  null,
                ],
              ].map(([name, amount, note], i) => (
                <div key={name} className='min-w-0 space-y-1 break-words'>
                  <div className='text-xs text-muted-foreground'>{name}</div>
                  <div className='font-semibold'>{amount}</div>
                  {note && (
                    <p className='text-xs text-muted-foreground'>{note}</p>
                  )}
                  {i === 4 && selected.receiptId && (
                    <Link
                      className='text-xs text-primary hover:underline'
                      to={
                        '/functions/sales/receivables?subjectId=' +
                        input.subjectId +
                        '&id=' +
                        selected.receiptId
                      }
                    >
                      {tr('viewReceipt')}
                    </Link>
                  )}
                </div>
              ))}
            </div>
            {(selected.returned > 0 || selected.closed > 0) && (
              <p className='text-xs text-muted-foreground'>
                {tr('returnedDeal')} {fmt(selected.returned)} {unit} ·{' '}
                {tr('cancelledRest')} {fmt(selected.closed)} {unit}
              </p>
            )}
          </div>
        </>
      )}
    </>
  );
}
