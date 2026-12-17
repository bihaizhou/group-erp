import { useState } from 'react';
import { ApiClientError, useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { nativeSelectClass } from '#components/native-controls';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import { businessDateTime } from '#lib/business-date';
import type { AttendanceRow, AttendanceStatus, ShiftReport } from './model.js';

type Change = { status: AttendanceStatus; reason: string };
const statuses = ['unrecorded', 'present', 'absent', 'leave', 'rest'] as const;

export function ShiftAttendance({
  report,
  rows,
  canAdd,
  showStatus,
  showReason,
}: {
  report: ShiftReport;
  rows: AttendanceRow[];
  canAdd: boolean;
  showStatus: boolean;
  showReason: boolean;
}) {
  const { t } = useTranslation();
  const api = useApiClient();
  const cache = useQueryClient();
  const [changes, setChanges] = useState<Record<string, Change>>({});
  const [evidence, setEvidence] = useState('');
  const editable =
    canAdd && showStatus && showReason && report.status === 'confirmed';
  const pending = rows.filter((row) => editable && row.status === 'unrecorded');
  const records = pending.flatMap(({ personId, positionId }) => {
    const draft = changes[personId];
    if (!draft || draft.status === 'unrecorded') return [];
    const reason = draft.reason.trim();
    return [
      {
        personId,
        positionId,
        status: draft.status,
        ...(reason ? { absenceReason: reason } : {}),
      },
    ];
  });
  const valid =
    records.length > 0 &&
    !!evidence.trim() &&
    records.every(
      (row) => !['absent', 'leave'].includes(row.status) || row.absenceReason,
    );
  const save = useMutation({
    retry: false,
    mutationFn: () =>
      api.request<{ data: { count: number } }>({
        path: `production/shift-reports/${report.id}/attendance`,
        method: 'POST',
        json: { evidence: evidence.trim(), records },
      }),
    onSuccess: async () => {
      await Promise.all([
        cache.invalidateQueries({
          queryKey: [
            'production-report',
            report.unitId,
            report.reportDate,
            report.shift,
          ],
        }),
        cache.invalidateQueries({
          queryKey: ['production-shift-report', report.id],
        }),
      ]);
      setEvidence('');
      setChanges({});
    },
  });
  const error = save.error instanceof ApiClientError ? save.error : null;
  const history = report.attendanceBackfills ?? [];
  return (
    <div className='space-y-3 text-sm [overflow-wrap:anywhere]'>
      {pending.length > 0 && (
        <p className='text-muted-foreground'>
          {t('production.supplement.hint')}
        </p>
      )}
      {rows.map((row) => {
        const id = row.personId;
        const draft = changes[id] ?? { status: 'unrecorded', reason: '' };
        const changeable = editable && row.status === 'unrecorded';
        return (
          <div
            key={id}
            className='grid items-center gap-2 border-b pb-2 sm:grid-cols-3'
          >
            <div>
              {row.personName} · {row.positionName}
            </div>
            {showStatus &&
              (changeable ? (
                <select
                  className={nativeSelectClass}
                  aria-label={
                    t('production.statusLabel') + ' · ' + row.personName
                  }
                  disabled={save.isPending}
                  value={draft.status}
                  onChange={(e) => {
                    const status = e.target.value as AttendanceStatus;
                    setChanges({ ...changes, [id]: { status, reason: '' } });
                  }}
                >
                  {statuses.map((key) => (
                    <option value={key} key={key}>
                      {t(`production.status.${key}`)}
                    </option>
                  ))}
                </select>
              ) : (
                <div>{t(`production.status.${row.status}`)}</div>
              ))}
            {showReason &&
              (changeable ? (
                <Input
                  disabled={save.isPending || draft.status === 'unrecorded'}
                  maxLength={200}
                  aria-label={
                    t('production.absenceReason') + ' · ' + row.personName
                  }
                  placeholder={t('production.absenceReasonPlaceholder')}
                  value={draft.reason}
                  required={['absent', 'leave'].includes(draft.status)}
                  onChange={(e) =>
                    setChanges({
                      ...changes,
                      [id]: { ...draft, reason: e.target.value },
                    })
                  }
                />
              ) : (
                <div>{row.absenceReason}</div>
              ))}
          </div>
        );
      })}
      {pending.length > 0 && (
        <>
          <label className='grid gap-1'>
            <span>{t('production.supplement.evidence')}</span>
            <Textarea
              value={evidence}
              disabled={save.isPending}
              maxLength={500}
              required
              onChange={(e) => setEvidence(e.target.value)}
            />
          </label>
          <Button
            type='button'
            disabled={save.isPending || !valid}
            onClick={() => save.mutate()}
          >
            {t('production.supplement.add')}
          </Button>
        </>
      )}
      {save.error && (
        <p role='alert' className='text-destructive'>
          {error?.reason === 'PERIOD_CLOSED'
            ? t('production.supplement.closed')
            : error?.status === 409
              ? t('production.supplement.stale')
              : t('production.supplement.failed')}
        </p>
      )}
      {save.data && (
        <p role='status'>
          {t('production.supplement.saved', { count: save.data.data.count })}
        </p>
      )}
      {history.length > 0 && showReason && showStatus && (
        <div className='space-y-2 rounded-md bg-muted/40 p-3'>
          <h3 className='font-medium'>{t('production.supplement.history')}</h3>
          {history.map((log) => (
            <div key={log.id}>
              <p>
                {log.actorName} · {businessDateTime(log.recordedAt)} ·{' '}
                {rows
                  .filter((row) => log.personIds.includes(row.personId))
                  .map((row) => row.personName)
                  .join(' / ')}
              </p>
              <p className='whitespace-pre-wrap text-muted-foreground'>
                {log.evidence}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
