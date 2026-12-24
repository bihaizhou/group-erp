import { useMobileWorkspace } from '../../hooks/use-mobile-workspace.js';
import { refreshApprovals } from '#lib/approval-refresh';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useProductionAccess } from './access.js';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { StatusBadge } from '#components/status-badge';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck2, Download, RefreshCw, Timer } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { Button } from '#components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import { Input } from '#components/ui/input';
import { nativeSelectClass } from '#components/native-controls';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '#components/ui/empty';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { businessDate as currentBusinessDate } from '#lib/business-date';
import { buildExcelCsv, downloadCsvFile } from '#lib/data-exchange';
import type {
  OvertimeStatus,
  ProductionOptions,
  ProductionOvertime,
} from './model.js';

type OptionsResult = { data: ProductionOptions };
type OvertimeResult = { data: { records: ProductionOvertime[] } };
type AttendanceSummaryRow = {
  personId: string;
  personName: string;
  positionName: string;
  unitId: string;
  unitName: string;
  presentShifts: number;
  absentShifts: number;
  leaveShifts: number;
  restShifts: number;
  approvedOvertimeHours: number;
  pendingOvertimeHours: number;
};
type AttendanceSummaryResult = {
  data: {
    month: string;
    rows: AttendanceSummaryRow[];
    totals: {
      people: number;
      presentShifts: number;
      absentShifts: number;
      leaveShifts: number;
      restShifts: number;
      approvedOvertimeHours: number;
    };
  };
};

const overtimeStatusTone = (status: OvertimeStatus) =>
  status === 'approved'
    ? 'success'
    : status === 'submitted' || status === 'rejected'
      ? 'warning'
      : 'neutral';

export default function ProductionOvertimePage() {
  const { t } = useTranslation();
  const mobile = useMobileWorkspace();
  const api = useApiClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();
  const access = useProductionAccess();
  const pageFields = usePageFieldVisibility('production-overtime');
  const showField = (field: string) =>
    pageFields.visible('production.overtime', field);
  const canApprove = access.canApprove;
  const [activeTab, setActiveTab] = useState<'overtime' | 'summary'>(
    'overtime',
  );
  const [params] = useSearchParams();
  const [unitId, setUnitId] = useState(() => params.get('unitId') ?? '');
  const [businessDate, setBusinessDate] = useState(() => {
    const date = params.get('businessDate') ?? '';
    return /^\d{4}-\d{2}-\d{2}$/u.test(date) ? date : '';
  });
  const [summaryMonth, setSummaryMonth] = useState(() =>
    (businessDate || currentBusinessDate()).slice(0, 7),
  );
  const [status, setStatus] = useState<OvertimeStatus | ''>('');
  const [rejectingId, setRejectingId] = useState('');
  const [rejectReason, setRejectReason] = useState('');

  const urlSubjectId = params.get('subjectId') ?? '';
  const options = useQuery({
    retry: false,
    queryKey: ['production-options'],
    queryFn: ({ signal }) =>
      api.request<OptionsResult>({ path: 'production/options', signal }),
  });
  const units = (options.data?.data.units ?? []).filter(
    (u) => !urlSubjectId || u.subjectId === urlSubjectId,
  );
  const selectedUnit = units.some((u) => u.id === unitId)
    ? unitId
    : (units[0]?.id ?? '');

  const overtime = useQuery({
    retry: false,
    enabled: Boolean(selectedUnit),
    queryKey: ['production-overtime', selectedUnit, businessDate, status],
    queryFn: ({ signal }) =>
      api.request<OvertimeResult>({
        path: 'production/overtime',
        query: {
          unitId: selectedUnit,
          ...(businessDate ? { businessDate } : {}),
          ...(status ? { status } : {}),
        },
        signal,
      }),
  });
  const summary = useQuery({
    retry: false,
    enabled: Boolean(selectedUnit) && activeTab === 'summary',
    queryKey: ['production-attendance-summary', selectedUnit, summaryMonth],
    queryFn: ({ signal }) =>
      api.request<AttendanceSummaryResult>({
        path: 'production/attendance-summary',
        query: {
          unitId: selectedUnit,
          month: summaryMonth,
        },
        signal,
      }),
  });
  const summaryData = summary.data?.data;
  const summaryRows = summaryData?.rows ?? [];
  const records = overtime.data?.data.records ?? [];
  const submitted = records.filter((row) => row.status === 'submitted').length;
  const approved = records.filter((row) => row.status === 'approved').length;
  const rejected = records.filter((row) => row.status === 'rejected').length;

  const activeQuery = activeTab === 'summary' ? summary : overtime;
  const pending =
    options.isPending || (Boolean(selectedUnit) && activeQuery.isPending);
  const failed =
    options.isError || (Boolean(selectedUnit) && activeQuery.isError);
  const refresh = () => {
    if (options.isError || !selectedUnit) void options.refetch();
    void queryClient.invalidateQueries({ queryKey: ['production-overtime'] });
    void queryClient.invalidateQueries({
      queryKey: ['production-attendance-summary'],
    });
  };
  const exportSummaryCsv = () => {
    if (!summaryRows.length) return;
    const csv = buildExcelCsv(summaryRows, [
      { key: 'personName', label: t('production.person') },
      { key: 'positionName', label: t('production.position') },
      { key: 'unitName', label: t('production.unit') },
      { key: 'presentShifts', label: t('production.attendanceSummaryPresent') },
      { key: 'absentShifts', label: t('production.attendanceSummaryAbsent') },
      { key: 'leaveShifts', label: t('production.attendanceSummaryLeave') },
      { key: 'restShifts', label: t('production.attendanceSummaryRest') },
      {
        key: 'approvedOvertimeHours',
        label: t('production.attendanceSummaryApprovedOt'),
      },
      {
        key: 'pendingOvertimeHours',
        label: t('production.attendanceSummaryPendingOt'),
      },
    ]);
    downloadCsvFile(`production-attendance-${summaryMonth}.csv`, csv);
  };

  const decide = useMutation({
    retry: false,
    mutationFn: (input: {
      id: string;
      decision: 'approve' | 'reject';
      version: number;
      reason?: string;
    }) =>
      api.request<{
        data:
          | ProductionOvertime
          | {
              status: 'pending';
              stageAdvanced: boolean;
              nextStageName?: string;
            };
      }>({
        path: `production/overtime/${input.id}/decision`,
        method: 'POST',
        json: {
          decision: input.decision,
          version: input.version,
          reason: input.reason ?? null,
        },
      }),
    onSuccess: ({ data }, variables) => {
      setRejectingId('');
      setRejectReason('');
      toaster.show({
        type: 'success',
        title:
          data.status === 'pending'
            ? data.stageAdvanced
              ? t('enterprise.inbox.stageAdvanced', {
                  stage: data.nextStageName ?? '',
                })
              : t('enterprise.inbox.waitingForSigners')
            : variables.decision === 'approve'
              ? t('production.overtimeApproved')
              : t('production.overtimeRejected'),
      });
      refreshApprovals(queryClient);
      refresh();
    },
    onError: (error) =>
      toaster.show({
        type: 'error',
        title:
          error instanceof Error && error.message === 'SELF_APPROVAL'
            ? t('production.error.SELF_APPROVAL')
            : error instanceof Error
              ? error.message
              : t('production.actionFailed'),
      }),
  });

  return (
    <PageContainer className='performance-board space-y-4'>
      <PageHeader
        title={t('production.overtimeTitle')}
        description={t('production.overtimeDescription')}
        actions={
          <div className='flex flex-wrap items-center gap-2'>
            {activeTab === 'summary' ? (
              <Button
                variant='outline'
                disabled={pending || failed || !summaryRows.length}
                onClick={exportSummaryCsv}
              >
                <Download className='mr-1 size-4' />
                {t('production.attendanceSummaryExport')}
              </Button>
            ) : null}
            <Button
              variant='outline'
              onClick={refresh}
              disabled={options.isFetching || activeQuery.isFetching}
            >
              <RefreshCw className='mr-1 size-4' />
              {t('production.refresh')}
            </Button>
          </div>
        }
      />
      <div
        className='inline-flex w-fit flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1'
        role='tablist'
      >
        <Button
          variant='ghost'
          type='button'
          role='tab'
          aria-selected={activeTab === 'overtime'}
          onClick={() => setActiveTab('overtime')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            activeTab === 'overtime'
              ? 'bg-background text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <Timer className='size-4' />
          {t('production.overtimeTabApproval')}
        </Button>
        <Button
          variant='ghost'
          type='button'
          role='tab'
          aria-selected={activeTab === 'summary'}
          onClick={() => setActiveTab('summary')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            activeTab === 'summary'
              ? 'bg-background text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <CalendarCheck2 className='size-4' />
          {t('production.overtimeTabSummary')}
        </Button>
      </div>
      <ReadOnlyNotice
        canManage={access.canManage}
        canApprove={access.canApprove}
      />
      <div className='flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3'>
        <label className='grid gap-1 text-xs'>
          <span className='text-muted-foreground'>{t('production.unit')}</span>
          <select
            className={`${nativeSelectClass} w-48`}
            value={selectedUnit}
            onChange={(event) => setUnitId(event.target.value)}
          >
            {units.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.name}
              </option>
            ))}
          </select>
        </label>
        {activeTab === 'overtime' ? (
          <>
            <label className='grid gap-1 text-xs'>
              <span className='text-muted-foreground'>
                {t('production.businessDate')}
              </span>
              <Input
                type='date'
                className='w-40'
                value={businessDate}
                onChange={(event) => setBusinessDate(event.target.value)}
              />
            </label>
            <label className='grid gap-1 text-xs'>
              <span className='text-muted-foreground'>
                {t('production.statusLabel')}
              </span>
              <select
                className={`${nativeSelectClass} w-40`}
                value={status}
                onChange={(event) =>
                  setStatus(event.target.value as OvertimeStatus | '')
                }
              >
                <option value=''>{t('production.overtimeAllStatuses')}</option>
                {(
                  [
                    'submitted',
                    'approved',
                    'rejected',
                    'cancelled',
                  ] as OvertimeStatus[]
                ).map((value) => (
                  <option key={value} value={value}>
                    {t(`production.overtimeStatus_${value}`)}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : (
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>
              {t('production.attendanceSummaryMonth')}
            </span>
            <Input
              type='month'
              className='w-40'
              value={summaryMonth}
              onChange={(event) => setSummaryMonth(event.target.value)}
            />
          </label>
        )}
      </div>
      {failed ? (
        <div
          role='alert'
          className='flex flex-wrap items-center gap-3 rounded-md border p-3 text-sm'
        >
          {t('enterprise.mobileNav.failed')}
          <Button
            variant='outline'
            onClick={refresh}
            disabled={options.isFetching || activeQuery.isFetching}
          >
            {t('enterprise.mobileNav.retry')}
          </Button>
        </div>
      ) : pending ? (
        <p role='status' className='p-3 text-sm'>
          {t('production.loading')}
        </p>
      ) : units.length === 0 ? (
        <p className='rounded-md border p-3 text-sm text-muted-foreground'>
          {t('production.overtimeNoUnits')}{' '}
          {!mobile && (
            <Link
              className='underline underline-offset-4'
              to='/functions/production/setup'
            >
              {t('production.goProductionSetup')}
            </Link>
          )}
        </p>
      ) : activeTab === 'summary' ? (
        <>
          <div data-metric-strip='' className='mb-4 grid gap-3 sm:grid-cols-4'>
            <div className='rounded-md border p-3'>
              <div className='text-sm text-muted-foreground'>
                {t('production.attendanceSummaryPeople')}
              </div>
              <div data-metric-value='' className='text-2xl font-semibold'>
                {summaryData?.totals.people ?? 0}
              </div>
            </div>
            <div className='rounded-md border p-3'>
              <div className='text-sm text-muted-foreground'>
                {t('production.attendanceSummaryPresent')}
              </div>
              <div data-metric-value='' className='text-2xl font-semibold'>
                {summaryData?.totals.presentShifts ?? 0}
              </div>
            </div>
            <div className='rounded-md border p-3'>
              <div className='text-sm text-muted-foreground'>
                {t('production.attendanceSummaryAbsentLeave')}
              </div>
              <div data-metric-value='' className='text-2xl font-semibold'>
                {(summaryData?.totals.absentShifts ?? 0) +
                  (summaryData?.totals.leaveShifts ?? 0)}
              </div>
            </div>
            <div className='rounded-md border p-3'>
              <div className='text-sm text-muted-foreground'>
                {t('production.attendanceSummaryApprovedOt')}
              </div>
              <div data-metric-value='' className='text-2xl font-semibold'>
                {summaryData?.totals.approvedOvertimeHours ?? 0}
                <small>{t('production.overtimeHourUnit')}</small>
              </div>
            </div>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>{t('production.attendanceSummaryTitle')}</CardTitle>
              <CardDescription>
                {t('production.attendanceSummaryDescription')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {summaryRows.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('production.person')}</TableHead>
                      <TableHead>{t('production.position')}</TableHead>
                      <TableHead>
                        {t('production.attendanceSummaryPresent')}
                      </TableHead>
                      <TableHead>
                        {t('production.attendanceSummaryAbsent')}
                      </TableHead>
                      <TableHead>
                        {t('production.attendanceSummaryLeave')}
                      </TableHead>
                      <TableHead>
                        {t('production.attendanceSummaryRest')}
                      </TableHead>
                      <TableHead>
                        {t('production.attendanceSummaryApprovedOt')}
                      </TableHead>
                      <TableHead>
                        {t('production.attendanceSummaryPendingOt')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {summaryRows.map((row) => (
                      <TableRow key={`${row.unitId}:${row.personId}`}>
                        <TableCell className='font-medium'>
                          {row.personName}
                        </TableCell>
                        <TableCell className='text-muted-foreground'>
                          {row.positionName}
                        </TableCell>
                        <TableCell>{row.presentShifts}</TableCell>
                        <TableCell>{row.absentShifts}</TableCell>
                        <TableCell>{row.leaveShifts}</TableCell>
                        <TableCell>{row.restShifts}</TableCell>
                        <TableCell data-figure='key' className='font-medium'>
                          {row.approvedOvertimeHours}
                          {t('production.overtimeHourUnit')}
                        </TableCell>
                        <TableCell
                          data-figure='note'
                          className='text-muted-foreground'
                        >
                          {row.pendingOvertimeHours}
                          {t('production.overtimeHourUnit')}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <Empty className='min-h-32 border border-dashed'>
                  <EmptyHeader>
                    <EmptyMedia variant='icon'>
                      <CalendarCheck2 />
                    </EmptyMedia>
                    <EmptyDescription>
                      {t('production.attendanceSummaryEmpty')}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}
            </CardContent>
          </Card>
        </>
      ) : (
        <>
          <div data-metric-strip='' className='mb-4 grid gap-3 sm:grid-cols-3'>
            <div className='rounded-md border p-3'>
              <div className='text-sm text-muted-foreground'>
                {t('production.overtimePending')}
              </div>
              <div data-metric-value='' className='text-2xl font-semibold'>
                {submitted}
              </div>
            </div>
            <div className='rounded-md border p-3'>
              <div className='text-sm text-muted-foreground'>
                {t('production.overtimeStatus_approved')}
              </div>
              <div data-metric-value='' className='text-2xl font-semibold'>
                {approved}
              </div>
            </div>
            <div className='rounded-md border p-3'>
              <div className='text-sm text-muted-foreground'>
                {t('production.overtimeStatus_rejected')}
              </div>
              <div data-metric-value='' className='text-2xl font-semibold'>
                {rejected}
              </div>
            </div>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>{t('production.overtimeListTitle')}</CardTitle>
              <CardDescription>
                {t('production.overtimeListHint')}
              </CardDescription>
            </CardHeader>
            <div className='space-y-3 px-6 pb-6'>
              {records.map((record) => (
                <div key={record.id} className='rounded-md border p-3 text-sm'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div>
                      <span className='font-medium'>{record.personName}</span>
                      <span className='ml-2 text-muted-foreground'>
                        {record.positionName} · {record.unitName}
                      </span>
                    </div>
                    {showField('status') ? (
                      <StatusBadge
                        tone={overtimeStatusTone(record.status)}
                        size='sm'
                      >
                        {t(`production.overtimeStatus_${record.status}`)}
                      </StatusBadge>
                    ) : null}
                  </div>
                  <div className='mt-1 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground'>
                    {showField('businessDate') ? (
                      <span>{record.businessDate}</span>
                    ) : null}
                    {showField('hours') ? (
                      <span>
                        {record.hours}
                        {t('production.overtimeHourUnit')}
                      </span>
                    ) : null}
                    {showField('type') ? (
                      <span>{t(`production.overtimeType_${record.type}`)}</span>
                    ) : null}
                    {showField('compensation') ? (
                      <span>
                        {t(
                          `production.overtimeCompensation_${record.compensation}`,
                        )}
                      </span>
                    ) : null}
                    {showField('requestNo') ? (
                      <span>{record.requestNo}</span>
                    ) : null}
                  </div>
                  {showField('reason') ? (
                    <p className='mt-1'>{record.reason}</p>
                  ) : null}
                  {record.rejectReason ? (
                    <p className='mt-1 text-destructive'>
                      {t('production.overtimeRejectReason')}:{' '}
                      {record.rejectReason}
                    </p>
                  ) : null}
                  {record.status === 'submitted' && canApprove ? (
                    <div className='mt-2 flex flex-wrap items-center gap-2'>
                      <Button
                        size='sm'
                        disabled={decide.isPending}
                        onClick={() =>
                          decide.mutate({
                            id: record.id,
                            decision: 'approve',
                            version: record.version,
                          })
                        }
                      >
                        {t('production.overtimeApprove')}
                      </Button>
                      {rejectingId === record.id ? (
                        <>
                          <Input
                            className='w-64'
                            placeholder={t('production.overtimeRejectReason')}
                            value={rejectReason}
                            onChange={(event) =>
                              setRejectReason(event.target.value)
                            }
                          />
                          <Button
                            size='sm'
                            variant='destructive'
                            disabled={!rejectReason.trim() || decide.isPending}
                            onClick={() =>
                              decide.mutate({
                                id: record.id,
                                decision: 'reject',
                                version: record.version,
                                reason: rejectReason.trim(),
                              })
                            }
                          >
                            {t('production.overtimeConfirmReject')}
                          </Button>
                          <Button
                            size='sm'
                            variant='ghost'
                            onClick={() => {
                              setRejectingId('');
                              setRejectReason('');
                            }}
                          >
                            {t('production.overtimeCancel')}
                          </Button>
                        </>
                      ) : (
                        <Button
                          size='sm'
                          variant='outline'
                          onClick={() => {
                            setRejectingId(record.id);
                            setRejectReason('');
                          }}
                        >
                          {t('production.overtimeReject')}
                        </Button>
                      )}
                    </div>
                  ) : null}
                </div>
              ))}
              {records.length === 0 ? (
                <Empty className='min-h-32 border border-dashed'>
                  <EmptyHeader>
                    <EmptyMedia variant='icon'>
                      <Timer />
                    </EmptyMedia>
                    <EmptyDescription>
                      {t('production.overtimeEmpty')}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : null}
            </div>
          </Card>
        </>
      )}
    </PageContainer>
  );
}
