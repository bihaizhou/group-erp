import {
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactElement,
} from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  ChevronDown,
  Coins,
  Download,
  FileSpreadsheet,
  History,
  Lock,
  Plus,
  Printer,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Scale,
  TrendingUp,
  Unlock,
  Upload,
  Wallet,
} from 'lucide-react';
import {
  MovingAverageCostDialog,
  VoucherWorkbenchDialog,
} from './phase2-dialogs.js';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { StatusBadge } from '#components/status-badge';
import { Alert, AlertDescription } from '#components/ui/alert';
import { Button, buttonVariants } from '#components/ui/button';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#components/ui/dropdown-menu';
import { Input } from '#components/ui/input';
import { nativeSelectClass } from '#components/native-controls';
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
import {
  buildExcelCsv,
  downloadCsvFile,
  escapeHtml,
  parseCsvRecords,
  printHtmlVoucher,
} from '#lib/data-exchange';

type FinanceSummary = {
  intakeNetTons: number;
  intakeDryTons: number;
  processedTons: number;
  disposalFeeRevenue: number;
  rawSlagPurchaseCost: number;
  salesOrderAmount: number;
  salesReceivableTotal: number;
  salesReceivablePaid: number;
  salesReceivableOutstanding: number;
  purchaseOrderAmount: number;
  payableTotal: number;
  payablePaid: number;
  payableOutstanding: number;
  receivableTotal: number;
  receivablePaid: number;
  receivableOutstanding: number;
  totalRevenue: number;
  totalCost: number;
  unitRevenue: number;
  unitCost: number;
  unitMargin: number;
  poCount: number;
  soCount: number;
  weighbillCount: number;
};

type PayableRow = {
  id: string;
  subjectId: string;
  payableNo: string;
  sourceType: 'purchase_order' | 'slag_weighbill' | 'manual';
  sourceId: string | null;
  reversedFromId?: string | null;
  counterpartyName: string;
  direction: 'payable' | 'receivable';
  businessDate: string;
  dueDate: string | null;
  amount: string;
  paidAmount: string;
  taxRate?: string | null;
  taxAmount?: string | null;
  invoiceNo: string | null;
  status: 'open' | 'partial' | 'paid' | 'void' | 'reversed';
  voidReason?: string | null;
  notes: string | null;
};

type PeriodRow = {
  id: string;
  subjectId: string;
  period: string;
  status: 'open' | 'closed';
  closedBy: string | null;
  closedAt: string | null;
  reopenedBy: string | null;
  reopenedAt: string | null;
  reason: string | null;
};

type AuditLogRow = {
  id: string;
  entityType: string;
  entityNo: string | null;
  action: string;
  actorId: string;
  reason: string | null;
  createdAt: string;
};

type ImportResult = {
  imported: number;
  failed: number;
  errors: { row: number; message: string }[];
};

const settlementTone = (status: PayableRow['status']) =>
  status === 'paid'
    ? ('success' as const)
    : status === 'partial'
      ? ('info' as const)
      : status === 'void' || status === 'reversed'
        ? ('warning' as const)
        : ('neutral' as const);

type TranslateFn = ReturnType<typeof useTranslation>['t'];

function printFinanceStatement(
  t: TranslateFn,
  locale: string,
  summary: FinanceSummary | undefined,
  items: PayableRow[],
  dateFrom: string,
  dateTo: string,
) {
  const periodLabel =
    dateFrom || dateTo
      ? t('finance.center.printRange', {
          from: dateFrom || t('finance.center.printBeginning'),
          to: dateTo || t('finance.center.printPresent'),
        })
      : t('finance.center.printAllPeriods');
  const tonUnit = t('finance.center.tonUnit');
  const rowsHtml = items
    .map(
      (r) => `
      <tr>
        <td>${escapeHtml(r.payableNo)}</td>
        <td>${escapeHtml(
          r.direction === 'receivable'
            ? t('finance.center.dirReceivable')
            : t('finance.center.dirPayableLong'),
        )}</td>
        <td>${escapeHtml(r.counterpartyName)}</td>
        <td>${escapeHtml(r.businessDate)}</td>
        <td class="num">¥${escapeHtml(r.amount)}</td>
        <td class="num">¥${escapeHtml(r.paidAmount)}</td>
        <td>${escapeHtml(t(`finance.center.status.${r.status}`))}</td>
      </tr>`,
    )
    .join('');

  const html = `
    <div class="voucher-header">
      <h1 class="voucher-title">${escapeHtml(t('finance.center.printTitle'))}</h1>
      <div class="voucher-sub">${escapeHtml(t('finance.center.printPeriodPrefix'))}: ${escapeHtml(periodLabel)} · ${escapeHtml(t('finance.center.printedAt'))}: ${escapeHtml(new Date().toLocaleString(locale))}</div>
    </div>
    <table>
      <tbody>
        <tr>
          <th>${escapeHtml(t('finance.center.printIntakeNetDry'))}</th>
          <td class="num">${escapeHtml(summary?.intakeNetTons ?? 0)} ${escapeHtml(tonUnit)} / ${escapeHtml(summary?.intakeDryTons ?? 0)} ${escapeHtml(tonUnit)}</td>
          <th>${escapeHtml(t('finance.center.printProcessed'))}</th>
          <td class="num">${escapeHtml(summary?.processedTons ?? 0)} ${escapeHtml(tonUnit)}</td>
        </tr>
        <tr>
          <th>${escapeHtml(t('finance.center.printTotalRevenue'))}</th>
          <td class="num"><strong>¥${escapeHtml(summary?.totalRevenue ?? 0)}</strong></td>
          <th>${escapeHtml(t('finance.center.printTotalCost'))}</th>
          <td class="num"><strong>¥${escapeHtml(summary?.totalCost ?? 0)}</strong></td>
        </tr>
        <tr>
          <th>${escapeHtml(t('finance.center.printUnitRevCost'))}</th>
          <td class="num">¥${escapeHtml(summary?.unitRevenue ?? 0)} / ¥${escapeHtml(summary?.unitCost ?? 0)}</td>
          <th>${escapeHtml(t('finance.center.printUnitMargin'))}</th>
          <td class="num"><strong>¥${escapeHtml(summary?.unitMargin ?? 0)} / ${escapeHtml(tonUnit)}</strong></td>
        </tr>
      </tbody>
    </table>
    <table>
      <thead>
        <tr>
          <th>${escapeHtml(t('finance.center.colPayableNo'))}</th>
          <th>${escapeHtml(t('finance.center.colDirection'))}</th>
          <th>${escapeHtml(t('finance.center.colCounterparty'))}</th>
          <th>${escapeHtml(t('finance.center.colBusinessDate'))}</th>
          <th class="num">${escapeHtml(t('finance.center.colAmount'))}</th>
          <th class="num">${escapeHtml(t('finance.center.colPaidAmount'))}</th>
          <th>${escapeHtml(t('finance.center.colStatus'))}</th>
        </tr>
      </thead>
      <tbody>${rowsHtml || `<tr><td colspan="7">${escapeHtml(t('finance.center.printNoRows'))}</td></tr>`}</tbody>
    </table>
    <div class="sign-grid">
      <div class="sign-item">${escapeHtml(t('finance.center.signAccountant'))}</div>
      <div class="sign-item">${escapeHtml(t('finance.center.signFinanceLead'))}</div>
      <div class="sign-item">${escapeHtml(t('finance.center.signPlantDirector'))}</div>
      <div class="sign-item">${escapeHtml(t('finance.center.signGroupAudit'))}</div>
    </div>
  `;
  printHtmlVoucher(`${t('finance.center.printFilePrefix')}-${businessDate()}`, html);
}

export function FinanceOverviewPage(): ReactElement {
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const subjectId = params.get('subjectId') ?? '';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchText, setSearchText] = useState('');

  const { can: canManageFinance } = useCan({
    resource: { type: 'settings', id: 'finance' },
    action: 'manage',
  });
  const { can: canAccessReceivables } = useCan({
    resource: { type: 'page', id: 'sales-receivables' },
    action: 'access',
  });
  const { can: canAccessWeighbills } = useCan({
    resource: { type: 'page', id: 'production-weighbills' },
    action: 'access',
  });

  const summaryQuery = useQuery({
    retry: false,
    queryKey: ['finance-summary', subjectId, dateFrom, dateTo],
    queryFn: ({ signal }) =>
      api.request<{ data: FinanceSummary }>({
        path: 'finance/summary',
        query: {
          ...(subjectId ? { subjectId } : {}),
          ...(dateFrom ? { dateFrom } : {}),
          ...(dateTo ? { dateTo } : {}),
        },
        signal,
      }),
  });

  const payablesQuery = useQuery({
    retry: false,
    queryKey: ['finance-payables', subjectId, dateFrom, dateTo, searchText],
    queryFn: ({ signal }) =>
      api.request<{ data: { items: PayableRow[] } }>({
        path: 'finance/payables',
        query: {
          ...(subjectId ? { subjectId } : {}),
          ...(dateFrom ? { dateFrom } : {}),
          ...(dateTo ? { dateTo } : {}),
          ...(searchText.trim() ? { q: searchText.trim() } : {}),
        },
        signal,
      }),
  });

  const periodsQuery = useQuery({
    retry: false,
    queryKey: ['finance-periods', subjectId],
    queryFn: ({ signal }) =>
      api.request<{ data: { items: PeriodRow[] } }>({
        path: 'finance/periods',
        query: subjectId ? { subjectId } : {},
        signal,
      }),
  });

  const [auditOpen, setAuditOpen] = useState(false);
  const [costingOpen, setCostingOpen] = useState(false);
  const [voucherOpen, setVoucherOpen] = useState(false);
  const auditQuery = useQuery({
    retry: false,
    enabled: auditOpen,
    queryKey: ['finance-audit-logs', subjectId],
    queryFn: ({ signal }) =>
      api.request<{ data: { items: AuditLogRow[] } }>({
        path: 'finance/audit-logs',
        query: {
          ...(subjectId ? { subjectId } : {}),
          limit: '50',
        },
        signal,
      }),
  });

  const [createOpen, setCreateOpen] = useState(false);
  const [settleRow, setSettleRow] = useState<PayableRow | null>(null);
  const [reverseRow, setReverseRow] = useState<PayableRow | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseDate, setReverseDate] = useState(() => businessDate());
  const [periodOpen, setPeriodOpen] = useState(false);
  const [targetPeriod, setTargetPeriod] = useState(() =>
    businessDate().slice(0, 7),
  );
  const [periodReason, setPeriodReason] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importCsvText, setImportCsvText] = useState('');
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  const [form, setForm] = useState<{
    counterpartyName: string;
    direction: 'payable' | 'receivable';
    businessDate: string;
    dueDate: string;
    amount: string;
    taxRate: string;
    invoiceNo: string;
    notes: string;
  }>(() => ({
    counterpartyName: '',
    direction: 'payable',
    businessDate: businessDate(),
    dueDate: '',
    amount: '',
    taxRate: '0',
    invoiceNo: '',
    notes: '',
  }));
  const [settleForm, setSettleForm] = useState({
    amount: '',
    invoiceNo: '',
    notes: '',
  });

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['finance-payables'] });
    void queryClient.invalidateQueries({ queryKey: ['finance-summary'] });
    void queryClient.invalidateQueries({ queryKey: ['finance-periods'] });
    void queryClient.invalidateQueries({ queryKey: ['finance-audit-logs'] });
  };

  const syncPo = useMutation({
    mutationFn: () =>
      api.request<{ data: { created: number; skippedClosedPeriod?: number } }>({
        path: 'finance/payables/sync-po',
        method: 'POST',
        json: { subjectId },
      }),
    onSuccess: (res) => {
      refreshAll();
      const skipped = res.data.skippedClosedPeriod ?? 0;
      toaster.show({
        type: 'success',
        title:
          res.data.created > 0
            ? skipped > 0
              ? t('finance.center.syncPoCreatedSkipped', {
                  created: res.data.created,
                  skipped,
                })
              : t('finance.center.syncPoCreated', { created: res.data.created })
            : skipped > 0
              ? t('finance.center.syncPoOnlySkipped', { skipped })
              : t('finance.center.syncPoEmpty'),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('finance.center.syncPoFailed'),
      });
    },
  });

  const createPayable = useMutation({
    mutationFn: () =>
      api.request<{ data: PayableRow }>({
        path: 'finance/payables',
        method: 'POST',
        json: {
          subjectId,
          sourceType: 'manual',
          counterpartyName: form.counterpartyName.trim(),
          direction: form.direction,
          businessDate: form.businessDate,
          dueDate: form.dueDate || null,
          amount: Number(form.amount),
          taxRate: Number(form.taxRate) || 0,
          invoiceNo: form.invoiceNo.trim() || null,
          notes: form.notes.trim() || null,
        },
      }),
    onSuccess: (res) => {
      setCreateOpen(false);
      refreshAll();
      toaster.show({
        type: 'success',
        title: t('finance.center.createdToast', { no: res.data.payableNo }),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('finance.center.createFailedToast'),
      });
    },
  });

  const settle = useMutation({
    mutationFn: () => {
      if (!settleRow) throw new Error(t('finance.center.noRowSelected'));
      return api.request<{ data: PayableRow }>({
        path: `finance/payables/${settleRow.id}/settle`,
        method: 'POST',
        json: {
          amount: Number(settleForm.amount),
          invoiceNo: settleForm.invoiceNo.trim() || null,
          notes: settleForm.notes.trim() || null,
        },
      });
    },
    onSuccess: () => {
      setSettleRow(null);
      refreshAll();
      toaster.show({
        type: 'success',
        title: t('finance.center.settledToast'),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('finance.center.settleFailedToast'),
      });
    },
  });

  const reverseMutation = useMutation({
    mutationFn: () => {
      if (!reverseRow) throw new Error(t('finance.center.noRowSelected'));
      return api.request<{
        data: { original: PayableRow; reversal: PayableRow | null };
      }>({
        path: `finance/payables/${reverseRow.id}/reverse`,
        method: 'POST',
        json: {
          reason: reverseReason.trim(),
          reversalDate: reverseDate,
        },
      });
    },
    onSuccess: (res) => {
      setReverseRow(null);
      setReverseReason('');
      refreshAll();
      toaster.show({
        type: 'success',
        title: res.data.reversal
          ? t('finance.center.reversedToast', {
              no: res.data.reversal.payableNo,
            })
          : t('finance.center.voidedToast'),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('finance.center.reverseFailedToast'),
      });
    },
  });

  const closePeriod = useMutation({
    mutationFn: () =>
      api.request({
        path: 'finance/periods/close',
        method: 'POST',
        json: {
          subjectId,
          period: targetPeriod,
          reason: periodReason.trim() || t('finance.center.defaultCloseReason'),
        },
      }),
    onSuccess: () => {
      setPeriodReason('');
      refreshAll();
      toaster.show({
        type: 'success',
        title: t('finance.center.periodClosedToast', { period: targetPeriod }),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('finance.center.periodCloseFailed'),
      });
    },
  });

  const reopenPeriod = useMutation({
    mutationFn: (period: string) =>
      api.request({
        path: 'finance/periods/reopen',
        method: 'POST',
        json: {
          subjectId,
          period,
          reason:
            periodReason.trim() || t('finance.center.defaultReopenReason'),
        },
      }),
    onSuccess: (_res, period) => {
      setPeriodReason('');
      refreshAll();
      toaster.show({
        type: 'success',
        title: t('finance.center.periodReopenedToast', { period }),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('finance.center.periodReopenFailed'),
      });
    },
  });

  const importMutation = useMutation({
    mutationFn: () => {
      const records = parseCsvRecords(importCsvText);
      if (records.length < 2) {
        throw new Error(t('finance.center.csvMinRowsError'));
      }
      const rows = records.slice(1).map((cols) => ({
        counterpartyName: cols[0] ?? '',
        direction:
          cols[1] === 'receivable' || cols[1] === '处置费应收'
            ? ('receivable' as const)
            : ('payable' as const),
        businessDate: cols[2] ?? '',
        dueDate: cols[3] || null,
        amount: Number(cols[4] ?? 0),
        taxRate: Number(cols[5] ?? 0),
        invoiceNo: cols[6] || null,
        notes: cols[7] || null,
      }));
      return api.request<{ data: ImportResult }>({
        path: 'finance/payables/import',
        method: 'POST',
        json: { subjectId, rows },
      });
    },
    onSuccess: (res) => {
      setImportResult(res.data);
      refreshAll();
      toaster.show({
        type: res.data.failed > 0 ? 'warning' : 'success',
        title: t('finance.center.importDoneToast', {
          imported: res.data.imported,
          failed: res.data.failed,
        }),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('finance.center.importFailedToast'),
      });
    },
  });

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (
      !subjectId ||
      !form.counterpartyName.trim() ||
      !(Number(form.amount) > 0)
    ) {
      toaster.show({
        type: 'warning',
        title: t('finance.center.createValidationWarn'),
      });
      return;
    }
    createPayable.mutate();
  };

  const handleSettle = (e: FormEvent) => {
    e.preventDefault();
    if (!(Number(settleForm.amount) > 0)) {
      toaster.show({
        type: 'warning',
        title: t('finance.center.settleValidationWarn'),
      });
      return;
    }
    settle.mutate();
  };

  const handleReverseSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (reverseReason.trim().length < 2) {
      toaster.show({
        type: 'warning',
        title: t('finance.center.reverseReasonWarn'),
      });
      return;
    }
    reverseMutation.mutate();
  };

  const handleCsvUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportCsvText(typeof reader.result === 'string' ? reader.result : '');
      setImportResult(null);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const s = summaryQuery.data?.data;
  const items = payablesQuery.data?.data.items ?? [];
  const closedPeriods = (periodsQuery.data?.data.items ?? []).filter(
    (p) => p.status === 'closed',
  );
  const companyQuery = subjectId ? `?subjectId=${encodeURIComponent(subjectId)}` : '';
  const hasFilters = Boolean(dateFrom || dateTo || searchText.trim());

  const handleExportPayablesCsv = () => {
    const csv = buildExcelCsv(items, [
      { key: 'payableNo', label: t('finance.center.colPayableNo') },
      {
        key: 'direction',
        label: t('finance.center.colDirection'),
        value: (r) =>
          r.direction === 'receivable'
            ? t('finance.center.dirReceivable')
            : t('finance.center.dirPayableLong'),
      },
      {
        key: 'sourceType',
        label: t('finance.center.colSource'),
        value: (r) => t(`finance.center.source.${r.sourceType}`),
      },
      { key: 'counterpartyName', label: t('finance.center.colCounterparty') },
      { key: 'businessDate', label: t('finance.center.colBusinessDate') },
      { key: 'amount', label: t('finance.center.colAmount') },
      { key: 'taxRate', label: t('finance.center.colTaxRate') },
      { key: 'taxAmount', label: t('finance.center.colTaxAmount') },
      { key: 'paidAmount', label: t('finance.center.colPaidAmount') },
      { key: 'invoiceNo', label: t('finance.center.colInvoiceNo') },
      {
        key: 'status',
        label: t('finance.center.colStatus'),
        value: (r) => t(`finance.center.status.${r.status}`),
      },
      { key: 'notes', label: t('finance.center.colNotes') },
    ]);
    downloadCsvFile(
      `${t('finance.center.exportFilePrefix')}-${businessDate()}.csv`,
      csv,
    );
  };

  const handleDownloadTemplate = () => {
    const template = buildExcelCsv(
      [
        {
          counterpartyName: t('finance.center.templateCounterparty'),
          direction: 'payable',
          businessDate: businessDate(),
          dueDate: '',
          amount: '15000.00',
          taxRate: '13',
          invoiceNo: 'FP-20261201-01',
          notes: t('finance.center.templateNote'),
        },
      ],
      [
        { key: 'counterpartyName', label: t('finance.center.colCounterparty') },
        {
          key: 'direction',
          label: `${t('finance.center.colDirection')}(payable/receivable)`,
        },
        {
          key: 'businessDate',
          label: `${t('finance.center.colBusinessDate')}(YYYY-MM-DD)`,
        },
        { key: 'dueDate', label: t('finance.center.templateDueDate') },
        { key: 'amount', label: t('finance.center.colAmount') },
        { key: 'taxRate', label: t('finance.center.colTaxRate') },
        { key: 'invoiceNo', label: t('finance.center.colInvoiceNo') },
        { key: 'notes', label: t('finance.center.colNotes') },
      ],
    );
    downloadCsvFile(`${t('finance.center.templateFilename')}.csv`, template);
  };

  return (
    <PageContainer>
      <PageHeader
        title={t('finance.center.title')}
        description={t('finance.center.description')}
        actions={
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              variant='outline'
              size='icon'
              aria-label={t('finance.center.refresh')}
              onClick={refreshAll}
            >
              <RefreshCw className='size-4' />
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger
                className={buttonVariants({ variant: 'outline' })}
              >
                <Download className='size-4' />
                {t('finance.center.dataAndPrintMenu')}
                <ChevronDown className='size-3.5 text-muted-foreground' />
              </DropdownMenuTrigger>
              <DropdownMenuContent align='end' className='w-auto min-w-44'>
                {canManageFinance && subjectId ? (
                  <DropdownMenuItem
                    onClick={() => {
                      setImportResult(null);
                      setImportOpen(true);
                    }}
                  >
                    <Upload className='size-4' />
                    {t('finance.center.importOpening')}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem
                  disabled={items.length === 0}
                  onClick={handleExportPayablesCsv}
                >
                  <Download className='size-4' />
                  {t('finance.center.exportExcel')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    printFinanceStatement(
                      t,
                      i18n.language,
                      s,
                      items,
                      dateFrom,
                      dateTo,
                    )
                  }
                >
                  <Printer className='size-4' />
                  {t('finance.center.printStatement')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu>
              <DropdownMenuTrigger
                className={buttonVariants({ variant: 'outline' })}
              >
                <Calculator className='size-4' />
                {t('finance.center.accountingMenu')}
                {closedPeriods.length > 0
                  ? ` (${closedPeriods.length})`
                  : ''}
                <ChevronDown className='size-3.5 text-muted-foreground' />
              </DropdownMenuTrigger>
              <DropdownMenuContent align='end' className='w-auto min-w-52'>
                {subjectId ? (
                  <DropdownMenuItem onClick={() => setCostingOpen(true)}>
                    <Calculator className='size-4' />
                    {t('finance.center.movingAverageCost')}
                  </DropdownMenuItem>
                ) : null}
                {subjectId ? (
                  <DropdownMenuItem onClick={() => setVoucherOpen(true)}>
                    <FileSpreadsheet className='size-4' />
                    {t('finance.center.vouchersAndErp')}
                  </DropdownMenuItem>
                ) : null}
                {canManageFinance && subjectId ? (
                  <DropdownMenuItem onClick={() => setPeriodOpen(true)}>
                    <Lock className='size-4' />
                    {t('finance.center.periodLock')}
                    {closedPeriods.length > 0
                      ? ` (${closedPeriods.length})`
                      : ''}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setAuditOpen(true)}>
                  <History className='size-4' />
                  {t('finance.center.auditLogs')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {canManageFinance && subjectId ? (
              <Button
                variant='outline'
                disabled={syncPo.isPending}
                onClick={() => syncPo.mutate()}
              >
                {t('finance.center.syncPo')}
              </Button>
            ) : null}
            {canManageFinance ? (
              <Button
                disabled={!subjectId}
                onClick={() => setCreateOpen(true)}
              >
                <Plus className='size-4' />
                {t('finance.center.newSettlement')}
              </Button>
            ) : null}
          </div>
        }
      />

      <ReadOnlyNotice canManage={canManageFinance} canApprove={false} />

      <div className='flex flex-wrap items-end justify-between gap-3 rounded-lg border bg-card p-3'>
        <div className='flex flex-wrap items-end gap-3'>
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>
              {t('finance.center.dateFrom')}
            </span>
            <Input
              type='date'
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className='h-8 w-36'
            />
          </label>
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>
              {t('finance.center.dateTo')}
            </span>
            <Input
              type='date'
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className='h-8 w-36'
            />
          </label>
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>
              {t('finance.center.searchLabel')}
            </span>
            <Input
              placeholder={t('finance.center.searchPlaceholder')}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              className='h-8 w-52'
            />
          </label>
          {hasFilters ? (
            <Button
              size='sm'
              variant='ghost'
              onClick={() => {
                setDateFrom('');
                setDateTo('');
                setSearchText('');
              }}
            >
              {t('finance.center.resetFilters')}
            </Button>
          ) : null}
        </div>
        {closedPeriods.length > 0 ? (
          <div className='flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground'>
            <Lock className='size-3.5 text-(--status-warning)' />
            <span>{t('finance.center.lockedPeriodsLabel')}</span>
            {closedPeriods.slice(0, 4).map((p) => (
              <StatusBadge
                key={p.id}
                tone='warning'
                size='sm'
                className='font-mono'
              >
                {p.period}
              </StatusBadge>
            ))}
          </div>
        ) : null}
      </div>

      {summaryQuery.error ? (
        <Alert variant='destructive'>
          <AlertDescription className='flex items-center justify-between gap-3'>
            <span>
              {summaryQuery.error instanceof Error
                ? summaryQuery.error.message
                : t('finance.center.loadFailed')}
            </span>
            <Button
              size='sm'
              variant='outline'
              onClick={() => void summaryQuery.refetch()}
            >
              {t('finance.center.retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-4'>
        <Card>
          <CardHeader className='flex flex-row items-center justify-between pb-2'>
            <CardDescription>{t('finance.center.kpiUnitMargin')}</CardDescription>
            <TrendingUp className='size-4 text-primary' />
          </CardHeader>
          <CardContent>
            <div className='text-2xl font-semibold tabular-nums'>
              ¥{(s?.unitMargin ?? 0).toLocaleString()} /{' '}
              {t('finance.center.tonUnit')}
            </div>
            <p className='mt-1 text-xs text-muted-foreground'>
              {t('finance.center.kpiUnitMarginSub', {
                rev: s?.unitRevenue ?? 0,
                cost: s?.unitCost ?? 0,
              })}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className='flex flex-row items-center justify-between pb-2'>
            <CardDescription>{t('finance.center.kpiTotalRevenue')}</CardDescription>
            <Coins className='size-4 text-primary' />
          </CardHeader>
          <CardContent>
            <div className='text-2xl font-semibold tabular-nums'>
              ¥{(s?.totalRevenue ?? 0).toLocaleString()}
            </div>
            <p className='mt-1 text-xs text-muted-foreground'>
              {t('finance.center.kpiTotalRevenueSub', {
                disposal: (s?.disposalFeeRevenue ?? 0).toLocaleString(),
                sales: (s?.salesOrderAmount ?? 0).toLocaleString(),
              })}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className='flex flex-row items-center justify-between pb-2'>
            <CardDescription>
              {t('finance.center.kpiPayableOutstanding')}
            </CardDescription>
            <Wallet className='size-4 text-primary' />
          </CardHeader>
          <CardContent>
            <div className='text-2xl font-semibold tabular-nums'>
              ¥{(s?.payableOutstanding ?? 0).toLocaleString()}
            </div>
            <p className='mt-1 text-xs text-muted-foreground'>
              {t('finance.center.kpiPayableSub', {
                total: (s?.payableTotal ?? 0).toLocaleString(),
                paid: (s?.payablePaid ?? 0).toLocaleString(),
              })}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className='flex flex-row items-center justify-between pb-2'>
            <CardDescription>{t('finance.center.kpiProcessed')}</CardDescription>
            <Scale className='size-4 text-primary' />
          </CardHeader>
          <CardContent>
            <div className='text-2xl font-semibold tabular-nums'>
              {(s?.processedTons ?? 0).toLocaleString()}{' '}
              {t('finance.center.tonUnit')}
            </div>
            <p className='mt-1 text-xs text-muted-foreground'>
              {t('finance.center.kpiProcessedSub', {
                net: (s?.intakeNetTons ?? 0).toLocaleString(),
                dry: (s?.intakeDryTons ?? 0).toLocaleString(),
              })}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className='grid gap-4 md:grid-cols-2'>
        <Card>
          <CardHeader className='flex flex-row items-center justify-between gap-3'>
            <div>
              <CardTitle className='text-base'>
                {t('finance.center.salesReceivablesCard')}
              </CardTitle>
              <CardDescription>
                {t('finance.center.salesReceivablesDesc', {
                  total: (s?.salesReceivableTotal ?? 0).toLocaleString(),
                  paid: (s?.salesReceivablePaid ?? 0).toLocaleString(),
                  outstanding: (
                    s?.salesReceivableOutstanding ?? 0
                  ).toLocaleString(),
                })}
              </CardDescription>
            </div>
            {canAccessReceivables ? (
              <Button
                variant='outline'
                size='sm'
                nativeButton={false}
                render={
                  <Link to={`/functions/sales/receivables${companyQuery}`} />
                }
              >
                {t('finance.center.openReceivables')}
                <ArrowUpRight className='size-3.5' />
              </Button>
            ) : null}
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className='flex flex-row items-center justify-between gap-3'>
            <div>
              <CardTitle className='text-base'>
                {t('finance.center.weighbillsCard')}
              </CardTitle>
              <CardDescription>
                {t('finance.center.weighbillsDesc', {
                  count: s?.weighbillCount ?? 0,
                })}
              </CardDescription>
            </div>
            {canAccessWeighbills ? (
              <Button
                variant='outline'
                size='sm'
                nativeButton={false}
                render={
                  <Link
                    to={`/functions/production/weighbills${companyQuery}`}
                  />
                }
              >
                {t('finance.center.openWeighbills')}
                <ArrowUpRight className='size-3.5' />
              </Button>
            ) : null}
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-base'>
            <ReceiptText className='size-4 text-primary' />
            {t('finance.center.ledgerTitle')}
          </CardTitle>
          <CardDescription>
            {t('finance.center.ledgerDescription')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {payablesQuery.error ? (
            <Alert variant='destructive'>
              <AlertDescription className='flex items-center justify-between gap-3'>
                <span>
                  {payablesQuery.error instanceof Error
                    ? payablesQuery.error.message
                    : t('finance.center.loadFailed')}
                </span>
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => void payablesQuery.refetch()}
                >
                  {t('finance.center.retry')}
                </Button>
              </AlertDescription>
            </Alert>
          ) : payablesQuery.isLoading ? (
            <div className='flex min-h-40 items-center justify-center rounded-lg border'>
              <Spinner />
            </div>
          ) : (
            <div className='overflow-x-auto rounded-lg border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className='whitespace-nowrap'>
                      {t('finance.center.colPayableNo')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap'>
                      {t('finance.center.colDirection')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap'>
                      {t('finance.center.colSource')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap'>
                      {t('finance.center.colCounterparty')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap'>
                      {t('finance.center.colBusinessDate')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap text-right'>
                      {t('finance.center.colAmount')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap text-right'>
                      {t('finance.center.colTaxAmount')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap text-right'>
                      {t('finance.center.colPaidAmount')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap'>
                      {t('finance.center.colInvoiceNo')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap'>
                      {t('finance.center.colStatus')}
                    </TableHead>
                    <TableHead className='sticky right-0 whitespace-nowrap bg-card text-right'>
                      {t('finance.center.colActions')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={11}
                        className='py-10 text-center text-sm text-muted-foreground'
                      >
                        {hasFilters
                          ? t('finance.center.noResults')
                          : canManageFinance
                            ? t('finance.center.emptyManage')
                            : t('finance.center.emptyReadOnly')}
                      </TableCell>
                    </TableRow>
                  ) : (
                    items.map((row) => {
                      const remaining = Math.max(
                        0,
                        Math.round(
                          (Number(row.amount) - Number(row.paidAmount)) * 100,
                        ) / 100,
                      );
                      const isClosed =
                        row.status === 'void' || row.status === 'reversed';
                      const isReversalVoucher = Boolean(row.reversedFromId);
                      return (
                        <TableRow
                          key={row.id}
                          className={isClosed ? 'opacity-60' : undefined}
                        >
                          <TableCell className='whitespace-nowrap font-mono text-xs'>
                            {row.payableNo}
                          </TableCell>
                          <TableCell className='whitespace-nowrap'>
                            <StatusBadge
                              tone={
                                row.direction === 'receivable'
                                  ? 'info'
                                  : 'neutral'
                              }
                              size='sm'
                            >
                              {row.direction === 'receivable'
                                ? t('finance.center.dirReceivable')
                                : t('finance.center.dirPayable')}
                            </StatusBadge>
                          </TableCell>
                          <TableCell className='whitespace-nowrap text-xs text-muted-foreground'>
                            {isReversalVoucher
                              ? t('finance.center.reversalVoucher')
                              : t(`finance.center.source.${row.sourceType}`)}
                          </TableCell>
                          <TableCell
                            className='max-w-[160px] truncate'
                            title={row.counterpartyName}
                          >
                            {row.counterpartyName}
                          </TableCell>
                          <TableCell className='whitespace-nowrap'>
                            {row.businessDate}
                          </TableCell>
                          <TableCell className='whitespace-nowrap text-right tabular-nums'>
                            ¥{Number(row.amount).toLocaleString()}
                          </TableCell>
                          <TableCell className='whitespace-nowrap text-right text-xs text-muted-foreground tabular-nums'>
                            ¥{Number(row.taxAmount ?? 0).toLocaleString()}
                          </TableCell>
                          <TableCell className='whitespace-nowrap text-right tabular-nums'>
                            ¥{Number(row.paidAmount).toLocaleString()}
                          </TableCell>
                          <TableCell className='max-w-[120px] truncate font-mono text-xs'>
                            {row.invoiceNo || '—'}
                          </TableCell>
                          <TableCell className='whitespace-nowrap'>
                            <StatusBadge
                              tone={settlementTone(row.status)}
                              size='sm'
                            >
                              {t(`finance.center.status.${row.status}`)}
                            </StatusBadge>
                          </TableCell>
                          <TableCell className='sticky right-0 whitespace-nowrap bg-card text-right'>
                            <div className='inline-flex items-center gap-1'>
                              {row.status !== 'paid' && !isClosed ? (
                                canManageFinance ? (
                                  <Button
                                    size='sm'
                                    variant='outline'
                                    onClick={() => {
                                      setSettleRow(row);
                                      setSettleForm({
                                        amount: String(remaining),
                                        invoiceNo: row.invoiceNo ?? '',
                                        notes: '',
                                      });
                                    }}
                                  >
                                    <CheckCircle2 className='size-3.5' />
                                    {t('finance.center.actionSettle')}
                                  </Button>
                                ) : (
                                  <span className='text-xs text-muted-foreground'>
                                    {t('finance.center.pendingSettle')}
                                  </span>
                                )
                              ) : null}
                              {canManageFinance &&
                              !isClosed &&
                              !isReversalVoucher ? (
                                <Button
                                  size='sm'
                                  variant='ghost'
                                  className='text-destructive hover:text-destructive'
                                  onClick={() => {
                                    setReverseRow(row);
                                    setReverseReason('');
                                    setReverseDate(businessDate());
                                  }}
                                >
                                  <RotateCcw className='size-3.5' />
                                  {Number(row.paidAmount) > 0
                                    ? t('finance.center.actionReverse')
                                    : t('finance.center.actionVoid')}
                                </Button>
                              ) : null}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create payable dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>{t('finance.center.createDialogTitle')}</DialogTitle>
            <DialogDescription>
              {t('finance.center.createDialogDesc')}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className='grid gap-3 sm:grid-cols-2'>
            <label className='grid gap-1 text-sm sm:col-span-2'>
              <span className='text-muted-foreground'>
                {t('finance.center.fieldCounterparty')}
              </span>
              <Input
                value={form.counterpartyName}
                onChange={(e) =>
                  setForm({ ...form, counterpartyName: e.target.value })
                }
                placeholder={t('finance.center.counterpartyPlaceholder')}
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('finance.center.fieldDirection')}
              </span>
              <select
                className={nativeSelectClass}
                value={form.direction}
                onChange={(e) =>
                  setForm({
                    ...form,
                    direction: e.target.value as 'payable' | 'receivable',
                  })
                }
              >
                <option value='payable'>
                  {t('finance.center.dirPayableLong')}
                </option>
                <option value='receivable'>
                  {t('finance.center.dirReceivableLong')}
                </option>
              </select>
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('finance.center.fieldTaxIncludedAmount')}
              </span>
              <Input
                type='number'
                step='0.01'
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('finance.center.fieldTaxRate')}
              </span>
              <Input
                type='number'
                step='0.1'
                min='0'
                max='50'
                value={form.taxRate}
                onChange={(e) => setForm({ ...form, taxRate: e.target.value })}
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('finance.center.colBusinessDate')}
              </span>
              <Input
                type='date'
                value={form.businessDate}
                onChange={(e) =>
                  setForm({ ...form, businessDate: e.target.value })
                }
              />
            </label>
            <label className='grid gap-1 text-sm sm:col-span-2'>
              <span className='text-muted-foreground'>
                {t('finance.center.colInvoiceNo')}
              </span>
              <Input
                value={form.invoiceNo}
                onChange={(e) =>
                  setForm({ ...form, invoiceNo: e.target.value })
                }
                placeholder={t('finance.center.optionalPlaceholder')}
              />
            </label>
            <DialogFooter className='sm:col-span-2'>
              <Button
                type='button'
                variant='outline'
                onClick={() => setCreateOpen(false)}
              >
                {t('finance.center.cancel')}
              </Button>
              <Button type='submit' disabled={createPayable.isPending}>
                {t('finance.center.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Settle dialog */}
      <Dialog
        open={Boolean(settleRow)}
        onOpenChange={(o) => !o && setSettleRow(null)}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>
              {t('finance.center.settleDialogTitle', {
                no: settleRow?.payableNo ?? '',
              })}
            </DialogTitle>
            <DialogDescription>
              {settleRow?.counterpartyName}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSettle} className='grid gap-3'>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('finance.center.fieldSettleAmount')}
              </span>
              <Input
                type='number'
                step='0.01'
                value={settleForm.amount}
                onChange={(e) =>
                  setSettleForm({ ...settleForm, amount: e.target.value })
                }
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('finance.center.colInvoiceNo')}
              </span>
              <Input
                value={settleForm.invoiceNo}
                onChange={(e) =>
                  setSettleForm({ ...settleForm, invoiceNo: e.target.value })
                }
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('finance.center.colNotes')}
              </span>
              <Input
                value={settleForm.notes}
                onChange={(e) =>
                  setSettleForm({ ...settleForm, notes: e.target.value })
                }
                placeholder={t('finance.center.settleNotePlaceholder')}
              />
            </label>
            <DialogFooter>
              <Button
                type='button'
                variant='outline'
                onClick={() => setSettleRow(null)}
              >
                {t('finance.center.cancel')}
              </Button>
              <Button type='submit' disabled={settle.isPending}>
                {t('finance.center.confirmSettle')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reverse / Void dialog */}
      <Dialog
        open={Boolean(reverseRow)}
        onOpenChange={(o) => !o && setReverseRow(null)}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>
              {Number(reverseRow?.paidAmount ?? 0) > 0
                ? t('finance.center.reverseDialogTitle', {
                    no: reverseRow?.payableNo ?? '',
                  })
                : t('finance.center.voidDialogTitle', {
                    no: reverseRow?.payableNo ?? '',
                  })}
            </DialogTitle>
            <DialogDescription>
              {Number(reverseRow?.paidAmount ?? 0) > 0
                ? t('finance.center.reverseDialogDesc')
                : t('finance.center.voidDialogDesc')}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleReverseSubmit} className='grid gap-3'>
            {Number(reverseRow?.paidAmount ?? 0) > 0 ? (
              <label className='grid gap-1 text-sm'>
                <span className='text-muted-foreground'>
                  {t('finance.center.fieldReversalDate')}
                </span>
                <Input
                  type='date'
                  value={reverseDate}
                  onChange={(e) => setReverseDate(e.target.value)}
                  required
                />
              </label>
            ) : null}
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('finance.center.fieldReason')}
              </span>
              <Input
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder={t('finance.center.reasonPlaceholder')}
                required
              />
            </label>
            <DialogFooter>
              <Button
                type='button'
                variant='outline'
                onClick={() => setReverseRow(null)}
              >
                {t('finance.center.cancel')}
              </Button>
              <Button
                type='submit'
                variant='destructive'
                disabled={reverseMutation.isPending}
              >
                {reverseMutation.isPending
                  ? t('finance.center.processing')
                  : t('finance.center.confirmSubmit')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Period Lock management dialog */}
      <Dialog open={periodOpen} onOpenChange={setPeriodOpen}>
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>{t('finance.center.periodDialogTitle')}</DialogTitle>
            <DialogDescription>
              {t('finance.center.periodDialogDesc')}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-4'>
            <div className='grid gap-2 rounded-md border p-3 sm:grid-cols-2'>
              <label className='grid gap-1 text-xs'>
                <span className='text-muted-foreground'>
                  {t('finance.center.targetPeriodLabel')}
                </span>
                <Input
                  type='month'
                  value={targetPeriod}
                  onChange={(e) => setTargetPeriod(e.target.value)}
                />
              </label>
              <label className='grid gap-1 text-xs'>
                <span className='text-muted-foreground'>
                  {t('finance.center.periodReasonLabel')}
                </span>
                <Input
                  placeholder={t('finance.center.periodReasonPlaceholder')}
                  value={periodReason}
                  onChange={(e) => setPeriodReason(e.target.value)}
                />
              </label>
              <div className='sm:col-span-2'>
                <Button
                  size='sm'
                  disabled={closePeriod.isPending || !targetPeriod}
                  onClick={() => closePeriod.mutate()}
                >
                  <Lock className='size-3.5' />
                  {t('finance.center.lockPeriodBtn', { period: targetPeriod })}
                </Button>
              </div>
            </div>

            <div className='max-h-56 overflow-y-auto rounded-md border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('finance.center.colPeriod')}</TableHead>
                    <TableHead>{t('finance.center.colStatus')}</TableHead>
                    <TableHead>{t('finance.center.colNotes')}</TableHead>
                    <TableHead className='text-right'>
                      {t('finance.center.colActions')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(periodsQuery.data?.data.items ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={4}
                        className='py-4 text-center text-xs text-muted-foreground'
                      >
                        {t('finance.center.noPeriodRecords')}
                      </TableCell>
                    </TableRow>
                  ) : (
                    (periodsQuery.data?.data.items ?? []).map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className='font-mono text-xs'>
                          {p.period}
                        </TableCell>
                        <TableCell>
                          <StatusBadge
                            tone={p.status === 'closed' ? 'warning' : 'success'}
                            size='sm'
                          >
                            {p.status === 'closed'
                              ? t('finance.center.periodClosed')
                              : t('finance.center.periodOpen')}
                          </StatusBadge>
                        </TableCell>
                        <TableCell className='max-w-[160px] truncate text-xs text-muted-foreground'>
                          {p.reason || '—'}
                        </TableCell>
                        <TableCell className='text-right'>
                          {p.status === 'closed' ? (
                            <Button
                              size='sm'
                              variant='outline'
                              disabled={reopenPeriod.isPending}
                              onClick={() => reopenPeriod.mutate(p.period)}
                            >
                              <Unlock className='size-3.5' />
                              {t('finance.center.reopenBtn')}
                            </Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Immutable Audit Log dialog */}
      <Dialog open={auditOpen} onOpenChange={setAuditOpen}>
        <DialogContent className='sm:max-w-3xl'>
          <DialogHeader>
            <DialogTitle>{t('finance.center.auditDialogTitle')}</DialogTitle>
            <DialogDescription>
              {t('finance.center.auditDialogDesc')}
            </DialogDescription>
          </DialogHeader>
          {auditQuery.isLoading ? (
            <div className='flex min-h-36 items-center justify-center rounded-md border'>
              <Spinner />
            </div>
          ) : (
            <div className='max-h-[380px] overflow-y-auto rounded-md border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('finance.center.colAuditTime')}</TableHead>
                    <TableHead>{t('finance.center.colAuditAction')}</TableHead>
                    <TableHead>{t('finance.center.colAuditEntity')}</TableHead>
                    <TableHead>{t('finance.center.colAuditReason')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(auditQuery.data?.data.items ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={4}
                        className='py-6 text-center text-xs text-muted-foreground'
                      >
                        {t('finance.center.noAuditRecords')}
                      </TableCell>
                    </TableRow>
                  ) : (
                    (auditQuery.data?.data.items ?? []).map((log) => (
                      <TableRow key={log.id}>
                        <TableCell className='whitespace-nowrap font-mono text-xs'>
                          {log.createdAt.slice(0, 19).replace('T', ' ')}
                        </TableCell>
                        <TableCell className='whitespace-nowrap'>
                          <StatusBadge tone='neutral' size='sm'>
                            {t(`finance.center.auditAction.${log.action}`)}
                          </StatusBadge>
                        </TableCell>
                        <TableCell className='whitespace-nowrap font-mono text-xs'>
                          {log.entityNo || log.entityType}
                        </TableCell>
                        <TableCell className='max-w-[260px] truncate text-xs text-muted-foreground'>
                          {log.reason || '—'}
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

      {/* Bulk CSV import dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className='sm:max-w-2xl'>
          <DialogHeader>
            <DialogTitle>{t('finance.center.importDialogTitle')}</DialogTitle>
            <DialogDescription>
              {t('finance.center.importDialogDesc')}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-3'>
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={handleDownloadTemplate}
              >
                <Download className='size-3.5' />
                {t('finance.center.downloadTemplate')}
              </Button>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className='size-3.5' />
                {t('finance.center.chooseCsvFile')}
              </Button>
              <input
                ref={fileInputRef}
                type='file'
                accept='.csv,text/csv'
                className='hidden'
                onChange={handleCsvUpload}
              />
            </div>
            <textarea
              className='min-h-[160px] w-full rounded-md border bg-background p-2.5 font-mono text-xs'
              placeholder={t('finance.center.csvPastePlaceholder')}
              value={importCsvText}
              onChange={(e) => setImportCsvText(e.target.value)}
            />
            {importResult ? (
              <div className='rounded-md border bg-muted/30 p-3 text-xs'>
                <div>
                  {t('finance.center.importResultSummary', {
                    imported: importResult.imported,
                    failed: importResult.failed,
                  })}
                </div>
                {importResult.errors.length > 0 ? (
                  <ul className='mt-2 list-disc space-y-1 pl-4 text-destructive'>
                    {importResult.errors.slice(0, 10).map((err) => (
                      <li key={err.row}>
                        {t('finance.center.importRowError', {
                          row: err.row,
                          message: err.message,
                        })}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
            <DialogFooter>
              <Button
                type='button'
                variant='outline'
                onClick={() => setImportOpen(false)}
              >
                {t('finance.center.close')}
              </Button>
              <Button
                type='button'
                disabled={importMutation.isPending || !importCsvText.trim()}
                onClick={() => importMutation.mutate()}
              >
                {importMutation.isPending
                  ? t('finance.center.importing')
                  : t('finance.center.startImport')}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      <MovingAverageCostDialog
        open={costingOpen}
        onOpenChange={setCostingOpen}
        subjectId={subjectId}
      />

      <VoucherWorkbenchDialog
        open={voucherOpen}
        onOpenChange={setVoucherOpen}
        subjectId={subjectId}
        canManage={canManageFinance}
      />
    </PageContainer>
  );
}

export default FinanceOverviewPage;
