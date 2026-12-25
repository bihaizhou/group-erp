import { useState, useEffect, type FormEvent } from 'react';
import { ProjectStockTable } from './sales-project-stock.js';
import { SalesDealChart } from './sales-deal-chart.js';
import { StaticSelect } from './controls.js';
import { ListingForm } from './sales-publication.js';
import { SalesInviteDialog } from './sales-invitation.js';
import { quoteAmount } from './sales-entry.js';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import {
  ApiClientError,
  useApiClient,
  useSubmission,
  useToaster,
} from '@nocobase/app-client';
import {
  useMarket,
  useProjectStock,
  selectStockProduct,
  isAlert as alerting,
  scrollToStockSection,
  path,
  type Board,
  type Lot,
  type Warehouse,
} from './use-market.js';
import { useReadIdentity } from '#hooks/use-read-identity';
import {
  ChartNoAxesCombined,
  RefreshCw,
  Settings2,
  X,
  Share2,
  TriangleAlert,
} from 'lucide-react';
import { ActionConfirmation } from '#components/action-confirmation';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { Button } from '#components/ui/button';
import { Badge } from '#components/ui/badge';
import { Card } from '#components/ui/card';
import { Input } from '#components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '#components/ui/dialog';
import { nativeSelectClass } from '#components/native-controls';
import { useExecutionCan, ui } from './hooks.js';

function useMarketText() {
  const { t, i18n } = useTranslation();
  return {
    tr: (key: string) => t(ui('market.' + key)),
    fmt: (value: string | number) =>
      Number(value).toLocaleString(i18n.language, { maximumFractionDigits: 6 }),
    locale: i18n.language,
  };
}

const overview = '/functions/sales/overview';
export function Pressure({ w }: { w: Warehouse }) {
  const { tr, fmt } = useMarketText();
  return (
    <div className='flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2 text-sm tabular-nums'>
      <strong className='break-words'>{w.name}</strong>
      <Badge variant={alerting(w) ? 'destructive' : 'secondary'}>
        {alerting(w) && <TriangleAlert />}
        {tr(w.mixed ? 'mixed' : w.warning)}
      </Badge>
      {w.used !== null && (
        <span>
          {tr('used')} {fmt(w.used)}
          {w.capacity ? ' / ' + fmt(w.capacity) : ''} {w.unit}
        </span>
      )}
      {w.remaining !== null && (
        <>
          <span
            className={
              alerting(w) ? 'font-semibold text-destructive' : 'font-semibold'
            }
          >
            {tr(Number(w.remaining) < 0 ? 'excess' : 'remaining')}{' '}
            {fmt(Math.abs(Number(w.remaining)))} {w.unit}
          </span>
          <span className='inline-flex items-center gap-2'>
            <span className='h-2 w-24 overflow-hidden rounded-full bg-muted'>
              <span
                className={
                  alerting(w)
                    ? 'block h-full bg-destructive'
                    : 'block h-full bg-primary'
                }
                style={{ width: Math.min(100, w.percent ?? 0) + '%' }}
              />
            </span>
            {fmt(w.percent ?? 0)}%
          </span>
        </>
      )}
    </div>
  );
}

function CapacityForm({
  w,
  board,
  subjectId,
  done,
}: {
  w: Warehouse;
  board: Board;
  subjectId: string;
  done: (saved: boolean) => void;
}) {
  const { tr } = useMarketText(),
    api = useApiClient(),
    [error, setError] = useState(false);
  const { identity } = useReadIdentity();
  const submit = useSubmission({
    scope:
      identity.join('/') +
      '/market/capacity/' +
      subjectId +
      '/' +
      w.id +
      '/' +
      w.version,
  });
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const values = {
      subjectId,
      warehouseId: w.id,
      version: w.version,
      unitId: w.physicalUnitId || data.get('unitId'),
      capacity: data.get('capacity'),
      warnPercent: Number(data.get('warn')),
    };
    try {
      await submit.run(values, (key, signal, json) =>
        api.request({
          path: path + '/capacity',
          method: 'POST',
          headers: { 'Idempotency-Key': key },
          signal,
          json,
        }),
      );
      done(true);
    } catch {
      setError(true);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !submit.submitting) done(false);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {tr('configure')} · {w.name}
          </DialogTitle>
          <DialogDescription>{tr('capacityHelp')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void save(e)} className='space-y-4'>
          <label className='grid gap-2'>
            {tr('unit')} *
            {/* ui-component-exception: Keep the native required unit picker and disabled physical-unit fallback in the capacity FormData. See docs/ui/pages/sales-duty.md. */}
            <select
              name='unitId'
              className={nativeSelectClass}
              required
              disabled={!!w.physicalUnitId}
              defaultValue={w.unitId}
            >
              <option value=''>—</option>
              {board.units.map((u) => (
                <option value={u.id} key={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
          <label className='grid gap-2'>
            {tr('total')} *
            <Input
              name='capacity'
              type='number'
              min='0.000001'
              step='0.000001'
              required
              defaultValue={w.capacity}
            />
          </label>
          <label className='grid gap-2'>
            {tr('threshold')} *
            <Input
              name='warn'
              type='number'
              min='1'
              max='100'
              required
              defaultValue={w.warnPercent}
            />
          </label>
          {error && <p role='alert'>{tr('capacityChanged')}</p>}
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              disabled={submit.submitting}
              onClick={() => done(false)}
            >
              {tr('cancel')}
            </Button>
            <Button type='submit' disabled={submit.submitting}>
              {tr(submit.submitting ? 'saving' : 'save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function invitationOpen(lot: Lot, now: number) {
  return (
    lot.owner &&
    !lot.issue &&
    lot.state === 'active' &&
    lot.goodsId &&
    lot.snapshot?.status === '0' &&
    !lot.snapshot.decision &&
    lot.snapshot.inviteOpen === true &&
    Date.parse(lot.close.replace(' ', 'T') + '+08:00') > now
  );
}

function status(lot: Lot) {
  const s = lot.snapshot;
  if (!s) return lot.state === 'failed' ? 'failed' : 'sending';
  if (s.decision === 'OPEN') return 'open';
  if (s.decision === 'PENDING_ACCEPT') return 'reviewYes';
  if (s.decision === 'PENDING_REJECT') return 'reviewNo';
  return 's' + s.status;
}
type MarketProps = { subjectId: string; company: string };
export function SalesMarket(props: MarketProps) {
  const [search, setSearch] = useState('');
  return (
    <CompanyMarket
      key={props.subjectId}
      {...props}
      search={search}
      setSearch={setSearch}
    />
  );
}

function CompanyMarket({
  subjectId,
  company,
  search,
  setSearch,
}: MarketProps & { search: string; setSearch: (value: string) => void }) {
  const { t } = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const { hash } = useLocation();
  const { tr, fmt, locale } = useMarketText(),
    [params, setParams] = useSearchParams(),
    api = useApiClient(),
    toast = useToaster();
  const data = useMarket(subjectId),
    board = data.data,
    navigate = useNavigate();
  const startOrder = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('subjectId', subjectId);
    next.set('marketLotId', id);
    void navigate('/functions/sales/orders/new?' + next.toString());
  };
  const goPublish = (w: string, p: string) => {
    const next = new URLSearchParams(params);
    next.set('marketPublish', p);
    next.set('dealProduct', w + ':' + p);
    next.set('warehouseId', w);
    return navigate(overview + '?' + next.toString());
  };
  const create = useExecutionCan('sales.orders', 'create').can;
  const edit = useExecutionCan('sales.orders', 'update').can,
    settings = useExecutionCan('warehouse.settings', 'update').can;
  const fields = usePageFieldVisibility('sales-orders');
  const writable =
    edit &&
    board?.visible &&
    fields.writable('execution.document.line', 'unitPrice');
  const only = params.get('pressure') === '1',
    [config, setConfig] = useState<Warehouse | null>(null),
    [syncing, setSyncing] = useState(false),
    [syncError, setSyncError] = useState(false);
  const [inviting, setInviting] = useState<Lot | null>(null);
  const [decision, setDecision] = useState<{
    lot: Lot;
    accept: boolean;
  } | null>(null);
  const publishing = params.get('marketPublish'),
    warehouseId = params.get('warehouseId');
  const inventoryVisible =
    !publishing &&
    !fields.loading &&
    fields.visible('execution.document.line', 'quantity') &&
    !!board?.visible;
  const stock = useProjectStock(inventoryVisible);
  const selection = params.get('dealProduct') ?? '';
  const projectName =
    company ||
    stock.data?.find((w) => w.subjectId === subjectId)?.company ||
    '';
  const readyForChart =
    !!board &&
    !publishing &&
    !fields.loading &&
    (!inventoryVisible || !stock.isPending);
  useEffect(() => {
    if (selection && readyForChart) scrollToStockSection('sales-deal');
  }, [selection, readyForChart, subjectId]);
  const closeChart = () => {
    const next = new URLSearchParams(params);
    next.delete('dealProduct');
    void setParams(next, { replace: true, preventScrollReset: true });
    scrollToStockSection('sales-stock');
  };
  const current = board?.warehouses.find((w) => w.id === warehouseId);
  const selected = current?.products.find((v) => v.id === publishing);
  const origin = new URLSearchParams(params);
  origin.delete('marketPublish');
  origin.delete('warehouseId');
  const back = overview + '?' + origin.toString() + '#sales-market';
  const reload = data.refetch;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  async function refresh() {
    setSyncing(true);
    try {
      if (
        board?.visible &&
        board.lots.some((l) => ['active', 'sending'].includes(l.state))
      )
        await api.request({
          path: path + '/sync',
          method: 'POST',
          json: { subjectId },
        });
      setSyncError((await reload()).isError);
    } catch {
      setSyncError(true);
    } finally {
      setSyncing(false);
    }
  }
  if (!subjectId) return null;
  if (data.isPending) return <p role='status'>{tr('loading')}</p>;
  if (
    data.error instanceof ApiClientError &&
    [401, 403].includes(data.error.status)
  )
    return publishing ? <p role='alert'>{tr('noAccess')}</p> : null;
  if (!board)
    return (
      <p role='alert'>
        {tr('failed')}{' '}
        <Button variant='outline' onClick={() => void reload()}>
          {tr('retry')}
        </Button>
      </p>
    );
  const stale = data.isError || syncError;
  const options = board.warehouses.flatMap((w) =>
    w.products.map((item) => ({ w, item, key: w.id + ':' + item.id })),
  );
  const choice = selection
    ? options.find((v) => v.key === selection)
    : (options.find((v) => v.item.id === params.get('skuId')) ??
      options.find(
        (v) =>
          v.item.kind === 'metal' &&
          v.item.active &&
          Number(v.item.publishable ?? v.item.available) > 0,
      ) ??
      options[0]);
  const available = choice
    ? Number(choice.item.publishable ?? choice.item.available)
    : 0;
  const blocked = !board.connected
    ? 'unbound'
    : stale
      ? 'stale'
      : !choice?.item.active
        ? 'inactiveProduct'
        : available <= 0
          ? 'soldOut'
          : '';

  if (publishing)
    return (
      <div className='space-y-4'>
        <Link className='text-sm underline' to={back}>
          ← {tr('back')}
        </Link>
        {stale && (
          <p role='alert'>
            {tr('stale')}{' '}
            <Button variant='outline' onClick={() => void refresh()}>
              {tr('retry')}
            </Button>
          </p>
        )}
        {writable &&
        board.connected &&
        selected?.kind === 'metal' &&
        selected.active &&
        current ? (
          <ListingForm
            stale={stale}
            key={current.id + selected.id}
            subjectId={subjectId}
            company={projectName}
            w={current}
            item={selected}
            back={back}
            reload={reload}
          />
        ) : (
          <p role='alert'>{tr(stale ? 'stale' : 'noAccess')}</p>
        )}
      </div>
    );
  const analyze = (skuId: string, lotId?: string) => (
    <Button
      variant='ghost'
      size='sm'
      nativeButton={false}
      render={
        <Link
          to={
            overview +
            '?subjectId=' +
            subjectId +
            '&skuId=' +
            skuId +
            (lotId ? '&lotId=' + lotId : '') +
            (only ? '&pressure=1' : '') +
            '#sales-price-volume-analytics'
          }
          onClick={() =>
            setTimeout(
              () =>
                document
                  .getElementById('sales-price-volume-analytics')
                  ?.scrollIntoView(),
              50,
            )
          }
        />
      }
    >
      <ChartNoAxesCombined />
      {tr('analyze')}
    </Button>
  );
  const lots = selection
    ? board.lots.filter(
        (l) => l.warehouseId === choice?.w.id && l.skuId === choice?.item.id,
      )
    : board.lots;
  const inviteLot = lots.find((l) => l.id === inviting?.id);
  const old = decision?.lot.snapshot;
  const latest = lots.find((l) => l.id === decision?.lot.id);
  const canDecide = (l: Lot) =>
    !!writable &&
    l.owner &&
    !l.issue &&
    l.state === 'active' &&
    status(l) === 'open' &&
    !!l.snapshot?.commentId &&
    !!l.snapshot.price &&
    Number(l.snapshot.deadline) > now &&
    !stale;
  const needsOrder = (l: Lot) =>
    create &&
    writable &&
    !l.order &&
    l.state === 'closed' &&
    l.snapshot?.status === '2' &&
    !!l.snapshot.price;
  const pendingLots = lots.filter((l) => canDecide(l) || needsOrder(l));
  // Keep every actionable quote visible even when a long history is collapsed.
  const ordered = selection
    ? lots
    : [...pendingLots, ...lots.filter((l) => !canDecide(l) && !needsOrder(l))];
  const limit = Math.max(3, pendingLots.length);
  const linked = hash.startsWith('#lot-') ? hash.slice(5) : params.get('lotId');
  const shown =
    selection || showAll
      ? ordered
      : ordered.filter((lot, i) => i < limit || lot.id === linked);
  async function decide() {
    if (!decision || !old) return false;
    try {
      await api.request({
        path: path + '/decision',
        method: 'POST',
        json: {
          subjectId,
          id: decision.lot.id,
          accept: decision.accept,
          commentId: old.commentId,
          deadline: old.deadline,
          price: old.price,
        },
      });
      toast.show({ type: 'success', title: tr('decided') });
      await reload();
      return true;
    } catch (e) {
      toast.show({
        type: 'error',
        title: tr(
          e instanceof ApiClientError && e.reason === 'STOCK_INSUFFICIENT'
            ? 'insufficient'
            : 'changed',
        ),
      });
      await reload();
      return false;
    }
  }
  return (
    <section id='sales-market' className='scroll-mt-20 space-y-4'>
      {inventoryVisible && (
        <ProjectStockTable
          rows={stock.data}
          pending={stock.isPending}
          error={stock.error}
          refetch={stock.refetch}
          search={search}
          setSearch={setSearch}
          subjectId={subjectId}
          selected={selection}
        />
      )}
      {board.visible && !fields.loading && (selection || !inventoryVisible) && (
        <Card
          id='sales-deal'
          tabIndex={-1}
          className='scroll-mt-20 gap-3 p-4 outline-none'
          data-deal-chart=''
        >
          {choice ? (
            <>
              <div className='flex flex-wrap items-center justify-between gap-3'>
                <div className='flex flex-wrap items-center gap-3'>
                  <h2 className='font-semibold break-words'>
                    {projectName} · {tr('dealTrend')}
                  </h2>
                  <div className='w-64 max-w-full'>
                    <StaticSelect
                      label={tr('productChoice')}
                      value={choice.key}
                      items={options.map((v) => ({
                        value: v.key,
                        label: [v.item.name, v.w.name, v.item.code]
                          .filter(Boolean)
                          .join(' · '),
                      }))}
                      onChange={(key) => {
                        const target = options.find((v) => v.key === key);
                        if (!target) return;
                        const next = new URLSearchParams(params);
                        selectStockProduct(next, target.w.id, target.item.id);
                        void setParams(next, {
                          replace: true,
                          preventScrollReset: true,
                        });
                      }}
                    />
                  </div>
                  {settings && !choice.w.mixed && (
                    <Button
                      variant='ghost'
                      size='icon-sm'
                      title={tr('configure')}
                      aria-label={tr('configure')}
                      disabled={stale}
                      onClick={() => setConfig(choice.w)}
                    >
                      <Settings2 />
                    </Button>
                  )}
                </div>
                <div className='flex flex-wrap items-center gap-3'>
                  <span className='text-xs text-muted-foreground'>
                    {tr('currentBalance')}{' '}
                    <strong className='text-sm font-semibold tabular-nums text-foreground'>
                      {fmt(choice.item.quantity)} {choice.item.unit}
                    </strong>
                  </span>
                  {choice.item.kind === 'metal' && writable && (
                    <>
                      <span className='text-xs text-muted-foreground'>
                        {tr('canPublish')}{' '}
                        <strong className='text-sm font-semibold tabular-nums text-foreground'>
                          {fmt(available)} {choice.item.unit}
                        </strong>
                      </span>
                      <Button
                        size='sm'
                        disabled={!!blocked}
                        onClick={() =>
                          void goPublish(choice.w.id, choice.item.id)
                        }
                      >
                        {tr('inquiry')}
                      </Button>
                    </>
                  )}
                  {choice.item.kind === 'sand' &&
                    edit &&
                    choice.item.active && (
                      <Button
                        size='sm'
                        variant='outline'
                        nativeButton={false}
                        render={
                          <Link
                            to={
                              '/functions/sales/prices?subjectId=' +
                              subjectId +
                              '&skuId=' +
                              choice.item.id +
                              '&warehouseId=' +
                              choice.w.id
                            }
                          />
                        }
                      >
                        {tr('adjust')}
                      </Button>
                    )}
                  {selection && inventoryVisible && (
                    <Button
                      size='icon-sm'
                      variant='ghost'
                      aria-label={tr('stockCollapse')}
                      title={tr('stockCollapse')}
                      onClick={closeChart}
                    >
                      <X />
                    </Button>
                  )}
                </div>
              </div>
              {choice.item.kind === 'metal' &&
                edit &&
                (!writable || blocked) && (
                  <p role='status' className='text-sm text-muted-foreground'>
                    {tr(!writable ? 'locked' : blocked)}
                  </p>
                )}
              {!fields.loading &&
                fields.visible('execution.document.line', 'quantity') && (
                  <SalesDealChart
                    key={choice.key}
                    subjectId={subjectId}
                    warehouseId={choice.w.id}
                    product={choice.item}
                    writable={!!writable && !stale}
                  />
                )}
            </>
          ) : (
            <p role='status' className='text-sm text-muted-foreground'>
              {tr(selection ? 'stockMissing' : 'noStock')}{' '}
              {selection && (
                <Button size='sm' variant='ghost' onClick={closeChart}>
                  {tr('stockCollapse')}
                </Button>
              )}
            </p>
          )}
        </Card>
      )}
      {board.visible && (!selection || choice?.item.kind === 'metal') && (
        <Card className='gap-3 p-4'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <h2 className='font-semibold'>
              {projectName} ·{' '}
              {selection && choice
                ? [choice.item.name, choice.w.name, tr('productDeals')].join(
                    ' · ',
                  )
                : tr('market')}
            </h2>
            <span className='text-xs text-muted-foreground'>
              {!!pendingLots.length && (
                <span className='mr-3 font-medium text-[var(--board-alert)]'>
                  {t('dashboard.sales.summary.work', {
                    count: pendingLots.length,
                  })}
                </span>
              )}
              {!selection && tr('recent')}{' '}
              <Button
                variant='ghost'
                size='sm'
                disabled={syncing}
                onClick={() => void refresh()}
              >
                <RefreshCw className={syncing ? 'animate-spin' : ''} />
                {tr(syncing ? 'pending' : 'sync')}
              </Button>
            </span>
          </div>
          {stale && (
            <p role='alert' className='text-sm text-destructive'>
              {tr('stale')}
            </p>
          )}
          {lots.some((l) => l.snapshot?.status === '2') && (
            <p className='text-sm text-muted-foreground'>{tr('fulfill')}</p>
          )}
          {!lots.length && (
            <p className='text-sm text-muted-foreground'>
              {tr(selection ? 'noProductLots' : 'noLots')}
            </p>
          )}
          {shown.map((l) => {
            const s = l.snapshot,
              open = status(l) === 'open';
            return (
              <div
                key={l.id}
                id={'lot-' + l.id}
                className='flex scroll-mt-20 flex-wrap items-center justify-between gap-3 border-t pt-3 text-sm'
              >
                <div className='space-y-1'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <strong>
                      {l.product} · {fmt(l.quantity)} {l.unit}
                    </strong>
                    <Badge variant='outline'>{tr('m' + l.method)}</Badge>
                    <Badge variant={open ? 'default' : 'secondary'}>
                      {tr(status(l))}
                    </Badge>
                  </div>
                  <p className='text-xs text-muted-foreground'>
                    {board.warehouses.find((w) => w.id === l.warehouseId)?.name}{' '}
                    · {tr('listing')} {l.goodsId || l.id.slice(0, 8)} ·{' '}
                    {tr('end')} {l.close}
                  </p>
                  {s?.buyer && <p>{s.buyer}</p>}
                  {l.issue && (
                    <p role='alert' className='text-destructive'>
                      {l.issue === 'SYNC_FAILED'
                        ? tr('stale')
                        : l.issue === 'CHECK_VERSION'
                          ? tr('version')
                          : l.issue === 'PUBLISH_UNCERTAIN'
                            ? tr('uncertain')
                            : l.issue}
                    </p>
                  )}
                </div>
                {s?.price && (
                  <div className='text-right tabular-nums'>
                    <p className='text-xs text-muted-foreground'>
                      {tr(
                        s.status === '2'
                          ? 'sold'
                          : s.status === '3'
                            ? 'lastOffer'
                            : 'offer',
                      )}
                    </p>
                    <strong className='text-lg'>
                      ¥{fmt(s.price)}/{l.unit}
                    </strong>
                    {s.deadline && l.state === 'active' && (
                      <p className='text-xs'>
                        {s.deadline <= now
                          ? tr('expired')
                          : tr('deadline') +
                            ' ' +
                            new Date(s.deadline).toLocaleString(locale)}
                      </p>
                    )}
                  </div>
                )}
                <div className='flex flex-wrap items-center gap-2'>
                  {writable && invitationOpen(l, now) && (
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      disabled={stale}
                      onClick={() => setInviting(l)}
                    >
                      <Share2 /> {tr('invite')}
                    </Button>
                  )}
                  {analyze(l.skuId, l.id)}
                  {l.state === 'closed' &&
                    s?.status === '2' &&
                    s.price &&
                    board.visible &&
                    (l.order ? (
                      <Button
                        size='sm'
                        variant='outline'
                        nativeButton={false}
                        render={
                          <Link
                            to={
                              '/functions/sales/orders/' +
                              l.order.id +
                              '?subjectId=' +
                              subjectId
                            }
                          />
                        }
                      >
                        {tr('viewOrder')}
                      </Button>
                    ) : (
                      create &&
                      writable && (
                        <Button
                          size='sm'
                          disabled={stale}
                          onClick={() => startOrder(l.id)}
                        >
                          {tr('quoteOrder')}
                        </Button>
                      )
                    ))}
                  {open &&
                    writable &&
                    l.owner &&
                    [false, true].map((accept) => (
                      <Button
                        key={String(accept)}
                        size='sm'
                        variant='outline'
                        disabled={!canDecide(l)}
                        onClick={() => setDecision({ lot: l, accept })}
                      >
                        {tr(accept ? 'deal' : 'decline')}
                      </Button>
                    ))}
                </div>
              </div>
            );
          })}
          {!selection &&
            (showAll
              ? ordered.length > limit
              : shown.length < ordered.length) && (
              <Button
                variant='ghost'
                size='sm'
                className='self-center'
                aria-expanded={showAll}
                onClick={() => setShowAll(!showAll)}
              >
                {t(
                  showAll
                    ? 'dashboard.sales.summary.showLess'
                    : 'dashboard.sales.summary.showMore',
                  { count: ordered.length },
                )}
              </Button>
            )}
        </Card>
      )}
      {inviting && writable && (
        <SalesInviteDialog
          subjectId={subjectId}
          lot={inviting}
          active={Boolean(
            inviteLot && !stale && invitationOpen(inviteLot, now),
          )}
          close={() => setInviting(null)}
        />
      )}
      {config && settings && (
        <CapacityForm
          w={config}
          board={board}
          subjectId={subjectId}
          done={(ok) => {
            setConfig(null);
            if (ok) {
              toast.show({ type: 'success', title: tr('saved') });
              void reload();
              if (inventoryVisible) void stock.refetch();
            }
          }}
        />
      )}
      {decision && old?.price && (
        <ActionConfirmation
          open
          onOpenChange={(v) => {
            if (!v) setDecision(null);
          }}
          title={tr(decision.accept ? 'deal' : 'decline')}
          confirmLabel={tr(decision.accept ? 'deal' : 'decline')}
          destructive={!decision.accept}
          disabled={
            !latest ||
            !canDecide(latest) ||
            old.commentId !== latest.snapshot?.commentId ||
            old.price !== latest.snapshot?.price ||
            old.deadline !== latest.snapshot?.deadline
          }
          description={
            decision.lot.product +
            ' · #' +
            decision.lot.goodsId +
            ' · ' +
            decision.lot.quantity +
            decision.lot.unit +
            ' × ¥' +
            old.price +
            '/' +
            decision.lot.unit +
            ' · ' +
            tr('confirmTotal') +
            ' ¥' +
            quoteAmount(decision.lot.quantity, old.price, locale) +
            ' · ' +
            tr('bidder') +
            ' ' +
            (old.buyer || '—') +
            (old.deadline
              ? ' · ' +
                tr('deadline') +
                ' ' +
                new Date(old.deadline).toLocaleString(locale)
              : '') +
            ' · ' +
            tr(decision.accept ? 'sellHint' : 'rejectHint')
          }
          onConfirm={decide}
        />
      )}
    </section>
  );
}
