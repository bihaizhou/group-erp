import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, Plus } from 'lucide-react';
import { playErrorFeedback, playSuccessFeedback } from '#lib/field-feedback';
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
  inspectionStatusKeys,
  inspectionTypeKeys,
  type HseInspection,
  type HseOptions,
  type HsePage,
} from './model.js';

const emptyForm = () => ({
  subjectId: '',
  unitId: '',
  type: 'routine',
  plannedAt: businessDate(),
  inspectorId: '',
  checklist: '',
});

const lines = (value: string) =>
  value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

export default function HseInspectionsPage() {
  const { t } = useTranslation();
  const api = useApiClient();
  const toaster = useToaster();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pageFields = usePageFieldVisibility('hse-inspections');
  const showField = (field: string) =>
    pageFields.visible('hse.inspection', field);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [open, setOpen] = useState(false);
  const [detailRow, setDetailRow] = useState<HseInspection | null>(null);
  const [editing, setEditing] = useState<HseInspection | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [validationError, setValidationError] = useState('');
  const [transition, setTransition] = useState<{
    row: HseInspection;
    action: 'complete';
  } | null>(null);
  const [findingsCount, setFindingsCount] = useState('0');
  const [note, setNote] = useState('');
  const [checkStates, setCheckStates] = useState<
    Record<number, 'pass' | 'fail' | 'na'>
  >({});
  const [params] = useSearchParams(),
    subjectId = params.get('subjectId') ?? '';
  const options = useQuery({
    retry: false,
    queryKey: ['hse-options'],
    queryFn: ({ signal }) =>
      api.request<{ data: HseOptions }>({ path: 'hse/options', signal }),
  });
  const list = useQuery({
    retry: false,
    queryKey: ['hse-inspections', subjectId, page, statusFilter, typeFilter],
    queryFn: ({ signal }) =>
      api.request<HsePage<HseInspection>>({
        path: 'hse/inspections',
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
  const activeCompany = (options.data?.data.subjects ?? []).find(
    (s) => s.id === (editing?.subjectId || form.subjectId || subjectId),
  );
  const currentEmployeeId = options.data?.data.currentEmployeeId ?? '';
  const units = useMemo(
    () =>
      (options.data?.data.units ?? []).filter(
        (unit) => !form.subjectId || unit.subjectId === form.subjectId,
      ),
    [options.data?.data.units, form.subjectId],
  );
  const employees = useMemo(
    () =>
      (options.data?.data.employees ?? []).filter(
        (employee) => !form.subjectId || employee.subjectId === form.subjectId,
      ),
    [options.data?.data.employees, form.subjectId],
  );
  const save = useMutation({
    retry: false,
    mutationFn: () => {
      const json = {
        type: form.type,
        plannedAt: form.plannedAt,
        inspectorId: form.inspectorId || null,
        checklist: lines(form.checklist),
      };
      return editing
        ? api.request({
            path: `hse/inspections/${editing.id}`,
            method: 'PATCH',
            json: { ...json, version: editing.version },
          })
        : api.request({
            path: 'hse/inspections',
            method: 'POST',
            json: {
              ...json,
              subjectId: form.subjectId,
              unitId: form.unitId || null,
            },
          });
    },
    onSuccess: () => {
      playSuccessFeedback();
      setOpen(false);
      setEditing(null);
      setForm(emptyForm());
      void queryClient.invalidateQueries({ queryKey: ['hse-inspections'] });
      void queryClient.invalidateQueries({ queryKey: ['hse-overview'] });
      toaster.show({ type: 'success', title: t('hse.save') });
    },
    onError: () => {
      playErrorFeedback();
    },
  });
  const complete = useMutation({
    retry: false,
    mutationFn: (goToHazard: boolean) => {
      if (!transition) throw new Error('No transition selected');
      const failedItems = transition.row.checklist
        .map((item, idx) =>
          checkStates[idx] === 'fail' ? `${idx + 1}. ${item}` : null,
        )
        .filter((v): v is string => Boolean(v));
      const combinedNote = [
        note.trim(),
        failedItems.length > 0
          ? `${t('enterprise.frontline.checklistFail')}: ${failedItems.join('; ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');
      return api
        .request({
          path: `hse/inspections/${transition.row.id}/transitions`,
          method: 'POST',
          json: {
            version: transition.row.version,
            action: 'complete',
            findingsCount: Number(findingsCount) || 0,
            note: combinedNote || undefined,
          },
        })
        .then(() => ({ row: transition.row, goToHazard, combinedNote }));
    },
    onSuccess: ({ row, goToHazard, combinedNote }) => {
      playSuccessFeedback();
      setTransition(null);
      setCheckStates({});
      void queryClient.invalidateQueries({ queryKey: ['hse-inspections'] });
      void queryClient.invalidateQueries({ queryKey: ['hse-overview'] });
      toaster.show({ type: 'success', title: t('hse.action.complete') });
      if (goToHazard) {
        const next = new URLSearchParams();
        if (row.subjectId) next.set('subjectId', row.subjectId);
        next.set('source', 'inspection');
        next.set('sourceRef', row.id);
        if (row.unitId) next.set('unitId', row.unitId);
        if (row.inspectorId) next.set('inspectorId', row.inspectorId);
        if (combinedNote) next.set('description', combinedNote);
        void navigate(`/functions/hse/hazards?${next.toString()}`);
      }
    },
    onError: () => {
      playErrorFeedback();
    },
  });
  const openCreate = () => {
    setEditing(null);
    setValidationError('');
    const defaultInspector = (options.data?.data.employees ?? []).find(
      (emp) =>
        emp.id === currentEmployeeId &&
        (!subjectId || emp.subjectId === subjectId),
    );
    setForm({
      ...emptyForm(),
      subjectId,
      inspectorId: defaultInspector?.id ?? '',
      unitId: defaultInspector?.unitId ?? '',
    });
    setOpen(true);
  };
  const openEdit = (row: HseInspection) => {
    setEditing(row);
    setForm({
      subjectId: row.subjectId,
      unitId: row.unitId ?? '',
      type: row.type,
      plannedAt: row.plannedAt,
      inspectorId: row.inspectorId ?? '',
      checklist: row.checklist.join('\n'),
    });
    setOpen(true);
  };
  const openComplete = (row: HseInspection) => {
    setFindingsCount(String(row.findingsCount ?? 0));
    setNote('');
    const init: Record<number, 'pass' | 'fail' | 'na'> = {};
    row.checklist.forEach((_, idx) => {
      init[idx] = 'pass';
    });
    setCheckStates(init);
    setTransition({ row, action: 'complete' });
  };
  const knownErrorCodes = [
    'PERMISSION_DENIED',
    'SUBJECT_REQUIRED',
    'UNIT_NOT_IN_COMPANY',
    'INSPECTION_STATE',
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
  const rows = list.data?.data ?? [];
  const total = list.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / 20));
  const set = (key: keyof ReturnType<typeof emptyForm>, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  return (
    <PageContainer>
      <PageHeader
        title={t('hse.inspections')}
        description={t('hse.inspectionsDescription')}
        actions={
          <>
            <HseRefresh
              busy={list.isFetching}
              onClick={() => void list.refetch()}
            />
            {canManage ? (
              <Button onClick={openCreate}>
                <Plus />
                {t('hse.createInspection')}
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
            {inspectionStatusKeys.map((key) => (
              <option key={key} value={key}>
                {t(`hse.status.${key}`)}
              </option>
            ))}
          </select>
        </label>
        <label className='grid w-full gap-1 text-sm sm:w-40'>
          <span>{t('hse.fields.inspectionType')}</span>
          <select
            className={nativeSelectClass}
            value={typeFilter}
            onChange={(event) => {
              setTypeFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value=''>{t('hse.allType')}</option>
            {inspectionTypeKeys.map((key) => (
              <option key={key} value={key}>
                {t(`hse.inspectionType.${key}`)}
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
                {showField('type') && (
                  <TableHead>{t('hse.fields.inspectionType')}</TableHead>
                )}
                {showField('plannedAt') && (
                  <TableHead>{t('hse.fields.plannedAt')}</TableHead>
                )}
                <TableHead>{t('hse.fields.subject')}</TableHead>
                {showField('unitId') && (
                  <TableHead>{t('hse.fields.unit')}</TableHead>
                )}
                {showField('inspectorId') && (
                  <TableHead>{t('hse.fields.inspector')}</TableHead>
                )}
                {showField('findingsCount') && (
                  <TableHead>{t('hse.fields.findingsCount')}</TableHead>
                )}
                {showField('completedAt') && (
                  <TableHead>{t('hse.fields.completedAt')}</TableHead>
                )}
                {showField('status') && (
                  <TableHead>{t('hse.fields.status')}</TableHead>
                )}
                <TableHead className='text-right'>
                  {t('hse.fields.actions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  {showField('type') && (
                    <TableCell>{t(`hse.inspectionType.${row.type}`)}</TableCell>
                  )}
                  {showField('plannedAt') && (
                    <TableCell
                      className={
                        row.status === 'planned' &&
                        row.plannedAt < businessDate()
                          ? 'text-destructive'
                          : undefined
                      }
                    >
                      {row.plannedAt}
                    </TableCell>
                  )}
                  <TableCell>{row.subjectName || '—'}</TableCell>
                  {showField('unitId') && (
                    <TableCell>
                      {row.unitId
                        ? (options.data?.data.units.find(
                            (unit) => unit.id === row.unitId,
                          )?.name ?? '—')
                        : '—'}
                    </TableCell>
                  )}
                  {showField('inspectorId') && (
                    <TableCell>{row.inspectorName || '—'}</TableCell>
                  )}
                  {showField('findingsCount') && (
                    <TableCell>{row.findingsCount}</TableCell>
                  )}
                  {showField('completedAt') && (
                    <TableCell>
                      {row.completedAt ? row.completedAt.slice(0, 10) : '—'}
                    </TableCell>
                  )}
                  {showField('status') && (
                    <TableCell>
                      <HseStatus status={row.status} />
                    </TableCell>
                  )}
                  <TableCell className='whitespace-nowrap text-right'>
                    <div className='inline-flex items-center justify-end gap-1'>
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => setDetailRow(row)}
                      >
                        {t('hse.detail')}
                      </Button>
                      {row.status === 'planned' && canManage ? (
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
                            onClick={() => openComplete(row)}
                          >
                            {t('hse.action.complete')}
                          </Button>
                        </>
                      ) : null}
                      {canManage ? (
                        <>
                          <Button
                            size='sm'
                            variant='outline'
                            nativeButton={false}
                            render={
                              <Link
                                to={`/functions/hse/hazards?subjectId=${encodeURIComponent(row.subjectId)}&source=inspection&sourceRef=${encodeURIComponent(row.id)}${row.unitId ? `&unitId=${encodeURIComponent(row.unitId)}` : ''}`}
                              />
                            }
                          >
                            {t('hse.toHazard')}
                          </Button>
                          <Button
                            size='sm'
                            variant='ghost'
                            nativeButton={false}
                            render={
                              <Link
                                to={`/functions/hse/actions?subjectId=${encodeURIComponent(row.subjectId)}&sourceType=inspection&sourceId=${encodeURIComponent(row.id)}${row.unitId ? `&unitId=${encodeURIComponent(row.unitId)}` : ''}${row.inspectorId ? `&ownerId=${encodeURIComponent(row.inspectorId)}` : ''}`}
                              />
                            }
                          >
                            {t('hse.createActionLink')}
                          </Button>
                        </>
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
          <ClipboardCheck className='size-5 text-muted-foreground' />
          <p className='text-sm text-muted-foreground'>
            {t('hse.emptyInspections')}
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
              {editing ? t('hse.edit') : t('hse.createInspection')}
            </DialogTitle>
            <DialogDescription className='space-y-1.5'>
              <span className='block'>
                {t('hse.createInspectionDescription')}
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
              {showField('unitId') && (
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.unit')}</span>
                  <HseSelect
                    value={form.unitId}
                    onChange={(value) => set('unitId', value)}
                    options={units}
                    placeholder={t('hse.optional')}
                  />
                </label>
              )}
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.inspectionType')} *</span>
                <HseSelect
                  value={form.type}
                  onChange={(value) => set('type', value)}
                  options={inspectionTypeKeys.map((key) => ({
                    id: key,
                    name: t(`hse.inspectionType.${key}`),
                  }))}
                />
              </label>
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.plannedAt')} *</span>
                <Input
                  type='date'
                  value={form.plannedAt}
                  onChange={(event) => set('plannedAt', event.target.value)}
                />
              </label>
              {showField('inspectorId') && (
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.inspector')}</span>
                  <HseSelect
                    value={form.inspectorId}
                    onChange={(value) => set('inspectorId', value)}
                    options={employees}
                    placeholder={t('hse.selectInspector')}
                  />
                </label>
              )}
            </div>
            <div className='grid gap-1.5 text-sm'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <span>{t('hse.fields.checklist')} *</span>
                <div className='flex flex-wrap items-center gap-1'>
                  <span className='text-xs text-muted-foreground'>
                    {t('hse.templateHint')}
                  </span>
                  {inspectionTypeKeys.map((key) => (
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
                          type: key,
                          checklist: t(`hse.inspectionTemplates.${key}`),
                        }));
                      }}
                    >
                      {t(`hse.inspectionType.${key}`)}
                    </Button>
                  ))}
                </div>
              </div>
              <Textarea
                rows={5}
                value={form.checklist}
                onChange={(event) => {
                  setValidationError('');
                  set('checklist', event.target.value);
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
              onClick={() => {
                if (
                  (!editing && !form.subjectId) ||
                  !form.plannedAt ||
                  lines(form.checklist).length === 0
                ) {
                  setValidationError(t('hse.requiredFieldsMissing'));
                  return;
                }
                setValidationError('');
                save.mutate();
              }}
              disabled={save.isPending}
            >
              {save.isPending ? t('hse.saving') : t('hse.save')}
            </Button>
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
            <DialogTitle>{t('hse.action.complete')}</DialogTitle>
            <DialogDescription>
              {t('hse.inspectionTransitionDescription')}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-3'>
            {transition && transition.row.checklist.length > 0 ? (
              <div className='grid max-h-60 gap-2 overflow-y-auto rounded-lg border bg-muted/20 p-2.5'>
                {transition.row.checklist
                  .reduce<{ key: string; text: string; idx: number }[]>(
                    (acc, item, idx) => {
                      const seen = acc.filter((x) => x.text === item).length;
                      acc.push({ key: `${item}::${seen}`, text: item, idx });
                      return acc;
                    },
                    [],
                  )
                  .map(({ key, text: item, idx }) => {
                    const state = checkStates[idx] ?? 'pass';
                    const updateState = (nextVal: 'pass' | 'fail' | 'na') => {
                      const updated = { ...checkStates, [idx]: nextVal };
                      setCheckStates(updated);
                      const fails = Object.values(updated).filter(
                        (v) => v === 'fail',
                      ).length;
                      setFindingsCount(String(fails));
                    };
                    return (
                      <div
                        key={key}
                        className='flex flex-col gap-1.5 rounded-md border bg-background px-2.5 py-2 sm:flex-row sm:items-center sm:justify-between'
                      >
                        <span className='text-xs leading-snug'>
                          {idx + 1}. {item}
                        </span>
                        <div className='flex shrink-0 items-center gap-1'>
                          <Button
                            type='button'
                            size='sm'
                            className='min-h-9 px-2.5 text-xs sm:min-h-7'
                            variant={state === 'pass' ? 'default' : 'outline'}
                            onClick={() => updateState('pass')}
                          >
                            {t('enterprise.frontline.checklistPass')}
                          </Button>
                          <Button
                            type='button'
                            size='sm'
                            className='min-h-9 px-2.5 text-xs sm:min-h-7'
                            variant={
                              state === 'fail' ? 'destructive' : 'outline'
                            }
                            onClick={() => updateState('fail')}
                          >
                            {t('enterprise.frontline.checklistFail')}
                          </Button>
                          <Button
                            type='button'
                            size='sm'
                            className='min-h-9 px-2.5 text-xs sm:min-h-7'
                            variant={state === 'na' ? 'secondary' : 'outline'}
                            onClick={() => updateState('na')}
                          >
                            {t('enterprise.frontline.checklistNa')}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            ) : null}
            <label className='grid gap-1.5 text-sm'>
              <span>{t('hse.fields.findingsCount')}</span>
              <Input
                type='number'
                min={0}
                value={findingsCount}
                onChange={(event) => setFindingsCount(event.target.value)}
              />
            </label>
            <label className='grid gap-1.5 text-sm'>
              <span>{t('hse.fields.note')}</span>
              <Textarea
                rows={2}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
            {complete.isError ? (
              <p className='text-sm text-destructive'>
                {errorText(complete.error)}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setTransition(null)}
              disabled={complete.isPending}
            >
              {t('hse.cancel')}
            </Button>
            {Number(findingsCount) > 0 ? (
              <Button
                variant='outline'
                onClick={() => complete.mutate(true)}
                disabled={complete.isPending}
              >
                {t('hse.completeAndToHazard')}
              </Button>
            ) : null}
            <Button
              onClick={() => complete.mutate(false)}
              disabled={complete.isPending}
            >
              {complete.isPending ? t('hse.saving') : t('hse.save')}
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
            <DialogTitle>{t('hse.detailTitleInspection')}</DialogTitle>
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
                    {t('hse.fields.inspectionType')}
                  </span>
                  <p>{t(`hse.inspectionType.${detailRow.type}`)}</p>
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
                    {t('hse.fields.plannedAt')}
                  </span>
                  <p>{detailRow.plannedAt}</p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('hse.fields.completedAt')}
                  </span>
                  <p>
                    {detailRow.completedAt
                      ? detailRow.completedAt.slice(0, 10)
                      : '—'}
                  </p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('hse.fields.inspector')}
                  </span>
                  <p>{detailRow.inspectorName || '—'}</p>
                </div>
                <div>
                  <span className='text-muted-foreground'>
                    {t('hse.fields.findingsCount')}
                  </span>
                  <p>{detailRow.findingsCount}</p>
                </div>
              </div>
              <div>
                <span className='text-muted-foreground'>
                  {t('hse.fields.checklist')}
                </span>
                <ol className='mt-1 list-decimal space-y-1 rounded-md border bg-muted/20 py-2 pr-3 pl-7 text-xs'>
                  {detailRow.checklist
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
          <DialogFooter>
            <Button variant='outline' onClick={() => setDetailRow(null)}>
              {t('hse.cancel')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
