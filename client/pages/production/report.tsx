import { ShiftSelect } from './shift-controls.js';
import { useMobileWorkspace } from '../../hooks/use-mobile-workspace.js';
import { useCurrentCompany } from '../../company/use-company-scope.js';
import { useProjectNames } from '../../company/company-labels.js';
import { computeShiftYieldMetrics, previewShift } from './yield.js';
import { ShiftBalance } from './shift-balance.js';
import { ShiftAttendance } from './shift-attendance.js';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { DatePicker } from '#components/date-picker';
import { ConfirmAction } from '../settings/shared.js';
import {
  markRemainingPresent,
  isShiftQuantity,
  autoRuntime,
  manualRuntime,
  validShiftTime,
} from './shift-entry.js';
import { ChevronDown, Plus, Save, Trash2 } from 'lucide-react';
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
import { readOnlyValueClass } from '#components/native-controls';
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
  runtimeEdited: manualRuntime(report),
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

class ShiftEntryError extends Error {}

export default function ProductionReportPage() {
  const { t } = useTranslation();
  const mobile = useMobileWorkspace();
  const currentCompany = useCurrentCompany();
  const projectNames = useProjectNames();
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
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      api.request<{ data: ProductionReportContext }>({
        path: 'production/report-context',
        signal,
      }),
  });
  const identity = context.data?.data.identity ?? null;
  const allUnits = identity?.units ?? [];
  const scopedUnits = urlSubjectId
    ? allUnits.filter((unit) => unit.subjectId === urlSubjectId)
    : allUnits;
  const units = scopedUnits;
  const multiCompanyUnits =
    new Set(units.map((unit) => unit.subjectId).filter(Boolean)).size > 1;
  const [unitId, setUnitId] = useState(() => params.get('unitId') ?? '');
  const fromDate = params.get('reportDate') ?? '';
  const [backfill, setBackfill] = useState(() =>
    /^\d{4}-\d{2}-\d{2}$/.test(fromDate),
  );
  const [customDate, setCustomDate] = useState(fromDate);
  const [customShift, setCustomShift] = useState<'day' | 'night'>(
    params.get('shift') === 'night' ? 'night' : 'day',
  );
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
    data?.canReadBookQuantity === true && showMaterialField('bookQuantity');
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
  const [inventory, setInventory] = useState(false);
  const [pending, setPending] = useState<string[]>([]);
  const [openEvents, setOpenEvents] = useState<string[]>([]);
  const [revision, setRevision] = useState(0);
  const [next, setNext] = useState<null | (() => void)>(null);
  const unsaved =
    dirty ||
    pending.length > 0 ||
    downtime.length > 0 ||
    maintenance.length > 0 ||
    overtime.length > 0;
  const [badId, setBadId] = useState('');
  const recordsUrl = new URLSearchParams({
    unitId: activeUnitId,
    reportDate: activeDate,
    shift: activeShift,
    ...(activeUnit?.subjectId ? { subjectId: activeUnit.subjectId } : {}),
  });
  const changeShift = (action: () => void) => {
    if (save.isPending) return;
    if (unsaved) setNext(() => action);
    else action();
  };
  const recordEvent = (key: string) => {
    setPending((old) => (old.includes(key) ? old : [...old, key]));
    setNotice(null);
  };
  const finishEvent = (key: string) => {
    setPending((old) => old.filter((v) => v !== key));
    setNotice(null);
  };
  const [cleared, setCleared] = useState<Record<string, number>>({});
  const clearEvent = (key: string) => {
    finishEvent(key);
    setCleared((old) => ({ ...old, [key]: (old[key] ?? 0) + 1 }));
  };
  const requestReset = () => {
    setDirty(false);
    setNotice(null);
    setPending([]);
    setOpenEvents([]);
    setBadId('');
    setRevision((n) => n + 1);
  };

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
    setBadId('');
    setPending([]);
    setOpenEvents([]);
    setInventory(
      !!data.report?.materials?.some((row) => row.stockQuantity != null),
    );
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
  const displayedRuntimeMinutes = !form.runtimeEdited
    ? String(autoRuntime(effectiveDowntimeMinutes))
    : form.runtimeMinutes;

  const metrics =
    data?.report && data.report.status !== 'draft'
      ? computeShiftYieldMetrics(data.report)
      : previewShift(data?.materials ?? [], materialDrafts);
  const attendanceRows =
    data?.report?.status === 'confirmed' ? data.attendance.rows : rows;
  const missingPeople = !showAttendanceField('status')
    ? 0
    : attendanceRows.filter((r) => r.status === 'unrecorded').length;
  const absentPeople = !showAttendanceField('status')
    ? 0
    : attendanceRows.filter((r) => r.status === 'absent').length;
  const showGap =
    seeQuantity && metrics.gap !== 0 && data?.report?.status !== 'confirmed';
  const needsExplanation =
    showGap || (showAttendanceField('status') && missingPeople > 0);
  const canExplain =
    showShiftField('notes') &&
    pageFields.writable('production.report.shift', 'notes');
  const mismatch = !!data?.report?.materials?.some(
    (line) => !data.materials.some((m) => m.skuId === line.skuId),
  );
  const failEntry = (id: string, message: string): never => {
    setBadId(id);
    requestAnimationFrame(() => {
      const field = document.getElementById(id);
      field?.scrollIntoView({ block: 'center' });
      field?.focus();
    });
    throw new ShiftEntryError(message);
  };
  const save = useMutation({
    retry: false,
    mutationFn: () => {
      const locked = data?.report && data.report.status !== 'draft';
      setNotice(null);
      setBadId('');
      if (pending.length) {
        const first = pending[0];
        setOpenEvents((old) => (old.includes(first) ? old : [...old, first]));
        failEntry('event-' + first, t('production.entry.pending'));
      }
      for (const item of data?.materials ?? []) {
        const line = materialDrafts[item.skuId];
        if (!line) continue;
        if (writeQuantity && !isShiftQuantity(line.quantity))
          failEntry('qty-' + item.skuId, t('production.entry.errorQuantity'));
        if (writeStock && !isShiftQuantity(line.stock)) {
          setInventory(true);
          failEntry('stock-' + item.skuId, t('production.entry.errorQuantity'));
        }
      }
      if (
        !displayedRuntimeMinutes.trim() ||
        !Number.isInteger(Number(displayedRuntimeMinutes)) ||
        Number(displayedRuntimeMinutes) < 0 ||
        Number(displayedRuntimeMinutes) > 1440
      )
        failEntry('shift-runtime', t('production.entry.invalidTime'));

      if (!locked && needsExplanation && canExplain && !form.notes.trim()) {
        failEntry('shift-handoff-notes', t('handoff.explain'));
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
      requestReset();
      for (const key of [
        'production-shift-reports',
        'production-overview',
        'production-downtime',
        'production-overtime',
        'production-equipment',
      ])
        void queryClient.invalidateQueries({ queryKey: [key] });
      setNotice({ key: selectionKey, text: t('production.reportSaved') });
    },
    onError: (error) => {
      const raw = error instanceof Error ? error.message : String(error);
      const friendly =
        raw === 'The request contains invalid fields.' ||
        raw.includes('invalid fields')
          ? t('production.invalidFieldsError')
          : error instanceof ShiftEntryError
            ? error.message
            : t('production.saveFailed');
      setNotice({ key: selectionKey, text: friendly });
    },
  });
  const leave = useSettingsLeave(unsaved, save.isPending);
  const title = t('production.reportTitle');
  const update = (patch: Partial<ReportForm>) => {
    setNotice(null);
    setBadId('');
    setDirty(true);
    setForm((current) => ({ ...current, ...patch }));
  };
  const updateRow = (personId: string, patch: Partial<AttendanceDraft>) => {
    setNotice(null);
    setBadId('');
    setDirty(true);
    setRows((current) =>
      current.map((row) =>
        row.personId === personId ? { ...row, ...patch } : row,
      ),
    );
  };
  const updateMaterial = (skuId: string, patch: Partial<MaterialDraft>) => {
    setNotice(null);
    setBadId('');
    setDirty(true);
    setMaterialDrafts((current) => ({
      ...current,
      [skuId]: { ...{ quantity: '', stock: '' }, ...current[skuId], ...patch },
    }));
  };
  const showCounts = inventory && (seeStock || seeBook);
  const recorded = attendanceRows.length - missingPeople;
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
          <AlertDescription>{t('production.loadFailed')}</AlertDescription>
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
            {t(
              urlSubjectId && allUnits.length
                ? 'production.entry.noUnit'
                : 'production.reportNoPosition',
            )}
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
  const eventCount = (
    kind: 'downtime' | 'maintenance' | 'overtime',
    saved: number,
    added: number,
  ) => {
    const counts = [];
    if (saved)
      counts.push(
        t(
          kind === 'downtime'
            ? 'production.entry.shiftCount'
            : 'production.entry.dayCount',
          { count: saved },
        ),
      );
    if (added)
      counts.push(t('production.entry.pendingCount', { count: added }));
    if (pending.includes(kind)) counts.push(t('production.entry.dirty'));
    return counts.join(' · ') || t('production.entry.count', { count: 0 });
  };
  const addDowntime = (draft: Omit<DowntimeDraft, 'id'>) => {
    setDowntime((current) => [...current, { ...draft, id: randomUuid() }]);
  };
  const addOvertime = (draft: Omit<OvertimeDraft, 'id'>) =>
    setOvertime((current) => [...current, { ...draft, id: randomUuid() }]);
  const addMaintenance = (draft: Omit<MaintenanceDraft, 'id'>) =>
    setMaintenance((current) => [...current, { ...draft, id: randomUuid() }]);

  const shortCompanyName = (
    unit:
      | (typeof activeUnit & { subjectShortName?: string | null })
      | null
      | undefined,
  ) => {
    const companyWithShort = identity.company as
      | (NonNullable<typeof identity.company> & { shortName?: string | null })
      | null;
    const companyId = unit?.subjectId || identity.company?.id || '';
    const scopedShort =
      (companyId ? projectNames.get(companyId)?.label : undefined) ||
      (currentCompany && (!companyId || currentCompany.id === companyId)
        ? currentCompany.shortName?.trim()
        : undefined);
    return (
      unit?.subjectShortName?.trim() ||
      (unit?.subjectId && unit.subjectId === identity.company?.id
        ? companyWithShort?.shortName?.trim()
        : !unit
          ? companyWithShort?.shortName?.trim()
          : undefined) ||
      scopedShort ||
      unit?.subjectName ||
      identity.company?.name
    );
  };
  const headerCompanyName = shortCompanyName(activeUnit);

  return (
    <PageContainer>
      <PageHeader title={title} />
      <ShiftReportTabs active='report' query={recordsUrl.toString()} />
      <div className='flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3'>
        <div className='flex min-w-0 flex-wrap items-center gap-3'>
          {units.length > 1 ? (
            <ShiftSelect
              aria-label={t('production.unit')}
              disabled={save.isPending}
              value={activeUnitId}
              onChange={(event) => {
                const id = event.target.value;
                if (id !== activeUnitId) changeShift(() => setUnitId(id));
              }}
            >
              {units.map((u) => {
                const unitCompany = shortCompanyName(u);
                return (
                  <option key={u.id} value={u.id}>
                    {multiCompanyUnits && unitCompany
                      ? unitCompany + ' · '
                      : ''}
                    {u.name}
                  </option>
                );
              })}
            </ShiftSelect>
          ) : (
            <strong className='text-base'>{activeUnit?.name}</strong>
          )}
          {backfill ? (
            <div className='flex flex-wrap items-center gap-2'>
              <div>
                <DatePicker
                  label={t('production.reportDate')}
                  disabled={save.isPending}
                  value={customDate}
                  onChange={(date) => {
                    if (!date || date === customDate) return;
                    if (date > contextData.businessDate) {
                      setNotice({
                        key: selectionKey,
                        text: t('production.entry.dateError'),
                      });
                      return;
                    }
                    changeShift(() => setCustomDate(date));
                  }}
                />
              </div>
              <ShiftSelect
                aria-label={t('production.shift')}
                value={customShift}
                disabled={save.isPending}
                onChange={(e) => {
                  const newShift = e.target.value as 'day' | 'night';
                  if (newShift !== activeShift)
                    changeShift(() => setCustomShift(newShift));
                }}
              >
                <option value='day'>{t('production.shifts.day')}</option>
                <option value='night'>{t('production.shifts.night')}</option>
              </ShiftSelect>
            </div>
          ) : (
            <strong className='text-sm tabular-nums'>
              {activeDate} ·{' '}
              {t(
                activeShift === 'night'
                  ? 'production.shifts.night'
                  : 'production.shifts.day',
              )}
            </strong>
          )}
          <Button
            type='button'
            size='sm'
            variant='outline'
            disabled={save.isPending}
            onClick={() => {
              if (
                backfill &&
                (customDate !== currentDate || customShift !== currentShift)
              )
                changeShift(toggleBackfill);
              else toggleBackfill();
            }}
          >
            {t(
              backfill
                ? 'production.reportBackfillReset'
                : 'production.reportBackfill',
            )}
          </Button>
        </div>
        <span
          className='min-w-0 text-sm text-muted-foreground break-words'
          title={activeUnit?.subjectName || identity.company?.name || undefined}
        >
          {[
            headerCompanyName,
            activeUnit?.positionName || identity.position?.name,
            identity.employee?.name,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        {backfill && activeShift === 'night' ? (
          <p className='w-full text-xs text-muted-foreground'>
            {t('production.reportBackfillHint')}
          </p>
        ) : null}
      </div>

      <ReadOnlyNotice canManage={contextData.canManage} canApprove={false} />

      {report.isPending ? (
        <div className='flex items-center gap-2 text-sm text-muted-foreground'>
          <Spinner />
          {t('production.loading')}
        </div>
      ) : report.error ? (
        <Alert variant='destructive'>
          <AlertDescription>
            {t('production.loadFailed')}
            <Button variant='outline' onClick={() => void report.refetch()}>
              {t('production.refresh')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {data && !report.isError ? (
        <fieldset
          disabled={save.isPending}
          className='flex min-w-0 flex-col gap-4 [&_input]:scroll-mb-32 [&_select]:scroll-mb-32'
        >
          <Card>
            <CardHeader>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <CardTitle>{t('production.reportOutput')}</CardTitle>
                {data.materials.length > 0 && (seeStock || seeBook) ? (
                  <Button
                    size='sm'
                    type='button'
                    variant='outline'
                    aria-pressed={inventory}
                    onClick={() => setInventory(!inventory)}
                  >
                    {t('production.entry.inventory')}
                    <ChevronDown className={inventory ? 'rotate-180' : ''} />
                  </Button>
                ) : null}
              </div>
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
                    : t('production.entry.qtyHelp')}
              </CardDescription>
            </CardHeader>
            <CardContent className='space-y-4'>
              {mismatch && (
                <Alert variant='destructive'>
                  <AlertDescription>
                    {t('production.entry.danger')}
                  </AlertDescription>
                </Alert>
              )}
              {data.weighbillSummary && data.weighbillSummary.trips > 0 ? (
                <div className='flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm'>
                  <span className='text-foreground'>
                    {t('production.entry.dayTotal')}{' '}
                    {t('production.weighbillSummaryStrip', {
                      trips: data.weighbillSummary.trips,
                      net: data.weighbillSummary.netTons.toFixed(2),
                      dry: data.weighbillSummary.dryTons.toFixed(2),
                    })}
                  </span>
                  {!locked &&
                  writeQuantity &&
                  data.materials.filter((m) => m.role === 'feedstock')
                    .length === 1 &&
                  data.materials.some(
                    (m) =>
                      m.role === 'feedstock' &&
                      !materialDrafts[m.skuId]?.quantity?.trim() &&
                      ['吨', 't', 'ton'].includes(m.unit?.toLowerCase() ?? ''),
                  ) ? (
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      onClick={() => {
                        const target = data.materials.find(
                          (m) => m.role === 'feedstock',
                        );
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
                        '/functions/production/setup?' +
                        new URLSearchParams({
                          subjectId:
                            urlSubjectId || activeUnit?.subjectId || '',
                          unitId: activeUnitId,
                        }).toString()
                      }
                    >
                      {t('production.goProductionSetup')}
                    </Link>
                  ) : null}
                </div>
              ) : null}
              {data.materials.length > 0 && (
                <>
                  <div className='overflow-hidden rounded-lg border'>
                    <Table data-mobile-ledger>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('production.materialName')}</TableHead>
                          <TableHead>{t('production.entry.role')}</TableHead>
                          {seeQuantity && (
                            <TableHead className='w-44'>
                              {t('production.materialQuantity')}
                            </TableHead>
                          )}
                          {inventory && seeStock && (
                            <TableHead className='w-44'>
                              {t('production.materialStock')}
                            </TableHead>
                          )}
                          {inventory && seeBook && (
                            <TableHead>
                              {t('production.materialBook')}
                            </TableHead>
                          )}
                          {inventory && seeBook && seeStock && (
                            <TableHead>
                              {t('production.materialDifference')}
                            </TableHead>
                          )}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.materials.map((material) => {
                          const draft = materialDrafts[material.skuId] ?? {
                            quantity: '',
                            stock: '',
                          };
                          const saved = data.report?.materials?.find(
                            (l) => l.skuId === material.skuId,
                          );
                          const book = saved
                            ? saved.bookQuantity
                            : material.bookQuantity;
                          const label = [
                            material.skuName || material.skuCode,
                            material.unit,
                          ]
                            .filter(Boolean)
                            .join(' · ');
                          const input = (stock: boolean) => {
                            const id =
                              (stock ? 'stock-' : 'qty-') + material.skuId;
                            return (
                              <div className='flex min-w-24 flex-col gap-1 whitespace-normal'>
                                <Input
                                  id={id}
                                  aria-label={
                                    label +
                                    ' · ' +
                                    t(
                                      stock
                                        ? 'production.materialStock'
                                        : 'production.materialQuantity',
                                    )
                                  }
                                  aria-invalid={badId === id}
                                  aria-describedby={
                                    badId === id ? id + '-error' : undefined
                                  }
                                  className='tabular-nums'
                                  placeholder={
                                    stock ? t('production.entry.noCount') : '0'
                                  }
                                  inputMode='decimal'
                                  disabled={
                                    locked ||
                                    !(stock ? writeStock : writeQuantity)
                                  }
                                  value={stock ? draft.stock : draft.quantity}
                                  onChange={(event) =>
                                    updateMaterial(
                                      material.skuId,
                                      stock
                                        ? { stock: event.target.value }
                                        : { quantity: event.target.value },
                                    )
                                  }
                                />
                                {badId === id && (
                                  <span
                                    id={id + '-error'}
                                    className='block wrap-break-word text-xs text-destructive'
                                  >
                                    {t('production.entry.errorQuantity')}
                                  </span>
                                )}
                              </div>
                            );
                          };
                          return (
                            <TableRow key={material.skuId}>
                              <TableCell className='whitespace-normal'>
                                <span className='font-medium'>
                                  {material.skuName}
                                </span>{' '}
                                <span className='text-muted-foreground'>
                                  {material.unit}
                                </span>
                                <span className='ml-2 hidden text-xs text-muted-foreground lg:inline'>
                                  {material.skuCode}
                                </span>
                              </TableCell>
                              <TableCell className='text-muted-foreground'>
                                {t(
                                  ('production.materialRoles.' +
                                    material.role) as 'production.materialRoles.feedstock',
                                )}
                              </TableCell>
                              {seeQuantity && (
                                <TableCell>{input(false)}</TableCell>
                              )}
                              {inventory && seeStock && (
                                <TableCell>{input(true)}</TableCell>
                              )}
                              {inventory && seeBook && (
                                <TableCell>{book ?? '—'}</TableCell>
                              )}
                              {inventory && seeBook && seeStock && (
                                <TableCell>
                                  {difference(draft.stock, book)}
                                </TableCell>
                              )}
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                  {showCounts && seeStock && (
                    <p className='text-xs text-muted-foreground'>
                      {t('production.entry.inventoryHelp')}
                    </p>
                  )}
                </>
              )}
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
              <div className='grid max-w-2xl gap-3 sm:grid-cols-2'>
                {showShiftField('runtimeMinutes') ? (
                  <label className='space-y-1 text-sm'>
                    <span>
                      {t('production.runtimeMinutes')} ·{' '}
                      {t(
                        form.runtimeEdited
                          ? 'production.entry.manual'
                          : 'production.entry.auto',
                      )}
                    </span>
                    <Input
                      type='number'
                      min='0'
                      max='1440'
                      id='shift-runtime'
                      aria-invalid={badId === 'shift-runtime'}
                      disabled={
                        locked ||
                        !pageFields.writable(
                          'production.report.shift',
                          'runtimeMinutes',
                        )
                      }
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
              {form.runtimeEdited &&
                !locked &&
                showShiftField('runtimeMinutes') &&
                pageFields.writable(
                  'production.report.shift',
                  'runtimeMinutes',
                ) && (
                  <Button
                    variant='outline'
                    size='sm'
                    onClick={() => update({ runtimeEdited: false })}
                  >
                    {t('production.entry.runtimeAuto')}
                  </Button>
                )}{' '}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className='flex flex-row flex-wrap items-start justify-between gap-2'>
              <div>
                <CardTitle>
                  {t('production.reportAttendance')}{' '}
                  {showAttendanceField('status') && (
                    <span className='ml-2 text-sm font-normal text-muted-foreground'>
                      {t('production.entry.counts', {
                        done: recorded,
                        left: missingPeople,
                      })}
                    </span>
                  )}
                </CardTitle>
                <CardDescription>
                  {t('production.reportAttendanceHint')}
                </CardDescription>
              </div>
              {!locked &&
              missingPeople > 0 &&
              showAttendanceField('status') &&
              pageFields.writable('production.report.attendance', 'status') ? (
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => {
                    setNotice(null);
                    setBadId('');
                    setDirty(true);
                    setRows(markRemainingPresent);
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
                      {showAttendanceField('status') && (
                        <TableHead>{t('production.statusLabel')}</TableHead>
                      )}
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
                        {showAttendanceField('status') && (
                          <TableCell>
                            <ShiftSelect
                              className={`min-w-24`}
                              aria-label={`${t('production.statusLabel')} · ${row.personName}`}
                              disabled={
                                locked ||
                                !pageFields.writable(
                                  'production.report.attendance',
                                  'status',
                                )
                              }
                              value={row.status}
                              onChange={(event) => {
                                const status = event.target
                                  .value as AttendanceStatus;
                                updateRow(row.personId, {
                                  status,
                                  ...(status === 'present' ||
                                  status === 'unrecorded'
                                    ? { absenceReason: '' }
                                    : {}),
                                });
                              }}
                            >
                              {statuses.map((value) => (
                                <option key={value} value={value}>
                                  {t(`production.status.${value}`)}
                                </option>
                              ))}
                            </ShiftSelect>
                          </TableCell>
                        )}
                        {showAttendanceField('absenceReason') ? (
                          <TableCell>
                            {row.status === 'leave' ||
                            row.status === 'absent' ||
                            row.absenceReason ? (
                              <Input
                                maxLength={200}
                                aria-label={
                                  row.personName +
                                  ' · ' +
                                  t('production.entry.reason')
                                }
                                disabled={
                                  locked ||
                                  !pageFields.writable(
                                    'production.report.attendance',
                                    'absenceReason',
                                  )
                                }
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
                            ) : (
                              '—'
                            )}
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
            </CardContent>
          </Card>

          <div className='space-y-2 rounded-xl border bg-card p-4'>
            {' '}
            {(showGap ||
              absentPeople > 0 ||
              badId === 'shift-handoff-notes') && (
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
                {badId === 'shift-handoff-notes' && missingPeople > 0 && (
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
                {!locked &&
                  (showGap || badId === 'shift-handoff-notes') &&
                  canExplain && (
                    <p className='font-medium'>{t('handoff.explain')}</p>
                  )}
              </div>
            )}
            {showShiftField('notes') ? (
              <label className='space-y-1 text-sm'>
                <span>
                  {t('production.notes')}
                  {(showGap || badId === 'shift-handoff-notes') && canExplain
                    ? ' *'
                    : ''}
                </span>
                <Textarea
                  id='shift-handoff-notes'
                  className='scroll-mb-32'
                  maxLength={2000}
                  aria-invalid={badId === 'shift-handoff-notes'}
                  aria-required={
                    (showGap || badId === 'shift-handoff-notes') && canExplain
                  }
                  disabled={locked || !canExplain}
                  value={form.notes}
                  onChange={(event) => update({ notes: event.target.value })}
                />
              </label>
            ) : null}
          </div>
          <div className='divide-y overflow-hidden rounded-xl border bg-card'>
            <div className='space-y-1 p-4'>
              <h2 className='font-semibold'>{t('production.entry.events')}</h2>
              <p className='text-sm text-muted-foreground'>
                {t('production.entry.eventHint')}
              </p>
            </div>
            <Collapsible
              key={selectionKey + revision + 'downtime'}
              open={openEvents.includes('downtime')}
              onOpenChange={(open) =>
                setOpenEvents((old) =>
                  open
                    ? [...old, 'downtime']
                    : old.filter((k) => k !== 'downtime'),
                )
              }
            >
              <CollapsibleTrigger className='flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-3 text-left text-sm font-medium hover:bg-muted/50'>
                {t('production.reportDowntime')}{' '}
                <span className='ml-auto text-xs text-muted-foreground'>
                  {eventCount(
                    'downtime',
                    existingDowntime.length,
                    downtime.length,
                  )}
                </span>
                <ChevronDown
                  className={
                    openEvents.includes('downtime')
                      ? 'size-4 rotate-180'
                      : 'size-4'
                  }
                />
              </CollapsibleTrigger>
              <CollapsibleContent keepMounted className='space-y-3 px-4 pb-4'>
                <div
                  id='event-downtime'
                  tabIndex={-1}
                  onChangeCapture={() => recordEvent('downtime')}
                  key={cleared.downtime ?? 0}
                >
                  {locked ? null : (
                    <DowntimeComposer
                      activeDate={activeDate}
                      activeShift={activeShift}
                      equipment={equipment}
                      onAdd={(item) => {
                        addDowntime(item);
                        clearEvent('downtime');
                      }}
                      visible={showDowntimeField}
                    />
                  )}
                </div>
                {pending.includes('downtime') && (
                  <div className='flex flex-wrap items-center gap-2'>
                    {badId === 'event-downtime' && (
                      <p className='text-sm text-destructive'>
                        {t('production.entry.pending')}
                      </p>
                    )}
                    <Button
                      variant='ghost'
                      size='sm'
                      type='button'
                      onClick={() => clearEvent('downtime')}
                    >
                      {t('production.entry.clear')}
                    </Button>
                  </div>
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
                              aria-label={t('production.entry.remove')}
                              onClick={() => {
                                setDowntime((current) =>
                                  current.filter((item) => item.id !== row.id),
                                );
                                requestAnimationFrame(() =>
                                  document
                                    .querySelector<HTMLElement>(
                                      '#event-downtime :is(input,select,button):enabled',
                                    )
                                    ?.focus(),
                                );
                              }}
                            >
                              <Trash2 aria-hidden='true' className='size-4' />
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
                    {existingDowntime.map((row) => (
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
              </CollapsibleContent>
            </Collapsible>

            <Collapsible
              key={selectionKey + revision + 'maintenance'}
              open={openEvents.includes('maintenance')}
              onOpenChange={(open) =>
                setOpenEvents((old) =>
                  open
                    ? [...old, 'maintenance']
                    : old.filter((k) => k !== 'maintenance'),
                )
              }
            >
              <CollapsibleTrigger className='flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-3 text-left text-sm font-medium hover:bg-muted/50'>
                {t('production.reportMaintenance')}{' '}
                <span className='ml-auto text-xs text-muted-foreground'>
                  {eventCount(
                    'maintenance',
                    existingMaintenance.length,
                    maintenance.length,
                  )}
                </span>
                <ChevronDown
                  className={
                    openEvents.includes('maintenance')
                      ? 'size-4 rotate-180'
                      : 'size-4'
                  }
                />
              </CollapsibleTrigger>
              <CollapsibleContent keepMounted className='space-y-3 px-4 pb-4'>
                <div
                  id='event-maintenance'
                  tabIndex={-1}
                  onChangeCapture={() => recordEvent('maintenance')}
                  key={cleared.maintenance ?? 0}
                >
                  {locked || !equipment.length ? null : (
                    <MaintenanceComposer
                      equipment={equipment}
                      onAdd={(item) => {
                        addMaintenance(item);
                        clearEvent('maintenance');
                      }}
                      visible={showMaintenanceField}
                    />
                  )}
                </div>
                {pending.includes('maintenance') && (
                  <div className='flex flex-wrap items-center gap-2'>
                    {badId === 'event-maintenance' && (
                      <p className='text-sm text-destructive'>
                        {t('production.entry.pending')}
                      </p>
                    )}
                    <Button
                      variant='ghost'
                      size='sm'
                      type='button'
                      onClick={() => clearEvent('maintenance')}
                    >
                      {t('production.entry.clear')}
                    </Button>
                  </div>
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
                              aria-label={t('production.entry.remove')}
                              onClick={() => {
                                setMaintenance((current) =>
                                  current.filter((item) => item.id !== row.id),
                                );
                                requestAnimationFrame(() =>
                                  document
                                    .querySelector<HTMLElement>(
                                      '#event-maintenance :is(input,select,button):enabled',
                                    )
                                    ?.focus(),
                                );
                              }}
                            >
                              <Trash2 aria-hidden='true' className='size-4' />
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
                    {existingMaintenance.map((row) => (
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
              </CollapsibleContent>
            </Collapsible>

            <Collapsible
              key={selectionKey + revision + 'overtime'}
              open={openEvents.includes('overtime')}
              onOpenChange={(open) =>
                setOpenEvents((old) =>
                  open
                    ? [...old, 'overtime']
                    : old.filter((k) => k !== 'overtime'),
                )
              }
            >
              <CollapsibleTrigger className='flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-3 text-left text-sm font-medium hover:bg-muted/50'>
                {t('production.reportOvertime')}{' '}
                <span className='ml-auto text-xs text-muted-foreground'>
                  {eventCount(
                    'overtime',
                    existingOvertime.length,
                    overtime.length,
                  )}
                </span>
                <ChevronDown
                  className={
                    openEvents.includes('overtime')
                      ? 'size-4 rotate-180'
                      : 'size-4'
                  }
                />
              </CollapsibleTrigger>
              <CollapsibleContent keepMounted className='space-y-3 px-4 pb-4'>
                <div
                  id='event-overtime'
                  tabIndex={-1}
                  onChangeCapture={() => recordEvent('overtime')}
                  key={cleared.overtime ?? 0}
                >
                  {locked ? null : !rows.length ? (
                    <p>{t('production.entry.noPeople')}</p>
                  ) : (
                    <OvertimeComposer
                      people={rows.map((row) => ({
                        personId: row.personId,
                        personName: row.personName,
                      }))}
                      onAdd={(item) => {
                        addOvertime(item);
                        clearEvent('overtime');
                      }}
                      visible={showOvertimeField}
                    />
                  )}
                </div>
                {pending.includes('overtime') && (
                  <div className='flex flex-wrap items-center gap-2'>
                    {badId === 'event-overtime' && (
                      <p className='text-sm text-destructive'>
                        {t('production.entry.pending')}
                      </p>
                    )}
                    <Button
                      variant='ghost'
                      size='sm'
                      type='button'
                      onClick={() => clearEvent('overtime')}
                    >
                      {t('production.entry.clear')}
                    </Button>
                  </div>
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
                              aria-label={t('production.entry.remove')}
                              onClick={() => {
                                setOvertime((current) =>
                                  current.filter((item) => item.id !== row.id),
                                );
                                requestAnimationFrame(() =>
                                  document
                                    .querySelector<HTMLElement>(
                                      '#event-overtime :is(input,select,button):enabled',
                                    )
                                    ?.focus(),
                                );
                              }}
                            >
                              <Trash2 aria-hidden='true' className='size-4' />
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
                    {existingOvertime.map((row) => (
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
              </CollapsibleContent>
            </Collapsible>
          </div>
          {!locked && (
            <p className='text-xs text-muted-foreground'>
              {t('production.entry.draftHint')}
            </p>
          )}

          <div className='sticky bottom-0 z-20 flex flex-wrap items-center gap-3 rounded-lg border bg-card/95 px-4 py-3 shadow-[0_-6px_16px_-8px_rgba(0,0,0,0.12)] backdrop-blur-sm'>
            {!locked ? (
              <Button
                disabled={save.isPending || mismatch}
                onClick={() => save.mutate()}
              >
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
            {!noticeText && unsaved && (
              <span className='text-xs text-muted-foreground'>
                {t('production.entry.dirty')}
              </span>
            )}
            {noticeText ? (
              <p
                className={
                  save.isError
                    ? 'text-sm text-destructive'
                    : 'text-sm text-muted-foreground'
                }
                role={save.isError ? 'alert' : 'status'}
              >
                {noticeText}
              </p>
            ) : null}
            {data.report && canViewShiftReports ? (
              <Link
                className='text-sm text-primary underline-offset-4 hover:underline'
                to={
                  '/functions/production/shift-reports?' + recordsUrl.toString()
                }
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
        </fieldset>
      ) : null}
      <ConfirmAction
        open={Boolean(next)}
        title={t('settings.discardTitle')}
        description={t('production.entry.confirmShift')}
        busy={false}
        onCancel={() => setNext(null)}
        onConfirm={() => {
          requestReset();
          hydratedRef.current = '';
          next?.();
          setNext(null);
        }}
      />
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
  const [time, setTime] = useState(() => {
    const now = shanghaiTime();
    return validShiftTime(activeShift, now, '')
      ? now
      : activeShift === 'day'
        ? '08:00'
        : '20:00';
  });
  const [endTime, setEndTime] = useState('');
  const [category, setCategory] = useState<DowntimeCategory>('equipment');
  const [impact, setImpact] = useState<DowntimeImpact>('stop');
  const [description, setDescription] = useState('');
  const [resolution, setResolution] = useState('');
  const range = resolveDowntimeRange(activeDate, activeShift, time, endTime);
  const invalidEnd = !validShiftTime(activeShift, time, endTime);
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
            <ShiftSelect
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
            </ShiftSelect>
          </label>
        ) : null}
        {visible('impact') ? (
          <label className='space-y-1 text-sm'>
            <span>{t('production.downtimeImpact')}</span>
            <ShiftSelect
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
            </ShiftSelect>
          </label>
        ) : null}
        {equipment.length > 0 ? (
          <label className='min-w-0 space-y-1 text-sm sm:col-span-2'>
            <span>{t('production.equipmentName')}</span>
            <ShiftSelect
              value={equipmentId}
              onChange={(event) => setEquipmentId(event.target.value)}
            >
              <option value=''>{t('production.downtimeNoEquipment')}</option>
              {equipment.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.code} {item.name}
                </option>
              ))}
            </ShiftSelect>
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
          }}
        >
          <Plus className='size-4' />
          {t('production.entry.before')}
        </Button>
        {endTime || invalidEnd ? (
          <span
            className={
              invalidEnd
                ? 'text-xs text-destructive'
                : 'text-xs font-medium text-muted-foreground tabular-nums'
            }
          >
            {invalidEnd
              ? t('production.entry.timeError')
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
    : '';
  return (
    <div className='space-y-2 rounded-md border p-3'>
      <div className='grid gap-2 sm:grid-cols-5'>
        <label className='min-w-0 space-y-1 text-sm'>
          <span>{t('production.person')}</span>
          <ShiftSelect
            value={selected}
            onChange={(event) => setPersonId(event.target.value)}
          >
            <option value=''>{t('production.entry.person')}</option>
            {people.map((person) => (
              <option key={person.personId} value={person.personId}>
                {person.personName}
              </option>
            ))}
          </ShiftSelect>
        </label>
        <label className='space-y-1 text-sm'>
          <span>{t('production.overtimeHours')}</span>
          <Input
            type='number'
            min='0.5'
            max='24'
            step='0.5'
            aria-invalid={
              Number(hours) < 0.5 ||
              Number(hours) > 24 ||
              !Number.isInteger(Number(hours) * 2)
            }
            value={hours}
            onChange={(e) => setHours(e.target.value)}
          />
          {(Number(hours) < 0.5 ||
            Number(hours) > 24 ||
            !Number.isInteger(Number(hours) * 2)) && (
            <span className='text-xs text-destructive'>
              {t('production.entry.invalidHours')}
            </span>
          )}
        </label>
        {visible('type') ? (
          <label className='min-w-0 space-y-1 text-sm'>
            <span>{t('production.overtimeType')}</span>
            <ShiftSelect
              value={type}
              onChange={(event) => setType(event.target.value as OvertimeType)}
            >
              {overtimeTypes.map((value) => (
                <option key={value} value={value}>
                  {t(`production.overtimeType_${value}`)}
                </option>
              ))}
            </ShiftSelect>
          </label>
        ) : null}
        <label className='min-w-0 space-y-1 text-sm'>
          <span>{t('production.overtimeCompensation')}</span>
          <ShiftSelect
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
          </ShiftSelect>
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
        disabled={
          !selected ||
          !reason.trim() ||
          Number(hours) < 0.5 ||
          Number(hours) > 24 ||
          !Number.isInteger(Number(hours) * 2)
        }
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
        {t('production.entry.extra')}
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
    : '';
  return (
    <div className='space-y-2 rounded-md border p-3'>
      <div className='grid gap-2 sm:grid-cols-4'>
        <label className='min-w-0 space-y-1 text-sm'>
          <span>{t('production.equipmentName')}</span>
          <ShiftSelect
            value={selected}
            onChange={(event) => setEquipmentId(event.target.value)}
          >
            <option value=''>{t('production.entry.equipment')}</option>
            {equipment.map((item) => (
              <option key={item.id} value={item.id}>
                {item.code} {item.name}
              </option>
            ))}
          </ShiftSelect>
        </label>
        {visible('type') ? (
          <label className='min-w-0 space-y-1 text-sm'>
            <span>{t('production.maintenanceType')}</span>
            <ShiftSelect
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
            </ShiftSelect>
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
        {t('production.entry.job')}
      </Button>
    </div>
  );
}
