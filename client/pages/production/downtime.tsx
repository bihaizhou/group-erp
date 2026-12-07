import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, RefreshCw } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { Button } from '#components/ui/button';
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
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

export default function ProductionDowntimePage() {
  const { t } = useTranslation();
  const api = useApiClient();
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
  const [notice, setNotice] = useState('');
  const [closingId, setClosingId] = useState('');
  const [cancellingId, setCancellingId] = useState('');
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
      setClosingId('');
      setResolution('');
      setEndedAt(nowInput());
      setNotice(t('production.downtimeClosedMessage'));
      refresh();
    },
    onError: (error) => setNotice(error.message),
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
      setCancellingId('');
      setCancelReason('');
      setNotice(t('production.downtimeCancelledMessage'));
      refresh();
    },
    onError: (error) => setNotice(error.message),
  });

  return (
    <PageContainer>
      <PageHeader
        title={t('production.downtimeTitle')}
        description={t('production.downtimePageDescription')}
        actions={
          <div className='flex flex-wrap items-end gap-2'>
            <label className='grid w-full gap-1 text-sm sm:w-44'>
              <span className='text-muted-foreground'>
                {t('production.unit')}
              </span>
              <select
                className={nativeSelectClass}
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
            <label className='grid w-full gap-1 text-sm sm:w-40'>
              <span className='text-muted-foreground'>
                {t('production.businessDate')}
              </span>
              <Input
                type='date'
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
            <label className='grid w-full gap-1 text-sm sm:w-36'>
              <span className='text-muted-foreground'>
                {t('production.downtimeStatus')}
              </span>
              <select
                className={nativeSelectClass}
                value={status}
                onChange={(event) =>
                  setStatus(event.target.value as DowntimeStatus | '')
                }
              >
                <option value=''>{t('production.allStatuses')}</option>
                <option value='open'>
                  {t('production.downtimeStatus_open')}
                </option>
                <option value='closed'>
                  {t('production.downtimeStatus_closed')}
                </option>
                <option value='cancelled'>
                  {t('production.downtimeStatus_cancelled')}
                </option>
              </select>
            </label>
            <Button
              variant='outline'
              size='icon'
              aria-label={t('production.refresh')}
              title={t('production.refresh')}
              onClick={() => void events.refetch()}
            >
              <RefreshCw className='size-4' />
            </Button>
          </div>
        }
      />

      <ReadOnlyNotice
        canManage={access.canManage}
        canApprove={access.canApprove}
      />

      {units.length === 0 ? (
        <p className='mb-4 rounded-md border p-3 text-sm text-muted-foreground'>
          {t('production.downtimeNoUnits')}{' '}
          <a
            className='underline underline-offset-4'
            href='/functions/production/setup'
          >
            {t('production.goProductionSetup')}
          </a>
        </p>
      ) : null}

      <div className='mb-4 grid gap-3 sm:grid-cols-3'>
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

      {notice ? <p className='mb-4 text-sm'>{notice}</p> : null}

      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-base'>
            <Clock className='size-4' />
            {t('production.downtimeList')}
          </CardTitle>
          <CardDescription>{t('production.downtimeListHint')}</CardDescription>
        </CardHeader>
        <div className='overflow-x-auto px-6 pb-6'>
          <table className='w-full text-sm'>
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
                      <td className='py-2 pr-3'>
                        {businessDateTime(row.startedAt)}
                      </td>
                    ) : null}
                    <td className='py-2 pr-3'>{row.equipmentName || '—'}</td>
                    {showField('category') ? (
                      <td className='py-2 pr-3'>
                        {t(`production.downtimeCategory_${row.category}`)}
                      </td>
                    ) : null}
                    {showField('description') ? (
                      <td className='max-w-72 py-2 pr-3'>{row.description}</td>
                    ) : null}
                    {showField('status') ? (
                      <td className='py-2 pr-3'>
                        {t(`production.downtimeStatus_${row.status}`)}
                      </td>
                    ) : null}
                    {showField('durationMinutes') ? (
                      <td className='py-2 pr-3'>{row.durationMinutes}</td>
                    ) : null}
                    <td className='py-2'>
                      {row.status === 'open' ? (
                        <div className='flex flex-wrap gap-2'>
                          <Button
                            variant='outline'
                            size='sm'
                            disabled={!access.canManage}
                            onClick={() => {
                              setClosingId(row.id);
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
                              setCancellingId(row.id);
                              setCancelReason('');
                            }}
                          >
                            {t('production.downtimeCancel')}
                          </Button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {closingId ? (
        <Card className='mt-4'>
          <CardHeader>
            <CardTitle className='text-base'>
              {t('production.downtimeCloseTitle')}
            </CardTitle>
            <CardDescription>
              {t('production.downtimeCloseHint')}
            </CardDescription>
          </CardHeader>
          <div className='grid gap-3 px-6 pb-6 sm:grid-cols-2'>
            <label className='grid gap-1 text-sm'>
              <span>{t('production.downtimeEndedAt')}</span>
              <Input
                type='datetime-local'
                value={endedAt}
                onChange={(event) => setEndedAt(event.target.value)}
              />
            </label>
            <label className='grid gap-1 text-sm sm:col-span-2'>
              <span>{t('production.downtimeResolution')}</span>
              <Textarea
                value={resolution}
                onChange={(event) => setResolution(event.target.value)}
              />
            </label>
            <div className='flex gap-2 sm:col-span-2'>
              <Button
                disabled={
                  !resolution.trim() || close.isPending || !access.canManage
                }
                onClick={() => {
                  const row = rows.find((item) => item.id === closingId);
                  if (row) close.mutate(row);
                }}
              >
                {t('production.downtimeCloseConfirm')}
              </Button>
              <Button variant='outline' onClick={() => setClosingId('')}>
                {t('production.cancel')}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      {cancellingId ? (
        <Card className='mt-4'>
          <CardHeader>
            <CardTitle className='text-base'>
              {t('production.downtimeCancelTitle')}
            </CardTitle>
            <CardDescription>
              {t('production.downtimeCancelHint')}
            </CardDescription>
          </CardHeader>
          <div className='grid gap-3 px-6 pb-6 sm:grid-cols-2'>
            <label className='grid gap-1 text-sm sm:col-span-2'>
              <span>{t('production.downtimeCancelReason')}</span>
              <Textarea
                value={cancelReason}
                onChange={(event) => setCancelReason(event.target.value)}
              />
            </label>
            <div className='flex gap-2 sm:col-span-2'>
              <Button
                disabled={
                  !cancelReason.trim() || cancel.isPending || !access.canManage
                }
                onClick={() => {
                  const row = rows.find((item) => item.id === cancellingId);
                  if (row) cancel.mutate(row);
                }}
              >
                {t('production.downtimeCancelConfirm')}
              </Button>
              <Button variant='outline' onClick={() => setCancellingId('')}>
                {t('production.cancel')}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
    </PageContainer>
  );
}
