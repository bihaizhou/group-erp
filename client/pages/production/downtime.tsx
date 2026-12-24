import { useMobileWorkspace } from '../../hooks/use-mobile-workspace.js';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, RefreshCw } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import {
  Card,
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
import { Textarea } from '#components/ui/textarea';
import { nativeSelectClass } from '#components/native-controls';
import { useProductionAccess } from './access.js';
import { ReadOnlyNotice } from '#components/read-only-notice';
import {
  businessDate,
  businessDateTime,
  businessDateTimeInput,
  businessInstant,
} from '#lib/business-date';
import type {
  DowntimeStatus,
  ProductionDowntime,
  ProductionDowntimePage,
  ProductionOptions,
} from './model.js';

type OptionsResult = { data: ProductionOptions };
type DowntimeResult = { data: ProductionDowntimePage };

const today = () => businessDate();
const nowInput = () => businessDateTimeInput();
const downtimeStatusTone = (status: DowntimeStatus) =>
  status === 'closed' ? 'success' : status === 'open' ? 'warning' : 'neutral';

export default function ProductionDowntimePage() {
  const { t } = useTranslation();
  const mobile = useMobileWorkspace();
  const api = useApiClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();
  const access = useProductionAccess();
  const pageFields = usePageFieldVisibility('production-downtime');
  const showField = (field: string) =>
    pageFields.visible('production.downtime', field);
  const columnCount =
    2 +
    [
      'startedAt',
      'category',
      'description',
      'status',
      'durationMinutes',
    ].filter(showField).length;
  const [unitId, setUnitId] = useState('');
  const [date, setDate] = useState(() => today());
  const [status, setStatus] = useState<DowntimeStatus | ''>('');
  const [closingRow, setClosingRow] = useState<ProductionDowntime | null>(null);
  const [cancellingRow, setCancellingRow] = useState<ProductionDowntime | null>(
    null,
  );
  const [endedAt, setEndedAt] = useState(() => nowInput());
  const [resolution, setResolution] = useState('');
  const [cancelReason, setCancelReason] = useState('');

  const [params] = useSearchParams();
  const urlSubjectId = params.get('subjectId') ?? '';
  const options = useQuery({
    retry: false,
    queryKey: ['production-options'],
    queryFn: ({ signal }) =>
      api.request<OptionsResult>({ path: 'production/options', signal }),
  });
  const units = (options.data?.data.units ?? []).filter(
    (u) => !urlSubjectId || u.subjectId === urlSubjectId,
  );
  const selectedUnit = units.some((u) => u.id === unitId)
    ? unitId
    : (units[0]?.id ?? '');

  const events = useQuery({
    retry: false,
    enabled: Boolean(selectedUnit),
    queryKey: ['production-downtime', selectedUnit, date, status],
    queryFn: ({ signal }) =>
      api.request<DowntimeResult>({
        path: 'production/downtime-events',
        query: {
          unitId: selectedUnit,
          date,
          ...(status ? { status } : {}),
        },
        signal,
      }),
  });
  const data = events.data?.data;
  const rows = data?.events ?? [];

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['production-downtime'] });
    void queryClient.invalidateQueries({
      queryKey: ['production-shift-reports'],
    });
    void queryClient.invalidateQueries({ queryKey: ['operations-overview'] });
  };

  const close = useMutation({
    retry: false,
    mutationFn: (row: ProductionDowntime) =>
      api.request<{ data: ProductionDowntime }>({
        path: `production/downtime-events/${row.id}/close`,
        method: 'POST',
        json: {
          endedAt: businessInstant(endedAt.slice(0, 10), endedAt.slice(11, 16)),
          resolution: resolution.trim(),
          version: row.version,
        },
      }),
    onSuccess: () => {
      setClosingRow(null);
      setResolution('');
      setEndedAt(nowInput());
      toaster.show({
        type: 'success',
        title: t('production.downtimeClosedMessage'),
      });
      refresh();
    },
    onError: (error) =>
      toaster.show({
        type: 'error',
        title:
          error instanceof Error ? error.message : t('production.actionFailed'),
      }),
  });

  const cancel = useMutation({
    retry: false,
    mutationFn: (row: ProductionDowntime) =>
      api.request<{ data: ProductionDowntime }>({
        path: `production/downtime-events/${row.id}/cancel`,
        method: 'POST',
        json: {
          reason: cancelReason.trim(),
          version: row.version,
        },
      }),
    onSuccess: () => {
      setCancellingRow(null);
      setCancelReason('');
      toaster.show({
        type: 'success',
        title: t('production.downtimeCancelledMessage'),
      });
      refresh();
    },
    onError: (error) =>
      toaster.show({
        type: 'error',
        title:
          error instanceof Error ? error.message : t('production.actionFailed'),
      }),
  });

  return (
    <PageContainer className='performance-board space-y-4'>
      <PageHeader
        title={t('production.downtimeTitle')}
        description={t('production.downtimePageDescription')}
        actions={
          <Button variant='outline' onClick={() => void events.refetch()}>
            <RefreshCw className='mr-1 size-4' />
            {t('production.refresh')}
          </Button>
        }
      />

      <ReadOnlyNotice
        canManage={access.canManage}
        canApprove={access.canApprove}
      />

      <div className='flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3'>
        <label className='grid gap-1 text-xs'>
          <span className='text-muted-foreground'>{t('production.unit')}</span>
          <select
            className={`${nativeSelectClass} w-44`}
            value={selectedUnit}
            onChange={(event) => setUnitId(event.target.value)}
          >
            {units.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.name}
              </option>
            ))}
          </select>
        </label>
        <label className='grid gap-1 text-xs'>
          <span className='text-muted-foreground'>
            {t('production.businessDate')}
          </span>
          <Input
            type='date'
            className='w-40'
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
        <label className='grid gap-1 text-xs'>
          <span className='text-muted-foreground'>
            {t('production.downtimeStatus')}
          </span>
          <select
            className={`${nativeSelectClass} w-36`}
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as DowntimeStatus | '')
            }
          >
            <option value=''>{t('production.allStatuses')}</option>
            <option value='open'>{t('production.downtimeStatus_open')}</option>
            <option value='closed'>
              {t('production.downtimeStatus_closed')}
            </option>
            <option value='cancelled'>
              {t('production.downtimeStatus_cancelled')}
            </option>
          </select>
        </label>
      </div>

      {units.length === 0 ? (
        <p className='rounded-md border p-3 text-sm text-muted-foreground'>
          {t('production.downtimeNoUnits')}{' '}
          {!mobile && (
            <Link
              className='underline underline-offset-4'
              to='/functions/production/setup'
            >
              {t('production.goProductionSetup')}
            </Link>
          )}
        </p>
      ) : null}

      <div
        data-metric-strip=''
        className='grid grid-cols-3 gap-2 sm:gap-3 max-sm:[&_[data-slot=card-header]]:px-2 max-sm:[&_[data-slot=card-header]]:py-0'
      >
        <Card>
          <CardHeader>
            <CardDescription>{t('production.downtimeOpen')}</CardDescription>
            <CardTitle>{data?.summary.open ?? 0}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>
              {t('production.downtimeClosedCount')}
            </CardDescription>
            <CardTitle>{data?.summary.closed ?? 0}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>
              {t('production.downtimeTotalMinutes')}
            </CardDescription>
            <CardTitle>{data?.summary.minutes ?? 0}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-base'>
            <Clock className='size-4' />
            {t('production.downtimeList')}
          </CardTitle>
          <CardDescription>{t('production.downtimeListHint')}</CardDescription>
        </CardHeader>
        <div className='overflow-x-auto pb-4 sm:px-6 sm:pb-6'>
          <table data-mobile-ledger className='w-full text-sm'>
            <thead>
              <tr className='border-b text-left'>
                {showField('startedAt') ? (
                  <th className='py-2 pr-3'>
                    {t('production.downtimeStartedAt')}
                  </th>
                ) : null}
                <th className='py-2 pr-3'>{t('production.equipmentName')}</th>
                {showField('category') ? (
                  <th className='py-2 pr-3'>
                    {t('production.downtimeCategory')}
                  </th>
                ) : null}
                {showField('description') ? (
                  <th className='py-2 pr-3'>
                    {t('production.downtimeDescription')}
                  </th>
                ) : null}
                {showField('status') ? (
                  <th className='py-2 pr-3'>
                    {t('production.downtimeStatus')}
                  </th>
                ) : null}
                {showField('durationMinutes') ? (
                  <th className='py-2 pr-3'>
                    {t('production.downtimeMinutes')}
                  </th>
                ) : null}
                <th className='py-2' />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td
                    className='py-8 text-center text-sm text-muted-foreground'
                    colSpan={columnCount}
                  >
                    {t('production.downtimeEmpty')}
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.id} className='border-b align-top'>
                    {showField('startedAt') ? (
                      <td className='whitespace-nowrap py-2 pr-3'>
                        {businessDateTime(row.startedAt)}
                      </td>
                    ) : null}
                    <td className='py-2 pr-3'>{row.equipmentName || '—'}</td>
                    {showField('category') ? (
                      <td className='whitespace-nowrap py-2 pr-3'>
                        {t(`production.downtimeCategory_${row.category}`)}
                      </td>
                    ) : null}
                    {showField('description') ? (
                      <td className='max-w-72 py-2 pr-3'>
                        <div>{row.description}</div>
                        {row.resolution ? (
                          <div className='mt-0.5 text-xs text-muted-foreground'>
                            {row.resolution}
                          </div>
                        ) : null}
                      </td>
                    ) : null}
                    {showField('status') ? (
                      <td className='whitespace-nowrap py-2 pr-3'>
                        <StatusBadge
                          tone={downtimeStatusTone(row.status)}
                          size='sm'
                        >
                          {t(`production.downtimeStatus_${row.status}`)}
                        </StatusBadge>
                      </td>
                    ) : null}
                    {showField('durationMinutes') ? (
                      <td
                        data-figure='key'
                        className='whitespace-nowrap py-2 pr-3 tabular-nums'
                      >
                        {row.durationMinutes}
                      </td>
                    ) : null}
                    <td className='py-2'>
                      <div className='flex flex-wrap gap-2'>
                        {row.equipmentId ? (
                          <Button
                            variant='outline'
                            size='sm'
                            nativeButton={false}
                            render={
                              <Link
                                to={`/functions/production/equipment?${new URLSearchParams(
                                  {
                                    tab: 'orders',
                                    ...(urlSubjectId
                                      ? { subjectId: urlSubjectId }
                                      : {}),
                                    ...(selectedUnit
                                      ? { unitId: selectedUnit }
                                      : {}),
                                    equipmentId: row.equipmentId,
                                    description: row.description,
                                  },
                                ).toString()}`}
                              />
                            }
                          >
                            {t('production.reportOrder')}
                          </Button>
                        ) : null}
                        {row.status === 'open' ? (
                          <>
                            <Button
                              variant='outline'
                              size='sm'
                              disabled={!access.canManage}
                              onClick={() => {
                                setClosingRow(row);
                                setEndedAt(nowInput());
                                setResolution('');
                              }}
                            >
                              {t('production.downtimeClose')}
                            </Button>
                            <Button
                              variant='outline'
                              size='sm'
                              disabled={!access.canManage}
                              onClick={() => {
                                setCancellingRow(row);
                                setCancelReason('');
                              }}
                            >
                              {t('production.downtimeCancel')}
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Dialog
        open={Boolean(closingRow)}
        onOpenChange={(open) => !open && setClosingRow(null)}
      >
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>{t('production.downtimeCloseTitle')}</DialogTitle>
            <DialogDescription>
              {closingRow
                ? `${closingRow.eventNo} · ${closingRow.description}`
                : t('production.downtimeCloseHint')}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-3'>
            <label className='grid gap-1 text-sm'>
              <span>{t('production.downtimeEndedAt')}</span>
              <Input
                type='datetime-local'
                value={endedAt}
                onChange={(event) => setEndedAt(event.target.value)}
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span>{t('production.downtimeResolution')} *</span>
              <Textarea
                rows={3}
                value={resolution}
                onChange={(event) => setResolution(event.target.value)}
              />
            </label>
          </div>
          <DialogFooter>
            <Button variant='outline' onClick={() => setClosingRow(null)}>
              {t('production.cancel')}
            </Button>
            <Button
              disabled={
                !closingRow ||
                !resolution.trim() ||
                close.isPending ||
                !access.canManage
              }
              onClick={() => {
                if (closingRow) close.mutate(closingRow);
              }}
            >
              {t('production.downtimeCloseConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(cancellingRow)}
        onOpenChange={(open) => !open && setCancellingRow(null)}
      >
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>{t('production.downtimeCancelTitle')}</DialogTitle>
            <DialogDescription>
              {cancellingRow
                ? `${cancellingRow.eventNo} · ${cancellingRow.description}`
                : t('production.downtimeCancelHint')}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-3'>
            <p className='text-xs text-muted-foreground'>
              {t('production.downtimeCancelHint')}
            </p>
            <label className='grid gap-1 text-sm'>
              <span>{t('production.downtimeCancelReason')} *</span>
              <Textarea
                rows={3}
                value={cancelReason}
                onChange={(event) => setCancelReason(event.target.value)}
              />
            </label>
          </div>
          <DialogFooter>
            <Button variant='outline' onClick={() => setCancellingRow(null)}>
              {t('production.cancel')}
            </Button>
            <Button
              variant='destructive'
              disabled={
                !cancellingRow ||
                !cancelReason.trim() ||
                cancel.isPending ||
                !access.canManage
              }
              onClick={() => {
                if (cancellingRow) cancel.mutate(cancellingRow);
              }}
            >
              {t('production.downtimeCancelConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
