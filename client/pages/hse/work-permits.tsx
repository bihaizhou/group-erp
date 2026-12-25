import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useAuthentication } from '@nocobase/app-plugin-authentication/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileCheck2, Plus, Printer } from 'lucide-react';
import { buildExcelCsv, downloadCsvFile } from '#lib/data-exchange';
import { printHseWorkPermit } from '#lib/erp-print';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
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
import {
  HseErrorNotice,
  HseLoading,
  HseRefresh,
  HseSelect,
  HseStatus,
} from './controls.js';
import { nativeSelectClass } from '#components/native-controls';
import { businessDate } from '#lib/business-date';
import {
  workPermitStatusKeys,
  workPermitTypeKeys,
  type HseOptions,
  type HsePage,
  type HseWorkPermit,
} from './model.js';

const localInput = (value: string) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const suggestPermitNo = () =>
  `WP-${businessDate().replace(/-/g, '')}-${Math.floor(Math.random() * 0xffff)
    .toString(16)
    .toUpperCase()
    .padStart(4, '0')}`;

const emptyForm = () => ({
  subjectId: '',
  unitId: '',
  permitNo: '',
  type: 'hot_work',
  workDescription: '',
  location: '',
  validFrom: localInput(new Date().toISOString()),
  validTo: localInput(new Date(Date.now() + 8 * 3600 * 1000).toISOString()),
  riskMeasures: '',
});

const lines = (value: string) =>
  value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

export default function HseWorkPermitsPage() {
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const toast = useToaster();
  const { session } = useAuthentication();
  const currentUserId = session?.user?.id ?? '';
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const subjectId = params.get('subjectId') ?? '';
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState(
    () => params.get('status') ?? '',
  );
  const [typeFilter, setTypeFilter] = useState('');
  const [open, setOpen] = useState(false);
  const [detailRowState, setDetailRowState] = useState<HseWorkPermit | null>(
    null,
  );
  const [dismissedUrlId, setDismissedUrlId] = useState('');
  const [editing, setEditing] = useState<HseWorkPermit | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [validationError, setValidationError] = useState('');
  const [transition, setTransition] = useState<{
    row: HseWorkPermit;
    action: 'submit' | 'approve' | 'reject' | 'close';
  } | null>(null);
  const [note, setNote] = useState('');
  const pageFields = usePageFieldVisibility('hse-work-permits');
  const showField = (field: string) =>
    pageFields.visible('hse.workPermit', field);
  const options = useQuery({
    retry: false,
    queryKey: ['hse-options'],
    queryFn: ({ signal }) =>
      api.request<{ data: HseOptions }>({ path: 'hse/options', signal }),
  });
  const list = useQuery({
    retry: false,
    queryKey: ['hse-work-permits', subjectId, page, statusFilter, typeFilter],
    queryFn: ({ signal }) =>
      api.request<HsePage<HseWorkPermit>>({
        path: 'hse/work-permits',
        query: {
          ...(subjectId ? { subjectId } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(typeFilter ? { type: typeFilter } : {}),
          page,
          pageSize: 20,
        },
        signal,
      }),
  });
  const canManage = options.data?.data.permissions.manage ?? false;
  const canApprove = options.data?.data.permissions.approve ?? false;
  const currentEmployeeId = options.data?.data.currentEmployeeId ?? '';
  const currentEmployee = (options.data?.data.employees ?? []).find(
    (emp) => emp.id === currentEmployeeId,
  );
  const urlId = params.get('id') ?? '';
  const activeCompany = (options.data?.data.subjects ?? []).find(
    (s) => s.id === (editing?.subjectId || form.subjectId || subjectId),
  );
  const units = useMemo(
    () =>
      (options.data?.data.units ?? []).filter(
        (unit) => !form.subjectId || unit.subjectId === form.subjectId,
      ),
    [options.data?.data.units, form.subjectId],
  );
  const save = useMutation({
    retry: false,
    mutationFn: async (submitAfter: boolean) => {
      const json = {
        unitId: form.unitId || null,
        workDescription: form.workDescription,
        location: form.location,
        validFrom: new Date(form.validFrom).toISOString(),
        validTo: new Date(form.validTo).toISOString(),
        riskMeasures: lines(form.riskMeasures),
      };
      const res = editing
        ? await api.request<{ data?: HseWorkPermit }>({
            path: `hse/work-permits/${editing.id}`,
            method: 'PATCH',
            json: { ...json, version: editing.version },
          })
        : await api.request<{ data?: HseWorkPermit }>({
            path: 'hse/work-permits',
            method: 'POST',
            json: {
              ...json,
              subjectId: form.subjectId,
              permitNo: form.permitNo,
              type: form.type,
            },
          });
      if (submitAfter && res?.data?.id && res.data.status === 'draft') {
        await api.request({
          path: `hse/work-permits/${res.data.id}/transitions`,
          method: 'POST',
          json: {
            version: res.data.version,
            action: 'submit',
          },
        });
      }
      return res;
    },
    onSuccess: () => {
      setOpen(false);
      setEditing(null);
      setForm(emptyForm());
      toast.show({
        type: 'success',
        title: t('hse.save'),
      });
      void queryClient.invalidateQueries({ queryKey: ['hse-work-permits'] });
      void queryClient.invalidateQueries({ queryKey: ['hse-overview'] });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });
  const advance = useMutation({
    retry: false,
    mutationFn: () => {
      if (!transition) throw new Error('No transition selected');
      return api.request({
        path: `hse/work-permits/${transition.row.id}/transitions`,
        method: 'POST',
        json: {
          version: transition.row.version,
          action: transition.action,
          note: note.trim() || undefined,
        },
      });
    },
    onSuccess: () => {
      const doneAction = transition?.action;
      setTransition(null);
      toast.show({
        type: 'success',
        title: doneAction ? t(`hse.permitAction.${doneAction}`) : t('hse.save'),
      });
      void queryClient.invalidateQueries({ queryKey: ['hse-work-permits'] });
      void queryClient.invalidateQueries({ queryKey: ['hse-overview'] });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });
  const openCreate = () => {
    setEditing(null);
    setValidationError('');
    const subjects = options.data?.data.subjects ?? [];
    const defaultSubjectId =
      subjectId ||
      currentEmployee?.subjectId ||
      (subjects.length === 1 ? subjects[0].id : '');
    const companyUnits = (options.data?.data.units ?? []).filter(
      (unit) => !defaultSubjectId || unit.subjectId === defaultSubjectId,
    );
    const defaultUnit =
      (currentEmployee?.unitId &&
      (!defaultSubjectId || currentEmployee.subjectId === defaultSubjectId)
        ? currentEmployee.unitId
        : '') || (companyUnits.length === 1 ? companyUnits[0].id : '');
    const base = emptyForm();
    setForm({
      ...base,
      subjectId: defaultSubjectId,
      unitId: defaultUnit,
      permitNo: suggestPermitNo(),
      riskMeasures: t(`hse.permitTemplates.${base.type}`),
    });
    setOpen(true);
  };
  const openEdit = (row: HseWorkPermit) => {
    setEditing(row);
    setForm({
      subjectId: row.subjectId,
      unitId: row.unitId ?? '',
      permitNo: row.permitNo,
      type: row.type,
      workDescription: row.workDescription,
      location: row.location,
      validFrom: localInput(row.validFrom),
      validTo: localInput(row.validTo),
      riskMeasures: row.riskMeasures.join('\n'),
    });
    setOpen(true);
  };
  const openTransition = (
    row: HseWorkPermit,
    action: 'submit' | 'approve' | 'reject' | 'close',
  ) => {
    setNote('');
    setTransition({ row, action });
  };
  const knownErrorCodes = [
    'PERMISSION_DENIED',
    'SUBJECT_REQUIRED',
    'UNIT_NOT_IN_COMPANY',
    'PERMIT_STATE',
    'PERMIT_SELF_APPROVAL',
    'PERMIT_PERIOD_INVALID',
    'PERMIT_NO_DUPLICATE',
    'REJECT_REASON_REQUIRED',
    'HSE_CONFLICT',
    'HSE_FORBIDDEN',
    'HSE_NOT_FOUND',
  ];
  const errorText = (error: unknown) => {
    if (error instanceof Error && error.message) {
      return knownErrorCodes.includes(error.message)
        ? t(`hse.error.${error.message}`)
        : error.message;
    }
    return t('hse.saveFailed');
  };
  const rows = useMemo(() => list.data?.data ?? [], [list.data?.data]);
  const detailRow =
    detailRowState ??
    (urlId && dismissedUrlId !== urlId
      ? (rows.find((r) => r.id === urlId) ?? null)
      : null);
  const setDetailRow = (next: HseWorkPermit | null) => {
    setDetailRowState(next);
    if (!next && urlId) setDismissedUrlId(urlId);
  };
  const total = list.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / 20));
  const visibleStatusKeys =
    !canManage && canApprove
      ? workPermitStatusKeys.filter((key) => key !== 'draft')
      : workPermitStatusKeys;
  const set = (key: keyof ReturnType<typeof emptyForm>, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  const stamp = (value: string | null) =>
    value
      ? new Date(value).toLocaleString(i18n.language, {
          dateStyle: 'short',
          timeStyle: 'short',
        })
      : '—';
  return (
    <PageContainer>
      <PageHeader
        title={t('hse.workPermits')}
        description={t('hse.workPermitsDescription')}
        actions={
          <>
            <HseRefresh
              busy={list.isFetching}
              onClick={() => void list.refetch()}
            />
            <Button
              variant='outline'
              size='sm'
              disabled={!rows.length}
              onClick={() => {
                const csv = buildExcelCsv(rows, [
                  { key: 'permitNo', label: t('enterprise.print.permitNo') },
                  {
                    key: 'type',
                    label: t('enterprise.print.permitType'),
                    value: (r) => t(`hse.workPermitType.${r.type}`),
                  },
                  { key: 'location', label: t('enterprise.print.location') },
                  {
                    key: 'workDescription',
                    label: t('enterprise.print.content'),
                  },
                  { key: 'validFrom', label: t('hse.fields.validFrom') },
                  { key: 'validTo', label: t('hse.fields.validTo') },
                  {
                    key: 'status',
                    label: t('enterprise.print.status'),
                    value: (r) => t(`hse.status.${r.status}`),
                  },
                ]);
                downloadCsvFile(`work-permits-${businessDate()}.csv`, csv);
              }}
            >
              <Download className='size-4' />
              {t('enterprise.print.exportExcel')}
            </Button>
            {canManage ? (
              <Button onClick={openCreate}>
                <Plus />
                {t('hse.createWorkPermit')}
              </Button>
            ) : null}
          </>
        }
      />
      {options.isSuccess && (
        <ReadOnlyNotice canManage={canManage} canApprove={canApprove} />
      )}
      <div className='flex flex-wrap items-end gap-3'>
        <label className='grid w-full gap-1 text-sm sm:w-36'>
          <span>{t('hse.fields.status')}</span>
          <select
            className={nativeSelectClass}
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value=''>{t('hse.allStatus')}</option>
            {visibleStatusKeys.map((key) => (
              <option key={key} value={key}>
                {t(`hse.status.${key}`)}
              </option>
            ))}
          </select>
        </label>
        <label className='grid w-full gap-1 text-sm sm:w-40'>
          <span>{t('hse.fields.permitType')}</span>
          <select
            className={nativeSelectClass}
            value={typeFilter}
            onChange={(event) => {
              setTypeFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value=''>{t('hse.allType')}</option>
            {workPermitTypeKeys.map((key) => (
              <option key={key} value={key}>
                {t(`hse.workPermitType.${key}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {list.isError ? (
        <HseErrorNotice error={list.error} retry={() => void list.refetch()} />
      ) : list.isLoading ? (
        <HseLoading />
      ) : rows.length ? (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                {showField('permitNo') ? (
                  <TableHead>{t('hse.fields.permitNo')}</TableHead>
                ) : null}
                {showField('type') ? (
                  <TableHead>{t('hse.fields.permitType')}</TableHead>
                ) : null}
                <TableHead>{t('hse.fields.subject')}</TableHead>
                {showField('location') ? (
                  <TableHead>{t('hse.fields.location')}</TableHead>
                ) : null}
                {showField('validFrom') ? (
                  <TableHead>{t('hse.fields.validFrom')}</TableHead>
                ) : null}
                {showField('validTo') ? (
                  <TableHead>{t('hse.fields.validTo')}</TableHead>
                ) : null}
                {showField('approverId') ? (
                  <TableHead>{t('hse.fields.approver')}</TableHead>
                ) : null}
                {showField('status') ? (
                  <TableHead>{t('hse.fields.status')}</TableHead>
                ) : null}
                <TableHead className='text-right'>
                  {t('hse.fields.actions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  {showField('permitNo') ? (
                    <TableCell>{row.permitNo}</TableCell>
                  ) : null}
                  {showField('type') ? (
                    <TableCell>{t(`hse.workPermitType.${row.type}`)}</TableCell>
                  ) : null}
                  <TableCell>{row.subjectName || '—'}</TableCell>
                  {showField('location') ? (
                    <TableCell className='max-w-48 truncate'>
                      {row.location}
                    </TableCell>
                  ) : null}
                  {showField('validFrom') ? (
                    <TableCell>{stamp(row.validFrom)}</TableCell>
                  ) : null}
                  {showField('validTo') ? (
                    <TableCell>{stamp(row.validTo)}</TableCell>
                  ) : null}
                  {showField('approverId') ? (
                    <TableCell>
                      {row.approverName
                        ? row.approverName
                        : row.approverId
                          ? (options.data?.data.employees.find(
                              (employee) => employee.id === row.approverId,
                            )?.name ?? row.approverId)
                          : '—'}
                    </TableCell>
                  ) : null}
                  {showField('status') ? (
                    <TableCell>
                      <HseStatus status={row.status} />
                    </TableCell>
                  ) : null}
                  <TableCell className='whitespace-nowrap text-right'>
                    <div className='inline-flex items-center justify-end gap-1'>
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => setDetailRow(row)}
                      >
                        {t('hse.detail')}
                      </Button>
                      <Button
                        size='sm'
                        variant='ghost'
                        title={t('enterprise.print.printPermit')}
                        onClick={() =>
                          printHseWorkPermit({
                            title: t('enterprise.print.permitTitle'),
                            permitNo: row.permitNo,
                            permitType: t(`hse.workPermitType.${row.type}`),
                            status: t(`hse.status.${row.status}`),
                            location: row.location,
                            workContent: row.workDescription,
                            startAt: stamp(row.validFrom),
                            endAt: stamp(row.validTo),
                            applicantName: row.applicantName ?? '',
                            approverName: row.approverName ?? '',
                            safetyMeasures: row.riskMeasures.join('\n'),
                            labels: {
                              permitNo: t('enterprise.print.permitNo'),
                              type: t('enterprise.print.permitType'),
                              status: t('enterprise.print.status'),
                              location: t('enterprise.print.location'),
                              window: t('enterprise.print.window'),
                              applicant: t('enterprise.print.applicant'),
                              approver: t('enterprise.print.approver'),
                              content: t('enterprise.print.content'),
                              safetyMeasures: t(
                                'enterprise.print.safetyMeasures',
                              ),
                              printedAt: t('enterprise.print.printedAt'),
                              signApplicant: t('enterprise.print.applicant'),
                              signSafety: t('enterprise.print.signSafety'),
                              signApprover: t('enterprise.print.approver'),
                              signClosure: t('enterprise.print.signClosure'),
                            },
                            locale: i18n.language,
                          })
                        }
                      >
                        <Printer className='size-3.5' />
                      </Button>
                      {(row.status === 'draft' || row.status === 'rejected') &&
                      canManage ? (
                        <>
                          <Button
                            size='sm'
                            variant='ghost'
                            onClick={() => openEdit(row)}
                          >
                            {t('hse.edit')}
                          </Button>
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => openTransition(row, 'submit')}
                          >
                            {t('hse.action.submitApproval')}
                          </Button>
                        </>
                      ) : row.status === 'submitted' &&
                        canApprove &&
                        row.applicantId !== currentUserId ? (
                        <>
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => openTransition(row, 'reject')}
                          >
                            {t('hse.action.reject')}
                          </Button>
                          <Button
                            size='sm'
                            onClick={() => openTransition(row, 'approve')}
                          >
                            {t('hse.action.approve')}
                          </Button>
                        </>
                      ) : row.status === 'approved' &&
                        (canManage || canApprove) ? (
                        <Button
                          size='sm'
                          variant='outline'
                          onClick={() => openTransition(row, 'close')}
                        >
                          {t('hse.action.closePermit')}
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className='flex items-center justify-end gap-2 text-sm'>
            <span className='text-muted-foreground'>
              {t('hse.pageOf', { page, pages, total })}
            </span>
            <Button
              variant='outline'
              size='sm'
              disabled={page <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              {t('hse.previous')}
            </Button>
            <Button
              variant='outline'
              size='sm'
              disabled={page >= pages}
              onClick={() => setPage((value) => Math.min(pages, value + 1))}
            >
              {t('hse.next')}
            </Button>
          </div>
        </>
      ) : (
        <div className='flex flex-col items-center gap-3 rounded-xl border border-dashed py-12'>
          <FileCheck2 className='size-5 text-muted-foreground' />
          <p className='text-sm text-muted-foreground'>
            {t('hse.emptyWorkPermits')}
          </p>
          {statusFilter || typeFilter ? (
            <Button
              variant='outline'
              size='sm'
              onClick={() => {
                setStatusFilter('');
                setTypeFilter('');
                setPage(1);
              }}
            >
              {t('hse.clearFilters')}
            </Button>
          ) : null}
        </div>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className='sm:max-w-2xl'>
          <DialogHeader>
            <DialogTitle>
              {editing ? t('hse.edit') : t('hse.createWorkPermit')}
            </DialogTitle>
            <DialogDescription className='space-y-1.5'>
              <span className='block'>
                {t('hse.createWorkPermitDescription')}
              </span>
              {!editing && activeCompany ? (
                <StatusBadge tone='info' size='sm'>
                  {activeCompany.name}
                </StatusBadge>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-4'>
            <div className='grid gap-2 sm:grid-cols-2'>
              {!editing &&
              !subjectId &&
              (options.data?.data.subjects.length ?? 0) > 1 ? (
                <label className='grid gap-1.5 text-sm sm:col-span-2'>
                  <span>{t('hse.fields.subject')} *</span>
                  <HseSelect
                    value={form.subjectId}
                    onChange={(value) => {
                      setValidationError('');
                      const companyUnits = (
                        options.data?.data.units ?? []
                      ).filter((unit) => unit.subjectId === value);
                      setForm((current) => ({
                        ...current,
                        subjectId: value,
                        unitId:
                          companyUnits.length === 1 ? companyUnits[0].id : '',
                      }));
                    }}
                    options={options.data?.data.subjects ?? []}
                    placeholder={t('hse.selectCompany')}
                  />
                </label>
              ) : null}
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.permitNo')} *</span>
                <Input
                  value={form.permitNo}
                  disabled={editing !== null}
                  onChange={(event) => {
                    setValidationError('');
                    set('permitNo', event.target.value);
                  }}
                />
              </label>
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.permitType')} *</span>
                <HseSelect
                  value={form.type}
                  onChange={(value) =>
                    setForm((current) => {
                      const prevTemplate = t(
                        `hse.permitTemplates.${current.type}`,
                      );
                      const shouldReplaceMeasures =
                        !editing &&
                        (!current.riskMeasures.trim() ||
                          current.riskMeasures.trim() === prevTemplate.trim());
                      return {
                        ...current,
                        type: value,
                        ...(shouldReplaceMeasures
                          ? { riskMeasures: t(`hse.permitTemplates.${value}`) }
                          : {}),
                      };
                    })
                  }
                  options={workPermitTypeKeys.map((key) => ({
                    id: key,
                    name: t(`hse.workPermitType.${key}`),
                  }))}
                />
              </label>
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.location')} *</span>
                <Input
                  value={form.location}
                  onChange={(event) => {
                    setValidationError('');
                    set('location', event.target.value);
                  }}
                />
              </label>
              {showField('unitId') ? (
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.unit')}</span>
                  <HseSelect
                    value={form.unitId}
                    onChange={(value) => set('unitId', value)}
                    options={units}
                    placeholder={t('hse.optional')}
                  />
                </label>
              ) : null}
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.validFrom')} *</span>
                <Input
                  type='datetime-local'
                  value={form.validFrom}
                  onChange={(event) => set('validFrom', event.target.value)}
                />
              </label>
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.validTo')} *</span>
                <Input
                  type='datetime-local'
                  value={form.validTo}
                  onChange={(event) => set('validTo', event.target.value)}
                />
              </label>
            </div>
            <label className='grid gap-1.5 text-sm'>
              <span>{t('hse.fields.workDescription')} *</span>
              <Textarea
                rows={3}
                value={form.workDescription}
                onChange={(event) => {
                  setValidationError('');
                  set('workDescription', event.target.value);
                }}
              />
            </label>
            <div className='grid gap-1.5 text-sm'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <span>{t('hse.fields.riskMeasures')} *</span>
                <div className='flex flex-wrap items-center gap-1'>
                  <span className='text-xs text-muted-foreground'>
                    {t('hse.templateHint')}
                  </span>
                  {workPermitTypeKeys.map((key) => (
                    <Button
                      key={key}
                      type='button'
                      size='sm'
                      variant={form.type === key ? 'secondary' : 'outline'}
                      className='h-6 px-2 text-xs'
                      onClick={() => {
                        setValidationError('');
                        setForm((current) => ({
                          ...current,
                          ...(editing ? {} : { type: key }),
                          riskMeasures: t(`hse.permitTemplates.${key}`),
                        }));
                      }}
                    >
                      {t(`hse.workPermitType.${key}`)}
                    </Button>
                  ))}
                </div>
              </div>
              <Textarea
                rows={4}
                value={form.riskMeasures}
                onChange={(event) => {
                  setValidationError('');
                  set('riskMeasures', event.target.value);
                }}
              />
            </div>
            {validationError ? (
              <p className='text-sm text-destructive'>{validationError}</p>
            ) : null}
            {save.isError ? (
              <p className='text-sm text-destructive'>
                {errorText(save.error)}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setOpen(false)}
              disabled={save.isPending}
            >
              {t('hse.cancel')}
            </Button>
            <Button
              variant='outline'
              onClick={() => {
                if (
                  (!editing && (!form.subjectId || !form.permitNo.trim())) ||
                  !form.workDescription.trim() ||
                  !form.location.trim() ||
                  !form.validFrom ||
                  !form.validTo ||
                  lines(form.riskMeasures).length === 0
                ) {
                  setValidationError(t('hse.requiredFieldsMissing'));
                  return;
                }
                setValidationError('');
                save.mutate(false);
              }}
              disabled={save.isPending}
            >
              {save.isPending ? t('hse.saving') : t('hse.save')}
            </Button>
            {!editing || editing.status === 'draft' ? (
              <Button
                onClick={() => {
                  if (
                    (!editing && (!form.subjectId || !form.permitNo.trim())) ||
                    !form.workDescription.trim() ||
                    !form.location.trim() ||
                    !form.validFrom ||
                    !form.validTo ||
                    lines(form.riskMeasures).length === 0
                  ) {
                    setValidationError(t('hse.requiredFieldsMissing'));
                    return;
                  }
                  setValidationError('');
                  save.mutate(true);
                }}
                disabled={save.isPending}
              >
                {save.isPending ? t('hse.saving') : t('hse.saveAndSubmit')}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={transition !== null}
        onOpenChange={(value) => {
          if (!value) setTransition(null);
        }}
      >
        <DialogContent className='sm:max-w-xl'>
          <DialogHeader>
            <DialogTitle>
              {transition
                ? t(`hse.permitAction.${transition.action}`)
                : t('hse.fields.actions')}
            </DialogTitle>
            <DialogDescription>
              {t('hse.permitTransitionDescription')}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-3'>
            <label className='grid gap-1.5 text-sm'>
              <span>{t('hse.fields.note')}</span>
              <Textarea
                rows={2}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
            {advance.isError ? (
              <p className='text-sm text-destructive'>
                {errorText(advance.error)}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setTransition(null)}
              disabled={advance.isPending}
            >
              {t('hse.cancel')}
            </Button>
            <Button
              onClick={() => advance.mutate()}
              disabled={
                advance.isPending ||
                (transition?.action === 'reject' && !note.trim())
              }
            >
              {advance.isPending ? t('hse.saving') : t('hse.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={detailRow !== null}
        onOpenChange={(value) => {
          if (!value) setDetailRow(null);
        }}
      >
        <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-xl'>
          <DialogHeader>
            <DialogTitle>
              {detailRow
                ? `${t('hse.detailTitleWorkPermit')} · ${detailRow.permitNo}`
                : t('hse.detailTitleWorkPermit')}
            </DialogTitle>
            <DialogDescription>
              {detailRow
                ? `${detailRow.subjectName} · ${t(`hse.status.${detailRow.status}`)}`
                : ''}
            </DialogDescription>
          </DialogHeader>
          {detailRow ? (
            <div className='grid gap-3 text-sm'>
              <div className='grid gap-x-4 gap-y-2 sm:grid-cols-2'>
                <div>
                  <span className='text-muted-foreground'>
                    {t('hse.fields.permitType')}
                  </span>
                  <p>{t(`hse.workPermitType.${detailRow.type}`)}</p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('hse.fields.location')}
                  </span>
                  <p>{detailRow.location}</p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('hse.fields.unit')}
                  </span>
                  <p>
                    {detailRow.unitId
                      ? (options.data?.data.units.find(
                          (u) => u.id === detailRow.unitId,
                        )?.name ?? '—')
                      : '—'}
                  </p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('hse.fields.applicant')}
                  </span>
                  <p>{detailRow.applicantName || detailRow.applicantId}</p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('hse.fields.validFrom')}
                  </span>
                  <p>{stamp(detailRow.validFrom)}</p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('hse.fields.validTo')}
                  </span>
                  <p>{stamp(detailRow.validTo)}</p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('hse.fields.approver')}
                  </span>
                  <p>{detailRow.approverName || detailRow.approverId || '—'}</p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('hse.fields.approvedAt')}
                  </span>
                  <p>{stamp(detailRow.approvedAt)}</p>
                </div>
              </div>
              <div>
                <span className='text-muted-foreground'>
                  {t('hse.fields.workDescription')}
                </span>
                <p className='mt-0.5 whitespace-pre-wrap'>
                  {detailRow.workDescription}
                </p>
              </div>
              <div>
                <span className='text-muted-foreground'>
                  {t('hse.fields.riskMeasures')}
                </span>
                <ol className='mt-1 list-decimal space-y-1 rounded-md border bg-muted/20 py-2 pr-3 pl-7 text-xs'>
                  {detailRow.riskMeasures
                    .reduce<{ key: string; text: string }[]>((acc, item) => {
                      const seen = acc.filter((x) => x.text === item).length;
                      acc.push({ key: `${item}::${seen}`, text: item });
                      return acc;
                    }, [])
                    .map(({ key, text }) => (
                      <li key={key}>{text}</li>
                    ))}
                </ol>
              </div>
            </div>
          ) : null}
          <DialogFooter className='flex-wrap gap-2'>
            <Button variant='outline' onClick={() => setDetailRow(null)}>
              {t('hse.closeDialog')}
            </Button>
            {detailRow &&
            (detailRow.status === 'draft' || detailRow.status === 'rejected') &&
            canManage ? (
              <Button
                onClick={() => {
                  const target = detailRow;
                  setDetailRow(null);
                  openTransition(target, 'submit');
                }}
              >
                {t('hse.action.submitApproval')}
              </Button>
            ) : null}
            {detailRow &&
            detailRow.status === 'submitted' &&
            canApprove &&
            detailRow.applicantId !== currentUserId ? (
              <>
                <Button
                  variant='outline'
                  onClick={() => {
                    const target = detailRow;
                    setDetailRow(null);
                    openTransition(target, 'reject');
                  }}
                >
                  {t('hse.action.reject')}
                </Button>
                <Button
                  onClick={() => {
                    const target = detailRow;
                    setDetailRow(null);
                    openTransition(target, 'approve');
                  }}
                >
                  {t('hse.action.approve')}
                </Button>
              </>
            ) : null}
            {detailRow &&
            detailRow.status === 'approved' &&
            (canManage || canApprove) ? (
              <Button
                variant='outline'
                onClick={() => {
                  const target = detailRow;
                  setDetailRow(null);
                  openTransition(target, 'close');
                }}
              >
                {t('hse.action.closePermit')}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
