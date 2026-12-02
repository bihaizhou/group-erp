import { useRef, useState, type ChangeEvent, type FormEvent, type ReactElement } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Calculator,
  CheckCircle2,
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
import { Badge } from '#components/ui/badge';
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

const statusLabel: Record<string, string> = {
  open: '未核销',
  partial: '部分核销',
  paid: '已结清',
  void: '已作废',
  reversed: '已红冲',
};

const sourceLabel: Record<string, string> = {
  purchase_order: '采购订单',
  slag_weighbill: '原渣磅单',
  manual: '手工登记',
};

const auditActionLabel: Record<string, string> = {
  create: '新增登记',
  settle: '核销收付款',
  reverse: '财务红冲',
  void: '作废单据',
  close_period: '月结锁账',
  reopen_period: '反结账解锁',
  import: '批量导入',
  sync_po: '同步采购应付',
};

function printFinanceStatement(
  summary: FinanceSummary | undefined,
  items: PayableRow[],
  dateFrom: string,
  dateTo: string,
) {
  const periodLabel =
    dateFrom || dateTo
      ? `${dateFrom || '期初'} 至 ${dateTo || '至今'}`
      : '全部会计期间';
  const rowsHtml = items
    .map(
      (r) => `
      <tr>
        <td>${escapeHtml(r.payableNo)}</td>
        <td>${escapeHtml(r.direction === 'receivable' ? '处置费应收' : '采购/费用应付')}</td>
        <td>${escapeHtml(r.counterpartyName)}</td>
        <td>${escapeHtml(r.businessDate)}</td>
        <td class="num">¥${escapeHtml(r.amount)}</td>
        <td class="num">¥${escapeHtml(r.paidAmount)}</td>
        <td>${escapeHtml(statusLabel[r.status] ?? r.status)}</td>
      </tr>`,
    )
    .join('');

  const html = `
    <div class="voucher-header">
      <h1 class="voucher-title">炉渣处置项目财务结算与单吨效益对账单</h1>
      <div class="voucher-sub">统计区间：${escapeHtml(periodLabel)} · 打印时间：${escapeHtml(new Date().toLocaleString('zh-CN'))}</div>
    </div>
    <table>
      <tbody>
        <tr>
          <th>进厂净重 / 折干重</th>
          <td class="num">${escapeHtml(summary?.intakeNetTons ?? 0)} 吨 / ${escapeHtml(summary?.intakeDryTons ?? 0)} 吨</td>
          <th>班报确认处理量</th>
          <td class="num">${escapeHtml(summary?.processedTons ?? 0)} 吨</td>
        </tr>
        <tr>
          <th>总收入（处置费+销售）</th>
          <td class="num"><strong>¥${escapeHtml(summary?.totalRevenue ?? 0)}</strong></td>
          <th>总成本（原渣+采购+费用）</th>
          <td class="num"><strong>¥${escapeHtml(summary?.totalCost ?? 0)}</strong></td>
        </tr>
        <tr>
          <th>单吨收入 / 单吨成本</th>
          <td class="num">¥${escapeHtml(summary?.unitRevenue ?? 0)} / ¥${escapeHtml(summary?.unitCost ?? 0)}</td>
          <th>单吨综合毛利</th>
          <td class="num"><strong>¥${escapeHtml(summary?.unitMargin ?? 0)} / 吨</strong></td>
        </tr>
      </tbody>
    </table>
    <table>
      <thead>
        <tr>
          <th>结算单号</th>
          <th>方向</th>
          <th>往来单位</th>
          <th>业务日期</th>
          <th class="num">金额(元)</th>
          <th class="num">已核销(元)</th>
          <th>状态</th>
        </tr>
      </thead>
      <tbody>${rowsHtml || '<tr><td colspan="7">无明细记录</td></tr>'}</tbody>
    </table>
    <div class="sign-grid">
      <div class="sign-item">制单会计：</div>
      <div class="sign-item">财务主管：</div>
      <div class="sign-item">项目厂长：</div>
      <div class="sign-item">集团复核：</div>
    </div>
  `;
  printHtmlVoucher(`财务结算对账单-${businessDate()}`, html);
}

export function FinanceOverviewPage(): ReactElement {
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
            ? `已同步生成 ${res.data.created} 条应付记录${skipped > 0 ? `（跳过 ${skipped} 条已锁账期间订单）` : ''}`
            : skipped > 0
              ? `有 ${skipped} 条采购订单处于已锁账会计期间，已自动跳过`
              : '当前公司没有新的未同步采购订单',
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '同步采购应付失败',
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
        title: `结算单 ${res.data.payableNo} 已登记`,
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '登记结算单失败',
      });
    },
  });

  const settle = useMutation({
    mutationFn: () => {
      if (!settleRow) throw new Error('未选择结算记录');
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
      toaster.show({ type: 'success', title: '核销收付款已入账' });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '核销失败',
      });
    },
  });

  const reverseMutation = useMutation({
    mutationFn: () => {
      if (!reverseRow) throw new Error('未选择结算单');
      return api.request<{ data: { original: PayableRow; reversal: PayableRow | null } }>({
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
          ? `已生成负数红冲单 ${res.data.reversal.payableNo} 并记入审计日志`
          : '未核销结算单已作废并记入审计日志',
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '红冲/作废失败',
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
          reason: periodReason.trim() || '月度结账锁定',
        },
      }),
    onSuccess: () => {
      setPeriodReason('');
      refreshAll();
      toaster.show({ type: 'success', title: `会计期间 ${targetPeriod} 已月结锁账` });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '月结锁账失败',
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
          reason: periodReason.trim() || '财务复核调整反结账',
        },
      }),
    onSuccess: (_res, period) => {
      setPeriodReason('');
      refreshAll();
      toaster.show({ type: 'success', title: `会计期间 ${period} 已反结账解锁` });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '反结账失败',
      });
    },
  });

  const importMutation = useMutation({
    mutationFn: () => {
      const records = parseCsvRecords(importCsvText);
      if (records.length < 2) {
        throw new Error('CSV 至少需要表头和 1 行数据。');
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
        title: `期初/台账导入完成：成功 ${res.data.imported} 条，失败 ${res.data.failed} 条`,
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '批量导入失败',
      });
    },
  });

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!subjectId || !form.counterpartyName.trim() || !(Number(form.amount) > 0)) {
      toaster.show({ type: 'warning', title: '请先选择公司并填写往来单位与金额。' });
      return;
    }
    createPayable.mutate();
  };

  const handleSettle = (e: FormEvent) => {
    e.preventDefault();
    if (!(Number(settleForm.amount) > 0)) {
      toaster.show({ type: 'warning', title: '请输入大于 0 的核销金额。' });
      return;
    }
    settle.mutate();
  };

  const handleReverseSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (reverseReason.trim().length < 2) {
      toaster.show({ type: 'warning', title: '请填写至少 2 个字的红冲/作废原因。' });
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
  const companyQuery = subjectId ? `?subjectId=${subjectId}` : '';

  const handleExportPayablesCsv = () => {
    const csv = buildExcelCsv(items, [
      { key: 'payableNo', label: '结算单号' },
      {
        key: 'direction',
        label: '方向',
        value: (r) => (r.direction === 'receivable' ? '处置费应收' : '采购/费用应付'),
      },
      {
        key: 'sourceType',
        label: '来源',
        value: (r) => sourceLabel[r.sourceType] ?? r.sourceType,
      },
      { key: 'counterpartyName', label: '往来单位' },
      { key: 'businessDate', label: '业务日期' },
      { key: 'amount', label: '含税金额(元)' },
      { key: 'taxRate', label: '税率(%)' },
      { key: 'taxAmount', label: '税额(元)' },
      { key: 'paidAmount', label: '已核销金额(元)' },
      { key: 'invoiceNo', label: '发票号' },
      {
        key: 'status',
        label: '状态',
        value: (r) => statusLabel[r.status] ?? r.status,
      },
      { key: 'notes', label: '备注' },
    ]);
    downloadCsvFile(`财务结算台账-${businessDate()}.csv`, csv);
  };

  const handleDownloadTemplate = () => {
    const template = buildExcelCsv(
      [
        {
          counterpartyName: '示例机电维保有限公司',
          direction: 'payable',
          businessDate: businessDate(),
          dueDate: '',
          amount: '15000.00',
          taxRate: '13',
          invoiceNo: 'FP-20261201-01',
          notes: '上线期初应付示例',
        },
      ],
      [
        { key: 'counterpartyName', label: '往来单位' },
        { key: 'direction', label: '方向(payable/receivable)' },
        { key: 'businessDate', label: '业务日期(YYYY-MM-DD)' },
        { key: 'dueDate', label: '到期日(选填)' },
        { key: 'amount', label: '含税金额(元)' },
        { key: 'taxRate', label: '税率(%)' },
        { key: 'invoiceNo', label: '发票号' },
        { key: 'notes', label: '备注' },
      ],
    );
    downloadCsvFile('财务结算期初导入模板.csv', template);
  };

  return (
    <PageContainer>
      <PageHeader
        title='财务结算与炉渣成本中心'
        description='SQL 全量汇总单吨效益，支持月结锁账、红冲凭证、不可篡改审计日志、Excel 导出导入与对账单打印。'
        actions={
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              variant='outline'
              size='icon'
              aria-label='刷新'
              onClick={refreshAll}
            >
              <RefreshCw className='size-4' />
            </Button>
            <Button
              variant='outline'
              onClick={() => printFinanceStatement(s, items, dateFrom, dateTo)}
            >
              <Printer className='size-4' />
              打印对账单
            </Button>
            <Button
              variant='outline'
              disabled={items.length === 0}
              onClick={handleExportPayablesCsv}
            >
              <Download className='size-4' />
              导出 Excel
            </Button>
            <Button variant='outline' onClick={() => setAuditOpen(true)}>
              <History className='size-4' />
              审计日志
            </Button>
            {subjectId ? (
              <Button variant='outline' onClick={() => setCostingOpen(true)}>
                <Calculator className='size-4' />
                移动加权成本
              </Button>
            ) : null}
            {subjectId ? (
              <Button variant='outline' onClick={() => setVoucherOpen(true)}>
                <FileSpreadsheet className='size-4' />
                凭证与金蝶/用友
              </Button>
            ) : null}
            {canManageFinance && subjectId ? (
              <Button variant='outline' onClick={() => setPeriodOpen(true)}>
                <Lock className='size-4' />
                月结锁账
                {closedPeriods.length > 0 ? ` (${closedPeriods.length})` : ''}
              </Button>
            ) : null}
            {canManageFinance && subjectId ? (
              <Button
                variant='outline'
                onClick={() => {
                  setImportResult(null);
                  setImportOpen(true);
                }}
              >
                <Upload className='size-4' />
                导入期初
              </Button>
            ) : null}
            {canManageFinance && subjectId ? (
              <Button
                variant='outline'
                disabled={syncPo.isPending}
                onClick={() => syncPo.mutate()}
              >
                同步采购应付
              </Button>
            ) : null}
            {canManageFinance ? (
              <Button
                disabled={!subjectId}
                onClick={() => setCreateOpen(true)}
              >
                <Plus className='size-4' />
                登记应付 / 处置费
              </Button>
            ) : null}
          </div>
        }
      />

      <ReadOnlyNotice canManage={canManageFinance} canApprove={false} />

      <div className='flex flex-wrap items-end justify-between gap-3 rounded-lg border bg-card p-3'>
        <div className='flex flex-wrap items-end gap-3'>
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>统计起始日期</span>
            <Input
              type='date'
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className='h-8 w-36'
            />
          </label>
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>统计截止日期</span>
            <Input
              type='date'
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className='h-8 w-36'
            />
          </label>
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>检索台账（单号 / 单位 / 发票）</span>
            <Input
              placeholder='输入关键词筛选'
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              className='h-8 w-52'
            />
          </label>
          {(dateFrom || dateTo || searchText) ? (
            <Button
              size='sm'
              variant='ghost'
              onClick={() => {
                setDateFrom('');
                setDateTo('');
                setSearchText('');
              }}
            >
              重置
            </Button>
          ) : null}
        </div>
        {closedPeriods.length > 0 ? (
          <div className='flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground'>
            <Lock className='size-3.5 text-amber-600' />
            <span>已锁账期间：</span>
            {closedPeriods.slice(0, 4).map((p) => (
              <Badge key={p.id} variant='secondary' className='font-mono'>
                {p.period}
              </Badge>
            ))}
          </div>
        ) : null}
      </div>

      <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-4'>
        <Card>
          <CardHeader className='flex flex-row items-center justify-between pb-2'>
            <CardDescription>单吨炉渣综合毛利</CardDescription>
            <TrendingUp className='size-4 text-primary' />
          </CardHeader>
          <CardContent>
            <div className='text-2xl font-semibold tabular-nums'>
              ¥{(s?.unitMargin ?? 0).toLocaleString()} / 吨
            </div>
            <p className='mt-1 text-xs text-muted-foreground'>
              单吨收入 ¥{s?.unitRevenue ?? 0} · 单吨成本 ¥{s?.unitCost ?? 0}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className='flex flex-row items-center justify-between pb-2'>
            <CardDescription>处置费与销售总收入</CardDescription>
            <Coins className='size-4 text-primary' />
          </CardHeader>
          <CardContent>
            <div className='text-2xl font-semibold tabular-nums'>
              ¥{(s?.totalRevenue ?? 0).toLocaleString()}
            </div>
            <p className='mt-1 text-xs text-muted-foreground'>
              处置费 ¥{(s?.disposalFeeRevenue ?? 0).toLocaleString()} · 销售订单 ¥
              {(s?.salesOrderAmount ?? 0).toLocaleString()}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className='flex flex-row items-center justify-between pb-2'>
            <CardDescription>采购应付未结余额</CardDescription>
            <Wallet className='size-4 text-primary' />
          </CardHeader>
          <CardContent>
            <div className='text-2xl font-semibold tabular-nums'>
              ¥{(s?.payableOutstanding ?? 0).toLocaleString()}
            </div>
            <p className='mt-1 text-xs text-muted-foreground'>
              应付总额 ¥{(s?.payableTotal ?? 0).toLocaleString()} · 已付 ¥
              {(s?.payablePaid ?? 0).toLocaleString()}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className='flex flex-row items-center justify-between pb-2'>
            <CardDescription>原渣进厂 / 班报处理量</CardDescription>
            <Scale className='size-4 text-primary' />
          </CardHeader>
          <CardContent>
            <div className='text-2xl font-semibold tabular-nums'>
              {(s?.processedTons ?? 0).toLocaleString()} 吨
            </div>
            <p className='mt-1 text-xs text-muted-foreground'>
              磅单净重 {(s?.intakeNetTons ?? 0).toLocaleString()} 吨（折干{' '}
              {(s?.intakeDryTons ?? 0).toLocaleString()} 吨）
            </p>
          </CardContent>
        </Card>
      </div>

      <div className='grid gap-4 md:grid-cols-2'>
        <Card>
          <CardHeader className='flex flex-row items-center justify-between'>
            <div>
              <CardTitle className='text-base'>销售应收台账</CardTitle>
              <CardDescription>
                发货应收 ¥{(s?.salesReceivableTotal ?? 0).toLocaleString()} · 已回款 ¥
                {(s?.salesReceivablePaid ?? 0).toLocaleString()} · 待收 ¥
                {(s?.salesReceivableOutstanding ?? 0).toLocaleString()}
              </CardDescription>
            </div>
            {canAccessReceivables ? (
              <Button
                variant='outline'
                size='sm'
                nativeButton={false}
                render={<Link to={`/functions/sales/receivables${companyQuery}`} />}
              >
                进入应收台账
                <ArrowUpRight className='size-3.5' />
              </Button>
            ) : null}
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className='flex flex-row items-center justify-between'>
            <div>
              <CardTitle className='text-base'>原渣过磅与处置费明细</CardTitle>
              <CardDescription>
                共 {s?.weighbillCount ?? 0} 车进厂磅单，含水率折干重与处置费自动入账。
              </CardDescription>
            </div>
            {canAccessWeighbills ? (
              <Button
                variant='outline'
                size='sm'
                nativeButton={false}
                render={<Link to={`/functions/production/weighbills${companyQuery}`} />}
              >
                进入原渣过磅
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
            采购应付 & 炉渣处置费结算台账
          </CardTitle>
          <CardDescription>
            遵循会计内控规范：单据不可物理删除，未核销可作废、已核销可生成配对负数红冲凭证，所有操作记入审计日志。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className='overflow-x-auto rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className='whitespace-nowrap'>结算单号</TableHead>
                  <TableHead className='whitespace-nowrap'>方向</TableHead>
                  <TableHead className='whitespace-nowrap'>来源</TableHead>
                  <TableHead className='whitespace-nowrap'>往来单位</TableHead>
                  <TableHead className='whitespace-nowrap'>业务日期</TableHead>
                  <TableHead className='whitespace-nowrap text-right'>含税金额(元)</TableHead>
                  <TableHead className='whitespace-nowrap text-right'>税额(元)</TableHead>
                  <TableHead className='whitespace-nowrap text-right'>已核销(元)</TableHead>
                  <TableHead className='whitespace-nowrap'>发票号</TableHead>
                  <TableHead className='whitespace-nowrap'>状态</TableHead>
                  <TableHead className='sticky right-0 whitespace-nowrap bg-card text-right'>
                    操作
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={11} className='py-8 text-center text-sm text-muted-foreground'>
                      暂无结算记录，可点击右上角「同步采购应付」或「登记应付 / 处置费」。
                    </TableCell>
                  </TableRow>
                ) : (
                  items.map((row) => {
                    const remaining = Math.max(
                      0,
                      Math.round((Number(row.amount) - Number(row.paidAmount)) * 100) / 100,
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
                          <Badge variant={row.direction === 'receivable' ? 'secondary' : 'outline'}>
                            {row.direction === 'receivable' ? '处置费应收' : '采购应付'}
                          </Badge>
                        </TableCell>
                        <TableCell className='whitespace-nowrap text-xs text-muted-foreground'>
                          {isReversalVoucher
                            ? '红冲凭证'
                            : (sourceLabel[row.sourceType] ?? row.sourceType)}
                        </TableCell>
                        <TableCell className='max-w-[160px] truncate' title={row.counterpartyName}>
                          {row.counterpartyName}
                        </TableCell>
                        <TableCell className='whitespace-nowrap'>{row.businessDate}</TableCell>
                        <TableCell className='whitespace-nowrap text-right tabular-nums'>
                          ¥{Number(row.amount).toLocaleString()}
                        </TableCell>
                        <TableCell className='whitespace-nowrap text-right tabular-nums text-xs text-muted-foreground'>
                          ¥{Number(row.taxAmount ?? 0).toLocaleString()}
                        </TableCell>
                        <TableCell className='whitespace-nowrap text-right tabular-nums'>
                          ¥{Number(row.paidAmount).toLocaleString()}
                        </TableCell>
                        <TableCell className='max-w-[120px] truncate font-mono text-xs'>
                          {row.invoiceNo || '—'}
                        </TableCell>
                        <TableCell className='whitespace-nowrap'>
                          <Badge
                            variant={
                              row.status === 'paid'
                                ? 'default'
                                : isClosed
                                  ? 'destructive'
                                  : 'outline'
                            }
                          >
                            {statusLabel[row.status] ?? row.status}
                          </Badge>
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
                                  核销
                                </Button>
                              ) : (
                                <span className='text-xs text-muted-foreground'>待核销</span>
                              )
                            ) : null}
                            {canManageFinance && !isClosed && !isReversalVoucher ? (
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
                                {Number(row.paidAmount) > 0 ? '红冲' : '作废'}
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
        </CardContent>
      </Card>

      {/* Create payable dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className='max-w-lg'>
          <DialogHeader>
            <DialogTitle>登记应付款 / 炉渣处置费结算单</DialogTitle>
            <DialogDescription>支持自动价税分离计算，已月结锁账期间禁止录入。</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className='grid gap-3 sm:grid-cols-2'>
            <label className='grid gap-1 text-sm sm:col-span-2'>
              <span className='text-muted-foreground'>往来单位 *</span>
              <Input
                value={form.counterpartyName}
                onChange={(e) => setForm({ ...form, counterpartyName: e.target.value })}
                placeholder='供应商或垃圾焚烧电厂名称'
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>结算方向</span>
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
                <option value='payable'>采购/费用应付</option>
                <option value='receivable'>炉渣处置费应收</option>
              </select>
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>含税金额（元）*</span>
              <Input
                type='number'
                step='0.01'
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>税率（%，如 6 / 9 / 13）</span>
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
              <span className='text-muted-foreground'>业务日期</span>
              <Input
                type='date'
                value={form.businessDate}
                onChange={(e) => setForm({ ...form, businessDate: e.target.value })}
              />
            </label>
            <label className='grid gap-1 text-sm sm:col-span-2'>
              <span className='text-muted-foreground'>发票号</span>
              <Input
                value={form.invoiceNo}
                onChange={(e) => setForm({ ...form, invoiceNo: e.target.value })}
                placeholder='选填'
              />
            </label>
            <DialogFooter className='sm:col-span-2'>
              <Button type='button' variant='outline' onClick={() => setCreateOpen(false)}>
                取消
              </Button>
              <Button type='submit' disabled={createPayable.isPending}>
                保存
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Settle dialog */}
      <Dialog open={Boolean(settleRow)} onOpenChange={(o) => !o && setSettleRow(null)}>
        <DialogContent className='max-w-md'>
          <DialogHeader>
            <DialogTitle>核销结算 · {settleRow?.payableNo}</DialogTitle>
            <DialogDescription>{settleRow?.counterpartyName}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSettle} className='grid gap-3'>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>本次核销金额（元）*</span>
              <Input
                type='number'
                step='0.01'
                value={settleForm.amount}
                onChange={(e) => setSettleForm({ ...settleForm, amount: e.target.value })}
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>发票号</span>
              <Input
                value={settleForm.invoiceNo}
                onChange={(e) => setSettleForm({ ...settleForm, invoiceNo: e.target.value })}
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>备注</span>
              <Input
                value={settleForm.notes}
                onChange={(e) => setSettleForm({ ...settleForm, notes: e.target.value })}
                placeholder='银行流水号或结算说明'
              />
            </label>
            <DialogFooter>
              <Button type='button' variant='outline' onClick={() => setSettleRow(null)}>
                取消
              </Button>
              <Button type='submit' disabled={settle.isPending}>
                确认核销
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reverse / Void dialog */}
      <Dialog open={Boolean(reverseRow)} onOpenChange={(o) => !o && setReverseRow(null)}>
        <DialogContent className='max-w-md'>
          <DialogHeader>
            <DialogTitle>
              {Number(reverseRow?.paidAmount ?? 0) > 0 ? '财务红冲' : '作废结算单'} ·{' '}
              {reverseRow?.payableNo}
            </DialogTitle>
            <DialogDescription>
              {Number(reverseRow?.paidAmount ?? 0) > 0
                ? '该单据已有核销金额，将在所选开放期间生成配对负数红冲单以冲平余额，保留全部历史留痕。'
                : '该单据尚未核销，将直接标记为已作废并写入审计日志。'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleReverseSubmit} className='grid gap-3'>
            {Number(reverseRow?.paidAmount ?? 0) > 0 ? (
              <label className='grid gap-1 text-sm'>
                <span className='text-muted-foreground'>红冲入账日期</span>
                <Input
                  type='date'
                  value={reverseDate}
                  onChange={(e) => setReverseDate(e.target.value)}
                  required
                />
              </label>
            ) : null}
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>原因说明 *</span>
              <Input
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder='如 金额录错 / 发票退回重开'
                required
              />
            </label>
            <DialogFooter>
              <Button type='button' variant='outline' onClick={() => setReverseRow(null)}>
                取消
              </Button>
              <Button
                type='submit'
                variant='destructive'
                disabled={reverseMutation.isPending}
              >
                {reverseMutation.isPending ? '处理中…' : '确认提交'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Period Lock management dialog */}
      <Dialog open={periodOpen} onOpenChange={setPeriodOpen}>
        <DialogContent className='max-w-lg'>
          <DialogHeader>
            <DialogTitle>会计期间月结锁账管理</DialogTitle>
            <DialogDescription>
              锁账后，该月份内的原渣过磅、班报确认、应付核销与销售回款将自动拦截，确保已出具月报不被事后篡改。
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-4'>
            <div className='grid gap-2 rounded-md border p-3 sm:grid-cols-2'>
              <label className='grid gap-1 text-xs'>
                <span className='text-muted-foreground'>目标期间（YYYY-MM）</span>
                <Input
                  type='month'
                  value={targetPeriod}
                  onChange={(e) => setTargetPeriod(e.target.value)}
                />
              </label>
              <label className='grid gap-1 text-xs'>
                <span className='text-muted-foreground'>锁账 / 反结账说明</span>
                <Input
                  placeholder='如 2026年11月已完成对账关账'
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
                  锁定期间 {targetPeriod}
                </Button>
              </div>
            </div>

            <div className='max-h-56 overflow-y-auto rounded-md border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>会计期间</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>备注</TableHead>
                    <TableHead className='text-right'>操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(periodsQuery.data?.data.items ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className='py-4 text-center text-xs text-muted-foreground'>
                        暂无月结锁账记录
                      </TableCell>
                    </TableRow>
                  ) : (
                    (periodsQuery.data?.data.items ?? []).map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className='font-mono text-xs'>{p.period}</TableCell>
                        <TableCell>
                          <Badge variant={p.status === 'closed' ? 'destructive' : 'secondary'}>
                            {p.status === 'closed' ? '已锁账' : '开放中'}
                          </Badge>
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
                              反结账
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
        <DialogContent className='max-w-3xl'>
          <DialogHeader>
            <DialogTitle>财务与过磅操作审计日志（不可篡改）</DialogTitle>
            <DialogDescription>
              展示最近 50 条关键单据登记、核销、作废、红冲、月结锁账及批量导入留痕。
            </DialogDescription>
          </DialogHeader>
          <div className='max-h-[380px] overflow-y-auto rounded-md border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>时间</TableHead>
                  <TableHead>操作类型</TableHead>
                  <TableHead>单据号/期间</TableHead>
                  <TableHead>说明/原因</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(auditQuery.data?.data.items ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className='py-6 text-center text-xs text-muted-foreground'>
                      暂无审计记录
                    </TableCell>
                  </TableRow>
                ) : (
                  (auditQuery.data?.data.items ?? []).map((log) => (
                    <TableRow key={log.id}>
                      <TableCell className='whitespace-nowrap font-mono text-xs'>
                        {log.createdAt.slice(0, 19).replace('T', ' ')}
                      </TableCell>
                      <TableCell className='whitespace-nowrap'>
                        <Badge variant='outline'>
                          {auditActionLabel[log.action] ?? log.action}
                        </Badge>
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
        </DialogContent>
      </Dialog>

      {/* Bulk CSV import dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className='max-w-2xl'>
          <DialogHeader>
            <DialogTitle>批量导入期初应付 / 处置费台账（CSV）</DialogTitle>
            <DialogDescription>
              用于新上线炉渣项目公司批量导入期初余额，自动校验金额、税率与会计锁账状态。
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-3'>
            <div className='flex flex-wrap items-center gap-2'>
              <Button type='button' variant='outline' size='sm' onClick={handleDownloadTemplate}>
                <Download className='size-3.5' />
                下载导入模板
              </Button>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className='size-3.5' />
                选择 CSV 文件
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
              placeholder='粘贴 CSV 内容（第一行为表头）…'
              value={importCsvText}
              onChange={(e) => setImportCsvText(e.target.value)}
            />
            {importResult ? (
              <div className='rounded-md border bg-muted/30 p-3 text-xs'>
                <div>
                  导入结果：成功 <strong>{importResult.imported}</strong> 条，失败{' '}
                  <strong>{importResult.failed}</strong> 条
                </div>
                {importResult.errors.length > 0 ? (
                  <ul className='mt-2 list-disc space-y-1 pl-4 text-destructive'>
                    {importResult.errors.slice(0, 10).map((err) => (
                      <li key={err.row}>
                        第 {err.row} 行：{err.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
            <DialogFooter>
              <Button type='button' variant='outline' onClick={() => setImportOpen(false)}>
                关闭
              </Button>
              <Button
                type='button'
                disabled={importMutation.isPending || !importCsvText.trim()}
                onClick={() => importMutation.mutate()}
              >
                {importMutation.isPending ? '导入中…' : '开始导入'}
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
