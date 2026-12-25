import { useState, type ReactElement } from 'react';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, Download, FileSpreadsheet, Sparkles } from 'lucide-react';
import { observeMobileRecords } from '#components/mobile-records';
import { StatusBadge } from '#components/status-badge';
import { Alert, AlertDescription } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { Spinner } from '#components/ui/spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { businessDate } from '#lib/business-date';
import { buildExcelCsv, downloadCsvFile } from '#lib/data-exchange';

// Dialog portals sit outside the page container's table observer.
function observeDialogTables(root: HTMLDivElement | null) {
  if (root && typeof window.matchMedia === 'function') {
    return observeMobileRecords(root);
  }
}

type SkuCostRow = {
  skuId: string;
  skuCode: string;
  skuName: string;
  unitName?: string;
  inboundQty: number;
  inboundCost: number;
  outboundQty: number;
  outboundCost: number;
  endingQty: number;
  endingAvgUnitCost: number;
  endingValue: number;
};

type CostReport = {
  allocation: { date: string; basis: string; missing: string[] }[];
  subjectId: string;
  period: string | null;
  items: SkuCostRow[];
  purchaseReturnCount?: number;
  totals: {
    periodSalesCost: number;
    periodIssueCost: number;
    periodIssueCostByAccount?: {
      accountCode: string;
      accountName: string;
      amount: string;
    }[];
    periodPurchaseReturnCost?: number;
    inboundCost: number;
    outboundCost: number;
    endingValue: number;
    wipTransferCost?: number;
  };
};

type VoucherLine = {
  id: string;
  lineNo: number;
  accountCode: string;
  accountName: string;
  summary: string;
  debitAmount: string;
  creditAmount: string;
};

type VoucherRow = {
  id: string;
  period: string;
  voucherNo: string;
  voucherDate: string;
  voucherWord: string;
  sourceType: string;
  summary: string;
  totalDebit: string;
  totalCredit: string;
  status: string;
  exportedFormat?: string | null;
  lines: VoucherLine[];
};

const voucherTone = (status: string) =>
  status === 'exported'
    ? ('success' as const)
    : status === 'posted'
      ? ('info' as const)
      : status === 'void'
        ? ('warning' as const)
        : ('neutral' as const);

export function MovingAverageCostDialog({
  open,
  onOpenChange,
  subjectId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subjectId: string;
}): ReactElement {
  const { t } = useTranslation();
  const api = useApiClient();
  const [period, setPeriod] = useState(() => businessDate().slice(0, 7));

  const query = useQuery({
    retry: false,
    enabled: open && Boolean(subjectId),
    queryKey: ['finance-costing', subjectId, period],
    queryFn: ({ signal }) =>
      api.request<{ data: CostReport }>({
        path: 'finance/costing',
        query: { subjectId, ...(period ? { period } : {}) },
        signal,
      }),
  });

  const report = query.data?.data;
  const items = report?.items ?? [];

  const handleExport = () => {
    const csv = buildExcelCsv(items, [
      { key: 'skuCode', label: t('finance.costing.colCode') },
      { key: 'skuName', label: t('finance.costing.colName') },
      { key: 'inboundQty', label: t('finance.costing.colInboundQty') },
      { key: 'inboundCost', label: t('finance.costing.colInboundCost') },
      { key: 'outboundQty', label: t('finance.costing.colOutboundQty') },
      { key: 'outboundCost', label: t('finance.costing.colOutboundCost') },
      { key: 'endingQty', label: t('finance.costing.colEndingQty') },
      { key: 'endingAvgUnitCost', label: t('finance.costing.colAvgUnitCost') },
      { key: 'endingValue', label: t('finance.costing.colEndingValue') },
    ]);
    downloadCsvFile(
      `${t('finance.costing.exportFilename')}-${period || 'all'}.csv`,
      csv,
    );
  };

  const formatMoney = (value: number) =>
    value.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='grid-cols-1 max-sm:gap-3 max-sm:p-4 sm:max-w-5xl'>
        <DialogHeader>
          <DialogTitle className='flex items-center gap-2'>
            <Calculator className='size-4 text-primary' />
            {t('finance.costing.title')}
          </DialogTitle>
          <DialogDescription>
            {t('finance.costing.description')}
          </DialogDescription>
        </DialogHeader>
        {report?.purchaseReturnCount ? (
          <p className='rounded-lg border border-(--status-warning)/30 bg-(--status-warning)/10 p-3 text-sm'>
            {t('handoff.reviewReturns', { count: report.purchaseReturnCount })}{' '}
            {t('finance.returns.cost', {
              amount: formatMoney(report.totals.periodPurchaseReturnCost ?? 0),
            })}
          </p>
        ) : null}
        {report && (
          <div className='space-y-1 rounded-lg bg-muted p-3 text-sm md:max-h-32 md:overflow-y-auto'>
            <strong>
              {t('handoff.soldCost', {
                amount: formatMoney(report.totals.periodSalesCost),
              })}
            </strong>{' '}
            · {t('handoff.basis')}
            {report.totals.periodIssueCost !== 0 && (
              <p>
                {t('handoff.issueCost', {
                  amount: formatMoney(report.totals.periodIssueCost),
                })}
              </p>
            )}
            {report.totals.periodIssueCostByAccount &&
              report.totals.periodIssueCostByAccount.length > 0 && (
                <p className='text-xs text-muted-foreground'>
                  {t('finance.costing.issueAccountBreakdown')}{' '}
                  {report.totals.periodIssueCostByAccount
                    .map(
                      (b) =>
                        `${b.accountCode} ${b.accountName} ¥${formatMoney(Number(b.amount))}`,
                    )
                    .join(' · ')}
                </p>
              )}
            {report.allocation
              .filter((a) => !report.period || a.date.startsWith(report.period))
              .map((a) => (
                <p key={a.date}>
                  {a.date} ·{' '}
                  {a.missing.length
                    ? t('handoff.missing', { skus: a.missing.join(', ') })
                    : t('handoff.market')}
                </p>
              ))}
          </div>
        )}
        <div className='flex flex-wrap items-end justify-between gap-2'>
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>
              {t('finance.costing.cutoffPeriod')}
            </span>
            <Input
              type='month'
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className='h-8 w-40'
            />
          </label>
          <div className='flex flex-wrap items-center gap-3 text-xs text-muted-foreground'>
            <span>
              {t('finance.costing.inboundSummary')}
              <strong>¥{formatMoney(report?.totals.inboundCost ?? 0)}</strong>
            </span>
            {(report?.totals.wipTransferCost ?? 0) > 0 ? (
              <span>
                {t('finance.costing.wipTransferSummary')}
                <strong>
                  ¥{formatMoney(report?.totals.wipTransferCost ?? 0)}
                </strong>
              </span>
            ) : null}
            <span>
              {t('finance.costing.outboundSummary')}
              <strong>¥{formatMoney(report?.totals.outboundCost ?? 0)}</strong>
            </span>
            <span>
              {t('finance.costing.endingSummary')}
              <strong>¥{formatMoney(report?.totals.endingValue ?? 0)}</strong>
            </span>
            <Button
              size='sm'
              variant='outline'
              disabled={items.length === 0}
              onClick={handleExport}
            >
              <Download className='size-3.5' />
              {t('finance.costing.exportExcel')}
            </Button>
          </div>
        </div>
        {query.error ? (
          <Alert variant='destructive'>
            <AlertDescription className='flex items-center justify-between gap-3'>
              <span>
                {query.error instanceof Error
                  ? query.error.message
                  : t('finance.center.loadFailed')}
              </span>
              <Button
                size='sm'
                variant='outline'
                onClick={() => void query.refetch()}
              >
                {t('finance.center.retry')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : query.isLoading ? (
          <div className='flex min-h-40 items-center justify-center rounded-md border'>
            <Spinner />
          </div>
        ) : (
          <div
            ref={observeDialogTables}
            className='rounded-md border md:max-h-[420px] md:overflow-auto'
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className='px-2.5 text-xs'>
                    {t('finance.costing.colCode')}
                  </TableHead>
                  <TableHead className='px-2.5 text-xs'>
                    {t('finance.costing.colName')}
                  </TableHead>
                  <TableHead className='px-2.5 text-right text-xs'>
                    {t('finance.costing.colInboundQty')}
                  </TableHead>
                  <TableHead className='px-2.5 text-right text-xs'>
                    {t('finance.costing.colInboundCost')}
                  </TableHead>
                  <TableHead className='px-2.5 text-right text-xs'>
                    {t('finance.costing.colOutboundQty')}
                  </TableHead>
                  <TableHead className='px-2.5 text-right text-xs'>
                    {t('finance.costing.colOutboundCost')}
                  </TableHead>
                  <TableHead className='px-2.5 text-right text-xs'>
                    {t('finance.costing.colEndingQty')}
                  </TableHead>
                  <TableHead className='px-2.5 text-right text-xs'>
                    {t('finance.costing.colAvgUnitCost')}
                  </TableHead>
                  <TableHead className='px-2.5 text-right text-xs'>
                    {t('finance.costing.colEndingValue')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={9}
                      className='py-8 text-center text-xs text-muted-foreground'
                    >
                      {t('finance.costing.empty')}
                    </TableCell>
                  </TableRow>
                ) : (
                  items.map((r) => (
                    <TableRow key={r.skuId}>
                      <TableCell className='px-2.5 font-mono text-xs'>
                        {r.skuCode}
                      </TableCell>
                      <TableCell
                        className='px-2.5 text-xs md:max-w-44 md:truncate'
                        title={r.skuName}
                      >
                        {r.skuName}
                      </TableCell>
                      <TableCell className='whitespace-nowrap px-2.5 text-right text-xs tabular-nums'>
                        {r.inboundQty} {r.unitName ?? ''}
                      </TableCell>
                      <TableCell className='whitespace-nowrap px-2.5 text-right text-xs tabular-nums'>
                        ¥{formatMoney(r.inboundCost)}
                      </TableCell>
                      <TableCell className='whitespace-nowrap px-2.5 text-right text-xs tabular-nums'>
                        {r.outboundQty} {r.unitName ?? ''}
                      </TableCell>
                      <TableCell className='whitespace-nowrap px-2.5 text-right text-xs tabular-nums'>
                        ¥{formatMoney(r.outboundCost)}
                      </TableCell>
                      <TableCell className='whitespace-nowrap px-2.5 text-right text-xs tabular-nums'>
                        {r.endingQty} {r.unitName ?? ''}
                      </TableCell>
                      <TableCell className='whitespace-nowrap px-2.5 text-right text-xs tabular-nums'>
                        ¥{formatMoney(r.endingAvgUnitCost)}
                        {r.unitName ? `/${r.unitName}` : ''}
                      </TableCell>
                      <TableCell
                        data-figure='key'
                        className='whitespace-nowrap px-2.5 text-right text-xs tabular-nums'
                      >
                        ¥{formatMoney(r.endingValue)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function VoucherWorkbenchDialog({
  open,
  onOpenChange,
  subjectId,
  canManage,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subjectId: string;
  canManage: boolean;
}): ReactElement {
  const { t } = useTranslation();
  const api = useApiClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState(() => businessDate().slice(0, 7));

  const listQuery = useQuery({
    retry: false,
    enabled: open && Boolean(subjectId),
    queryKey: ['finance-vouchers', subjectId, period],
    queryFn: ({ signal }) =>
      api.request<{
        data: { items: VoucherRow[]; returnReviewCount?: number };
      }>({
        path: 'finance/vouchers',
        query: { subjectId, ...(period ? { period } : {}) },
        signal,
      }),
  });

  const generateMutation = useMutation({
    mutationFn: () =>
      api.request<{ data: { generated: number } }>({
        path: 'finance/vouchers/generate',
        method: 'POST',
        json: { subjectId, period },
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['finance-vouchers'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-audit-logs'] });
      toaster.show({
        type: 'success',
        title:
          res.data.generated > 0
            ? t('finance.vouchers.generatedSuccess', {
                period,
                count: res.data.generated,
              })
            : t('finance.vouchers.generatedEmpty', { period }),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('finance.vouchers.generateFailed'),
      });
    },
  });

  const exportMutation = useMutation({
    mutationFn: (format: 'kingdee' | 'yonyou') =>
      api.request<{
        data: { filename: string; csv: string; count: number };
      }>({
        path: 'finance/vouchers/export',
        method: canManage ? 'POST' : 'GET',
        ...(canManage
          ? { json: { subjectId, period, format } }
          : { query: { subjectId, period, format } }),
      }),
    onSuccess: (res) => {
      if (res.data.count === 0) {
        toaster.show({
          type: 'warning',
          title: t('finance.vouchers.exportNoneWarning'),
        });
        return;
      }
      downloadCsvFile(res.data.filename, res.data.csv);
      void queryClient.invalidateQueries({ queryKey: ['finance-vouchers'] });
      toaster.show({
        type: 'success',
        title: t('finance.vouchers.exportSuccess', {
          count: res.data.count,
          filename: res.data.filename,
        }),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('finance.vouchers.exportFailed'),
      });
    },
  });

  const vouchers = listQuery.data?.data.items ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='grid-cols-1 max-sm:gap-3 max-sm:p-4 sm:max-w-5xl'>
        <DialogHeader>
          <DialogTitle className='flex items-center gap-2'>
            <FileSpreadsheet className='size-4 text-primary' />
            {t('finance.vouchers.title')}
          </DialogTitle>
          <DialogDescription>
            {t('finance.vouchers.description')}
          </DialogDescription>
        </DialogHeader>
        <div className='flex flex-wrap items-end justify-between gap-2'>
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>
              {t('finance.vouchers.periodLabel')}
            </span>
            <Input
              type='month'
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className='h-8 w-40'
            />
          </label>
          <div className='flex flex-wrap items-center gap-2'>
            {canManage ? (
              <Button
                size='sm'
                disabled={generateMutation.isPending || !subjectId || !period}
                onClick={() => generateMutation.mutate()}
              >
                <Sparkles className='size-3.5' />
                {generateMutation.isPending
                  ? t('finance.vouchers.generating')
                  : t('finance.vouchers.generateBtn')}
              </Button>
            ) : null}
            <Button
              size='sm'
              variant='outline'
              disabled={exportMutation.isPending || vouchers.length === 0}
              onClick={() => exportMutation.mutate('kingdee')}
            >
              <Download className='size-3.5' />
              {t('finance.vouchers.exportKingdee')}
            </Button>
            <Button
              size='sm'
              variant='outline'
              disabled={exportMutation.isPending || vouchers.length === 0}
              onClick={() => exportMutation.mutate('yonyou')}
            >
              <Download className='size-3.5' />
              {t('finance.vouchers.exportYonyou')}
            </Button>
          </div>
        </div>

        {!!listQuery.data?.data.returnReviewCount && (
          <p className='rounded-md border bg-muted p-3 text-sm'>
            {t('finance.returns.voucherNotice', {
              count: listQuery.data.data.returnReviewCount,
            })}
          </p>
        )}
        {listQuery.error ? (
          <Alert variant='destructive'>
            <AlertDescription className='flex items-center justify-between gap-3'>
              <span>
                {listQuery.error instanceof Error
                  ? listQuery.error.message
                  : t('finance.center.loadFailed')}
              </span>
              <Button
                size='sm'
                variant='outline'
                onClick={() => void listQuery.refetch()}
              >
                {t('finance.center.retry')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : listQuery.isLoading ? (
          <div className='flex min-h-40 items-center justify-center rounded-md border'>
            <Spinner />
          </div>
        ) : (
          <div
            ref={observeDialogTables}
            className='space-y-3 md:max-h-[420px] md:overflow-y-auto'
          >
            {vouchers.length === 0 ? (
              <div className='rounded-md border py-8 text-center text-xs text-muted-foreground'>
                {canManage
                  ? t('finance.vouchers.emptyManage', { period })
                  : t('finance.vouchers.emptyReadOnly', { period })}
              </div>
            ) : (
              vouchers.map((v) => (
                <div key={v.id} className='rounded-md border'>
                  <div className='flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-3 py-2 text-xs'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <span className='font-mono font-semibold'>
                        {v.voucherWord}-{v.voucherNo}
                      </span>
                      <span className='text-muted-foreground'>
                        {v.voucherDate}
                      </span>
                      <span>{v.summary}</span>
                    </div>
                    <div className='flex flex-wrap items-center gap-2'>
                      <StatusBadge tone='neutral' size='sm'>
                        {t('finance.vouchers.balanceBadge', {
                          debit: v.totalDebit,
                          credit: v.totalCredit,
                        })}
                      </StatusBadge>
                      <StatusBadge tone={voucherTone(v.status)} size='sm'>
                        {t(`finance.vouchers.status.${v.status}`)}
                      </StatusBadge>
                    </div>
                  </div>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className='w-12'>
                          {t('finance.vouchers.colLine')}
                        </TableHead>
                        <TableHead className='w-28'>
                          {t('finance.vouchers.colAccountCode')}
                        </TableHead>
                        <TableHead>
                          {t('finance.vouchers.colAccountName')}
                        </TableHead>
                        <TableHead>
                          {t('finance.vouchers.colSummary')}
                        </TableHead>
                        <TableHead className='w-28 text-right'>
                          {t('finance.vouchers.colDebit')}
                        </TableHead>
                        <TableHead className='w-28 text-right'>
                          {t('finance.vouchers.colCredit')}
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {v.lines.map((line) => (
                        <TableRow key={line.id}>
                          <TableCell className='text-xs'>
                            {line.lineNo}
                          </TableCell>
                          <TableCell className='font-mono text-xs'>
                            {line.accountCode}
                          </TableCell>
                          <TableCell className='text-xs'>
                            {line.accountName}
                          </TableCell>
                          <TableCell className='text-xs text-muted-foreground'>
                            {line.summary}
                          </TableCell>
                          <TableCell className='text-right font-mono text-xs tabular-nums'>
                            {Number(line.debitAmount) > 0
                              ? line.debitAmount
                              : '—'}
                          </TableCell>
                          <TableCell className='text-right font-mono text-xs tabular-nums'>
                            {Number(line.creditAmount) > 0
                              ? line.creditAmount
                              : '—'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ))
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
