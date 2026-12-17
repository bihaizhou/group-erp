import { useState } from 'react';
import { ApiClientError, useApiClient, useToaster } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQuery, useMutation } from '@tanstack/react-query';
import { nativeSelectClass } from '#components/native-controls';
import { StatusBadge } from '#components/status-badge';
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
import { businessDate } from '#lib/business-date';

type ReturnItem = {
  id: string;
  code: string;
  date: string;
  receiptNo: string;
  orderNo: string;
  payableId: string;
  payableNo: string;
  originalAmount: string;
  paidAmount: string;
  outstanding: string;
  supplier: string;
  total: string;
  handled: string;
  due: string;
  reduce: string;
  issue: string;
  replacement: boolean;
  options: { id: string; no: string; date: string; balance: string }[];
  history: {
    id: string;
    method: string;
    amount: string;
    date: string;
    evidence: string;
    targetNo: string;
  }[];
};

function cents(value: string) {
  if (!/^\d{1,14}(?:\.\d{1,2})?$/.test(value)) return 0n;
  const [integer, fraction = ''] = value.split('.');
  return BigInt(integer + fraction.padEnd(2, '0'));
}

export function PurchaseReturnDialog({
  subjectId,
  canManage,
  close,
  refresh,
}: {
  subjectId: string;
  canManage: boolean;
  close: () => void;
  refresh: () => void;
}) {
  const api = useApiClient();
  const { t } = useTranslation();
  const toaster = useToaster();
  const [selection, setSelection] = useState('');
  const [method, setMethod] = useState('refund');
  const [targetId, setTargetId] = useState('');
  const [date, setDate] = useState(() => businessDate());
  // null follows the verified balance. An intentionally cleared field stays blank.
  const [manualAmount, setManualAmount] = useState<string | null>(null);
  const [evidence, setEvidence] = useState('');
  const query = useQuery({
    queryKey: ['finance-purchase-returns', subjectId],
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      api.request<{ data: { items: ReturnItem[] } }>({
        path: 'finance/purchaseReturns',
        query: { subjectId },
        signal,
      }),
  });
  const items = query.data?.data.items ?? [];
  const row = selection ? items.find((r) => r.id === selection) : items[0];
  const mode = row && cents(row.reduce) > 0n ? 'reduce' : method;
  const target =
    mode === 'offset' ? row?.options.find((o) => o.id === targetId) : undefined;
  const limit = row
    ? mode === 'reduce'
      ? row.reduce
      : target && cents(target.balance) < cents(row.due)
        ? target.balance
        : row.due
    : '0.00';
  const amount = manualAmount ?? (mode === 'offset' && !target ? '' : limit);
  const validAmount = cents(amount) > 0n && cents(amount) <= cents(limit);
  const minDate =
    target && row && target.date > row.date ? target.date : (row?.date ?? '');
  const validDate = Boolean(date && date >= minDate && date <= businessDate());
  const valid =
    row &&
    !row.issue &&
    validAmount &&
    validDate &&
    /[\p{L}\p{N}]/u.test(evidence) &&
    (mode !== 'offset' || !!target);
  const reset = () => {
    setMethod('refund');
    setTargetId('');
    setEvidence('');
    setDate(businessDate());
    setManualAmount(null);
  };
  const save = useMutation({
    mutationFn: () =>
      api.request<{ data: { replayed: boolean } }>({
        path: 'finance/purchaseReturns',
        method: 'POST',
        json: {
          subjectId,
          returnId: row?.id,
          payableId: row?.payableId,
          method: mode,
          ...(mode === 'offset' ? { targetId } : {}),
          amount,
          businessDate: date,
          evidence: evidence.trim(),
        },
      }),
    onSuccess: async (res) => {
      setSelection(row?.id ?? '');
      reset();
      refresh();
      await query.refetch();
      toaster.show({
        type: 'success',
        title: t(
          res.data.replayed
            ? 'finance.returns.replayed'
            : 'finance.returns.saved',
        ),
      });
    },
    onError: async (error) => {
      const reason = error instanceof ApiClientError ? error.reason : '';
      if (
        !reason ||
        !(error instanceof ApiClientError) ||
        error.status >= 500
      ) {
        const result = await query.refetch();
        const original = result.data?.data.items.find(
          (item) => item.id === row?.id,
        );
        const key = (ref: string) =>
          ref.normalize('NFKC').replace(/\s+/gu, '').toUpperCase();
        if (
          !result.error &&
          original &&
          original.history.some(
            (r) =>
              key(r.evidence) === key(evidence) &&
              r.method === mode &&
              cents(r.amount) === cents(amount) &&
              r.date === date &&
              (mode !== 'offset' || r.targetNo === target?.no),
          )
        ) {
          setSelection(original.id);
          reset();
          refresh();
          toaster.show({
            type: 'success',
            title: t('finance.returns.replayed'),
          });
          return;
        }
      }
      const knownReason =
        reason &&
        [
          'PERIOD_CLOSED',
          'RETURN_EVIDENCE_USED',
          'RETURN_DATE_INVALID',
          'RETURN_LIMIT_EXCEEDED',
          'RETURN_SOURCE_INVALID',
        ].includes(reason);
      toaster.show({
        type: 'error',
        title: knownReason
          ? t('finance.returns.errors.' + reason)
          : t('finance.returns.failed'),
      });
      if (
        reason === 'RETURN_LIMIT_EXCEEDED' ||
        reason === 'RETURN_SOURCE_INVALID'
      ) {
        // A fresh balance must not overwrite a partial amount or turn a
        // reduction into an unintended refund under the same evidence.
        const result = await query.refetch();
        const updated = result.data?.data.items.find((r) => r.id === row?.id);
        if (updated && cents(updated.reduce) > 0n !== (mode === 'reduce'))
          setEvidence('');
      }
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) close();
      }}
    >
      <DialogContent className='grid-cols-1 gap-3 [overflow-wrap:anywhere] max-sm:p-4 sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle>{t('finance.returns.title')}</DialogTitle>
          <DialogDescription>
            {t('finance.returns.description')}
          </DialogDescription>
        </DialogHeader>
        {query.isLoading ? (
          <Spinner />
        ) : query.error ? (
          <div role='alert'>
            {t('finance.center.loadFailed')}
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => void query.refetch()}
            >
              {t('finance.center.retry')}
            </Button>
          </div>
        ) : !items.length ? (
          <p>{t('finance.returns.empty')}</p>
        ) : (
          <>
            <label className='grid min-w-0 gap-1'>
              {t('finance.returns.document')}
              <select
                className={nativeSelectClass + ' min-w-0 w-full'}
                value={row?.id ?? ''}
                disabled={save.isPending}
                onChange={(e) => {
                  setSelection(e.target.value);
                  reset();
                }}
              >
                {!row && (
                  <option value=''>{t('finance.returns.select')}</option>
                )}
                {items.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} · {r.supplier} ·{' '}
                    {r.issue
                      ? t('finance.returns.review')
                      : t('finance.returns.due', { amount: r.due })}
                  </option>
                ))}
              </select>
            </label>
            {row && (
              <>
                <div className='grid gap-1 rounded-md bg-muted p-3 text-xs'>
                  <strong>
                    {row.supplier} · {row.date} · {row.code}
                  </strong>
                  <p>
                    {t('finance.returns.source', {
                      receipt: row.receiptNo || '—',
                      order: row.orderNo || '—',
                      ap: row.payableNo || '—',
                    })}
                  </p>
                  {row.originalAmount && (
                    <p className='tabular-nums'>
                      {t('finance.returns.payable', {
                        amount: row.originalAmount,
                        paid: row.paidAmount,
                        balance: row.outstanding,
                      })}
                    </p>
                  )}
                  <p className='font-medium tabular-nums'>
                    {t('finance.returns.totals', {
                      total: row.total,
                      handled: row.handled,
                      due: row.due,
                    })}
                  </p>
                  <div className='flex flex-wrap gap-1'>
                    <StatusBadge
                      size='sm'
                      tone={
                        row.issue || cents(row.due) > 0n ? 'warning' : 'success'
                      }
                    >
                      {t(
                        row.issue
                          ? 'finance.returns.review'
                          : cents(row.due) > 0n
                            ? 'finance.returns.outstanding'
                            : 'finance.returns.done',
                      )}
                    </StatusBadge>
                    <StatusBadge size='sm' tone='warning'>
                      {t('finance.returns.voucherReview')}
                    </StatusBadge>
                  </div>
                </div>
                {row.issue ? (
                  <p role='status'>{t('finance.returns.issue.' + row.issue)}</p>
                ) : row.replacement ? (
                  <p>{t('finance.returns.issue.replacement')}</p>
                ) : null}
                {canManage && !row.issue && cents(row.due) > 0n && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (valid && !save.isPending && !query.isFetching)
                        save.mutate();
                    }}
                  >
                    <fieldset
                      disabled={save.isPending || query.isFetching}
                      className='grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2'
                    >
                      <label className='grid gap-1'>
                        {t('finance.returns.method')}
                        <select
                          className={nativeSelectClass}
                          value={mode}
                          disabled={mode === 'reduce'}
                          onChange={(e) => {
                            setMethod(e.target.value);
                            setTargetId('');
                            setEvidence('');
                          }}
                        >
                          {mode === 'reduce' ? (
                            <option value='reduce'>
                              {t('finance.returns.reduce')}
                            </option>
                          ) : (
                            <>
                              <option value='refund'>
                                {t('finance.returns.refund')}
                              </option>
                              <option value='offset'>
                                {t('finance.returns.offset')}
                              </option>
                            </>
                          )}
                        </select>
                      </label>
                      <label className='grid min-w-0 gap-1'>
                        {t('finance.returns.date')}
                        <Input
                          type='date'
                          value={date}
                          min={minDate}
                          max={businessDate()}
                          required
                          onChange={(e) => setDate(e.target.value)}
                        />
                        {date && !validDate && (
                          <span
                            role='alert'
                            className='text-xs text-destructive'
                          >
                            {t('finance.returns.errors.RETURN_DATE_INVALID')}
                          </span>
                        )}
                      </label>
                      {mode === 'offset' &&
                        (row.options.length ? (
                          <label className='grid min-w-0 gap-1 sm:col-span-2'>
                            {t('finance.returns.target')}
                            <select
                              className={nativeSelectClass + ' min-w-0 w-full'}
                              value={targetId}
                              required
                              onChange={(e) => setTargetId(e.target.value)}
                            >
                              <option value=''>
                                {t('finance.returns.select')}
                              </option>
                              {row.options.map((o) => (
                                <option key={o.id} value={o.id}>
                                  {o.no} · {o.date} · ¥{o.balance}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : (
                          <p className='sm:col-span-2'>
                            {t('finance.returns.noTargets')}
                          </p>
                        ))}
                      <label className='grid gap-1'>
                        {t('finance.returns.amount', { limit })}
                        <Input
                          inputMode='decimal'
                          autoComplete='off'
                          value={amount}
                          required
                          onChange={(e) => {
                            setSelection(row.id);
                            setManualAmount(e.target.value);
                          }}
                        />
                        {amount && !validAmount && (
                          <span
                            role='alert'
                            className='text-xs text-destructive'
                          >
                            {t('finance.returns.invalid')}
                          </span>
                        )}
                      </label>
                      <label className='grid gap-1'>
                        {t('finance.returns.evidence')}
                        <Input
                          autoComplete='off'
                          value={evidence}
                          maxLength={100}
                          required
                          onChange={(e) => {
                            setSelection(row.id);
                            setEvidence(e.target.value);
                          }}
                        />
                      </label>
                      <Button
                        type='submit'
                        className='sm:col-span-2 sm:justify-self-end'
                        disabled={!valid}
                      >
                        {save.isPending
                          ? t('finance.center.processing')
                          : t('finance.returns.' + mode)}
                      </Button>
                    </fieldset>
                  </form>
                )}
                {!!row.history.length && (
                  <div className='grid gap-1 border-t pt-2 text-xs'>
                    <strong>{t('finance.returns.history')}</strong>
                    {row.history.map((r) => (
                      <p key={r.id}>
                        {r.date} · {t('finance.returns.' + r.method)} ¥
                        {r.amount} · {r.evidence} {r.targetNo}
                      </p>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
