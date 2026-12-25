import { useProjectNames } from '../../company/company-labels.js';
import { CompanyName } from '../../company/company-names.js';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight } from 'lucide-react';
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
import { DashboardViewAll } from '#components/module-dashboard/index';
import type {
  Horizon,
  PerformanceReport,
  ProjectPerformance,
} from '../../../shared/operations.js';
import type { OperationsOverview } from './model.js';
import { useProductSnapshot } from './use-product-snapshot.js';
import {
  changesFor,
  productsFor,
  priorMonth,
  ratio,
  summarize,
  valuation,
  type Contribution,
  type Totals,
} from './performance-model.js';
import './performance.css';

type Numeric = number | null | undefined;
type View = 'production' | 'sales' | 'cost';
function useFormat() {
  const { t, i18n } = useTranslation();
  const n = (value: Numeric, digits = 2) =>
    value == null
      ? '—'
      : value.toLocaleString(i18n.language, { maximumFractionDigits: digits });
  const pct = (value: Numeric) => (value == null ? '—' : n(value) + '%');
  const label = (key: string, options: Record<string, unknown> = {}) =>
    t('operations.insights.' + key, options);
  return { n, pct, label, t };
}
function Panel({
  title,
  hint,
  action,
  children,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className='ops-panel'>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2'>
        <div className='min-w-0 space-y-1'>
          <CardTitle>{title}</CardTitle>
          {hint && <CardDescription>{hint}</CardDescription>}
        </div>
        {action}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Bar({ value, mark }: { value: number; mark?: number }) {
  return (
    <div className='ops-bar' aria-hidden>
      <span style={{ width: Math.max(0, Math.min(100, value)) + '%' }} />
      {mark != null && <i style={{ left: mark + '%' }} />}
    </div>
  );
}
type Cell = {
  label: string;
  value: Numeric;
  unit: string;
  note: string;
  view?: View;
  alert?: boolean;
};
function Indicators({
  items,
  onView,
}: {
  items: Cell[];
  onView?: (v: View) => void;
}) {
  const { n } = useFormat();
  return (
    <div className='ops-kpis' data-operations-summary={onView ? '' : undefined}>
      {items.map((item) => {
        const body = (
          <>
            <span>{item.label}</span>
            <strong data-alert={item.alert || undefined}>
              {n(item.value)} {item.value != null && <small>{item.unit}</small>}
            </strong>
            <span>{item.note}</span>
          </>
        );
        const target = item.view;
        return target && onView ? (
          <Button
            variant='ghost'
            className='h-auto items-start justify-start rounded-none whitespace-normal'
            key={item.label}
            type='button'
            onClick={() => onView(target)}
          >
            {body}
          </Button>
        ) : (
          <div key={item.label}>{body}</div>
        );
      })}
    </div>
  );
}

export function KeyFigures({
  totals: s,
  products,
  canValue,
  onView,
}: {
  totals: Totals;
  products: Contribution[];
  canValue: boolean;
  onView: (v: View) => void;
}) {
  const { n, label: l, t } = useFormat();
  const unit = l('unit'),
    ton = t('operations.unitTon');
  const change = (value: Numeric, before: Numeric, empty: string) => {
    if (value == null) return empty;
    if (before == null) return l('day');
    const diff = value - before;
    return l('prior', { delta: (diff > 0 ? '+' : '') + n(diff) + ' ' + ton });
  };
  const { day: d, period: m, previous: p, ledger } = s;
  const v = valuation(products, m.processed);
  const coverage = new Set(products.map((p) => p.project));
  const missingOutput = s.producing.filter((id) => !coverage.has(id)).length;
  const items: Cell[] = [
    {
      label: l('dailyIntake'),
      value: d.intake,
      unit: ton,
      note: change(d.intake, p.intake, l('noScale')),
      view: 'production',
    },
    {
      label: l('processed'),
      value: d.processed,
      alert: s.count < s.total,
      unit: ton,
      note:
        s.total > 1
          ? l('dayCount', { n: s.count, total: s.total })
          : change(d.processed, p.processed, l('noReport')),
      view: 'production',
    },
  ];
  items.push({
    label: l('monthlyTons'),
    value: m.processed,
    unit: ton,
    note:
      m.intake == null
        ? l('noScale')
        : l('intake') + ' ' + n(m.intake) + ' ' + ton,
    view: 'production',
  });
  const useProductValue = canValue && !missingOutput && v.perTon != null;
  if (canValue || ledger?.unitRevenue != null)
    items.push({
      label: l('value'),
      value: useProductValue ? v.perTon : (ledger?.unitRevenue ?? null),
      unit,
      note:
        useProductValue || ledger?.unitRevenue != null
          ? l('month') + ' · ' + l('estimate')
          : missingOutput
            ? l('missingOutput', { n: missingOutput })
            : v.missing
              ? l('unpriced', { n: v.missing })
              : l('month') + ' · ' + l('estimate'),
      view: canValue ? 'sales' : 'cost',
    });
  if (ledger)
    items.push(
      {
        label: l('monthlyShipments'),
        value: ledger.shipments,
        unit: l('money'),
        note: l('receipt') + ' ' + n(ledger.paid) + ' ' + l('money'),
        view: 'cost',
      },
      {
        label: l('margin'),
        value: ledger.margin,
        alert: ledger.margin != null && ledger.margin < 0,
        unit,
        note: l('month') + ' · ' + l('estimate'),
        view: 'cost',
      },
    );
  return <Indicators items={items} onView={onView} />;
}

export function Pace({ totals: s, to }: { totals: Totals; to?: string }) {
  const { n, pct, label: l, t } = useFormat();
  const delta = s.completion == null ? null : s.completion - s.pace;
  const tons = (value: Numeric) =>
    value != null ? n(value) + ' ' + t('operations.unitTon') : '—';
  return (
    <div className='space-y-3 border-b pb-4' data-month-progress=''>
      <div className='flex items-center justify-between gap-2'>
        <h3 className='text-base font-semibold'>{l('target')}</h3>
        {to && <DashboardViewAll to={to}>{l('targetLink')}</DashboardViewAll>}
      </div>
      <div className='ops-pace'>
        <div>
          <strong>{pct(s.completion)}</strong>
          <span>
            {tons(s.period.processed)} / {tons(s.target)}
          </span>
        </div>
        {s.target != null && s.completion != null ? (
          <>
            <Bar value={s.completion} mark={s.pace} />
            <div>
              <span>
                {l('schedule')} {pct(s.pace)}
              </span>
              {delta != null && (
                <span className={delta < 0 ? 'ops-alert' : ''}>
                  {Math.abs(delta) < 0.005
                    ? l('onTime')
                    : l(delta > 0 ? 'ahead' : 'behind', {
                        points: n(Math.abs(delta)),
                      })}
                </span>
              )}
            </div>
            <div>
              <span>{l('gap')}</span>
              <b>{tons(s.gap)}</b>
            </div>
            {s.gap === 0 ? (
              <p>{l('reached')}</p>
            ) : s.remaining ? (
              <div>
                <span>{l('required', { days: s.remaining })}</span>
                <b>{tons(s.required)}</b>
              </div>
            ) : (
              <p>{l('ended')}</p>
            )}
          </>
        ) : (
          <p>
            {s.target != null
              ? l('noReport')
              : s.goalCount
                ? l('targetMissing', { n: s.goalCount, total: s.total })
                : l('unset')}
          </p>
        )}
      </div>
    </div>
  );
}

type MatrixProps = {
  report: PerformanceReport;
  products: Contribution[];
  canValue: boolean;
  onSelect: (id: string) => void;
  mode?: 'overview' | 'production' | 'compare' | 'cost';
  onHorizon?: (value: Horizon) => void;
  current?: string;
  picked: string[];
  setPicked: (ids: string[]) => void;
};
type Column = {
  key: string;
  label: string;
  get: (s: Totals, p: ProjectPerformance) => Numeric;
  percent?: boolean;
};
export function Matrix({
  report,
  products,
  canValue,
  onSelect,
  mode = 'overview',
  onHorizon,
  current,
  picked,
  setPicked,
}: MatrixProps) {
  const names = useProjectNames();
  const { n, pct, t, label: l } = useFormat();
  const { projects, date, access, horizon } = report;
  const [sort, setSort] = useState({ key: '', desc: true });
  const month = horizon === 'month';
  const compare = mode === 'compare',
    cost = mode === 'cost',
    overview = mode === 'overview';
  const columns: Column[] = [];
  const add = (
    key: string,
    get: Column['get'],
    percent = false,
    label = l(key),
  ) => columns.push({ key, label, get, percent });
  const hasSlagStock = projects.some((p) => p.slagStock != null);
  if (overview) add('processed', (s) => s.day.processed);
  if (!cost)
    add(
      'intakeTons',
      (s) => s.period.intake,
      false,
      l(overview ? 'monthIntake' : 'intakeTons'),
    );
  if (!cost) add(overview ? 'mt' : 'tons', (s) => s.period.processed);
  if (!cost && hasSlagStock)
    add('slagStock', (_s, p) => p.slagStock, false, l('charts.slagStockTons'));
  if (access.targets && month && !cost)
    add('achievement', (s) => s.completion, true);
  if (!cost && !overview) {
    add('sand', (s) => s.period.sand);
  }
  if (access.shifts && !cost && !overview) {
    add('hourly', (s) => s.period.hourly);
    add('stopped', (s) => s.period.stopped);
  }
  if (canValue && month && mode !== 'production')
    add(
      'value',
      (s, p) =>
        valuation(
          products.filter((v) => v.project === p.id),
          s.period.processed,
        ).perTon,
    );
  if (access.ledger && mode !== 'production') {
    if (!overview) add('shipped', (s) => s.ledger?.shipments);
    if (cost) {
      add('revenue', (s) => s.ledger?.revenue);
      add('costs', (s) => s.ledger?.cost);
      add('basis', (s) => s.ledger?.base);
      add('balance', (s) => s.ledger && s.ledger.revenue - s.ledger.cost);
    }
    add('tonExpense', (s) => s.ledger?.unitCost, false, l('charts.tonExpense'));
    add('margin', (s) => s.ledger?.margin, false, l('charts.tonProfit'));
  }
  const active = columns.find((c) => c.key === sort.key);
  const [focus, setFocus] = useState<'all' | 'behind' | 'missing'>('all');
  const candidates = projects
    .filter((p) => !compare || !picked.length || picked.includes(p.id))
    .map((p) => ({ p, s: summarize([p], date, horizon) }));
  const behind =
    overview && access.targets && month
      ? candidates.filter(
          ({ s }) => s.completion != null && s.completion < s.pace,
        )
      : [];
  const missing = overview
    ? candidates.filter(({ s }) => s.day.processed == null)
    : [];
  const groups = { all: candidates, behind, missing };
  const activeGroup = groups[focus].length ? focus : 'all';
  const rows = groups[activeGroup];
  const exceptions = overview && (behind.length > 0 || missing.length > 0) && (
    <div
      role='group'
      aria-label={l('filterProjects')}
      className='flex flex-wrap items-center gap-1'
    >
      {(['all', 'behind', 'missing'] as const).map(
        (key) =>
          groups[key].length > 0 && (
            <Button
              key={key}
              size='sm'
              type='button'
              variant={activeGroup === key ? 'secondary' : 'ghost'}
              aria-pressed={activeGroup === key}
              onClick={() => setFocus(key)}
            >
              {l('filter_' + key)}{' '}
              <span
                className={
                  key === 'all' ? 'text-muted-foreground' : 'ops-alert'
                }
              >
                {groups[key].length}
              </span>
            </Button>
          ),
      )}
    </div>
  );
  // Surface current activity first, preserving directory order within
  // each group. A reported zero is still a report.
  const priority = (s: Totals) => {
    if (overview && s.day.processed != null) return 0;
    if (s.period.processed != null || s.period.intake != null) return 1;
    if (s.ledger && (s.ledger.revenue || s.ledger.cost)) return 2;
    return 3;
  };
  if (!active) rows.sort((a, b) => priority(a.s) - priority(b.s));
  else
    rows.sort((a, b) => {
      const av = active.get(a.s, a.p),
        bv = active.get(b.s, b.p);
      if (av == null || bv == null)
        return av == null ? (bv == null ? 0 : 1) : -1;
      return sort.desc ? bv - av : av - bv;
    });
  const controls = onHorizon && (
    <div className='flex flex-wrap gap-1'>
      {(['day', 'month', 'year'] as const).map((h) => (
        <Button
          type='button'
          size='sm'
          key={h}
          variant={h === horizon ? 'secondary' : 'ghost'}
          aria-pressed={h === horizon}
          onClick={() => onHorizon(h)}
        >
          {l(h)}
        </Button>
      ))}
    </div>
  );
  return (
    <Panel
      title={l(
        overview ? 'overview' : mode === 'production' ? 'prodDetail' : 'detail',
      )}
      hint={l(
        overview
          ? 'hint'
          : mode === 'production'
            ? 'runtimeHint'
            : 'matrixNote',
      )}
      action={overview ? exceptions : controls}
    >
      {compare && projects.length > 1 && (
        <div className='ops-pick' role='group' aria-label={l('pick')}>
          <Button
            size='sm'
            variant={!picked.length ? 'secondary' : 'ghost'}
            aria-pressed={!picked.length}
            onClick={() => setPicked([])}
          >
            {l('all')}
          </Button>
          {projects.map((p) => (
            <Button
              size='sm'
              variant={picked.includes(p.id) ? 'secondary' : 'outline'}
              aria-pressed={picked.includes(p.id)}
              key={p.id}
              onClick={() =>
                setPicked(
                  picked.includes(p.id)
                    ? picked.filter((id) => id !== p.id)
                    : [...picked, p.id],
                )
              }
            >
              <CompanyName
                caption={names.get(p.id)}
                fallback={p.name || p.code}
              />
            </Button>
          ))}
        </div>
      )}
      <div data-keep-grid='' className='ops-table board-scroll'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('operations.board.company')}</TableHead>
              {columns.map((c) => {
                const Icon =
                  c === active
                    ? sort.desc
                      ? ArrowDown
                      : ArrowUp
                    : ArrowUpDown;
                return (
                  <TableHead
                    key={c.key}
                    aria-sort={
                      c === active
                        ? sort.desc
                          ? 'descending'
                          : 'ascending'
                        : 'none'
                    }
                  >
                    <button
                      type='button'
                      onClick={() =>
                        setSort({
                          key: c.key,
                          desc: c !== active || !sort.desc,
                        })
                      }
                    >
                      {c.label}
                      <Icon aria-hidden />
                    </button>
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ p, s }) => (
              <TableRow key={p.id}>
                <TableCell>
                  <button
                    type='button'
                    className='ops-drill'
                    aria-current={current === p.id ? 'true' : undefined}
                    onClick={() => onSelect(p.id)}
                  >
                    <CompanyName
                      caption={names.get(p.id)}
                      fallback={p.name || p.code}
                    />
                    <ChevronRight aria-hidden />
                  </button>
                </TableCell>
                {columns.map((c) => {
                  const value = c.get(s, p);
                  const warn =
                    value != null &&
                    ((c.key === 'achievement' && value < s.pace) ||
                      (c.key === 'margin' && value < 0));
                  return (
                    <TableCell key={c.key} className={warn ? 'ops-alert' : ''}>
                      {c.key === 'achievement' && value != null && overview ? (
                        <div className='ops-achievement'>
                          <span>{pct(value)}</span>
                          <Bar value={value} mark={s.pace} />
                        </div>
                      ) : c.percent ? (
                        pct(value)
                      ) : (
                        n(value)
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {!rows.length && (
        <p className='ops-note'>{t('operations.noCompanies')}</p>
      )}
      {overview && (
        <p className='ops-note'>
          {access.targets && month && <>{l('paceMarker')} </>}
          {l('matrixUnits')}
        </p>
      )}
    </Panel>
  );
}

export function ShiftPanel({
  project,
  data,
  to,
}: {
  project: ProjectPerformance;
  data: OperationsOverview;
  to: string;
}) {
  const { n, t, label: l } = useFormat();
  const name = (id: string) =>
    data.units.find((u) => u.unitId === id)?.unitName || l('unitFallback');
  const lines = [...project.shifts].sort(
    (a, b) =>
      name(a.unitId).localeCompare(name(b.unitId)) ||
      a.shift.localeCompare(b.shift),
  );
  return (
    <Panel
      title={l('shiftTitle')}
      hint={l('shiftHint')}
      action={
        <DashboardViewAll to={to}>
          {t('operations.viewShiftReports')}
        </DashboardViewAll>
      }
    >
      {lines.length ? (
        <div data-keep-grid='' className='ops-table board-scroll'>
          <Table>
            <TableHeader>
              <TableRow>
                {[
                  t('operations.unit'),
                  t('production.shift'),
                  l('tons'),
                  l('sand'),
                  l('hourly'),
                  l('stopped'),
                ].map((k) => (
                  <TableHead key={k}>{k}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((r) => (
                <TableRow key={r.unitId + r.shift}>
                  <TableCell>{name(r.unitId)}</TableCell>
                  <TableCell>
                    {t('production.shifts.' + r.shift)}
                    {r.drafts > 0 && (
                      <small className='ops-alert block'>
                        {l('draft', { n: r.drafts })}
                      </small>
                    )}
                  </TableCell>
                  {r.reports ? (
                    <>
                      <TableCell>{n(r.processed)}</TableCell>
                      <TableCell>{n(r.sand)}</TableCell>
                      <TableCell>
                        {n(ratio(r.processed, r.runtime, 60))}
                      </TableCell>
                      <TableCell>{n(r.stopped)}</TableCell>
                    </>
                  ) : (
                    <TableCell colSpan={4}>{l('noReport')}</TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p className='ops-note'>{t('operations.emptyUnits')}</p>
      )}
    </Panel>
  );
}

export function ProductMix({
  products,
  report,
  open,
  stock,
}: {
  products: Contribution[];
  report: PerformanceReport;
  open?: () => void;
  stock: boolean;
}) {
  const names = useProjectNames();
  const { n, pct, t, label: l } = useFormat();
  const { priced, missing } = valuation(products, null);
  const [expanded, setExpanded] = useState(false);
  const group = report.projects.length > 1;
  return (
    <Panel
      title={l('contribution')}
      hint={l('valueHint')}
      action={
        open && (
          <Button variant='ghost' size='sm' onClick={open}>
            {l('productLink')}
            <ChevronRight aria-hidden />
          </Button>
        )
      }
    >
      {products.length ? (
        <div data-keep-grid='' className='ops-table board-scroll'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('operations.board.product')}</TableHead>
                {group && (
                  <TableHead>{t('operations.board.company')}</TableHead>
                )}
                <TableHead>{t('operations.board.output')}</TableHead>
                <TableHead>{t('operations.board.price')}</TableHead>
                <TableHead>{l('valueLabel')}</TableHead>
                <TableHead>{l('share')}</TableHead>
                {!open && <TableHead>{l('sellRatio')}</TableHead>}
                {stock && <TableHead>{t('operations.board.stock')}</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {products.slice(0, open ? 5 : undefined).map((p) => {
                const share = ratio(p.value, priced, 100);
                const project = report.projects.find((c) => c.id === p.project);
                return (
                  <TableRow key={p.project + '/' + p.id}>
                    <TableCell>{p.name}</TableCell>
                    {group && (
                      <TableCell>
                        <CompanyName
                          caption={names.get(p.project)}
                          fallback={project?.name || project?.code}
                        />
                      </TableCell>
                    )}
                    <TableCell>
                      {n(p.output, 3)} {p.unit}
                    </TableCell>
                    <TableCell>{n(p.price)}</TableCell>
                    <TableCell>{n(p.value)}</TableCell>
                    <TableCell>
                      <div className='ops-share'>
                        {share != null && <Bar value={share} />}
                        {pct(share)}
                      </div>
                    </TableCell>
                    {!open && (
                      <TableCell>{pct(ratio(p.qty, p.output, 100))}</TableCell>
                    )}
                    {stock && (
                      <TableCell>
                        {n(p.stock, 3)} {p.stock != null && p.unit}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p className='ops-note'>{l('noProducts')}</p>
      )}
      <p className='ops-note'>
        {missing > 0 && l('unpriced', { n: missing }) + ' · '}
        {l('unitHint')}
      </p>
      {!open && products.length > 0 && (
        <div className='mt-3'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {l('drivers')}
            <ChevronRight className={expanded ? 'rotate-90' : ''} aria-hidden />
          </Button>
          {expanded && <Changes products={products} report={report} />}
        </div>
      )}
    </Panel>
  );
}

export function LedgerPanel({ totals: s, to }: { totals: Totals; to: string }) {
  const { n, label: l, t } = useFormat();
  const a = s.ledger;
  if (!a) return null;
  const rows: [string, number, boolean?][] = [
    ['shipped', a.shipments],
    ['disposal', a.disposal],
    ['manualIn', a.revenue - a.shipments - a.disposal],
    ['revenue', a.revenue, true],
    ['raw', a.purchases],
    ['otherOut', a.cost - a.purchases],
    ['costs', a.cost, true],
    ['balance', a.revenue - a.cost, true],
  ];
  return (
    <>
      <Indicators
        items={[
          {
            label: l('revenue'),
            value: a.revenue,
            unit: l('money'),
            note: l('perTon') + ' ' + n(a.unitRevenue),
          },
          {
            label: l('costs'),
            value: a.cost,
            unit: l('money'),
            note: l('perTon') + ' ' + n(a.unitCost),
          },
          {
            label: l('margin'),
            value: a.margin,
            unit: l('unit'),
            note: l('estimate'),
          },
          {
            label: l('receipt'),
            value: a.paid,
            unit: l('money'),
            note: l('cash'),
          },
        ]}
      />
      <Panel
        title={l('month') + ' · ' + l('ledgerTitle')}
        hint={l('ledgerHint')}
        action={<DashboardViewAll to={to}>{l('financeLink')}</DashboardViewAll>}
      >
        {s.period.pending > 0 && (
          <p className='ops-alert mb-3 text-sm'>
            {l('pending', { n: s.period.pending })}
          </p>
        )}
        <div data-keep-grid='' className='ops-table board-scroll'>
          <Table>
            <TableHeader>
              <TableRow>
                {['item', 'amount', 'perTon'].map((k) => (
                  <TableHead key={k}>{l(k)}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(([key, value, bold]) => (
                <TableRow key={key} className={bold ? 'font-semibold' : ''}>
                  <TableCell>{l(key)}</TableCell>
                  <TableCell>{n(value)}</TableCell>
                  <TableCell>{n(ratio(value, a.base))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className='ops-note'>
          {l('basis')} {n(a.base)} {t('operations.unitTon')} · {l('basisHint')}{' '}
          {l('recognition')}
        </p>
      </Panel>
    </>
  );
}

export function IssueList({
  entries,
}: {
  entries: {
    title: string;
    id: string;
    dueAt: string;
    ownerName: string;
    to: string;
    companyId?: string | null;
  }[];
}) {
  const names = useProjectNames();
  const { label: l } = useFormat();
  return entries.length ? (
    <div className='ops-issues'>
      <b>{l('due')}</b>
      {entries.map((e) => (
        <Link key={e.id} to={e.to}>
          <span>{e.title}</span>
          <small>
            {e.companyId && names.has(e.companyId) && (
              <>
                <CompanyName caption={names.get(e.companyId)} />
                {(e.ownerName || e.dueAt) && ' · '}
              </>
            )}
            {[e.ownerName, e.dueAt?.slice(0, 10)].filter(Boolean).join(' · ')}
          </small>
        </Link>
      ))}
    </div>
  ) : null;
}

function Changes({
  products,
  report,
}: {
  products: Contribution[];
  report: PerformanceReport;
}) {
  const names = useProjectNames();
  const { label: l, n, t } = useFormat();
  const until = priorMonth(report.date);
  const prior = useProductSnapshot(until);
  if (prior.failed || prior.sales.isError)
    return (
      <p role='alert' className='ops-note'>
        {t('operations.board.salesFailed')}
      </p>
    );
  if (prior.pending || prior.sales.isFetching)
    return (
      <p role='status' className='ops-note'>
        {t('operations.loading')}
      </p>
    );
  const rows = changesFor(products, productsFor(prior, report.projects));
  const signed = (v: number) => (v >= 0.005 ? '+' : '') + n(v);
  return (
    <>
      <p className='ops-note mb-3'>
        {l('matched', {
          until,
          date: report.date,
          n: rows.length,
          total: products.length,
        })}
      </p>
      {rows.length > 0 && (
        <div data-keep-grid='' className='ops-table board-scroll'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('operations.board.product')}</TableHead>
                <TableHead>{t('operations.board.company')}</TableHead>
                <TableHead>{l('yieldChange')}</TableHead>
                <TableHead>{l('priceChange')}</TableHead>
                <TableHead>{l('difference')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((p) => {
                const co = report.projects.find((c) => c.id === p.project);
                return (
                  <TableRow key={p.project + '/' + p.id}>
                    <TableCell>{p.name}</TableCell>
                    <TableCell>
                      <CompanyName
                        caption={names.get(p.project)}
                        fallback={co?.name || co?.code}
                      />
                    </TableCell>
                    <TableCell>{signed(p.yieldChange)}</TableCell>
                    <TableCell>{signed(p.priceChange)}</TableCell>
                    <TableCell>{signed(p.difference)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
