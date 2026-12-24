import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { StatusBadge } from '#components/status-badge';
import { useSettingsAccess } from '#hooks/use-settings-access';
import { businessMonth } from '#hooks/business-date';
import { operationsErrorKey } from './errors.js';
import { Button } from '#components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import { Input } from '#components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import type { OperationsTargets } from './model.js';
import { nativeSelectClass } from '#components/native-controls';

const metrics = ['processed', 'metal', 'sand', 'metalRate'] as const;
const currentPeriod = () => businessMonth();
const previousPeriod = (ym: string): string => {
  const [year, month] = ym.split('-').map(Number);
  if (!Number.isFinite(year) || !Number.isFinite(month)) return ym;
  const d = new Date(Date.UTC(year, month - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const targetStatusTone = (status: string) =>
  status === 'achieved'
    ? 'success'
    : status === 'on_track'
      ? 'info'
      : status === 'behind'
        ? 'warning'
        : 'neutral';

export default function OperationsTargetsPage() {
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();
  const pageFields = usePageFieldVisibility('operations-targets');
  const showField = (field: string) =>
    pageFields.visible('operations.target', field);
  const optionalColumns = [
    'actualValue',
    'achievementPct',
    'progressPct',
    'varianceValue',
    'status',
    'updatedAt',
  ] as const;
  const columnCount =
    8 - optionalColumns.filter((field) => !showField(field)).length;
  const [params] = useSearchParams(),
    subjectId = params.get('subjectId') ?? '';
  const [period, setPeriod] = useState(currentPeriod);
  const [metric, setMetric] = useState<(typeof metrics)[number]>('processed');
  const [valueDraft, setValueDraft] = useState<{
    key: string;
    value: string;
  } | null>(null);
  const [error, setError] = useState('');
  const targets = useQuery({
    retry: false,
    queryKey: ['operations-targets', subjectId, period],
    queryFn: ({ signal }) =>
      api.request<{ data: OperationsTargets }>({
        path: 'operations/targets',
        query: {
          ...(subjectId ? { subjectId: subjectId } : {}),
          period,
        },
        signal,
      }),
  });
  const selectionKey = `${subjectId}:${period}:${metric}`;
  const existingTarget = (targets.data?.data.items ?? []).find(
    (item) => item.metric === metric,
  );
  const value =
    valueDraft && valueDraft.key === selectionKey
      ? valueDraft.value
      : (existingTarget?.targetValue ?? '');
  const save = useMutation({
    mutationFn: () =>
      api.request({
        path: 'operations/targets',
        method: 'PUT',
        json: {
          subjectId: subjectId,
          period,
          metric,
          targetValue: value.trim(),
        },
      }),
    onSuccess: async () => {
      setError('');
      setValueDraft(null);
      toaster.show({ type: 'success', title: t('operations.targetSaved') });
      await queryClient.invalidateQueries({ queryKey: ['operations-targets'] });
    },
    onError: (reason) => setError(operationsErrorKey(reason)),
  });
  const copyPrevious = useMutation({
    mutationFn: async () => {
      const prev = previousPeriod(period);
      const res = await api.request<{ data: OperationsTargets }>({
        path: 'operations/targets',
        query: {
          ...(subjectId ? { subjectId } : {}),
          period: prev,
        },
      });
      const prevItems = res.data.items ?? [];
      if (!prevItems.length) return 0;
      for (const item of prevItems) {
        await api.request({
          path: 'operations/targets',
          method: 'PUT',
          json: {
            subjectId,
            period,
            metric: item.metric,
            targetValue: item.targetValue,
          },
        });
      }
      return prevItems.length;
    },
    onSuccess: async (count) => {
      setError('');
      setValueDraft(null);
      if (count === 0) {
        toaster.show({
          type: 'warning',
          title: t('operations.copyPreviousEmpty'),
        });
        return;
      }
      toaster.show({
        type: 'success',
        title: t('operations.copyPreviousSuccess', { count }),
      });
      await queryClient.invalidateQueries({ queryKey: ['operations-targets'] });
    },
    onError: (reason) => setError(operationsErrorKey(reason)),
  });
  const access = useSettingsAccess('operations');
  return (
    <PageContainer className='performance-board space-y-4'>
      <PageHeader
        title={t('operations.targets')}
        description={t('operations.targetsDescription')}
      />
      <ReadOnlyNotice canManage={access.canManage} />
      {access.canManage ? (
        <div className='mb-4 flex flex-wrap items-end gap-3'>
          <fieldset className='contents' disabled={!access.canManage}>
            <label className='text-sm'>
              <span className='mb-1 block text-muted-foreground'>
                {t('operations.period')}
              </span>
              <Input
                type='month'
                value={period}
                onChange={(event) => {
                  setPeriod(event.target.value);
                  setValueDraft(null);
                }}
              />
            </label>
            <label className='text-sm'>
              <span className='mb-1 block text-muted-foreground'>
                {t('operations.metric')}
              </span>
              <select
                className={nativeSelectClass}
                value={metric}
                onChange={(event) => {
                  setMetric(event.target.value as (typeof metrics)[number]);
                  setValueDraft(null);
                }}
              >
                {metrics.map((item) => (
                  <option key={item} value={item}>
                    {t(`operations.metric_${item}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className='text-sm'>
              <span className='mb-1 block text-muted-foreground'>
                {t('operations.targetValue')}
              </span>
              <Input
                inputMode='decimal'
                value={value}
                onChange={(event) =>
                  setValueDraft({
                    key: selectionKey,
                    value: event.target.value,
                  })
                }
                placeholder='0'
              />
            </label>
            <Button
              disabled={
                !access.canManage ||
                !subjectId ||
                !value.trim() ||
                save.isPending
              }
              onClick={() => save.mutate()}
            >
              {t('operations.saveTarget')}
            </Button>
            <Button
              type='button'
              variant='outline'
              disabled={
                !access.canManage || !subjectId || copyPrevious.isPending
              }
              onClick={() => copyPrevious.mutate()}
            >
              <Copy className='mr-1 size-4' />
              {t('operations.copyPreviousMonth')}
            </Button>
          </fieldset>
        </div>
      ) : null}
      {error ? (
        <p className='mb-3 text-sm text-destructive'>
          {t(`operations.error.${error}`)}
        </p>
      ) : null}
      <p className='mb-3 text-sm text-muted-foreground'>
        {t('operations.targetsTotal', {
          count: targets.data?.data.total ?? 0,
        })}
      </p>
      {(targets.data?.data.items ?? []).length > 0 ? (
        <div className='mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
          {(targets.data?.data.items ?? []).map((item) => {
            const ach = Math.max(
              0,
              Math.min(100, Number(item.achievementPct ?? 0) || 0),
            );
            const pace = Math.max(
              0,
              Math.min(100, Number(item.progressPct ?? 0) || 0),
            );
            const barClass =
              item.status === 'achieved'
                ? 'bg-emerald-500'
                : item.status === 'behind'
                  ? 'bg-amber-500'
                  : 'bg-primary';
            return (
              <Card key={`card-${item.id}`} className='gap-2 py-4'>
                <CardHeader className='px-4 pb-1'>
                  <div className='flex items-center justify-between gap-2'>
                    <CardDescription className='font-medium text-foreground'>
                      {t(`operations.metric_${item.metric}`)}
                    </CardDescription>
                    <StatusBadge tone={targetStatusTone(item.status)} size='sm'>
                      {t(`operations.targetStatus_${item.status}`)}
                    </StatusBadge>
                  </div>
                  <CardTitle className='text-2xl tabular-nums'>
                    {item.achievementPct === null
                      ? '—'
                      : `${item.achievementPct}%`}
                  </CardTitle>
                </CardHeader>
                <CardContent className='space-y-2 px-4 pt-0'>
                  <div className='relative h-2.5 w-full overflow-hidden rounded-full bg-muted'>
                    <div
                      className={`h-full rounded-full transition-all ${barClass}`}
                      style={{ width: `${ach}%` }}
                    />
                    <div
                      className='absolute top-0 bottom-0 w-0.5 bg-foreground/80'
                      style={{ left: `${pace}%` }}
                      title={t('enterprise.charts.targetPaceLabel', {
                        pct: item.progressPct,
                      })}
                    />
                  </div>
                  <div className='flex items-center justify-between text-xs text-muted-foreground tabular-nums'>
                    <span>
                      {t('enterprise.charts.targetActualOf', {
                        actual: item.actualValue ?? '—',
                        target: item.targetValue,
                      })}
                    </span>
                    <span>
                      {t('enterprise.charts.targetPaceLabel', {
                        pct: item.progressPct,
                      })}
                    </span>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : null}
      <div className='overflow-hidden rounded-lg border bg-card'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('operations.metric')}</TableHead>
              <TableHead>{t('operations.targetValue')}</TableHead>
              {showField('actualValue') ? (
                <TableHead>{t('operations.actualValue')}</TableHead>
              ) : null}
              {showField('achievementPct') ? (
                <TableHead>{t('operations.achievement')}</TableHead>
              ) : null}
              {showField('progressPct') ? (
                <TableHead>{t('operations.progress')}</TableHead>
              ) : null}
              {showField('varianceValue') ? (
                <TableHead>{t('operations.variance')}</TableHead>
              ) : null}
              {showField('status') ? (
                <TableHead>{t('operations.status')}</TableHead>
              ) : null}
              {showField('updatedAt') ? (
                <TableHead>{t('operations.updatedAt')}</TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {(targets.data?.data.items ?? []).map((target) => (
              <TableRow key={target.id}>
                <TableCell>{t(`operations.metric_${target.metric}`)}</TableCell>
                <TableCell>{target.targetValue}</TableCell>
                {showField('actualValue') ? (
                  <TableCell>{target.actualValue ?? '—'}</TableCell>
                ) : null}
                {showField('achievementPct') ? (
                  <TableCell>
                    {target.achievementPct === null ? (
                      '—'
                    ) : (
                      <div className='flex min-w-28 items-center gap-2'>
                        <div className='relative h-2 flex-1 overflow-hidden rounded-full bg-muted'>
                          <div
                            className={`h-full rounded-full ${
                              target.status === 'achieved'
                                ? 'bg-emerald-500'
                                : target.status === 'behind'
                                  ? 'bg-amber-500'
                                  : 'bg-primary'
                            }`}
                            style={{
                              width: `${Math.max(0, Math.min(100, Number(target.achievementPct) || 0))}%`,
                            }}
                          />
                          <div
                            className='absolute top-0 bottom-0 w-0.5 bg-foreground/70'
                            style={{
                              left: `${Math.max(0, Math.min(100, Number(target.progressPct) || 0))}%`,
                            }}
                          />
                        </div>
                        <span className='w-11 text-right text-xs tabular-nums'>
                          {target.achievementPct}%
                        </span>
                      </div>
                    )}
                  </TableCell>
                ) : null}
                {showField('progressPct') ? (
                  <TableCell>{`${target.progressPct}%`}</TableCell>
                ) : null}
                {showField('varianceValue') ? (
                  <TableCell>{target.varianceValue ?? '—'}</TableCell>
                ) : null}
                {showField('status') ? (
                  <TableCell>
                    <StatusBadge
                      tone={targetStatusTone(target.status)}
                      size='sm'
                    >
                      {t(`operations.targetStatus_${target.status}`)}
                    </StatusBadge>
                  </TableCell>
                ) : null}
                {showField('updatedAt') ? (
                  <TableCell>
                    {target.updatedAt
                      ? new Date(target.updatedAt).toLocaleString(i18n.language)
                      : '—'}
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
            {targets.data?.data.items.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={columnCount}
                  className='py-8 text-center text-sm text-muted-foreground'
                >
                  {t('operations.noTargets')}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
    </PageContainer>
  );
}
