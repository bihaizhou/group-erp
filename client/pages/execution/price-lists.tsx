import { useState } from 'react';
import { Pressure } from './sales-market.js';
import { useMarket } from './use-market.js';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { createUuid, useApiClient, useToaster } from '@nocobase/app-client';
import { ChartNoAxesCombined, Plus } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { DatePicker } from '#components/date-picker';
import { businessDate } from '#lib/business-date';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { ActionConfirmation } from '#components/action-confirmation';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { Textarea } from '#components/ui/textarea';
import { StatusBadge } from '#components/status-badge';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import {
  EmptyState,
  ErrorNotice,
  Loading,
  Pagination,
  ReferencePicker,
  StaticSelect,
} from './controls.js';
import {
  ui,
  useExecutionCan,
  useExecutionError,
  useExecutionQuery,
  useExecutionRefresh,
} from './hooks.js';

type Choice = { id: string; code: string; name: string };
type PriceRow = {
  id: string;
  customerId: string;
  skuId: string;
  unitPrice: string | null;
  currency: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: string;
  note: string | null;
  version: number;
  customer: Choice | null;
  sku: Choice | null;
};
type PricePage = { data: PriceRow[]; meta: { total: number } };
type Draft = {
  customerId: string;
  customer: Choice | null;
  skuId: string;
  sku: Choice | null;
  unitPrice: string;
  currency: string;
  effectiveFrom: string;
  effectiveTo: string;
  note: string;
};

const emptyDraft: Draft = {
  customerId: '',
  customer: null,
  skuId: '',
  sku: null,
  unitPrice: '',
  currency: 'CNY',
  effectiveFrom: '',
  effectiveTo: '',
  note: '',
};

export default function PriceListsPage() {
  const { t, i18n } = useTranslation(),
    [params, setParams] = useSearchParams(),
    subjectId = params.get('subjectId') ?? '',
    marketSku = params.get('skuId') ?? '',
    market = useMarket(subjectId, Boolean(marketSku)),
    warehouse = market.data?.warehouses.find(
      (w) => w.id === params.get('warehouseId'),
    ),
    product = warehouse?.products.find(
      (p) => p.id === marketSku && p.kind === 'sand',
    ),
    status = params.get('status') ?? '',
    filterCustomerId = params.get('priceCustomer') ?? '',
    skuFilterId = marketSku ? '' : (params.get('priceSku') ?? ''),
    customerOption = useExecutionQuery<{ data: Choice }>(
      'sales/orders/partnerOptions/' + encodeURIComponent(filterCustomerId),
      { subjectId },
      !!subjectId && !!filterCustomerId,
    ),
    skuOption = useExecutionQuery<{ data: Choice }>(
      'sales/orders/materialOptions/' + encodeURIComponent(skuFilterId),
      { subjectId },
      !!subjectId && !!skuFilterId,
    ),
    filterCustomer = customerOption.data?.data ?? null,
    filterSku = skuOption.data?.data ?? null,
    page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1),
    requested = params.get('priceEditor') ?? '',
    [editing, setEditing] = useState<PriceRow | null>(null),
    [disablingRow, setDisablingRow] = useState<PriceRow | null>(null),
    [opened, setOpened] = useState(''),
    [draft, setDraft] = useState<Draft>(emptyDraft),
    [pending, setPending] = useState(false),
    [formError, setFormError] = useState<unknown>(),
    api = useApiClient(),
    toast = useToaster(),
    errorText = useExecutionError(),
    refresh = useExecutionRefresh(),
    canWrite = useExecutionCan('sales.orders', 'update').can,
    pageFields = usePageFieldVisibility('sales-price-lists'),
    showField = (field: string) => pageFields.visible('sales.priceList', field);
  const selectedSku = marketSku || skuFilterId;
  const route = (fields: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(fields)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const closeEditor = () => route({ priceEditor: '' });
  const editorKey =
    requested &&
    [subjectId, requested, filterCustomerId, selectedSku].join(':');
  const open = !!canWrite && !!editorKey && opened === editorKey;

  const query = useExecutionQuery<PricePage>(
    'sales/price-lists',
    {
      subjectId,
      ...(status ? { status } : {}),
      ...(selectedSku ? { skuId: selectedSku } : {}),
      ...(filterCustomerId ? { customerId: filterCustomerId } : {}),
      page,
      pageSize: 20,
    },
    Boolean(subjectId),
  );
  const visibleRows = query.data?.data ?? [];
  const formatPrice = (value: string | null | undefined) => {
    if (value === null || value === undefined || value === '') return '—';
    const num = Number(value);
    if (!Number.isFinite(num)) return value;
    return new Intl.NumberFormat(i18n.language, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 6,
    }).format(num);
  };
  const startCreate = () => {
    setEditing(null);
    setDraft({
      ...emptyDraft,
      effectiveFrom: businessDate(),
      ...(filterCustomer
        ? { customerId: filterCustomer.id, customer: filterCustomer }
        : {}),
      ...(product
        ? { skuId: product.id, sku: product }
        : filterSku
          ? { skuId: filterSku.id, sku: filterSku }
          : {}),
    });
    setFormError(undefined);
    setOpened(editorKey);
  };
  const startEdit = (row: PriceRow) => {
    setEditing(row);
    setDraft({
      customerId: row.customerId,
      customer: row.customer,
      skuId: row.skuId,
      sku: row.sku,
      unitPrice: row.unitPrice ?? '',
      currency: row.currency,
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo ?? '',
      note: row.note ?? '',
    });
    setFormError(undefined);
    setOpened(editorKey);
  };
  if (opened && opened !== editorKey) setOpened('');
  else if (!opened && editorKey && canWrite && subjectId) {
    if (requested === 'new') {
      if (
        (!marketSku || product) &&
        (!filterCustomerId || filterCustomer) &&
        (!skuFilterId || filterSku)
      )
        startCreate();
    } else {
      const row = visibleRows.find((row) => row.id === requested);
      if (row) startEdit(row);
    }
  }

  const save = async () => {
    if (
      !draft.customerId ||
      !draft.skuId ||
      !draft.unitPrice.trim() ||
      !draft.effectiveFrom
    ) {
      setFormError(new Error(t(ui('priceLists.required'))));
      return;
    }
    if (draft.effectiveTo && draft.effectiveTo < draft.effectiveFrom) {
      setFormError(new Error(t(ui('priceLists.invalidRange'))));
      return;
    }
    setPending(true);
    setFormError(undefined);
    try {
      const body = {
        ...(editing ? { version: editing.version } : { subjectId }),
        customerId: draft.customerId,
        skuId: draft.skuId,
        unitPrice: draft.unitPrice.trim(),
        currency: draft.currency.trim().toUpperCase() || 'CNY',
        effectiveFrom: draft.effectiveFrom,
        effectiveTo: draft.effectiveTo || null,
        note: draft.note.trim() || null,
        requestKey: createUuid(),
      };
      await api.request({
        path: editing ? `sales/price-lists/${editing.id}` : 'sales/price-lists',
        method: editing ? 'PATCH' : 'POST',
        json: body,
      });
      closeEditor();
      void refresh();
      toast.show({ type: 'success', title: t(ui('priceLists.saved')) });
    } catch (error) {
      setFormError(error);
    } finally {
      setPending(false);
    }
  };
  const disable = async (row: PriceRow): Promise<boolean> => {
    try {
      await api.request({
        path: `sales/price-lists/${row.id}/disable`,
        method: 'POST',
        json: { version: row.version, requestKey: createUuid() },
      });
      void refresh();
      toast.show({ type: 'success', title: t(ui('priceLists.disabled')) });
      return true;
    } catch (error) {
      toast.show({ type: 'error', title: errorText(error) });
      return false;
    }
  };
  const pressure =
    product && warehouse ? (
      <div className='space-y-2 rounded-lg border p-3'>
        <Pressure w={warehouse} />
        <p className='text-sm'>
          {product.name} · {t(ui('market.pressureNote'))}
        </p>
      </div>
    ) : null;
  return (
    <PageContainer>
      {marketSku && (
        <Link
          className='text-sm underline'
          to={
            '/functions/sales/overview?subjectId=' +
            subjectId +
            (params.get('pressure') === '1' ? '&pressure=1' : '') +
            '#sales-market'
          }
        >
          ← {t(ui('market.back'))}
        </Link>
      )}
      {marketSku &&
        (pressure || (
          <p role='status'>
            {t(ui(market.isPending ? 'market.loading' : 'market.noAccess'))}
          </p>
        ))}
      <PageHeader
        title={t(ui('priceLists.title'))}
        description={t(ui('priceLists.description'))}
        actions={
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              variant='outline'
              nativeButton={false}
              render={
                <Link
                  to={`/functions/sales/overview${subjectId ? `?subjectId=${encodeURIComponent(subjectId)}` : ''}#sales-price-volume-analytics`}
                />
              }
            >
              <ChartNoAxesCombined className='size-4' />
              {t('enterprise.salesAnalytics.openFromPriceList')}
            </Button>
            {canWrite ? (
              <Button
                disabled={
                  (!!marketSku && !product) ||
                  (!!filterCustomerId && !filterCustomer) ||
                  (!!skuFilterId && !filterSku)
                }
                onClick={() => route({ priceEditor: 'new' })}
              >
                <Plus /> {t(ui('priceLists.new'))}
              </Button>
            ) : null}
          </div>
        }
      />
      <ReadOnlyNotice canManage={canWrite} />
      <div className='flex flex-wrap items-end gap-3'>
        <div className='w-full sm:w-64'>
          <ReferencePicker
            label={t(ui('priceLists.customer'))}
            value={filterCustomerId}
            selected={filterCustomer}
            queryPath='sales/orders/partnerOptions'
            query={{ subjectId }}
            selectionLoading={customerOption.isFetching}
            onChange={(id) =>
              route({ priceCustomer: id, page: '', priceEditor: '' })
            }
          />
        </div>
        {!marketSku && (
          <div className='flex w-full flex-col gap-1.5 sm:w-64'>
            <ReferencePicker<Choice>
              label={t(ui('priceLists.material'))}
              value={skuFilterId}
              selectionLoading={skuOption.isFetching}
              selected={filterSku}
              queryPath='sales/orders/materialOptions'
              query={{ subjectId }}
              onChange={(id) =>
                route({ priceSku: id, page: '', priceEditor: '' })
              }
            />
          </div>
        )}
        <div className='flex w-44 flex-col gap-1.5'>
          <Label>{t(ui('priceLists.status'))}</Label>
          <StaticSelect
            label={t(ui('priceLists.status'))}
            value={status}
            onChange={(value) =>
              route({ status: value, page: '', priceEditor: '' })
            }
            items={[
              { value: '', label: t(ui('priceLists.allStatuses')) },
              { value: 'active', label: t(ui('priceListStatus.active')) },
              { value: 'inactive', label: t(ui('priceListStatus.inactive')) },
            ]}
          />
        </div>
        {(status || filterCustomerId || skuFilterId) && (
          <Button
            variant='ghost'
            onClick={() =>
              route({
                status: '',
                priceCustomer: '',
                priceSku: '',
                page: '',
                priceEditor: '',
              })
            }
          >
            {t(ui('clearFilters'))}
          </Button>
        )}
      </div>
      {query.error ? (
        <ErrorNotice error={query.error} retry={() => void query.refetch()} />
      ) : query.isLoading ? (
        <Loading />
      ) : !visibleRows.length ? (
        <EmptyState
          type={
            status || filterCustomerId || skuFilterId ? 'noMatches' : 'empty'
          }
        />
      ) : (
        <>
          <div className='overflow-x-auto rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  {showField('customerId') && (
                    <TableHead className='whitespace-nowrap'>
                      {t(ui('priceLists.customer'))}
                    </TableHead>
                  )}
                  {showField('skuId') && (
                    <TableHead className='whitespace-nowrap'>
                      {t(ui('priceLists.material'))}
                    </TableHead>
                  )}
                  {showField('unitPrice') && (
                    <TableHead className='whitespace-nowrap text-right'>
                      {t(ui('priceLists.unitPrice'))}
                    </TableHead>
                  )}
                  {showField('effectiveFrom') && (
                    <TableHead className='whitespace-nowrap'>
                      {t(ui('priceLists.effectiveFrom'))}
                    </TableHead>
                  )}
                  {showField('status') && (
                    <TableHead className='whitespace-nowrap'>
                      {t(ui('priceLists.status'))}
                    </TableHead>
                  )}
                  <TableHead className='w-px whitespace-nowrap' />
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleRows.map((row) => (
                  <TableRow key={row.id}>
                    {showField('customerId') && (
                      <TableCell
                        className='max-w-[200px]'
                        title={
                          row.customer
                            ? `${row.customer.code} · ${row.customer.name}`
                            : undefined
                        }
                      >
                        {row.customer ? (
                          <div className='min-w-0'>
                            <p className='truncate font-medium'>
                              {row.customer.name}
                            </p>
                            <p className='truncate font-mono text-xs text-muted-foreground'>
                              {row.customer.code}
                            </p>
                          </div>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                    )}
                    {showField('skuId') && (
                      <TableCell
                        className='max-w-[200px]'
                        title={
                          row.sku
                            ? `${row.sku.code} · ${row.sku.name}`
                            : undefined
                        }
                      >
                        {row.sku ? (
                          <div className='min-w-0'>
                            <p className='truncate font-medium'>
                              {row.sku.name}
                            </p>
                            <p className='truncate font-mono text-xs text-muted-foreground'>
                              {row.sku.code}
                            </p>
                          </div>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                    )}
                    {showField('unitPrice') && (
                      <TableCell
                        data-figure='key'
                        className='whitespace-nowrap text-right tabular-nums'
                      >
                        {row.unitPrice
                          ? `${formatPrice(row.unitPrice)} ${row.currency}`
                          : '—'}
                      </TableCell>
                    )}
                    {showField('effectiveFrom') && (
                      <TableCell className='whitespace-nowrap text-xs tabular-nums'>
                        <div>{row.effectiveFrom}</div>
                        {row.effectiveTo ? (
                          <div className='text-muted-foreground'>
                            → {row.effectiveTo}
                          </div>
                        ) : null}
                      </TableCell>
                    )}
                    {showField('status') && (
                      <TableCell className='whitespace-nowrap'>
                        <StatusBadge
                          tone={row.status === 'active' ? 'success' : 'neutral'}
                        >
                          {t(ui(`priceListStatus.${row.status}`))}
                        </StatusBadge>
                      </TableCell>
                    )}
                    <TableCell className='whitespace-nowrap text-right'>
                      {canWrite ? (
                        <div className='flex justify-end gap-1'>
                          <Button
                            size='sm'
                            variant='outline'
                            className='shrink-0'
                            onClick={() => route({ priceEditor: row.id })}
                          >
                            {t(ui('priceLists.edit'))}
                          </Button>
                          {row.status === 'active' ? (
                            <Button
                              size='sm'
                              variant='ghost'
                              className='shrink-0 text-destructive hover:text-destructive'
                              onClick={() => setDisablingRow(row)}
                            >
                              {t(ui('priceLists.disable'))}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination
            page={page}
            total={query.data?.meta.total ?? 0}
            pageSize={20}
            busy={query.isFetching}
            onPage={(page) => route({ page: String(page), priceEditor: '' })}
          />
        </>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!pending && !next) closeEditor();
        }}
      >
        <DialogContent className='flex flex-col overflow-hidden sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>
              {editing ? t(ui('priceLists.edit')) : t(ui('priceLists.new'))}
            </DialogTitle>
            <DialogDescription>
              {t(ui('priceLists.dialogDescription'))}
            </DialogDescription>
          </DialogHeader>
          <div className='flex min-h-0 flex-col gap-4 overflow-y-auto px-1'>
            <ReferencePicker
              label={`${t(ui('priceLists.customer'))} *`}
              value={draft.customerId}
              selected={draft.customer}
              queryPath='sales/orders/partnerOptions'
              query={{ subjectId }}
              onChange={(id, item) =>
                setDraft((current) => ({
                  ...current,
                  customerId: id,
                  customer: item ?? null,
                }))
              }
            />
            {pressure || (
              <ReferencePicker
                label={`${t(ui('priceLists.material'))} *`}
                value={draft.skuId}
                selected={draft.sku}
                queryPath='sales/orders/materialOptions'
                query={{ subjectId }}
                onChange={(id, item) =>
                  setDraft((current) => ({
                    ...current,
                    skuId: id,
                    sku: item ?? null,
                  }))
                }
              />
            )}
            <div className='grid gap-4 sm:grid-cols-2'>
              <div className='flex flex-col gap-2'>
                <Label htmlFor='price-unit'>
                  {t(ui('priceLists.unitPrice'))} *
                </Label>
                <Input
                  id='price-unit'
                  inputMode='decimal'
                  value={draft.unitPrice}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      unitPrice: event.target.value,
                    }))
                  }
                />
              </div>
              {showField('currency') && (
                <div className='flex flex-col gap-2'>
                  <Label htmlFor='price-currency'>
                    {t(ui('priceLists.currency'))}
                  </Label>
                  <Input
                    id='price-currency'
                    maxLength={3}
                    value={draft.currency}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        currency: event.target.value.toUpperCase(),
                      }))
                    }
                  />
                </div>
              )}
              <div className='flex flex-col gap-2'>
                <Label htmlFor='price-from'>
                  {t(ui('priceLists.effectiveFrom'))} *
                </Label>
                <DatePicker
                  id='price-from'
                  label={t(ui('priceLists.effectiveFrom'))}
                  value={draft.effectiveFrom}
                  onChange={(value) =>
                    setDraft((current) => ({
                      ...current,
                      effectiveFrom: value,
                    }))
                  }
                />
              </div>
              {showField('effectiveTo') && (
                <div className='flex flex-col gap-2'>
                  <Label htmlFor='price-to'>
                    {t(ui('priceLists.effectiveTo'))}
                  </Label>
                  <DatePicker
                    id='price-to'
                    label={t(ui('priceLists.effectiveTo'))}
                    value={draft.effectiveTo}
                    onChange={(value) =>
                      setDraft((current) => ({
                        ...current,
                        effectiveTo: value,
                      }))
                    }
                  />
                </div>
              )}
            </div>
            {showField('note') && (
              <div className='flex flex-col gap-2'>
                <Label htmlFor='price-note'>{t(ui('priceLists.note'))}</Label>
                <Textarea
                  id='price-note'
                  rows={2}
                  maxLength={2000}
                  value={draft.note}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      note: event.target.value,
                    }))
                  }
                />
              </div>
            )}
            {formError ? <ErrorNotice error={formError} /> : null}
          </div>
          <DialogFooter>
            <Button
              variant='outline'
              disabled={pending}
              onClick={() => closeEditor()}
            >
              {t(ui('cancel'))}
            </Button>
            <Button
              disabled={
                pending || (!!marketSku && (!product || market.isError))
              }
              onClick={() => void save()}
            >
              {t(ui('save'))}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ActionConfirmation
        open={Boolean(disablingRow)}
        onOpenChange={(next) => {
          if (!next) setDisablingRow(null);
        }}
        title={t(ui('priceLists.disableTitle'))}
        description={[
          disablingRow &&
            showField('customerId') &&
            disablingRow.customer?.name,
          disablingRow && showField('skuId') && disablingRow.sku?.name,
          disablingRow &&
            showField('unitPrice') &&
            disablingRow.unitPrice &&
            formatPrice(disablingRow.unitPrice) + ' ' + disablingRow.currency,
          disablingRow &&
            showField('effectiveFrom') &&
            disablingRow.effectiveFrom,
          t(ui('priceLists.disableConfirm')),
        ]
          .filter(Boolean)
          .join(' · ')}
        confirmLabel={t(ui('priceLists.disable'))}
        destructive
        onConfirm={() =>
          disablingRow ? disable(disablingRow) : Promise.resolve(false)
        }
      />
    </PageContainer>
  );
}
