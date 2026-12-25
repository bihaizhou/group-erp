import { memo } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { Search, X } from 'lucide-react';
import { Card } from '#components/ui/card';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { ui } from './hooks.js';
import {
  stockDenied,
  isAlert,
  selectStockProduct,
  scrollToStockSection,
  type useProjectStock,
} from './use-market.js';

import './sales-project-stock.css';

type WarehouseStock = NonNullable<
  ReturnType<typeof useProjectStock>['data']
>[number] & { shortName?: string | null };
type StockEntry = {
  warehouse: WarehouseStock;
  item: WarehouseStock['products'][number];
};
type Axis = { id: string; name: string; full?: string; code?: string };

const stockCompanyLabel = (w: WarehouseStock) =>
  w.shortName?.trim() || w.company;

function stockGrid(
  warehouses: WarehouseStock[],
  byProduct: boolean,
  language: string,
) {
  const { compare } = new Intl.Collator(language, { numeric: true });
  const order = (a: Axis, b: Axis) =>
    compare(a.name, b.name) ||
    compare(a.code || '', b.code || '') ||
    compare(a.id, b.id);
  const companies = new Map<string, Axis>(),
    products = new Map<string, Axis>();
  const cells = new Map<string, Map<string, StockEntry[]>>();
  // Keep every warehouse separate even when a project has several depots for the same SKU.
  for (const warehouse of [...warehouses].sort(order)) {
    const { subjectId, company } = warehouse;
    companies.set(subjectId, {
      id: subjectId,
      name: stockCompanyLabel(warehouse),
      full: company,
    });
    for (const item of warehouse.products) {
      products.set(item.id, item);
      const [row, column] = byProduct
        ? [item.id, subjectId]
        : [subjectId, item.id];
      const line = cells.get(row) ?? new Map<string, StockEntry[]>();
      const entries = line.get(column) ?? [];
      entries.push({ warehouse, item });
      line.set(column, entries);
      cells.set(row, line);
    }
  }
  const projects = Array.from(companies.values()).sort(order);
  const skus = Array.from(products.values()).sort(order);
  return {
    rows: byProduct ? skus : projects,
    columns: byProduct ? projects : skus,
    cells,
  };
}

function AxisLabel({ axis }: { axis: Axis }) {
  return (
    <span title={axis.full && axis.full !== axis.name ? axis.full : undefined}>
      {axis.name}
      {axis.code && axis.code !== axis.name && (
        <small className='ml-1 font-normal text-muted-foreground'>
          {' '}
          {axis.code}
        </small>
      )}
    </span>
  );
}

export const ProjectStockTable = memo(function ProjectStockTable({
  rows = [],
  pending,
  error,
  refetch,
  subjectId,
  selected,
  search,
  setSearch,
}: {
  search: string;
  setSearch: (value: string) => void;
  rows: ReturnType<typeof useProjectStock>['data'];
  pending: boolean;
  error: unknown;
  refetch: ReturnType<typeof useProjectStock>['refetch'];
  subjectId: string;
  selected: string;
}) {
  const { t, i18n } = useTranslation(),
    tr = (k: string) => t(ui('market.' + k));
  const [params, setParams] = useSearchParams();
  if (stockDenied(error)) return null;
  if (pending)
    return (
      <p role='status' className='text-sm text-muted-foreground'>
        {tr('loading')}
      </p>
    );
  if (error)
    return (
      <div
        role='alert'
        className='flex items-center gap-2 text-sm text-destructive'
      >
        {tr('stockUnavailable')}
        <Button size='sm' variant='outline' onClick={() => void refetch()}>
          {tr('retry')}
        </Button>
      </div>
    );
  const only = params.get('pressure') === '1',
    byProduct = params.get('stockBy') === 'product';
  const term = search.trim().toLocaleLowerCase();
  const matches = (rows as WarehouseStock[]).flatMap((w) => {
    const products = w.products.filter((p) =>
      [w.shortName, w.company, w.name, p.code, p.name]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase()
        .includes(term),
    );
    return products.length ? [{ ...w, products }] : [];
  });
  const alerts = matches.filter(isAlert);
  const alertCount = alerts.length;
  const grid = stockGrid(only ? alerts : matches, byProduct, i18n.language);
  const toggle = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    void setParams(next, { replace: true, preventScrollReset: true });
  };
  const number = new Intl.NumberFormat(i18n.language, {
    maximumFractionDigits: 6,
  });
  const fmt = (v: string | number) => number.format(Number(v));
  const open = (companyId: string, warehouseId: string, skuId: string) => {
    const key = warehouseId + ':' + skuId;
    if (companyId === subjectId && key === selected) {
      scrollToStockSection('sales-deal');
      return;
    }
    const next =
      companyId === subjectId
        ? new URLSearchParams(params)
        : new URLSearchParams({ subjectId: companyId });
    if (only) next.set('pressure', '1');
    if (byProduct) next.set('stockBy', 'product');
    selectStockProduct(next, warehouseId, skuId);
    void setParams(next, { preventScrollReset: true, replace: !!selected });
  };
  const renderEntry = ({ warehouse: w, item }: StockEntry) => {
    const key = w.id + ':' + item.id;
    const current = w.subjectId === subjectId && selected === key;
    const status = w.mixed ? 'stockUnknown' : w.warning;
    const percent = w.mixed ? null : w.percent;
    const quantity = fmt(item.quantity) + ' ' + item.unit;
    const space =
      w.mixed || w.remaining == null
        ? ''
        : tr(Number(w.remaining) < 0 ? 'excess' : 'remaining') +
          ' ' +
          fmt(Math.abs(Number(w.remaining))) +
          ' ' +
          w.unit;
    const usage =
      w.mixed || w.used == null
        ? ''
        : tr('warehouseUsage') +
          ' ' +
          fmt(w.used) +
          ' / ' +
          (w.capacity ? fmt(w.capacity) : '—') +
          ' ' +
          w.unit;
    const detail = [
      usage,
      tr(status),
      percent == null ? '' : fmt(percent) + '%',
      space,
    ]
      .filter(Boolean)
      .join(' · ');
    return (
      <Button
        key={key}
        variant='ghost'
        size='sm'
        className='stock-entry'
        data-pressure={status}
        aria-label={[
          stockCompanyLabel(w),
          w.name,
          item.name,
          quantity,
          tr('stockDetails'),
        ].join(' · ')}
        aria-description={detail}
        title={detail}
        aria-pressed={current}
        onClick={() => open(w.subjectId, w.id, item.id)}
      >
        <span className='stock-line'>
          <span className='stock-location'>{w.name}</span>
          {percent != null && isAlert(w) && (
            <span className='stock-warning'>{tr(status)}</span>
          )}
          <strong>{quantity}</strong>
        </span>
        <span className='stock-line'>
          {percent == null ? (
            <span>{tr(status)}</span>
          ) : (
            <>
              <span className='stock-track' aria-hidden>
                <span
                  style={{
                    width: Math.max(0, Math.min(percent, 100)) + '%',
                  }}
                />
              </span>
              <span className='stock-rate'>{fmt(percent)}%</span>
              {!isAlert(w) && <span className='sr-only'>{tr(status)}</span>}
            </>
          )}
          {space && <span className='stock-space'>{space}</span>}
        </span>
      </Button>
    );
  };
  return (
    <Card
      id='sales-stock'
      tabIndex={-1}
      className='min-w-0 scroll-mt-20 gap-3 p-4 outline-none'
    >
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div>
          <div className='flex flex-wrap items-baseline gap-x-3 gap-y-1'>
            <h2 className='board-section text-base'>{tr('stockTitle')}</h2>
            <span className='text-xs text-muted-foreground'>
              {t('dashboard.sales.summary.stockScope', {
                projects: new Set(rows.map((row) => row.subjectId)).size,
                warehouses: rows.length,
              })}
            </span>
          </div>
          <p className='mt-1 text-xs text-muted-foreground'>
            {tr('stockAction')}
          </p>
        </div>
        <div className='flex max-w-full flex-wrap items-center gap-2'>
          <div
            className='board-group-switch'
            role='group'
            aria-label={tr('stockGroup')}
          >
            {[false, true].map((product) => (
              <Button
                key={String(product)}
                variant='ghost'
                size='sm'
                aria-pressed={byProduct === product}
                onClick={() => toggle('stockBy', product ? 'product' : '')}
              >
                {tr(product ? 'stockByProduct' : 'stockByCompany')}
              </Button>
            ))}
          </div>
          {(rows.length > 3 ||
            rows.some((w) => w.products.length > 3) ||
            !!search) && (
            <div
              className={
                'relative max-w-full ' +
                (i18n.language.startsWith('en') ? 'w-80' : 'w-60')
              }
            >
              <Search
                aria-hidden
                className='pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground'
              />
              <Input
                type='search'
                value={search}
                aria-label={tr('stockFind')}
                placeholder={tr('stockFind')}
                className='h-8 pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden'
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <Button
                  size='icon-sm'
                  variant='ghost'
                  className='absolute top-1/2 right-0.5 -translate-y-1/2'
                  aria-label={tr('stockClear')}
                  onClick={() => setSearch('')}
                >
                  <X />
                </Button>
              )}
            </div>
          )}
          {(alertCount > 0 || only) && (
            <Button
              variant={only ? 'secondary' : 'outline'}
              size='sm'
              aria-pressed={only}
              onClick={() => toggle('pressure', only ? '' : '1')}
            >
              {tr(only ? 'all' : 'only')}{' '}
              {!only && (
                <span className='font-semibold text-destructive'>
                  {alertCount}
                </span>
              )}
            </Button>
          )}
        </div>
      </div>
      {grid.rows.length ? (
        <div
          data-keep-grid=''
          className='board-scroll stock-grid'
          data-single={grid.columns.length === 1 || undefined}
        >
          <Table
            aria-label={tr('stockTitle')}
            style={{
              minWidth: `calc(var(--stock-axis) + ${grid.columns.length} * var(--stock-column))`,
            }}
          >
            <TableHeader>
              <TableRow>
                <TableHead scope='col'>
                  {tr(byProduct ? 'stockProduct' : 'stockCompany')}
                </TableHead>
                {grid.columns.map((column) => (
                  <TableHead scope='col' key={column.id}>
                    <AxisLabel axis={column} />
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {grid.rows.map((row) => (
                <TableRow key={row.id}>
                  <TableHead scope='row'>
                    <AxisLabel axis={row} />
                  </TableHead>
                  {grid.columns.map((column) => {
                    const entries = grid.cells.get(row.id)?.get(column.id);
                    return (
                      <TableCell key={column.id}>
                        {entries ? (
                          entries.map(renderEntry)
                        ) : (
                          <span
                            className='block px-3 text-right text-muted-foreground'
                            aria-label={tr('stockAbsent')}
                          >
                            —
                          </span>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p
          role='status'
          className='py-4 text-center text-sm text-muted-foreground'
        >
          {tr(
            !rows.length
              ? 'noStock'
              : only && matches.length > 0 && !alertCount
                ? 'noWarnings'
                : 'stockNoMatch',
          )}
        </p>
      )}
    </Card>
  );
});
