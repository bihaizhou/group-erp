import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import {
  ArrowDownRight,
  Building2,
  ChevronDown,
  SlidersHorizontal,
} from 'lucide-react';
import { ProjectPriceChart } from './project-price-chart.js';
import { SalesPricePanel } from './sales-price-panel.js';
import { CompanyName } from '../../company/company-names.js';
import {
  metrics,
  useProjectView,
  type ProjectView,
  type Metric,
} from './use-project-view.js';
import { nativeSelectClass } from '#components/native-controls';
import { Button } from '#components/ui/button';
import { Card } from '#components/ui/card';
import { Checkbox } from '#components/ui/checkbox';
import { Input } from '#components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '#components/ui/popover';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import {
  useSalesAnalytics,
  type ProjectMetrics,
  type SalesProject,
} from './use-sales-analytics.js';

const key = 'dashboard.sales.projects.';
const limit = 6;

function CompanyCard({
  project,
  current,
  masked,
  open,
  view,
}: {
  project: SalesProject;
  current: boolean;
  masked: boolean;
  open: (skuId?: string) => void;
  view: ProjectView;
}) {
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const product = project.products.find((p) => p.id === view.product);
  const money = (value: number | null) =>
    value === null
      ? '—'
      : value.toLocaleString(i18n.language, {
          style: 'currency',
          currency: 'CNY',
          minimumFractionDigits: 2,
        });
  const quantity = (row: ProjectMetrics) =>
    row.quantities
      .map((q) =>
        [q.value.toLocaleString(i18n.language), q.unit]
          .filter(Boolean)
          .join(' '),
      )
      .join(' / ') || '—';
  return (
    <Card
      className={`min-w-0 gap-3 p-4 ${current ? 'ring-2 ring-primary/50' : ''}`}
      data-project-card={project.id}
    >
      <div className='flex items-start gap-2'>
        <Building2 className='mt-0.5 size-4 shrink-0 text-primary' />
        <h3 className='min-w-0 grow text-sm font-semibold wrap-anywhere'>
          <CompanyName
            caption={{
              label: project.shortName?.trim() || project.name || project.code,
              full: project.name,
              search: '',
            }}
          />
        </h3>
        {current && (
          <span className='shrink-0 text-xs font-medium text-primary'>
            {t(key + 'current')}
          </span>
        )}
      </div>
      {project.orderCount > 0 && (
        <p className='text-xs text-muted-foreground'>{t(key + 'totals')}</p>
      )}
      {project.orderCount ? (
        <dl className='grid grid-cols-2 gap-x-3 gap-y-2 text-xs tabular-nums'>
          <div>
            <dt className='text-muted-foreground'>{t(key + 'orders')}</dt>
            <dd className='mt-1 font-semibold'>{project.orderCount}</dd>
          </div>
          <div>
            <dt className='text-muted-foreground'>{t(key + 'qty')}</dt>
            <dd className='mt-1 font-semibold wrap-anywhere'>
              {quantity(project)}
            </dd>
          </div>
          {!masked && (
            <>
              <div>
                <dt className='text-muted-foreground'>{t(key + 'amount')}</dt>
                <dd className='mt-1 font-semibold wrap-anywhere'>
                  {money(project.amount)}
                </dd>
              </div>
              <div>
                <dt className='text-muted-foreground'>{t(key + 'avg')}</dt>
                <dd className='mt-1 font-semibold wrap-anywhere'>
                  {money(project.avgUnitPrice)}
                </dd>
              </div>
            </>
          )}
        </dl>
      ) : (
        <p className='text-sm text-muted-foreground'>
          {t(key + 'empty', { months: view.months })}
        </p>
      )}
      {expanded && !masked && !product && (
        <p className='text-xs text-muted-foreground'>{t(key + 'noProduct')}</p>
      )}
      {expanded && !masked && product && (
        <ProjectPriceChart projects={[project]} view={view} compact />
      )}
      <div className='flex flex-wrap items-center justify-between gap-1 border-t pt-2'>
        <Button
          variant='ghost'
          size='sm'
          disabled={!project.orderCount}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t(key + (expanded ? 'collapse' : 'expand'))}
          <ChevronDown className={expanded ? 'rotate-180' : ''} />
        </Button>
        <Button size='sm' variant='outline' onClick={() => open(product?.id)}>
          {t(key + 'open')}
          <ArrowDownRight />
        </Button>
      </div>
      {expanded && (
        <Table className='text-xs tabular-nums'>
          <TableHeader>
            <TableRow>
              <TableHead>{t(key + 'month')}</TableHead>
              <TableHead className='text-right'>{t(key + 'qty')}</TableHead>
              {!masked && (
                <TableHead className='text-right'>
                  {t(key + 'amount')}
                </TableHead>
              )}
              {!masked && (
                <TableHead className='text-right'>{t(key + 'avg')}</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {project.monthly.map((row) => (
              <TableRow key={row.month}>
                <TableCell>{row.month}</TableCell>
                <TableCell className='text-right'>{quantity(row)}</TableCell>
                {!masked && (
                  <TableCell className='text-right'>
                    {money(row.amount)}
                  </TableCell>
                )}
                {!masked && (
                  <TableCell className='text-right'>
                    {money(row.avgUnitPrice)}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}

export function SalesProjectCards({
  subjectId,
  compact = false,
  pricePanel = false,
  showAverageReference = false,
  onOpenCompany,
}: {
  subjectId: string;
  compact?: boolean;
  pricePanel?: boolean;
  showAverageReference?: boolean;
  onOpenCompany?: (id: string) => void;
}) {
  const { view, change } = useProjectView();
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [all, setAll] = useState(false);
  const [activeOnly, setActiveOnly] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [secondary, setSecondary] = useState<Metric>('amount');
  const report = useSalesAnalytics(
    subjectId,
    true,
    view.months,
    'ordered',
    false,
    '',
    '',
    true,
  );
  if (
    report.isPending ||
    (report.isPlaceholderData && report.data.data.months !== view.months)
  )
    return (
      <p role='status' className='text-muted-foreground text-sm'>
        {t(key + 'loading')}
      </p>
    );
  if (report.isError)
    return (
      <div role='alert' className='flex items-center gap-2 text-sm'>
        {t(key + 'failed')}
        <Button
          variant='outline'
          size='sm'
          onClick={() => void report.refetch()}
        >
          {t('companyScope.retry')}
        </Button>
      </div>
    );
  const { projectCards: projects, priceMasked } = report.data.data;
  if (!projects?.length)
    return compact ? null : (
      <p role='status' className='text-sm text-muted-foreground'>
        {t('dashboard.sales.summary.noPrices')}
      </p>
    );
  const selected =
    compact && !pricePanel
      ? subjectId
        ? [subjectId]
        : []
      : params
          .getAll('project')
          .filter((id) => projects.some((co) => co.id === id));
  const matches = projects.filter((co) =>
    [co.shortName, co.name, co.code]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const visible = projects.filter(
    (co) =>
      (!selected.length || selected.includes(co.id)) &&
      (!activeOnly || co.orderCount > 0),
  );
  const current = visible.find((co) => co.id === subjectId);
  const ordered = current
    ? [current, ...visible.filter((co) => co !== current)]
    : visible;
  const grouped = new Map<string, SalesProject['products'][number]>();
  for (const co of compact && !pricePanel ? visible : projects)
    for (const product of co.products) {
      if (!grouped.has(product.id) || product.symbol)
        grouped.set(product.id, product);
    }
  const products = Array.from(grouped.values()).sort(
    (a, b) =>
      Number(!!b.symbol) - Number(!!a.symbol) || a.name.localeCompare(b.name),
  );
  const chosen =
    (compact && !pricePanel
      ? undefined
      : grouped.get(params.get('priceSku') ?? params.get('skuId') ?? '')) ??
    grouped.get(view.product) ??
    products.find((p) =>
      ordered.some((co) => co.products.some((item) => item.id === p.id)),
    ) ??
    products[0];
  const primary = (!compact || pricePanel) && !priceMasked && !!chosen;
  const chartView = {
    ...view,
    product: chosen?.id ?? '',
    metric: primary ? secondary : view.metric,
  };
  const detailParams = new URLSearchParams({
    subjectId: current?.id || ordered[0]?.id || subjectId,
  });
  for (const id of selected) detailParams.append('project', id);
  if (chosen) detailParams.set('skuId', chosen.id);
  function select(ids: string[], target: string, product?: string) {
    const next =
      compact || target === subjectId
        ? new URLSearchParams(params)
        : new URLSearchParams({ subjectId: target });
    if (!compact && product) next.set('salesView', 'analytics');
    if (product) {
      next.set('skuId', product);
      next.delete('lotId');
      next.delete('customerId');
    }
    next.delete('project');
    for (const id of ids) next.append('project', id);
    setParams(next, { replace: true, preventScrollReset: true });
  }
  function toggle(id: string) {
    const ids = selected.includes(id)
      ? selected.filter((x) => x !== id)
      : [...selected, id];
    select(ids, ids.length && !ids.includes(subjectId) ? ids[0] : subjectId);
    setAll(false);
    setActiveOnly(false);
  }
  function choosePrices(ids: string[], product?: string) {
    const next = new URLSearchParams(params);
    next.delete('project');
    // An explicit empty selection must survive a refresh without reverting to the default set.
    if (!ids.length) next.set('project', '');
    for (const id of ids) next.append('project', id);
    if (product) {
      next.set('priceSku', product);
      change({ product });
    }
    setParams(next, { replace: true, preventScrollReset: true });
  }
  const details = (
    <section
      data-sales-projects=''
      aria-label={t(key + 'title')}
      className='space-y-3'
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div>
          <h2 className='board-section text-base font-semibold'>
            {t(key + 'title')}{' '}
            <span className='text-sm font-normal text-muted-foreground'>
              {t(key + 'count', {
                shown: visible.length,
                total: projects.length,
              })}
            </span>
          </h2>
          <p className='text-xs text-muted-foreground'>
            {t(key + 'period', { months: view.months })}
          </p>
        </div>
        <div className='board-project-filters flex flex-wrap items-center gap-2'>
          {!primary && (
            <select
              className={nativeSelectClass + ' h-8 w-auto max-w-32'}
              aria-label={t(key + 'interval')}
              value={view.months}
              onChange={(e) =>
                change({
                  months: Number(e.target.value) as ProjectView['months'],
                })
              }
            >
              {[3, 6, 12].map((n) => (
                <option key={n} value={n}>
                  {t('enterprise.charts.months' + n)}
                </option>
              ))}
            </select>
          )}
          {!compact && !primary && (
            <Popover>
              <PopoverTrigger render={<Button variant='outline' size='sm' />}>
                <SlidersHorizontal />
                {selected.length
                  ? t(key + 'selected', { count: selected.length })
                  : t(key + 'choose')}
              </PopoverTrigger>
              <PopoverContent align='end' className='w-80 max-w-[92vw]'>
                <Input
                  aria-label={t(key + 'search')}
                  placeholder={t(key + 'search')}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <Button
                  variant='ghost'
                  size='sm'
                  onClick={() => {
                    select([], subjectId);
                    setActiveOnly(false);
                    setSearch('');
                  }}
                >
                  {t(key + 'reset')}
                </Button>
                <div className='max-h-64 overflow-auto'>
                  {matches.map((co) => (
                    <label
                      key={co.id}
                      className='flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 hover:bg-muted'
                    >
                      <Checkbox
                        checked={selected.includes(co.id)}
                        onCheckedChange={() => toggle(co.id)}
                      />
                      <span title={co.name || undefined}>
                        {co.shortName?.trim() || co.name || co.code}
                      </span>
                    </label>
                  ))}
                  {!matches.length && (
                    <p className='p-2 text-muted-foreground'>
                      {t(key + 'noMatch')}
                    </p>
                  )}
                </div>
              </PopoverContent>
            </Popover>
          )}
          <Button
            size='sm'
            variant={activeOnly ? 'secondary' : 'outline'}
            aria-pressed={activeOnly}
            onClick={() => setActiveOnly(!activeOnly)}
          >
            {t(key + 'only')}
          </Button>
          {((!compact && selected.length > 0) || activeOnly) && (
            <Button
              size='sm'
              variant='ghost'
              onClick={() => {
                select([], subjectId);
                setActiveOnly(false);
              }}
            >
              {t(key + 'reset')}
            </Button>
          )}
        </div>
      </div>
      {!priceMasked && chosen && (
        <Card className='gap-3 p-4'>
          <div className='flex flex-wrap items-center gap-3'>
            <h3 className='font-semibold'>{t(key + 'comparison')}</h3>
            {!primary && (
              <select
                aria-label={t(key + 'product')}
                className={
                  nativeSelectClass + ' h-8 w-auto max-w-full sm:max-w-72'
                }
                value={chosen.id}
                onChange={(e) => change({ product: e.target.value })}
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {[p.name, p.code].filter(Boolean).join(' · ')}
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label={t(key + 'indicator')}
              className={nativeSelectClass + ' h-8 w-auto max-w-60'}
              value={chartView.metric}
              onChange={(e) =>
                primary
                  ? setSecondary(e.target.value as Metric)
                  : change({ metric: e.target.value as Metric })
              }
            >
              {metrics
                .filter((m) => !primary || (m !== 'price' && m !== 'futures'))
                .map((m) => (
                  <option key={m} value={m}>
                    {t(key + 'metric_' + m)}
                  </option>
                ))}
            </select>
            {chartView.metric === 'price' && (
              <>
                <label className='flex items-center gap-2 text-xs'>
                  <Checkbox
                    checked={view.futures}
                    onCheckedChange={(v) => change({ futures: v })}
                  />
                  {t(key + 'metric_futures')}
                </label>
                <label className='flex items-center gap-2 text-xs'>
                  <Checkbox
                    checked={view.average}
                    onCheckedChange={(v) => change({ average: v })}
                  />
                  {t(key + 'allAvg')}
                </label>
              </>
            )}
            {compact && (
              <Link
                className='text-sm text-primary underline-offset-4 hover:underline'
                to={'/functions/sales/overview?' + detailParams.toString()}
              >
                {t(key + 'openSales')}
              </Link>
            )}
          </div>
          <ProjectPriceChart projects={ordered} view={chartView} />
          {chartView.metric === 'perTon' && (
            <p className='text-xs text-muted-foreground'>
              {t(key + 'tonMissing')}
            </p>
          )}
          {!primary && (
            <p className='text-xs text-muted-foreground'>
              {t(key + 'settingsHelp')}
            </p>
          )}
        </Card>
      )}
      {compact && !chosen && (
        <p className='text-sm text-muted-foreground'>{t(key + 'missing')}</p>
      )}
      {!compact && (
        <div
          className={`grid items-start gap-3 ${visible.length === 1 ? '' : visible.length === 2 ? 'lg:grid-cols-2' : 'lg:grid-cols-2 2xl:grid-cols-3'}`}
        >
          {ordered
            .slice(0, all || selected.length ? ordered.length : limit)
            .map((co) => (
              <CompanyCard
                key={co.id}
                project={co}
                view={chartView}
                current={co.id === subjectId}
                masked={priceMasked}
                open={(product) => {
                  select(selected, co.id, product);
                  document
                    .getElementById('sales-company-detail')
                    ?.scrollIntoView({ block: 'start' });
                }}
              />
            ))}
        </div>
      )}
      {!visible.length && (
        <p className='rounded-md border p-4 text-sm text-muted-foreground'>
          {t(key + 'noMatch')}
        </p>
      )}
      {!compact && !selected.length && visible.length > limit && (
        <Button
          size='sm'
          variant='ghost'
          className='w-full'
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? t(key + 'less') : t(key + 'all', { count: visible.length })}
          <ChevronDown className={all ? 'rotate-180' : ''} />
        </Button>
      )}
    </section>
  );
  if (!primary || !chosen) return details;
  return (
    <>
      <SalesPricePanel
        key={subjectId}
        projects={projects}
        products={products}
        product={chosen}
        subjectId={subjectId}
        selected={params.has('project') ? selected : null}
        period={view.months}
        changePeriod={(months) => change({ months })}
        select={choosePrices}
        showAverageReference={showAverageReference}
        open={(id) => {
          if (onOpenCompany) {
            onOpenCompany(id);
            return;
          }
          select(selected, id, chosen.id);
          document
            .getElementById('sales-company-detail')
            ?.scrollIntoView({ block: 'start' });
        }}
      />
      <details
        className='space-y-3'
        onToggle={(e) => setShowDetails(e.currentTarget.open)}
      >
        <summary className='cursor-pointer text-sm font-medium text-muted-foreground'>
          {t('dashboard.sales.pricing.more')}
        </summary>
        {showDetails && details}
      </details>
    </>
  );
}
