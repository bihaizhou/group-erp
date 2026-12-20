import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useApiClient } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, ShieldAlert } from 'lucide-react';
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
import { HseAttachments } from './attachments.js';
import { businessDate } from '#lib/business-date';
import {
  incidentSeverityKeys,
  incidentStatusKeys,
  incidentTypeKeys,
  type HseIncident,
  type HseOptions,
  type HsePage,
} from './model.js';
import { HseDetailDialog } from './detail-dialog.js';
import { buildCsv, downloadCsv } from './export.js';

const localDateTimeNow = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const emptyForm = () => ({
  subjectId: '',
  unitId: '',
  occurredAt: localDateTimeNow(),
  type: 'injury',
  severity: 'minor',
  location: '',
  description: '',
  injuryCount: '0',
  lostDays: '0',
  environmentalRelease: false,
});

export default function HseIncidentsPage() {
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const pageFields = usePageFieldVisibility('hse-incidents');
  const showField = (field: string) =>
    pageFields.visible('hse.incident', field);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [open, setOpen] = useState(false);
  const [detailRow, setDetailRow] = useState<HseIncident | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [validationError, setValidationError] = useState('');
  const [transition, setTransition] = useState<{
    row: HseIncident;
    action: 'investigate' | 'rectify' | 'submit' | 'verify' | 'return';
  } | null>(null);
  const [rootCause, setRootCause] = useState('');
  const [corrective, setCorrective] = useState('');
  const [note, setNote] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [params] = useSearchParams(),
    subjectId = params.get('subjectId') ?? '';
  const [exporting, setExporting] = useState(false);
  const exportRows = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const response = await api.request<{ data: HseIncident[] }>({
        path: 'hse/incidents/export',
        query: {
          ...(subjectId ? { subjectId } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(typeFilter ? { type: typeFilter } : {}),
        },
      });
      downloadCsv(
        `hse-incidents-${businessDate()}.csv`,
        buildCsv(response.data ?? [], [
          { key: 'incidentNo', label: t('hse.fields.incidentNo') },
          {
            key: 'type',
            label: t('hse.fields.type'),
            value: (row) => t(`hse.incidentType.${row.type}`),
          },
          {
            key: 'severity',
            label: t('hse.fields.severity'),
            value: (row) => t(`hse.severity.${row.severity}`),
          },
          {
            key: 'status',
            label: t('hse.fields.status'),
            value: (row) => t(`hse.status.${row.status}`),
          },
          { key: 'occurredAt', label: t('hse.fields.occurredAt') },
          { key: 'location', label: t('hse.fields.location') },
          { key: 'injuryCount', label: t('hse.fields.injuryCount') },
          { key: 'lostDays', label: t('hse.fields.lostDays') },
          {
            key: 'environmentalRelease',
            label: t('hse.fields.environmentalRelease'),
            value: (row) =>
              row.environmentalRelease ? t('hse.yes') : t('hse.no'),
          },
          { key: 'ownerName', label: t('hse.fields.ownerName') },
          { key: 'dueAt', label: t('hse.fields.dueAt') },
          { key: 'description', label: t('hse.fields.description') },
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
    queryKey: ['hse-incidents', subjectId, page, statusFilter, typeFilter],
    queryFn: ({ signal }) =>
      api.request<HsePage<HseIncident>>({
        path: 'hse/incidents',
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
  const canReport = options.data?.data.permissions.report ?? false;
  const { can: canOpenActions } = useCan({
    resource: { type: 'page', id: 'hse-actions' },
    action: 'access',
  });
  const activeCompany = (options.data?.data.subjects ?? []).find(
    (s) => s.id === (form.subjectId || subjectId),
  );
  const transitionSubjectId = transition?.row.subjectId;
  const employeeOptions = options.data?.data.employees;
  const employees = useMemo(
    () =>
      (employeeOptions ?? []).filter(
        (employee) => employee.subjectId === transitionSubjectId,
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
  const create = useMutation({
    retry: false,
    mutationFn: () =>
      api.request({
        path: 'hse/incidents',
        method: 'POST',
        json: {
          subjectId: form.subjectId,
          unitId: form.unitId || null,
          occurredAt: new Date(form.occurredAt).toISOString(),
          type: form.type,
          severity: form.severity,
          location: form.location,
          description: form.description,
          injuryCount: Number(form.injuryCount) || 0,
          lostDays: Number(form.lostDays) || 0,
          environmentalRelease: form.environmentalRelease,
        },
      }),
    onSuccess: () => {
      setOpen(false);
      setForm(emptyForm());
      void queryClient.invalidateQueries({ queryKey: ['hse-incidents'] });
      void queryClient.invalidateQueries({ queryKey: ['hse-overview'] });
    },
  });
  const advance = useMutation({
    retry: false,
    mutationFn: () => {
      if (!transition) throw new Error('No transition selected');
      return api.request({
        path: `hse/incidents/${transition.row.id}/transitions`,
        method: 'POST',
        json: {
          version: transition.row.version,
          action: transition.action,
          rootCause: rootCause.trim() || undefined,
          actions: corrective.trim() || undefined,
          ownerId: ownerId || undefined,
          dueAt: dueAt || undefined,
          note: note.trim() || undefined,
        },
      });
    },
    onSuccess: () => {
      setTransition(null);
      void queryClient.invalidateQueries({ queryKey: ['hse-incidents'] });
      void queryClient.invalidateQueries({ queryKey: ['hse-overview'] });
    },
  });
  const openTransition = (
    row: HseIncident,
    action: 'investigate' | 'rectify' | 'submit' | 'verify' | 'return',
  ) => {
    setRootCause(row.rootCause ?? '');
    setCorrective(row.actions ?? '');
    setNote('');
    setOwnerId(row.ownerId ?? '');
    setDueAt(row.dueAt ?? '');
    setTransition({ row, action });
  };
  const lastStep = transition?.row.history?.at(-1);
  const deciding =
    transition?.action === 'verify' || transition?.action === 'return';
  const lastAction = (row: HseIncident) => {
    const entry = row.history?.at(-1);
    if (!entry) return '—';
    return `${t(`hse.action.${entry.action}`)} · ${new Date(entry.at).toLocaleDateString(i18n.language)}`;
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
  const set = (
    key: keyof ReturnType<typeof emptyForm>,
    value: string | boolean,
  ) => setForm((current) => ({ ...current, [key]: value }));
  return (
    <PageContainer>
      <PageHeader
        title={t('hse.incidents')}
        description={t('hse.incidentsDescription')}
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
                  const curEmpId = options.data?.data.currentEmployeeId ?? '';
                  const curEmp = (options.data?.data.employees ?? []).find(
                    (emp) =>
                      emp.id === curEmpId &&
                      (!subjectId || emp.subjectId === subjectId),
                  );
                  setForm({
                    ...emptyForm(),
                    subjectId,
                    unitId: curEmp?.unitId ?? '',
                  });
                  setOpen(true);
                }}
              >
                <Plus />
                {t('hse.createIncident')}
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
            {incidentStatusKeys.map((key) => (
              <option key={key} value={key}>
                {t(`hse.status.${key}`)}
              </option>
            ))}
          </select>
        </label>
        <label className='grid w-full gap-1 text-sm sm:w-40'>
          <span>{t('hse.fields.type')}</span>
          <select
            className={nativeSelectClass}
            value={typeFilter}
            onChange={(event) => {
              setTypeFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value=''>{t('hse.allType')}</option>
            {incidentTypeKeys.map((key) => (
              <option key={key} value={key}>
                {t(`hse.incidentType.${key}`)}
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
                {showField('incidentNo') && (
                  <TableHead>{t('hse.fields.incidentNo')}</TableHead>
                )}
                {showField('occurredAt') && (
                  <TableHead>{t('hse.fields.occurredAt')}</TableHead>
                )}
                <TableHead>{t('hse.fields.subject')}</TableHead>
                {showField('type') && (
                  <TableHead>{t('hse.fields.type')}</TableHead>
                )}
                {showField('severity') && (
                  <TableHead>{t('hse.fields.severity')}</TableHead>
                )}
                <TableHead>{t('hse.fields.dueAt')}</TableHead>
                {showField('location') && (
                  <TableHead>{t('hse.fields.location')}</TableHead>
                )}
                {showField('status') && (
                  <TableHead>{t('hse.fields.status')}</TableHead>
                )}
                <TableHead>{t('hse.fields.lastAction')}</TableHead>
                <TableHead className='sticky right-0 bg-background text-right'>
                  {t('hse.fields.actions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id} className='group'>
                  {showField('incidentNo') && (
                    <TableCell
                      className='max-w-[150px] truncate font-mono text-xs'
                      title={row.incidentNo}
                    >
                      {row.incidentNo}
                    </TableCell>
                  )}
                  {showField('occurredAt') && (
                    <TableCell className='whitespace-nowrap'>
                      {new Date(row.occurredAt).toLocaleString(i18n.language, {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </TableCell>
                  )}
                  <TableCell
                    className='max-w-[140px] truncate'
                    title={row.subjectName || ''}
                  >
                    {row.subjectName || '—'}
                  </TableCell>
                  {showField('type') && (
                    <TableCell>{t(`hse.incidentType.${row.type}`)}</TableCell>
                  )}
                  {showField('severity') && (
                    <TableCell>{t(`hse.severity.${row.severity}`)}</TableCell>
                  )}
                  <TableCell>
                    {row.dueAt ? (
                      <span
                        className={
                          row.status !== 'closed' && row.dueAt < businessDate()
                            ? 'text-destructive'
                            : undefined
                        }
                      >
                        {row.dueAt}
                      </span>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  {showField('location') && (
                    <TableCell
                      className='max-w-[120px] truncate'
                      title={row.location ?? ''}
                    >
                      {row.location}
                    </TableCell>
                  )}
                  {showField('status') && (
                    <TableCell className='whitespace-nowrap'>
                      <HseStatus status={row.status} />
                    </TableCell>
                  )}
                  <TableCell className='max-w-[110px] truncate text-xs text-muted-foreground'>
                    {lastAction(row)}
                  </TableCell>
                  <TableCell className='sticky right-0 whitespace-nowrap bg-background text-right group-hover:bg-muted/50'>
                    <div className='inline-flex items-center justify-end gap-1'>
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => setDetailRow(row)}
                      >
                        {t('hse.detail')}
                      </Button>
                      <HseAttachments
                        scope='incident'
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
                              to={`/functions/hse/actions?subjectId=${encodeURIComponent(row.subjectId)}&sourceType=incident&sourceId=${encodeURIComponent(row.id)}${row.unitId ? `&unitId=${encodeURIComponent(row.unitId)}` : ''}${row.ownerId ? `&ownerId=${encodeURIComponent(row.ownerId)}` : ''}${row.dueAt ? `&dueAt=${encodeURIComponent(row.dueAt)}` : ''}&description=${encodeURIComponent(row.description.slice(0, 200))}`}
                            />
                          }
                        >
                          {t('hse.createActionLink')}
                        </Button>
                      ) : null}
                      {row.status === 'reported' && canManage ? (
                        <Button
                          size='sm'
                          variant='outline'
                          onClick={() => openTransition(row, 'investigate')}
                        >
                          {t('hse.investigate')}
                        </Button>
                      ) : row.status === 'investigating' && canManage ? (
                        <Button
                          size='sm'
                          variant='outline'
                          onClick={() => openTransition(row, 'rectify')}
                        >
                          {t('hse.rectify')}
                        </Button>
                      ) : row.status === 'rectifying' && canManage ? (
                        <>
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => openTransition(row, 'rectify')}
                          >
                            {t('hse.rectify')}
                          </Button>
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => openTransition(row, 'submit')}
                          >
                            {t('hse.submitVerification')}
                          </Button>
                        </>
                      ) : row.status === 'verifying' && canApprove ? (
                        <>
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => openTransition(row, 'return')}
                          >
                            {t('hse.returnForCorrection')}
                          </Button>
                          <Button
                            size='sm'
                            onClick={() => openTransition(row, 'verify')}
                          >
                            {t('hse.verifyClose')}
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
            {t('hse.emptyIncidents')}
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
            <DialogTitle>{t('hse.createIncident')}</DialogTitle>
            <DialogDescription className='space-y-1.5'>
              <span className='block'>
                {t('hse.createIncidentDescription')}
              </span>
              {activeCompany ? (
                <StatusBadge tone='info' size='sm'>
                  {activeCompany.name}
                </StatusBadge>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-4'>
            <div className='grid gap-2 sm:grid-cols-2'>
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
                <span>{t('hse.fields.occurredAt')} *</span>
                <Input
                  type='datetime-local'
                  value={form.occurredAt}
                  onChange={(event) => set('occurredAt', event.target.value)}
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
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.type')}</span>
                <HseSelect
                  value={form.type}
                  onChange={(value) => set('type', value)}
                  options={incidentTypeKeys.map((key) => ({
                    id: key,
                    name: t(`hse.incidentType.${key}`),
                  }))}
                />
              </label>
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.severity')}</span>
                <HseSelect
                  value={form.severity}
                  onChange={(value) => set('severity', value)}
                  options={incidentSeverityKeys.map((key) => ({
                    id: key,
                    name: t(`hse.severity.${key}`),
                  }))}
                />
              </label>
              {showField('injuryCount') && (
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.injuryCount')}</span>
                  <Input
                    type='number'
                    min={0}
                    value={form.injuryCount}
                    onChange={(event) => set('injuryCount', event.target.value)}
                  />
                </label>
              )}
              {showField('lostDays') && (
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.lostDays')}</span>
                  <Input
                    type='number'
                    min={0}
                    value={form.lostDays}
                    onChange={(event) => set('lostDays', event.target.value)}
                  />
                </label>
              )}
            </div>
            <label className='grid gap-1.5 text-sm'>
              <span>{t('hse.fields.description')} *</span>
              <Textarea
                rows={4}
                value={form.description}
                onChange={(event) => {
                  setValidationError('');
                  set('description', event.target.value);
                }}
              />
            </label>
            {showField('environmentalRelease') && (
              <label className='flex items-center gap-2 text-sm'>
                <input
                  type='checkbox'
                  checked={form.environmentalRelease}
                  onChange={(event) =>
                    set('environmentalRelease', event.target.checked)
                  }
                />
                {t('hse.fields.environmentalRelease')}
              </label>
            )}
            {validationError ? (
              <p className='text-sm text-destructive'>{validationError}</p>
            ) : null}
            {create.isError ? (
              <p className='text-sm text-destructive'>
                {errorText(create.error)}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setOpen(false)}
              disabled={create.isPending}
            >
              {t('hse.cancel')}
            </Button>
            <Button
              onClick={() => {
                if (
                  !form.subjectId ||
                  !form.location.trim() ||
                  !form.description.trim()
                ) {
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
          if (!value) setTransition(null);
        }}
      >
        <DialogContent className='sm:max-w-xl'>
          <DialogHeader>
            <DialogTitle>
              {transition
                ? t(`hse.action.${transition.action}`)
                : t('hse.fields.actions')}
            </DialogTitle>
            <DialogDescription>
              {t('hse.incidentTransitionDescription')}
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
                {deciding && showField('actions') && (
                  <div>
                    <span className='text-muted-foreground'>
                      {t('hse.fields.correctiveActions')}
                    </span>
                    <p>{transition.row.actions || '—'}</p>
                  </div>
                )}
                {deciding &&
                  showField('actions') &&
                  lastStep?.note &&
                  lastStep.note.trim() !== transition.row.actions?.trim() && (
                    <p>
                      {t('hse.fields.note')} · {lastStep.note}
                    </p>
                  )}
                {transition.action === 'submit' &&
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
            {transition?.action === 'rectify' ? (
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.rootCause')}</span>
                <Textarea
                  rows={3}
                  value={rootCause}
                  onChange={(event) => setRootCause(event.target.value)}
                />
              </label>
            ) : null}
            {transition?.action === 'rectify' ? (
              <div className='grid gap-2 sm:grid-cols-2'>
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.owner')}</span>
                  <HseSelect
                    value={ownerId}
                    onChange={setOwnerId}
                    options={employees}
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
              </div>
            ) : null}
            {(transition?.action === 'rectify' ||
              transition?.action === 'submit') &&
              showField('actions') && (
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.correctiveActions')}</span>
                  <Textarea
                    rows={3}
                    value={corrective}
                    onChange={(event) => setCorrective(event.target.value)}
                  />
                </label>
              )}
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
                (transition?.action === 'rectify' &&
                  (!rootCause.trim() || !ownerId || !dueAt)) ||
                (transition?.action === 'submit' && !corrective.trim()) ||
                (transition?.action === 'return' && !note.trim())
              }
            >
              {advance.isPending ? t('hse.saving') : t('hse.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <HseDetailDialog
        kind='incident'
        row={detailRow}
        onClose={() => setDetailRow(null)}
      />
    </PageContainer>
  );
}
