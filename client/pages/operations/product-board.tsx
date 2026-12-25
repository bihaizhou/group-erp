import { useProjectNames } from '../../company/company-labels.js';
import { CompanyName } from '../../company/company-names.js';
import { useState } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { cn } from 'cn';
import { ChartLine, SlidersHorizontal } from 'lucide-react';
import { resolveChartTokens, useChartThemeVersion } from '#lib/chart-tokens';
import { EChartBox } from '#components/echart-box';
import { Card } from '#components/ui/card';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { nativeSelectClass } from '#components/native-controls';
import { useProductSnapshot } from './use-product-snapshot.js';
import { ProductEditor } from './product-editor.js';
import {
  autoLayout,
  cardGroup,
  type CardGroup,
  projectSummary,
  benchmark,
  calculate,
  prefix,
  uses,
  valuesFor,
  type Company,
  type Item,
  type Metric,
} from './product-model.js';

const selectClass = cn(nativeSelectClass, 'max-w-full w-auto');
type Snapshot = ReturnType<typeof useProductSnapshot>;
function metricUnit(m: Metric, i: Item, tr: (key: string) => string) {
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
}
const formatted = (v: number | null, m: Metric, language: string) =>
  v === null
    ? '—'
    : v.toLocaleString(language, {
        minimumFractionDigits: m.digits,
        maximumFractionDigits: m.digits,
      });

export function ProjectProducts({
  snapshot,
  subjectId,
  category = '',
  compact = false,
  metricGroup = 'allMetrics',
  onSelectCompany,
}: {
  snapshot: Snapshot;
  subjectId: string;
  category?: string;
  compact?: boolean;
  metricGroup?: CardGroup;
  onSelectCompany?: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const tr = (k: string) => t(prefix + k);
  const names = useProjectNames();
  const {
    companies,
    layouts,
    metricsFor,
    sale,
    symbolFor,
    catalog,
    current,
    quotes,
    keys,
    rates,
  } = snapshot;
  if (snapshot.failed)
    return (
      <p role='alert' className='text-sm text-muted-foreground'>
        {tr('failed')}
      </p>
    );
  if (snapshot.pending)
    return (
      <p role='status' className='text-sm text-muted-foreground'>
        {tr('loading')}
      </p>
    );
  const matches = subjectId
    ? companies.filter((c) => c.id === subjectId)
    : companies;
  if (!matches.length) return null;
  const group = matches.length > 1;
  const metricSig = (m: Metric) =>
    JSON.stringify([
      m.name,
      m.left,
      m.op,
      m.op === 'value' ? null : m.right,
      m.factor,
      m.unit,
    ]);
  const singleLayout = !group ? layouts.get(matches[0].id)! : null;
  const groupRows = group
    ? matches.flatMap((c) => {
        const l = layouts.get(c.id);
        if (!l) return [];
        const allowed = new Set(metricsFor(l).map(metricSig));
        return l.products
          .filter(
            (p) =>
              p.visible &&
              catalog.has(p.id) &&
              (!category || p.category === category),
          )
          .map((p) => {
            const item = catalog.get(p.id)!;
            return {
              company: c,
              item,
              category: p.category,
              allowed,
              values: valuesFor(c, sale(c.id), item, current, current, quotes),
              symbol: symbolFor(c, item.id) ?? null,
            };
          });
      })
    : [];
  if (group) {
    groupRows.sort(
      (a, b) =>
        a.item.code.localeCompare(b.item.code) ||
        a.item.id.localeCompare(b.item.id) ||
        a.company.code.localeCompare(b.company.code),
    );
  }
  const products = singleLayout
    ? singleLayout.products.filter((p) => p.visible && catalog.has(p.id))
    : [];
  const visible = products.filter((p) => !category || p.category === category);
  if (compact && !group)
    visible.sort(
      (a, b) =>
        catalog.get(a.id)!.code.localeCompare(catalog.get(b.id)!.code) ||
        a.id.localeCompare(b.id),
    );
  const allowedMetrics = group
    ? Array.from(
        new Map(
          matches
            .flatMap((c) => {
              const l = layouts.get(c.id);
              return l ? metricsFor(l) : [];
            })
            .map((m) => [metricSig(m), m] as const),
        ).values(),
      )
    : metricsFor(singleLayout!);
  const metrics = allowedMetrics.filter(
    (m) => metricGroup === 'allMetrics' || cardGroup(m) === metricGroup,
  );
  const hasProducts = group ? groupRows.length > 0 : products.length > 0;
  if (!metrics.length && allowedMetrics.length && hasProducts)
    return (
      <p className='text-sm text-muted-foreground'>
        {t('operations.noMetricsInGroup')}
      </p>
    );
  const unit = (m: Metric, i: Item) => metricUnit(m, i, tr);
  const format = (v: number | null, m: Metric) =>
    formatted(v, m, i18n.language);
  const distinctItems = group
    ? Array.from(new Map(groupRows.map((r) => [r.item.id, r.item])).values())
    : visible.map((p) => catalog.get(p.id)!);
  const nameCounts = new Map<string, number>();
  for (const item of distinctItems) {
    nameCounts.set(item.name, (nameCounts.get(item.name) ?? 0) + 1);
  }
  const columns = metrics.map((m) => {
    const units = new Set(distinctItems.map((item) => unit(m, item)));
    return {
      m,
      sig: metricSig(m),
      common: units.size === 1 ? [...units][0] : undefined,
      kind: m.op === 'value' ? m.left : 'custom',
    };
  });
  const emptyRows = group ? !groupRows.length : !visible.length;
  return (
    <div
      data-compact={compact || undefined}
      className='min-w-0'
      data-product-table={subjectId || 'all'}
    >
      {emptyRows || !metrics.length ? (
        <p className='text-sm text-muted-foreground'>
          {tr(!hasProducts ? 'empty' : emptyRows ? 'missing' : 'noAccess')}
        </p>
      ) : (
        <div className='board-scroll overflow-x-auto rounded-md'>
          <table
            className={cn(
              'w-full whitespace-nowrap text-left tabular-nums',
              compact ? 'text-xs' : 'text-sm',
            )}
          >
            <thead className='bg-muted/70 text-muted-foreground'>
              <tr>
                <th className='sticky left-0 bg-muted px-3 py-2'>
                  {tr('product')}
                </th>
                {!compact && (
                  <th className='p-2'>{tr(group ? 'company' : 'category')}</th>
                )}
                {columns.map(({ m, common, kind }) => (
                  <th
                    key={m.name}
                    data-source={kind}
                    className='p-2 text-right font-medium'
                  >
                    <span>{m.name}</span>
                    {common && (
                      <small className='block font-normal text-muted-foreground'>
                        {common}
                      </small>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {group
                ? groupRows.map((row) => {
                    const {
                      company: co,
                      item: i,
                      values,
                      symbol,
                      allowed,
                    } = row;
                    const caption = names.get(co.id);
                    return (
                      <tr
                        key={co.id + '/' + i.id}
                        className='border-t hover:bg-muted/30'
                      >
                        <th
                          scope='row'
                          title={i.code}
                          className='sticky left-0 bg-card px-3 py-2 font-medium'
                        >
                          {i.name}
                          {(nameCounts.get(i.name) ?? 0) > 1 && (
                            <span className='ml-1 text-xs font-normal text-muted-foreground'>
                              {i.code}
                            </span>
                          )}
                        </th>
                        {!compact && (
                          <td className='p-2 text-muted-foreground'>
                            {onSelectCompany ? (
                              <button
                                type='button'
                                className='ops-drill text-left'
                                onClick={() => onSelectCompany(co.id)}
                              >
                                <CompanyName
                                  caption={caption}
                                  fallback={co.name || co.code}
                                />
                              </button>
                            ) : (
                              <CompanyName
                                caption={caption}
                                fallback={co.name || co.code}
                              />
                            )}
                          </td>
                        )}
                        {columns.map(({ m, sig, common, kind }) => {
                          const val = allowed.has(sig)
                            ? calculate(m, values)
                            : null;
                          const pending =
                            allowed.has(sig) &&
                            uses(m, ['futures']) &&
                            symbol &&
                            rates[keys.indexOf(symbol)]?.isPending;
                          return (
                            <td
                              data-source={kind}
                              data-blank={val === null || undefined}
                              className='px-2 py-2.5 text-right'
                              key={m.name}
                            >
                              {pending ? '…' : format(val, m)}
                              {val != null && common === undefined && (
                                <span className='ml-1 text-xs text-muted-foreground'>
                                  {unit(m, i)}
                                </span>
                              )}
                              {symbol &&
                                allowed.has(sig) &&
                                uses(m, ['futures']) && (
                                  <span className='ml-1 text-xs text-muted-foreground'>
                                    {symbol}
                                  </span>
                                )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })
                : visible.map((p) => {
                    const i = catalog.get(p.id)!;
                    const co = matches[0];
                    const values = valuesFor(
                      co,
                      sale(co.id),
                      i,
                      current,
                      current,
                      quotes,
                    );
                    const symbol = symbolFor(co, i.id) ?? null;
                    return (
                      <tr key={i.id} className='border-t hover:bg-muted/30'>
                        <th
                          scope='row'
                          title={i.code}
                          className='sticky left-0 bg-card px-3 py-2 font-medium'
                        >
                          {i.name}
                          {(nameCounts.get(i.name) ?? 0) > 1 && (
                            <span className='ml-1 text-xs font-normal text-muted-foreground'>
                              {i.code}
                            </span>
                          )}
                          {compact && (
                            <span className='block text-xs font-normal text-muted-foreground'>
                              {p.category}
                            </span>
                          )}
                        </th>
                        {!compact && (
                          <td className='p-2 text-muted-foreground'>
                            {p.category}
                          </td>
                        )}
                        {columns.map(({ m, common, kind }) => {
                          const val = calculate(m, values);
                          const pending =
                            uses(m, ['futures']) &&
                            symbol &&
                            rates[keys.indexOf(symbol)]?.isPending;
                          return (
                            <td
                              data-source={kind}
                              data-blank={val === null || undefined}
                              className='px-2 py-2.5 text-right'
                              key={m.name}
                            >
                              {pending ? '…' : format(val, m)}
                              {val != null && common === undefined && (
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
    </div>
  );
}

export function ProductBoard({
  subjectId,
  date,
  salesOnly = false,
  defaultShowChart = false,
  onSelectCompany,
}: {
  subjectId: string;
  date: string;
  salesOnly?: boolean;
  defaultShowChart?: boolean;
  onSelectCompany?: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const tr = (k: string) => t(prefix + k);
  useChartThemeVersion();
  const names = useProjectNames();
  const tokens = resolveChartTokens();
  const [category, setCategory] = useState('');
  const [chart, setChart] = useState(defaultShowChart);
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

  const snapshot = useProductSnapshot(date, chart ? period : 1, salesOnly);
  const {
    companies,
    layouts,
    metricsFor,
    sale,
    catalog,
    quotes,
    data,
    sales,
    payload,
    wantSales,
    rates,
    current,
  } = snapshot;
  const company = subjectId
    ? companies.find((c) => c.id === subjectId)
    : companies.length === 1
      ? companies[0]
      : undefined;
  const group = !subjectId && companies.length > 1;
  const coSales = company ? sale(company.id) : undefined;
  const automatic = company ? autoLayout(company, coSales, t) : null;
  const layout = group
    ? projectSummary([...layouts.values()])
    : company
      ? layouts.get(company.id)
      : null;
  const cat = layout?.categories.includes(category) ? category : '';
  const visible =
    layout?.products.filter(
      (p) => p.visible && catalog.has(p.id) && (!cat || p.category === cat),
    ) ?? [];
  const metrics = layout ? metricsFor(layout) : [];
  const trendMetrics = metrics.filter((m) => !uses(m, ['day', 'stock']));
  const metric =
    trendMetrics.find((m) => m.name === indicator) ?? trendMetrics[0];
  const product = visible.find((p) => p.id === sku) ?? visible[0];
  if (editor)
    return (
      <Card className='min-w-0 gap-3 p-4' data-product-editor=''>
        <h3 className='font-semibold'>
          {tr('settings')} ·{' '}
          <CompanyName
            caption={names.get(editor.company.id)}
            fallback={editor.company.name}
          />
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
  if (snapshot.failed)
    return (
      <div role='alert' className='flex gap-3 text-sm'>
        {tr('failed')}
        <Button variant='outline' size='sm' onClick={snapshot.retry}>
          {t('operations.retry')}
        </Button>
      </div>
    );
  if (snapshot.pending)
    return (
      <p role='status' className='text-sm text-muted-foreground'>
        {tr('loading')}
      </p>
    );
  if (!layout || (salesOnly && payload?.priceMasked))
    return salesOnly ? (
      <p role='status' className='text-sm text-muted-foreground'>
        {t('dashboard.sales.summary.noProducts')}
      </p>
    ) : null;

  const periods = data?.periods ?? (coSales?.monthly ?? []).map((r) => r.month);
  const unit = (m: Metric, i: Item) => metricUnit(m, i, tr);
  const format = (v: number | null, m: Metric) =>
    formatted(v, m, i18n.language);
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
            name: names.get(c.id)?.label || c.name,
            points: periods.map((month) =>
              valuesFor(c, sale(c.id), item, month, current, quotes),
            ),
          }))
      : [];
  const series = compared.map((c) => ({
    ...c,
    values: c.points.map((p) => calculate(metric, p)),
  }));
  if (compared.length > 1 && metric) {
    series.push({
      id: 'average',
      name: tr('avgRef'),
      points: [],
      values: periods.map((month, i) =>
        benchmark(
          metric,
          compared.map((c) => c.points[i]),
          snapshot.companies
            .flatMap((c) => sale(c.id) ?? [])
            .flatMap((c) => c.products)
            .find((p) => p.id === item?.id)
            ?.trend.find((p) => p.month === month)?.avg,
        ),
      ),
    });
  }
  const shown = series.filter(
    (s) =>
      !exclude.includes(s.id) &&
      (group ||
        salesOnly ||
        s.id === subjectId ||
        s.id === 'average' ||
        companies.length === 1),
  );
  return (
    <Card className='min-w-0 gap-3 p-4' data-product-board=''>
      <div className='flex flex-wrap items-center gap-2'>
        <h3 className='board-section mr-auto text-base font-semibold'>
          {tr('title')}
        </h3>
        {salesOnly && (
          <span className='text-xs text-muted-foreground'>{date}</span>
        )}
        {group && data?.access.manage && (
          <span className='text-xs text-muted-foreground'>
            {tr('configureOne')}
          </span>
        )}
        {!group && (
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
        )}
        {company && automatic && data?.access.manage && (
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
      {saved && (
        <span role='status' className='font-medium text-primary'>
          {tr('saved')}
        </span>
      )}
      {wantSales && sales.isFetching && (
        <span className='text-xs text-muted-foreground'>{tr('loading')}</span>
      )}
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

      {chart && item && metric && (
        <section
          className='min-w-0 space-y-3 border-b pb-3'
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
            {series
              .filter(
                (s) =>
                  group ||
                  salesOnly ||
                  s.id === subjectId ||
                  s.id === 'average' ||
                  companies.length === 1,
              )
              .map((s) => (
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
                  <CompanyName caption={names.get(s.id)} fallback={s.name} />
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
              color: tokens.palette,
              legend: {
                bottom: 0,
                type: 'scroll',
                tooltip: {
                  show: true,
                  formatter: (params) => {
                    const company = shown.find((s) => s.name === params.name);
                    return (
                      (company && names.get(company.id)?.full) || params.name
                    );
                  },
                },
                textStyle: { color: tokens.mutedColor },
              },
              grid: {
                left: 8,
                right: 14,
                top: 20,
                bottom: 42,
                containLabel: true,
              },
              xAxis: { type: 'category', data: periods },
              yAxis: {
                type: 'value',
                scale: true,
                splitLine: {
                  lineStyle: { color: tokens.borderColor, type: 'dashed' },
                },
              },
              series: shown.map((s) => ({
                type: 'line',
                name: s.name,
                connectNulls: false,
                symbol: s.id === 'average' ? 'none' : 'circle',
                symbolSize: 6,
                itemStyle: {
                  color:
                    s.id === 'average'
                      ? tokens.mutedColor
                      : tokens.palette[
                          series.indexOf(s) % tokens.palette.length
                        ],
                },
                lineStyle: {
                  width: s.id === 'average' ? 2 : 2.5,
                  type: s.id === 'average' ? 'dashed' : 'solid',
                },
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
                      <th className='p-2 text-left'>
                        <CompanyName
                          caption={names.get(s.id)}
                          fallback={s.name}
                        />
                      </th>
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

      <ProjectProducts
        snapshot={snapshot}
        subjectId={subjectId}
        category={cat}
        onSelectCompany={onSelectCompany}
      />
      <div className='flex flex-wrap items-center gap-3'>
        {item && metric && (
          <Button
            className='board-trend-toggle'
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
          <p className='mt-2'>
            {group
              ? tr('overall')
              : company?.layout
                ? tr('manual') + ' · ' + tr('version') + ' ' + company.version
                : tr('auto')}
          </p>
          <p className='mt-2'>{tr('hint')}</p>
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
    </Card>
  );
}
