import { useState, type FormEvent, type ReactElement } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  CheckCircle2,
  Coins,
  Plus,
  ReceiptText,
  RefreshCw,
  Scale,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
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

type FinanceSummary = {
  intakeNetTons: number;
  intakeDryTons: number;
  processedTons: number;
  disposalFeeRevenue: number;
  rawSlagPurchaseCost: number;
  salesOrderAmount: number;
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
  counterpartyName: string;
  direction: 'payable' | 'receivable';
  businessDate: string;
  dueDate: string | null;
  amount: string;
  paidAmount: string;
  invoiceNo: string | null;
  status: 'open' | 'partial' | 'paid' | 'void';
  notes: string | null;
};

const statusLabel: Record<string, string> = {
  open: '未核销',
  partial: '部分核销',
  paid: '已结清',
  void: '已作废',
};

const sourceLabel: Record<string, string> = {
  purchase_order: '采购订单',
  slag_weighbill: '原渣磅单',
  manual: '手工登记',
};

export function FinanceOverviewPage(): ReactElement {
  const api = useApiClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const subjectId = params.get('subjectId') ?? '';

  const summaryQuery = useQuery({
    retry: false,
    queryKey: ['finance-summary', subjectId],
    queryFn: ({ signal }) =>
      api.request<{ data: FinanceSummary }>({
        path: 'finance/summary',
        query: subjectId ? { subjectId } : {},
        signal,
      }),
  });

  const payablesQuery = useQuery({
    retry: false,
    queryKey: ['finance-payables', subjectId],
    queryFn: ({ signal }) =>
      api.request<{ data: { items: PayableRow[] } }>({
        path: 'finance/payables',
        query: subjectId ? { subjectId } : {},
        signal,
      }),
  });

  const [createOpen, setCreateOpen] = useState(false);
  const [settleRow, setSettleRow] = useState<PayableRow | null>(null);
  const [form, setForm] = useState({
    counterpartyName: '',
    direction: 'payable' as 'payable' | 'receivable',
    businessDate: businessDate(),
    dueDate: '',
    amount: '',
    invoiceNo: '',
    notes: '',
  });
  const [settleForm, setSettleForm] = useState({
    amount: '',
    invoiceNo: '',
    notes: '',
  });

  const syncPo = useMutation({
    mutationFn: () =>
      api.request<{ data: { created: number } }>({
        path: 'finance/payables/sync-po',
        method: 'POST',
        json: { subjectId },
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['finance-payables'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-summary'] });
      toaster.show({
        type: 'success',
        title:
          res.data.created > 0
            ? `已从采购订单同步生成 ${res.data.created} 条应付记录`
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
          invoiceNo: form.invoiceNo.trim() || null,
          notes: form.notes.trim() || null,
        },
      }),
    onSuccess: (res) => {
      setCreateOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['finance-payables'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-summary'] });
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
      void queryClient.invalidateQueries({ queryKey: ['finance-payables'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-summary'] });
      toaster.show({ type: 'success', title: '核销收付款已入账' });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '核销失败',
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

  const s = summaryQuery.data?.data;
  const items = payablesQuery.data?.data.items ?? [];
  const companyQuery = subjectId ? `?subjectId=${subjectId}` : '';

  return (
    <PageContainer>
      <PageHeader
        title='财务结算与炉渣成本中心'
        description='统筹原渣处置费结算、采购应付核销、销售应收联动与单吨炉渣处理成本效益分析。'
        actions={
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              variant='outline'
              size='icon'
              aria-label='刷新'
              onClick={() => {
                void summaryQuery.refetch();
                void payablesQuery.refetch();
              }}
            >
              <RefreshCw className='size-4' />
            </Button>
            {subjectId ? (
              <Button
                variant='outline'
                disabled={syncPo.isPending}
                onClick={() => syncPo.mutate()}
              >
                同步采购订单应付
              </Button>
            ) : null}
            <Button
              disabled={!subjectId}
              onClick={() => setCreateOpen(true)}
            >
              <Plus className='size-4' />
              登记应付款 / 处置费
            </Button>
          </div>
        }
      />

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
                金属成品（破碎铁/铁粉/火烧铝/铜砂）与水洗尾砂销售收款与开票。
              </CardDescription>
            </div>
            <Button
              variant='outline'
              size='sm'
              nativeButton={false}
              render={<Link to={`/functions/sales/receivables${companyQuery}`} />}
            >
              进入应收台账
              <ArrowUpRight className='size-3.5' />
            </Button>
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
            <Button
              variant='outline'
              size='sm'
              nativeButton={false}
              render={<Link to={`/functions/production/weighbills${companyQuery}`} />}
            >
              进入原渣过磅
              <ArrowUpRight className='size-3.5' />
            </Button>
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
            支持采购订单一键同步应付、原渣磅单自动入账、发票号登记与分期收付款核销。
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
                  <TableHead className='whitespace-nowrap text-right'>应付/应收(元)</TableHead>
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
                    <TableCell colSpan={10} className='py-8 text-center text-sm text-muted-foreground'>
                      暂无结算记录，可点击右上角「同步采购订单应付」或「登记应付款 / 处置费」。
                    </TableCell>
                  </TableRow>
                ) : (
                  items.map((row) => {
                    const remaining = Math.max(
                      0,
                      Math.round((Number(row.amount) - Number(row.paidAmount)) * 100) / 100,
                    );
                    return (
                      <TableRow key={row.id}>
                        <TableCell className='whitespace-nowrap font-mono text-xs'>
                          {row.payableNo}
                        </TableCell>
                        <TableCell className='whitespace-nowrap'>
                          <Badge variant={row.direction === 'receivable' ? 'secondary' : 'outline'}>
                            {row.direction === 'receivable' ? '处置费应收' : '采购应付'}
                          </Badge>
                        </TableCell>
                        <TableCell className='whitespace-nowrap text-xs text-muted-foreground'>
                          {sourceLabel[row.sourceType] ?? row.sourceType}
                        </TableCell>
                        <TableCell className='max-w-[160px] truncate' title={row.counterpartyName}>
                          {row.counterpartyName}
                        </TableCell>
                        <TableCell className='whitespace-nowrap'>{row.businessDate}</TableCell>
                        <TableCell className='whitespace-nowrap text-right tabular-nums'>
                          ¥{Number(row.amount).toLocaleString()}
                        </TableCell>
                        <TableCell className='whitespace-nowrap text-right tabular-nums'>
                          ¥{Number(row.paidAmount).toLocaleString()}
                        </TableCell>
                        <TableCell className='max-w-[120px] truncate font-mono text-xs'>
                          {row.invoiceNo || '—'}
                        </TableCell>
                        <TableCell className='whitespace-nowrap'>
                          <Badge variant={row.status === 'paid' ? 'default' : 'outline'}>
                            {statusLabel[row.status] ?? row.status}
                          </Badge>
                        </TableCell>
                        <TableCell className='sticky right-0 whitespace-nowrap bg-card text-right'>
                          {row.status !== 'paid' && row.status !== 'void' ? (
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
                            <span className='text-xs text-muted-foreground'>已结清</span>
                          )}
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

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className='max-w-lg'>
          <DialogHeader>
            <DialogTitle>登记应付款 / 炉渣处置费结算单</DialogTitle>
            <DialogDescription>登记采购应付、外协维修费或焚烧厂炉渣处置费应收。</DialogDescription>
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
              <span className='text-muted-foreground'>金额（元）*</span>
              <Input
                type='number'
                step='0.01'
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                required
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
            <label className='grid gap-1 text-sm'>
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
    </PageContainer>
  );
}

export default FinanceOverviewPage;
