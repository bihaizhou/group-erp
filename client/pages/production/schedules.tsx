import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Copy, RefreshCw, Save, Send } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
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
import { useProductionAccess } from './access.js';
import { ReadOnlyNotice } from '#components/read-only-notice';
import type {
  ProductionOptions,
  ProductionSchedulePayload,
  ProductionSchedulePerson,
} from './model.js';
import { businessClock, businessDate } from '#lib/business-date';

const today = () => businessDate();
const defaultShift = (): 'day' | 'night' => {
  const hour = Number(businessClock().split(':')[0] ?? 8);
  return hour >= 8 && hour < 20 ? 'day' : 'night';
};
const addDays = (date: string, days: number): string => {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
type ScheduleResult = { data: ProductionSchedulePayload };
type OptionsResult = { data: ProductionOptions };

export default function ProductionSchedulesPage() {
  const { t } = useTranslation();
  const api = useApiClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();
  const access = useProductionAccess();
  const pageFields = usePageFieldVisibility('production-schedules');
  const showField = (field: string) =>
    pageFields.visible('production.schedule', field);
  const [unitId, setUnitId] = useState('');
  const [scheduleDate, setScheduleDate] = useState(today);
  const [shift, setShift] = useState<'day' | 'night'>(defaultShift);
  const [draft, setDraft] = useState<Record<string, boolean>>({});
  const [notesDraft, setNotesDraft] = useState<{
    key: string;
    value: string;
  } | null>(null);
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
  const schedule = useQuery({
    retry: false,
    enabled: Boolean(selectedUnit),
    queryKey: ['production-schedule', selectedUnit, scheduleDate, shift],
    queryFn: ({ signal }) =>
      api.request<ScheduleResult>({
        path: 'production/schedules',
        query: { unitId: selectedUnit, scheduleDate, shift },
        signal,
      }),
  });
  const data = schedule.data?.data;
  const scheduleKey = `${selectedUnit}:${scheduleDate}:${shift}:${data?.schedule?.version ?? 'new'}`;
  const notes =
    notesDraft && notesDraft.key === scheduleKey
      ? notesDraft.value
      : (data?.schedule?.notes ?? '');
  const isAssigned = (person: ProductionSchedulePerson) =>
    draft[person.personId] ?? person.assigned;
  const selectedCount = (data?.people ?? []).filter(isAssigned).length;
  const setPerson = (personId: string, assigned: boolean) =>
    setDraft((current) => ({ ...current, [personId]: assigned }));
  const selectAll = () =>
    setDraft(
      Object.fromEntries(
        (data?.people ?? []).map((person) => [person.personId, true]),
      ),
    );
  const selectNone = () =>
    setDraft(
      Object.fromEntries(
        (data?.people ?? []).map((person) => [person.personId, false]),
      ),
    );
  const save = useMutation({
    retry: false,
    mutationFn: () =>
      api.request<ScheduleResult>({
        path: 'production/schedules',
        method: 'PUT',
        json: {
          unitId: selectedUnit,
          scheduleDate,
          shift,
          personIds: (data?.people ?? [])
            .filter(isAssigned)
            .map((person) => person.personId),
          notes: notes.trim() || null,
        },
      }),
    onSuccess: () => {
      setDraft({});
      setNotesDraft(null);
      toaster.show({ type: 'success', title: t('production.scheduleSaved') });
      void queryClient.invalidateQueries({
        queryKey: ['production-schedule'],
      });
    },
    onError: (error) =>
      toaster.show({
        type: 'error',
        title:
          error instanceof Error ? error.message : t('production.saveFailed'),
      }),
  });
  const publish = useMutation({
    retry: false,
    mutationFn: () =>
      api.request<{ data: { id: string; status: string } }>({
        path: `production/schedules/${data?.schedule?.id}/publish`,
        method: 'POST',
      }),
    onSuccess: () => {
      toaster.show({
        type: 'success',
        title: t('production.schedulePublishSuccess'),
      });
      void queryClient.invalidateQueries({
        queryKey: ['production-schedule'],
      });
    },
    onError: (error) =>
      toaster.show({
        type: 'error',
        title:
          error instanceof Error
            ? error.message
            : t('production.schedulePublishFailed'),
      }),
  });
  const saveAndPublish = useMutation({
    retry: false,
    mutationFn: async () => {
      const saved = await api.request<ScheduleResult>({
        path: 'production/schedules',
        method: 'PUT',
        json: {
          unitId: selectedUnit,
          scheduleDate,
          shift,
          personIds: (data?.people ?? [])
            .filter(isAssigned)
            .map((person) => person.personId),
          notes: notes.trim() || null,
        },
      });
      const scheduleId = saved.data.schedule?.id;
      if (!scheduleId) {
        throw new Error(t('production.schedulePublishFailed'));
      }
      return api.request<{ data: { id: string; status: string } }>({
        path: `production/schedules/${scheduleId}/publish`,
        method: 'POST',
      });
    },
    onSuccess: () => {
      setDraft({});
      setNotesDraft(null);
      toaster.show({
        type: 'success',
        title: t('production.schedulePublishSuccess'),
      });
      void queryClient.invalidateQueries({
        queryKey: ['production-schedule'],
      });
    },
    onError: (error) =>
      toaster.show({
        type: 'error',
        title:
          error instanceof Error
            ? error.message
            : t('production.schedulePublishFailed'),
      }),
  });
  const copyYesterday = useMutation({
    retry: false,
    mutationFn: () =>
      api.request<ScheduleResult>({
        path: 'production/schedules',
        query: {
          unitId: selectedUnit,
          scheduleDate: addDays(scheduleDate, -1),
          shift,
        },
      }),
    onSuccess: (res) => {
      const prevAssigned = new Set(
        (res.data.people ?? [])
          .filter((person) => person.assigned)
          .map((person) => person.personId),
      );
      if (prevAssigned.size === 0) {
        toaster.show({
          type: 'warning',
          title: t('production.copyYesterdayEmpty'),
        });
        return;
      }
      const nextDraft: Record<string, boolean> = {};
      let matchedCount = 0;
      for (const person of data?.people ?? []) {
        const assigned = prevAssigned.has(person.personId);
        nextDraft[person.personId] = assigned;
        if (assigned) matchedCount += 1;
      }
      setDraft(nextDraft);
      toaster.show({
        type: 'success',
        title: t('production.copyYesterdaySuccess', { count: matchedCount }),
      });
    },
    onError: (error) =>
      toaster.show({
        type: 'error',
        title:
          error instanceof Error ? error.message : t('production.loadFailed'),
      }),
  });
  const resetFilters = () => {
    setDraft({});
    setNotesDraft(null);
  };
  const summary = data?.summary ?? { planned: 0, assigned: 0 };
  const status = data?.schedule?.status ?? 'draft';
  const busy = save.isPending || publish.isPending || saveAndPublish.isPending;
  return (
    <PageContainer>
      <PageHeader
        title={t('production.schedules')}
        description={t('production.schedulesDescription')}
      />
      <Card>
        <CardHeader className='flex flex-row flex-wrap items-end justify-between gap-3'>
          <div>
            <CardTitle className='flex items-center gap-2'>
              <CalendarDays className='size-4' />
              {t('production.scheduleTitle')}
            </CardTitle>
            <CardDescription>
              {t('production.scheduleDescription')}
            </CardDescription>
          </div>
          <div className='flex flex-wrap items-end gap-2'>
            <label className='grid gap-1 text-sm'>
              <span>{t('production.unit')}</span>
              <select
                className={nativeSelectClass}
                value={selectedUnit}
                onChange={(event) => {
                  setUnitId(event.target.value);
                  resetFilters();
                }}
              >
                {units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.name}
                  </option>
                ))}
              </select>
            </label>
            <label className='grid gap-1 text-sm'>
              <span>{t('production.date')}</span>
              <Input
                type='date'
                value={scheduleDate}
                onChange={(event) => {
                  setScheduleDate(event.target.value);
                  resetFilters();
                }}
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span>{t('production.shift')}</span>
              <select
                className={nativeSelectClass}
                value={shift}
                onChange={(event) => {
                  setShift(event.target.value as 'day' | 'night');
                  resetFilters();
                }}
              >
                <option value='day'>{t('production.shiftDay')}</option>
                <option value='night'>{t('production.shiftNight')}</option>
              </select>
            </label>
            <Button
              type='button'
              variant='outline'
              size='icon'
              onClick={() => void schedule.refetch()}
              aria-label={t('production.refresh')}
            >
              <RefreshCw className='size-4' />
            </Button>
          </div>
        </CardHeader>
      </Card>
      <ReadOnlyNotice
        canManage={access.canManage}
        canApprove={access.canApprove}
      />
      {!selectedUnit ? (
        <Card>
          <CardHeader>
            <CardTitle>{t('production.noUnits')}</CardTitle>
            <CardDescription>
              {t('production.noUnitsDescription')}
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Card>
          <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-3'>
            <div>
              <CardTitle>{t('production.scheduleRoster')}</CardTitle>
              <CardDescription>
                {t('production.scheduleSummary')
                  .replace('{planned}', String(summary.planned))
                  .replace('{assigned}', String(selectedCount))}
              </CardDescription>
            </div>
            <div className='flex flex-wrap items-center gap-2'>
              {showField('status') ? (
                <StatusBadge
                  tone={status === 'published' ? 'success' : 'neutral'}
                  size='sm'
                >
                  {status === 'published'
                    ? t('production.schedulePublished')
                    : t('production.scheduleDraft')}
                </StatusBadge>
              ) : null}
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={
                  !access.canManage ||
                  !selectedUnit ||
                  copyYesterday.isPending
                }
                onClick={() => copyYesterday.mutate()}
              >
                <Copy className='mr-1 size-3.5' />
                {t('production.copyYesterdayShift')}
              </Button>
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={!access.canManage}
                onClick={selectAll}
              >
                {t('production.selectAll')}
              </Button>
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={!access.canManage}
                onClick={selectNone}
              >
                {t('production.selectNone')}
              </Button>
            </div>
          </CardHeader>
          <div className='overflow-x-auto'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className='w-16'>
                    {t('production.assigned')}
                  </TableHead>
                  <TableHead className='w-1/2'>
                    {t('production.person')}
                  </TableHead>
                  <TableHead>{t('production.position')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(data?.people ?? []).map((person) => (
                  <TableRow key={person.personId}>
                    <TableCell>
                      <Checkbox
                        disabled={!access.canManage}
                        checked={isAssigned(person)}
                        onCheckedChange={(checked) =>
                          setPerson(person.personId, Boolean(checked))
                        }
                      />
                    </TableCell>
                    <TableCell>{person.personName}</TableCell>
                    <TableCell>{person.positionName}</TableCell>
                  </TableRow>
                ))}
                {!data?.people.length ? (
                  <TableRow>
                    <TableCell colSpan={3} className='text-muted-foreground'>
                      {t('production.noProductionPeople')}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </div>
          <div className='flex flex-wrap items-end gap-2 border-t p-4'>
            {showField('notes') ? (
              <label className='grid flex-1 gap-1 text-sm sm:max-w-md'>
                <span>{t('production.notes')}</span>
                <Input
                  value={notes}
                  disabled={!access.canManage}
                  onChange={(event) =>
                    setNotesDraft({
                      key: scheduleKey,
                      value: event.target.value,
                    })
                  }
                />
              </label>
            ) : null}
            <Button
              type='button'
              variant='outline'
              className='sm:ml-auto'
              disabled={busy || !selectedUnit || !access.canManage}
              onClick={() => save.mutate()}
            >
              <Save className='size-4' />
              {t('production.saveSchedule')}
            </Button>
            {access.canManage && access.canApprove ? (
              <Button
                type='button'
                disabled={
                  busy ||
                  !selectedUnit ||
                  status === 'published' ||
                  selectedCount === 0
                }
                onClick={() => saveAndPublish.mutate()}
              >
                <Send className='size-4' />
                {t('production.saveAndPublishSchedule')}
              </Button>
            ) : (
              <Button
                type='button'
                variant='outline'
                disabled={
                  busy ||
                  !access.canApprove ||
                  !data?.schedule ||
                  data.schedule.status === 'published' ||
                  selectedCount === 0
                }
                onClick={() => publish.mutate()}
              >
                <Send className='size-4' />
                {t('production.publishSchedule')}
              </Button>
            )}
          </div>
        </Card>
      )}
    </PageContainer>
  );
}
