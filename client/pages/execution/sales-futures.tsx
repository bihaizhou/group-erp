import { useState } from 'react';
import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { nativeSelectClass } from '#components/native-controls';
import { ReferencePicker } from './controls.js';
import { useExecutionCan } from './hooks.js';
import type { Config } from './use-sales-futures.js';

const key = 'enterprise.salesAnalytics.';

export function FuturesSettings({
  subjectId,
  settings,
  onCompare,
}: {
  subjectId: string;
  settings: Config;
  onCompare: (skuId: string) => void;
}) {
  const { t } = useTranslation();
  const api = useApiClient();
  const client = useQueryClient();
  const canWrite = useExecutionCan('sales.orders', 'update').can;
  const [open, setOpen] = useState(false);
  const [sku, setSku] = useState<{
    id: string;
    name: string;
    code: string;
  } | null>(null);
  const [symbol, setSymbol] = useState('');
  const current = settings.mappings.find((m) => m.skuId === sku?.id);
  const save = useMutation({
    mutationFn: () =>
      api.request({
        path: 'sales/futures',
        method: 'PUT',
        json: {
          subjectId,
          skuId: sku!.id,
          symbol: symbol || null,
          version: current?.version ?? 0,
        },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({
        queryKey: ['moduleDashboard', 'sales', 'futures', subjectId],
      });
      await client.invalidateQueries({
        queryKey: ['moduleDashboard', 'sales', 'price-volume-analytics'],
      });
      if (symbol) onCompare(sku!.id);
      setOpen(false);
    },
    onError: () =>
      client.invalidateQueries({
        queryKey: ['moduleDashboard', 'sales', 'futures', subjectId],
      }),
  });
  if (!canWrite) return null;
  return (
    <>
      <Button
        size='sm'
        variant='outline'
        onClick={() => {
          setSku(null);
          setSymbol('');
          save.reset();
          setOpen(true);
        }}
      >
        {t(key + 'configure')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!save.isPending) setOpen(value);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t(key + 'configure')}</DialogTitle>
            <DialogDescription>{t(key + 'configHelp')}</DialogDescription>
          </DialogHeader>
          <fieldset disabled={save.isPending} className='grid gap-4'>
            <ReferencePicker
              label={t(key + 'colSku')}
              value={sku?.id ?? ''}
              selected={sku}
              queryPath='sales/orders/materialOptions'
              query={{ subjectId }}
              onChange={(id, item) => {
                setSku(item ?? null);
                setSymbol(
                  settings.mappings.find((m) => m.skuId === id)?.symbol ?? '',
                );
              }}
            />
            <label className='grid gap-1 text-sm'>
              {t(key + 'contract')}
              <select
                className={nativeSelectClass}
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
              >
                <option value=''>{t(key + 'unlinked')}</option>
                {settings.symbols.map((s) => (
                  <option key={s} value={s}>
                    {t(key + s)} · {s}
                  </option>
                ))}
              </select>
            </label>
            {save.isError && (
              <p role='alert' className='text-destructive text-sm'>
                {t(key + 'saveError')}
              </p>
            )}
            <Button
              disabled={!sku || symbol === (current?.symbol ?? '')}
              onClick={() => save.mutate()}
            >
              {t(key + (symbol ? 'saveMapping' : 'removeMapping'))}
            </Button>
            <div className='max-h-48 overflow-auto'>
              {settings.mappings
                .filter((m) => m.symbol)
                .map((m) => (
                  <Button
                    variant='ghost'
                    className='w-full justify-between'
                    key={m.skuId}
                    onClick={() => {
                      setSku({ id: m.skuId, code: m.code, name: m.name });
                      setSymbol(m.symbol!);
                    }}
                  >
                    <span className='truncate'>
                      {m.code} · {m.name}
                    </span>
                    <span>
                      {t(key + m.symbol)} · {m.symbol}
                    </span>
                  </Button>
                ))}
            </div>
          </fieldset>
        </DialogContent>
      </Dialog>
    </>
  );
}
