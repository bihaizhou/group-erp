import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useAuthentication } from '@nocobase/app-plugin-authentication/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Download, Plus, ShieldAlert, X } from 'lucide-react';
import { playErrorFeedback, playSuccessFeedback } from '#lib/field-feedback';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { nativeSelectClass } from '#components/native-controls';
import { HseAttachments } from './attachments.js';
import { buildCsv, downloadCsv } from './export.js';
import { businessDate } from '#lib/business-date';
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
import {
  hazardLevelKeys,
  hazardSourceKeys,
  hazardStatusKeys,
  type HseHazard,
  type HseInspection,
  type HseOptions,
  type HsePage,
} from './model.js';
import { HseDetailDialog } from './detail-dialog.js';

function addDaysYmd(ymd: string, days: number): string {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return ymd;
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  return date.toISOString().slice(0, 10);
}

const suggestedDueAt = (level: string, baseDate = businessDate()) =>
  addDaysYmd(baseDate, level === 'major' ? 3 : 7);

const emptyForm = () => ({
  subjectId: '',
  unitId: '',
  source: 'report',
  level: 'general',
  description: '',
  location: '',
  discoveredAt: businessDate(),
  ownerId: '',
  dueAt: suggestedDueAt('general'),
  rectification: '',
  sourceRef: '',
  inspectorId: '',
});

export default function HseHazardsPage() {
  const { t, i18n } = useTranslation();
  const { session } = useAuthentication();
  const api = useApiClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [pendingPhotos, setPendingPhotos] = useState<File[]>([]);
  const pageFields = usePageFieldVisibility('hse-hazards');
  const showField = (field: string) => pageFields.visible('hse.hazard', field);
  const [params, setParams] = useSearchParams();
  const subjectId = params.get('subjectId') ?? '';
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState('');
  const [open, setOpen] = useState(() =>
    Boolean(params.get('sourceRef') || params.get('source')),
  );
  const [detailRow, setDetailRow] = useState<HseHazard | null>(null);
  const [form, setForm] = useState(() => {
    const base = emptyForm();
    const prefillSource = params.get('source');
    const prefillSourceRef = params.get('sourceRef');
    const prefillUnitId = params.get('unitId');
    const prefillDescription = params.get('description');
    const prefillInspectorId = params.get('inspectorId');
    const prefillLocation = params.get('location');
    return {
      ...base,
      subjectId,
      ...(prefillSource &&
      (hazardSourceKeys as readonly string[]).includes(prefillSource)
        ? { source: prefillSource }
        : {}),
      ...(prefillSourceRef ? { sourceRef: prefillSourceRef } : {}),
      ...(prefillUnitId ? { unitId: prefillUnitId } : {}),
      ...(prefillDescription ? { description: prefillDescription } : {}),
      ...(prefillInspectorId ? { inspectorId: prefillInspectorId } : {}),
      ...(prefillLocation ? { location: prefillLocation } : {}),
    };
  });
  const [validationError, setValidationError] = useState('');
  const [transition, setTransition] = useState<{
    row: HseHazard;
    action: 'startRectification' | 'submitVerification' | 'verify' | 'return';
  } | null>(null);
  const [rectification, setRectification] = useState('');
  const [note, setNote] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [exporting, setExporting] = useState(false);
  const exportRows = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const response = await api.request<{ data: HseHazard[] }>({
        path: 'hse/hazards/export',
        query: {
          ...(subjectId ? { subjectId } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(levelFilter ? { level: levelFilter } : {}),
        },
      });
      downloadCsv(
        `hse-hazards-${businessDate()}.csv`,
        buildCsv(response.data ?? [], [
          { key: 'source', label: t('hse.fields.source') },
          {
            key: 'level',
            label: t('hse.fields.level'),
            value: (row) => t(`hse.hazardLevel.${row.level}`),
          },
          {
            key: 'status',
            label: t('hse.fields.status'),
            value: (row) => t(`hse.status.${row.status}`),
          },
          { key: 'discoveredAt', label: t('hse.fields.discoveredAt') },
          { key: 'sourceRef', label: t('hse.fields.sourceRef') },
          { key: 'location', label: t('hse.fields.location') },
          { key: 'ownerName', label: t('hse.fields.ownerName') },
          { key: 'dueAt', label: t('hse.fields.dueAt') },
          { key: 'description', label: t('hse.fields.description') },
          { key: 'rectification', label: t('hse.fields.rectification') },
        ]),
      );
    } finally {
      setExporting(false);
    }
  };
  const options = useQuery({
    retry: false,
    queryKey: ['hse-options'],
    queryFn: ({ signal }) =>
      api.request<{ data: HseOptions }>({ path: 'hse/options', signal }),
  });
  const list = useQuery({
    retry: false,
    queryKey: ['hse-hazards', subjectId, page, statusFilter, levelFilter],
    queryFn: ({ signal }) =>
      api.request<HsePage<HseHazard>>({
        path: 'hse/hazards',
        query: {
          ...(subjectId ? { subjectId } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(levelFilter ? { level: levelFilter } : {}),
          page,
          pageSize: 20,
        },
        signal,
      }),
  });
  const canManage = options.data?.data.permissions.manage ?? false;
  const canApprove = options.data?.data.permissions.approve ?? false;
  const canReport = options.data?.data.permissions.report ?? false;
  const { can: canOpenActions } = useCan({
    resource: { type: 'page', id: 'hse-actions' },
    action: 'access',
  });
  const formOpen = open && (canManage || canReport);
  const currentEmployeeId = options.data?.data.currentEmployeeId ?? '';
  const activeCompany = (options.data?.data.subjects ?? []).find(
    (s) => s.id === (form.subjectId || subjectId),
  );
  const inspectionsQuery = useQuery({
    retry: false,
    enabled: formOpen && form.source === 'inspection',
    queryKey: ['hse-inspections-picker', form.subjectId || subjectId],
    queryFn: ({ signal }) =>
      api.request<HsePage<HseInspection>>({
        path: 'hse/inspections',
        query: {
          ...(form.subjectId || subjectId
            ? { subjectId: form.subjectId || subjectId }
            : {}),
          page: 1,
          pageSize: 100,
        },
        signal,
      }),
  });
  const inspectionOptions = inspectionsQuery.data?.data ?? [];
  const clearPrefillParams = () => {
    if (
      params.has('source') ||
      params.has('sourceRef') ||
      params.has('unitId')
    ) {
      const next = new URLSearchParams();
      if (subjectId) next.set('subjectId', subjectId);
      setParams(next, { replace: true });
    }
  };
  const employees = useMemo(
    () =>
      (options.data?.data.employees ?? []).filter(
        (employee) => !form.subjectId || employee.subjectId === form.subjectId,
      ),
    [options.data?.data.employees, form.subjectId],
  );
  const transitionSubjectId = transition?.row.subjectId;
  const employeeOptions = options.data?.data.employees;
  const transitionEmployees = useMemo(
    () =>
      (employeeOptions ?? []).filter(
        (employee) =>
          !transitionSubjectId || employee.subjectId === transitionSubjectId,
      ),
    [employeeOptions, transitionSubjectId],
  );
  const units = useMemo(
    () =>
      (options.data?.data.units ?? []).filter(
        (unit) => !form.subjectId || unit.subjectId === form.subjectId,
      ),
    [options.data?.data.units, form.subjectId],
  );
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['hse-hazards'] });
    void queryClient.invalidateQueries({ queryKey: ['hse-overview'] });
  };
  const create = useMutation({
    retry: false,
    mutationFn: async () => {
      const created = await api.request<{ data?: { id?: string } }>({
        path: 'hse/hazards',
        method: 'POST',
        json: {
          subjectId: form.subjectId,
          unitId: form.unitId || null,
          source: form.source,
          level: form.level,
          description: form.description,
          location: form.location,
          discoveredAt: form.discoveredAt,
          ownerId: form.ownerId || null,
          ownerName:
            employees.find((employee) => employee.id === form.ownerId)?.name ??
            '',
          dueAt: form.dueAt || null,
          rectification: form.rectification,
          sourceRef:
            form.source === 'inspection' ? form.sourceRef.trim() : null,
          inspectorId: form.inspectorId || null,
        },
      });
      const hazardId = created?.data?.id;
      if (hazardId && pendingPhotos.length > 0) {
        try {
          const body = new FormData();
          for (const file of pendingPhotos) body.append('file', file);
          await api.request({
            path: 'hseFiles/uploadOne',
            method: 'POST',
            query: { scope: 'hazard', scopeId: hazardId },
            body,
          });
        } catch {
          toaster.show({
            type: 'warning',
            title: t('hse.attachments.failed'),
          });
        }
      }
      return created;
    },
    onSuccess: () => {
      playSuccessFeedback();
      setOpen(false);
      setForm(emptyForm());
      setPendingPhotos([]);
      clearPrefillParams();
      invalidate();
      toaster.show({ type: 'success', title: t('hse.createHazard') });
    },
    onError: () => {
      playErrorFeedback();
    },
  });
  const cancelCreate = () => {
    if (create.isPending) return;
    setOpen(false);
    setPendingPhotos([]);
    setValidationError('');
    create.reset();
    clearPrefillParams();
  };
  const advance = useMutation({
    retry: false,
    mutationFn: () => {
      if (!transition) throw new Error('No transition selected');
      return api.request({
        path: `hse/hazards/${transition.row.id}/transitions`,
        method: 'POST',
        json: {
          version: transition.row.version,
          action: transition.action,
          rectification: rectification.trim() || undefined,
          ownerId: ownerId || undefined,
          dueAt: dueAt || undefined,
          note: note.trim() || undefined,
        },
      });
    },
    onSuccess: () => {
      playSuccessFeedback();
      setTransition(null);
      invalidate();
      toaster.show({
        type: 'success',
        title: t('hse.hazardUpdated', {
          action: t(`hse.action.${transition?.action}`),
        }),
      });
    },
    onError: () => {
      playErrorFeedback();
    },
  });
  const openTransition = (
    row: HseHazard,
    action: 'startRectification' | 'submitVerification' | 'verify' | 'return',
  ) => {
    advance.reset();
    setRectification(row.rectification ?? '');
    setNote('');
    setOwnerId(row.ownerId ?? '');
    setDueAt(row.dueAt ?? '');
    setTransition({ row, action });
  };
  const knownErrorCodes = [
    'PERMISSION_DENIED',
    'SUBJECT_REQUIRED',
    'UNIT_NOT_IN_COMPANY',
    'OWNER_NOT_FOUND',
    'OWNER_NOT_IN_COMPANY',
    'OWNER_REQUIRED',
    'DUE_REQUIRED',
    'ROOT_CAUSE_REQUIRED',
    'ACTIONS_REQUIRED',
    'RETURN_REASON_REQUIRED',
    'SELF_VERIFICATION',
    'INCIDENT_STATE',
    'INCIDENT_CLOSED',
    'HAZARD_STATE',
    'HAZARD_LOCKED',
    'HAZARD_CLOSED',
    'RECTIFICATION_REQUIRED',
    'INSPECTION_REF_REQUIRED',
  ];
  const errorText = (error: unknown) => {
    if (error instanceof Error && error.message) {
      return knownErrorCodes.includes(error.message)
        ? t(`hse.error.${error.message}`)
        : error.message;
    }
    return t('hse.saveFailed');
  };
  const lastAction = (row: HseHazard) => {
    const entry = row.history?.at(-1);
    if (!entry) return '—';
    return `${t(`hse.action.${entry.action}`)} · ${new Date(entry.at).toLocaleDateString(i18n.language)}`;
  };
  const lastStep = transition?.row.history?.at(-1);
  const deciding =
    transition?.action === 'verify' || transition?.action === 'return';
  const rows = list.data?.data ?? [];
  const total = list.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / 20));
  const set = (key: keyof ReturnType<typeof emptyForm>, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  return (
    <PageContainer>
      <PageHeader
        title={t('hse.hazards')}
        description={
          canManage
            ? t('hse.hazardsDescription')
            : canApprove
              ? t('hse.hazardReviewHint')
              : canReport
                ? t('hse.hazardReportHint')
                : t('hse.hazardReadHint')
        }
        actions={
          <>
            <HseRefresh
              busy={list.isFetching}
              onClick={() => void list.refetch()}
            />
            <Button
              variant='outline'
              disabled={exporting}
              onClick={() => void exportRows()}
            >
              <Download />
              {t('hse.export')}
            </Button>
            {canManage || canReport ? (
              <Button
                onClick={() => {
                  const defaultInspector = (
                    options.data?.data.employees ?? []
                  ).find(
                    (emp) =>
                      emp.id === currentEmployeeId &&
                      (!subjectId || emp.subjectId === subjectId),
                  );
                  setValidationError('');
                  setForm({
                    ...emptyForm(),
                    subjectId,
                    unitId: defaultInspector?.unitId ?? '',
                    inspectorId: defaultInspector?.id ?? '',
                  });
                  setOpen(true);
                }}
              >
                <Plus />
                {t('hse.createHazard')}
              </Button>
            ) : null}
          </>
        }
      />
      {options.isSuccess && (
        <ReadOnlyNotice
          canManage={canManage || canReport}
          canApprove={canApprove}
        />
      )}
      <div className='grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap'>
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
            {hazardStatusKeys.map((key) => (
              <option key={key} value={key}>
                {t(`hse.status.${key}`)}
              </option>
            ))}
          </select>
        </label>
        <label className='grid w-full gap-1 text-sm sm:w-32'>
          <span>{t('hse.fields.level')}</span>
          <select
            className={nativeSelectClass}
            value={levelFilter}
            onChange={(event) => {
              setLevelFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value=''>{t('hse.allLevel')}</option>
            {hazardLevelKeys.map((key) => (
              <option key={key} value={key}>
                {t(`hse.hazardLevel.${key}`)}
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
                {showField('level') && (
                  <TableHead>{t('hse.fields.level')}</TableHead>
                )}
                {showField('description') && (
                  <TableHead>{t('hse.fields.description')}</TableHead>
                )}
                {showField('location') && (
                  <TableHead>{t('hse.fields.location')}</TableHead>
                )}
                {showField('ownerName') && (
                  <TableHead>{t('hse.fields.ownerName')}</TableHead>
                )}
                {showField('dueAt') && (
                  <TableHead>{t('hse.fields.dueAt')}</TableHead>
                )}
                {showField('status') && (
                  <TableHead>{t('hse.fields.status')}</TableHead>
                )}
                <TableHead>{t('hse.fields.lastAction')}</TableHead>
                <TableHead className='text-right'>
                  {t('hse.fields.actions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  {showField('level') && (
                    <TableCell>{t(`hse.hazardLevel.${row.level}`)}</TableCell>
                  )}
                  {showField('description') && (
                    <TableCell className='min-w-36 max-w-60 whitespace-normal wrap-anywhere'>
                      {row.description}
                    </TableCell>
                  )}
                  {showField('location') && (
                    <TableCell className='max-w-36 whitespace-normal wrap-anywhere'>
                      {row.location}
                    </TableCell>
                  )}
                  {showField('ownerName') && (
                    <TableCell className='max-w-32 whitespace-normal wrap-anywhere'>
                      {row.ownerId ? row.ownerName : t('hse.pendingAssignment')}
                    </TableCell>
                  )}
                  {showField('dueAt') && (
                    <TableCell>
                      {row.dueAt ? (
                        <span
                          className={
                            row.status !== 'closed' &&
                            row.dueAt < businessDate()
                              ? 'text-destructive'
                              : undefined
                          }
                        >
                          {new Date(`${row.dueAt}T00:00:00`).toLocaleDateString(
                            i18n.language,
                          )}
                        </span>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                  )}
                  {showField('status') && (
                    <TableCell>
                      <HseStatus status={row.status} />
                    </TableCell>
                  )}
                  <TableCell className='text-xs whitespace-normal text-muted-foreground'>
                    {lastAction(row)}
                  </TableCell>
                  <TableCell className='whitespace-nowrap text-right'>
                    <div className='flex flex-wrap items-center gap-1 sm:min-w-44 sm:justify-end'>
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => setDetailRow(row)}
                      >
                        {t('hse.detail')}
                      </Button>
                      <HseAttachments
                        scope='hazard'
                        scopeId={row.id}
                        canWrite={canManage || canReport}
                      />
                      {row.status !== 'closed' &&
                      canOpenActions &&
                      (canManage || canReport) ? (
                        <Button
                          size='sm'
                          variant='ghost'
                          nativeButton={false}
                          render={
                            <Link
                              to={`/functions/hse/actions?subjectId=${encodeURIComponent(row.subjectId)}&sourceType=hazard&sourceId=${encodeURIComponent(row.id)}${row.unitId ? `&unitId=${encodeURIComponent(row.unitId)}` : ''}${row.ownerId ? `&ownerId=${encodeURIComponent(row.ownerId)}` : ''}${row.dueAt ? `&dueAt=${encodeURIComponent(row.dueAt)}` : ''}&description=${encodeURIComponent(row.description.slice(0, 200))}`}
                            />
                          }
                        >
                          {t('hse.createActionLink')}
                        </Button>
                      ) : null}
                      {row.status === 'open' && canManage ? (
                        <Button
                          size='sm'
                          variant='outline'
                          onClick={() =>
                            openTransition(row, 'startRectification')
                          }
                        >
                          {t('hse.startRectification')}
                        </Button>
                      ) : row.status === 'rectifying' && canManage ? (
                        <Button
                          size='sm'
                          variant='outline'
                          onClick={() =>
                            openTransition(row, 'submitVerification')
                          }
                        >
                          {t('hse.submitRectification')}
                        </Button>
                      ) : row.status === 'verifying' && canApprove ? (
                        <>
                          {row.rectifiedBy &&
                          row.rectifiedBy === session?.user.id ? (
                            <span className='text-xs whitespace-normal text-muted-foreground'>
                              {t('hse.awaitingOtherVerifier')}
                            </span>
                          ) : (
                            <Button
                              size='sm'
                              variant='outline'
                              onClick={() => openTransition(row, 'verify')}
                            >
                              {t('hse.closeHazard')}
                            </Button>
                          )}
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => openTransition(row, 'return')}
                          >
                            {t('hse.returnHazard')}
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
          <ShieldAlert className='size-5 text-muted-foreground' />
          <p className='text-sm text-muted-foreground'>
            {t('hse.emptyHazards')}
          </p>
          {statusFilter || levelFilter ? (
            <Button
              variant='outline'
              size='sm'
              onClick={() => {
                setStatusFilter('');
                setLevelFilter('');
                setPage(1);
              }}
            >
              {t('hse.clearFilters')}
            </Button>
          ) : null}
        </div>
      )}
      <Dialog
        open={formOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) cancelCreate();
        }}
      >
        <DialogContent className='max-h-[92dvh] grid-rows-[auto_minmax(0,1fr)_auto] gap-3 overflow-hidden p-4 sm:max-w-2xl sm:p-6'>
          <DialogHeader>
            <DialogTitle>{t('hse.createHazard')}</DialogTitle>
            <DialogDescription className='space-y-1.5'>
              <span className='block'>{t('hse.createHazardDescription')}</span>
              {activeCompany ? (
                <StatusBadge tone='info' size='sm'>
                  {activeCompany.name}
                </StatusBadge>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className='-mx-1 grid min-h-0 min-w-0 gap-3 overflow-y-auto px-1 py-1 [&_label]:min-w-0'>
            <div className='grid gap-3 sm:grid-cols-2'>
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
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.owner')} *</span>
                <HseSelect
                  value={form.ownerId}
                  onChange={(value) => {
                    setValidationError('');
                    const employee = employees.find((e) => e.id === value);
                    setForm((current) => ({
                      ...current,
                      ownerId: value,
                      unitId: current.unitId || employee?.unitId || '',
                    }));
                  }}
                  options={employees}
                  placeholder={t('hse.selectOwner')}
                />
              </label>
            </div>
            <label className='grid gap-1.5 text-sm'>
              <span>{t('hse.fields.description')} *</span>
              <Textarea
                rows={3}
                value={form.description}
                onChange={(event) => {
                  setValidationError('');
                  set('description', event.target.value);
                }}
              />
            </label>
            <div className='grid gap-3 grid-cols-2'>
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.level')}</span>
                <HseSelect
                  value={form.level}
                  onChange={(value) => {
                    setForm((current) => {
                      const prevDefault = suggestedDueAt(
                        current.level,
                        current.discoveredAt || businessDate(),
                      );
                      const nextDue =
                        !current.dueAt || current.dueAt === prevDefault
                          ? suggestedDueAt(
                              value,
                              current.discoveredAt || businessDate(),
                            )
                          : current.dueAt;
                      return { ...current, level: value, dueAt: nextDue };
                    });
                  }}
                  options={hazardLevelKeys.map((key) => ({
                    id: key,
                    name: t(`hse.hazardLevel.${key}`),
                  }))}
                />
              </label>
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.source')}</span>
                <HseSelect
                  value={form.source}
                  onChange={(value) =>
                    setForm((current) => ({
                      ...current,
                      source: value,
                      sourceRef: '',
                    }))
                  }
                  options={hazardSourceKeys.map((key) => ({
                    id: key,
                    name: t(`hse.hazardSource.${key}`),
                  }))}
                />
              </label>
            </div>
            {form.source === 'inspection' ? (
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.sourceRef')} *</span>
                <select
                  className={nativeSelectClass}
                  aria-label={t('hse.fields.sourceRef')}
                  required
                  value={form.sourceRef}
                  onChange={(event) => {
                    setValidationError('');
                    set('sourceRef', event.target.value);
                  }}
                >
                  <option value=''>{t('hse.selectInspection')}</option>
                  {form.sourceRef &&
                  !inspectionOptions.some(
                    (item) => item.id === form.sourceRef,
                  ) ? (
                    <option value={form.sourceRef}>{form.sourceRef}</option>
                  ) : null}
                  {inspectionOptions.map((item) => (
                    <option key={item.id} value={item.id}>
                      {`${t(`hse.inspectionType.${item.type}`)} · ${item.plannedAt} · ${item.inspectorName || item.id.slice(0, 8)}`}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <div className='grid gap-2 text-sm'>
              <div className='flex flex-wrap items-center gap-2'>
                <Button
                  type='button'
                  variant='outline'
                  className='min-h-10 sm:min-h-8'
                  onClick={() => cameraInputRef.current?.click()}
                >
                  <Camera className='size-4' />
                  {t('enterprise.frontline.cameraPhoto')}
                </Button>
                <input
                  ref={cameraInputRef}
                  type='file'
                  multiple
                  accept='image/*'
                  capture='environment'
                  className='hidden'
                  onChange={(event) => {
                    const picked = [...(event.target.files ?? [])];
                    if (picked.length) {
                      setPendingPhotos((prev) =>
                        [...prev, ...picked].slice(0, 6),
                      );
                    }
                    event.target.value = '';
                  }}
                />
                <span className='text-xs text-muted-foreground'>
                  {t('hse.attachments.hint')}
                </span>
              </div>
              {pendingPhotos.length > 0 ? (
                <div className='flex flex-wrap gap-1.5'>
                  {pendingPhotos.map((file, idx) => (
                    <span
                      key={`${file.name}-${file.size}-${file.lastModified}`}
                      className='inline-flex items-center gap-1 rounded-md border bg-muted/40 px-2 py-1 text-xs'
                    >
                      <span className='max-w-44 truncate'>{file.name}</span>
                      <button
                        type='button'
                        aria-label={t('hse.removePhoto', { name: file.name })}
                        className='inline-flex size-6 items-center justify-center text-muted-foreground hover:text-destructive'
                        onClick={() =>
                          setPendingPhotos((prev) =>
                            prev.filter((_, i) => i !== idx),
                          )
                        }
                      >
                        <X className='size-3.5' />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            <div className='grid gap-3 sm:grid-cols-2'>
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.discoveredAt')} *</span>
                <Input
                  type='date'
                  value={form.discoveredAt}
                  required
                  onChange={(event) => {
                    const discoveredAt = event.target.value;
                    setValidationError('');
                    setForm((current) => ({
                      ...current,
                      discoveredAt,
                      dueAt:
                        discoveredAt &&
                        current.dueAt ===
                          suggestedDueAt(
                            current.level,
                            current.discoveredAt || businessDate(),
                          )
                          ? suggestedDueAt(current.level, discoveredAt)
                          : current.dueAt,
                    }));
                  }}
                />
              </label>
              {showField('dueAt') && (
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.dueAt')}</span>
                  <Input
                    type='date'
                    value={form.dueAt}
                    onChange={(event) => set('dueAt', event.target.value)}
                  />
                </label>
              )}
            </div>
            <div className='grid gap-3 sm:grid-cols-2'>
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.unit')}</span>
                <HseSelect
                  value={form.unitId}
                  onChange={(value) => set('unitId', value)}
                  options={units}
                  placeholder={t('hse.optional')}
                />
              </label>
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.inspector')}</span>
                <HseSelect
                  value={form.inspectorId}
                  onChange={(value) => set('inspectorId', value)}
                  options={employees}
                  placeholder={t('hse.selectInspector')}
                />
              </label>
            </div>
            {showField('rectification') && (
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.rectification')}</span>
                <Textarea
                  rows={3}
                  value={form.rectification}
                  onChange={(event) => set('rectification', event.target.value)}
                />
              </label>
            )}
          </div>
          <DialogFooter className='-mx-4 -mb-4 flex-row flex-wrap items-center justify-end gap-2 bg-muted px-4 py-3 sm:-mx-6 sm:-mb-6 sm:px-6'>
            {validationError || create.isError ? (
              <p role='alert' className='w-full text-sm text-destructive'>
                {validationError || errorText(create.error)}
              </p>
            ) : null}
            <Button
              variant='outline'
              className='min-h-11 sm:min-h-8'
              onClick={cancelCreate}
              disabled={create.isPending}
            >
              {t('hse.cancel')}
            </Button>
            <Button
              className='min-h-11 flex-1 sm:min-h-8 sm:flex-none'
              onClick={() => {
                if (
                  !form.subjectId ||
                  (form.source === 'inspection' && !form.sourceRef.trim()) ||
                  !form.location.trim() ||
                  !form.discoveredAt ||
                  !form.description.trim() ||
                  !form.ownerId
                ) {
                  playErrorFeedback();
                  setValidationError(t('hse.requiredFieldsMissing'));
                  return;
                }
                setValidationError('');
                create.mutate();
              }}
              disabled={create.isPending}
            >
              {create.isPending ? t('hse.saving') : t('hse.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={transition !== null}
        onOpenChange={(value) => {
          if (!value && !advance.isPending) setTransition(null);
        }}
      >
        <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-xl'>
          <DialogHeader>
            <DialogTitle>
              {transition
                ? t(`hse.action.${transition.action}`)
                : t('hse.fields.actions')}
            </DialogTitle>
            <DialogDescription>
              {t('hse.hazardTransitionDescription')}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-3'>
            {transition && (
              <div className='grid gap-1.5 rounded-md bg-muted/50 p-3 text-sm whitespace-pre-wrap wrap-anywhere'>
                {showField('location') && (
                  <p className='text-muted-foreground'>
                    {transition.row.location}
                  </p>
                )}
                {showField('description') && (
                  <p className='font-medium'>{transition.row.description}</p>
                )}
                {deciding && showField('rectification') && (
                  <div>
                    <span className='text-muted-foreground'>
                      {t('hse.fields.rectification')}
                    </span>
                    <p>{transition.row.rectification || '—'}</p>
                  </div>
                )}
                {transition.action === 'submitVerification' &&
                  lastStep?.action === 'return' &&
                  lastStep.note && (
                    <div>
                      <span className='text-muted-foreground'>
                        {t('hse.returnReason')}
                      </span>
                      <p>{lastStep.note}</p>
                    </div>
                  )}
              </div>
            )}
            {transition?.action === 'startRectification' ? (
              <>
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.owner')}</span>
                  <HseSelect
                    value={ownerId}
                    onChange={setOwnerId}
                    options={transitionEmployees}
                    placeholder={t('hse.selectOwner')}
                  />
                </label>
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.dueAt')}</span>
                  <Input
                    type='date'
                    value={dueAt}
                    onChange={(event) => setDueAt(event.target.value)}
                  />
                </label>
              </>
            ) : null}
            {transition?.action === 'submitVerification' ? (
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.rectification')} *</span>
                <Textarea
                  required
                  rows={4}
                  value={rectification}
                  onChange={(event) => setRectification(event.target.value)}
                />
              </label>
            ) : null}
            <label className='grid gap-1.5 text-sm'>
              <span>
                {transition?.action === 'return'
                  ? `${t('hse.returnReason')} *`
                  : t('hse.fields.note')}
              </span>
              <Textarea
                required={transition?.action === 'return'}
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
                (transition?.action === 'submitVerification' &&
                  !rectification.trim()) ||
                (transition?.action === 'startRectification' &&
                  (!ownerId || !dueAt)) ||
                (transition?.action === 'return' && !note.trim())
              }
            >
              {advance.isPending || !transition
                ? t('hse.saving')
                : t(`hse.action.${transition.action}`)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <HseDetailDialog
        kind='hazard'
        row={detailRow}
        onClose={() => setDetailRow(null)}
      />
    </PageContainer>
  );
}
