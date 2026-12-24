import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, MoreHorizontal, Plus, RefreshCw } from 'lucide-react';
import { buildExcelCsv, downloadCsvFile } from '#lib/data-exchange';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { StatusBadge } from '#components/status-badge';
import { Alert, AlertDescription } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import { businessDate } from '#lib/business-date';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#components/ui/dropdown-menu';
import { Input } from '#components/ui/input';
import { nativeSelectClass } from '#components/native-controls';
import { Textarea } from '#components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';

type Asset = {
  id: string;
  subjectId: string;
  code: string;
  name: string;
  category: string | null;
  status: 'in_stock' | 'assigned' | 'maintenance' | 'scrapped';
  scrapPending: boolean;
  scrapReason: string | null;
  scrapDecision: 'approved' | 'rejected' | null;
  custodianEmployeeId: string | null;
  custodian: { id: string; code: string; name: string } | null;
  location: string | null;
  acquiredOn: string | null;
  originalCost: string | null;
  currency: string | null;
  sourceDocumentId: string | null;
  notes: string | null;
  version: number;
};
type Options = {
  subjects: { id: string; name: string }[];
  employees: {
    id: string;
    code: string;
    name: string;
    subjectId: string | null;
    unitName?: string | null;
  }[];
  categories: string[];
  permissions: { manage: boolean; readAll: boolean; approve: boolean };
};
type Page = {
  data: Asset[];
  meta: { page: number; pageSize: number; total: number };
};
type AssetEvent = {
  id: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  actorId: string;
  note: string | null;
  createdAt: string;
};
type AssetDetail = Asset & { events: AssetEvent[] };
type Form = {
  subjectId: string;
  code: string;
  name: string;
  category: string;
  custodianEmployeeId: string;
  location: string;
  acquiredOn: string;
  originalCost: string;
  sourceDocumentId: string;
  notes: string;
};

const suggestAssetCode = () =>
  `FA-${businessDate().replace(/-/g, '')}-${Math.floor(Math.random() * 0xffff)
    .toString(16)
    .toUpperCase()
    .padStart(4, '0')}`;

const emptyForm = (subjectId = ''): Form => ({
  subjectId,
  code: suggestAssetCode(),
  name: '',
  category: '',
  custodianEmployeeId: '',
  location: '',
  acquiredOn: businessDate(),
  originalCost: '',
  sourceDocumentId: '',
  notes: '',
});

const statusTone = (
  status: Asset['status'],
): 'info' | 'success' | 'warning' | 'neutral' =>
  status === 'assigned'
    ? 'success'
    : status === 'in_stock'
      ? 'info'
      : status === 'maintenance'
        ? 'warning'
        : 'neutral';

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const canSelectAsset = (row: Asset) =>
  row.status !== 'scrapped' && !row.scrapPending;

const formatAssetCost = (cost: string | null, currency: string | null) => {
  if (!cost) return '—';
  const num = Number(cost);
  if (!Number.isFinite(num)) return `${cost} ${currency ?? ''}`.trim();
  const formatted = num.toLocaleString('zh-CN', {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return !currency || currency.toUpperCase() === 'CNY'
    ? `¥${formatted}`
    : `${formatted} ${currency}`;
};

export default function AssetsPage() {
  const { t } = useTranslation();
  const api = useApiClient();
  const toast = useToaster();
  const queryClient = useQueryClient();
  const pageFields = usePageFieldVisibility('assets-list');
  const showField = (field: string) =>
    pageFields.visible('people.assets', field);
  const [search, setSearch] = useSearchParams();
  const subjectId = search.get('subjectId') ?? '';
  const urlAssetId = search.get('id') ?? '';
  const urlCustodian = search.get('custodianEmployeeId') ?? '';
  const urlFromReceiptId = search.get('fromReceiptId') ?? '';
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [custodianSearch, setCustodianSearch] = useState('');
  const [custodian, setCustodian] = useState(() => urlCustodian);
  const [open, setOpen] = useState(() => Boolean(urlFromReceiptId));
  const [editing, setEditing] = useState<Asset | null>(null);
  const [q, setQ] = useState('');
  const [detailId, setDetailId] = useState<string | null>(
    () => urlAssetId || null,
  );
  const [form, setForm] = useState<Form>(() => ({
    ...emptyForm(subjectId),
    ...(urlFromReceiptId
      ? {
          sourceDocumentId: urlFromReceiptId,
          name: search.get('name') ?? '',
          originalCost: search.get('cost') ?? '',
          acquiredOn: search.get('acquiredOn') || businessDate(),
          notes: search.get('notes') ?? '',
        }
      : {}),
  }));
  const [formError, setFormError] = useState('');
  const [action, setAction] = useState<{
    row: Asset;
    kind:
      | 'assign'
      | 'return'
      | 'maintenance'
      | 'completeMaintenance'
      | 'scrap'
      | 'approve'
      | 'reject';
  } | null>(null);
  const [employeeId, setEmployeeId] = useState('');
  const [note, setNote] = useState('');
  const [location, setLocation] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [bulk, setBulk] = useState<'assign' | 'return' | null>(null);
  const [bulkEmployeeId, setBulkEmployeeId] = useState('');
  const [bulkLocation, setBulkLocation] = useState('');
  const [bulkNote, setBulkNote] = useState('');
  const [bulkMessage, setBulkMessage] = useState('');
  const [employeeQuery, setEmployeeQuery] = useState('');
  const [bulkEmployeeQuery, setBulkEmployeeQuery] = useState('');
  const options = useQuery({
    retry: false,
    queryKey: ['asset-options'],
    queryFn: ({ signal }) =>
      api.request<{ data: Options }>({ path: 'assets/options', signal }),
  });
  const list = useQuery({
    retry: false,
    queryKey: ['assets', subjectId, page, status, custodian, q],
    queryFn: ({ signal }) =>
      api.request<Page>({
        path: 'assets',
        query: {
          page,
          pageSize: 20,
          ...(subjectId ? { subjectId } : {}),
          ...(status ? { status } : {}),
          ...(custodian ? { custodianEmployeeId: custodian } : {}),
          ...(q ? { q } : {}),
        },
        signal,
      }),
  });
  const inspectedId =
    detailId ||
    (action?.kind === 'scrap' && action.row.scrapDecision === 'rejected'
      ? action.row.id
      : null);
  const detail = useQuery({
    retry: false,
    enabled: !!inspectedId,
    queryKey: ['assets', 'detail', inspectedId],
    queryFn: ({ signal }) =>
      api.request<{ data: AssetDetail }>({
        path: `assets/${inspectedId}`,
        signal,
      }),
  });
  const rejection =
    action?.kind === 'scrap' &&
    action.row.scrapDecision === 'rejected' &&
    detail.data?.data.id === action.row.id &&
    detail.data.data.version === action.row.version
      ? detail.data.data.events.find((e) => e.action === 'scrap_rejected')?.note
      : null;
  const subjects = options.data?.data.subjects ?? [];
  const activeCompany = subjects.find(
    (s) => s.id === (editing?.subjectId || form.subjectId || subjectId),
  );
  const employees = options.data?.data.employees ?? [];
  const scopedEmployees = subjectId
    ? employees.filter((e) => !e.subjectId || e.subjectId === subjectId)
    : employees;
  const categories = options.data?.data.categories ?? [];
  const canManage = options.data?.data.permissions.manage ?? false;
  const canApprove = options.data?.data.permissions.approve ?? false;
  const rows = list.data?.data ?? [];
  const selectable = canManage ? rows.filter(canSelectAsset) : [];
  const selectedRows = selectable.filter((row) => selected.includes(row.id));
  const canBatchAssign =
    selected.length > 0 && selectedRows.length === selected.length;
  const canBatchReturn =
    canBatchAssign && selectedRows.every((row) => row.status === 'assigned');
  const meta = list.data?.meta;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['assets'] });
  const openCreate = () => {
    save.reset();
    setEditing(null);
    setFormError('');
    setForm(emptyForm(subjectId));
    setOpen(true);
  };
  const openEdit = (row: Asset) => {
    save.reset();
    setEditing(row);
    setFormError('');
    setForm({
      subjectId: row.subjectId,
      code: row.code,
      name: row.name,
      category: row.category ?? '',
      custodianEmployeeId: row.custodianEmployeeId ?? '',
      location: row.location ?? '',
      acquiredOn: row.acquiredOn ?? '',
      originalCost: row.originalCost ?? '',
      sourceDocumentId: row.sourceDocumentId ?? '',
      notes: row.notes ?? '',
    });
    setOpen(true);
  };
  const categoryLabel = (category: string) => {
    const key = `assets.category.${category}`;
    const label = t(key);
    return label === key ? category : label;
  };
  // Legacy rows still store the old Chinese category text. Keep that value in
  // the select so editing an unrelated field neither shows an empty choice nor
  // silently drops the category; it is only replaced when the user picks a code.
  const legacyCategory =
    form.category && !categories.includes(form.category) ? form.category : '';
  const formEmployees = employees.filter(
    (employee) => !form.subjectId || employee.subjectId === form.subjectId,
  );
  const save = useMutation({
    retry: false,
    mutationFn: () =>
      editing
        ? api.request({
            path: `assets/${editing.id}`,
            method: 'PATCH',
            json: {
              version: editing.version,
              name: form.name.trim(),
              category: form.category || null,
              location: form.location.trim() || null,
              acquiredOn: form.acquiredOn || null,
              originalCost: form.originalCost.trim() || null,
              notes: form.notes.trim() || null,
            },
          })
        : api.request({
            path: 'assets',
            method: 'POST',
            json: {
              subjectId: form.subjectId,
              ...(form.code.trim() ? { code: form.code.trim() } : {}),
              name: form.name.trim(),
              category: form.category || null,
              custodianEmployeeId: form.custodianEmployeeId || null,
              location: form.location.trim() || null,
              acquiredOn: form.acquiredOn || null,
              originalCost: form.originalCost.trim() || null,
              ...(form.sourceDocumentId.trim()
                ? { sourceDocumentId: form.sourceDocumentId.trim() }
                : {}),
              notes: form.notes.trim() || null,
            },
          }),
    onSuccess: async () => {
      setOpen(false);
      setEditing(null);
      if (urlFromReceiptId) {
        const next = new URLSearchParams();
        if (subjectId) next.set('subjectId', subjectId);
        setSearch(next, { replace: true });
      }
      toast.show({
        type: 'success',
        title: editing ? t('assets.edit') : t('assets.create'),
      });
      await refresh();
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: errorText(err),
      });
    },
  });
  const act = useMutation({
    retry: false,
    mutationFn: () => {
      if (!action) throw new Error('ASSET_ACTION_MISSING');
      const { row, kind } = action;
      const json =
        kind === 'assign'
          ? { version: row.version, employeeId, note: note.trim() || null }
          : kind === 'return'
            ? {
                version: row.version,
                location: location.trim() || null,
                note: note.trim() || null,
              }
            : kind === 'maintenance' || kind === 'completeMaintenance'
              ? { version: row.version, note: note.trim() || null }
              : kind === 'scrap'
                ? { version: row.version, reason: note.trim() }
                : {
                    version: row.version,
                    approve: kind === 'approve',
                    note: note.trim() || null,
                  };
      const path =
        kind === 'scrap'
          ? `assets/${row.id}/scrap/request`
          : kind === 'approve' || kind === 'reject'
            ? `assets/${row.id}/scrap/decision`
            : kind === 'completeMaintenance'
              ? `assets/${row.id}/complete-maintenance`
              : `assets/${row.id}/${kind}`;
      return api.request({ path, method: 'POST', json });
    },
    onSuccess: async () => {
      setAction(null);
      setEmployeeId('');
      setNote('');
      setLocation('');
      toast.show({ type: 'success', title: t('assets.save') });
      await refresh();
    },
    onError: (err) => {
      toast.show({ type: 'error', title: errorText(err) });
    },
  });
  const bulkAct = useMutation({
    retry: false,
    mutationFn: () => {
      if (!bulk || !selected.length) throw new Error('ASSET_SELECTION_EMPTY');
      const json =
        bulk === 'assign'
          ? {
              ids: selected,
              employeeId: bulkEmployeeId,
              location: bulkLocation.trim() || null,
              note: bulkNote.trim() || null,
            }
          : {
              ids: selected,
              location: bulkLocation.trim() || null,
              note: bulkNote.trim() || null,
            };
      return api.request<{ data: { updated: string[]; failed: unknown[] } }>({
        path: bulk === 'assign' ? 'assets/batch-assign' : 'assets/batch-return',
        method: 'POST',
        json,
      });
    },
    onSuccess: async (result) => {
      const updated = result.data?.updated?.length ?? 0;
      const failed = result.data?.failed?.length ?? 0;
      setSelected([]);
      setBulk(null);
      setBulkEmployeeId('');
      setBulkLocation('');
      setBulkNote('');
      setBulkMessage(
        t('assets.bulkResult', {
          updated: String(updated),
          failed: String(failed),
        }),
      );
      await refresh();
    },
  });
  const openAction = (
    row: Asset,
    kind:
      | 'assign'
      | 'return'
      | 'maintenance'
      | 'completeMaintenance'
      | 'scrap'
      | 'approve'
      | 'reject',
  ) => {
    act.reset();
    setAction({ row, kind });
    setEmployeeQuery('');
    setEmployeeId(row.custodianEmployeeId ?? '');
    setLocation(row.location ?? '');
    setNote('');
  };
  // Clearing selection when filters change is intentional; it avoids acting on
  // rows that are no longer in the visible list.
  /* eslint-disable react-hooks/set-state-in-effect, @eslint-react/set-state-in-effect */
  useEffect(() => {
    setSelected([]);
    setBulkMessage('');
  }, [subjectId, page, status, custodian, q]);
  /* eslint-enable react-hooks/set-state-in-effect, @eslint-react/set-state-in-effect */
  const error = list.error ?? options.error;
  return (
    <PageContainer>
      <PageHeader
        title={t('assets.title')}
        description={t('assets.description')}
        actions={
          <div className='flex items-center gap-2'>
            <Button
              variant='outline'
              size='icon'
              aria-label={t('assets.refresh')}
              title={t('assets.refresh')}
              onClick={() => void list.refetch()}
            >
              <RefreshCw className='size-4' />
            </Button>
            <Button
              variant='outline'
              size='sm'
              disabled={!rows.length}
              onClick={() => {
                const csv = buildExcelCsv(rows, [
                  { key: 'code', label: t('assets.fields.code') },
                  { key: 'name', label: t('assets.fields.name') },
                  { key: 'category', label: t('assets.fields.category') },
                  { key: 'location', label: t('assets.fields.location') },
                  { key: 'acquiredOn', label: t('assets.fields.acquiredOn') },
                  {
                    key: 'originalCost',
                    label: t('assets.fields.originalCost'),
                  },
                  {
                    key: 'status',
                    label: t('assets.fields.status'),
                    value: (r) => t(`assets.status.${r.status}`),
                  },
                ]);
                downloadCsvFile(`assets-${businessDate()}.csv`, csv);
              }}
            >
              <Download className='size-4' />
              {t('enterprise.print.exportExcel')}
            </Button>
            {canManage ? (
              <Button onClick={openCreate}>
                <Plus />
                {t('assets.create')}
              </Button>
            ) : null}
          </div>
        }
      />
      {options.isSuccess && (
        <ReadOnlyNotice canManage={canManage} canApprove={canApprove} />
      )}
      <div className='mb-4 flex flex-wrap items-end gap-3'>
        <label className='grid w-full gap-1 text-sm sm:w-44'>
          <span className='text-muted-foreground'>
            {t('assets.fields.status')}
          </span>
          <select
            className={nativeSelectClass}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value=''>{t('assets.allStatuses')}</option>
            <option value='in_stock'>{t('assets.status.in_stock')}</option>
            <option value='assigned'>{t('assets.status.assigned')}</option>
            <option value='maintenance'>
              {t('assets.status.maintenance')}
            </option>
            <option value='scrapped'>{t('assets.status.scrapped')}</option>
          </select>
        </label>
        <label className='grid w-full gap-1 text-sm sm:w-56'>
          <span className='text-muted-foreground'>
            {t('assets.searchPlaceholder')}
          </span>
          <Input
            value={q}
            placeholder={t('assets.searchPlaceholder')}
            onChange={(event) => {
              setQ(event.target.value);
              setPage(1);
            }}
          />
        </label>
        <Input
          className='sm:max-w-48'
          value={custodianSearch}
          placeholder={t('handoff.custodian')}
          aria-label={t('handoff.custodian')}
          onChange={(event) => setCustodianSearch(event.target.value)}
        />
        <label className='grid w-full gap-1 text-sm sm:w-44'>
          <span className='text-muted-foreground'>
            {t('assets.fields.custodian')}
          </span>
          <select
            className={nativeSelectClass}
            value={custodian}
            onChange={(event) => {
              setCustodian(event.target.value);
              setPage(1);
            }}
          >
            <option value=''>{t('assets.allCustodians')}</option>
            {scopedEmployees
              .filter(
                (e) =>
                  e.id === custodian ||
                  (e.name + ' ' + e.code)
                    .toLowerCase()
                    .includes(custodianSearch.trim().toLowerCase()),
              )
              .map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name} · {employee.code}
                </option>
              ))}
          </select>
        </label>
      </div>
      {canManage && selected.length ? (
        <div className='mb-3 flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2'>
          <span className='text-sm text-muted-foreground'>
            {t('assets.selectedCount', { count: String(selected.length) })}
          </span>
          <Button
            size='sm'
            variant='outline'
            disabled={!canBatchAssign}
            onClick={() => {
              bulkAct.reset();
              setBulk('assign');
              setBulkLocation('');
              setBulkNote('');
            }}
          >
            {t('assets.bulkAssign')}
          </Button>
          <Button
            size='sm'
            variant='outline'
            disabled={!canBatchReturn}
            onClick={() => {
              bulkAct.reset();
              setBulk('return');
              setBulkLocation('');
              setBulkNote('');
            }}
          >
            {t('assets.bulkReturn')}
          </Button>
          <Button size='sm' variant='ghost' onClick={() => setSelected([])}>
            {t('assets.clearSelection')}
          </Button>
        </div>
      ) : null}
      {bulkMessage ? (
        <p className='mb-4 text-sm text-muted-foreground'>{bulkMessage}</p>
      ) : null}
      {error ? (
        <p className='mb-4 text-sm text-destructive'>{String(error)}</p>
      ) : null}
      {list.isLoading ? (
        <p className='text-sm text-muted-foreground'>{t('assets.loading')}</p>
      ) : rows.length ? (
        <>
          <div className='overflow-x-auto rounded-lg border bg-card'>
            <Table>
              <TableHeader>
                <TableRow>
                  {canManage ? (
                    <TableHead className='w-10'>
                      <input
                        type='checkbox'
                        aria-label={t('assets.selectAll')}
                        disabled={!selectable.length}
                        checked={
                          selectable.length > 0 &&
                          selectedRows.length === selectable.length
                        }
                        onChange={(event) =>
                          setSelected(
                            event.target.checked
                              ? selectable.map((row) => row.id)
                              : [],
                          )
                        }
                      />
                    </TableHead>
                  ) : null}
                  <TableHead>{t('assets.fields.code')}</TableHead>
                  <TableHead>{t('assets.fields.name')}</TableHead>
                  {showField('category') ? (
                    <TableHead>{t('assets.fields.category')}</TableHead>
                  ) : null}
                  {showField('status') ? (
                    <TableHead>{t('assets.fields.status')}</TableHead>
                  ) : null}
                  {showField('custodianEmployeeId') ? (
                    <TableHead>{t('assets.fields.custodian')}</TableHead>
                  ) : null}
                  {showField('location') ? (
                    <TableHead>{t('assets.fields.location')}</TableHead>
                  ) : null}
                  {showField('originalCost') ? (
                    <TableHead className='whitespace-nowrap text-right'>
                      {t('assets.fields.originalCost')}
                    </TableHead>
                  ) : null}
                  <TableHead className='sticky right-0 bg-card text-right shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.08)]'>
                    {t('assets.fields.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    {canManage ? (
                      <TableCell>
                        <input
                          type='checkbox'
                          aria-label={row.code}
                          disabled={!canSelectAsset(row)}
                          checked={selected.includes(row.id)}
                          onChange={(event) =>
                            setSelected((current) =>
                              event.target.checked
                                ? [...current, row.id]
                                : current.filter((id) => id !== row.id),
                            )
                          }
                        />
                      </TableCell>
                    ) : null}
                    <TableCell className='font-mono text-xs'>
                      {row.code}
                    </TableCell>
                    <TableCell>{row.name}</TableCell>
                    {showField('category') ? (
                      <TableCell>
                        {row.category ? categoryLabel(row.category) : '—'}
                      </TableCell>
                    ) : null}
                    {showField('status') ? (
                      <TableCell>
                        <div className='inline-flex flex-wrap items-center gap-1.5'>
                          <StatusBadge tone={statusTone(row.status)}>
                            {t(`assets.status.${row.status}`)}
                          </StatusBadge>
                          {row.scrapPending ? (
                            <StatusBadge tone='warning' size='sm'>
                              {t('assets.pendingScrap')}
                            </StatusBadge>
                          ) : row.scrapDecision === 'rejected' ? (
                            <StatusBadge tone='warning' size='sm'>
                              {t('assets.event.scrap_rejected')}
                            </StatusBadge>
                          ) : null}
                        </div>
                      </TableCell>
                    ) : null}
                    {showField('custodianEmployeeId') ? (
                      <TableCell>{row.custodian?.name ?? '—'}</TableCell>
                    ) : null}
                    {showField('location') ? (
                      <TableCell>{row.location ?? '—'}</TableCell>
                    ) : null}
                    {showField('originalCost') ? (
                      <TableCell
                        data-figure='key'
                        className='whitespace-nowrap text-right tabular-nums'
                      >
                        {formatAssetCost(row.originalCost, row.currency)}
                      </TableCell>
                    ) : null}
                    <TableCell className='sticky right-0 bg-card whitespace-nowrap text-right shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.08)]'>
                      <div className='inline-flex items-center justify-end gap-1'>
                        <Button
                          size='sm'
                          variant='ghost'
                          onClick={() => setDetailId(row.id)}
                        >
                          {t('assets.detail')}
                        </Button>
                        {(row.scrapPending && canApprove) ||
                        (canManage &&
                          row.status !== 'scrapped' &&
                          !row.scrapPending) ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button
                                  size='icon-sm'
                                  variant='ghost'
                                  aria-label={t('assets.fields.actions')}
                                />
                              }
                            >
                              <MoreHorizontal className='size-4' />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                              align='end'
                              className='w-auto min-w-36'
                            >
                              {row.scrapPending && canApprove ? (
                                <>
                                  <DropdownMenuItem
                                    onClick={() => openAction(row, 'approve')}
                                  >
                                    {t('assets.approveScrap')}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    onClick={() => openAction(row, 'reject')}
                                  >
                                    {t('assets.rejectScrap')}
                                  </DropdownMenuItem>
                                </>
                              ) : (
                                <>
                                  <DropdownMenuItem
                                    onClick={() => openEdit(row)}
                                  >
                                    {t('assets.edit')}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    onClick={() => openAction(row, 'assign')}
                                  >
                                    {row.custodian
                                      ? t('assets.transfer')
                                      : t('assets.assign')}
                                  </DropdownMenuItem>
                                  {row.status === 'assigned' ? (
                                    <DropdownMenuItem
                                      onClick={() => openAction(row, 'return')}
                                    >
                                      {t('assets.return')}
                                    </DropdownMenuItem>
                                  ) : null}
                                  {row.status === 'maintenance' ? (
                                    <DropdownMenuItem
                                      onClick={() =>
                                        openAction(row, 'completeMaintenance')
                                      }
                                    >
                                      {t('assets.completeMaintenance')}
                                    </DropdownMenuItem>
                                  ) : (
                                    <DropdownMenuItem
                                      onClick={() =>
                                        openAction(row, 'maintenance')
                                      }
                                    >
                                      {t('assets.maintenance')}
                                    </DropdownMenuItem>
                                  )}
                                  <DropdownMenuItem
                                    onClick={() => openAction(row, 'scrap')}
                                  >
                                    {t('assets.scrap')}
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className='mt-4 flex items-center justify-end gap-2 text-sm'>
            <span className='text-muted-foreground'>
              {t('assets.pageOf', {
                page: meta?.page ?? page,
                pages: Math.max(1, Math.ceil((meta?.total ?? 0) / 20)),
                total: meta?.total ?? 0,
              })}
            </span>
            <Button
              size='sm'
              variant='outline'
              disabled={page <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              {t('assets.previous')}
            </Button>
            <Button
              size='sm'
              variant='outline'
              disabled={page >= Math.ceil((meta?.total ?? 0) / 20)}
              onClick={() => setPage((value) => value + 1)}
            >
              {t('assets.next')}
            </Button>
          </div>
        </>
      ) : (
        <p className='text-sm text-muted-foreground'>
          {canManage ? t('assets.empty') : t('assets.emptyReadOnly')}
        </p>
      )}
      <Dialog open={open && canManage} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing ? t('assets.edit') : t('assets.create')}
            </DialogTitle>
            <DialogDescription className='space-y-1.5'>
              <span className='block'>
                {editing ? t('assets.editHint') : t('assets.createHint')}
              </span>
              {!editing && activeCompany ? (
                <StatusBadge tone='info' size='sm'>
                  {activeCompany.name}
                </StatusBadge>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-3 sm:grid-cols-2'>
            <label className='grid gap-1 text-sm'>
              <span>{t('assets.fields.code')}</span>
              <Input
                value={form.code}
                disabled={!!editing}
                placeholder={editing ? undefined : t('assets.codePlaceholder')}
                onChange={(event) =>
                  setForm({ ...form, code: event.target.value })
                }
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span>{t('assets.fields.name')} *</span>
              <Input
                value={form.name}
                onChange={(event) => {
                  setFormError('');
                  setForm({ ...form, name: event.target.value });
                }}
              />
            </label>
            {showField('category') ? (
              <label className='grid gap-1 text-sm'>
                <span>{t('assets.fields.category')}</span>
                <select
                  className={nativeSelectClass}
                  value={form.category}
                  onChange={(event) =>
                    setForm({ ...form, category: event.target.value })
                  }
                >
                  <option value=''>{t('assets.chooseCategory')}</option>
                  {legacyCategory ? (
                    <option value={legacyCategory}>{legacyCategory}</option>
                  ) : null}
                  {categories.map((category) => (
                    <option key={category} value={category}>
                      {categoryLabel(category)}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {editing || !showField('custodianEmployeeId') ? null : (
              <label className='grid gap-1 text-sm'>
                <span>{t('assets.fields.custodian')}</span>
                <select
                  className={nativeSelectClass}
                  value={form.custodianEmployeeId}
                  onChange={(event) => {
                    const nextId = event.target.value;
                    const picked = formEmployees.find((e) => e.id === nextId);
                    setForm({
                      ...form,
                      custodianEmployeeId: nextId,
                      ...(!form.location.trim() && picked?.unitName
                        ? { location: picked.unitName }
                        : {}),
                    });
                  }}
                >
                  <option value=''>{t('assets.noCustodian')}</option>
                  {formEmployees.map((employee) => (
                    <option key={employee.id} value={employee.id}>
                      {employee.name} · {employee.code}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {showField('location') ? (
              <label className='grid gap-1 text-sm'>
                <span>{t('assets.fields.location')}</span>
                <Input
                  value={form.location}
                  onChange={(event) =>
                    setForm({ ...form, location: event.target.value })
                  }
                />
              </label>
            ) : null}
            {showField('acquiredOn') ? (
              <label className='grid gap-1 text-sm'>
                <span>{t('assets.fields.acquiredOn')}</span>
                <Input
                  type='date'
                  value={form.acquiredOn}
                  onChange={(event) =>
                    setForm({ ...form, acquiredOn: event.target.value })
                  }
                />
              </label>
            ) : null}
            {showField('originalCost') ? (
              <label className='grid gap-1 text-sm'>
                <span>{t('assets.fields.originalCost')}</span>
                <Input
                  type='number'
                  step='0.01'
                  min='0'
                  value={form.originalCost}
                  onChange={(event) =>
                    setForm({ ...form, originalCost: event.target.value })
                  }
                />
              </label>
            ) : null}
            {showField('notes') ? (
              <label className='grid gap-1 text-sm sm:col-span-2'>
                <span>{t('assets.fields.notes')}</span>
                <Textarea
                  value={form.notes}
                  onChange={(event) =>
                    setForm({ ...form, notes: event.target.value })
                  }
                />
              </label>
            ) : null}
          </div>
          {formError || save.error ? (
            <Alert variant='destructive'>
              <AlertDescription>
                {formError || errorText(save.error)}
              </AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button variant='outline' onClick={() => setOpen(false)}>
              {t('assets.cancel')}
            </Button>
            <Button
              disabled={save.isPending}
              onClick={() => {
                if (!form.name.trim()) {
                  setFormError(t('assets.nameRequired'));
                  return;
                }
                setFormError('');
                save.mutate();
              }}
            >
              {t('assets.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!action}
        onOpenChange={(value) => !value && setAction(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {action?.kind === 'assign' && action.row.custodian
                ? `${t('assets.transfer')} · ${action.row.code}`
                : action
                  ? t(`assets.action.${action.kind}`, { code: action.row.code })
                  : t('assets.actionTitle')}
            </DialogTitle>
            <DialogDescription>{t('assets.actionHint')}</DialogDescription>
          </DialogHeader>
          <div className='grid gap-3'>
            {action && (
              <div className='grid gap-1.5 rounded-md bg-muted/50 p-3 text-sm whitespace-pre-wrap wrap-anywhere'>
                <p className='font-medium'>{action.row.name}</p>
                {showField('custodianEmployeeId') && action.row.custodian && (
                  <p>
                    {t('assets.fields.custodian')} · {action.row.custodian.name}
                  </p>
                )}
                {(action.kind === 'approve' || action.kind === 'reject') &&
                  showField('scrapReason') &&
                  action.row.scrapReason && (
                    <p>
                      {t('assets.event.scrap_requested')} ·{' '}
                      {action.row.scrapReason}
                    </p>
                  )}
                {rejection && (
                  <p>
                    {t('assets.event.scrap_rejected')} · {rejection}
                  </p>
                )}
              </div>
            )}
            {action?.kind === 'assign' ? (
              <>
                <Input
                  placeholder={t('assets.employeeSearch')}
                  value={employeeQuery}
                  onChange={(event) => setEmployeeQuery(event.target.value)}
                />
                <select
                  className={nativeSelectClass}
                  value={employeeId}
                  onChange={(event) => setEmployeeId(event.target.value)}
                >
                  <option value=''>{t('assets.chooseEmployee')}</option>
                  {employees
                    .filter(
                      (employee) =>
                        employee.subjectId === action.row.subjectId &&
                        (!employeeQuery.trim() ||
                          employee.name
                            .toLowerCase()
                            .includes(employeeQuery.trim().toLowerCase()) ||
                          employee.code
                            .toLowerCase()
                            .includes(employeeQuery.trim().toLowerCase())),
                    )
                    .map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.name} · {employee.code}
                      </option>
                    ))}
                </select>
              </>
            ) : null}
            {action?.kind === 'return' ? (
              <Input
                placeholder={t('assets.fields.location')}
                value={location}
                onChange={(event) => setLocation(event.target.value)}
              />
            ) : null}
            <Textarea
              placeholder={
                action?.kind === 'scrap'
                  ? t('assets.scrapNote')
                  : action?.kind === 'approve' || action?.kind === 'reject'
                    ? t('assets.decisionNote')
                    : t('assets.fields.notes')
              }
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          {act.error ? (
            <Alert variant='destructive'>
              <AlertDescription>{errorText(act.error)}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button variant='outline' onClick={() => setAction(null)}>
              {t('assets.cancel')}
            </Button>
            <Button
              disabled={
                act.isPending ||
                (action?.kind === 'assign' && !employeeId) ||
                (action?.kind === 'scrap' && !note.trim())
              }
              onClick={() => act.mutate()}
            >
              {t('assets.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!bulk && canManage}
        onOpenChange={(value) => {
          if (!value) {
            setBulk(null);
            setBulkEmployeeQuery('');
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {bulk === 'assign'
                ? t('assets.bulkAssign')
                : t('assets.bulkReturn')}
            </DialogTitle>
            <DialogDescription>
              {t('assets.bulkHint', { count: String(selected.length) })}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-3'>
            {bulk === 'assign' ? (
              <>
                <Input
                  placeholder={t('assets.employeeSearch')}
                  value={bulkEmployeeQuery}
                  onChange={(event) => setBulkEmployeeQuery(event.target.value)}
                />
                <select
                  className={nativeSelectClass}
                  value={bulkEmployeeId}
                  onChange={(event) => setBulkEmployeeId(event.target.value)}
                >
                  <option value=''>{t('assets.chooseEmployee')}</option>
                  {employees
                    .filter((employee) => {
                      const selectedCompanies = new Set(
                        rows
                          .filter((r) => selected.includes(r.id))
                          .map((r) => r.subjectId),
                      );
                      const scopedCompany =
                        subjectId ||
                        (selectedCompanies.size === 1
                          ? [...selectedCompanies][0]
                          : '');
                      if (scopedCompany && employee.subjectId !== scopedCompany)
                        return false;
                      return (
                        !bulkEmployeeQuery.trim() ||
                        employee.name
                          .toLowerCase()
                          .includes(bulkEmployeeQuery.trim().toLowerCase()) ||
                        employee.code
                          .toLowerCase()
                          .includes(bulkEmployeeQuery.trim().toLowerCase())
                      );
                    })
                    .map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.name} · {employee.code}
                      </option>
                    ))}
                </select>
              </>
            ) : (
              <Input
                placeholder={t('assets.fields.location')}
                value={bulkLocation}
                onChange={(event) => setBulkLocation(event.target.value)}
              />
            )}
            <Textarea
              placeholder={t('assets.fields.notes')}
              value={bulkNote}
              onChange={(event) => setBulkNote(event.target.value)}
            />
          </div>
          {bulkAct.error ? (
            <Alert variant='destructive'>
              <AlertDescription>{errorText(bulkAct.error)}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button variant='outline' onClick={() => setBulk(null)}>
              {t('assets.cancel')}
            </Button>
            <Button
              disabled={
                bulkAct.isPending ||
                (bulk === 'assign'
                  ? !canBatchAssign || !bulkEmployeeId
                  : !canBatchReturn)
              }
              onClick={() => bulkAct.mutate()}
            >
              {t('assets.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!detailId}
        onOpenChange={(value) => {
          if (!value) setDetailId(null);
        }}
      >
        <DialogContent className='max-h-[85vh] overflow-y-auto'>
          <DialogHeader>
            <DialogTitle>{t('assets.detailTitle')}</DialogTitle>
            <DialogDescription>
              {detail.data?.data.code ?? ''}
            </DialogDescription>
          </DialogHeader>
          {detail.data?.data ? (
            <>
              <div className='grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2'>
                <div>
                  <span className='text-muted-foreground'>
                    {t('assets.fields.name')}
                  </span>
                  <p>{detail.data.data.name}</p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('assets.fields.category')}
                  </span>
                  <p>
                    {detail.data.data.category
                      ? categoryLabel(detail.data.data.category)
                      : '—'}
                  </p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('assets.fields.status')}
                  </span>
                  <div className='mt-0.5 flex flex-wrap items-center gap-1.5'>
                    <StatusBadge tone={statusTone(detail.data.data.status)}>
                      {t(`assets.status.${detail.data.data.status}`)}
                    </StatusBadge>
                    {detail.data.data.scrapPending ? (
                      <StatusBadge tone='warning' size='sm'>
                        {t('assets.pendingScrap')}
                      </StatusBadge>
                    ) : null}
                  </div>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('assets.fields.custodian')}
                  </span>
                  <p>{detail.data.data.custodian?.name ?? '—'}</p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('assets.fields.location')}
                  </span>
                  <p>{detail.data.data.location ?? '—'}</p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('assets.fields.acquiredOn')}
                  </span>
                  <p>{detail.data.data.acquiredOn ?? '—'}</p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('assets.fields.originalCost')}
                  </span>
                  <p className='tabular-nums'>
                    {formatAssetCost(
                      detail.data.data.originalCost,
                      detail.data.data.currency,
                    )}
                  </p>
                </div>
                {detail.data.data.sourceDocumentId ? (
                  <div>
                    <span className='text-muted-foreground'>
                      {t('assets.fields.sourceDocument')}
                    </span>
                    <p>
                      <Link
                        className='font-mono text-xs text-primary underline-offset-4 hover:underline'
                        to={`/functions/warehouse/inbounds/${detail.data.data.sourceDocumentId}${
                          detail.data.data.subjectId
                            ? `?subjectId=${encodeURIComponent(detail.data.data.subjectId)}`
                            : ''
                        }`}
                      >
                        {t('assets.viewSourceDocument')}
                      </Link>
                    </p>
                  </div>
                ) : null}
                <div className='sm:col-span-2'>
                  <span className='text-muted-foreground'>
                    {t('assets.fields.notes')}
                  </span>
                  <p>{detail.data.data.notes ?? '—'}</p>
                </div>
              </div>
              <div className='mt-4'>
                <h3 className='mb-2 text-sm font-medium'>
                  {t('assets.events')}
                </h3>
                {detail.data.data.events.length ? (
                  <ul className='grid gap-2 text-sm'>
                    {detail.data.data.events.map((event) => (
                      <li
                        key={event.id}
                        className='rounded-md border p-2 text-xs'
                      >
                        <span className='font-medium'>
                          {t(`assets.event.${event.action.toLowerCase()}`, {
                            defaultValue: event.action,
                          })}
                        </span>
                        {event.fromStatus || event.toStatus ? (
                          <span className='ml-2 text-muted-foreground'>
                            {event.fromStatus
                              ? t(`assets.status.${event.fromStatus}`, {
                                  defaultValue: event.fromStatus,
                                })
                              : '—'}{' '}
                            →{' '}
                            {event.toStatus
                              ? t(`assets.status.${event.toStatus}`, {
                                  defaultValue: event.toStatus,
                                })
                              : '—'}
                          </span>
                        ) : null}
                        <span className='ml-2 text-muted-foreground'>
                          {new Date(event.createdAt).toLocaleString()}
                        </span>
                        {event.note ? (
                          <p className='mt-1 text-muted-foreground'>
                            {event.note}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className='text-sm text-muted-foreground'>
                    {t('assets.noEvents')}
                  </p>
                )}
              </div>
            </>
          ) : (
            <p className='text-sm text-muted-foreground'>
              {t('assets.loading')}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
