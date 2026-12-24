import { useState } from 'react';
import { useApiClient } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQueries, useQuery } from '@tanstack/react-query';
import { cn } from 'cn';
import { ChartLine, SlidersHorizontal } from 'lucide-react';
import { EChartBox } from '#components/echart-box';
import { Card } from '#components/ui/card';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { nativeSelectClass } from '#components/native-controls';
import { useReadIdentity } from '#hooks/use-read-identity';
import { useSalesAnalytics } from '../execution/use-sales-analytics.js';
import { ProductEditor } from './product-editor.js';
import {
  autoLayout,
  benchmark,
  calculate,
  prefix,
  uses,
  valuesFor,
  type Board,
  type Company,
  type Item,
  type Metric,
  type Source,
} from './product-model.js';

const selectClass = cn(nativeSelectClass, 'max-w-full w-auto');
export function ProductBoard({
  subjectId,
  date,
  salesOnly = false,
}: {
  subjectId: string;
  date: string;
  salesOnly?: boolean;
}) {
  const { t, i18n } = useTranslation(),
    api = useApiClient(),
    { identity, ready } = useReadIdentity();
  const tr = (k: string) => t(prefix + k);
  const [project, setProject] = useState('');
  const [category, setCategory] = useState('');
  const [chart, setChart] = useState(false);
  const [sku, setSku] = useState('');
  const [indicator, setIndicator] = useState('');
  const [exclude, setExclude] = useState<string[]>([]);
  const [editor, setEditor] = useState<{
    company: Company;
    initial: ReturnType<typeof autoLayout>;
    automatic: ReturnType<typeof autoLayout>;
  } | null>(null);
  const [saved, setSaved] = useState(false);
  const [period, setPeriod] = useState<3 | 6 | 12>(12);
  const months = chart ? period : 1;
  const canRead = useCan({
    resource: { type: 'settings', id: 'operations' },
    action: 'read',
  });
  const canPage = useCan({
    resource: { type: 'page', id: 'operations-overview' },
    action: 'access',
  });
  const withOps = !salesOnly || (canRead.can && canPage.can);
  const board = useQuery({
    enabled: ready && withOps,
    queryKey: ['product-board', date, months, identity],
    placeholderData: undefined,
    retry: false,
    staleTime: 60000,
    queryFn: ({ signal }) =>
      api.request<{ data: Board }>({
        path: 'operations/product-board',
        query: { date, months },
        signal,
      }),
  });
  const data =
    withOps &&
    board.data?.data?.date === date &&
    board.data.data.periods.length === months
      ? board.data.data
      : undefined;
  const wantSales = salesOnly || !!data?.access.sales;
  const sales = useSalesAnalytics(
    '',
    wantSales,
    chart ? period : 3,
    'ordered',
    false,
    '',
    '',
    true,
    date,
  );
  const payload = wantSales ? sales.data?.data : undefined;
  const cards =
    payload && !payload.priceMasked ? (payload.projectCards ?? []) : [];
  const sale = (id: string) => cards.find((c) => c.id === id);
  const catalog = new Map<string, Item>(
    [...(payload?.boardItems ?? []), ...(data?.catalog ?? [])].map((i) => [
      i.id,
      i,
    ]),
  );
  for (const c of cards)
    for (const p of c.products)
      if (!catalog.has(p.id))
        catalog.set(p.id, {
          id: p.id,
          code: p.code,
          name: p.name,
          unit: p.unit,
          active: true,
        });
  const companies: Company[] = withOps
    ? (data?.companies ?? [])
        .filter((c) => !salesOnly || !!sale(c.id))
        .map((c) => ({
          ...c,
          products: c.products.map((p) => ({
            ...p,
            symbol: payload?.boardLinks?.[c.id + '/' + p.id] ?? null,
          })),
        }))
    : cards.map((c) => ({
        id: c.id,
        name: c.name,
        code: c.code,
        products: (payload?.boards?.[c.id]?.layout?.products ?? [])
          .filter((p) => p.visible)
          .map((p) => ({
            id: p.id,
            stock: null,
            day: null,
            series: [],
            type: '',
            symbol: payload?.boardLinks?.[c.id + '/' + p.id] ?? null,
          })),
        layout: payload?.boards?.[c.id]?.layout ?? null,
        version: payload?.boards?.[c.id]?.version ?? 0,
      }));
  const company =
    companies.find((c) => c.id === (project || subjectId)) ?? companies[0];
  const coSales = company ? sale(company.id) : undefined;
  const automatic = company ? autoLayout(company, coSales, t) : null;
  const layout = company?.layout ?? automatic;
  const products = (layout?.products ?? []).filter(
    (p) => p.visible && catalog.has(p.id),
  );
  const cat = layout?.categories.includes(category) ? category : '';
  const visible = products.filter((p) => !cat || p.category === cat);
  const disallowed: Source[] = [];
  if (!data?.access.production)
    disallowed.push('day', 'output', 'processed', 'rate', 'perTon');
  if (!data?.access.stock) disallowed.push('stock');
  if (!wantSales || payload?.priceMasked)
    disallowed.push('price', 'qty', 'amount', 'futures', 'perTon');
  const metrics = (layout?.metrics ?? []).filter(
    (m) => m.visible && !uses(m, disallowed),
  );
  const trendMetrics = metrics.filter((m) => !uses(m, ['day', 'stock']));
  const metric =
    trendMetrics.find((m) => m.name === indicator) ?? trendMetrics[0];
  const product = visible.find((p) => p.id === sku) ?? visible[0];
  const symbols = new Set<string>();
  const symbolFor = (c: Company, id: string) =>
    sale(c.id)?.products.find((p) => p.id === id)?.symbol ??
    c.products.find((p) => p.id === id)?.symbol;
  if (metrics.some((m) => uses(m, ['futures'])) && company) {
    for (const p of visible) {
      const s = symbolFor(company, p.id);
      if (s) symbols.add(s);
    }
    if (chart && product)
      for (const c of companies) {
        const s = symbolFor(c, product.id);
        if (s) symbols.add(s);
      }
  }
  const keys = [...symbols];
  const rates = useQueries({
    queries: keys.map((symbol) => ({
      queryKey: ['moduleDashboard', 'sales', 'quotes', symbol, identity],
      retry: false,
      staleTime: 300000,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.request<{
          data: { quotes: { monthly: Record<string, number> } | null };
        }>({ path: 'sales/futures/quotes', query: { symbol }, signal }),
    })),
  });
  const quotes = new Map(
    keys.map((s, i) => [s, rates[i].data?.data.quotes?.monthly ?? {}]),
  );
  if (editor)
    return (
      <Card className='min-w-0 gap-3 p-4' data-product-editor=''>
        <h3 className='font-semibold'>
          {tr('settings')} · {editor.company.name}
        </h3>
        <ProductEditor
          {...editor}
          co={editor.company}
          onClose={(done) => {
            setEditor(null);
            setSaved(done);
            if (done) {
              setCategory('');
              setSku('');
              setIndicator('');
            }
          }}
        />
      </Card>
    );
  if ((withOps && board.isError) || (!withOps && sales.isError))
    return (
      <div role='alert' className='flex gap-3 text-sm'>
        {tr('failed')}
        <Button
          variant='outline'
          size='sm'
          onClick={() => void (withOps ? board : sales).refetch()}
        >
          {t('operations.retry')}
        </Button>
      </div>
    );
  if ((withOps && !data) || (!withOps && sales.isPending))
    return (
      <p role='status' className='text-sm text-muted-foreground'>
        {tr('loading')}
      </p>
    );
  if (!company || !layout || !automatic || (salesOnly && payload?.priceMasked))
    return null;
  const current = date.slice(0, 7),
    periods = data?.periods ?? (coSales?.monthly ?? []).map((r) => r.month);
  const unit = (m: Metric, i: Item) => {
    if (m.unit || m.op !== 'value') return m.unit;
    switch (m.left) {
      case 'price':
        return i.unit ? tr('per') + i.unit : tr('yuan');
      case 'amount':
        return tr('yuan');
      case 'rate':
        return '%';
      case 'perTon':
      case 'futures':
        return tr('per') + tr('ton');
      case 'processed':
        return tr('ton');
      default:
        return i.unit;
    }
  };
  const format = (v: number | null, m: Metric) =>
    v === null
      ? '—'
      : v.toLocaleString(i18n.language, {
          minimumFractionDigits: m.digits,
          maximumFractionDigits: m.digits,
        });
  const item = product ? catalog.get(product.id) : undefined;
  const compared =
    item && metric && chart
      ? companies
          .filter((c) => {
            const linked = sale(c.id)?.products.find((p) => p.id === item.id);
            return (
              (c.layout
                ? c.layout.products.some((p) => p.id === item.id && p.visible)
                : c.products.some((p) => p.id === item.id) || !!linked) &&
              (!linked?.unit || !item.unit || item.unit === linked.unit)
            );
          })
          .map((c) => ({
            id: c.id,
            name: c.name,
            points: periods.map((month) =>
              valuesFor(c, sale(c.id), item, month, current, quotes),
            ),
          }))
      : [];
  const series = compared.map((c) => ({
    ...c,
    values: c.points.map((p) => calculate(metric, p)),
  }));
  if (compared.length && metric) {
    series.push({
      id: 'average',
      name: tr('avg'),
      points: [],
      values: periods.map((month, i) =>
        benchmark(
          metric,
          compared.map((c) => c.points[i]),
          cards
            .flatMap((c) => c.products)
            .find((p) => p.id === item?.id)
            ?.trend.find((p) => p.month === month)?.avg,
        ),
      ),
    });
  }
  const shown = series.filter((s) => !exclude.includes(s.id));
  return (
    <Card className='min-w-0 gap-3 p-4' data-product-board=''>
      <div className='flex flex-wrap items-center gap-2'>
        <h3 className='mr-auto text-base font-semibold'>{tr('title')}</h3>
        <select
          aria-label={tr('company')}
          value={company.id}
          className={selectClass}
          onChange={(e) => {
            setProject(e.target.value);
            setCategory('');
            setSaved(false);
            setExclude([]);
            setSku('');
            setIndicator('');
          }}
        >
          {companies.map((c) => (
            <option value={c.id} key={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          aria-label={tr('category')}
          value={cat}
          className={selectClass}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value=''>{tr('all')}</option>
          {layout.categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        {data?.access.manage && (
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={wantSales && sales.isPending}
            onClick={() => {
              setEditor({ company, initial: layout, automatic });
              setSaved(false);
            }}
          >
            <SlidersHorizontal />
            {tr('settings')}
          </Button>
        )}
      </div>
      <div className='flex flex-wrap gap-2 text-xs text-muted-foreground'>
        <span>{date}</span>
        <span>·</span>
        <span>
          {company.layout
            ? tr('manual') + ' · ' + tr('version') + ' ' + company.version
            : tr('auto')}
        </span>
        {saved && (
          <span role='status' className='font-medium text-primary'>
            {tr('saved')}
          </span>
        )}
        {wantSales && sales.isFetching && <span>{tr('loading')}</span>}
      </div>
      {wantSales && sales.isError && (
        <div role='alert' className='text-sm'>
          {tr('salesFailed')}{' '}
          <Button
            variant='outline'
            size='sm'
            onClick={() => void sales.refetch()}
          >
            {t('operations.retry')}
          </Button>
        </div>
      )}
      {rates.some(
        (r) => r.isError || (!r.isPending && !r.data?.data.quotes),
      ) && (
        <p className='text-sm text-muted-foreground'>{tr('quotesFailed')}</p>
      )}
      {!visible.length || !metrics.length ? (
        <p className='text-sm text-muted-foreground'>
          {tr(
            !products.length
              ? 'empty'
              : !visible.length
                ? 'missing'
                : 'noAccess',
          )}
        </p>
      ) : (
        <div className='overflow-x-auto rounded-md border'>
          <table className='w-full whitespace-nowrap text-left text-sm tabular-nums'>
            <thead className='bg-muted/70 text-muted-foreground'>
              <tr>
                <th className='sticky left-0 bg-muted px-3 py-2'>
                  {tr('product')}
                </th>
                <th className='p-2'>{tr('category')}</th>
                {metrics.map((m) => (
                  <th key={m.name} className='p-2 text-right font-medium'>
                    {m.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((p) => {
                const i = catalog.get(p.id)!;
                const values = valuesFor(
                  company,
                  coSales,
                  i,
                  current,
                  current,
                  quotes,
                );
                const symbol = symbolFor(company, p.id);
                return (
                  <tr key={i.id} className='border-t hover:bg-muted/30'>
                    <th className='sticky left-0 bg-card px-3 py-2 font-medium'>
                      {i.name}
                      <span className='ml-1 text-xs font-normal text-muted-foreground'>
                        {i.code}
                      </span>
                    </th>
                    <td className='p-2 text-muted-foreground'>{p.category}</td>
                    {metrics.map((m) => {
                      const val = calculate(m, values);
                      const pending =
                        uses(m, ['futures']) &&
                        symbol &&
                        rates[keys.indexOf(symbol)]?.isPending;
                      return (
                        <td className='px-2 py-2.5 text-right' key={m.name}>
                          {pending ? '…' : format(val, m)}
                          {val != null && (
                            <span className='ml-1 text-xs text-muted-foreground'>
                              {unit(m, i)}
                            </span>
                          )}
                          {symbol && uses(m, ['futures']) && (
                            <span className='ml-1 text-xs text-muted-foreground'>
                              {symbol}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className='flex flex-wrap items-center gap-3'>
        {item && metric && (
          <Button
            variant={chart ? 'secondary' : 'outline'}
            size='sm'
            aria-expanded={chart}
            onClick={() => setChart(!chart)}
          >
            <ChartLine />
            {tr('compare')}
          </Button>
        )}
        <details className='text-xs text-muted-foreground'>
          <summary className='cursor-pointer'>{tr('showFormula')}</summary>
          <p className='mt-2'>{tr('rule')}</p>
          {metrics
            .filter((m) => m.op !== 'value' || m.factor !== 1)
            .map((m) => (
              <p key={m.name}>
                {m.name} = ({tr(m.left)}{' '}
                {m.op === 'value' ? '' : m.op + ' ' + tr(m.right)}) × {m.factor}
              </p>
            ))}
        </details>
      </div>
      <p className='text-xs leading-5 text-muted-foreground'>{tr('hint')}</p>
      {chart && item && metric && (
        <section
          className='min-w-0 space-y-3 border-t pt-3'
          data-product-chart=''
        >
          <div className='flex flex-wrap items-center gap-2'>
            <select
              className={selectClass}
              aria-label={tr('product')}
              value={item.id}
              onChange={(e) => {
                setSku(e.target.value);
                setExclude([]);
              }}
            >
              {visible.map((p) => (
                <option key={p.id} value={p.id}>
                  {catalog.get(p.id)?.name} · {catalog.get(p.id)?.code}
                </option>
              ))}
            </select>
            <select
              className={selectClass}
              aria-label={tr('metrics')}
              value={metric.name}
              onChange={(e) => setIndicator(e.target.value)}
            >
              {trendMetrics.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name} {unit(m, item)}
                </option>
              ))}
            </select>
            <select
              className={selectClass}
              aria-label={tr('period')}
              value={period}
              onChange={(e) => setPeriod(Number(e.target.value) as 3 | 6 | 12)}
            >
              {[3, 6, 12].map((n) => (
                <option key={n} value={n}>
                  {t('enterprise.charts.months' + n)}
                </option>
              ))}
            </select>
          </div>
          <div
            className='flex flex-wrap gap-3 text-sm'
            role='group'
            aria-label={tr('choose')}
          >
            {series.map((s) => (
              <label className='flex items-center gap-1' key={s.id}>
                <Checkbox
                  checked={!exclude.includes(s.id)}
                  onCheckedChange={(v) =>
                    setExclude(
                      v
                        ? exclude.filter((id) => id !== s.id)
                        : [...exclude, s.id],
                    )
                  }
                />
                {s.name}
              </label>
            ))}
          </div>
          <EChartBox
            height={278}
            empty={!shown.some((s) => s.values.some((v) => v !== null))}
            emptyText={tr('noData')}
            option={{
              tooltip: {
                trigger: 'axis',
                confine: true,
                renderMode: 'richText',
              },
              legend: { bottom: 0, type: 'scroll' },
              grid: {
                left: 8,
                right: 14,
                top: 20,
                bottom: 42,
                containLabel: true,
              },
              xAxis: { type: 'category', data: periods },
              yAxis: { type: 'value', scale: true },
              series: shown.map((s) => ({
                type: 'line',
                name: s.name,
                connectNulls: false,
                lineStyle: { type: s.id === 'average' ? 'dashed' : 'solid' },
                data: s.values.map((v) =>
                  v == null ? null : Number(v.toFixed(metric.digits)),
                ),
              })),
            }}
          />
          <details className='text-xs'>
            <summary className='cursor-pointer'>{tr('details')}</summary>
            <div className='overflow-auto'>
              <table className='w-full whitespace-nowrap text-right tabular-nums'>
                <thead>
                  <tr>
                    <th className='p-2 text-left'>{tr('month')}</th>
                    {periods.map((p) => (
                      <th className='p-2' key={p}>
                        {p}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((s) => (
                    <tr key={s.id} className='border-t'>
                      <th className='p-2 text-left'>{s.name}</th>
                      {s.values.map((v, i) => (
                        <td key={periods[i]} className='p-2'>
                          {format(v, metric)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <p className='text-xs text-muted-foreground'>
            {tr('avgHint')} {tr('unitMismatch')} {tr('single')}
          </p>
        </section>
      )}
    </Card>
  );
}
