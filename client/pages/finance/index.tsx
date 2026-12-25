import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '#components/ui/collapsible';
import {
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactElement,
} from 'react';
import { Link, useSearchParams } from 'react-router';
import { ApiClientError, useApiClient, useToaster } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useDocumentAccess } from '#hooks/use-document-access';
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
  TrendingDown,
  TrendingUp,
  Unlock,
  Upload,
  Wallet,
} from 'lucide-react';
import {
  MovingAverageCostDialog,
  VoucherWorkbenchDialog,
} from './phase2-dialogs.js';
import { SlagSourcePricesDialog } from '../production/slag-source-prices-dialog.js';
import { FinanceExecutiveAnalytics } from './analytics-charts.js';
import { PurchaseReturnDialog } from './purchase-returns.js';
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
  estimateBaseTons: number;
  pendingPricing: number;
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
  grossAmount?: string;
  returnCredit?: string;
  hasReturn?: boolean;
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
  status: 'open' | 'closed' | 'reopen_pending';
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
  actorName?: string | null;
  reason: string | null;
  createdAt: string;
};

type ImportResult = {
  imported: number;
  failed: number;
  errors: { row: number; message: string }[];
};

const VAT_PRESETS = ['0', '3', '6', '9', '13'] as const;

function addDaysToYmd(ymd: string, days: number): string {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return ymd;
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  return date.toISOString().slice(0, 10);
}

const emptyPayableForm = () => {
  const today = businessDate();
  return {
    counterpartyName: '',
    direction: 'payable' as 'payable' | 'receivable',
    businessDate: today,
    dueDate: addDaysToYmd(today, 30),
    amount: '',
    taxRate: '0',
    invoiceNo: '',
    notes: '',
  };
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
        <td class="num">¥${escapeHtml(r.amount)}${r.returnCredit ? '<br/>' + escapeHtml(t('finance.returns.applied', { gross: r.grossAmount, credit: r.returnCredit })) : ''}</td>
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
          <td class="num">${summary?.estimateBaseTons ? '¥' + escapeHtml(summary.unitRevenue) + ' / ¥' + escapeHtml(summary.unitCost) : '—'}</td>
          <th>${escapeHtml(t('finance.center.printUnitMargin'))}</th>
          <td class="num"><strong>${summary?.estimateBaseTons ? '¥' + escapeHtml(summary.unitMargin) + ' / ' + escapeHtml(tonUnit) : '—'}</strong></td>
        </tr>
        <tr><td colspan="4">${escapeHtml(t('handoff.formula', { tons: summary?.estimateBaseTons ?? 0 }))}</td>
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
  printHtmlVoucher(
    `${t('finance.center.printFilePrefix')}-${businessDate()}`,
    html,
  );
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
  const [directionFilter, setDirectionFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 50;

  const [trendOpen, setTrendOpen] = useState<boolean | null>(null);
  const {
    can: canManageFinance,
    isPending: checkingFinance,
    error: financePermissionError,
  } = useCan({
    resource: { type: 'settings', id: 'finance' },
    action: 'manage',
  });
  const { can: canApproveFinance } = useCan({
    resource: { type: 'settings', id: 'finance' },
    action: 'approve',
  });
  const canViewPurchaseOrder = useDocumentAccess('purchaseOrders');
  const { can: canAccessReceivables } = useCan({
    resource: { type: 'page', id: 'sales-receivables' },
    action: 'access',
  });
  const { can: canAccessWeighbills } = useCan({
    resource: { type: 'page', id: 'production-weighbills' },
    action: 'access',
  });
  const { can: canAccessSuppliers } = useCan({
    resource: { type: 'page', id: 'procurement-suppliers' },
    action: 'access',
  });
  const { can: canAccessCustomers } = useCan({
    resource: { type: 'page', id: 'sales-customers' },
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
    queryKey: [
      'finance-payables',
      subjectId,
      dateFrom,
      dateTo,
      searchText,
      directionFilter,
      statusFilter,
      page,
    ],
    queryFn: ({ signal }) =>
      api.request<{
        data: { items: PayableRow[] };
        meta?: { total: number; page: number; pageSize: number };
      }>({
        path: 'finance/payables',
        query: {
          ...(subjectId ? { subjectId } : {}),
          ...(dateFrom ? { dateFrom } : {}),
          ...(dateTo ? { dateTo } : {}),
          ...(directionFilter ? { direction: directionFilter } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(searchText.trim() ? { q: searchText.trim() } : {}),
          page: String(page),
          pageSize: String(pageSize),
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
  const [returnsOpen, setReturnsOpen] = useState(false);
  const [contractPricesOpen, setContractPricesOpen] = useState(false);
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
  const [detailRow, setDetailRow] = useState<PayableRow | null>(null);
  const [settleRow, setSettleRow] = useState<PayableRow | null>(null);
  const settlingRef = useRef(false);
  const [reverseRow, setReverseRow] = useState<PayableRow | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseDate, setReverseDate] = useState(() => businessDate());
  const [periodOpen, setPeriodOpen] = useState(false);
  const [targetPeriod, setTargetPeriod] = useState(() =>
    businessDate().slice(0, 7),
  );
  const [periodReason, setPeriodReason] = useState('');
  const [reopenTargetPeriod, setReopenTargetPeriod] = useState<string | null>(
    null,
  );
  const [reopenReason, setReopenReason] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importCsvText, setImportCsvText] = useState('');
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  const [form, setForm] = useState(emptyPayableForm);
  const [settleForm, setSettleForm] = useState(() => ({
    amount: '',
    settledAt: businessDate(),
    invoiceNo: '',
    notes: '',
  }));

  const partnerSuggestionsQuery = useQuery({
    retry: false,
    enabled:
      createOpen &&
      Boolean(subjectId) &&
      (canAccessSuppliers || canAccessCustomers),
    queryKey: [
      'finance-partner-suggestions',
      subjectId,
      canAccessSuppliers,
      canAccessCustomers,
    ],
    queryFn: async ({ signal }) => {
      type PartnerRow = { name?: string; identity?: { name?: string } };
      const extract = (rows: PartnerRow[] | undefined) =>
        (rows ?? [])
          .map((row) => (row.identity?.name ?? row.name ?? '').trim())
          .filter(Boolean);
      const requests: Promise<string[]>[] = [];
      if (canAccessSuppliers) {
        requests.push(
          api
            .request<{ data?: PartnerRow[] }>({
              path: 'procurement/suppliers',
              query: { subjectId, status: 'active', page: 1, pageSize: 100 },
              signal,
            })
            .then((res) => extract(res.data))
            .catch(() => []),
        );
      }
      if (canAccessCustomers) {
        requests.push(
          api
            .request<{ data?: PartnerRow[] }>({
              path: 'sales/customers',
              query: { subjectId, status: 'active', page: 1, pageSize: 100 },
              signal,
            })
            .then((res) => extract(res.data))
            .catch(() => []),
        );
      }
      const lists = await Promise.all(requests);
      return lists.flat();
    },
  });

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['finance-payables'] });
    void queryClient.invalidateQueries({ queryKey: ['finance-summary'] });
    void queryClient.invalidateQueries({ queryKey: ['finance-analytics'] });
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
          err instanceof Error ? err.message : t('finance.center.syncPoFailed'),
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
      setForm(emptyPayableForm());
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
    onSettled: () => {
      settlingRef.current = false;
    },
    mutationFn: () => {
      if (!settleRow) throw new Error(t('finance.center.noRowSelected'));
      return api.request<{ data: PayableRow }>({
        path: `finance/payables/${settleRow.id}/settle`,
        method: 'POST',
        json: {
          amount: Number(settleForm.amount),
          expectedPaidAmount: String(settleRow.paidAmount),
          ...(settleForm.settledAt ? { settledAt: settleForm.settledAt } : {}),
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
      if (err instanceof ApiClientError && err.reason === 'PAYABLE_CHANGED') {
        setSettleRow(null);
        refreshAll();
        toaster.show({
          type: 'warning',
          title: t('finance.center.settleChanged'),
        });
        return;
      }
      toaster.show({
        type: 'error',
        title:
          err instanceof ApiClientError &&
          err.reason === 'RETURN_REVIEW_REQUIRED'
            ? t('finance.returns.reduceFirst')
            : err instanceof Error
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
          err instanceof ApiClientError &&
          err.reason === 'PRODUCTION_POSTING_PENDING'
            ? t('finance.center.productionPostingPending')
            : err instanceof Error
              ? err.message
              : t('finance.center.periodCloseFailed'),
      });
    },
  });

  const reopenPeriod = useMutation({
    mutationFn: (payload: { period: string; reason: string }) =>
      api.request({
        path: 'finance/periods/reopen-request',
        method: 'POST',
        json: {
          subjectId,
          period: payload.period,
          reason: payload.reason,
        },
      }),
    onSuccess: (_res, payload) => {
      setReopenTargetPeriod(null);
      setReopenReason('');
      refreshAll();
      toaster.show({
        type: 'success',
        title: t('finance.center.reopenRequestedToast', {
          period: payload.period,
        }),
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
    // A second submit can arrive before the pending button has re-rendered.
    if (!settleRow || settlingRef.current || settle.isPending) return;
    if (
      !(Number(settleForm.amount) > 0) ||
      !/^\d{1,13}(?:\.\d{1,2})?$/.test(settleForm.amount.trim())
    ) {
      toaster.show({
        type: 'warning',
        title: t('finance.center.settleValidationWarn'),
      });
      return;
    }
    settlingRef.current = true;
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

  const handleReopenSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!reopenTargetPeriod) return;
    const reason = reopenReason.trim();
    if (reason.length < 2) {
      toaster.show({
        type: 'warning',
        title: t('finance.center.reopenReasonWarn'),
      });
      return;
    }
    reopenPeriod.mutate({ period: reopenTargetPeriod, reason });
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
  const items = useMemo(
    () => payablesQuery.data?.data.items ?? [],
    [payablesQuery.data?.data.items],
  );
  const counterpartySuggestions = useMemo(() => {
    const names = new Set<string>();
    for (const row of items) {
      const name = row.counterpartyName.trim();
      if (name) names.add(name);
    }
    for (const name of partnerSuggestionsQuery.data ?? []) {
      if (name) names.add(name);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [items, partnerSuggestionsQuery.data]);
  const todayYmd = businessDate();
  const closedPeriods = (periodsQuery.data?.data.items ?? []).filter(
    (p) => p.status === 'closed' || p.status === 'reopen_pending',
  );
  const selectedLock = closedPeriods.find((p) => p.period === targetPeriod);
  const companyQuery = subjectId
    ? `?subjectId=${encodeURIComponent(subjectId)}`
    : '';
  const hasFilters = Boolean(
    dateFrom || dateTo || searchText.trim() || directionFilter || statusFilter,
  );

  const [exporting, setExporting] = useState(false);

  const fetchAllFilteredPayables = async (): Promise<PayableRow[]> => {
    const all: PayableRow[] = [];
    let currentPage = 1;
    const chunkSize = 500;
    for (;;) {
      const res = await api.request<{
        data: { items: PayableRow[] };
        meta?: { total: number; page: number; pageSize: number };
      }>({
        path: 'finance/payables',
        query: {
          ...(subjectId ? { subjectId } : {}),
          ...(dateFrom ? { dateFrom } : {}),
          ...(dateTo ? { dateTo } : {}),
          ...(searchText.trim() ? { q: searchText.trim() } : {}),
          ...(directionFilter ? { direction: directionFilter } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
          page: currentPage,
          pageSize: chunkSize,
        },
      });
      const batch = res.data.items ?? [];
      all.push(...batch);
      const totalRows = res.meta?.total ?? all.length;
      if (batch.length < chunkSize || all.length >= totalRows) break;
      currentPage += 1;
    }
    return all;
  };

  const handleExportPayablesCsv = async () => {
    setExporting(true);
    try {
      const allRows = await fetchAllFilteredPayables();
      const csv = buildExcelCsv(allRows, [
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
        {
          key: 'grossAmount',
          label: t('finance.returns.original'),
          value: (r) => r.grossAmount ?? r.amount,
        },
        {
          key: 'returnCredit',
          label: t('finance.returns.credit'),
          value: (r) => r.returnCredit ?? '0.00',
        },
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
    } catch (err) {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setExporting(false);
    }
  };

  const handlePrintAllStatement = async () => {
    setExporting(true);
    try {
      const allRows = await fetchAllFilteredPayables();
      printFinanceStatement(t, i18n.language, s, allRows, dateFrom, dateTo);
    } catch (err) {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setExporting(false);
    }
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

  const isTrendOpen =
    trendOpen ??
    (!checkingFinance && !financePermissionError && !canManageFinance);

  return (
    <PageContainer className='performance-board space-y-4'>
      <PageHeader
        title={t('finance.center.title')}
        description={t('finance.center.description')}
        actions={
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              variant='outline'
              size='icon-sm'
              aria-label={t('finance.center.refresh')}
              onClick={refreshAll}
            >
              <RefreshCw className='size-4' />
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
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
                  disabled={items.length === 0 || exporting}
                  onClick={() => void handleExportPayablesCsv()}
                >
                  <Download className='size-4' />
                  {exporting
                    ? t('common.exporting')
                    : t('finance.center.exportExcel')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={exporting}
                  onClick={() => void handlePrintAllStatement()}
                >
                  <Printer className='size-4' />
                  {t('finance.center.printStatement')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu>
              <DropdownMenuTrigger
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                <Calculator className='size-4' />
                {t('finance.center.accountingMenu')}
                {closedPeriods.length > 0 ? ` (${closedPeriods.length})` : ''}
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
                {(canManageFinance || canApproveFinance) && subjectId ? (
                  <DropdownMenuItem onClick={() => setContractPricesOpen(true)}>
                    <FileSpreadsheet className='size-4' />
                    {t('finance.center.contractPricesMenu')}
                  </DropdownMenuItem>
                ) : null}
                {(canManageFinance || canApproveFinance) && subjectId ? (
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

            {canManageFinance ? (
              <Button
                size='sm'
                disabled={!subjectId}
                onClick={() => {
                  setForm((prev) =>
                    prev.dueDate
                      ? prev
                      : {
                          ...prev,
                          dueDate: addDaysToYmd(
                            prev.businessDate || businessDate(),
                            30,
                          ),
                        },
                  );
                  setCreateOpen(true);
                }}
              >
                <Plus className='size-4' />
                {t('finance.center.newSettlement')}
              </Button>
            ) : null}
          </div>
        }
      />

      <ReadOnlyNotice
        canManage={canManageFinance}
        canApprove={canApproveFinance}
      />

      <div className='flex flex-wrap items-end justify-between gap-3 rounded-lg border bg-card p-3'>
        <div className='flex flex-wrap items-end gap-3'>
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>
              {t('finance.center.dateFrom')}
            </span>
            <Input
              type='date'
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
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
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className='h-8 w-36'
            />
          </label>
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>
              {t('finance.center.colDirection')}
            </span>
            <select
              className={`${nativeSelectClass} h-8 w-28`}
              value={directionFilter}
              onChange={(e) => {
                setDirectionFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value=''>{t('finance.center.allDirections')}</option>
              <option value='payable'>{t('finance.center.dirPayable')}</option>
              <option value='receivable'>
                {t('finance.center.dirReceivable')}
              </option>
            </select>
          </label>
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>
              {t('finance.center.colStatus')}
            </span>
            <select
              className={`${nativeSelectClass} h-8 w-28`}
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value=''>{t('finance.center.allStatuses')}</option>
              <option value='open'>{t('finance.center.status.open')}</option>
              <option value='partial'>
                {t('finance.center.status.partial')}
              </option>
              <option value='paid'>{t('finance.center.status.paid')}</option>
              <option value='reversed'>
                {t('finance.center.status.reversed')}
              </option>
              <option value='void'>{t('finance.center.status.void')}</option>
            </select>
          </label>
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>
              {t('finance.center.searchLabel')}
            </span>
            <Input
              placeholder={t('finance.center.searchPlaceholder')}
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value);
                setPage(1);
              }}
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
                setDirectionFilter('');
                setStatusFilter('');
                setPage(1);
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

      {!!s?.pendingPricing && (
        <Alert>
          <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
            {t('handoff.pendingCount', { num: s.pendingPricing })}
            {canAccessWeighbills && (
              <Link
                className='font-medium text-primary underline'
                to={
                  '/functions/production/weighbills' +
                  companyQuery +
                  (companyQuery ? '&' : '?') +
                  'pricingState=pending'
                }
              >
                {t('handoff.goPrice')}
              </Link>
            )}
          </AlertDescription>
        </Alert>
      )}
      <div
        data-metric-strip=''
        className='grid gap-4 sm:grid-cols-2 lg:grid-cols-4'
      >
        <Card>
          <CardHeader className='flex flex-row items-center justify-between pb-2'>
            <CardDescription>
              {t('finance.center.kpiUnitMargin')}
            </CardDescription>
            {(s?.unitMargin ?? 0) < 0 ? (
              <TrendingDown className='size-4 text-destructive' />
            ) : (
              <TrendingUp className='size-4 text-primary' />
            )}
          </CardHeader>
          <CardContent>
            <div
              data-metric-value=''
              className={`text-2xl font-semibold tabular-nums ${(s?.unitMargin ?? 0) < 0 ? 'text-destructive' : ''}`}
            >
              {s?.estimateBaseTons ? (
                <>
                  ¥{s.unitMargin.toLocaleString()}{' '}
                  <small>/ {t('finance.center.tonUnit')}</small>
                </>
              ) : (
                t('handoff.noBase')
              )}
            </div>
            <p className='mt-1 text-xs text-muted-foreground'>
              {t('handoff.formula', { tons: s?.estimateBaseTons ?? 0 })}{' '}
              {!!s?.estimateBaseTons &&
                t('finance.center.kpiUnitMarginSub', {
                  rev: s?.unitRevenue ?? 0,
                  cost: s?.unitCost ?? 0,
                })}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className='flex flex-row items-center justify-between pb-2'>
            <CardDescription>
              {t('finance.center.kpiTotalRevenue')}
            </CardDescription>
            <Coins className='size-4 text-primary' />
          </CardHeader>
          <CardContent>
            <div
              data-metric-value=''
              className='text-2xl font-semibold tabular-nums'
            >
              ¥{(s?.totalRevenue ?? 0).toLocaleString()}
            </div>
            <p className='mt-1 text-xs text-muted-foreground'>
              {t('finance.center.kpiTotalRevenueSub', {
                disposal: (s?.disposalFeeRevenue ?? 0).toLocaleString(),
                sales: (s?.salesReceivableTotal ?? 0).toLocaleString(),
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
            <div
              data-metric-value=''
              className='text-2xl font-semibold tabular-nums'
            >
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
            <CardDescription>
              {t('finance.center.kpiProcessed')}
            </CardDescription>
            <Scale className='size-4 text-primary' />
          </CardHeader>
          <CardContent>
            <div
              data-metric-value=''
              className='text-2xl font-semibold tabular-nums'
            >
              {(s?.processedTons ?? 0).toLocaleString()}{' '}
              <small>{t('finance.center.tonUnit')}</small>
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

      <Collapsible
        open={isTrendOpen}
        onOpenChange={setTrendOpen}
        className='space-y-3'
      >
        <div className='flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2 text-xs'>
          <div className='flex flex-wrap items-center gap-x-4 gap-y-2'>
            <div className='flex flex-wrap items-center gap-2'>
              <span className='font-medium text-foreground'>
                {t('finance.center.salesReceivablesCard')}
              </span>
              <span className='text-muted-foreground tabular-nums'>
                {t('finance.center.salesReceivablesDesc', {
                  total: (s?.salesReceivableTotal ?? 0).toLocaleString(),
                  paid: (s?.salesReceivablePaid ?? 0).toLocaleString(),
                  outstanding: (
                    s?.salesReceivableOutstanding ?? 0
                  ).toLocaleString(),
                })}
              </span>
              {canAccessReceivables ? (
                <Button
                  variant='outline'
                  size='sm'
                  className='h-7 px-2 text-xs'
                  nativeButton={false}
                  render={
                    <Link to={`/functions/sales/receivables${companyQuery}`} />
                  }
                >
                  {t('finance.center.openReceivables')}
                  <ArrowUpRight className='size-3.5' />
                </Button>
              ) : null}
            </div>
            <div className='hidden h-4 w-px bg-border lg:block' />
            <div className='flex flex-wrap items-center gap-2'>
              <span className='font-medium text-foreground'>
                {t('finance.center.weighbillsCard')}
              </span>
              <span className='text-muted-foreground tabular-nums'>
                {t('finance.center.weighbillsDesc', {
                  count: s?.weighbillCount ?? 0,
                })}
              </span>
              {canAccessWeighbills ? (
                <Button
                  variant='outline'
                  size='sm'
                  className='h-7 px-2 text-xs'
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
              {(canManageFinance || canApproveFinance) && subjectId ? (
                <Button
                  variant='outline'
                  size='sm'
                  className='h-7 px-2 text-xs'
                  onClick={() => setContractPricesOpen(true)}
                >
                  <FileSpreadsheet className='size-3.5' />
                  {t('finance.center.contractPricesBtn')}
                </Button>
              ) : null}
            </div>
          </div>
          <CollapsibleTrigger
            render={
              <Button
                variant='ghost'
                size='sm'
                className='h-7 shrink-0 gap-1 px-2 text-xs'
              />
            }
          >
            <TrendingUp className='size-3.5 text-primary' />
            {t('handoff.trend')}
            <ChevronDown
              className={`size-3.5 text-muted-foreground transition-transform ${
                isTrendOpen ? 'rotate-180' : ''
              }`}
            />
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent>
          <FinanceExecutiveAnalytics key={subjectId} subjectId={subjectId} />
        </CollapsibleContent>
      </Collapsible>

      <Card>
        <CardHeader className='flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between'>
          <div className='space-y-1'>
            <CardTitle className='flex items-center gap-2 text-base'>
              <ReceiptText className='size-4 text-primary' />
              {t('finance.center.ledgerTitle')}
            </CardTitle>
            <CardDescription>
              {t('finance.center.ledgerDescription')}
            </CardDescription>
          </div>
          {subjectId ? (
            <div className='flex shrink-0 flex-wrap items-center gap-2'>
              {canManageFinance ? (
                <Button
                  variant='outline'
                  size='sm'
                  disabled={syncPo.isPending}
                  onClick={() => syncPo.mutate()}
                >
                  {t('finance.center.syncPo')}
                </Button>
              ) : null}
              <Button
                variant='outline'
                size='sm'
                onClick={() => setReturnsOpen(true)}
              >
                {t('finance.returns.title')}
              </Button>
            </div>
          ) : null}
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
                      {t('finance.center.colDocDate')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap'>
                      {t('finance.center.colDirSource')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap'>
                      {t('finance.center.colCounterpartyMeta')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap text-right'>
                      {t('finance.center.colAmountTax')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap text-right'>
                      {t('finance.center.colPaidRemaining')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap px-2'>
                      {t('finance.center.colStatus')}
                    </TableHead>
                    <TableHead className='sticky right-0 z-10 whitespace-nowrap bg-card px-2 text-right shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.08)]'>
                      {t('finance.center.colActions')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={7}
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
                      const amountNum = Number(row.amount);
                      const taxNum = Number(row.taxAmount ?? 0);
                      const netNum =
                        Math.round((amountNum - taxNum) * 100) / 100;
                      const paidNum = Number(row.paidAmount);
                      const remaining = Math.max(
                        0,
                        Math.round((amountNum - paidNum) * 100) / 100,
                      );
                      const isClosed =
                        row.status === 'void' || row.status === 'reversed';
                      const isReversalVoucher = Boolean(row.reversedFromId);
                      const isOverdue = Boolean(
                        row.dueDate &&
                        row.dueDate < todayYmd &&
                        row.status !== 'paid' &&
                        !isClosed,
                      );
                      return (
                        <TableRow
                          key={row.id}
                          className={isClosed ? 'opacity-60' : undefined}
                        >
                          <TableCell className='whitespace-nowrap'>
                            <div className='font-mono text-xs font-medium'>
                              {row.payableNo}
                            </div>
                            <div className='text-[11px] text-muted-foreground tabular-nums'>
                              {row.businessDate}
                            </div>
                          </TableCell>
                          <TableCell className='whitespace-nowrap'>
                            <div className='flex flex-col items-start gap-0.5'>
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
                              <span className='text-[11px] text-muted-foreground'>
                                {isReversalVoucher
                                  ? t('finance.center.reversalVoucher')
                                  : t(
                                      `finance.center.source.${row.sourceType}`,
                                    )}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className='max-w-[200px]'>
                            <div
                              className='truncate font-medium'
                              title={row.counterpartyName}
                            >
                              {row.counterpartyName}
                            </div>
                            <div className='flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground'>
                              {row.invoiceNo ? (
                                <span
                                  className='max-w-[110px] truncate font-mono'
                                  title={row.invoiceNo}
                                >
                                  {row.invoiceNo}
                                </span>
                              ) : null}
                              {row.dueDate ? (
                                <span
                                  className={
                                    isOverdue
                                      ? 'font-medium text-destructive tabular-nums'
                                      : 'tabular-nums'
                                  }
                                >
                                  {t('finance.center.dueShort', {
                                    date: row.dueDate,
                                  })}
                                  {isOverdue
                                    ? ` · ${t('finance.center.overdueTag')}`
                                    : ''}
                                </span>
                              ) : !row.invoiceNo ? (
                                <span>—</span>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell className='whitespace-nowrap text-right tabular-nums'>
                            <div data-figure='key'>
                              ¥{amountNum.toLocaleString()}
                            </div>
                            {row.returnCredit && (
                              <div className='text-xs text-muted-foreground'>
                                {t('finance.returns.applied', {
                                  gross: row.grossAmount,
                                  credit: row.returnCredit,
                                })}
                              </div>
                            )}
                            <div className='text-[11px] text-muted-foreground'>
                              {t('finance.center.netShort', {
                                net: netNum.toLocaleString(),
                                tax: taxNum.toLocaleString(),
                              })}
                            </div>
                          </TableCell>
                          <TableCell className='whitespace-nowrap text-right tabular-nums'>
                            <div data-figure='value'>
                              ¥{paidNum.toLocaleString()}
                            </div>
                            <div className='text-[11px] text-muted-foreground'>
                              {t('finance.center.remainingShort', {
                                amount: remaining.toLocaleString(),
                              })}
                            </div>
                          </TableCell>
                          <TableCell className='whitespace-nowrap px-2'>
                            <StatusBadge
                              tone={settlementTone(row.status)}
                              size='sm'
                            >
                              {t(`finance.center.status.${row.status}`)}
                            </StatusBadge>
                          </TableCell>
                          <TableCell className='sticky right-0 z-10 whitespace-nowrap bg-card px-2 text-right shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.08)]'>
                            <div className='inline-flex items-center justify-end gap-1'>
                              <Button
                                size='sm'
                                variant='ghost'
                                onClick={() => setDetailRow(row)}
                              >
                                {t('finance.center.actionDetail')}
                              </Button>
                              {row.status !== 'paid' && !isClosed ? (
                                canManageFinance ? (
                                  <Button
                                    size='sm'
                                    variant='outline'
                                    onClick={() => {
                                      setSettleRow(row);
                                      setSettleForm({
                                        amount: String(remaining),
                                        settledAt: businessDate(),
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
                              !row.hasReturn &&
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
          {(payablesQuery.data?.meta?.total ?? items.length) > pageSize ? (
            <div className='mt-3 flex items-center justify-between text-xs text-muted-foreground'>
              <span>
                {t('finance.center.pageSummary', {
                  total: payablesQuery.data?.meta?.total ?? items.length,
                  page,
                  pages: Math.max(
                    1,
                    Math.ceil(
                      (payablesQuery.data?.meta?.total ?? items.length) /
                        pageSize,
                    ),
                  ),
                })}
              </span>
              <div className='flex items-center gap-2'>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  {t('finance.center.previous')}
                </Button>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={
                    page * pageSize >=
                    (payablesQuery.data?.meta?.total ?? items.length)
                  }
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t('finance.center.next')}
                </Button>
              </div>
            </div>
          ) : null}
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
                list='finance-counterparty-suggestions'
                value={form.counterpartyName}
                onChange={(e) =>
                  setForm({ ...form, counterpartyName: e.target.value })
                }
                placeholder={t('finance.center.counterpartyPlaceholder')}
                required
              />
              <datalist id='finance-counterparty-suggestions'>
                {counterpartySuggestions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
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
            <div className='grid gap-1 text-sm'>
              <label className='grid gap-1'>
                <span className='text-muted-foreground'>
                  {t('finance.center.fieldTaxRate')}
                </span>
                <Input
                  type='number'
                  step='0.1'
                  min='0'
                  max='50'
                  value={form.taxRate}
                  onChange={(e) =>
                    setForm({ ...form, taxRate: e.target.value })
                  }
                />
              </label>
              <div className='flex flex-wrap gap-1'>
                {VAT_PRESETS.map((rate) => (
                  <Button
                    key={rate}
                    type='button'
                    size='sm'
                    variant={form.taxRate === rate ? 'secondary' : 'outline'}
                    className='h-6 px-2 text-[11px] tabular-nums'
                    onClick={() => setForm({ ...form, taxRate: rate })}
                  >
                    {rate}%
                  </Button>
                ))}
              </div>
            </div>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('finance.center.colBusinessDate')}
              </span>
              <Input
                type='date'
                value={form.businessDate}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  const prevDefaultDue = form.businessDate
                    ? addDaysToYmd(form.businessDate, 30)
                    : '';
                  setForm({
                    ...form,
                    businessDate: nextDate,
                    dueDate:
                      !form.dueDate || form.dueDate === prevDefaultDue
                        ? nextDate
                          ? addDaysToYmd(nextDate, 30)
                          : ''
                        : form.dueDate,
                  });
                }}
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('finance.center.fieldDueDate')}
              </span>
              <Input
                type='date'
                value={form.dueDate}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
              />
            </label>
            <label className='grid gap-1 text-sm'>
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
            <label className='grid gap-1 text-sm sm:col-span-2'>
              <span className='text-muted-foreground'>
                {t('finance.center.colNotes')}
              </span>
              <Input
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder={t('finance.center.notesPlaceholder')}
              />
            </label>
            {(() => {
              const grossVal = Number(form.amount);
              const rateVal = Number(form.taxRate);
              if (
                !Number.isFinite(grossVal) ||
                grossVal <= 0 ||
                !Number.isFinite(rateVal) ||
                rateVal < 0
              )
                return null;
              const netVal = grossVal / (1 + rateVal / 100);
              const taxVal = grossVal - netVal;
              const fmt = (n: number) =>
                n.toLocaleString(i18n.language, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                });
              return (
                <div className='rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground tabular-nums sm:col-span-2'>
                  {t('finance.center.vatPreview', {
                    net: fmt(netVal),
                    tax: fmt(taxVal),
                  })}
                </div>
              );
            })()}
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
        onOpenChange={(o) => !o && !settlingRef.current && setSettleRow(null)}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>
              {t('finance.center.settleDialogTitle', {
                no: settleRow?.payableNo ?? '',
              })}
            </DialogTitle>
            <DialogDescription>{settleRow?.counterpartyName}</DialogDescription>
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
                {t('finance.center.fieldSettledAt')}
              </span>
              <Input
                type='date'
                value={settleForm.settledAt}
                onChange={(e) =>
                  setSettleForm({ ...settleForm, settledAt: e.target.value })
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
                disabled={settle.isPending}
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
            {canManageFinance ? (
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
                    disabled={
                      closePeriod.isPending ||
                      !targetPeriod ||
                      !!selectedLock ||
                      periodsQuery.isFetching
                    }
                    onClick={() => closePeriod.mutate()}
                  >
                    <Lock className='size-3.5' />
                    {selectedLock
                      ? selectedLock.status === 'reopen_pending'
                        ? t('finance.center.periodReopenPending')
                        : t('finance.center.periodClosed')
                      : t('finance.center.lockPeriodBtn', {
                          period: targetPeriod,
                        })}
                  </Button>
                </div>
              </div>
            ) : null}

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
                            tone={
                              p.status === 'closed'
                                ? 'warning'
                                : p.status === 'reopen_pending'
                                  ? 'info'
                                  : 'success'
                            }
                            size='sm'
                          >
                            {p.status === 'closed'
                              ? t('finance.center.periodClosed')
                              : p.status === 'reopen_pending'
                                ? t('finance.center.periodReopenPending')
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
                              onClick={() => {
                                setReopenTargetPeriod(p.period);
                                setReopenReason('');
                              }}
                            >
                              <Unlock className='size-3.5' />
                              {t('finance.center.requestReopenBtn')}
                            </Button>
                          ) : p.status === 'reopen_pending' ? (
                            <Link
                              to='/inbox?tab=approvals&domain=period_reopen'
                              className={buttonVariants({
                                variant: 'outline',
                                size: 'sm',
                              })}
                            >
                              <ArrowUpRight className='size-3.5' />
                              {t('finance.center.viewReopenApproval')}
                            </Link>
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
        <DialogContent className='sm:max-w-4xl'>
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
            <div className='max-h-[380px] overflow-auto rounded-md border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className='whitespace-nowrap'>
                      {t('finance.center.colAuditTime')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap'>
                      {t('finance.center.colAuditActor')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap'>
                      {t('finance.center.colAuditAction')}
                    </TableHead>
                    <TableHead className='whitespace-nowrap'>
                      {t('finance.center.colAuditEntity')}
                    </TableHead>
                    <TableHead>{t('finance.center.colAuditReason')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(auditQuery.data?.data.items ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={5}
                        className='py-6 text-center text-xs text-muted-foreground'
                      >
                        {t('finance.center.noAuditRecords')}
                      </TableCell>
                    </TableRow>
                  ) : (
                    (auditQuery.data?.data.items ?? []).map((log) => {
                      const localTime = Number.isNaN(Date.parse(log.createdAt))
                        ? log.createdAt.slice(0, 19).replace('T', ' ')
                        : new Date(log.createdAt).toLocaleString(
                            i18n.language,
                            {
                              hour12: false,
                            },
                          );
                      const entityLabel =
                        log.entityNo ||
                        t(`finance.center.auditEntity.${log.entityType}`, {
                          defaultValue: log.entityType,
                        });
                      return (
                        <TableRow key={log.id}>
                          <TableCell className='whitespace-nowrap font-mono text-xs'>
                            {localTime}
                          </TableCell>
                          <TableCell className='whitespace-nowrap text-xs font-medium'>
                            {log.actorName || log.actorId || '—'}
                          </TableCell>
                          <TableCell className='whitespace-nowrap'>
                            <StatusBadge tone='neutral' size='sm'>
                              {t(`finance.center.auditAction.${log.action}`, {
                                defaultValue: log.action,
                              })}
                            </StatusBadge>
                          </TableCell>
                          <TableCell className='whitespace-nowrap font-mono text-xs'>
                            {entityLabel}
                          </TableCell>
                          <TableCell className='max-w-[260px] truncate text-xs text-muted-foreground'>
                            {log.reason || '—'}
                          </TableCell>
                        </TableRow>
                      );
                    })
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

      {/* Row detail dialog */}
      <Dialog
        open={Boolean(detailRow)}
        onOpenChange={(o) => !o && setDetailRow(null)}
      >
        <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>
              {t('finance.center.detailDialogTitle', {
                no: detailRow?.payableNo ?? '',
              })}
            </DialogTitle>
            <DialogDescription>
              {detailRow?.counterpartyName ?? ''}
            </DialogDescription>
          </DialogHeader>
          {detailRow
            ? (() => {
                const amountNum = Number(detailRow.amount);
                const taxNum = Number(detailRow.taxAmount ?? 0);
                const netNum = Math.round((amountNum - taxNum) * 100) / 100;
                const paidNum = Number(detailRow.paidAmount);
                const remaining = Math.max(
                  0,
                  Math.round((amountNum - paidNum) * 100) / 100,
                );
                const isClosed =
                  detailRow.status === 'void' ||
                  detailRow.status === 'reversed';
                const isOverdue = Boolean(
                  detailRow.dueDate &&
                  detailRow.dueDate < todayYmd &&
                  detailRow.status !== 'paid' &&
                  !isClosed,
                );
                return (
                  <div className='grid gap-3 text-sm sm:grid-cols-2'>
                    <div>
                      <div className='text-xs text-muted-foreground'>
                        {t('finance.center.colDirection')}
                      </div>
                      <div className='mt-0.5'>
                        <StatusBadge
                          tone={
                            detailRow.direction === 'receivable'
                              ? 'info'
                              : 'neutral'
                          }
                          size='sm'
                        >
                          {detailRow.direction === 'receivable'
                            ? t('finance.center.dirReceivableLong')
                            : t('finance.center.dirPayableLong')}
                        </StatusBadge>
                      </div>
                    </div>
                    <div>
                      <div className='text-xs text-muted-foreground'>
                        {t('finance.center.colStatus')}
                      </div>
                      <div className='mt-0.5'>
                        <StatusBadge
                          tone={settlementTone(detailRow.status)}
                          size='sm'
                        >
                          {t(`finance.center.status.${detailRow.status}`)}
                        </StatusBadge>
                      </div>
                    </div>
                    <div>
                      <div className='text-xs text-muted-foreground'>
                        {t('finance.center.colBusinessDate')}
                      </div>
                      <div className='tabular-nums'>
                        {detailRow.businessDate}
                      </div>
                    </div>
                    <div>
                      <div className='text-xs text-muted-foreground'>
                        {t('finance.center.fieldDueDate')}
                      </div>
                      <div
                        className={
                          isOverdue
                            ? 'flex items-center gap-1.5 font-medium text-destructive tabular-nums'
                            : 'tabular-nums'
                        }
                      >
                        <span>{detailRow.dueDate || '—'}</span>
                        {isOverdue ? (
                          <StatusBadge tone='warning' size='sm'>
                            {t('finance.center.overdueTag')}
                          </StatusBadge>
                        ) : null}
                      </div>
                    </div>
                    <div>
                      <div className='text-xs text-muted-foreground'>
                        {t('finance.center.colAmount')}
                      </div>
                      <div className='font-medium tabular-nums'>
                        ¥{amountNum.toLocaleString()}
                      </div>
                      {detailRow.returnCredit && (
                        <p className='text-xs text-muted-foreground'>
                          {t('finance.returns.applied', {
                            gross: detailRow.grossAmount,
                            credit: detailRow.returnCredit,
                          })}
                        </p>
                      )}
                    </div>
                    <div>
                      <div className='text-xs text-muted-foreground'>
                        {t('finance.center.detailNetAmount')}
                      </div>
                      <div className='tabular-nums'>
                        ¥{netNum.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className='text-xs text-muted-foreground'>
                        {t('finance.center.colTaxRate')} /{' '}
                        {t('finance.center.colTaxAmount')}
                      </div>
                      <div className='tabular-nums'>
                        {detailRow.taxRate ? `${detailRow.taxRate}%` : '0%'} · ¥
                        {taxNum.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className='text-xs text-muted-foreground'>
                        {t('finance.center.colPaidAmount')} /{' '}
                        {t('finance.center.detailRemaining')}
                      </div>
                      <div className='tabular-nums'>
                        ¥{paidNum.toLocaleString()} / ¥
                        {remaining.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className='text-xs text-muted-foreground'>
                        {t('finance.center.colInvoiceNo')}
                      </div>
                      <div className='font-mono text-xs'>
                        {detailRow.invoiceNo || '—'}
                      </div>
                    </div>
                    <div>
                      <div className='text-xs text-muted-foreground'>
                        {t('finance.center.detailSourceDoc')}
                      </div>
                      <div>
                        {canViewPurchaseOrder &&
                        detailRow.sourceType === 'purchase_order' &&
                        detailRow.sourceId ? (
                          <Link
                            className='inline-flex items-center gap-1 text-xs text-primary underline-offset-4 hover:underline'
                            to={`/functions/procurement/orders/${detailRow.sourceId}${companyQuery}`}
                          >
                            {t('finance.center.openSourcePo')}
                            <ArrowUpRight className='size-3.5' />
                          </Link>
                        ) : canAccessWeighbills &&
                          detailRow.sourceType === 'slag_weighbill' &&
                          detailRow.sourceId ? (
                          <Link
                            className='inline-flex items-center gap-1 text-xs text-primary underline-offset-4 hover:underline'
                            to={`/functions/production/weighbills${companyQuery}`}
                          >
                            {t('finance.center.openSourceWeighbill')}
                            <ArrowUpRight className='size-3.5' />
                          </Link>
                        ) : (
                          <span className='text-xs text-muted-foreground'>
                            {detailRow.reversedFromId
                              ? t('finance.center.reversalVoucher')
                              : t(
                                  `finance.center.source.${detailRow.sourceType}`,
                                )}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className='sm:col-span-2'>
                      <div className='text-xs text-muted-foreground'>
                        {t('finance.center.colNotes')}
                      </div>
                      <p className='whitespace-pre-wrap'>
                        {detailRow.notes || '—'}
                      </p>
                    </div>
                    {detailRow.voidReason ? (
                      <div className='rounded-md border border-destructive/30 bg-destructive/5 p-2.5 sm:col-span-2'>
                        <div className='text-xs font-medium text-destructive'>
                          {t('finance.center.detailVoidReason')}
                        </div>
                        <p className='mt-0.5 text-xs'>{detailRow.voidReason}</p>
                      </div>
                    ) : null}
                  </div>
                );
              })()
            : null}
          <DialogFooter>
            <Button variant='outline' onClick={() => setDetailRow(null)}>
              {t('finance.center.close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Safe reopen period confirmation dialog */}
      <Dialog
        open={Boolean(reopenTargetPeriod)}
        onOpenChange={(o) => {
          if (!o) {
            setReopenTargetPeriod(null);
            setReopenReason('');
          }
        }}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>
              {t('finance.center.reopenDialogTitle', {
                period: reopenTargetPeriod ?? '',
              })}
            </DialogTitle>
            <DialogDescription>
              {t('finance.center.reopenDialogDesc')}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleReopenSubmit} className='grid gap-3'>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('finance.center.reopenReasonLabel')}
              </span>
              <Input
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                placeholder={t('finance.center.reopenReasonPlaceholder')}
                required
              />
            </label>
            <DialogFooter>
              <Button
                type='button'
                variant='outline'
                onClick={() => {
                  setReopenTargetPeriod(null);
                  setReopenReason('');
                }}
              >
                {t('finance.center.cancel')}
              </Button>
              <Button
                type='submit'
                variant='destructive'
                disabled={
                  reopenPeriod.isPending || reopenReason.trim().length < 2
                }
              >
                {reopenPeriod.isPending
                  ? t('finance.center.processing')
                  : t('finance.center.confirmReopen')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {returnsOpen && subjectId && (
        <PurchaseReturnDialog
          key={subjectId}
          subjectId={subjectId}
          canManage={canManageFinance}
          close={() => setReturnsOpen(false)}
          refresh={refreshAll}
        />
      )}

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

      <SlagSourcePricesDialog
        open={contractPricesOpen}
        onOpenChange={setContractPricesOpen}
        subjectId={subjectId}
        canManage={canManageFinance || canApproveFinance}
      />
    </PageContainer>
  );
}

export default FinanceOverviewPage;
