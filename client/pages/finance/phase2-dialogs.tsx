import { useState, type ReactElement } from 'react';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, Download, FileSpreadsheet, Sparkles } from 'lucide-react';
import { Badge } from '#components/ui/badge';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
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

type SkuCostRow = {
  skuId: string;
  skuCode: string;
  skuName: string;
  inboundQty: number;
  inboundCost: number;
  outboundQty: number;
  outboundCost: number;
  endingQty: number;
  endingAvgUnitCost: number;
  endingValue: number;
};

type CostReport = {
  subjectId: string;
  period: string | null;
  items: SkuCostRow[];
  totals: {
    inboundCost: number;
    outboundCost: number;
    endingValue: number;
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

const voucherStatusLabel: Record<string, string> = {
  draft: '草稿',
  posted: '已过账',
  exported: '已导出外部总账',
  void: '已作废',
};

export function MovingAverageCostDialog({
  open,
  onOpenChange,
  subjectId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subjectId: string;
}): ReactElement {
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
      { key: 'skuCode', label: '物料编码' },
      { key: 'skuName', label: '物料名称' },
      { key: 'inboundQty', label: '累计入库(吨)' },
      { key: 'inboundCost', label: '入库成本(元)' },
      { key: 'outboundQty', label: '累计出库(吨)' },
      { key: 'outboundCost', label: '结转出库成本(元)' },
      { key: 'endingQty', label: '期末结存(吨)' },
      { key: 'endingAvgUnitCost', label: '移动加权均价(元/吨)' },
      { key: 'endingValue', label: '期末库存成本(元)' },
    ]);
    downloadCsvFile(`移动加权平均成本核算-${period || '全部'}.csv`, csv);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-w-4xl'>
        <DialogHeader>
          <DialogTitle className='flex items-center gap-2'>
            <Calculator className='size-4 text-primary' />
            移动加权平均库存成本核算
          </DialogTitle>
          <DialogDescription>
            按已过账入出库流水时间顺序精确计算各物料移动加权单位成本、本期结转出库成本与期末库存价值。
          </DialogDescription>
        </DialogHeader>
        <div className='flex flex-wrap items-end justify-between gap-2'>
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>截止会计期间</span>
            <Input
              type='month'
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className='h-8 w-40'
            />
          </label>
          <div className='flex items-center gap-3 text-xs text-muted-foreground'>
            <span>
              入库成本：<strong>¥{(report?.totals.inboundCost ?? 0).toLocaleString()}</strong>
            </span>
            <span>
              结转出库成本：<strong>¥{(report?.totals.outboundCost ?? 0).toLocaleString()}</strong>
            </span>
            <span>
              期末结存成本：<strong>¥{(report?.totals.endingValue ?? 0).toLocaleString()}</strong>
            </span>
            <Button
              size='sm'
              variant='outline'
              disabled={items.length === 0}
              onClick={handleExport}
            >
              <Download className='size-3.5' />
              导出 Excel
            </Button>
          </div>
        </div>
        <div className='max-h-[400px] overflow-auto rounded-md border'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>物料编码</TableHead>
                <TableHead>物料名称</TableHead>
                <TableHead className='text-right'>入库(吨)</TableHead>
                <TableHead className='text-right'>出库(吨)</TableHead>
                <TableHead className='text-right'>出库成本(元)</TableHead>
                <TableHead className='text-right'>期末结存(吨)</TableHead>
                <TableHead className='text-right'>加权均价(元/吨)</TableHead>
                <TableHead className='text-right'>期末总值(元)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className='py-8 text-center text-xs text-muted-foreground'>
                    所选期间暂无已过账入出库成本流水。
                  </TableCell>
                </TableRow>
              ) : (
                items.map((r) => (
                  <TableRow key={r.skuId}>
                    <TableCell className='font-mono text-xs'>{r.skuCode}</TableCell>
                    <TableCell>{r.skuName}</TableCell>
                    <TableCell className='text-right tabular-nums'>{r.inboundQty}</TableCell>
                    <TableCell className='text-right tabular-nums'>{r.outboundQty}</TableCell>
                    <TableCell className='text-right tabular-nums'>
                      ¥{r.outboundCost.toLocaleString()}
                    </TableCell>
                    <TableCell className='text-right tabular-nums'>{r.endingQty}</TableCell>
                    <TableCell className='text-right tabular-nums'>
                      ¥{r.endingAvgUnitCost.toLocaleString()}
                    </TableCell>
                    <TableCell className='text-right font-medium tabular-nums'>
                      ¥{r.endingValue.toLocaleString()}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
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
  const api = useApiClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState(() => businessDate().slice(0, 7));

  const listQuery = useQuery({
    retry: false,
    enabled: open && Boolean(subjectId),
    queryKey: ['finance-vouchers', subjectId, period],
    queryFn: ({ signal }) =>
      api.request<{ data: { items: VoucherRow[] } }>({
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
            ? `已按借贷平衡规则生成 ${period} 会计凭证 ${res.data.generated} 张`
            : `${period} 没有新的可生成业务凭证或均已导出`,
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '生成会计凭证失败',
      });
    },
  });

  const exportMutation = useMutation({
    mutationFn: (format: 'kingdee' | 'yonyou') =>
      api.request<{
        data: { filename: string; csv: string; count: number };
      }>({
        path: 'finance/vouchers/export',
        query: { subjectId, period, format },
      }),
    onSuccess: (res) => {
      if (res.data.count === 0) {
        toaster.show({ type: 'warning', title: '当前期间暂无凭证可导出，请先点击「一键生成本期凭证」。' });
        return;
      }
      downloadCsvFile(res.data.filename, res.data.csv);
      void queryClient.invalidateQueries({ queryKey: ['finance-vouchers'] });
      toaster.show({
        type: 'success',
        title: `已导出 ${res.data.count} 张凭证（${res.data.filename}）`,
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '导出凭证失败',
      });
    },
  });

  const vouchers = listQuery.data?.data.items ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-w-4xl'>
        <DialogHeader>
          <DialogTitle className='flex items-center gap-2'>
            <FileSpreadsheet className='size-4 text-primary' />
            标准会计凭证 & 金蝶 / 用友总账导出
          </DialogTitle>
          <DialogDescription>
            从原渣处置费、采购应付（含进项税）、销售应收回款与移动加权成本自动生成借贷平衡凭证，支持一键导出金蝶云星空 / 用友 U8·NC 导入模板。
          </DialogDescription>
        </DialogHeader>
        <div className='flex flex-wrap items-end justify-between gap-2'>
          <label className='grid gap-1 text-xs'>
            <span className='text-muted-foreground'>会计期间（YYYY-MM）</span>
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
                {generateMutation.isPending ? '生成中…' : '一键生成本期凭证'}
              </Button>
            ) : null}
            <Button
              size='sm'
              variant='outline'
              disabled={exportMutation.isPending || vouchers.length === 0}
              onClick={() => exportMutation.mutate('kingdee')}
            >
              <Download className='size-3.5' />
              导出金蝶云星空 CSV
            </Button>
            <Button
              size='sm'
              variant='outline'
              disabled={exportMutation.isPending || vouchers.length === 0}
              onClick={() => exportMutation.mutate('yonyou')}
            >
              <Download className='size-3.5' />
              导出用友 U8/NC CSV
            </Button>
          </div>
        </div>

        <div className='max-h-[420px] space-y-3 overflow-y-auto'>
          {vouchers.length === 0 ? (
            <div className='rounded-md border py-8 text-center text-xs text-muted-foreground'>
              {period} 尚无会计凭证，点击右上角「一键生成本期凭证」自动归集生成。
            </div>
          ) : (
            vouchers.map((v) => (
              <div key={v.id} className='rounded-md border'>
                <div className='flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-3 py-2 text-xs'>
                  <div className='flex items-center gap-2'>
                    <span className='font-mono font-semibold'>
                      {v.voucherWord}-{v.voucherNo}
                    </span>
                    <span className='text-muted-foreground'>{v.voucherDate}</span>
                    <span>{v.summary}</span>
                  </div>
                  <div className='flex items-center gap-2'>
                    <Badge variant='secondary'>
                      借 ¥{v.totalDebit} = 贷 ¥{v.totalCredit}
                    </Badge>
                    <Badge variant={v.status === 'exported' ? 'default' : 'outline'}>
                      {voucherStatusLabel[v.status] ?? v.status}
                    </Badge>
                  </div>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className='w-12'>行</TableHead>
                      <TableHead className='w-28'>科目编码</TableHead>
                      <TableHead>科目名称</TableHead>
                      <TableHead>摘要</TableHead>
                      <TableHead className='w-28 text-right'>借方(元)</TableHead>
                      <TableHead className='w-28 text-right'>贷方(元)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {v.lines.map((line) => (
                      <TableRow key={line.id}>
                        <TableCell className='text-xs'>{line.lineNo}</TableCell>
                        <TableCell className='font-mono text-xs'>{line.accountCode}</TableCell>
                        <TableCell className='text-xs'>{line.accountName}</TableCell>
                        <TableCell className='text-xs text-muted-foreground'>
                          {line.summary}
                        </TableCell>
                        <TableCell className='text-right font-mono text-xs'>
                          {Number(line.debitAmount) > 0 ? line.debitAmount : '—'}
                        </TableCell>
                        <TableCell className='text-right font-mono text-xs'>
                          {Number(line.creditAmount) > 0 ? line.creditAmount : '—'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
