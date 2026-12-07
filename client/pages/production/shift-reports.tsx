import { useState } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { StatusBadge } from '#components/status-badge';
import {
  Ban,
  CheckCircle2,
  PackagePlus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { nativeSelectClass } from '#components/native-controls';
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
import { ReadOnlyNotice } from '#components/read-only-notice';
import type {
  ProductionSetup,
  ShiftReport,
  ShiftReportInputOptions,
  ShiftReportPage,
} from './model.js';

const confirmErrorCodes = [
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
  const { can: canViewReportEntry } = useCan({
    resource: { type: 'page', id: 'production-report' },
    action: 'access',
  });
  const pageFields = usePageFieldVisibility('production-shift-reports');
  const showField = (field: string) =>
    pageFields.visible('production.shiftReport', field);
  const columnCount =
    2 + ['reportDate', 'shift', 'status'].filter(showField).length;
  const [unitId, setUnitId] = useState('');
  const [reportDate, setReportDate] = useState('');
  const [notice, setNotice] = useState('');
  const [voidingRow, setVoidingRow] = useState<ShiftReport | null>(null);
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
    queryKey: ['production-shift-reports', selectedUnit, reportDate],
    queryFn: ({ signal }) =>
      api.request<ListResult>({
        path: 'production/shift-reports',
        query: {
          unitId: selectedUnit,
          ...(reportDate ? { reportDate } : {}),
          page: 1,
          pageSize: 50,
        },
        signal,
      }),
  });
  const rows = list.data?.data.data ?? [];
  const confirm = useMutation({
    retry: false,
    mutationFn: (row: ShiftReport) =>
      api.request<{ data: ShiftReport }>({
        path: `production/shift-reports/${row.id}/confirm`,
        method: 'POST',
        json: { version: row.version },
      }),
    onSuccess: () => {
      setNotice(t('production.shiftReportConfirmed'));
      void queryClient.invalidateQueries({
        queryKey: ['production-shift-reports', selectedUnit],
      });
    },
    onError: (error) =>
      setNotice(
        error instanceof Error && confirmErrorCodes.includes(error.message)
          ? t(`production.error.${error.message}`)
          : error instanceof Error
            ? error.message
            : t('production.shiftReportConfirmFailed'),
      ),
  });
  const inbound = useMutation({
    retry: false,
    mutationFn: (row: ShiftReport) =>
      api.request<{ data: ShiftReport }>({
        path: `production/shift-reports/${row.id}/inbound`,
        method: 'POST',
      }),
    onSuccess: () => {
      setNotice(t('production.shiftReportInboundCreated'));
      void queryClient.invalidateQueries({
        queryKey: ['production-shift-reports', selectedUnit],
      });
    },
    onError: (error) =>
      setNotice(
        error instanceof Error
          ? t(`production.error.${error.message}`, {
              defaultValue: error.message,
            })
          : t('production.shiftReportInboundFailed'),
      ),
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
      setNotice(
        t('production.consumeOutboundCreated', {
          count: res.data.documentIds.length,
        }),
      );
      void queryClient.invalidateQueries({
        queryKey: ['production-shift-reports', selectedUnit],
      });
    },
    onError: (error) =>
      setNotice(
        error instanceof Error
          ? error.message
          : t('production.consumeOutboundFailed'),
      ),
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
      setNotice(t('production.shiftReportVoided'));
      setVoidingRow(null);
      setVoidReason('');
      void queryClient.invalidateQueries({
        queryKey: ['production-shift-reports', selectedUnit],
      });
    },
    onError: (error) =>
      setNotice(
        error instanceof Error
          ? error.message
          : t('production.shiftReportVoidFailed'),
      ),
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
      setNotice(t('production.shiftReportReopened'));
      void queryClient.invalidateQueries({
        queryKey: ['production-shift-reports', selectedUnit],
      });
    },
    onError: (error) =>
      setNotice(
        error instanceof Error
          ? error.message
          : t('production.shiftReportReopenFailed'),
      ),
  });
  return (
    <PageContainer>
      <PageHeader
        title={t('production.shiftReportsTitle')}
        description={t('production.shiftReportsDescription')}
        actions={
          <Button
            variant='outline'
            onClick={() => void queryClient.invalidateQueries()}
          >
            <RefreshCw className='size-4' />
            {t('production.refresh')}
          </Button>
        }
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
      <Card className='mb-4'>
        <CardHeader>
          <CardTitle className='text-base'>
            {t('production.recordFilter')}
          </CardTitle>
        </CardHeader>
        <CardContent className='flex flex-wrap items-end gap-3'>
          <label className='grid gap-1 text-sm sm:w-44'>
            <span>{t('production.unit')}</span>
            <select
              className={nativeSelectClass}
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
          <label className='grid gap-1 text-sm'>
            <span>{t('production.reportDate')}</span>
            <Input
              type='date'
              value={reportDate}
              onChange={(event) => setReportDate(event.target.value)}
            />
          </label>
          {canViewReportEntry ? (
            <p className='w-full text-xs text-muted-foreground'>
              {t('production.shiftReportEntryHint')}{' '}
              <Link
                className='underline underline-offset-4'
                to={
                  urlSubjectId
                    ? `/functions/production/report?subjectId=${encodeURIComponent(urlSubjectId)}`
                    : '/functions/production/report'
                }
              >
                {t('production.reportTitle')}
              </Link>
            </p>
          ) : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className='text-base'>
            {t('production.shiftReportList')}
          </CardTitle>
          <CardDescription>
            {t('production.shiftReportListDescription')}
          </CardDescription>
        </CardHeader>
        <CardContent className='space-y-3'>
          <p className='text-xs text-muted-foreground'>
            {t('production.shiftReportInboundHint')}
          </p>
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
                <TableHead />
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
                const linkedInbounds = [...inboundMap.values()];
                const linkedOutbounds = [...outboundMap.values()];
                const hasConsumedMaterials = (row.materials ?? []).some(
                  (m) =>
                    (m.role === 'feedstock' || m.role === 'auxiliary') &&
                    Number(m.quantity) > 0,
                );
                const hasActiveStockDocs =
                  linkedInbounds.length > 0 || linkedOutbounds.length > 0;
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
                    <TableCell className='max-w-72 align-top'>
                      <span className='line-clamp-2 text-sm'>
                        {materialSummary(row)}
                      </span>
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
                    <TableCell>
                      <div className='flex flex-wrap items-center gap-2'>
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
                          ? linkedInbounds.map((doc, idx) =>
                              canViewInbounds ? (
                                <Link
                                  key={doc.stockDocumentId}
                                  className='whitespace-nowrap text-sm text-primary hover:underline'
                                  to={`/functions/warehouse/inbounds/${doc.stockDocumentId}${companySuffix}`}
                                >
                                  {t(
                                    doc.stockDocumentStatus === 'posted'
                                      ? 'production.viewPostedInbound'
                                      : 'production.viewInboundDraft',
                                  )}
                                  {linkedInbounds.length > 1 ? ` #${idx + 1}` : ''}
                                </Link>
                              ) : (
                                <StatusBadge
                                  key={doc.stockDocumentId}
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
                                  {linkedInbounds.length > 1 ? ` #${idx + 1}` : ''}
                                </StatusBadge>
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
                        {row.status === 'confirmed' && linkedOutbounds.length > 0
                          ? linkedOutbounds.map((doc, idx) =>
                              canViewOutbounds ? (
                                <Link
                                  key={doc.stockDocumentId}
                                  className='whitespace-nowrap text-sm text-primary hover:underline'
                                  to={`/functions/warehouse/outbounds/${doc.stockDocumentId}${companySuffix}`}
                                >
                                  {t(
                                    doc.stockDocumentStatus === 'posted'
                                      ? 'production.viewPostedOutbound'
                                      : 'production.viewOutboundDraft',
                                  )}
                                  {linkedOutbounds.length > 1 ? ` #${idx + 1}` : ''}
                                </Link>
                              ) : (
                                <StatusBadge
                                  key={doc.stockDocumentId}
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
                                  {linkedOutbounds.length > 1 ? ` #${idx + 1}` : ''}
                                </StatusBadge>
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
                        !hasActiveStockDocs &&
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
                        <Button
                          size='sm'
                          variant='ghost'
                          onClick={() => setInputsRow(row)}
                        >
                          {t('production.shiftReportInputs')}
                        </Button>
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
                    {t('production.shiftReportEmpty')}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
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
  const [mode, setMode] = useState<'manual' | 'issue'>('manual');
  const [materialId, setMaterialId] = useState('');
  const [documentId, setDocumentId] = useState('');
  const [lineId, setLineId] = useState('');
  const [quantity, setQuantity] = useState('');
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
  const materials = options.data?.data.materials ?? [];
  const documents = options.data?.data.issueDocuments ?? [];
  const activeMaterialId = materialId || materials[0]?.id || '';
  const activeDocumentId = documentId || documents[0]?.id || '';
  const document = documents.find((item) => item.id === activeDocumentId);
  const activeLineId = lineId || document?.lines[0]?.id || '';
  const line = document?.lines.find((item) => item.id === activeLineId);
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
        json:
          mode === 'manual'
            ? {
                version: current.version,
                sourceType: 'manual',
                skuId: activeMaterialId,
                quantity,
                note,
              }
            : {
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
      setQuantity('');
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
            <div className='flex gap-2'>
              <Button
                size='sm'
                variant={mode === 'manual' ? 'default' : 'outline'}
                onClick={() => setMode('manual')}
              >
                {t('production.manualInput')}
              </Button>
              <Button
                size='sm'
                variant={mode === 'issue' ? 'default' : 'outline'}
                onClick={() => setMode('issue')}
              >
                {t('production.issueInput')}
              </Button>
            </div>
            {mode === 'manual' ? (
              <label className='block space-y-1 text-sm'>
                <span>{t('production.material')}</span>
                <select
                  className={nativeSelectClass}
                  value={activeMaterialId}
                  onChange={(event) => setMaterialId(event.target.value)}
                >
                  {materials.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.code} {item.name}
                      {item.unit ? ` (${item.unit})` : ''}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <div className='grid gap-2 md:grid-cols-2'>
                <label className='block space-y-1 text-sm'>
                  <span>{t('production.issueDocument')}</span>
                  <select
                    className={nativeSelectClass}
                    value={activeDocumentId}
                    onChange={(event) => {
                      setDocumentId(event.target.value);
                      setLineId('');
                    }}
                  >
                    {documents.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.code} {item.occurredOn}
                      </option>
                    ))}
                  </select>
                </label>
                <label className='block space-y-1 text-sm'>
                  <span>{t('production.issueLine')}</span>
                  <select
                    className={nativeSelectClass}
                    value={activeLineId}
                    onChange={(event) => setLineId(event.target.value)}
                  >
                    {document?.lines.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.skuCode} {item.skuName} · {item.quantity}{' '}
                        {item.unit ?? ''}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <div className='grid gap-2 md:grid-cols-3'>
              <label className='block space-y-1 text-sm'>
                <span>{t('production.quantity')}</span>
                <Input
                  type='number'
                  min='0'
                  step='0.000001'
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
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
              disabled={
                add.isPending ||
                !quantity ||
                !activeMaterialId ||
                (mode === 'issue' && (!activeLineId || !line))
              }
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
