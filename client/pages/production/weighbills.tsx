import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  Download,
  PackagePlus,
  Plus,
  Printer,
  RefreshCw,
  Scale,
  Upload,
} from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { Badge } from '#components/ui/badge';
import { Button } from '#components/ui/button';
import { Card, CardContent } from '#components/ui/card';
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

type Weighbill = {
  id: string;
  subjectId: string;
  weighbillNo: string;
  businessDate: string;
  plateNo: string;
  sourceName: string;
  grossTons: string;
  tareTons: string;
  netTons: string;
  moisturePct: string;
  dryTons: string;
  settlementMode: 'disposal_fee' | 'purchase_cost';
  unitPrice: string;
  amount: string;
  stockDocumentId: string | null;
  status: string;
  sourceChannel?: string;
  deviceId?: string | null;
  voidReason?: string | null;
  notes: string | null;
};

type WeighbillListResult = {
  data: {
    items: Weighbill[];
    summary: {
      count: number;
      netTons: number;
      dryTons: number;
      disposalFeeAmount: number;
      purchaseCostAmount: number;
    };
  };
  meta?: { total: number; page: number; pageSize: number };
};

type SlagOptions = {
  units: { id: string; subjectId: string; code: string; name: string }[];
  warehouses: { id: string; subjectId: string; code: string; name: string }[];
  skus: { id: string; code: string; name: string }[];
};

type ImportResult = {
  imported: number;
  failed: number;
  errors: { row: number; message: string }[];
};

function printWeighbillTicket(row: Weighbill) {
  const modeLabel =
    row.settlementMode === 'disposal_fee'
      ? '处置费收入（焚烧厂付费）'
      : '原渣采购（向焚烧厂付费）';
  const voidBadge =
    row.status === 'void'
      ? `<span class="stamp-void">已作废</span>`
      : '';
  const html = `
    <div class="voucher-header">
      <h1 class="voucher-title">炉渣过磅称重单${voidBadge}</h1>
      <div class="voucher-sub">秦望环保炉渣处置 ERP · 进厂计量结算凭证</div>
    </div>
    <div class="meta-row">
      <span><strong>磅单号：</strong>${escapeHtml(row.weighbillNo)}</span>
      <span><strong>业务日期：</strong>${escapeHtml(row.businessDate)}</span>
      <span><strong>打印时间：</strong>${escapeHtml(new Date().toLocaleString('zh-CN'))}</span>
    </div>
    <table>
      <tbody>
        <tr>
          <th>车牌号</th>
          <td>${escapeHtml(row.plateNo)}</td>
          <th>来源垃圾焚烧厂</th>
          <td>${escapeHtml(row.sourceName)}</td>
        </tr>
        <tr>
          <th>毛重（吨）</th>
          <td class="num">${escapeHtml(row.grossTons)}</td>
          <th>皮重（吨）</th>
          <td class="num">${escapeHtml(row.tareTons)}</td>
        </tr>
        <tr>
          <th>湿基净重（吨）</th>
          <td class="num"><strong>${escapeHtml(row.netTons)}</strong></td>
          <th>含水率（%）</th>
          <td class="num">${escapeHtml(row.moisturePct)}%</td>
        </tr>
        <tr>
          <th>折干重（吨）</th>
          <td class="num"><strong>${escapeHtml(row.dryTons)}</strong></td>
          <th>结算模式</th>
          <td>${escapeHtml(modeLabel)}</td>
        </tr>
        <tr>
          <th>结算单价（元/吨）</th>
          <td class="num">¥${escapeHtml(row.unitPrice)}</td>
          <th>结算金额（元）</th>
          <td class="num"><strong>¥${escapeHtml(row.amount)}</strong></td>
        </tr>
        <tr>
          <th>备注 / 作废说明</th>
          <td colspan="3">${escapeHtml([row.notes, row.voidReason ? `作废原因：${row.voidReason}` : ''].filter(Boolean).join('；') || '—')}</td>
        </tr>
      </tbody>
    </table>
    <div class="sign-grid">
      <div class="sign-item">司磅员签字：</div>
      <div class="sign-item">运输司机签字：</div>
      <div class="sign-item">堆场仓管签字：</div>
      <div class="sign-item">财务/复核签字：</div>
    </div>
  `;
  printHtmlVoucher(`过磅单-${row.weighbillNo}`, html);
}

export default function ProductionWeighbillsPage() {
  const api = useApiClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const urlSubjectId = params.get('subjectId') ?? '';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchText, setSearchText] = useState('');

  const { can: canManageProd } = useCan({
    resource: { type: 'settings', id: 'production' },
    action: 'manage',
  });
  const { can: canReportWeighbill } = useCan({
    resource: { type: 'settings', id: 'production' },
    action: 'report',
  });
  const { can: canManageFinance } = useCan({
    resource: { type: 'settings', id: 'finance' },
    action: 'manage',
  });
  const { can: canWarehouseCreate } = useCan({
    resource: { type: 'composite', id: 'warehouse.documents' },
    action: 'create',
  });
  const { can: canViewInbounds } = useCan({
    resource: { type: 'page', id: 'warehouse-inbounds' },
    action: 'access',
  });
  const canCreateWeighbill = canManageProd || canReportWeighbill;
  const canVoidWeighbill = canManageProd || canManageFinance;
  const canCreateInbound = canCreateWeighbill || canWarehouseCreate;

  const setup = useQuery({
    retry: false,
    queryKey: ['slag-weighbill-options', urlSubjectId],
    queryFn: ({ signal }) =>
      api.request<{ data: SlagOptions }>({
        path: 'slag/options',
        query: urlSubjectId ? { subjectId: urlSubjectId } : {},
        signal,
      }),
  });

  const units = setup.data?.data.units ?? [];
  const warehouses = setup.data?.data.warehouses ?? [];
  const skus = setup.data?.data.skus ?? [];
  const subjectId = urlSubjectId || units[0]?.subjectId || '';
  const companyWarehouses = warehouses.filter((w) => !subjectId || w.subjectId === subjectId);
  const slagSkuDefault =
    skus.find((s) => s.code.toUpperCase().includes('SLAG'))?.id ?? skus[0]?.id ?? '';

  const list = useQuery({
    retry: false,
    queryKey: ['slag-weighbills', subjectId, dateFrom, dateTo, searchText],
    queryFn: ({ signal }) =>
      api.request<WeighbillListResult>({
        path: 'slag/weighbills',
        query: {
          ...(subjectId ? { subjectId } : {}),
          ...(dateFrom ? { dateFrom } : {}),
          ...(dateTo ? { dateTo } : {}),
          ...(searchText.trim() ? { q: searchText.trim() } : {}),
        },
        signal,
      }),
  });

  const [open, setOpen] = useState(false);
  const [voidRow, setVoidRow] = useState<Weighbill | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importCsvText, setImportCsvText] = useState('');
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  const [form, setForm] = useState<{
    businessDate: string;
    plateNo: string;
    sourceName: string;
    grossTons: string;
    tareTons: string;
    moisturePct: string;
    settlementMode: 'disposal_fee' | 'purchase_cost';
    unitPrice: string;
    warehouseId: string;
    skuId: string;
    autoSettlement: boolean;
    notes: string;
  }>(() => ({
    businessDate: businessDate(),
    plateNo: '',
    sourceName: '',
    grossTons: '',
    tareTons: '',
    moisturePct: '18',
    settlementMode: 'disposal_fee',
    unitPrice: '45',
    warehouseId: '',
    skuId: '',
    autoSettlement: true,
    notes: '',
  }));

  const gross = Number(form.grossTons) || 0;
  const tare = Number(form.tareTons) || 0;
  const moisture = Number(form.moisturePct) || 0;
  const price = Number(form.unitPrice) || 0;
  const previewNet = Math.max(0, Math.round((gross - tare) * 1000) / 1000);
  const previewDry = Math.round(previewNet * (1 - moisture / 100) * 1000) / 1000;
  const previewAmt = Math.round(previewNet * price * 100) / 100;

  const create = useMutation({
    mutationFn: () =>
      api.request<{ data: Weighbill }>({
        path: 'slag/weighbills',
        method: 'POST',
        json: {
          subjectId,
          unitId: units.find((u) => u.subjectId === subjectId)?.id ?? null,
          businessDate: form.businessDate,
          plateNo: form.plateNo.trim(),
          sourceName: form.sourceName.trim(),
          skuId: form.skuId || slagSkuDefault || null,
          warehouseId: form.warehouseId || companyWarehouses[0]?.id || null,
          grossTons: gross,
          tareTons: tare,
          moisturePct: moisture,
          settlementMode: form.settlementMode,
          unitPrice: price,
          autoSettlement: form.autoSettlement,
          notes: form.notes.trim() || null,
        },
      }),
    onSuccess: (res) => {
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['slag-weighbills'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-summary'] });
      toaster.show({
        type: 'success',
        title: `原渣磅单 ${res.data.weighbillNo} 已登记`,
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '登记过磅单失败',
      });
    },
  });

  const inbound = useMutation({
    mutationFn: (id: string) =>
      api.request<{ data: Weighbill }>({
        path: `slag/weighbills/${id}/inbound`,
        method: 'POST',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['slag-weighbills'] });
      toaster.show({
        type: 'success',
        title: '已生成原渣生产入库草稿，请前往仓库入库单过账。',
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '生成入库草稿失败',
      });
    },
  });

  const voidMutation = useMutation({
    mutationFn: () => {
      if (!voidRow) throw new Error('未选择磅单');
      return api.request<{ data: Weighbill }>({
        path: `slag/weighbills/${voidRow.id}/void`,
        method: 'POST',
        json: { reason: voidReason.trim() },
      });
    },
    onSuccess: () => {
      setVoidRow(null);
      setVoidReason('');
      void queryClient.invalidateQueries({ queryKey: ['slag-weighbills'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-payables'] });
      toaster.show({ type: 'success', title: '过磅单已作废并记入审计日志' });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '作废过磅单失败',
      });
    },
  });

  const importMutation = useMutation({
    mutationFn: () => {
      const records = parseCsvRecords(importCsvText);
      if (records.length < 2) {
        throw new Error('CSV 至少需要包含表头和 1 行数据。');
      }
      const rows = records.slice(1).map((cols) => ({
        businessDate: cols[0] ?? '',
        plateNo: cols[1] ?? '',
        sourceName: cols[2] ?? '',
        grossTons: Number(cols[3] ?? 0),
        tareTons: Number(cols[4] ?? 0),
        moisturePct: Number(cols[5] ?? 0),
        settlementMode:
          cols[6] === 'purchase_cost' || cols[6] === '原渣采购'
            ? ('purchase_cost' as const)
            : ('disposal_fee' as const),
        unitPrice: Number(cols[7] ?? 0),
        autoSettlement: cols[8] !== 'false' && cols[8] !== '否',
        notes: cols[9] || null,
      }));
      return api.request<{ data: ImportResult }>({
        path: 'slag/weighbills/import',
        method: 'POST',
        json: {
          subjectId,
          warehouseId: companyWarehouses[0]?.id ?? null,
          skuId: slagSkuDefault || null,
          rows,
        },
      });
    },
    onSuccess: (res) => {
      setImportResult(res.data);
      void queryClient.invalidateQueries({ queryKey: ['slag-weighbills'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-summary'] });
      toaster.show({
        type: res.data.failed > 0 ? 'warning' : 'success',
        title: `批量导入完成：成功 ${res.data.imported} 条，失败 ${res.data.failed} 条`,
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
    if (
      !subjectId ||
      !form.plateNo.trim() ||
      !form.sourceName.trim() ||
      gross <= 0 ||
      tare < 0 ||
      gross <= tare
    ) {
      toaster.show({
        type: 'error',
        title: '请填写完整的车牌号、焚烧厂来源，且毛重需大于 0 并大于皮重。',
      });
      return;
    }
    if (moisture < 0 || moisture > 80 || price < 0) {
      toaster.show({
        type: 'error',
        title: '含水率需在 0%～80% 之间，且单价不能为负数。',
      });
      return;
    }
    create.mutate();
  };

  const handleVoidSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (voidReason.trim().length < 2) {
      toaster.show({ type: 'warning', title: '请填写至少 2 个字的作废原因。' });
      return;
    }
    voidMutation.mutate();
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

  const items = list.data?.data.items ?? [];
  const summary = list.data?.data.summary ?? {
    count: 0,
    netTons: 0,
    dryTons: 0,
    disposalFeeAmount: 0,
    purchaseCostAmount: 0,
  };

  const handleExportCsv = () => {
    const csv = buildExcelCsv(items, [
      { key: 'weighbillNo', label: '磅单号' },
      { key: 'businessDate', label: '业务日期' },
      { key: 'plateNo', label: '车牌号' },
      { key: 'sourceName', label: '来源焚烧厂' },
      { key: 'grossTons', label: '毛重(吨)' },
      { key: 'tareTons', label: '皮重(吨)' },
      { key: 'netTons', label: '湿基净重(吨)' },
      { key: 'moisturePct', label: '含水率(%)' },
      { key: 'dryTons', label: '折干重(吨)' },
      {
        key: 'settlementMode',
        label: '结算模式',
        value: (r) => (r.settlementMode === 'disposal_fee' ? '处置费收入' : '原渣采购'),
      },
      { key: 'unitPrice', label: '单价(元/吨)' },
      { key: 'amount', label: '金额(元)' },
      {
        key: 'status',
        label: '状态',
        value: (r) => (r.status === 'void' ? '已作废' : '正常'),
      },
      { key: 'notes', label: '备注' },
    ]);
    downloadCsvFile(`原渣过磅台账-${businessDate()}.csv`, csv);
  };

  const handleDownloadTemplate = () => {
    const template = buildExcelCsv(
      [
        {
          businessDate: businessDate(),
          plateNo: '沪A·88612',
          sourceName: '老港再生能源利用中心',
          grossTons: '42.500',
          tareTons: '12.500',
          moisturePct: '18',
          settlementMode: 'disposal_fee',
          unitPrice: '45.00',
          autoSettlement: 'true',
          notes: '示例行（请按此格式填写）',
        },
      ],
      [
        { key: 'businessDate', label: '业务日期(YYYY-MM-DD)' },
        { key: 'plateNo', label: '车牌号' },
        { key: 'sourceName', label: '来源焚烧厂' },
        { key: 'grossTons', label: '毛重(吨)' },
        { key: 'tareTons', label: '皮重(吨)' },
        { key: 'moisturePct', label: '含水率(%)' },
        { key: 'settlementMode', label: '结算模式(disposal_fee/purchase_cost)' },
        { key: 'unitPrice', label: '单价(元/吨)' },
        { key: 'autoSettlement', label: '自动生成财务结算(true/false)' },
        { key: 'notes', label: '备注' },
      ],
    );
    downloadCsvFile('原渣过磅导入模板.csv', template);
  };

  return (
    <PageContainer>
      <PageHeader
        title='原渣过磅进厂'
        description='记录焚烧电厂原渣过磅称重、含水率折干重、处置费/采购结算，支持打印过磅三联单、Excel导出与批量导入。'
        actions={
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              variant='outline'
              size='icon'
              aria-label='刷新'
              onClick={() => void list.refetch()}
            >
              <RefreshCw className='size-4' />
            </Button>
            <Button
              variant='outline'
              disabled={items.length === 0}
              onClick={handleExportCsv}
            >
              <Download className='size-4' />
              导出 Excel
            </Button>
            {canCreateWeighbill ? (
              <Button
                variant='outline'
                disabled={!subjectId}
                onClick={() => {
                  setImportResult(null);
                  setImportOpen(true);
                }}
              >
                <Upload className='size-4' />
                批量导入
              </Button>
            ) : null}
            {canCreateWeighbill ? (
              <Button
                disabled={!subjectId}
                onClick={() => {
                  setForm((old) => ({
                    ...old,
                    warehouseId: old.warehouseId || companyWarehouses[0]?.id || '',
                    skuId: old.skuId || slagSkuDefault,
                  }));
                  setOpen(true);
                }}
              >
                <Plus className='size-4' />
                登记过磅单
              </Button>
            ) : null}
          </div>
        }
      />

      <ReadOnlyNotice canManage={canCreateWeighbill} canApprove={canCreateInbound} />

      <div className='flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3'>
        <label className='grid gap-1 text-xs'>
          <span className='text-muted-foreground'>起始日期</span>
          <Input
            type='date'
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className='h-8 w-36'
          />
        </label>
        <label className='grid gap-1 text-xs'>
          <span className='text-muted-foreground'>截止日期</span>
          <Input
            type='date'
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className='h-8 w-36'
          />
        </label>
        <label className='grid gap-1 text-xs'>
          <span className='text-muted-foreground'>搜索（磅单号 / 车牌 / 电厂）</span>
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
            重置筛选
          </Button>
        ) : null}
      </div>

      <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-4'>
        <Card>
          <CardContent className='py-4'>
            <div className='text-xs text-muted-foreground'>进厂车次</div>
            <div className='mt-1 text-2xl font-semibold tabular-nums'>
              {summary.count} 车
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className='py-4'>
            <div className='text-xs text-muted-foreground'>湿基净重</div>
            <div className='mt-1 text-2xl font-semibold tabular-nums'>
              {summary.netTons.toLocaleString()} 吨
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className='py-4'>
            <div className='text-xs text-muted-foreground'>折干重（扣含水率）</div>
            <div className='mt-1 text-2xl font-semibold tabular-nums'>
              {summary.dryTons.toLocaleString()} 吨
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className='py-4'>
            <div className='text-xs text-muted-foreground'>处置费收入 / 原渣采购</div>
            <div className='mt-1 text-2xl font-semibold tabular-nums'>
              ¥{summary.disposalFeeAmount.toLocaleString()}
              {summary.purchaseCostAmount > 0 ? (
                <span className='ml-2 text-sm font-normal text-muted-foreground'>
                  / 采 ¥{summary.purchaseCostAmount.toLocaleString()}
                </span>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className='overflow-x-auto rounded-lg border bg-card'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className='whitespace-nowrap'>磅单号</TableHead>
              <TableHead className='whitespace-nowrap'>日期</TableHead>
              <TableHead className='whitespace-nowrap'>车牌号</TableHead>
              <TableHead className='whitespace-nowrap'>来源焚烧厂</TableHead>
              <TableHead className='whitespace-nowrap text-right'>净重(吨)</TableHead>
              <TableHead className='whitespace-nowrap text-right'>含水率</TableHead>
              <TableHead className='whitespace-nowrap text-right'>折干重(吨)</TableHead>
              <TableHead className='whitespace-nowrap'>结算模式</TableHead>
              <TableHead className='whitespace-nowrap text-right'>金额(元)</TableHead>
              <TableHead className='whitespace-nowrap'>来源</TableHead>
              <TableHead className='whitespace-nowrap'>状态</TableHead>
              <TableHead className='sticky right-0 whitespace-nowrap bg-card text-right'>
                操作
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={12} className='py-10 text-center text-sm text-muted-foreground'>
                  <Scale className='mx-auto mb-2 size-6 opacity-50' />
                  暂无原渣过磅记录，点击右上角「登记过磅单」开始入厂称重。
                </TableCell>
              </TableRow>
            ) : (
              items.map((row) => {
                const isVoid = row.status === 'void';
                return (
                  <TableRow key={row.id} className={isVoid ? 'opacity-60' : undefined}>
                    <TableCell className='whitespace-nowrap font-mono text-xs'>
                      {row.weighbillNo}
                    </TableCell>
                    <TableCell className='whitespace-nowrap'>{row.businessDate}</TableCell>
                    <TableCell className='whitespace-nowrap font-medium'>{row.plateNo}</TableCell>
                    <TableCell className='max-w-[160px] truncate' title={row.sourceName}>
                      {row.sourceName}
                    </TableCell>
                    <TableCell className='whitespace-nowrap text-right tabular-nums'>
                      {row.netTons}
                    </TableCell>
                    <TableCell className='whitespace-nowrap text-right tabular-nums'>
                      {row.moisturePct}%
                    </TableCell>
                    <TableCell className='whitespace-nowrap text-right tabular-nums'>
                      {row.dryTons}
                    </TableCell>
                    <TableCell className='whitespace-nowrap'>
                      <Badge variant={row.settlementMode === 'disposal_fee' ? 'secondary' : 'outline'}>
                        {row.settlementMode === 'disposal_fee' ? '处置费收入' : '原渣采购'}
                      </Badge>
                    </TableCell>
                    <TableCell className='whitespace-nowrap text-right tabular-nums'>
                      ¥{Number(row.amount).toLocaleString()}
                    </TableCell>
                    <TableCell className='whitespace-nowrap'>
                      <Badge
                        variant={row.sourceChannel === 'device' ? 'default' : 'outline'}
                        title={row.deviceId ? `地磅设备：${row.deviceId}` : undefined}
                      >
                        {row.sourceChannel === 'device'
                          ? '地磅直采'
                          : row.sourceChannel === 'import'
                            ? '批量导入'
                            : '人工录入'}
                      </Badge>
                    </TableCell>
                    <TableCell className='whitespace-nowrap'>
                      <Badge variant={isVoid ? 'destructive' : 'outline'}>
                        {isVoid ? '已作废' : '有效'}
                      </Badge>
                    </TableCell>
                    <TableCell className='sticky right-0 whitespace-nowrap bg-card text-right'>
                      <div className='inline-flex items-center gap-1.5'>
                        <Button
                          size='sm'
                          variant='ghost'
                          title='打印过磅三联单'
                          onClick={() => printWeighbillTicket(row)}
                        >
                          <Printer className='size-3.5' />
                          打印
                        </Button>
                        {!isVoid ? (
                          row.stockDocumentId ? (
                            canViewInbounds ? (
                              <Link
                                className='text-xs text-primary hover:underline'
                                to={`/functions/warehouse/inbounds/${row.stockDocumentId}`}
                              >
                                查看入库单
                              </Link>
                            ) : (
                              <Badge variant='secondary'>已推入库草稿</Badge>
                            )
                          ) : canCreateInbound ? (
                            <Button
                              size='sm'
                              variant='outline'
                              disabled={inbound.isPending}
                              onClick={() => inbound.mutate(row.id)}
                            >
                              <PackagePlus className='size-3.5' />
                              入库草稿
                            </Button>
                          ) : null
                        ) : null}
                        {!isVoid && canVoidWeighbill ? (
                          <Button
                            size='sm'
                            variant='ghost'
                            className='text-destructive hover:text-destructive'
                            onClick={() => {
                              setVoidRow(row);
                              setVoidReason('');
                            }}
                          >
                            <Ban className='size-3.5' />
                            作废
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

      {/* Create weighbill dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className='max-w-xl'>
          <DialogHeader>
            <DialogTitle>登记原渣过磅进厂单</DialogTitle>
            <DialogDescription>
              服务端采用定点十进制精确计算净重、折干重与结算金额，已锁账月份自动拦截。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className='grid gap-3 sm:grid-cols-2'>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>业务日期</span>
              <Input
                type='date'
                value={form.businessDate}
                onChange={(e) => setForm({ ...form, businessDate: e.target.value })}
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>车牌号 *</span>
              <Input
                placeholder='如 沪A·88612'
                value={form.plateNo}
                onChange={(e) => setForm({ ...form, plateNo: e.target.value })}
                required
              />
            </label>
            <label className='grid gap-1 text-sm sm:col-span-2'>
              <span className='text-muted-foreground'>来源垃圾焚烧厂 *</span>
              <Input
                placeholder='如 老港再生能源利用中心'
                value={form.sourceName}
                onChange={(e) => setForm({ ...form, sourceName: e.target.value })}
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>毛重（吨）*</span>
              <Input
                type='number'
                step='0.001'
                value={form.grossTons}
                onChange={(e) => setForm({ ...form, grossTons: e.target.value })}
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>皮重（吨）*</span>
              <Input
                type='number'
                step='0.001'
                value={form.tareTons}
                onChange={(e) => setForm({ ...form, tareTons: e.target.value })}
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>含水率（0~80%）</span>
              <Input
                type='number'
                step='0.1'
                value={form.moisturePct}
                onChange={(e) => setForm({ ...form, moisturePct: e.target.value })}
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>结算模式</span>
              <select
                className={nativeSelectClass}
                value={form.settlementMode}
                onChange={(e) =>
                  setForm({
                    ...form,
                    settlementMode: e.target.value as 'disposal_fee' | 'purchase_cost',
                  })
                }
              >
                <option value='disposal_fee'>处置费收入（焚烧厂付费）</option>
                <option value='purchase_cost'>原渣采购（向焚烧厂付费）</option>
              </select>
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>单价（元/吨）</span>
              <Input
                type='number'
                step='0.01'
                value={form.unitPrice}
                onChange={(e) => setForm({ ...form, unitPrice: e.target.value })}
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>入库原料堆场</span>
              <select
                className={nativeSelectClass}
                value={form.warehouseId}
                onChange={(e) => setForm({ ...form, warehouseId: e.target.value })}
              >
                <option value=''>请选择仓库</option>
                {companyWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <div className='rounded-md bg-muted/40 px-3 py-2 text-xs sm:col-span-2'>
              实时测算：净重 <strong>{previewNet} 吨</strong> · 折干重{' '}
              <strong>{previewDry} 吨</strong> · 结算金额{' '}
              <strong>¥{previewAmt.toLocaleString()}</strong>
            </div>
            <label className='flex items-center gap-2 text-xs sm:col-span-2'>
              <input
                type='checkbox'
                checked={form.autoSettlement}
                onChange={(e) => setForm({ ...form, autoSettlement: e.target.checked })}
              />
              同时生成财务结算台账记录（处置费应收 / 原渣应付）
            </label>
            <DialogFooter className='sm:col-span-2'>
              <Button type='button' variant='outline' onClick={() => setOpen(false)}>
                取消
              </Button>
              <Button type='submit' disabled={create.isPending}>
                {create.isPending ? '保存中…' : '保存磅单'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Void weighbill dialog */}
      <Dialog open={Boolean(voidRow)} onOpenChange={(o) => !o && setVoidRow(null)}>
        <DialogContent className='max-w-md'>
          <DialogHeader>
            <DialogTitle>作废过磅单 · {voidRow?.weighbillNo}</DialogTitle>
            <DialogDescription>
              遵循审计留痕规范，过磅单不可物理删除；作废后将保留原单记录、同步作废未核销关联结算并记入审计日志。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleVoidSubmit} className='grid gap-3'>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>作废原因 *</span>
              <Input
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder='如 车牌/毛重录入错误，已重新过磅'
                required
              />
            </label>
            <DialogFooter>
              <Button type='button' variant='outline' onClick={() => setVoidRow(null)}>
                取消
              </Button>
              <Button
                type='submit'
                variant='destructive'
                disabled={voidMutation.isPending}
              >
                {voidMutation.isPending ? '处理中…' : '确认作废'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Bulk CSV import dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className='max-w-2xl'>
          <DialogHeader>
            <DialogTitle>批量导入原渣过磅单（CSV）</DialogTitle>
            <DialogDescription>
              支持 Excel 另存为 UTF-8 CSV 上传或直接粘贴，服务端逐行校验毛皮重、含水率及月结锁账状态。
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
              placeholder='可直接粘贴 CSV 内容（第一行为表头）…'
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
    </PageContainer>
  );
}
