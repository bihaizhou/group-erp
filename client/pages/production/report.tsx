import { useMobileWorkspace } from '../../hooks/use-mobile-workspace.js';
import { computeShiftYieldMetrics, previewShift } from './yield.js';
import { ShiftBalance } from './shift-balance.js';
import { ShiftAttendance } from './shift-attendance.js';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Save, Trash2 } from 'lucide-react';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { Alert, AlertDescription } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import {
  nativeSelectClass,
  readOnlyValueClass,
} from '#components/native-controls';
import { Spinner } from '#components/ui/spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { randomUuid } from '#lib/random-id';
import { businessClock, businessInstant } from '#lib/business-date';
import { useSettingsLeave } from '../settings/hooks.js';
import { ShiftReportTabs } from './shift-report-tabs.js';
import type {
  AttendanceRoster,
  AttendanceStatus,
  DowntimeCategory,
  DowntimeImpact,
  OvertimeCompensation,
  OvertimeType,
  ProductionReport,
  ProductionReportContext,
  ShiftReport,
} from './model.js';

type ReportForm = {
  runtimeMinutes: string;
  runtimeEdited: boolean;
  downtimeMinutes: string;
  notes: string;
};

type MaterialDraft = {
  quantity: string;
  stock: string;
};

type AttendanceDraft = {
  personId: string;
  personName: string;
  positionId: string;
  positionName: string;
  status: AttendanceStatus;
  absenceReason: string;
  overtimeHours: string;
  overtimeContent: string;
};

type DowntimeDraft = {
  id: string;
  equipmentId: string;
  time: string;
  endTime: string;
  category: DowntimeCategory;
  impact: DowntimeImpact;
  description: string;
  resolution: string;
};

type OvertimeDraft = {
  id: string;
  personId: string;
  hours: string;
  type: OvertimeType;
  compensation: OvertimeCompensation;
  reason: string;
};

type MaintenanceDraft = {
  id: string;
  equipmentId: string;
  kind: 'repair' | 'maintenance';
  description: string;
  assigneeName: string;
};

const statuses: AttendanceStatus[] = [
  'present',
  'absent',
  'leave',
  'rest',
  'unrecorded',
];
const downtimeCategories: DowntimeCategory[] = [
  'equipment',
  'production',
  'utility',
  'material',
  'quality',
  'other',
];
const downtimeImpacts: DowntimeImpact[] = ['stop', 'speed_loss', 'other'];
const overtimeTypes: OvertimeType[] = ['planned', 'temporary', 'holiday'];
const overtimeCompensations: OvertimeCompensation[] = [
  'none',
  'time_off',
  'pay',
];

const quantity = (value: string) => value.trim() || '0';
const shanghaiTime = () => businessClock();
const addDays = (date: string, days: number): string => {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
/** Resolve HH:mm on the report date, advancing pre-08:00 night-shift times to the next calendar day. */
const shiftTimeDate = (
  date: string,
  shift: 'day' | 'night',
  time: string,
): string => {
  const hour = Number((time || '00:00').split(':')[0] ?? 0);
  return shift === 'night' && Number.isFinite(hour) && hour < 8
    ? addDays(date, 1)
    : date;
};
const resolveDowntimeRange = (
  date: string,
  shift: 'day' | 'night',
  startTime: string,
  endTime: string,
): {
  startedAt: string;
  endedAt: string | undefined;
  durationMinutes: number | null;
} => {
  const startDate = shiftTimeDate(date, shift, startTime);
  const startedAt = businessInstant(startDate, startTime);
  if (!endTime) {
    return { startedAt, endedAt: undefined, durationMinutes: null };
  }
  let endDate = shiftTimeDate(date, shift, endTime);
  let endedAt = businessInstant(endDate, endTime);
  if (shift === 'night' && Date.parse(endedAt) < Date.parse(startedAt)) {
    endDate = addDays(endDate, 1);
    endedAt = businessInstant(endDate, endTime);
  }
  const diffMs = Date.parse(endedAt) - Date.parse(startedAt);
  return {
    startedAt,
    endedAt,
    durationMinutes:
      Number.isFinite(diffMs) && diffMs > 0 ? Math.round(diffMs / 60000) : null,
  };
};
const clock = (value: string) => businessClock(new Date(value));
const emptyForm = (report: ShiftReport | null): ReportForm => ({
  runtimeMinutes: String(report?.runtimeMinutes ?? 0),
  runtimeEdited: Boolean(report && report.runtimeMinutes > 0),
  downtimeMinutes: String(report?.downtimeMinutes ?? 0),
  notes: report?.notes ?? '',
});

/** Physical count minus the book quantity snapshotted at submission time. */
const difference = (stock: string, book: string | null | undefined) => {
  if (!stock.trim() || book === null || book === undefined) return '—';
  const value = Number(stock) - Number(book);
  if (!Number.isFinite(value)) return '—';
  const formatted = value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  return `${value > 0 ? '+' : ''}${formatted === '-0' ? '0' : formatted}`;
};
const fromRoster = (roster: AttendanceRoster): AttendanceDraft[] =>
  roster.rows.map((row) => ({
    personId: row.personId,
    personName: row.personName,
    positionId: row.positionId,
    positionName: row.positionName,
    status: row.status,
    absenceReason: row.absenceReason ?? '',
    overtimeHours: row.overtimeMinutes ? String(row.overtimeMinutes / 60) : '',
    overtimeContent: row.overtimeContent ?? '',
  }));

export default function ProductionReportPage() {
  const { t } = useTranslation();
  const mobile = useMobileWorkspace();
  const api = useApiClient();
  const [params] = useSearchParams();
  const urlSubjectId = params.get('subjectId') ?? '';
  const { can: canViewEquipment } = useCan({
    resource: { type: 'page', id: 'production-equipment' },
    action: 'access',
  });
  const { can: canViewSetup } = useCan({
    resource: { type: 'page', id: 'production-setup' },
    action: 'access',
  });
  const { can: canViewShiftReports } = useCan({
    resource: { type: 'page', id: 'production-shift-reports' },
    action: 'access',
  });
  const queryClient = useQueryClient();
  const context = useQuery({
    retry: false,
    queryKey: ['production-report-context'],
    queryFn: ({ signal }) =>
      api.request<{ data: ProductionReportContext }>({
        path: 'production/report-context',
        signal,
      }),
  });
  const identity = context.data?.data.identity ?? null;
  const allUnits = identity?.units ?? [];
  const scopedUnits = urlSubjectId
    ? allUnits.filter(
        (unit) => !unit.subjectId || unit.subjectId === urlSubjectId,
      )
    : allUnits;
  const units = scopedUnits.length ? scopedUnits : allUnits;
  const multiCompanyUnits =
    new Set(units.map((unit) => unit.subjectId).filter(Boolean)).size > 1;
  const [unitId, setUnitId] = useState('');
  const [backfill, setBackfill] = useState(false);
  const [customDate, setCustomDate] = useState('');
  const [customShift, setCustomShift] = useState<'day' | 'night'>('day');
  const currentDate =
    context.data?.data.reportDate ?? context.data?.data.businessDate ?? '';
  const currentShift = context.data?.data.shift ?? 'day';
  const preferredUnit =
    units.find(
      (unit) => unit.id === identity?.defaultUnitId && unit.hasMaterials,
    ) ??
    units.find((unit) => unit.hasMaterials) ??
    units.find((unit) => unit.id === identity?.defaultUnitId) ??
    units[0];
  const activeUnitId =
    units.find((unit) => unit.id === unitId)?.id ?? preferredUnit?.id ?? '';
  const activeDate = (backfill && customDate) || currentDate;
  const activeShift = backfill ? customShift : currentShift;
  const toggleBackfill = () => {
    if (backfill) {
      setBackfill(false);
      return;
    }
    setCustomDate(currentDate);
    setCustomShift(currentShift);
    setBackfill(true);
  };
  const activeUnit = units.find((unit) => unit.id === activeUnitId) ?? null;
  const selectionKey = `${activeUnitId}:${activeDate}:${activeShift}`;

  const report = useQuery({
    retry: false,
    refetchOnWindowFocus: false,
    enabled: Boolean(activeUnitId && activeDate),
    queryKey: ['production-report', activeUnitId, activeDate, activeShift],
    queryFn: ({ signal }) =>
      api.request<{ data: ProductionReport }>({
        path: 'production/report',
        query: {
          unitId: activeUnitId,
          reportDate: activeDate,
          shift: activeShift,
        },
        signal,
      }),
  });
  const data = report.data?.data;
  const pageFields = usePageFieldVisibility('production-report');
  const showMaterialField = (field: string) =>
    pageFields.visible('production.report.material', field);
  const showShiftField = (field: string) =>
    pageFields.visible('production.report.shift', field);
  const showAttendanceField = (field: string) =>
    pageFields.visible('production.report.attendance', field);
  const showDowntimeField = (field: string) =>
    pageFields.visible('production.report.downtime', field);
  const showMaintenanceField = (field: string) =>
    pageFields.visible('production.report.maintenance', field);
  const showOvertimeField = (field: string) =>
    pageFields.visible('production.report.overtime', field);
  const seeQuantity = pageFields.visible(
    'production.report.material',
    'quantity',
  );
  const seeStock =
    pageFields.visible('production.report.material', 'stockQuantity') &&
    showMaterialField('stockQuantity');
  const seeBook =
    pageFields.visible('production.report.material', 'bookQuantity') &&
    showMaterialField('bookQuantity');
  const writeQuantity = pageFields.writable(
    'production.report.material',
    'quantity',
  );
  const writeStock = pageFields.writable(
    'production.report.material',
    'stockQuantity',
  );

  const [form, setForm] = useState<ReportForm>(() => emptyForm(null));
  const [materialDrafts, setMaterialDrafts] = useState<
    Record<string, MaterialDraft>
  >({});
  const [rows, setRows] = useState<AttendanceDraft[]>([]);
  const [downtime, setDowntime] = useState<DowntimeDraft[]>([]);
  const [overtime, setOvertime] = useState<OvertimeDraft[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceDraft[]>([]);
  const [notice, setNotice] = useState<{ key: string; text: string } | null>(
    null,
  );
  const [dirty, setDirty] = useState(false);
  const noticeText = notice?.key === selectionKey ? notice.text : '';
  const hydratedRef = useRef('');

  useEffect(() => {
    if (!data) return;
    const key = `${data.unit.id}:${data.reportDate}:${data.shift}:${
      data.report?.version ?? 'new'
    }`;
    if (hydratedRef.current === key) return;
    hydratedRef.current = key;
    setForm(emptyForm(data.report));
    setMaterialDrafts(
      Object.fromEntries(
        (data.materials ?? []).map((material) => {
          const saved = data.report?.materials?.find(
            (line) => line.skuId === material.skuId,
          );
          return [
            material.skuId,
            {
              quantity: saved?.quantity ?? '',
              stock: saved?.stockQuantity ?? '',
            },
          ];
        }),
      ),
    );
    setRows(fromRoster(data.attendance));
    setDowntime([]);
    setOvertime([]);
    setMaintenance([]);
    setDirty(false);
  }, [data]);

  const existingDowntime = data?.downtime.events ?? [];
  const existingDowntimeMinutes = existingDowntime
    .filter((event) => event.status !== 'cancelled')
    .reduce((sum, event) => sum + Number(event.durationMinutes || 0), 0);
  const pendingDowntimeMinutes = downtime.reduce((sum, row) => {
    if (!row.endTime) return sum;
    const range = resolveDowntimeRange(
      activeDate,
      activeShift,
      row.time,
      row.endTime,
    );
    return range.durationMinutes ? sum + range.durationMinutes : sum;
  }, 0);
  const hasDowntimeEvents = existingDowntime.length > 0 || downtime.length > 0;
  const effectiveDowntimeMinutes = hasDowntimeEvents
    ? Math.min(1440, existingDowntimeMinutes + pendingDowntimeMinutes)
    : Number(form.downtimeMinutes || 0);
  const displayedRuntimeMinutes =
    !form.runtimeEdited && (!data?.report || data.report.runtimeMinutes === 0)
      ? String(Math.max(0, 720 - effectiveDowntimeMinutes))
      : form.runtimeMinutes;

  const metrics =
    data?.report && data.report.status !== 'draft'
      ? computeShiftYieldMetrics(data.report)
      : previewShift(data?.materials ?? [], materialDrafts);
  const attendanceRows =
    data?.report?.status === 'confirmed' ? data.attendance.rows : rows;
  const missingPeople = attendanceRows.filter(
    (r) => r.status === 'unrecorded',
  ).length;
  const absentPeople = attendanceRows.filter(
    (r) => r.status === 'absent',
  ).length;
  const showGap =
    seeQuantity && metrics.gap !== 0 && data?.report?.status !== 'confirmed';
  const needsExplanation = showGap || missingPeople > 0;
  const canExplain =
    showShiftField('notes') &&
    pageFields.writable('production.report.shift', 'notes');
  const save = useMutation({
    retry: false,
    mutationFn: () => {
      const locked = data?.report && data.report.status !== 'draft';
      if (!locked && needsExplanation && canExplain && !form.notes.trim()) {
        document.getElementById('shift-handoff-notes')?.focus();
        throw new Error(t('handoff.explain'));
      }
      const payload = {
        unitId: activeUnitId,
        reportDate: activeDate,
        shift: activeShift,
        ...(locked
          ? {}
          : {
              report: {
                runtimeMinutes: Number(displayedRuntimeMinutes || 0),
                downtimeMinutes: effectiveDowntimeMinutes,
                notes: form.notes.trim() || null,
                materials: (data?.materials ?? []).map((material) => {
                  const draft = materialDrafts[material.skuId] ?? {
                    quantity: '',
                    stock: '',
                  };
                  return {
                    skuId: material.skuId,
                    role: material.role,
                    ...(writeQuantity
                      ? { quantity: quantity(draft.quantity) }
                      : {}),
                    ...(writeStock
                      ? { stockQuantity: draft.stock.trim() || null }
                      : {}),
                    note: null,
                  };
                }),
                ...(data?.report ? { version: data.report.version } : {}),
              },
            }),
        attendance: rows
          .filter((row) => row.status !== 'unrecorded')
          .map((row) => ({
            personId: row.personId,
            positionId: row.positionId,
            status: row.status,
            absenceReason: row.absenceReason.trim() || null,
            overtimeMinutes: Math.round(Number(row.overtimeHours || 0) * 60),
            overtimeContent: row.overtimeContent.trim() || null,
          })),
        downtime: downtime.map((row) => {
          const range = resolveDowntimeRange(
            activeDate,
            activeShift,
            row.time,
            row.endTime,
          );
          return {
            id: row.id,
            ...(row.equipmentId ? { equipmentId: row.equipmentId } : {}),
            startedAt: range.startedAt,
            ...(range.endedAt ? { endedAt: range.endedAt } : {}),
            category: row.category,
            impact: row.impact,
            description: row.description.trim(),
            ...(row.resolution.trim()
              ? { resolution: row.resolution.trim() }
              : {}),
          };
        }),
        overtime: overtime.map((row) => ({
          id: row.id,
          personId: row.personId,
          hours: Number(row.hours),
          type: row.type,
          reason: row.reason.trim(),
          compensation: row.compensation,
        })),
        maintenance: maintenance.map((row) => ({
          id: row.id,
          equipmentId: row.equipmentId,
          kind: row.kind,
          description: row.description.trim(),
          assigneeName: row.assigneeName.trim() || null,
        })),
      };
      return api.request<{ data: ProductionReport }>({
        path: 'production/report',
        method: 'PUT',
        json: payload,
      });
    },
    onSuccess: (result) => {
      queryClient.setQueryData(
        [
          'production-report',
          result.data.unit.id,
          result.data.reportDate,
          result.data.shift,
        ],
        result,
      );
      setDirty(false);
      setNotice({ key: selectionKey, text: t('production.reportSaved') });
    },
    onError: (error) => {
      const raw = error instanceof Error ? error.message : String(error);
      const friendly =
        raw === 'The request contains invalid fields.' ||
        raw.includes('invalid fields')
          ? t('production.invalidFieldsError')
          : raw;
      setNotice({ key: selectionKey, text: friendly });
    },
  });
  const leave = useSettingsLeave(
    dirty ||
      downtime.length > 0 ||
      overtime.length > 0 ||
      maintenance.length > 0,
    save.isPending,
  );

  const title = t('production.reportTitle');
  const update = (patch: Partial<ReportForm>) => {
    setDirty(true);
    setForm((current) => ({ ...current, ...patch }));
  };
  const updateRow = (personId: string, patch: Partial<AttendanceDraft>) => {
    setDirty(true);
    setRows((current) =>
      current.map((row) =>
        row.personId === personId ? { ...row, ...patch } : row,
      ),
    );
  };
  const updateMaterial = (skuId: string, patch: Partial<MaterialDraft>) => {
    setDirty(true);
    setMaterialDrafts((current) => ({
      ...current,
      [skuId]: { ...{ quantity: '', stock: '' }, ...current[skuId], ...patch },
    }));
  };
  const materialGroups = (
    ['feedstock', 'product', 'byproduct', 'auxiliary'] as const
  )
    .map((role) => ({
      role,
      rows: (data?.materials ?? []).filter(
        (material) => material.role === role,
      ),
    }))
    .filter((group) => group.rows.length);

  if (context.isPending)
    return (
      <PageContainer>
        <PageHeader title={title} />
        <div className='flex items-center gap-2 text-sm text-muted-foreground'>
          <Spinner />
          {t('production.loading')}
        </div>
      </PageContainer>
    );

  const contextData = context.data?.data;

  if (context.error)
    return (
      <PageContainer>
        <PageHeader title={title} />
        <Alert variant='destructive'>
          <AlertDescription>{context.error.message}</AlertDescription>
        </Alert>
        <div>
          <Button variant='outline' onClick={() => void context.refetch()}>
            {t('production.refresh')}
          </Button>
        </div>
      </PageContainer>
    );

  if (!contextData) return null;

  if (!identity?.employee && !identity?.superAdmin)
    return (
      <PageContainer>
        <PageHeader title={title} />
        <ShiftReportTabs active='report' />
        <Alert variant='destructive'>
          <AlertDescription>
            {t('production.reportNoEmployee')}
          </AlertDescription>
        </Alert>
      </PageContainer>
    );

  if (identity.reason === 'NO_PRODUCTION_POSITION' || units.length === 0)
    return (
      <PageContainer>
        <PageHeader title={title} />
        <ShiftReportTabs active='report' />
        <Alert variant='destructive'>
          <AlertDescription>
            {t('production.reportNoPosition')}
          </AlertDescription>
        </Alert>
      </PageContainer>
    );

  const readOnly = !contextData.canManage;
  const locked =
    readOnly || Boolean(data?.report && data.report.status !== 'draft');
  const existingOvertime = data?.overtime.records ?? [];
  const equipment = data?.equipment ?? [];
  const existingMaintenance = data?.maintenance ?? [];
  const addDowntime = (draft: Omit<DowntimeDraft, 'id'>) => {
    setDowntime((current) => [...current, { ...draft, id: randomUuid() }]);
  };
  const addOvertime = (draft: Omit<OvertimeDraft, 'id'>) =>
    setOvertime((current) => [...current, { ...draft, id: randomUuid() }]);
  const addMaintenance = (draft: Omit<MaintenanceDraft, 'id'>) =>
    setMaintenance((current) => [...current, { ...draft, id: randomUuid() }]);

  return (
    <PageContainer>
      <PageHeader
        title={title}
        description={t('production.reportDescription')}
      />
      <ShiftReportTabs active='report' />
      <Card>
        <CardContent className='space-y-3 py-4'>
          <div className='flex flex-wrap items-center justify-between gap-2 border-b pb-3 text-sm'>
            <div className='flex flex-wrap items-center gap-x-5 gap-y-1'>
              <span>
                <span className='mr-1.5 text-xs text-muted-foreground'>
                  {t('production.reportCompany')}
                </span>
                <span className='font-medium'>
                  {[identity.company?.code, identity.company?.name]
                    .filter(Boolean)
                    .join(' · ') ||
                    activeUnit?.subjectName ||
                    '—'}
                </span>
              </span>
              <span>
                <span className='mr-1.5 text-xs text-muted-foreground'>
                  {t('production.position')}
                </span>
                <span className='font-medium'>
                  {activeUnit?.positionName ?? identity.position?.name ?? '—'}
                </span>
              </span>
              <span>
                <span className='mr-1.5 text-xs text-muted-foreground'>
                  {t('production.reportReporter')}
                </span>
                <span className='font-medium'>
                  {identity.employee?.name ?? '—'}
                </span>
              </span>
            </div>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              disabled={readOnly}
              onClick={toggleBackfill}
            >
              {backfill
                ? t('production.reportBackfillReset')
                : t('production.reportBackfill')}
            </Button>
          </div>
          <div className='grid gap-3 sm:grid-cols-3'>
            <div className='space-y-1 text-sm'>
              <span className='text-xs text-muted-foreground'>
                {t('production.unit')}
              </span>
              {units.length > 1 ? (
                <select
                  className={nativeSelectClass}
                  value={activeUnitId}
                  onChange={(event) => setUnitId(event.target.value)}
                >
                  {units.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {multiCompanyUnits && unit.subjectName
                        ? `${unit.subjectName} · ${unit.name}`
                        : unit.name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className={readOnlyValueClass}>
                  {activeUnit ? activeUnit.name : '—'}
                </div>
              )}
            </div>
            <div className='space-y-1 text-sm'>
              <span className='text-xs text-muted-foreground'>
                {t('production.reportDate')}
              </span>
              {backfill ? (
                <Input
                  type='date'
                  max={contextData.businessDate}
                  value={customDate}
                  onChange={(event) => setCustomDate(event.target.value)}
                />
              ) : (
                <div className={readOnlyValueClass}>{activeDate}</div>
              )}
            </div>
            <div className='space-y-1 text-sm'>
              <span className='text-xs text-muted-foreground'>
                {t('production.shift')}
              </span>
              {backfill ? (
                <select
                  className={nativeSelectClass}
                  value={customShift}
                  onChange={(event) =>
                    setCustomShift(event.target.value as 'day' | 'night')
                  }
                >
                  <option value='day'>{t('production.shifts.day')}</option>
                  <option value='night'>{t('production.shifts.night')}</option>
                </select>
              ) : (
                <div className={readOnlyValueClass}>
                  {activeShift === 'night'
                    ? t('production.shifts.night')
                    : t('production.shifts.day')}
                </div>
              )}
            </div>
          </div>
          {backfill ? (
            <p className='text-xs text-muted-foreground'>
              {t('production.reportBackfillHint')}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <ReadOnlyNotice canManage={contextData.canManage} canApprove={false} />

      {report.isPending ? (
        <div className='flex items-center gap-2 text-sm text-muted-foreground'>
          <Spinner />
          {t('production.loading')}
        </div>
      ) : report.error ? (
        <Alert variant='destructive'>
          <AlertDescription>{report.error.message}</AlertDescription>
        </Alert>
      ) : null}

      {data ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{t('production.reportOutput')}</CardTitle>
              <CardDescription>
                {data.report && data.report.status !== 'draft'
                  ? data.report
                    ? t('handoff.locked', {
                        state: t(
                          ('production.shiftReportStatus.' +
                            data.report
                              .status) as 'production.shiftReportStatus.confirmed',
                        ),
                      })
                    : t('production.reportReadOnly')
                  : readOnly
                    ? t('production.reportReadOnly')
                    : t('production.reportOutputHint')}
              </CardDescription>
            </CardHeader>
            <CardContent className='space-y-4'>
              {data.weighbillSummary && data.weighbillSummary.trips > 0 ? (
                <div className='flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm'>
                  <span className='text-foreground'>
                    {t('production.weighbillSummaryStrip', {
                      trips: data.weighbillSummary.trips,
                      net: data.weighbillSummary.netTons.toFixed(2),
                      dry: data.weighbillSummary.dryTons.toFixed(2),
                    })}
                  </span>
                  {!locked &&
                  writeQuantity &&
                  data.materials.some((m) => m.role === 'feedstock') ? (
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      onClick={() => {
                        const feedstocks = data.materials.filter(
                          (m) => m.role === 'feedstock',
                        );
                        const target =
                          feedstocks.find((m) => {
                            const hay =
                              `${m.skuCode ?? ''} ${m.skuName ?? ''}`.toUpperCase();
                            return (
                              hay.includes('SLAG') ||
                              hay.includes('原渣') ||
                              hay.includes('炉渣')
                            );
                          }) ?? feedstocks[0];
                        if (!target || !data.weighbillSummary) return;
                        updateMaterial(target.skuId, {
                          quantity: String(data.weighbillSummary.netTons),
                        });
                        setNotice({
                          key: selectionKey,
                          text: t('production.weighbillFilledNotice', {
                            net: data.weighbillSummary.netTons.toFixed(2),
                          }),
                        });
                      }}
                    >
                      {t('production.weighbillFillFeedstock')}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {!data.materials.length ? (
                <div className='flex flex-wrap items-center gap-2 text-sm text-muted-foreground'>
                  <span>{t('production.reportNoMaterials')}</span>
                  {canViewSetup && !mobile ? (
                    <Link
                      className='text-primary underline underline-offset-4'
                      to={
                        urlSubjectId || activeUnit?.subjectId
                          ? `/functions/production/setup?subjectId=${encodeURIComponent(
                              urlSubjectId || activeUnit?.subjectId || '',
                            )}`
                          : '/functions/production/setup'
                      }
                    >
                      {t('production.goProductionSetup')}
                    </Link>
                  ) : null}
                </div>
              ) : null}
              {(() => {
                if (!seeQuantity || !data.materials.length) return null;
                const {
                  feedstockTons,
                  metalTons,
                  sandTons,
                  recoveryPct,
                  sandPct,
                } = metrics;
                return (
                  <div className='rounded-lg border bg-muted/25 p-3'>
                    <div className='grid grid-cols-2 gap-3 lg:grid-cols-4'>
                      <div>
                        <div className='text-xs text-muted-foreground'>
                          {t('production.yieldMetricFeedstock')}
                        </div>
                        <div className='mt-0.5 text-lg font-semibold tabular-nums'>
                          {feedstockTons.toFixed(2)}{' '}
                          {t('production.weighbillUi.tonUnit')}
                        </div>
                      </div>
                      <div>
                        <div className='text-xs text-muted-foreground'>
                          {t('production.yieldMetricMetal')}
                        </div>
                        <div className='mt-0.5 text-lg font-semibold tabular-nums'>
                          {metalTons.toFixed(3)}{' '}
                          {t('production.weighbillUi.tonUnit')}
                        </div>
                      </div>
                      <div>
                        <div className='text-xs text-muted-foreground'>
                          {t('production.yieldMetricRecovery')}
                        </div>
                        <div className='mt-0.5 text-lg font-semibold tabular-nums'>
                          {recoveryPct !== null
                            ? `${recoveryPct.toFixed(2)}%`
                            : '—'}
                        </div>
                      </div>
                      <div>
                        <div className='text-xs text-muted-foreground'>
                          {t('production.yieldMetricSand')}
                        </div>
                        <div className='mt-0.5 text-lg font-semibold tabular-nums'>
                          {sandTons.toFixed(2)}{' '}
                          {t('production.weighbillUi.tonUnit')}
                          {sandPct !== null ? (
                            <span className='ml-1.5 text-xs font-normal text-muted-foreground'>
                              ({sandPct.toFixed(1)}%)
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                    <p className='mt-1.5 text-xs text-muted-foreground'>
                      {t('production.yieldMetricHint')}
                    </p>
                  </div>
                );
              })()}
              {data.report?.status === 'confirmed' &&
                seeQuantity &&
                showShiftField('notes') && (
                  <ShiftBalance
                    key={`${data.report.id}:${data.report.version}`}
                    row={data.report}
                    mode={
                      !readOnly && writeQuantity && canExplain
                        ? 'entry'
                        : 'read'
                    }
                  />
                )}
              {materialGroups.map((group) => (
                <div key={group.role} className='space-y-2'>
                  <p className='text-sm font-medium'>
                    {t(`production.materialRoles.${group.role}`)}
                  </p>
                  <div className='overflow-x-auto rounded-lg border'>
                    <table data-mobile-ledger className='w-full text-sm'>
                      <thead className='bg-muted/50 text-left'>
                        <tr>
                          <th className='whitespace-nowrap px-3 py-2'>
                            {t('production.materialName')}
                          </th>
                          {seeQuantity ? (
                            <th className='w-36 whitespace-nowrap px-3 py-2'>
                              {t('production.materialQuantity')}
                            </th>
                          ) : null}
                          {seeStock ? (
                            <th className='w-44 whitespace-nowrap px-3 py-2'>
                              {t('production.materialStock')}
                            </th>
                          ) : null}
                          {seeBook ? (
                            <>
                              <th className='w-28 whitespace-nowrap px-3 py-2'>
                                {t('production.materialBook')}
                              </th>
                              <th className='w-24 whitespace-nowrap px-3 py-2'>
                                {t('production.materialDifference')}
                              </th>
                            </>
                          ) : null}
                        </tr>
                      </thead>
                      <tbody>
                        {group.rows.map((material) => {
                          const draft = materialDrafts[material.skuId] ?? {
                            quantity: '',
                            stock: '',
                          };
                          const saved = data.report?.materials?.find(
                            (line) => line.skuId === material.skuId,
                          );
                          const book =
                            saved?.bookQuantity ?? material.bookQuantity;
                          return (
                            <tr key={material.skuId} className='border-t'>
                              <td className='px-3 py-2'>
                                {material.skuCode} {material.skuName}
                                <span className='ml-1 text-xs text-muted-foreground'>
                                  {material.unit}
                                </span>
                              </td>
                              {seeQuantity ? (
                                <td className='px-3 py-2'>
                                  <Input
                                    inputMode='decimal'
                                    disabled={locked || !writeQuantity}
                                    value={draft.quantity}
                                    onChange={(event) =>
                                      updateMaterial(material.skuId, {
                                        quantity: event.target.value,
                                      })
                                    }
                                  />
                                </td>
                              ) : null}
                              {seeStock ? (
                                <td className='px-3 py-2'>
                                  <Input
                                    inputMode='decimal'
                                    disabled={locked || !writeStock}
                                    value={draft.stock}
                                    onChange={(event) =>
                                      updateMaterial(material.skuId, {
                                        stock: event.target.value,
                                      })
                                    }
                                  />
                                </td>
                              ) : null}
                              {seeBook ? (
                                <>
                                  <td className='px-3 py-2 text-muted-foreground'>
                                    {book ?? '—'}
                                  </td>
                                  <td className='px-3 py-2'>
                                    {difference(draft.stock, book)}
                                  </td>
                                </>
                              ) : null}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
              <div className='grid max-w-2xl gap-3 sm:grid-cols-2'>
                {showShiftField('runtimeMinutes') ? (
                  <label className='space-y-1 text-sm'>
                    <span>{t('production.runtimeMinutes')}</span>
                    <Input
                      type='number'
                      min='0'
                      max='1440'
                      disabled={locked}
                      value={displayedRuntimeMinutes}
                      onChange={(event) =>
                        update({
                          runtimeMinutes: event.target.value,
                          runtimeEdited: true,
                        })
                      }
                    />
                  </label>
                ) : null}
                {showShiftField('downtimeMinutes') ? (
                  <div className='space-y-1 text-sm'>
                    <span>{t('production.downtimeMinutes')}</span>
                    <div className={readOnlyValueClass}>
                      {effectiveDowntimeMinutes}
                    </div>
                    <p className='text-xs text-muted-foreground'>
                      {t('production.reportDowntimeAutoHint')}
                    </p>
                  </div>
                ) : null}
              </div>
              {(needsExplanation || absentPeople > 0) && (
                <div
                  className='space-y-1 rounded-lg border border-dashed bg-muted/40 p-3 text-sm'
                  role='status'
                >
                  {showGap && (
                    <p>
                      {t('handoff.gap', { tons: String(metrics.gap) })} ·{' '}
                      {t('handoff.gapReason')}
                    </p>
                  )}
                  {missingPeople > 0 && (
                    <p>
                      {t('production.massBalance.missing', {
                        count: missingPeople,
                      })}
                    </p>
                  )}
                  {absentPeople > 0 && (
                    <p>
                      {t('production.massBalance.absent', {
                        count: absentPeople,
                      })}
                    </p>
                  )}
                  {!locked && needsExplanation && canExplain && (
                    <p className='font-medium'>{t('handoff.explain')}</p>
                  )}
                </div>
              )}
              {showShiftField('notes') ? (
                <label className='space-y-1 text-sm'>
                  <span>{t('production.notes')}</span>
                  <Textarea
                    id='shift-handoff-notes'
                    aria-required={needsExplanation && canExplain}
                    disabled={locked || !canExplain}
                    value={form.notes}
                    onChange={(event) => update({ notes: event.target.value })}
                  />
                </label>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className='flex flex-row flex-wrap items-start justify-between gap-2'>
              <div>
                <CardTitle>{t('production.reportAttendance')}</CardTitle>
                <CardDescription>
                  {t('production.reportAttendanceHint')}
                </CardDescription>
              </div>
              {!locked && rows.length > 0 ? (
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => {
                    setDirty(true);
                    setRows((current) =>
                      current.map((item) => ({
                        ...item,
                        status: 'present',
                        absenceReason: '',
                      })),
                    );
                  }}
                >
                  {t('production.markAllPresent')}
                </Button>
              ) : null}
            </CardHeader>
            <CardContent className='space-y-3'>
              {data.report?.status === 'confirmed' &&
              data.attendance.rows.length ? (
                <ShiftAttendance
                  key={data.report.id}
                  report={data.report}
                  rows={data.attendance.rows}
                  showStatus={showAttendanceField('status')}
                  showReason={showAttendanceField('absenceReason')}
                  canAdd={
                    !readOnly &&
                    ['status', 'absenceReason'].every((field) =>
                      pageFields.writable(
                        'production.report.attendance',
                        field,
                      ),
                    )
                  }
                />
              ) : rows.length ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('production.person')}</TableHead>
                      <TableHead>{t('production.position')}</TableHead>
                      <TableHead>{t('production.statusLabel')}</TableHead>
                      {showAttendanceField('absenceReason') ? (
                        <TableHead>{t('production.absenceReason')}</TableHead>
                      ) : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => (
                      <TableRow key={row.personId}>
                        <TableCell>{row.personName}</TableCell>
                        <TableCell className='text-muted-foreground'>
                          {row.positionName}
                        </TableCell>
                        <TableCell>
                          <select
                            className={`${nativeSelectClass} min-w-24`}
                            aria-label={`${t('production.statusLabel')} · ${row.personName}`}
                            disabled={locked}
                            value={row.status}
                            onChange={(event) => {
                              const status = event.target
                                .value as AttendanceStatus;
                              updateRow(row.personId, { status });
                            }}
                          >
                            {statuses.map((value) => (
                              <option key={value} value={value}>
                                {t(`production.status.${value}`)}
                              </option>
                            ))}
                          </select>
                        </TableCell>
                        {showAttendanceField('absenceReason') ? (
                          <TableCell>
                            <Input
                              disabled={locked}
                              value={row.absenceReason}
                              placeholder={t(
                                'production.absenceReasonPlaceholder',
                              )}
                              onChange={(event) =>
                                updateRow(row.personId, {
                                  absenceReason: event.target.value,
                                })
                              }
                            />
                          </TableCell>
                        ) : null}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <p className='text-sm text-muted-foreground'>
                  {t('production.empty')}
                </p>
              )}
              <p className='text-xs text-muted-foreground'>
                {t('production.reportAttendanceOvertimeHint')}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('production.reportDowntime')}</CardTitle>
              <CardDescription>
                {t('production.reportDowntimeHint')}
              </CardDescription>
            </CardHeader>
            <CardContent className='space-y-3'>
              {locked ? null : (
                <DowntimeComposer
                  activeDate={activeDate}
                  activeShift={activeShift}
                  equipment={equipment}
                  onAdd={addDowntime}
                  visible={showDowntimeField}
                />
              )}
              {downtime.length ? (
                <ul className='space-y-1 text-sm'>
                  {downtime.map((row) => {
                    const device = equipment.find(
                      (item) => item.id === row.equipmentId,
                    );
                    const range = resolveDowntimeRange(
                      activeDate,
                      activeShift,
                      row.time,
                      row.endTime,
                    );
                    return (
                      <li
                        key={row.id}
                        className='flex items-center justify-between gap-2 rounded-md border px-3 py-2'
                      >
                        <span>
                          {row.time}
                          {row.endTime ? `–${row.endTime}` : ''}
                          {range.durationMinutes
                            ? ` (${range.durationMinutes} ${t('production.minuteUnit')})`
                            : ''}
                          {device ? ` · ${device.name}` : ''}
                          {' · '}
                          {showDowntimeField('category')
                            ? `${t(`production.downtimeCategory_${row.category}`)} · `
                            : ''}
                          {row.description}
                        </span>
                        {locked ? null : (
                          <Button
                            type='button'
                            size='sm'
                            variant='ghost'
                            onClick={() =>
                              setDowntime((current) =>
                                current.filter((item) => item.id !== row.id),
                              )
                            }
                          >
                            <Trash2 className='size-4' />
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {existingDowntime.length ? (
                <div className='space-y-1'>
                  <p className='text-xs font-medium text-muted-foreground'>
                    {t('production.reportDowntimeExisting')}
                  </p>
                  {existingDowntime.slice(0, 8).map((row) => (
                    <div
                      key={row.id}
                      className='flex items-center justify-between gap-2 border-t py-1.5 text-sm'
                    >
                      <span className='truncate'>
                        {clock(row.startedAt)} · {row.description}
                      </span>
                      <span className='shrink-0 text-xs text-muted-foreground'>
                        {row.durationMinutes} {t('production.minuteUnit')} ·{' '}
                        {t(`production.downtimeStatus_${row.status}`)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('production.reportMaintenance')}</CardTitle>
              <CardDescription>
                {t('production.reportMaintenanceHint')}
              </CardDescription>
            </CardHeader>
            <CardContent className='space-y-3'>
              {locked || !equipment.length ? null : (
                <MaintenanceComposer
                  equipment={equipment}
                  onAdd={addMaintenance}
                  visible={showMaintenanceField}
                />
              )}
              {!equipment.length ? (
                <p className='text-sm text-muted-foreground'>
                  {canViewEquipment
                    ? t('production.reportNoEquipment')
                    : t('production.reportNoEquipmentNoAccess')}
                </p>
              ) : null}
              {maintenance.length ? (
                <ul className='space-y-1 text-sm'>
                  {maintenance.map((row) => {
                    const device = equipment.find(
                      (item) => item.id === row.equipmentId,
                    );
                    return (
                      <li
                        key={row.id}
                        className='flex items-center justify-between gap-2 rounded-md border px-3 py-2'
                      >
                        <span>
                          {device?.name ?? row.equipmentId}
                          {showMaintenanceField('type')
                            ? ` · ${t(
                                row.kind === 'maintenance'
                                  ? 'production.reportMaintenanceKind_maintenance'
                                  : 'production.reportMaintenanceKind_repair',
                              )}`
                            : ''}
                          {' · '}
                          {row.description}
                        </span>
                        {locked ? null : (
                          <Button
                            type='button'
                            size='sm'
                            variant='ghost'
                            onClick={() =>
                              setMaintenance((current) =>
                                current.filter((item) => item.id !== row.id),
                              )
                            }
                          >
                            <Trash2 className='size-4' />
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {existingMaintenance.length ? (
                <div className='space-y-1'>
                  <p className='text-xs font-medium text-muted-foreground'>
                    {t('production.reportMaintenanceExisting')}
                  </p>
                  {existingMaintenance.slice(0, 8).map((row) => (
                    <div
                      key={row.id}
                      className='flex items-center justify-between gap-2 border-t py-1.5 text-sm'
                    >
                      <span className='truncate'>
                        {row.equipmentName}
                        {showMaintenanceField('type')
                          ? ` · ${
                              row.type === 'preventive'
                                ? t('production.maintenanceType_preventive')
                                : t('production.maintenanceType_repair')
                            }`
                          : ''}
                        {' · '}
                        {row.description}
                      </span>
                      <span className='shrink-0 text-xs text-muted-foreground'>
                        {row.orderNo}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('production.reportOvertime')}</CardTitle>
              <CardDescription>
                {t('production.reportOvertimeHint')}
              </CardDescription>
            </CardHeader>
            <CardContent className='space-y-3'>
              {locked ? null : (
                <OvertimeComposer
                  people={rows.map((row) => ({
                    personId: row.personId,
                    personName: row.personName,
                  }))}
                  onAdd={addOvertime}
                  visible={showOvertimeField}
                />
              )}
              {overtime.length ? (
                <ul className='space-y-1 text-sm'>
                  {overtime.map((row) => {
                    const person = rows.find(
                      (item) => item.personId === row.personId,
                    );
                    return (
                      <li
                        key={row.id}
                        className='flex items-center justify-between gap-2 rounded-md border px-3 py-2'
                      >
                        <span>
                          {person?.personName ?? ''} · {row.hours}{' '}
                          {t('production.hourUnit')} ·{' '}
                          {t(
                            `production.overtimeCompensation_${row.compensation}`,
                          )}{' '}
                          · {row.reason}
                        </span>
                        {locked ? null : (
                          <Button
                            type='button'
                            size='sm'
                            variant='ghost'
                            onClick={() =>
                              setOvertime((current) =>
                                current.filter((item) => item.id !== row.id),
                              )
                            }
                          >
                            <Trash2 className='size-4' />
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {existingOvertime.length ? (
                <div className='space-y-1'>
                  <p className='text-xs font-medium text-muted-foreground'>
                    {t('production.reportOvertimeExisting')}
                  </p>
                  {existingOvertime.slice(0, 8).map((row) => (
                    <div
                      key={row.id}
                      className='flex items-center justify-between gap-2 border-t py-1.5 text-sm'
                    >
                      <span className='truncate'>
                        {row.personName} · {row.hours}{' '}
                        {t('production.hourUnit')} · {row.reason}
                      </span>
                      <span className='shrink-0 text-xs text-muted-foreground'>
                        {t(`production.overtimeStatus_${row.status}`)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <div className='flex flex-wrap items-center gap-3'>
            {!locked ? (
              <Button disabled={save.isPending} onClick={() => save.mutate()}>
                <Save className='size-4' />
                {save.isPending
                  ? t('production.saving')
                  : t('production.reportSubmit')}
              </Button>
            ) : (
              <p className='text-sm text-muted-foreground'>
                {readOnly
                  ? t('production.reportReadOnly')
                  : data.report
                    ? t('handoff.locked', {
                        state: t(
                          ('production.shiftReportStatus.' +
                            data.report
                              .status) as 'production.shiftReportStatus.confirmed',
                        ),
                      })
                    : t('production.reportReadOnly')}
              </p>
            )}
            {noticeText ? (
              <p className='text-sm text-muted-foreground' role='status'>
                {noticeText}
              </p>
            ) : null}
            {data.report && canViewShiftReports ? (
              <Link
                className='text-sm text-primary underline-offset-4 hover:underline'
                to='/functions/production/shift-reports'
              >
                {t('production.shiftReportsWithStatus', {
                  label: t('production.shiftReports'),
                  status: t(
                    `production.shiftReportStatus.${data.report.status}`,
                  ),
                })}
              </Link>
            ) : null}
          </div>
        </>
      ) : null}
      {leave.dialog}
    </PageContainer>
  );
}

function DowntimeComposer({
  activeDate,
  activeShift,
  equipment,
  onAdd,
  visible,
}: {
  readonly activeDate: string;
  readonly activeShift: 'day' | 'night';
  readonly equipment: { id: string; code: string; name: string }[];
  readonly onAdd: (draft: Omit<DowntimeDraft, 'id'>) => void;
  readonly visible: (field: string) => boolean;
}) {
  const { t } = useTranslation();
  const [equipmentId, setEquipmentId] = useState('');
  const [time, setTime] = useState(shanghaiTime);
  const [endTime, setEndTime] = useState('');
  const [category, setCategory] = useState<DowntimeCategory>('equipment');
  const [impact, setImpact] = useState<DowntimeImpact>('stop');
  const [description, setDescription] = useState('');
  const [resolution, setResolution] = useState('');
  const range = resolveDowntimeRange(activeDate, activeShift, time, endTime);
  const invalidEnd = Boolean(endTime) && range.durationMinutes === null;
  return (
    <div className='space-y-2 rounded-md border p-3'>
      <div className='grid gap-2 sm:grid-cols-4'>
        <label className='space-y-1 text-sm'>
          <span>{t('production.downtimeStartedAt')}</span>
          <Input
            type='time'
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
        </label>
        <label className='space-y-1 text-sm'>
          <span>{t('production.downtimeRecoveryOptional')}</span>
          <Input
            type='time'
            value={endTime}
            onChange={(event) => setEndTime(event.target.value)}
          />
        </label>
        {visible('category') ? (
          <label className='space-y-1 text-sm'>
            <span>{t('production.downtimeCategory')}</span>
            <select
              className={nativeSelectClass}
              value={category}
              onChange={(event) =>
                setCategory(event.target.value as DowntimeCategory)
              }
            >
              {downtimeCategories.map((value) => (
                <option key={value} value={value}>
                  {t(`production.downtimeCategory_${value}`)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {visible('impact') ? (
          <label className='space-y-1 text-sm'>
            <span>{t('production.downtimeImpact')}</span>
            <select
              className={nativeSelectClass}
              value={impact}
              onChange={(event) =>
                setImpact(event.target.value as DowntimeImpact)
              }
            >
              {downtimeImpacts.map((value) => (
                <option key={value} value={value}>
                  {t(`production.downtimeImpact_${value}`)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {equipment.length > 0 ? (
          <label className='min-w-0 space-y-1 text-sm sm:col-span-2'>
            <span>{t('production.equipmentName')}</span>
            <select
              className={nativeSelectClass}
              value={equipmentId}
              onChange={(event) => setEquipmentId(event.target.value)}
            >
              <option value=''>{t('production.downtimeNoEquipment')}</option>
              {equipment.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.code} {item.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className='space-y-1 text-sm sm:col-span-2'>
          <span>{t('production.downtimeDescription')}</span>
          <Input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <label className='space-y-1 text-sm sm:col-span-2'>
          <span>{t('production.downtimeResolutionOptional')}</span>
          <Input
            value={resolution}
            onChange={(event) => setResolution(event.target.value)}
          />
        </label>
      </div>
      <div className='flex flex-wrap items-center gap-3'>
        <Button
          type='button'
          size='sm'
          variant='outline'
          disabled={!description.trim() || invalidEnd}
          onClick={() => {
            onAdd({
              equipmentId,
              time,
              endTime,
              category,
              impact,
              description: description.trim(),
              resolution: resolution.trim(),
            });
            setEquipmentId('');
            setDescription('');
            setResolution('');
            setEndTime('');
            setTime(shanghaiTime());
          }}
        >
          <Plus className='size-4' />
          {t('production.reportAdd')}
        </Button>
        {endTime ? (
          <span
            className={
              invalidEnd
                ? 'text-xs text-destructive'
                : 'text-xs font-medium text-muted-foreground tabular-nums'
            }
          >
            {invalidEnd
              ? t('production.downtimeDurationInvalid')
              : t('production.downtimeDurationLive', {
                  minutes: range.durationMinutes ?? 0,
                })}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function OvertimeComposer({
  people,
  onAdd,
  visible,
}: {
  readonly people: { personId: string; personName: string }[];
  readonly onAdd: (draft: Omit<OvertimeDraft, 'id'>) => void;
  readonly visible: (field: string) => boolean;
}) {
  const { t } = useTranslation();
  const [personId, setPersonId] = useState('');
  const [hours, setHours] = useState('1');
  const [type, setType] = useState<OvertimeType>('temporary');
  const [compensation, setCompensation] =
    useState<OvertimeCompensation>('none');
  const [reason, setReason] = useState('');
  const selected = people.some((person) => person.personId === personId)
    ? personId
    : (people[0]?.personId ?? '');
  return (
    <div className='space-y-2 rounded-md border p-3'>
      <div className='grid gap-2 sm:grid-cols-5'>
        <label className='min-w-0 space-y-1 text-sm'>
          <span>{t('production.person')}</span>
          <select
            className={nativeSelectClass}
            value={selected}
            onChange={(event) => setPersonId(event.target.value)}
          >
            {people.map((person) => (
              <option key={person.personId} value={person.personId}>
                {person.personName}
              </option>
            ))}
          </select>
        </label>
        <label className='space-y-1 text-sm'>
          <span>{t('production.overtimeHours')}</span>
          <Input
            type='number'
            min='0.5'
            max='24'
            step='0.5'
            value={hours}
            onChange={(event) => setHours(event.target.value)}
          />
        </label>
        {visible('type') ? (
          <label className='min-w-0 space-y-1 text-sm'>
            <span>{t('production.overtimeType')}</span>
            <select
              className={nativeSelectClass}
              value={type}
              onChange={(event) => setType(event.target.value as OvertimeType)}
            >
              {overtimeTypes.map((value) => (
                <option key={value} value={value}>
                  {t(`production.overtimeType_${value}`)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className='min-w-0 space-y-1 text-sm'>
          <span>{t('production.overtimeCompensation')}</span>
          <select
            className={nativeSelectClass}
            value={compensation}
            onChange={(event) =>
              setCompensation(event.target.value as OvertimeCompensation)
            }
          >
            {overtimeCompensations.map((value) => (
              <option key={value} value={value}>
                {t(`production.overtimeCompensation_${value}`)}
              </option>
            ))}
          </select>
        </label>
        <label className='space-y-1 text-sm'>
          <span>{t('production.overtimeReason')}</span>
          <Input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
      </div>
      <Button
        type='button'
        size='sm'
        variant='outline'
        disabled={!selected || !reason.trim() || Number(hours) < 0.5}
        onClick={() => {
          onAdd({
            personId: selected,
            hours,
            type,
            compensation,
            reason: reason.trim(),
          });
          setReason('');
        }}
      >
        <Plus className='size-4' />
        {t('production.reportAdd')}
      </Button>
    </div>
  );
}

function MaintenanceComposer({
  equipment,
  onAdd,
  visible,
}: {
  readonly equipment: { id: string; code: string; name: string }[];
  readonly onAdd: (draft: Omit<MaintenanceDraft, 'id'>) => void;
  readonly visible: (field: string) => boolean;
}) {
  const { t } = useTranslation();
  const [equipmentId, setEquipmentId] = useState('');
  const [kind, setKind] = useState<'repair' | 'maintenance'>('repair');
  const [description, setDescription] = useState('');
  const [assigneeName, setAssigneeName] = useState('');
  const selected = equipment.some((item) => item.id === equipmentId)
    ? equipmentId
    : (equipment[0]?.id ?? '');
  return (
    <div className='space-y-2 rounded-md border p-3'>
      <div className='grid gap-2 sm:grid-cols-4'>
        <label className='min-w-0 space-y-1 text-sm'>
          <span>{t('production.equipmentName')}</span>
          <select
            className={nativeSelectClass}
            value={selected}
            onChange={(event) => setEquipmentId(event.target.value)}
          >
            {equipment.map((item) => (
              <option key={item.id} value={item.id}>
                {item.code} {item.name}
              </option>
            ))}
          </select>
        </label>
        {visible('type') ? (
          <label className='min-w-0 space-y-1 text-sm'>
            <span>{t('production.maintenanceType')}</span>
            <select
              className={nativeSelectClass}
              value={kind}
              onChange={(event) =>
                setKind(event.target.value as 'repair' | 'maintenance')
              }
            >
              <option value='repair'>
                {t('production.maintenanceType_repair')}
              </option>
              <option value='maintenance'>
                {t('production.maintenanceType_preventive')}
              </option>
            </select>
          </label>
        ) : null}
        {visible('assigneeName') ? (
          <label className='min-w-0 space-y-1 text-sm'>
            <span>{t('production.assignee')}</span>
            <Input
              value={assigneeName}
              onChange={(event) => setAssigneeName(event.target.value)}
              maxLength={100}
            />
          </label>
        ) : null}
        <label className='space-y-1 text-sm sm:col-span-4'>
          <span>{t('production.faultDescription')}</span>
          <Input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
      </div>
      <Button
        type='button'
        size='sm'
        variant='outline'
        disabled={!selected || !description.trim()}
        onClick={() => {
          onAdd({
            equipmentId: selected,
            kind,
            description: description.trim(),
            assigneeName: assigneeName.trim(),
          });
          setDescription('');
          setAssigneeName('');
        }}
      >
        <Plus className='size-4' />
        {t('production.reportAdd')}
      </Button>
    </div>
  );
}
