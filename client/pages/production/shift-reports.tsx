import { ShiftSelect } from './shift-controls.js';
import { computeShiftYieldMetrics } from './yield.js';
import { ShiftBalance } from './shift-balance.js';
import { useState } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { StatusBadge } from '#components/status-badge';
import {
  Ban,
  CheckCircle2,
  Eye,
  PackagePlus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { Button } from '#components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { DatePicker } from '#components/date-picker';

import { Textarea } from '#components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { useProductionAccess } from './access.js';
import { ShiftReportTabs } from './shift-report-tabs.js';
import { ReadOnlyNotice } from '#components/read-only-notice';
import type {
  ProductionSetup,
  ShiftReport,
  ShiftReportInputOptions,
  ShiftReportPage,
} from './model.js';

const confirmErrorCodes = [
  'CONSUMPTION_MATERIAL_UNAVAILABLE',
  'CONSUMPTION_WAREHOUSE_REQUIRED',
  'OUTPUT_WAREHOUSE_MISSING',
  'SELF_APPROVAL',
  'DOWNTIME_MINUTES_MISMATCH',
  'INPUT_LINE_OVER_ISSUED',
];
type SetupResult = { data: ProductionSetup };
type ListResult = { data: ShiftReportPage };
const materialSummary = (row: ShiftReport) => {
  const lines = (row.materials ?? [])
    .filter((material) => Number(material.quantity) > 0)
    .map(
      (material) =>
        `${material.skuName ?? material.skuCode ?? ''} ${material.quantity}${material.unit}`,
    );
  return lines.length ? lines.join('；') : '—';
};

export default function ProductionShiftReportsPage() {
  const { t } = useTranslation();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const urlSubjectId = params.get('subjectId') ?? '';
  const access = useProductionAccess();
  const { can: canViewInbounds } = useCan({
    resource: { type: 'page', id: 'warehouse-inbounds' },
    action: 'access',
  });
  const { can: canViewOutbounds } = useCan({
    resource: { type: 'page', id: 'warehouse-outbounds' },
    action: 'access',
  });
  const pageFields = usePageFieldVisibility('production-shift-reports');
  const showField = (field: string) =>
    pageFields.visible('production.shiftReport', field);
  const showBalance = [
    'processedQuantity',
    'metalQuantity',
    'sandQuantity',
    'notes',
  ].every(showField);
  const columnCount =
    2 + ['reportDate', 'shift', 'status'].filter(showField).length;
  const [unitId, setUnitId] = useState(() => params.get('unitId') ?? '');
  const [reportDate, setReportDate] = useState(
    () => params.get('reportDate') ?? '',
  );
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [notice, setNotice] = useState('');
  const toast = useToaster();
  const [voidingRow, setVoidingRow] = useState<ShiftReport | null>(null);
  const [detailRow, setDetailRow] = useState<ShiftReport | null>(null);
  const [inputsRow, setInputsRow] = useState<ShiftReport | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const setup = useQuery({
    retry: false,
    queryKey: ['production-shift-report-setup'],
    queryFn: ({ signal }) =>
      api.request<SetupResult>({ path: 'production/setup', signal }),
  });
  const profiles = setup.data?.data.profiles ?? [];
  const units = (setup.data?.data.units ?? []).filter(
    (unit) =>
      (!urlSubjectId || unit.subjectId === urlSubjectId) &&
      profiles.some((profile) => profile.unitId === unit.id),
  );
  const selectedUnit = units.some((unit) => unit.id === unitId)
    ? unitId
    : (units[0]?.id ?? '');
  const list = useQuery({
    retry: false,
    enabled: Boolean(selectedUnit),
    queryKey: ['production-shift-reports', selectedUnit, reportDate, page],
    queryFn: ({ signal }) =>
      api.request<ListResult>({
        path: 'production/shift-reports',
        query: {
          unitId: selectedUnit,
          ...(reportDate ? { reportDate } : {}),
          page,
          pageSize,
        },
        signal,
      }),
  });
  const rows = list.data?.data.data ?? [];
  const totalReports = list.data?.data.meta?.total ?? rows.length;
  const totalReportPages = Math.max(1, Math.ceil(totalReports / pageSize));
  const confirm = useMutation({
    retry: false,
    mutationFn: (row: ShiftReport) =>
      api.request<{ data: ShiftReport }>({
        path: `production/shift-reports/${row.id}/confirm`,
        method: 'POST',
        json: { version: row.version },
      }),
    onSuccess: () => {
      const msg = t('production.shiftReportConfirmed');
      void queryClient.invalidateQueries({
        queryKey: ['moduleDashboard', 'warehouse'],
      });
      void queryClient.invalidateQueries({ queryKey: ['execution'] });
      setNotice(msg);
      toast.show({ type: 'success', title: msg });
      void queryClient.invalidateQueries({
        queryKey: ['production-shift-reports', selectedUnit],
      });
    },
    onError: (error) => {
      void queryClient.invalidateQueries({
        queryKey: ['production-shift-reports', selectedUnit],
      });
      const msg =
        error instanceof Error && confirmErrorCodes.includes(error.message)
          ? t(`production.error.${error.message}`)
          : error instanceof Error
            ? error.message
            : t('production.shiftReportConfirmFailed');
      setNotice(msg);
      toast.show({ type: 'error', title: msg });
    },
  });
  const inbound = useMutation({
    retry: false,
    mutationFn: (row: ShiftReport) =>
      api.request<{ data: ShiftReport }>({
        path: `production/shift-reports/${row.id}/inbound`,
        method: 'POST',
      }),
    onSuccess: () => {
      const msg = t('production.shiftReportInboundCreated');
      setNotice(msg);
      toast.show({ type: 'success', title: msg });
      void queryClient.invalidateQueries({
        queryKey: ['production-shift-reports', selectedUnit],
      });
    },
    onError: (error) => {
      const msg =
        error instanceof Error
          ? t(`production.error.${error.message}`, {
              defaultValue: error.message,
            })
          : t('production.shiftReportInboundFailed');
      setNotice(msg);
      toast.show({ type: 'error', title: msg });
    },
  });
  const consumeOutbound = useMutation({
    retry: false,
    mutationFn: (row: ShiftReport) =>
      api.request<{ data: { documentIds: string[] } }>({
        path: `slag/shift-reports/${row.id}/consume-outbound`,
        method: 'POST',
        json: {},
      }),
    onSuccess: (res) => {
      const msg = t('production.consumeOutboundCreated', {
        count: res.data.documentIds.length,
      });
      setNotice(msg);
      toast.show({ type: 'success', title: msg });
      void queryClient.invalidateQueries({
        queryKey: ['production-shift-reports', selectedUnit],
      });
    },
    onError: (error) => {
      const msg =
        error instanceof Error
          ? error.message
          : t('production.consumeOutboundFailed');
      setNotice(msg);
      toast.show({ type: 'error', title: msg });
    },
  });
  const voidReport = useMutation({
    retry: false,
    mutationFn: (input: { row: ShiftReport; reason: string }) =>
      api.request<{ data: ShiftReport }>({
        path: `production/shift-reports/${input.row.id}/void`,
        method: 'POST',
        json: { version: input.row.version, reason: input.reason },
      }),
    onSuccess: () => {
      const msg = t('production.shiftReportVoided');
      setNotice(msg);
      toast.show({ type: 'success', title: msg });
      setVoidingRow(null);
      setVoidReason('');
      void queryClient.invalidateQueries({
        queryKey: ['production-shift-reports', selectedUnit],
      });
    },
    onError: (error) => {
      const msg =
        error instanceof Error
          ? error.message
          : t('production.shiftReportVoidFailed');
      setNotice(msg);
      toast.show({ type: 'error', title: msg });
    },
  });
  const reopen = useMutation({
    retry: false,
    mutationFn: (row: ShiftReport) =>
      api.request<{ data: ShiftReport }>({
        path: `production/shift-reports/${row.id}/reopen`,
        method: 'POST',
        json: { version: row.version },
      }),
    onSuccess: () => {
      const msg = t('production.shiftReportReopened');
      setNotice(msg);
      toast.show({ type: 'success', title: msg });
      void queryClient.invalidateQueries({
        queryKey: ['production-shift-reports', selectedUnit],
      });
    },
    onError: (error) => {
      const msg =
        error instanceof Error
          ? error.message
          : t('production.shiftReportReopenFailed');
      setNotice(msg);
      toast.show({ type: 'error', title: msg });
    },
  });
  return (
    <PageContainer>
      <PageHeader
        title={t('production.shiftReportsTitle')}
        description={t('production.shiftReportsDescription')}
        actions={
          <Button
            variant='outline'
            disabled={list.isFetching || setup.isFetching}
            onClick={() => {
              void setup.refetch();
              if (selectedUnit) void list.refetch();
            }}
          >
            <RefreshCw className='size-4' />
            {t('production.refresh')}
          </Button>
        }
      />
      <ShiftReportTabs
        active='records'
        query={new URLSearchParams({
          ...(urlSubjectId ? { subjectId: urlSubjectId } : {}),
          unitId: selectedUnit,
          ...(reportDate
            ? { reportDate, shift: params.get('shift') ?? 'day' }
            : {}),
        }).toString()}
      />
      {notice ? (
        <p className='text-sm text-muted-foreground' role='status'>
          {notice}
        </p>
      ) : null}
      <ReadOnlyNotice
        canManage={access.canManage}
        canApprove={access.canApprove}
      />
      <Card className='mb-2 py-3'>
        <CardContent className='flex flex-wrap items-end gap-3'>
          <label className='grid gap-1 text-sm sm:w-44'>
            <span>{t('production.unit')}</span>
            <ShiftSelect
              value={selectedUnit}
              onChange={(event) => {
                setUnitId(event.target.value);
                setPage(1);
              }}
            >
              {units.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.name}
                </option>
              ))}
            </ShiftSelect>
          </label>
          <div className='grid gap-1 text-sm'>
            <span>{t('production.reportDate')}</span>
            <DatePicker
              label={t('production.reportDate')}
              value={reportDate}
              onChange={(date) => {
                setReportDate(date);
                setPage(1);
              }}
            />
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className='text-base'>
            {t('production.shiftReportList')}
          </CardTitle>
        </CardHeader>
        <CardContent className='space-y-3'>
          {' '}
          <Table>
            <TableHeader>
              <TableRow>
                {showField('reportDate') ? (
                  <TableHead>{t('production.reportDate')}</TableHead>
                ) : null}
                {showField('shift') ? (
                  <TableHead>{t('production.shift')}</TableHead>
                ) : null}
                <TableHead>{t('production.shiftReportMaterials')}</TableHead>
                {showField('status') ? (
                  <TableHead>{t('production.statusLabel')}</TableHead>
                ) : null}
                <TableHead>{t('production.actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const inboundMap = new Map<
                  string,
                  {
                    stockDocumentId: string;
                    stockDocumentStatus: string | null;
                  }
                >();
                const outboundMap = new Map<
                  string,
                  {
                    stockDocumentId: string;
                    stockDocumentStatus: string | null;
                  }
                >();
                for (const output of row.outputs ?? []) {
                  if (
                    output.stockDocumentId &&
                    output.stockDocumentStatus !== 'cancelled' &&
                    !inboundMap.has(output.stockDocumentId)
                  ) {
                    inboundMap.set(output.stockDocumentId, {
                      stockDocumentId: output.stockDocumentId,
                      stockDocumentStatus: output.stockDocumentStatus ?? null,
                    });
                  }
                }
                for (const material of row.materials ?? []) {
                  const docStatus =
                    'stockDocumentStatus' in material
                      ? (material.stockDocumentStatus as string | null)
                      : null;
                  if (!material.stockDocumentId || docStatus === 'cancelled') {
                    continue;
                  }
                  if (
                    material.role === 'feedstock' ||
                    material.role === 'auxiliary'
                  ) {
                    if (!outboundMap.has(material.stockDocumentId)) {
                      outboundMap.set(material.stockDocumentId, {
                        stockDocumentId: material.stockDocumentId,
                        stockDocumentStatus: docStatus,
                      });
                    }
                  } else if (!inboundMap.has(material.stockDocumentId)) {
                    inboundMap.set(material.stockDocumentId, {
                      stockDocumentId: material.stockDocumentId,
                      stockDocumentStatus: docStatus,
                    });
                  }
                }
                const docLabel = (id: string) =>
                  ' · ' +
                  ((row.materials ?? [])
                    .filter((m) => m.stockDocumentId === id)
                    .map((m) =>
                      [m.skuName || m.skuCode, m.quantity, m.unit]
                        .filter(Boolean)
                        .join(' '),
                    )
                    .join(' / ') || id.slice(-6));
                const linkedInbounds = [...inboundMap.values()];
                const linkedOutbounds = [...outboundMap.values()];
                const hasConsumedMaterials = (row.materials ?? []).some(
                  (m) =>
                    (m.role === 'feedstock' || m.role === 'auxiliary') &&
                    Number(m.quantity) > 0,
                );
                const hasPostedStockDocs =
                  linkedInbounds.some(
                    (doc) => doc.stockDocumentStatus === 'posted',
                  ) ||
                  linkedOutbounds.some(
                    (doc) => doc.stockDocumentStatus === 'posted',
                  );
                const companySuffix = urlSubjectId
                  ? `?subjectId=${encodeURIComponent(urlSubjectId)}`
                  : '';
                return (
                  <TableRow key={row.id}>
                    {showField('reportDate') ? (
                      <TableCell className='whitespace-nowrap'>
                        {row.reportDate}
                      </TableCell>
                    ) : null}
                    {showField('shift') ? (
                      <TableCell className='whitespace-nowrap'>
                        {row.shift === 'day'
                          ? t('production.shiftDay')
                          : t('production.shiftNight')}
                      </TableCell>
                    ) : null}
                    <TableCell className='min-w-44 max-w-64 whitespace-normal align-top'>
                      <span
                        className='line-clamp-2 text-sm'
                        title={materialSummary(row)}
                      >
                        {materialSummary(row)}
                      </span>
                      {showField('notes') && row.notes && (
                        <p className='text-xs whitespace-normal'>{row.notes}</p>
                      )}
                      {showBalance &&
                        row.status === 'confirmed' &&
                        row.balance && (
                          <p className='mt-1 text-xs font-medium text-primary'>
                            {t('production.massBalance.title')} ·{' '}
                            {t(
                              `production.massBalance.status.${row.balance.status}`,
                            )}
                            {row.balance.unexplained !== null && (
                              <>
                                {' '}
                                ·{' '}
                                {t('production.massBalance.remaining', {
                                  tons: row.balance.unexplained,
                                })}
                              </>
                            )}
                          </p>
                        )}
                      {(() => {
                        if (!showBalance) return null;
                        const y = computeShiftYieldMetrics(row);
                        if (y.recoveryPct === null && y.sandPct === null)
                          return null;
                        return (
                          <div className='mt-1 flex flex-wrap gap-1.5 text-xs text-muted-foreground tabular-nums'>
                            {y.gap !== 0 && (
                              <span>
                                {t('production.massBalance.gap', {
                                  tons: String(y.gap),
                                })}
                              </span>
                            )}
                            {y.recoveryPct !== null ? (
                              <span className='rounded bg-muted px-1.5 py-0.5 font-semibold text-foreground'>
                                {t('production.yieldMetricRecovery')}{' '}
                                {y.recoveryPct.toFixed(2)}%
                              </span>
                            ) : null}
                            {y.sandPct !== null ? (
                              <span className='rounded bg-muted px-1.5 py-0.5'>
                                {t('production.yieldMetricSand')}{' '}
                                {y.sandPct.toFixed(1)}%
                              </span>
                            ) : null}
                          </div>
                        );
                      })()}
                    </TableCell>
                    {showField('status') ? (
                      <TableCell className='whitespace-nowrap'>
                        <StatusBadge
                          tone={
                            row.status === 'confirmed'
                              ? 'success'
                              : row.status === 'void'
                                ? 'warning'
                                : 'neutral'
                          }
                        >
                          {t(`production.shiftReportStatus.${row.status}`)}
                        </StatusBadge>
                        {row.status === 'void' && row.voidReason ? (
                          <p className='mt-1 text-xs text-muted-foreground'>
                            {t('production.voidReasonDisplay', {
                              reason: row.voidReason,
                            })}
                          </p>
                        ) : null}
                        {row.status === 'draft' && row.reopenedAt ? (
                          <p className='mt-1 text-xs text-muted-foreground'>
                            {t('production.shiftReportReopenedHint')}
                          </p>
                        ) : null}
                      </TableCell>
                    ) : null}
                    <TableCell className='whitespace-normal'>
                      <div className='flex flex-wrap items-center gap-1.5'>
                        <Button
                          size='sm'
                          variant='ghost'
                          onClick={() => setDetailRow(row)}
                        >
                          <Eye className='size-4' />
                          {t('production.viewShiftReportDetail')}
                        </Button>
                        {row.status === 'draft' && access.canApprove ? (
                          <Button
                            size='sm'
                            variant='outline'
                            disabled={confirm.isPending}
                            onClick={() => confirm.mutate(row)}
                          >
                            <CheckCircle2 className='size-4' />
                            {t('production.confirmShiftReport')}
                          </Button>
                        ) : null}
                        {row.status === 'confirmed' && linkedInbounds.length > 0
                          ? linkedInbounds.map((doc) =>
                              canViewInbounds ? (
                                <Link
                                  key={doc.stockDocumentId}
                                  className='max-w-72 text-sm whitespace-normal text-primary hover:underline'
                                  to={`/functions/warehouse/inbounds/${doc.stockDocumentId}${companySuffix}`}
                                >
                                  {t(
                                    doc.stockDocumentStatus === 'posted'
                                      ? 'production.viewPostedInbound'
                                      : 'production.viewInboundDraft',
                                  )}
                                  {docLabel(doc.stockDocumentId)}
                                </Link>
                              ) : (
                                <Button
                                  variant='ghost'
                                  key={doc.stockDocumentId}
                                  type='button'
                                  onClick={() => setDetailRow(row)}
                                  className='max-w-72 cursor-pointer text-left whitespace-normal'
                                >
                                  <StatusBadge
                                    tone={
                                      doc.stockDocumentStatus === 'posted'
                                        ? 'success'
                                        : 'info'
                                    }
                                  >
                                    {t(
                                      doc.stockDocumentStatus === 'posted'
                                        ? 'production.inboundPostedBadge'
                                        : 'production.inboundDraftBadge',
                                    )}
                                  </StatusBadge>
                                  <span className='text-xs text-muted-foreground'>
                                    {docLabel(doc.stockDocumentId)}
                                  </span>
                                </Button>
                              ),
                            )
                          : null}
                        {row.status === 'confirmed' &&
                        linkedInbounds.length === 0 &&
                        access.canManage ? (
                          <Button
                            size='sm'
                            variant='outline'
                            disabled={inbound.isPending}
                            onClick={() => inbound.mutate(row)}
                          >
                            <PackagePlus className='size-4' />
                            {t('production.createInboundDraft')}
                          </Button>
                        ) : null}
                        {row.status === 'confirmed' &&
                        linkedOutbounds.length > 0
                          ? linkedOutbounds.map((doc) =>
                              canViewOutbounds ? (
                                <Link
                                  key={doc.stockDocumentId}
                                  className='max-w-72 text-sm whitespace-normal text-primary hover:underline'
                                  to={`/functions/warehouse/outbounds/${doc.stockDocumentId}${companySuffix}`}
                                >
                                  {t(
                                    doc.stockDocumentStatus === 'posted'
                                      ? 'production.viewPostedOutbound'
                                      : 'production.viewOutboundDraft',
                                  )}
                                  {docLabel(doc.stockDocumentId)}
                                </Link>
                              ) : (
                                <Button
                                  variant='ghost'
                                  key={doc.stockDocumentId}
                                  type='button'
                                  onClick={() => setDetailRow(row)}
                                  className='max-w-72 cursor-pointer text-left whitespace-normal'
                                >
                                  <StatusBadge
                                    tone={
                                      doc.stockDocumentStatus === 'posted'
                                        ? 'success'
                                        : 'info'
                                    }
                                  >
                                    {t(
                                      doc.stockDocumentStatus === 'posted'
                                        ? 'production.outboundPostedBadge'
                                        : 'production.outboundDraftBadge',
                                    )}
                                  </StatusBadge>
                                  <span className='text-xs text-muted-foreground'>
                                    {docLabel(doc.stockDocumentId)}
                                  </span>
                                </Button>
                              ),
                            )
                          : null}
                        {row.status === 'confirmed' &&
                        hasConsumedMaterials &&
                        linkedOutbounds.length === 0 &&
                        access.canManage ? (
                          <Button
                            size='sm'
                            variant='outline'
                            disabled={consumeOutbound.isPending}
                            onClick={() => consumeOutbound.mutate(row)}
                          >
                            {t('production.createConsumeOutbound')}
                          </Button>
                        ) : null}
                        {row.status === 'confirmed' &&
                        !hasPostedStockDocs &&
                        access.canApprove ? (
                          <Button
                            size='sm'
                            variant='destructive'
                            onClick={() => {
                              setVoidingRow(row);
                              setVoidReason('');
                            }}
                          >
                            <Ban className='size-4' />
                            {t('production.voidShiftReport')}
                          </Button>
                        ) : null}
                        {row.status === 'void' && access.canApprove ? (
                          <Button
                            size='sm'
                            variant='outline'
                            disabled={reopen.isPending}
                            onClick={() => reopen.mutate(row)}
                          >
                            <RotateCcw className='size-4' />
                            {t('production.reopenShiftReport')}
                          </Button>
                        ) : null}
                        {access.canManage && row.status === 'draft' ? (
                          <Button
                            size='sm'
                            variant='ghost'
                            onClick={() => setInputsRow(row)}
                          >
                            {t('production.shiftReportInputs')}
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
              {!rows.length ? (
                <TableRow>
                  <TableCell
                    colSpan={columnCount}
                    className='text-muted-foreground'
                  >
                    <span role='status'>
                      {setup.isError || list.isError
                        ? t('production.loadFailed')
                        : setup.isPending || (selectedUnit && list.isPending)
                          ? t('production.loading')
                          : !selectedUnit
                            ? t('production.noUnits')
                            : t('production.shiftReportEmpty')}
                    </span>
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          {totalReports > pageSize ? (
            <div className='mt-3 flex items-center justify-between border-t pt-3 text-sm'>
              <span className='text-muted-foreground'>
                {t('common.pageSummary', {
                  page,
                  pages: totalReportPages,
                  total: totalReports,
                })}
              </span>
              <div className='flex items-center gap-2'>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  {t('common.prevPage')}
                </Button>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={page >= totalReportPages}
                  onClick={() =>
                    setPage((p) => Math.min(totalReportPages, p + 1))
                  }
                >
                  {t('common.nextPage')}
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
      {detailRow ? (
        <ShiftReportDetailDialog
          row={detailRow}
          showBalance={showBalance}
          showNotes={showField('notes')}
          canApprove={access.canApprove}
          canViewInbounds={canViewInbounds}
          canViewOutbounds={canViewOutbounds}
          companySuffix={
            urlSubjectId ? `?subjectId=${encodeURIComponent(urlSubjectId)}` : ''
          }
          confirming={confirm.isPending}
          onConfirm={(target) => {
            confirm.mutate(target, {
              onSuccess: () => setDetailRow(null),
            });
          }}
          onClose={() => setDetailRow(null)}
        />
      ) : null}
      {inputsRow ? (
        <ShiftReportInputsDialog
          row={inputsRow}
          onClose={() => setInputsRow(null)}
          onChanged={() =>
            void queryClient.invalidateQueries({
              queryKey: ['production-shift-reports', selectedUnit],
            })
          }
        />
      ) : null}
      <Dialog
        open={Boolean(voidingRow)}
        onOpenChange={(open) => {
          if (!open) {
            setVoidingRow(null);
            setVoidReason('');
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('production.voidShiftReport')}</DialogTitle>
            <DialogDescription>
              {t('production.voidShiftReportDescription')}
            </DialogDescription>
          </DialogHeader>
          <label className='space-y-1 text-sm'>
            <span>{t('production.voidReason')}</span>
            <Textarea
              rows={3}
              maxLength={500}
              value={voidReason}
              onChange={(event) => setVoidReason(event.target.value)}
              placeholder={t('production.voidReasonPlaceholder')}
            />
          </label>
          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => {
                setVoidingRow(null);
                setVoidReason('');
              }}
            >
              {t('production.cancel')}
            </Button>
            <Button
              variant='destructive'
              disabled={!voidReason.trim() || voidReport.isPending}
              onClick={() => {
                if (voidingRow)
                  voidReport.mutate({
                    row: voidingRow,
                    reason: voidReason.trim(),
                  });
              }}
            >
              <Ban className='size-4' />
              {t('production.confirmVoid')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}

function stockDiff(
  stock: string | null | undefined,
  book: string | null | undefined,
) {
  if (!stock || book === null || book === undefined) return '—';
  const value = Number(stock) - Number(book);
  if (!Number.isFinite(value)) return '—';
  const formatted = value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  return `${value > 0 ? '+' : ''}${formatted === '-0' ? '0' : formatted}`;
}

function ShiftReportDetailDialog({
  row,
  showBalance,
  showNotes,
  canApprove,
  canViewInbounds,
  canViewOutbounds,
  companySuffix,
  confirming,
  onConfirm,
  onClose,
}: {
  row: ShiftReport;
  showBalance: boolean;
  showNotes: boolean;
  canApprove: boolean;
  canViewInbounds: boolean;
  canViewOutbounds: boolean;
  companySuffix: string;
  confirming: boolean;
  onConfirm: (row: ShiftReport) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const api = useApiClient();
  const detail = useQuery({
    retry: false,
    queryKey: ['production-shift-report', row.id],
    queryFn: ({ signal }) =>
      api.request<{ data: ShiftReport }>({
        path: `production/shift-reports/${row.id}`,
        signal,
      }),
  });
  const current = detail.data?.data ?? row;
  const groups = (['feedstock', 'auxiliary', 'product', 'byproduct'] as const)
    .map((role) => ({
      role,
      rows: (current.materials ?? []).filter((m) => m.role === role),
    }))
    .filter((g) => g.rows.length > 0);
  const inputs = current.inputs ?? [];

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className='flex max-h-[85vh] flex-col overflow-hidden sm:max-w-4xl'>
        <DialogHeader className='shrink-0'>
          <DialogTitle>
            {t('production.shiftReportDetailTitle')} · {current.reportDate}{' '}
            {current.shift === 'day'
              ? t('production.shiftDay')
              : t('production.shiftNight')}
          </DialogTitle>
          <DialogDescription>
            {current.unitName ? `${current.unitName} · ` : ''}
            {t(`production.shiftReportStatus.${current.status}`)}
          </DialogDescription>
        </DialogHeader>
        <div className='min-h-0 flex-1 space-y-4 overflow-y-auto pr-1 text-sm'>
          {(() => {
            if (!showBalance) return null;
            const y = computeShiftYieldMetrics(current);
            if (y.feedstockTons <= 0 && y.metalTons <= 0 && y.sandTons <= 0)
              return null;
            return (
              <div className='grid grid-cols-2 gap-3 rounded-md border bg-primary/5 p-3 sm:grid-cols-4'>
                <div>
                  <div className='text-xs text-muted-foreground'>
                    {t('production.yieldMetricFeedstock')}
                  </div>
                  <div className='font-semibold tabular-nums'>
                    {y.feedstockTons.toFixed(2)}{' '}
                    {t('production.weighbillUi.tonUnit')}
                  </div>
                </div>
                <div>
                  <div className='text-xs text-muted-foreground'>
                    {t('production.yieldMetricMetal')}
                  </div>
                  <div className='font-semibold tabular-nums'>
                    {y.metalTons.toFixed(3)}{' '}
                    {t('production.weighbillUi.tonUnit')}
                  </div>
                </div>
                <div>
                  <div className='text-xs text-muted-foreground'>
                    {t('production.yieldMetricRecovery')}
                  </div>
                  <div className='font-semibold tabular-nums'>
                    {y.recoveryPct !== null
                      ? `${y.recoveryPct.toFixed(2)}%`
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className='text-xs text-muted-foreground'>
                    {t('production.yieldMetricSand')}
                  </div>
                  <div className='font-semibold tabular-nums'>
                    {y.sandTons.toFixed(2)}{' '}
                    {t('production.weighbillUi.tonUnit')}
                    {y.sandPct !== null ? ` (${y.sandPct.toFixed(1)}%)` : ''}
                  </div>
                </div>
              </div>
            );
          })()}
          <div className='grid grid-cols-2 gap-3 rounded-md border bg-muted/30 p-3'>
            <div>
              <div className='text-xs text-muted-foreground'>
                {t('production.runtimeMinutes')}
              </div>
              <div className='font-medium'>
                {current.runtimeMinutes} {t('production.minuteUnit')}
              </div>
            </div>
            <div>
              <div className='text-xs text-muted-foreground'>
                {t('production.downtimeMinutes')}
              </div>
              <div className='font-medium'>
                {current.downtimeMinutes} {t('production.minuteUnit')}
              </div>
            </div>
          </div>
          {showBalance && current.balanceAttendance && (
            <>
              {current.balanceAttendance.unrecorded > 0 && (
                <p>
                  {t('production.massBalance.missing', {
                    count: current.balanceAttendance.unrecorded,
                  })}
                </p>
              )}
              {current.balanceAttendance.absent > 0 && (
                <p>
                  {t('production.massBalance.absent', {
                    count: current.balanceAttendance.absent,
                  })}
                </p>
              )}
            </>
          )}
          {showNotes && current.notes ? (
            <div className='rounded-md border p-3'>
              <div className='mb-1 text-xs text-muted-foreground'>
                {t('production.notes')}
              </div>
              <div>{current.notes}</div>
            </div>
          ) : null}
          {showBalance && detail.data && (
            <ShiftBalance
              key={`${current.id}:${current.version}`}
              row={current}
              mode={canApprove ? 'review' : 'read'}
            />
          )}
          {detail.error && (
            <p role='alert' className='text-destructive'>
              {detail.error.message}
            </p>
          )}
          {groups.map((group) => (
            <div key={group.role} className='space-y-1.5'>
              <div className='font-medium'>
                {t(`production.materialRoles.${group.role}`)}
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('production.materialName')}</TableHead>
                    <TableHead className='text-right'>
                      {t('production.materialQuantity')}
                    </TableHead>
                    <TableHead className='text-right'>
                      {t('production.materialStock')}
                    </TableHead>
                    <TableHead className='text-right'>
                      {t('production.materialBook')}
                    </TableHead>
                    <TableHead className='text-right'>
                      {t('production.materialDifference')}
                    </TableHead>
                    <TableHead>{t('production.linkedStockDoc')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {group.rows.map((m) => {
                    const isConsume =
                      m.role === 'feedstock' || m.role === 'auxiliary';
                    const canLink = isConsume
                      ? canViewOutbounds
                      : canViewInbounds;
                    const docPath = isConsume
                      ? `/functions/warehouse/outbounds/${m.stockDocumentId}${companySuffix}`
                      : `/functions/warehouse/inbounds/${m.stockDocumentId}${companySuffix}`;
                    const docStatus =
                      'stockDocumentStatus' in m
                        ? (m.stockDocumentStatus as string | null)
                        : null;
                    return (
                      <TableRow key={m.id}>
                        <TableCell>
                          {m.skuCode ? `${m.skuCode} ` : ''}
                          {m.skuName ?? m.skuId}{' '}
                          <span className='text-xs text-muted-foreground'>
                            {m.unit}
                          </span>
                        </TableCell>
                        <TableCell className='text-right' data-figure='key'>
                          {m.quantity}
                        </TableCell>
                        <TableCell className='text-right' data-figure='value'>
                          {m.stockQuantity ?? '—'}
                        </TableCell>
                        <TableCell className='text-right' data-figure='note'>
                          {m.bookQuantity ?? '—'}
                        </TableCell>
                        <TableCell className='text-right tabular-nums'>
                          {stockDiff(m.stockQuantity, m.bookQuantity)}
                        </TableCell>
                        <TableCell>
                          {m.stockDocumentId && docStatus !== 'cancelled' ? (
                            canLink ? (
                              <Link
                                className='text-primary hover:underline'
                                to={docPath}
                              >
                                {docStatus === 'posted'
                                  ? t('production.docPostedLabel')
                                  : t('production.docReadyLabel')}
                              </Link>
                            ) : (
                              <StatusBadge
                                tone={
                                  docStatus === 'posted' ? 'success' : 'info'
                                }
                              >
                                {docStatus === 'posted'
                                  ? t('production.docPostedLabel')
                                  : t('production.docReadyLabel')}
                              </StatusBadge>
                            )
                          ) : (
                            '—'
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          ))}
          {inputs.length > 0 ? (
            <div className='space-y-1.5'>
              <div className='font-medium'>
                {t('production.shiftReportInputs')}
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('production.material')}</TableHead>
                    <TableHead>{t('production.quantity')}</TableHead>
                    <TableHead>{t('production.inputSource')}</TableHead>
                    <TableHead>{t('production.notes')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {inputs.map((inp) => (
                    <TableRow key={inp.id}>
                      <TableCell>
                        {inp.skuName || inp.skuCode || inp.skuId}
                      </TableCell>
                      <TableCell>
                        {inp.quantity} {inp.unit ?? ''}
                      </TableCell>
                      <TableCell>
                        {t(
                          `production.shiftReportInputSource.${inp.sourceType}`,
                        )}
                        {inp.stockDocumentCode
                          ? ` · ${inp.stockDocumentCode}`
                          : ''}
                      </TableCell>
                      <TableCell>{inp.note || '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}
        </div>
        <DialogFooter className='shrink-0 border-t pt-3'>
          {current.status === 'draft' && canApprove ? (
            <Button disabled={confirming} onClick={() => onConfirm(current)}>
              <CheckCircle2 className='size-4' />
              {t('production.confirmShiftReport')}
            </Button>
          ) : null}
          <Button variant='outline' onClick={onClose}>
            {t('production.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ShiftReportInputsDialog({
  row,
  onClose,
  onChanged,
}: {
  row: ShiftReport;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const api = useApiClient();
  const [report, setReport] = useState(row);
  const [documentId, setDocumentId] = useState('');
  const [lineId, setLineId] = useState('');
  const [quantityDraft, setQuantityDraft] = useState<{
    lineId: string;
    value: string;
  } | null>(null);
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState('');
  const detail = useQuery({
    retry: false,
    queryKey: ['production-shift-report', row.id],
    queryFn: ({ signal }) =>
      api.request<{ data: ShiftReport }>({
        path: `production/shift-reports/${row.id}`,
        signal,
      }),
  });
  const options = useQuery({
    retry: false,
    queryKey: ['production-shift-report-input-options', row.id],
    queryFn: ({ signal }) =>
      api.request<{ data: ShiftReportInputOptions }>({
        path: `production/shift-reports/${row.id}/input-options`,
        signal,
      }),
  });
  const current = detail.data?.data ?? report;
  const inputs = current.inputs ?? [];
  const documents = options.data?.data.issueDocuments ?? [];
  const activeDocumentId = documentId || documents[0]?.id || '';
  const document = documents.find((item) => item.id === activeDocumentId);
  const activeLineId = lineId || document?.lines[0]?.id || '';
  const line = document?.lines.find((item) => item.id === activeLineId);
  const quantity =
    quantityDraft && quantityDraft.lineId === activeLineId
      ? quantityDraft.value
      : (line?.quantity ?? '');
  const apply = (next: ShiftReport) => {
    setReport(next);
    void detail.refetch();
    onChanged();
  };
  const add = useMutation({
    retry: false,
    mutationFn: () =>
      api.request<{ data: ShiftReport }>({
        path: `production/shift-reports/${row.id}/inputs`,
        method: 'POST',
        json: {
          version: current.version,
          sourceType: 'issue',
          skuId: line?.skuId,
          quantity,
          note: note || null,
          issueRequestId: line?.issueRequestId,
          issueRequestLineId: line?.issueRequestLineId,
          stockDocumentId: activeDocumentId,
          stockDocumentLineId: activeLineId,
        },
      }),
    onSuccess: ({ data }) => {
      setNotice(t('production.shiftReportInputSaved'));
      setQuantityDraft(null);
      setNote('');
      apply(data);
    },
    onError: (error) =>
      setNotice(
        error instanceof Error
          ? error.message
          : t('production.shiftReportInputFailed'),
      ),
  });
  const remove = useMutation({
    retry: false,
    mutationFn: (inputId: string) =>
      api.request<{ data: ShiftReport }>({
        path: `production/shift-reports/${row.id}/inputs/${inputId}`,
        method: 'DELETE',
        json: { version: current.version },
      }),
    onSuccess: ({ data }) => {
      setNotice(t('production.shiftReportInputRemoved'));
      apply(data);
    },
    onError: (error) =>
      setNotice(
        error instanceof Error
          ? error.message
          : t('production.shiftReportInputFailed'),
      ),
  });
  const canEdit = current.status === 'draft';
  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className='sm:max-w-4xl'>
        <DialogHeader>
          <DialogTitle>{t('production.shiftReportInputs')}</DialogTitle>
          <DialogDescription>
            {t('production.shiftReportInputsDescription')}
          </DialogDescription>
        </DialogHeader>
        {notice ? (
          <p className='text-sm text-muted-foreground' role='status'>
            {notice}
          </p>
        ) : null}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('production.material')}</TableHead>
              <TableHead>{t('production.quantity')}</TableHead>
              <TableHead>{t('production.inputSource')}</TableHead>
              <TableHead>{t('production.notes')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {inputs.map((input) => (
              <TableRow key={input.id}>
                <TableCell>
                  {input.skuName || input.skuCode || input.skuId}
                </TableCell>
                <TableCell>
                  {input.quantity} {input.unit ?? ''}
                </TableCell>
                <TableCell>
                  {t(`production.shiftReportInputSource.${input.sourceType}`)}
                  {input.stockDocumentCode ? (
                    <span className='ml-2 text-xs text-muted-foreground'>
                      {input.stockDocumentCode}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell>{input.note || '-'}</TableCell>
                <TableCell>
                  {canEdit && input.sourceType === 'manual' ? (
                    <Button
                      size='sm'
                      variant='ghost'
                      disabled={remove.isPending}
                      onClick={() => remove.mutate(input.id)}
                    >
                      <Trash2 className='size-4' />
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
            {!inputs.length ? (
              <TableRow>
                <TableCell colSpan={5} className='text-muted-foreground'>
                  {t('production.shiftReportInputEmpty')}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        {canEdit ? (
          <div className='space-y-3 rounded-md border p-3'>
            <div className='text-xs text-muted-foreground'>
              {t('production.issueInputOnlyHint')}
            </div>
            <div className='grid gap-2 md:grid-cols-2'>
              <label className='block space-y-1 text-sm'>
                <span>{t('production.issueDocument')}</span>
                <ShiftSelect
                  value={activeDocumentId}
                  onChange={(event) => {
                    setDocumentId(event.target.value);
                    setLineId('');
                    setQuantityDraft(null);
                  }}
                >
                  {documents.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.code} {item.occurredOn}
                    </option>
                  ))}
                </ShiftSelect>
              </label>
              <label className='block space-y-1 text-sm'>
                <span>{t('production.issueLine')}</span>
                <ShiftSelect
                  value={activeLineId}
                  onChange={(event) => {
                    setLineId(event.target.value);
                    setQuantityDraft(null);
                  }}
                >
                  {document?.lines.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.skuCode} {item.skuName} · {item.quantity}{' '}
                      {item.unit ?? ''}
                    </option>
                  ))}
                </ShiftSelect>
              </label>
            </div>
            <div className='grid gap-2 md:grid-cols-3'>
              <label className='block space-y-1 text-sm'>
                <span>{t('production.quantity')}</span>
                <Input
                  type='number'
                  min='0'
                  step='0.000001'
                  value={quantity}
                  onChange={(event) =>
                    setQuantityDraft({
                      lineId: activeLineId,
                      value: event.target.value,
                    })
                  }
                />
              </label>
              <label className='block space-y-1 text-sm md:col-span-2'>
                <span>{t('production.notes')}</span>
                <Input
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>
            </div>
            <Button
              size='sm'
              disabled={add.isPending || !quantity || !activeLineId || !line}
              onClick={() => add.mutate()}
            >
              <PackagePlus className='size-4' />
              {t('production.addInput')}
            </Button>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant='outline' onClick={onClose}>
            {t('production.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
