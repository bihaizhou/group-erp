import { useState } from 'react';
import { ApiClientError, useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import { businessDateTime } from '#lib/business-date';
import type { BalanceMeasurements, ShiftReport } from './model.js';

const fields = ['feedWater', 'outputWater', 'wipChange', 'other'] as const;
const decimal = /^(?:0|[1-9]\d{0,17})(?:\.\d{1,6})?$/;
function micros(text: string) {
  const [whole, part = ''] = text.replace(/^-/, '').split('.');
  return (
    BigInt(whole + part.padEnd(6, '0')) * (text.startsWith('-') ? -1n : 1n)
  );
}
function tons(value: bigint) {
  const digits = String(value < 0n ? -value : value).padStart(7, '0');
  return (
    (value < 0n ? '-' : '') +
    digits.slice(0, -6) +
    ('.' + digits.slice(-6)).replace(/0+$/, '').replace(/\.$/, '')
  );
}

function preview(row: ShiftReport, values: BalanceMeasurements) {
  const feed = micros(row.processedQuantity);
  const output = micros(row.metalQuantity) + micros(row.sandQuantity);
  const gap = tons(feed - output);
  const invalid = fields.some((name) => {
    const text = values[name];
    return (
      text &&
      !decimal.test(name === 'wipChange' ? text.replace(/^-/, '') : text)
    );
  });
  if (invalid || fields.some((name) => !values[name])) return { gap, invalid };
  const dryFeed = feed - micros(values.feedWater);
  const dryOutput = output - micros(values.outputWater);
  if (dryFeed < 0n || dryOutput < 0n) return { gap, invalid: true };
  return {
    gap,
    invalid: false,
    dryFeed: tons(dryFeed),
    dryOutput: tons(dryOutput),
    unexplained: tons(
      dryFeed - dryOutput - micros(values.wipChange) - micros(values.other),
    ),
  };
}

export function ShiftBalance({
  row,
  mode,
}: {
  row: ShiftReport;
  mode: 'entry' | 'review' | 'read';
}) {
  const { t } = useTranslation();
  const api = useApiClient();
  const client = useQueryClient();
  const history = row.balanceHistory ?? [];
  const records = [...history].reverse();
  const prior = records.find((record) => record.action === 'submit');
  const [values, setValues] = useState<BalanceMeasurements>({
    feedWater: prior?.feedWater ?? '',
    outputWater: prior?.outputWater ?? '',
    wipChange: prior?.wipChange ?? '',
    other: prior?.other ?? '',
    evidence: prior?.evidence ?? '',
  });
  const [comment, setComment] = useState('');
  const save = useMutation({
    retry: false,
    mutationFn: (action: 'submit' | 'approve' | 'return') =>
      api.request({
        method: 'POST',
        path: `production/shift-reports/${row.id}/balance`,
        json: {
          version: row.version,
          action,
          ...(action === 'submit' ? values : { comment: comment.trim() }),
        },
      }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({
          queryKey: ['production-shift-report', row.id],
        }),
        client.invalidateQueries({
          queryKey: ['production-shift-reports', row.unitId],
        }),
        client.invalidateQueries({
          queryKey: [
            'production-report',
            row.unitId,
            row.reportDate,
            row.shift,
          ],
        }),
      ]);
    },
  });
  if (row.status !== 'confirmed' || !row.balance) return null;
  const status = row.balance.status;
  const edit = mode === 'entry' && (status === 'open' || status === 'returned');
  const review =
    mode === 'review' && (status === 'pending' || status === 'approved');
  const result = preview(row, values);
  const auxiliary = (row.materials ?? []).filter(
    (line) => line.role === 'auxiliary' && Number(line.quantity) > 0,
  );
  const errorStatus =
    save.error instanceof ApiClientError ? save.error.status : undefined;
  const busy = save.isPending;
  return (
    <section
      className='min-w-0 space-y-3 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]'
      aria-label={t('production.massBalance.title')}
    >
      <div className='flex flex-wrap items-center justify-between gap-2 font-medium'>
        <h3>{t('production.massBalance.title')}</h3>
        <span className='text-primary' role='status'>
          {t(`production.massBalance.status.${status}`)}
        </span>
      </div>
      <div
        className='flex flex-wrap gap-x-4 gap-y-1 font-medium tabular-nums'
        aria-live='polite'
      >
        <span>{t('production.massBalance.gap', { tons: result.gap })}</span>
        <span>
          {t('production.massBalance.remaining', {
            tons: (edit ? result.unexplained : row.balance.unexplained) ?? '—',
          })}
        </span>
      </div>
      {auxiliary.length > 0 && (
        <p>
          {t('production.massBalance.auxiliary')} ·{' '}
          {auxiliary
            .map((line) =>
              [line.skuName || line.skuCode, line.quantity, line.unit].join(
                ' ',
              ),
            )
            .join(' / ')}
        </p>
      )}
      <p className='text-xs text-muted-foreground'>
        {t('production.massBalance.guide')}
      </p>
      {status === 'open' && !edit && (
        <p>{t('production.massBalance.pending')}</p>
      )}
      {records[0]?.action === 'return' && (
        <p className='rounded-md bg-muted p-2'>
          {t('production.massBalance.action.return')} · {records[0].comment}
        </p>
      )}
      {edit && (
        <div className='space-y-3'>
          <p className='text-xs text-muted-foreground'>
            {t('production.massBalance.hint')}
          </p>
          <div className='grid gap-3 sm:grid-cols-2'>
            {fields.map((name) => (
              <label key={name} className='grid min-w-0 gap-1'>
                <span>{t(`production.massBalance.${name}`)}</span>
                <Input
                  inputMode={name === 'wipChange' ? 'text' : 'decimal'}
                  required
                  disabled={busy}
                  value={values[name]}
                  maxLength={26}
                  onChange={(e) =>
                    setValues({ ...values, [name]: e.target.value.trim() })
                  }
                />
              </label>
            ))}
          </div>
          {result.invalid && (
            <p className='text-destructive' role='alert'>
              {t('production.massBalance.invalid')}
            </p>
          )}
          {result.unexplained !== undefined && (
            <p>
              {t('production.massBalance.dry', {
                feed: result.dryFeed,
                output: result.dryOutput,
              })}
            </p>
          )}
          <label className='grid gap-1'>
            <span>{t('production.massBalance.evidence')}</span>
            <Textarea
              required
              maxLength={1000}
              disabled={busy}
              placeholder={t('production.massBalance.example')}
              value={values.evidence}
              onChange={(e) =>
                setValues({ ...values, evidence: e.target.value })
              }
            />
          </label>
          <Button
            type='button'
            disabled={
              busy ||
              result.unexplained === undefined ||
              !values.evidence.trim()
            }
            onClick={() => save.mutate('submit')}
          >
            {t('production.massBalance.submit')}
          </Button>
        </div>
      )}
      {!edit && prior?.action === 'submit' && (
        <div className='space-y-2 rounded-md bg-muted/40 p-3'>
          <div className='grid gap-2 sm:grid-cols-2'>
            {fields.map((name) => (
              <div key={name}>
                {t(`production.massBalance.${name}`)}{' '}
                <strong>{prior[name]}</strong>
              </div>
            ))}
          </div>
          <p>
            {t('production.massBalance.dry', {
              feed: prior.dryFeed,
              output: prior.dryOutput,
            })}
          </p>
          <p className='whitespace-pre-wrap'>
            {t('production.massBalance.evidence')} · {prior.evidence}
          </p>
          <p className='text-xs text-muted-foreground'>
            {prior.actorName} · {businessDateTime(prior.recordedAt)}
          </p>
          {records[0]?.action === 'approve' && (
            <p>
              {records[0].actorName} · {records[0].comment}
            </p>
          )}
        </div>
      )}
      {status === 'pending' && row.balance.unexplained !== '0' && (
        <p className='font-medium'>{t('production.massBalance.check')}</p>
      )}
      {review &&
        (row.canReviewBalance ? (
          <div className='space-y-2'>
            <label className='grid gap-1'>
              <span>{t('production.massBalance.comment')}</span>
              <Textarea
                required
                maxLength={500}
                disabled={busy}
                value={comment}
                placeholder={t('production.massBalance.reviewHint')}
                onChange={(e) => setComment(e.target.value)}
              />
            </label>
            <div className='flex flex-wrap gap-2'>
              {status === 'pending' && (
                <Button
                  type='button'
                  onClick={() => save.mutate('approve')}
                  disabled={
                    busy || !comment.trim() || row.balance.unexplained !== '0'
                  }
                >
                  {t('production.massBalance.action.approve')}
                </Button>
              )}
              <Button
                type='button'
                variant='outline'
                disabled={busy || !comment.trim()}
                onClick={() => save.mutate('return')}
              >
                {t('production.massBalance.action.return')}
              </Button>
            </div>
          </div>
        ) : (
          <p>{t('production.massBalance.self')}</p>
        ))}
      {save.error && (
        <p role='alert' className='text-destructive'>
          {save.error instanceof ApiClientError &&
          save.error.reason === 'PERIOD_CLOSED'
            ? t('production.supplement.closed')
            : errorStatus === 409
              ? t('production.massBalance.stale')
              : errorStatus === 403
                ? t('production.massBalance.denied')
                : t('production.massBalance.failed')}
        </p>
      )}
      {records.length > 0 && (
        <details>
          <summary className='cursor-pointer'>
            {t('production.massBalance.history', { count: records.length })}
          </summary>
          {records.map((record) => (
            <div className='mt-2 space-y-1 border-t pt-2' key={record.version}>
              <p>
                {t(`production.massBalance.action.${record.action}`)} ·{' '}
                {record.actorName} · {businessDateTime(record.recordedAt)}
              </p>
              {record.action === 'submit' && (
                <p className='text-xs text-muted-foreground'>
                  {fields
                    .map(
                      (name) =>
                        t(`production.massBalance.${name}`) +
                        ' ' +
                        record[name],
                    )
                    .join(' / ')}{' '}
                  ·{' '}
                  {t('production.massBalance.remaining', {
                    tons: record.unexplained,
                  })}
                </p>
              )}
              <p className='whitespace-pre-wrap'>
                {record.action === 'submit' ? record.evidence : record.comment}
              </p>
            </div>
          ))}
        </details>
      )}
      <p className='text-xs text-muted-foreground'>
        {t('production.massBalance.closed')}
      </p>
    </section>
  );
}
