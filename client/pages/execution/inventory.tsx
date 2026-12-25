import { DatePicker } from '#components/date-picker';
import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { ApiClientError, useApiClient, useToaster } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { Download, MoreHorizontal, Plus } from 'lucide-react';
import { buildExcelCsv, downloadCsvFile } from '#lib/data-exchange';
import { businessDate } from '#lib/business-date';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { Button } from '#components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#components/ui/dropdown-menu';
import { Input } from '#components/ui/input';
import { SupplyChainTable } from '#components/supply-chain-table';
import { StatusBadge } from '#components/status-badge';
import { formatStockQuantity } from '#lib/stock-quantity';
import { useUrlSearch } from '#hooks/use-url-search';
import { useExecutionCan, useExecutionQuery, ui } from './hooks.js';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import {
  EmptyState,
  ErrorNotice,
  Loading,
  Pagination,
  ReferencePicker,
  RefreshButton,
  StaticSelect,
} from './controls.js';
import { warehouseLabel, type Choice, type Page } from './model.js';
export interface InventoryRow {
  id: string;
  subjectId: string;
  warehouseId: string | null;
  transferId: string | null;
  skuId: string;
  baseUnitId: string;
  quality: string;
  quantity: string;
  reservedQuantity?: string;
  available?: string;
  deltaQuantity?: string;
  remainingQuantity?: string;
  consumedQuantity?: string;
  releasedQuantity?: string;
  revision: number;
  createdAt?: string;
  material?: {
    code?: string;
    name?: string;
    specification?: string;
    baseUnitName?: string;
  };
  warehouse?: Choice | null;
  transfer?: Choice | null;
  source?: { id: string; code: string; kind?: string } | null;
  sourceKind?: 'issue' | 'sales';
  sourceRestricted?: boolean;
  consistent?: boolean;
  ledgerQuantity?: string;
  reservationQuantity?: string;
}
export default function InventoryPage() {
  const { t, i18n } = useTranslation(),
    location = useLocation(),
    {
      searchParams: params,
      search,
      inputProps,
      updateParams,
      clear,
    } = useUrlSearch({ resetParams: ['page'] }),
    read = useExecutionCan('warehouse.inventory', 'read'),
    qualityAction = useExecutionCan('warehouse.documents', 'quality'),
    documentCreate = useExecutionCan('warehouse.documents', 'create'),
    reserve = useExecutionCan('warehouse.inventory', 'reserve'),
    release = useExecutionCan('warehouse.inventory', 'release'),
    reconcile = useExecutionCan('warehouse.inventory', 'reconcile'),
    pageFields = usePageFieldVisibility('warehouse-inventory'),
    balanceVisible = (field: string) =>
      pageFields.visible('warehouse.inventory.balance', field),
    view =
      ['balances', 'movements', 'reservations', 'reconcile'].find(
        (value) => value === params.get('view'),
      ) ?? 'balances',
    subjectId = params.get('subjectId') ?? '',
    warehouseId = params.get('warehouseId') ?? '',
    quality =
      ['qualified', 'inspection', 'frozen'].find(
        (value) => value === params.get('quality'),
      ) ?? '',
    page = Math.max(1, Math.trunc(Number(params.get('page'))) || 1),
    rawPageSize = Math.trunc(Number(params.get('pageSize'))),
    pageSize = [20, 50, 100].includes(rawPageSize) ? rawPageSize : 50,
    allowedSort =
      view === 'movements'
        ? ['occurredAt', '-occurredAt', 'deltaQuantity', '-deltaQuantity']
        : view === 'reservations'
          ? [
              'createdAt',
              '-createdAt',
              'remainingQuantity',
              '-remainingQuantity',
            ]
          : [
              'code',
              '-code',
              'quantity',
              '-quantity',
              'reservedQuantity',
              '-reservedQuantity',
              'available',
              '-available',
            ],
    orderBy = allowedSort.includes(params.get('orderBy') ?? '')
      ? params.get('orderBy')!
      : view === 'movements'
        ? '-occurredAt'
        : view === 'reservations'
          ? '-createdAt'
          : 'code',
    query = {
      subjectId,
      q: search,
      page,
      pageSize,
      orderBy,
      ...(warehouseId ? { warehouseId } : {}),
      ...(quality ? { quality } : {}),
      ...(params.get('transferId')
        ? { transferId: params.get('transferId')! }
        : {}),
      ...(view === 'movements'
        ? Object.fromEntries(
            ['from', 'to']
              .filter((key) =>
                /^\d{4}-\d{2}-\d{2}$/u.test(params.get(key) ?? ''),
              )
              .map((key) => [key, params.get(key)!]),
          )
        : {}),
      ...(params.get('skuId') ? { skuId: params.get('skuId')! } : {}),
    },
    path = `warehouse/inventory${view === 'balances' ? '' : `/${view}`}`,
    enabled = read.can && (view !== 'reconcile' || reconcile.can),
    result = useExecutionQuery<Page<InventoryRow>>(
      path,
      query,
      enabled && !!subjectId,
      true,
    ),
    warehouse = useExecutionQuery<{ data: Choice }>(
      `warehouse/inventory/warehouses/${warehouseId}`,
      { subjectId },
      read.can && !!subjectId && !!warehouseId,
    ),
    warehouseOptions = useExecutionQuery<Page<Choice>>(
      'warehouse/inventory/warehouses',
      { subjectId, page: 1, pageSize: 100 },
      read.can && !!subjectId,
    ),
    transferOptions = useExecutionQuery<Page<Choice>>(
      'warehouse/inventory/transferOptions',
      { subjectId, page: 1, pageSize: 100 },
      read.can && !!subjectId,
    ),
    terminal =
      result.error instanceof ApiClientError &&
      [401, 403, 404].includes(result.error.status),
    rows = terminal ? [] : (result.data?.data ?? []),
    total = result.data?.meta.total ?? 0,
    change = (key: string, value: string) =>
      updateParams((next) => {
        if (value) next.set(key, value);
        else next.delete(key);
        if (key !== 'page') next.delete('page');
      }),
    facts = (row: InventoryRow, kind: string) => {
      const q = new URLSearchParams(location.search);
      q.set('subjectId', row.subjectId);
      return { pathname: `${row.id}/${kind}`, search: q.toString() };
    };
  useEffect(() => {
    if (
      result.data &&
      !result.isPlaceholderData &&
      page > Math.max(1, Math.ceil(total / pageSize))
    )
      change('page', String(Math.max(1, Math.ceil(total / pageSize))));
  });
  const quantity = (field: keyof InventoryRow, row: InventoryRow) => {
      const value = row[field];
      const normalized =
        typeof value === 'string' && value.trim() !== ''
          ? value
          : field === 'reservedQuantity' || field === 'available'
            ? '0'
            : null;
      return (
        <span
          data-figure={
            field === 'available' || field === 'deltaQuantity' ? 'key' : 'value'
          }
          className='whitespace-nowrap tabular-nums'
        >
          {normalized !== null
            ? formatStockQuantity(normalized, i18n.language)
            : '—'}{' '}
          <small>{row.material?.baseUnitName ?? ''}</small>
        </span>
      );
    },
    columns: ColumnDef<InventoryRow>[] = [
      {
        id: 'code',
        accessorFn: (row) => row.material?.code,
        header: t(ui('material')),
        enableSorting: view === 'balances' || view === 'reconcile',
        cell: ({ row }) => (
          <div className='max-w-xs'>
            <p className='font-medium'>{row.original.material?.name ?? '—'}</p>
            <p className='mt-1 text-xs text-muted-foreground'>
              {[
                row.original.material?.code,
                row.original.material?.specification,
              ]
                .filter(Boolean)
                .join(' · ') || '—'}
            </p>
          </div>
        ),
      },
      {
        id: 'dimension',
        header: t(ui('warehouse')),
        enableSorting: false,
        cell: ({ row }) =>
          row.original.transfer ? (
            <div>
              <p className='text-sm'>{t(ui('transit'))}</p>
              <p className='text-xs text-muted-foreground'>
                {row.original.transfer.code}
              </p>
            </div>
          ) : (
            warehouseLabel(row.original.warehouse ?? warehouse.data?.data)
          ),
      },
      {
        id: 'quality',
        header: t(ui('quality')),
        enableSorting: false,
        cell: ({ row }) => (
          <StatusBadge
            tone={
              row.original.quality === 'qualified'
                ? 'success'
                : row.original.quality === 'inspection'
                  ? 'warning'
                  : 'neutral'
            }
          >
            {t(ui(`qualities.${row.original.quality}`))}
          </StatusBadge>
        ),
      },
      ...(view === 'movements'
        ? [
            {
              accessorKey: 'deltaQuantity',
              meta: { numeric: true },
              header: t(ui('quantity')),
              enableSorting: true,
              cell: ({ row }: { row: { original: InventoryRow } }) =>
                quantity('deltaQuantity', row.original),
            },
            {
              accessorKey: 'occurredAt',
              header: t(ui('occurredOn')),
              enableSorting: true,
              cell: ({ row }: { row: { original: InventoryRow } }) =>
                row.original.createdAt
                  ? new Date(row.original.createdAt).toLocaleString(
                      i18n.language,
                    )
                  : '—',
            },
          ]
        : view === 'reservations'
          ? [
              {
                accessorKey: 'quantity',
                meta: { numeric: true },
                header: t(ui('originalReservation')),
                enableSorting: false,
                cell: ({ row }: { row: { original: InventoryRow } }) =>
                  quantity('quantity', row.original),
              },
              {
                accessorKey: 'remainingQuantity',
                meta: { numeric: true },
                header: t(ui('reservedQuantity')),
                enableSorting: true,
                cell: ({ row }: { row: { original: InventoryRow } }) =>
                  quantity('remainingQuantity', row.original),
              },
              {
                accessorKey: 'createdAt',
                header: t(ui('createdAt')),
                enableSorting: true,
                cell: ({ row }: { row: { original: InventoryRow } }) =>
                  row.original.createdAt
                    ? new Date(row.original.createdAt).toLocaleString(
                        i18n.language,
                      )
                    : '—',
              },
            ]
          : [
              ...(balanceVisible('available')
                ? [
                    {
                      accessorKey: 'available',
                      meta: { numeric: true },
                      header: t(ui('available')),
                      enableSorting: true,
                      cell: ({ row }: { row: { original: InventoryRow } }) =>
                        quantity('available', row.original),
                    },
                  ]
                : []),
              ...(balanceVisible('quantity')
                ? [
                    {
                      accessorKey: 'quantity',
                      meta: { numeric: true },
                      header: t(ui('onHand')),
                      enableSorting: true,
                      cell: ({ row }: { row: { original: InventoryRow } }) =>
                        quantity('quantity', row.original),
                    },
                  ]
                : []),
              ...(balanceVisible('reservedQuantity')
                ? [
                    {
                      accessorKey: 'reservedQuantity',
                      meta: { numeric: true },
                      header: t(ui('reservedQuantity')),
                      enableSorting: true,
                      cell: ({ row }: { row: { original: InventoryRow } }) =>
                        quantity('reservedQuantity', row.original),
                    },
                  ]
                : []),
            ]),
      ...(view === 'reconcile'
        ? [
            {
              id: 'consistent',
              header: t(ui('reconcile')),
              enableSorting: false,
              cell: ({ row }: { row: { original: InventoryRow } }) => (
                <StatusBadge
                  tone={row.original.consistent ? 'success' : 'warning'}
                >
                  {t(
                    ui(row.original.consistent ? 'consistent' : 'inconsistent'),
                  )}
                </StatusBadge>
              ),
            },
          ]
        : view === 'movements' || view === 'reservations'
          ? [
              {
                id: 'source',
                header: t(ui('source')),
                enableSorting: false,
                cell: ({ row }: { row: { original: InventoryRow } }) => {
                  const src = row.original.source;
                  if (!src) {
                    return row.original.sourceRestricted
                      ? t(ui('restricted'))
                      : '—';
                  }
                  const suffix = row.original.subjectId
                    ? `?subjectId=${encodeURIComponent(row.original.subjectId)}`
                    : '';
                  const to =
                    row.original.sourceKind === 'issue'
                      ? `/functions/requisitions/requests/${src.id}${suffix}`
                      : row.original.sourceKind === 'sales'
                        ? `/functions/sales/orders/${src.id}${suffix}`
                        : src.kind &&
                            [
                              'issue',
                              'salesShipment',
                              'productionIssue',
                              'purchaseReturn',
                              'transferDispatch',
                              'loss',
                            ].includes(src.kind)
                          ? `/functions/warehouse/outbounds/${src.id}${suffix}`
                          : `/functions/warehouse/inbounds/${src.id}${suffix}`;
                  return (
                    <Link
                      className='font-medium text-primary underline-offset-4 hover:underline'
                      to={to}
                    >
                      {src.code}
                    </Link>
                  );
                },
              },
            ]
          : []),
      {
        id: 'actions',
        header: t(ui('view')),
        enableSorting: false,
        cell: ({ row }) =>
          view === 'balances' || view === 'reconcile' ? (
            <div className='flex items-center gap-1'>
              <Button
                variant='ghost'
                size='sm'
                className='shrink-0'
                nativeButton={false}
                render={<Link to={facts(row.original, 'movements')} />}
              >
                {t(ui('movements'))}
              </Button>
              {!row.original.transferId && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant='ghost'
                        size='icon-sm'
                        aria-label={t(ui('rowActions'), {
                          name:
                            row.original.material?.name ??
                            row.original.material?.code ??
                            '',
                        })}
                      />
                    }
                  >
                    <MoreHorizontal />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align='end' className='w-auto min-w-36'>
                    {qualityAction.can && documentCreate.can && (
                      <DropdownMenuItem
                        render={
                          <Link
                            to={{
                              pathname: '/functions/warehouse/inbounds/new',
                              search: new URLSearchParams({
                                subjectId: row.original.subjectId,
                                warehouseId: row.original.warehouseId ?? '',
                                kind: 'qualityTransfer',
                              }).toString(),
                            }}
                          />
                        }
                      >
                        {t(ui('actions.quality'))}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      render={<Link to={facts(row.original, 'reservations')} />}
                    >
                      {t(ui('reservations'))}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          ) : view === 'reservations' &&
            release.can &&
            row.original.remainingQuantity !== '0' ? (
            <Button
              variant='outline'
              size='sm'
              disabled={result.isPlaceholderData}
              nativeButton={false}
              render={
                <Link
                  to={{
                    pathname: `${row.original.id}/release`,
                    search: location.search,
                  }}
                />
              }
            >
              {t(ui('release'))}
            </Button>
          ) : null,
      },
    ];
  const api = useApiClient();
  const toast = useToaster();
  const [exporting, setExporting] = useState(false);
  const handleExportInventory = async () => {
    if (!subjectId) return;
    setExporting(true);
    try {
      const all: InventoryRow[] = [];
      let currentPage = 1;
      const chunkSize = 100;
      for (;;) {
        const res = await api.request<Page<InventoryRow>>({
          path,
          query: {
            ...query,
            page: currentPage,
            pageSize: chunkSize,
          },
        });
        const batch = res.data ?? [];
        all.push(...batch);
        if (batch.length < chunkSize || all.length >= res.meta.total) break;
        currentPage += 1;
      }
      const csv = buildExcelCsv(all, [
        {
          key: 'warehouse',
          label: t('enterprise.print.warehouse'),
          value: (r) => r.warehouse?.name ?? r.transfer?.name ?? '',
        },
        {
          key: 'skuCode',
          label: t('enterprise.print.colCode'),
          value: (r) => r.material?.code ?? '',
        },
        {
          key: 'skuName',
          label: t('enterprise.print.colName'),
          value: (r) => r.material?.name ?? '',
        },
        {
          key: 'quality',
          label: t(ui('quality')),
          value: (r) => t(ui(`qualities.${r.quality}`)),
        },
        {
          key: 'unit',
          label: t('enterprise.print.colUnit'),
          value: (r) => r.material?.baseUnitName ?? '',
        },
        ...(view === 'movements'
          ? [{ key: 'deltaQuantity', label: t(ui('quantity')) }]
          : view === 'reservations'
            ? [
                { key: 'quantity', label: t(ui('originalReservation')) },
                { key: 'remainingQuantity', label: t(ui('reservedQuantity')) },
              ]
            : [
                { key: 'quantity', label: t('enterprise.print.colQty') },
                { key: 'reservedQuantity', label: t(ui('reservedQuantity')) },
                { key: 'available', label: t(ui('available')) },
              ].filter((column) => balanceVisible(column.key))),
        ...(view === 'movements' || view === 'reservations'
          ? [
              { key: 'createdAt', label: t(ui('createdAt')) },
              {
                key: 'source',
                label: t(ui('source')),
                value: (r: InventoryRow) => r.source?.code ?? '',
              },
            ]
          : []),
        ...(view === 'reconcile'
          ? [
              {
                key: 'consistent',
                label: t(ui('reconcile')),
                value: (r: InventoryRow) =>
                  t(ui(r.consistent ? 'consistent' : 'inconsistent')),
              },
            ]
          : []),
      ]);
      downloadCsvFile(`inventory-${view}-${businessDate()}.csv`, csv);
    } catch (err) {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setExporting(false);
    }
  };
  return (
    <>
      <PageContainer>
        <PageHeader
          title={t(ui('inventory'))}
          description={t(ui('inventoryHint'))}
          actions={
            <>
              <RefreshButton
                busy={result.isFetching}
                onClick={() => void result.refetch()}
              />
              {read.can && subjectId && (
                <Button
                  variant='outline'
                  size='sm'
                  disabled={exporting || !rows.length}
                  onClick={() => void handleExportInventory()}
                >
                  <Download className='size-4' />
                  {exporting
                    ? t('common.exporting')
                    : t('enterprise.print.exportExcel')}
                </Button>
              )}
              {reserve.can && (
                <Button
                  nativeButton={false}
                  render={
                    <Link
                      to={{ pathname: 'reserve', search: location.search }}
                    />
                  }
                >
                  <Plus />
                  {t(ui('reserve'))}
                </Button>
              )}
            </>
          }
        />
        <ReadOnlyNotice canManage={reserve.can || documentCreate.can} />
        {read.isPending ? (
          <Loading kind='table' />
        ) : !read.can ? (
          <EmptyState type='restricted' />
        ) : (
          <>
            <div className='flex flex-wrap items-end gap-3'>
              {subjectId && (
                <>
                  {warehouseOptions.data &&
                  warehouseOptions.data.meta.total <= 100 ? (
                    <label className='grid w-full shrink-0 gap-1 text-sm sm:w-44'>
                      <span className='text-muted-foreground'>
                        {t(ui('warehouse'))}
                      </span>
                      <StaticSelect
                        label={t(ui('warehouse'))}
                        value={warehouseId}
                        items={[
                          { value: '', label: t(ui('allWarehouses')) },
                          ...warehouseOptions.data.data.map((item) => ({
                            value: item.id,
                            label: warehouseLabel(item),
                          })),
                          ...(warehouseId &&
                          warehouse.data?.data &&
                          !warehouseOptions.data.data.some(
                            (item) => item.id === warehouseId,
                          )
                            ? [
                                {
                                  value: warehouseId,
                                  label: warehouseLabel(warehouse.data.data),
                                },
                              ]
                            : []),
                        ]}
                        onChange={(value) => change('warehouseId', value)}
                      />
                    </label>
                  ) : (
                    <div className='w-full sm:w-44'>
                      <ReferencePicker<Choice>
                        label={t(ui('warehouse'))}
                        queryPath='warehouse/inventory/warehouses'
                        query={{ subjectId }}
                        value={warehouseId}
                        selected={warehouse.data?.data}
                        onChange={(value) => change('warehouseId', value)}
                      />
                    </div>
                  )}
                  {transferOptions.data &&
                  transferOptions.data.meta.total <= 100 ? (
                    <label className='grid w-full shrink-0 gap-1 text-sm sm:w-44'>
                      <span className='text-muted-foreground'>
                        {t(ui('transfer'))}
                      </span>
                      <StaticSelect
                        label={t(ui('transfer'))}
                        value={params.get('transferId') ?? ''}
                        items={[
                          { value: '', label: t(ui('allTransfers')) },
                          ...transferOptions.data.data.map((item) => ({
                            value: item.id,
                            label: item.code ?? item.name ?? item.id,
                          })),
                        ]}
                        onChange={(value) => change('transferId', value)}
                      />
                    </label>
                  ) : (
                    <div className='w-full sm:w-44'>
                      <ReferencePicker<Choice>
                        label={t(ui('transfer'))}
                        queryPath='warehouse/inventory/transferOptions'
                        query={{ subjectId }}
                        value={params.get('transferId') ?? ''}
                        selectedLabel={(value) => value.code}
                        onChange={(value) => change('transferId', value)}
                      />
                    </div>
                  )}
                  {view === 'movements' &&
                    ['from', 'to'].map((key) => (
                      <label
                        key={key}
                        className='grid w-full gap-1 text-sm sm:w-40'
                      >
                        <span className='text-muted-foreground'>
                          {t(ui(key))}
                        </span>
                        <DatePicker
                          label={t(ui(key))}
                          placeholder={t(ui(key))}
                          value={params.get(key) ?? ''}
                          onChange={(value) => change(key, value)}
                        />
                      </label>
                    ))}
                  <label className='grid w-full gap-1 text-sm sm:min-w-48 sm:flex-1'>
                    <span className='text-muted-foreground'>
                      {t(ui('searchMaterials'))}
                    </span>
                    <Input
                      {...inputProps}
                      aria-label={t(ui('searchMaterials'))}
                      placeholder={t(ui('searchMaterials'))}
                      maxLength={200}
                    />
                  </label>
                  <label className='grid w-full shrink-0 gap-1 text-sm sm:w-40'>
                    <span className='text-muted-foreground'>
                      {t(ui('quality'))}
                    </span>
                    <StaticSelect
                      label={t(ui('quality'))}
                      value={quality}
                      items={[
                        { value: '', label: t(ui('allQualities')) },
                        ...['qualified', 'inspection', 'frozen'].map(
                          (value) => ({
                            value,
                            label: t(ui(`qualities.${value}`)),
                          }),
                        ),
                      ]}
                      onChange={(value) => change('quality', value)}
                    />
                  </label>
                  {(search ||
                    warehouseId ||
                    quality ||
                    params.get('transferId') ||
                    params.get('from') ||
                    params.get('to')) && (
                    <Button
                      variant='ghost'
                      onClick={() =>
                        clear((next) => {
                          for (const key of [
                            'warehouseId',
                            'quality',
                            'skuId',
                            'transferId',
                            'from',
                            'to',
                            'page',
                          ])
                            next.delete(key);
                        })
                      }
                    >
                      {t(ui('clearFilters'))}
                    </Button>
                  )}
                </>
              )}
            </div>
            <nav
              className='flex flex-wrap gap-1 border-b pb-2'
              aria-label={t(ui('inventoryViews'))}
            >
              {[
                'balances',
                'movements',
                'reservations',
                ...(reconcile.can ? ['reconcile'] : []),
              ].map((value) => (
                <Button
                  key={value}
                  variant={view === value ? 'secondary' : 'ghost'}
                  aria-current={view === value ? 'page' : undefined}
                  onClick={() =>
                    updateParams((next) => {
                      next.set('view', value);
                      next.delete('page');
                      next.delete('orderBy');
                    })
                  }
                >
                  {t(ui(value === 'balances' ? 'inventory' : value))}
                </Button>
              ))}
            </nav>
            {!enabled ? (
              <EmptyState type='restricted' />
            ) : (
              <>
                {result.error && (
                  <ErrorNotice
                    error={result.error}
                    retry={() => void result.refetch()}
                  />
                )}{' '}
                {result.isStaleFallback && (
                  <p className='text-sm text-muted-foreground'>
                    {t(ui('previousResults'))}
                  </p>
                )}
                {result.isPending ? (
                  <Loading kind='table' />
                ) : (
                  !terminal && (
                    <>
                      <SupplyChainTable
                        rows={rows}
                        columns={columns}
                        total={total}
                        page={page}
                        pageSize={pageSize}
                        sorting={[
                          {
                            id: orderBy.replace(/^-/u, ''),
                            desc: orderBy.startsWith('-'),
                          },
                        ]}
                        onSorting={(sorting) => {
                          const current = sorting[0];
                          change(
                            'orderBy',
                            current
                              ? `${current.desc ? '-' : ''}${current.id}`
                              : allowedSort[0],
                          );
                        }}
                        busy={result.isFetching}
                        empty={
                          <EmptyState
                            type={
                              search ||
                              quality ||
                              warehouseId ||
                              params.get('skuId')
                                ? 'noMatches'
                                : 'empty'
                            }
                          />
                        }
                      />
                      <div className='flex flex-wrap items-center justify-between gap-3'>
                        {total > 0 ? (
                          <div className='flex items-center gap-2 text-sm'>
                            <span className='text-muted-foreground'>
                              {t(ui('pageSize'))}
                            </span>
                            <div className='w-28'>
                              <StaticSelect
                                label={t(ui('pageSize'))}
                                value={String(pageSize)}
                                items={[20, 50, 100].map((size) => ({
                                  value: String(size),
                                  label: t(ui('perPage'), { count: size }),
                                }))}
                                onChange={(value) => change('pageSize', value)}
                              />
                            </div>
                          </div>
                        ) : (
                          <div />
                        )}
                        <Pagination
                          page={page}
                          pageSize={pageSize}
                          total={total}
                          busy={result.isFetching}
                          onPage={(value) => change('page', String(value))}
                        />
                      </div>
                    </>
                  )
                )}
              </>
            )}
          </>
        )}
      </PageContainer>
      <Outlet />
    </>
  );
}
