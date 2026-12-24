import { cn } from 'cn';
import { useState } from 'react';
import { createUuid, useApiClient, useSubmission } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, ArrowDown, Plus, X } from 'lucide-react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Checkbox } from '#components/ui/checkbox';
import { nativeSelectClass } from '#components/native-controls';
import { useReadIdentity } from '#hooks/use-read-identity';
import {
  sources,
  defaultMetric,
  prefix,
  type Company,
  type Item,
  type Layout,
  type Metric,
} from './product-model.js';

function move<T>(rows: T[], i: number, d: number) {
  const result = [...rows];
  result.splice(i + d, 0, ...result.splice(i, 1));
  return result;
}
function Actions({
  index,
  total,
  change,
  remove,
}: {
  index: number;
  total: number;
  change: (d: number) => void;
  remove?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className='flex shrink-0 items-center gap-1'>
      <Button
        size='sm'
        variant='ghost'
        type='button'
        aria-label={t(prefix + 'up')}
        disabled={index === 0}
        onClick={() => change(-1)}
      >
        <ArrowUp />
      </Button>
      <Button
        size='sm'
        variant='ghost'
        type='button'
        aria-label={t(prefix + 'down')}
        disabled={index === total - 1}
        onClick={() => change(1)}
      >
        <ArrowDown />
      </Button>
      <Button
        size='sm'
        variant='ghost'
        type='button'
        aria-label={t(prefix + 'remove')}
        disabled={!remove}
        onClick={remove}
      >
        <X />
      </Button>
    </div>
  );
}
function validNames(names: string[]) {
  return (
    names.every((n) => n.trim().length > 0 && n.trim().length <= 48) &&
    new Set(names.map((n) => n.trim())).size === names.length
  );
}
const rowKeys = (layout: Layout) => ({
  categories: layout.categories.map(() => createUuid()),
  metrics: layout.metrics.map(() => createUuid()),
});
function reconcileKeys<T>(previous: T[], next: T[], keys: string[]) {
  return next.map((value, index) => {
    const old = previous.indexOf(value);
    if (old >= 0) return keys[old];
    return previous.length === next.length ? keys[index] : createUuid();
  });
}
export function ProductEditor({
  co,
  initial,
  automatic,
  onClose,
}: {
  co: Company;
  initial: Layout;
  automatic: Layout;
  onClose: (saved: boolean) => void;
}) {
  const { t } = useTranslation(),
    api = useApiClient(),
    cache = useQueryClient(),
    { identity } = useReadIdentity();
  const tr = (key: string) => t(prefix + key);
  const [draft, setDraft] = useState(initial);
  const [keys, setKeys] = useState(() => rowKeys(initial));
  const [reset, setReset] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const { products, categories, metrics } = draft;
  const submission = useSubmission({
    scope: identity.join('/') + '/product-board/' + co.id,
  });
  const catalog = useQuery({
    queryKey: ['product-catalog', co.id, identity],
    retry: false,
    queryFn: ({ signal }) =>
      api.request<{ data: { items: Item[] } }>({
        path: 'operations/product-board/catalog',
        query: { subjectId: co.id },
        signal,
      }),
  });
  const items = catalog.data?.data.items ?? [];
  const byId = new Map(items.map((p) => [p.id, p]));
  const available = items.filter(
    (p) =>
      !products.some((r) => r.id === p.id) &&
      (p.code + ' ' + p.name)
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase()),
  );
  const patch = (part: Partial<Layout>) => {
    // Preserve focus when a row is renamed, and keep its controls together when moved.
    const next = { ...draft, ...part };
    setKeys({
      categories: reconcileKeys(categories, next.categories, keys.categories),
      metrics: reconcileKeys(metrics, next.metrics, keys.metrics),
    });
    setDraft(next);
    setReset(false);
    setError('');
  };
  const metric = (i: number, change: Partial<Metric>) =>
    patch({
      metrics: metrics.map((m, n) => (i === n ? { ...m, ...change } : m)),
    });
  const valid =
    validNames(categories) &&
    validNames(metrics.map((m) => m.name)) &&
    products.some((p) => p.visible) &&
    metrics.some((m) => m.visible) &&
    products.every((p) => byId.has(p.id) && categories.includes(p.category)) &&
    metrics.every(
      (m) =>
        Number.isFinite(m.factor) &&
        Math.abs(m.factor) <= 1000000 &&
        Number.isInteger(m.digits) &&
        m.digits >= 0 &&
        m.digits <= 6,
    );
  const save = async () => {
    if (!reset && !valid) {
      setError('invalid');
      return;
    }
    try {
      await submission.run(
        { subjectId: co.id, version: co.version, layout: reset ? null : draft },
        (key, signal, json) =>
          api.request({
            path: 'operations/product-board',
            method: 'PUT',
            headers: { 'Idempotency-Key': key },
            json,
            signal,
          }),
      );
    } catch {
      setError('saveError');
      return;
    }
    await Promise.all([
      cache.invalidateQueries({ queryKey: ['product-board'] }),
      cache.invalidateQueries({ queryKey: ['moduleDashboard', 'sales'] }),
    ]);
    onClose(true);
  };
  return (
    <form
      className='space-y-4'
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className='text-sm text-muted-foreground'>{tr('description')}</p>
      <fieldset className='min-w-0 space-y-4' disabled={submission.submitting}>
        <section className='space-y-2'>
          <h4 className='text-sm font-semibold'>{tr('categories')}</h4>
          <p className='text-xs text-muted-foreground'>{tr('categoryHint')}</p>
          <div className='flex flex-wrap gap-2'>
            {categories.map((name, i) => (
              <div
                key={keys.categories[i]}
                className='flex max-w-full items-center rounded-md border p-1'
              >
                <Input
                  className='w-32'
                  value={name}
                  maxLength={48}
                  aria-label={tr('category') + ' ' + (i + 1)}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (categories.some((c, n) => n !== i && c === next))
                      return;
                    patch({
                      categories: categories.map((c, n) =>
                        n === i ? next : c,
                      ),
                      products: products.map((p) =>
                        p.category === name ? { ...p, category: next } : p,
                      ),
                    });
                  }}
                />
                <Actions
                  index={i}
                  total={categories.length}
                  change={(d) => patch({ categories: move(categories, i, d) })}
                  remove={
                    categories.length > 1 &&
                    !products.some((p) => p.category === name)
                      ? () =>
                          patch({
                            categories: categories.filter((_, n) => n !== i),
                          })
                      : undefined
                  }
                />
              </div>
            ))}
            <Button
              type='button'
              variant='outline'
              disabled={categories.includes('') || categories.length >= 80}
              onClick={() => patch({ categories: [...categories, ''] })}
            >
              <Plus />
              {tr('categoryAdd')}
            </Button>
          </div>
        </section>
        <section className='space-y-2'>
          <h4 className='text-sm font-semibold'>{tr('products')}</h4>
          {catalog.isError ? (
            <Button
              type='button'
              variant='outline'
              onClick={() => void catalog.refetch()}
            >
              {t('operations.retry')}
            </Button>
          ) : null}
          <div className='flex flex-wrap gap-2'>
            <Input
              aria-label={tr('search')}
              placeholder={tr('search')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className='sm:max-w-60'
            />
            <select
              className={nativeSelectClass + ' max-w-full sm:w-auto'}
              aria-label={tr('addProduct')}
              value=''
              disabled={products.length >= 500 || !available.length}
              onChange={(e) => {
                patch({
                  products: [
                    ...products,
                    {
                      id: e.target.value,
                      category: categories[0],
                      visible: true,
                    },
                  ],
                });
                setSearch('');
              }}
            >
              <option value=''>
                {catalog.isPending
                  ? tr('loading')
                  : available.length
                    ? tr('addProduct')
                    : tr('noItem')}
              </option>
              {available.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.code}
                </option>
              ))}
            </select>
          </div>
          <div className='max-h-80 divide-y overflow-auto rounded-md border'>
            {products.map((p, i) => (
              <div
                key={p.id}
                className='flex flex-wrap items-center gap-2 p-2 text-sm'
              >
                <label className='flex min-w-36 flex-1 items-center gap-2'>
                  <Checkbox
                    checked={p.visible}
                    onCheckedChange={(v) =>
                      patch({
                        products: products.map((x) =>
                          p === x ? { ...x, visible: !!v } : x,
                        ),
                      })
                    }
                  />
                  {byId.get(p.id)?.name ??
                    (catalog.isPending ? '…' : tr('inactive'))}
                  <span className='text-xs text-muted-foreground'>
                    {byId.get(p.id)?.code}
                  </span>
                </label>
                <select
                  className={cn(nativeSelectClass, 'w-36')}
                  value={p.category}
                  aria-label={tr('category') + ' ' + byId.get(p.id)?.name}
                  onChange={(e) =>
                    patch({
                      products: products.map((x) =>
                        p === x ? { ...x, category: e.target.value } : x,
                      ),
                    })
                  }
                >
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <Actions
                  index={i}
                  total={products.length}
                  change={(d) => patch({ products: move(products, i, d) })}
                  remove={() =>
                    patch({ products: products.filter((x) => x !== p) })
                  }
                />
              </div>
            ))}
          </div>
        </section>
        <section className='space-y-2'>
          <h4 className='text-sm font-semibold'>{tr('metrics')}</h4>
          <p className='text-xs text-muted-foreground'>{tr('metricHint')}</p>
          <div className='max-h-96 overflow-auto rounded-md border'>
            <table className='w-full whitespace-nowrap text-left text-sm'>
              <thead className='sticky top-0 z-10 bg-muted'>
                <tr>
                  {[
                    'visible',
                    'name',
                    'left',
                    'op',
                    'right',
                    'factor',
                    'unit',
                    'digits',
                  ].map((k) => (
                    <th className='p-2 font-medium' key={k}>
                      {tr(k)}
                    </th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {metrics.map((m, i) => {
                  const select = (key: 'left' | 'right') => (
                    <select
                      className={cn(nativeSelectClass, 'min-w-28')}
                      aria-label={tr(key) + ' ' + (i + 1)}
                      disabled={key === 'right' && m.op === 'value'}
                      value={m[key]}
                      onChange={(e) => metric(i, { [key]: e.target.value })}
                    >
                      {sources.map((k) => (
                        <option key={k} value={k}>
                          {tr(k)}
                        </option>
                      ))}
                    </select>
                  );
                  return (
                    <tr className='border-t [&>td]:p-1.5' key={keys.metrics[i]}>
                      <td>
                        <Checkbox
                          aria-label={tr('visible') + m.name}
                          checked={m.visible}
                          onCheckedChange={(v) => metric(i, { visible: !!v })}
                        />
                      </td>
                      <td>
                        <Input
                          className='min-w-32'
                          value={m.name}
                          maxLength={48}
                          aria-label={tr('name') + ' ' + (i + 1)}
                          onChange={(e) => metric(i, { name: e.target.value })}
                        />
                      </td>
                      <td>{select('left')}</td>
                      <td>
                        <select
                          className={cn(nativeSelectClass, 'min-w-20')}
                          aria-label={tr('op') + ' ' + (i + 1)}
                          value={m.op}
                          onChange={(e) =>
                            metric(i, { op: e.target.value as Metric['op'] })
                          }
                        >
                          {['value', '+', '-', '*', '/'].map((k) => (
                            <option key={k} value={k}>
                              {k === 'value' ? tr('value') : k}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>{select('right')}</td>
                      <td>
                        <Input
                          className='w-24'
                          type='number'
                          step='any'
                          required
                          aria-label={tr('factor') + ' ' + (i + 1)}
                          value={Number.isFinite(m.factor) ? m.factor : ''}
                          onChange={(e) =>
                            metric(i, { factor: e.target.valueAsNumber })
                          }
                        />
                      </td>
                      <td>
                        <Input
                          className='w-20'
                          value={m.unit}
                          placeholder={m.op === 'value' ? tr('unitAuto') : ''}
                          maxLength={16}
                          aria-label={tr('unit') + ' ' + (i + 1)}
                          onChange={(e) => metric(i, { unit: e.target.value })}
                        />
                      </td>
                      <td>
                        <Input
                          className='w-16'
                          type='number'
                          required
                          min={0}
                          max={6}
                          aria-label={tr('digits') + ' ' + (i + 1)}
                          value={Number.isFinite(m.digits) ? m.digits : ''}
                          onChange={(e) =>
                            metric(i, { digits: e.target.valueAsNumber })
                          }
                        />
                      </td>
                      <td>
                        <Actions
                          index={i}
                          total={metrics.length}
                          change={(d) =>
                            patch({ metrics: move(metrics, i, d) })
                          }
                          remove={() =>
                            patch({ metrics: metrics.filter((x) => x !== m) })
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Button
            variant='outline'
            size='sm'
            type='button'
            disabled={metrics.length >= 40}
            onClick={() =>
              patch({ metrics: [...metrics, defaultMetric('output', '')] })
            }
          >
            <Plus />
            {tr('addMetric')}
          </Button>
        </section>
        {reset && <p className='text-sm'>{tr('resetHint')}</p>}
        {error && (
          <p role='alert' className='text-sm text-destructive'>
            {tr(error)}
          </p>
        )}
        <div className='flex flex-wrap items-center justify-end gap-2'>
          <Button
            type='button'
            className='mr-auto'
            variant='ghost'
            onClick={() => {
              setReset(true);
              setKeys(rowKeys(automatic));
              setDraft(automatic);
              setError('');
            }}
          >
            {tr('reset')}
          </Button>
          <Button
            type='button'
            variant='outline'
            onClick={() => onClose(false)}
          >
            {tr('cancel')}
          </Button>
          <Button
            type='submit'
            disabled={catalog.isPending || submission.submitting}
          >
            {tr('save')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
