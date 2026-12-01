import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PackagePlus, Plus, RefreshCw, Scale } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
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
import type { ProductionSetup } from './model.js';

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
};

export default function ProductionWeighbillsPage() {
  const api = useApiClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const urlSubjectId = params.get('subjectId') ?? '';

  const setup = useQuery({
    retry: false,
    queryKey: ['production-weighbill-setup'],
    queryFn: ({ signal }) =>
      api.request<{ data: ProductionSetup }>({ path: 'production/setup', signal }),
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
    queryKey: ['slag-weighbills', subjectId],
    queryFn: ({ signal }) =>
      api.request<WeighbillListResult>({
        path: 'slag/weighbills',
        query: subjectId ? { subjectId } : {},
        signal,
      }),
  });

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    businessDate: businessDate(),
    plateNo: '',
    sourceName: '',
    grossTons: '',
    tareTons: '',
    moisturePct: '18',
    settlementMode: 'disposal_fee' as 'disposal_fee' | 'purchase_cost',
    unitPrice: '45',
    warehouseId: '',
    skuId: '',
    autoSettlement: true,
    notes: '',
  });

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
    if (moisture < 0 || moisture >= 100 || price < 0) {
      toaster.show({
        type: 'error',
        title: '含水率需在 0%～99.9% 之间，且单价不能为负数。',
      });
      return;
    }
    create.mutate();
  };

  const items = list.data?.data.items ?? [];
  const summary = list.data?.data.summary ?? {
    count: 0,
    netTons: 0,
    dryTons: 0,
    disposalFeeAmount: 0,
    purchaseCostAmount: 0,
  };

  return (
    <PageContainer>
      <PageHeader
        title='原渣过磅进厂'
        description='记录焚烧电厂原渣过磅称重、含水率折干重、处置费/采购结算，并一键生成原料堆场入库草稿。'
        actions={
          <div className='flex items-center gap-2'>
            <Button
              variant='outline'
              size='icon'
              aria-label='刷新'
              onClick={() => void list.refetch()}
            >
              <RefreshCw className='size-4' />
            </Button>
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
          </div>
        }
      />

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
              <TableHead className='sticky right-0 whitespace-nowrap bg-card text-right'>
                操作
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={10} className='py-10 text-center text-sm text-muted-foreground'>
                  <Scale className='mx-auto mb-2 size-6 opacity-50' />
                  暂无原渣过磅记录，点击右上角「登记过磅单」开始入厂称重。
                </TableCell>
              </TableRow>
            ) : (
              items.map((row) => (
                <TableRow key={row.id}>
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
                  <TableCell className='sticky right-0 whitespace-nowrap bg-card text-right'>
                    {row.stockDocumentId ? (
                      <Link
                        className='text-sm text-primary hover:underline'
                        to={`/functions/warehouse/inbounds/${row.stockDocumentId}`}
                      >
                        查看入库单
                      </Link>
                    ) : (
                      <Button
                        size='sm'
                        variant='outline'
                        disabled={inbound.isPending}
                        onClick={() => inbound.mutate(row.id)}
                      >
                        <PackagePlus className='size-3.5' />
                        生成入库草稿
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className='max-w-xl'>
          <DialogHeader>
            <DialogTitle>登记原渣过磅进厂单</DialogTitle>
            <DialogDescription>
              自动计算净重、含水率折干重与结算金额，可一键同步财务台账。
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
                step='0.01'
                value={form.grossTons}
                onChange={(e) => setForm({ ...form, grossTons: e.target.value })}
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>皮重（吨）*</span>
              <Input
                type='number'
                step='0.01'
                value={form.tareTons}
                onChange={(e) => setForm({ ...form, tareTons: e.target.value })}
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>含水率（%）</span>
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
    </PageContainer>
  );
}
