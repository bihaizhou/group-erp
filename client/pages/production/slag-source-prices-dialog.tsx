import { useState, type FormEvent } from 'react';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { nativeSelectClass } from '#components/native-controls';
import { Spinner } from '#components/ui/spinner';
import { StatusBadge } from '#components/status-badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { businessDate } from '#lib/business-date';

export type SlagSourcePriceRow = {
  id: string;
  subjectId: string;
  sourceName: string;
  settlementMode: 'disposal_fee' | 'purchase_cost';
  unitPrice: string | null;
  taxRate?: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: string;
  notes: string | null;
};

const VAT_PRESETS = ['0', '3', '6', '9', '13'] as const;

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subjectId: string;
  canManage: boolean;
};

export function SlagSourcePricesDialog({
  open,
  onOpenChange,
  subjectId,
  canManage,
}: Props) {
  const { t } = useTranslation();
  const api = useApiClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [sourceName, setSourceName] = useState('');
  const [settlementMode, setSettlementMode] = useState<
    'disposal_fee' | 'purchase_cost'
  >('disposal_fee');
  const [unitPrice, setUnitPrice] = useState('');
  const [taxRate, setTaxRate] = useState('6');
  const [taxRateTouched, setTaxRateTouched] = useState(false);
  const [effectiveFrom, setEffectiveFrom] = useState(() => businessDate());
  const [effectiveTo, setEffectiveTo] = useState('');
  const [notes, setNotes] = useState('');

  const query = useQuery({
    retry: false,
    enabled: open && Boolean(subjectId),
    queryKey: ['slag-source-prices', subjectId],
    queryFn: ({ signal }) =>
      api.request<{
        data: { items: SlagSourcePriceRow[]; priceMasked: boolean };
      }>({
        path: 'slag/source-prices',
        query: { subjectId },
        signal,
      }),
  });

  const resetForm = () => {
    setEditingId(null);
    setSourceName('');
    setSettlementMode('disposal_fee');
    setUnitPrice('');
    setTaxRate('6');
    setTaxRateTouched(false);
    setEffectiveFrom(businessDate());
    setEffectiveTo('');
    setNotes('');
  };

  const save = useMutation({
    mutationFn: () =>
      api.request({
        path: 'slag/source-prices',
        method: 'POST',
        json: {
          ...(editingId ? { id: editingId } : {}),
          subjectId,
          sourceName: sourceName.trim(),
          settlementMode,
          unitPrice: Number(unitPrice),
          taxRate: Number(taxRate) || 0,
          effectiveFrom,
          effectiveTo: effectiveTo || null,
          notes: notes.trim() || null,
        },
      }),
    onSuccess: () => {
      resetForm();
      void queryClient.invalidateQueries({
        queryKey: ['slag-source-prices', subjectId],
      });
      toaster.show({
        type: 'success',
        title: t('production.weighbillUi.contractPriceSaved'),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('production.weighbillUi.contractPriceSaveFailed'),
      });
    },
  });

  const deactivate = useMutation({
    mutationFn: (id: string) =>
      api.request({
        path: `slag/source-prices/${id}`,
        method: 'DELETE',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['slag-source-prices', subjectId],
      });
      toaster.show({
        type: 'success',
        title: t('production.weighbillUi.contractPriceDeactivated'),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('production.weighbillUi.contractPriceSaveFailed'),
      });
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const numericPrice = Number(unitPrice);
    const numericTaxRate = taxRate.trim() === '' ? 0 : Number(taxRate);
    if (
      !subjectId ||
      !sourceName.trim() ||
      !effectiveFrom ||
      !Number.isFinite(numericPrice) ||
      numericPrice < 0
    ) {
      toaster.show({
        type: 'warning',
        title: t('production.weighbillUi.contractPriceValidation'),
      });
      return;
    }
    if (
      !Number.isFinite(numericTaxRate) ||
      numericTaxRate < 0 ||
      numericTaxRate > 50
    ) {
      toaster.show({
        type: 'warning',
        title: t('finance.center.contractTaxRateInvalid'),
      });
      return;
    }
    save.mutate();
  };

  const rows = query.data?.data.items ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-3xl'>
        <DialogHeader>
          <DialogTitle>
            {t('production.weighbillUi.contractPricesTitle')}
          </DialogTitle>
          <DialogDescription>
            {t('production.weighbillUi.contractPricesDesc')}
          </DialogDescription>
        </DialogHeader>

        {canManage ? (
          <form
            onSubmit={handleSubmit}
            className='grid gap-3 rounded-lg border bg-muted/20 p-3 sm:grid-cols-3'
          >
            <label className='grid gap-1 text-xs sm:col-span-2'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.fieldSourcePlant')}
              </span>
              <Input
                value={sourceName}
                onChange={(e) => setSourceName(e.target.value)}
                placeholder={t('production.weighbillUi.sourcePlantPlaceholder')}
                required
              />
            </label>
            <label className='grid gap-1 text-xs'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.colMode')}
              </span>
              <select
                className={nativeSelectClass}
                value={settlementMode}
                onChange={(e) => {
                  const nextMode = e.target.value as
                    'disposal_fee' | 'purchase_cost';
                  setSettlementMode(nextMode);
                  if (!editingId && !taxRateTouched) {
                    setTaxRate(nextMode === 'disposal_fee' ? '6' : '0');
                  }
                }}
              >
                <option value='disposal_fee'>
                  {t('production.weighbillUi.modeDisposal')}
                </option>
                <option value='purchase_cost'>
                  {t('production.weighbillUi.modePurchase')}
                </option>
              </select>
            </label>
            <label className='grid gap-1 text-xs'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.colUnitPrice')} *
              </span>
              <Input
                type='number'
                step='0.01'
                min='0'
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                placeholder='45.00'
                required
              />
            </label>
            <div className='grid gap-1 text-xs'>
              <label className='grid gap-1'>
                <span className='text-muted-foreground'>
                  {t('finance.center.contractTaxRate')}
                </span>
                <Input
                  type='number'
                  step='0.01'
                  min='0'
                  max='50'
                  value={taxRate}
                  onChange={(e) => {
                    setTaxRate(e.target.value);
                    setTaxRateTouched(true);
                  }}
                  placeholder='6'
                />
              </label>
              <div className='flex flex-wrap gap-1'>
                {VAT_PRESETS.map((rate) => (
                  <Button
                    key={rate}
                    type='button'
                    size='sm'
                    variant={
                      String(Number(taxRate)) === rate ? 'secondary' : 'outline'
                    }
                    className='h-6 px-1.5 text-[11px] tabular-nums'
                    onClick={() => {
                      setTaxRate(rate);
                      setTaxRateTouched(true);
                    }}
                  >
                    {rate}%
                  </Button>
                ))}
              </div>
            </div>
            <label className='grid gap-1 text-xs'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.contractEffectiveFrom')} *
              </span>
              <Input
                type='date'
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                required
              />
            </label>
            <label className='grid gap-1 text-xs'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.contractEffectiveTo')}
              </span>
              <Input
                type='date'
                value={effectiveTo}
                onChange={(e) => setEffectiveTo(e.target.value)}
              />
            </label>
            <label className='grid gap-1 text-xs sm:col-span-2'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.fieldNotes')}
              </span>
              <Input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t(
                  'production.weighbillUi.contractNotesPlaceholder',
                )}
              />
            </label>
            <div className='flex items-end justify-end gap-2 sm:col-span-3'>
              {editingId ? (
                <Button
                  type='button'
                  size='sm'
                  variant='ghost'
                  onClick={resetForm}
                >
                  {t('production.weighbillUi.cancel')}
                </Button>
              ) : null}
              <Button type='submit' size='sm' disabled={save.isPending}>
                <Plus className='size-3.5' />
                {editingId
                  ? t('production.weighbillUi.contractUpdateBtn')
                  : t('production.weighbillUi.contractAddBtn')}
              </Button>
            </div>
          </form>
        ) : null}

        {query.isLoading ? (
          <div className='flex min-h-32 items-center justify-center'>
            <Spinner />
          </div>
        ) : (
          <div className='overflow-x-auto rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    {t('production.weighbillUi.colSourcePlant')}
                  </TableHead>
                  <TableHead>{t('production.weighbillUi.colMode')}</TableHead>
                  <TableHead className='text-right'>
                    {t('production.weighbillUi.colUnitPrice')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('finance.center.colTaxRate')}
                  </TableHead>
                  <TableHead>
                    {t('production.weighbillUi.contractPeriodCol')}
                  </TableHead>
                  {canManage ? (
                    <TableHead className='text-right'>
                      {t('production.weighbillUi.colActions')}
                    </TableHead>
                  ) : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={canManage ? 6 : 5}
                      className='py-8 text-center text-sm text-muted-foreground'
                    >
                      {t('production.weighbillUi.contractPricesEmpty')}
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className='font-medium'>
                        <div>{row.sourceName}</div>
                        {row.notes ? (
                          <div className='text-xs text-muted-foreground'>
                            {row.notes}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          tone={
                            row.settlementMode === 'disposal_fee'
                              ? 'info'
                              : 'neutral'
                          }
                          size='sm'
                        >
                          {row.settlementMode === 'disposal_fee'
                            ? t('production.weighbillUi.modeDisposal')
                            : t('production.weighbillUi.modePurchase')}
                        </StatusBadge>
                      </TableCell>
                      <TableCell
                        data-figure='key'
                        className='text-right font-mono tabular-nums'
                      >
                        {row.unitPrice !== null ? `¥${row.unitPrice}` : '—'}
                      </TableCell>
                      <TableCell className='text-right font-mono text-xs tabular-nums'>
                        {row.taxRate != null ? `${Number(row.taxRate)}%` : '—'}
                      </TableCell>
                      <TableCell className='whitespace-nowrap text-xs text-muted-foreground'>
                        {row.effectiveFrom} ~{' '}
                        {row.effectiveTo ?? t('finance.center.contractOngoing')}
                      </TableCell>
                      {canManage ? (
                        <TableCell className='text-right'>
                          <div className='inline-flex items-center gap-1'>
                            <Button
                              size='sm'
                              variant='ghost'
                              className='px-2'
                              onClick={() => {
                                setEditingId(row.id);
                                setSourceName(row.sourceName);
                                setSettlementMode(row.settlementMode);
                                setUnitPrice(row.unitPrice ?? '0');
                                setTaxRate(
                                  row.taxRate != null
                                    ? String(Number(row.taxRate))
                                    : '0',
                                );
                                setTaxRateTouched(true);
                                setEffectiveFrom(row.effectiveFrom);
                                setEffectiveTo(row.effectiveTo ?? '');
                                setNotes(row.notes ?? '');
                              }}
                            >
                              <Pencil className='size-3.5' />
                            </Button>
                            <Button
                              size='sm'
                              variant='ghost'
                              className='px-2 text-destructive hover:text-destructive'
                              disabled={deactivate.isPending}
                              onClick={() => deactivate.mutate(row.id)}
                            >
                              <Trash2 className='size-3.5' />
                            </Button>
                          </div>
                        </TableCell>
                      ) : null}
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
