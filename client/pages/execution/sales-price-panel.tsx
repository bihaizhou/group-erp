import { useMemo, useState } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { nativeSelectClass } from '#components/native-controls';
import { Card } from '#components/ui/card';
import { Checkbox } from '#components/ui/checkbox';
import { Input } from '#components/ui/input';
import { CompanyName } from '../../company/company-names.js';
import type { SalesProject } from './use-sales-analytics.js';
import { useFuturesPrices } from './use-sales-futures.js';
import { usePriceColors, type ProjectView } from './use-project-view.js';
import {
  compareProduct,
  initialSelection,
  monthlyChange,
  priceStats,
  type Scale,
} from './sales-price-model.js';
import { PriceKey, SalesPriceTrend } from './sales-price-trend.js';
import './sales-price-panel.css';

const k = 'dashboard.sales.pricing.';
const key = 'dashboard.sales.projects.';
type Product = SalesProject['products'][number];
export function SalesPricePanel({
  projects,
  products,
  product,
  selected,
  subjectId,
  period,
  changePeriod,
  select,
  open,
  showAverageReference = false,
}: {
  projects: SalesProject[];
  products: Product[];
  product: Product;
  selected: string[] | null;
  subjectId: string;
  period: ProjectView['months'];
  changePeriod: (value: ProjectView['months']) => void;
  select: (ids: string[], product?: string) => void;
  open: (id: string) => void;
  showAverageReference?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const colors = usePriceColors();
  const [scale, setScale] = useState<Scale>('price');
  const [picked, setPicked] = useState('');
  const [focus, setFocus] = useState('');
  const [search, setSearch] = useState('');
  const model = useMemo(
    () => compareProduct(projects, product),
    [projects, product],
  );
  const { rows, months, mass, contracts, symbol } = model;
  const available = rows.filter((r) => r.prices.some((p) => p != null));
  const ids = selected ?? initialSelection(rows, subjectId);
  const shown = available.filter((r) => ids.includes(r.id));
  const current = months.includes(picked) ? picked : (months.at(-1) ?? '');
  const i = months.indexOf(current);
  const request = useFuturesPrices(symbol);
  const quote = symbol ? request.data?.data.quotes : null;
  const quotes = months.map((month) => quote?.monthly[month] ?? null);
  const averageReference =
    showAverageReference && available.length >= 2
      ? months.map((_, m) => {
          let weightedSum = 0;
          let weightTotal = 0;
          let simpleSum = 0;
          let simpleCount = 0;
          for (const r of available) {
            const price = r.prices[m];
            if (price == null) continue;
            simpleSum += price;
            simpleCount++;
            const qty = r.quantities[m];
            if (qty != null && qty > 0) {
              weightedSum += price * qty;
              weightTotal += qty;
            }
          }
          if (weightTotal > 0) return weightedSum / weightTotal;
          return simpleCount > 0 ? simpleSum / simpleCount : null;
        })
      : undefined;
  const hasMarket = quotes.some((v) => v !== null);
  const benchmark = symbol ? t('enterprise.salesAnalytics.' + symbol) : '';
  const qtyUnit = mass != null ? t('operations.unitTon') : product.unit;
  const unit = t(k + 'unit', { unit: qtyUnit || t(k + 'piece') });
  const formatter = new Intl.NumberFormat(i18n.language, {
    maximumFractionDigits: 2,
  });
  const num = (v: number | null | undefined) =>
    v == null ? '—' : formatter.format(v);
  const signed = (v: number | null, suffix = '') =>
    v == null ? '—' : (v >= 0.005 ? '+' : '') + num(v) + suffix;
  const selectedRows = shown
    .map((r) => ({ r, ...priceStats(r, quotes, i) }))
    .sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
  const prices = selectedRows.flatMap((x) =>
    x.price == null ? [] : [x.price],
  );
  const matches = rows.filter((r) =>
    r.search.includes(search.trim().toLowerCase()),
  );
  const modes: Scale[] =
    hasMarket && shown.length
      ? ['price', 'split', 'index']
      : ['price', 'index'];
  const mode = modes.includes(scale) ? scale : 'price';
  const quoteLabel = !symbol
    ? t(
        contracts.size > 1
          ? k + 'conflict'
          : mass == null && contracts.size
            ? k + 'unitMismatch'
            : key + 'noLink',
      )
    : [
        benchmark,
        symbol,
        request.isPending
          ? t('enterprise.salesAnalytics.loadingQuotes')
          : !hasMarket
            ? t('enterprise.salesAnalytics.noQuotes')
            : t(k + 'future', { month: current, price: num(quotes[i]), unit }),
      ].join(' · ');
  function pickProduct(id: string) {
    const item = products.find((p) => p.id === id);
    if (!item) return;
    const next = compareProduct(projects, item).rows;
    const keep = next
      .filter((r) => ids.includes(r.id) && r.prices.some((v) => v != null))
      .map((r) => r.id);
    select(
      !ids.length || keep.length ? keep : initialSelection(next, subjectId),
      id,
    );
    setFocus('');
    setSearch('');
  }
  return (
    <Card
      className='price-board min-w-0 gap-0 p-0 shadow-none'
      data-sales-price-panel=''
    >
      <div className='flex flex-wrap items-center gap-x-5 gap-y-2 border-b px-4 py-3'>
        <h2 className='text-lg font-semibold'>{t(k + 'title')}</h2>
        <label className='flex min-w-0 items-center gap-2 text-sm'>
          <span className='shrink-0'>{t(k + 'product')}</span>
          <select
            aria-label={t(key + 'product')}
            className={nativeSelectClass + ' h-8 min-w-0 max-w-60'}
            value={product.id}
            onChange={(e) => pickProduct(e.target.value)}
          >
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {[p.name, p.code].filter(Boolean).join(' · ')}
              </option>
            ))}
          </select>
        </label>
        <span className='text-xs text-muted-foreground' title={quote?.lastDate}>
          {quoteLabel}
        </span>
        <div
          className='price-switch sm:ml-auto'
          role='group'
          aria-label={t(key + 'interval')}
        >
          {([3, 6, 12] as const).map((n) => (
            <button
              key={n}
              type='button'
              aria-pressed={n === period}
              onClick={() => changePeriod(n)}
            >
              {t('enterprise.charts.months' + n)}
            </button>
          ))}
        </div>
      </div>
      <div className='price-layout'>
        <section className='price-plot min-w-0 p-4'>
          <div className='mb-2 flex flex-wrap items-center justify-between gap-2'>
            <h3 className='text-sm font-semibold'>{t(k + 'trend')}</h3>
            <div
              role='group'
              aria-label={t(k + 'scale')}
              className='price-switch'
            >
              {modes.map((m) => (
                <button
                  key={m}
                  type='button'
                  aria-pressed={m === mode}
                  onClick={() => setScale(m)}
                >
                  {m === 'price' ? unit : t(k + m)}
                </button>
              ))}
            </div>
          </div>
          <SalesPriceTrend
            rows={shown}
            months={months}
            quotes={quotes}
            average={averageReference}
            averageLabel={t(k + 'avgRef')}
            benchmark={benchmark}
            unit={unit}
            colors={colors}
            focus={shown.some((r) => r.id === focus) ? focus : ''}
            mode={mode}
            month={i}
            onMonth={(j) => setPicked(months[j])}
            product={product.name}
          />
        </section>
        <section className='price-picker min-w-0 p-4'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <h3 className='text-sm font-semibold'>
              {t(k + 'projects')}{' '}
              <span className='ml-1 text-xs font-normal text-muted-foreground'>
                {shown.length} / {available.length}
              </span>
            </h3>
            <div className='flex gap-4 text-xs text-muted-foreground'>
              <button
                type='button'
                onClick={() => select(available.map((r) => r.id))}
              >
                {t(k + 'all')}
              </button>
              <button type='button' onClick={() => select([])}>
                {t(k + 'none')}
              </button>
            </div>
          </div>
          {rows.length > 7 && (
            <Input
              className='mt-2 h-8'
              aria-label={t(key + 'search')}
              placeholder={t(key + 'search')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          )}
          <div className='price-choice price-fields text-xs text-muted-foreground'>
            <span>{t(k + 'company')}</span>
            <span>{t(k + 'sales', { month: current.slice(5) })}</span>
            <span>{t(k + 'mom')}</span>
          </div>
          <div className='price-choices'>
            {matches.map((r) => {
              const enabled = available.includes(r),
                checked = shown.includes(r);
              return (
                <label
                  className='price-choice'
                  key={r.id}
                  data-selected={checked}
                  onPointerEnter={() => setFocus(r.id)}
                  onPointerLeave={() => setFocus('')}
                  onFocus={() => setFocus(r.id)}
                  onBlur={() => setFocus('')}
                >
                  <span className='flex min-w-0 items-center gap-2'>
                    <Checkbox
                      aria-label={r.label}
                      checked={checked}
                      disabled={!enabled}
                      onCheckedChange={(value) =>
                        select(
                          value
                            ? [...ids, r.id]
                            : ids.filter((id) => id !== r.id),
                        )
                      }
                    />
                    <PriceKey id={r.style} colors={colors} />
                    <span className='truncate'>
                      <CompanyName caption={r} />
                    </span>
                  </span>
                  <span>{num(r.prices[i])}</span>
                  <span>{signed(monthlyChange(r.prices, i), '%')}</span>
                </label>
              );
            })}
            {!matches.length && (
              <p className='py-4 text-xs text-muted-foreground'>
                {t(key + 'noMatch')}
              </p>
            )}
          </div>
        </section>
      </div>
      <section className='min-w-0 border-t p-4'>
        <div className='mb-2 flex flex-wrap items-center justify-between gap-2'>
          <h3 className='text-sm font-semibold'>
            {t(k + 'details', { month: current })}
          </h3>
          {prices.length > 1 && (
            <span className='text-xs text-muted-foreground'>
              {t(k + 'spread')}{' '}
              <b className='font-semibold text-foreground'>
                {num(prices[0] - prices[prices.length - 1])}
              </b>{' '}
              {unit}
            </span>
          )}
        </div>
        {shown.length ? (
          <div className='price-detail'>
            <div className='price-row price-fields' data-market={hasMarket}>
              <span>{t(k + 'company')}</span>
              <span>
                {t(key + 'metric_price')} ({unit})
              </span>
              <span>{t(k + 'delta')}</span>
              {hasMarket && (
                <>
                  <span>{t(k + 'ratio')}</span>
                  <span>{t(k + 'gap')}</span>
                </>
              )}
              <span>
                {t(k + 'volume', { unit: qtyUnit || t(k + 'piece') })}
              </span>
            </div>
            {selectedRows.map(({ r, price, delta, ratio, gap, quantity }) => (
              <div key={r.id} className='price-row' data-market={hasMarket}>
                <button
                  className='flex min-w-0 items-center gap-2 text-left hover:underline'
                  type='button'
                  aria-label={t(k + 'open', { name: r.label })}
                  onClick={() => open(r.id)}
                >
                  <PriceKey id={r.style} colors={colors} />
                  <span className='truncate'>
                    <CompanyName caption={r} />
                  </span>
                </button>
                <span
                  data-caption={t(key + 'metric_price')}
                  className='font-semibold'
                >
                  {num(price)}
                </span>
                <span data-caption={t(k + 'delta')}>{signed(delta)}</span>
                {hasMarket && (
                  <>
                    <span data-caption={t(k + 'ratio')}>
                      {ratio == null ? '—' : num(ratio) + '%'}
                    </span>
                    <span data-caption={t(k + 'gap')}>{signed(gap)}</span>
                  </>
                )}
                <span data-caption={t(k + 'volume', { unit: qtyUnit })}>
                  {quantity == null
                    ? '—'
                    : quantity.toLocaleString(i18n.language, {
                        maximumFractionDigits: 4,
                      })}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className='py-3 text-sm text-muted-foreground'>
            {t(available.length ? k + 'pick' : key + 'noPrice')}
          </p>
        )}
        <div className='mt-2 space-y-1 text-xs text-muted-foreground'>
          <p>
            {t(key + 'period', { months: period })}{' '}
            {quote?.lastDate &&
              t(key + 'source', {
                symbol: benchmark + ' ' + symbol,
                date: quote.lastDate,
              })}
          </p>
          {model.incompatible > 0 && <p>{t(k + 'unitMismatch')}</p>}
          {shown.some(
            (r) => r.prices.filter((v) => v != null).length === 1,
          ) && <p>{t(key + 'onePoint')}</p>}
        </div>
      </section>
    </Card>
  );
}
