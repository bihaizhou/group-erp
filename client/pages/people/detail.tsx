import { useIsMobile } from '#hooks/use-mobile';
import { usePeopleRefresh } from './hooks.js';
import { businessDate } from '#lib/business-date';
import {
  assignmentLabel,
  periodOf,
  showChangeField,
  textValue,
} from './model.js';
import { useTranslation } from '@nocobase/i18n/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Outlet, useLocation, useParams } from 'react-router';
import { RouteChildPage } from '#components/route-child-page';
import { RouteDrawer } from '#components/route-drawer';
import { BackButton } from '#components/back-button';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { StatusBadge } from '#components/status-badge';
import { LongText } from '#components/long-text';
import { Button } from '#components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '#components/ui/card';
import { usePeopleRecord, usePeopleOptions, usePeopleCan } from './hooks.js';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { PeopleErrorNotice, PeopleLoading, PeopleRefresh } from './controls.js';
import { TalentCard } from './talent-card.js';
import { CareerTimeline } from './career.js';
import { WorkflowActions } from './workflow-action.js';
import { ApprovalTimeline } from './approval-timeline.js';
import { ContractEndAction } from './contract-end.js';
import { ChangeChecklist } from './change-checklist.js';
import {
  fields,
  kindFromPath,
  recordValue,
  workflows,
  canEditPeopleRecord,
  type Data,
  type Value,
  type Kind,
} from './model.js';

function relatedParent(pathname: string): string | undefined {
  const match =
    /\/people\/(profiles|employees)\/(?:[^/]+)\/(?:evaluations|developmentPlans)\//u.exec(
      pathname,
    );
  return match?.[1];
}

const peopleResources: Record<string, string> = {
  employees: 'employee',
  employments: 'employment',
  assignments: 'assignment',
  changes: 'change',
  dimensions: 'dimension',
  models: 'model',
  profiles: 'profile',
  evaluations: 'evaluation',
  developmentPlans: 'developmentPlan',
  workforcePlans: 'workforcePlan',
};

export default function PeopleDetailPage({
  kind: fixedKind,
  idParam = 'recordId',
}: { kind?: Kind; idParam?: 'recordId' | 'relatedId' } = {}) {
  const { t, i18n } = useTranslation(),
    location = useLocation(),
    params = useParams();
  const kind = fixedKind ?? kindFromPath(location.pathname),
    id = params[idParam];
  const record = usePeopleRecord(kind, id),
    options = usePeopleOptions(kind),
    canWrite = usePeopleCan(kind),
    canCreateChange = usePeopleCan('changes'),
    refresh = usePeopleRefresh(),
    historyAccess = useCan({
      resource: { type: 'page', id: 'people-history' },
      action: 'access',
    }).can,
    canViewTalentCard = useCan({
      resource: { type: 'page', id: 'people-profiles' },
      action: 'access',
    }).can,
    canViewPersonnelRecord = useCan({
      resource: { type: 'page', id: 'people-employees' },
      action: 'access',
    }).can,
    pageFields = usePageFieldVisibility(
      relatedParent(location.pathname) === 'profiles'
        ? `people-profiles-${kind === 'evaluations' ? 'evaluation' : 'development'}`
        : `people-${kind}-detail`,
    ),
    resource = `people.${peopleResources[kind]}`;
  const row = record.data?.data,
    mobile = useIsMobile();
  const cache = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const name = (source: string, id: Value) =>
    options.data?.data[source]?.rows.find((r) => r.id === id)?.name ?? '—';
  const display = (key: string, value: Value): string => {
    if (value === null || value === undefined || value === '') return '—';
    const field = fields[kind].find((f) => f.key === key);
    if (key === 'assignmentId') {
      const item = options.data?.data.assignments?.rows.find(
        (r) => r.id === value,
      );
      if (item) return assignmentLabel(item, options.data?.data);
    }
    if (field?.source) return name(field.source, value);
    if (field?.type === 'boolean') return t(value ? 'people.yes' : 'people.no');
    if (field?.choices) return t(`people.values.${textValue(value)}`);
    if (field?.type === 'date')
      return new Date(`${textValue(value)}T00:00:00`).toLocaleDateString(
        i18n.language,
      );
    if (typeof value === 'number') return value.toLocaleString(i18n.language);
    return textValue(value);
  };
  const actions = (
    <>
      {row &&
      canWrite &&
      !record.isError &&
      !options.isError &&
      canEditPeopleRecord(kind, row.status) &&
      !(kind === 'profiles' && mobile) ? (
        <Button
          nativeButton={false}
          render={<Link to={{ pathname: 'edit', search: location.search }} />}
        >
          {t('people.edit')}
        </Button>
      ) : null}
      {kind === 'employees' && row?.status === 'active' && canCreateChange ? (
        <Button
          variant='outline'
          nativeButton={false}
          render={
            <Link
              to={`/functions/personnel/changes/new?personId=${encodeURIComponent(row.id)}${row.subjectId ? `&subjectId=${encodeURIComponent(row.subjectId)}` : ''}`}
            />
          }
        >
          {t('people.initiateChange')}
        </Button>
      ) : null}
      {kind === 'employees' && row?.profileId && canViewTalentCard ? (
        <Button
          variant='outline'
          nativeButton={false}
          render={<Link to={`/human-resources/profiles/${row.profileId}`} />}
        >
          {t('people.viewTalentCard')}
        </Button>
      ) : null}
      {kind === 'profiles' && row?.personId && canViewPersonnelRecord ? (
        <Button
          variant='outline'
          nativeButton={false}
          render={
            <Link to={`/functions/personnel/employees/${row.personId}`} />
          }
        >
          {t('people.viewPersonnelRecord')}
          {mobile ? ' · ' + t('people.ux.desktop') : ''}
        </Button>
      ) : null}
      {row && historyAccess && (
        <Button
          variant='outline'
          nativeButton={false}
          render={
            <Link
              to={
                '/human-resources/history?' +
                (kind === 'employees' ? 'personId' : 'recordId') +
                '=' +
                row.id
              }
            />
          }
        >
          {t('people.ux.history')}
          {mobile ? ' · ' + t('people.ux.desktop') : ''}
        </Button>
      )}
      {kind === 'employments' &&
      row &&
      canWrite &&
      !record.isError &&
      periodOf(row, options.data?.meta?.businessDate ?? businessDate()) ===
        'current' ? (
        <ContractEndAction
          row={row}
          onSaved={() => {
            void record.refetch();
            void refresh();
          }}
        />
      ) : null}
      <PeopleRefresh
        busy={refreshing || record.isFetching || options.isFetching}
        onClick={() => {
          setRefreshing(true);
          void Promise.all([
            record.refetch(),
            options.refetch(),
            kind === 'profiles' && row?.personId
              ? cache.invalidateQueries({
                  queryKey: ['people-talent', row.personId],
                })
              : kind === 'employees' && row
                ? cache.invalidateQueries({
                    queryKey: ['people-career', row.id],
                  })
                : Promise.resolve(),
          ]).finally(() => setRefreshing(false));
        }}
      />
    </>
  );
  const body =
    record.isError || options.isError ? (
      <PeopleErrorNotice
        error={record.error ?? options.error}
        retry={() => {
          void record.refetch();
          void options.refetch();
        }}
      />
    ) : !row ? (
      <PeopleLoading />
    ) : (
      <div className='flex flex-col gap-6'>
        {kind === 'profiles' ? (
          <>
            {mobile && (
              <p className='text-sm text-muted-foreground'>
                {t('people.ux.desktopHelp')}
              </p>
            )}
            <TalentCard profile={row} pageKey={`people-${kind}-detail`} />
          </>
        ) : (
          <>
            <div className='flex items-center gap-2'>
              {kind === 'assignments' || kind === 'employments' ? (
                <>
                  <StatusBadge>
                    {t(
                      'people.ux.' +
                        periodOf(
                          row,
                          options.data?.meta?.businessDate ?? businessDate(),
                        ),
                    )}
                  </StatusBadge>
                  <span className='text-xs text-muted-foreground'>
                    {t('people.ux.recordState')} ·{' '}
                    {t('people.states.' + row.status)}
                  </span>
                </>
              ) : (
                <StatusBadge>{t('people.states.' + row.status)}</StatusBadge>
              )}
              <span className='text-sm text-muted-foreground'>{row.code}</span>
            </div>
            {kind === 'employees' && row.status === 'inactive' && (
              <p className='rounded-md bg-muted p-3 text-sm'>
                {t('people.ux.inactive')}
              </p>
            )}
            <dl className='grid gap-4 md:grid-cols-2'>
              {fields[kind]
                .filter((field) => pageFields.visible(resource, field.key))
                .filter(
                  (field) =>
                    kind !== 'changes' ||
                    (showChangeField(
                      textValue(row.data.type),
                      field.key,
                      row.data.changeEmployer,
                    ) &&
                      recordValue(row, field.key) != null &&
                      recordValue(row, field.key) !== ''),
                )
                .map((field) => (
                  <div
                    key={field.key}
                    className='grid gap-1 sm:grid-cols-[8rem_1fr] sm:gap-4'
                  >
                    <dt className='text-sm text-muted-foreground'>
                      {t(`people.fields.${field.key}`)}
                    </dt>
                    <dd className='min-w-0 text-sm break-words'>
                      <LongText>
                        {display(field.key, recordValue(row, field.key))}
                      </LongText>
                    </dd>
                  </div>
                ))}
            </dl>
            {kind === 'employees' ? (
              <CareerTimeline personId={row.id} options={options.data?.data} />
            ) : null}
            {kind === 'dimensions' ? (
              <Card>
                <CardHeader>
                  <CardTitle>{t('people.standards')}</CardTitle>
                </CardHeader>
                <CardContent className='flex flex-col gap-3'>
                  {(row.data.standards as string[]).map((s, index) => (
                    <div key={s}>
                      <p className='text-sm font-medium'>
                        {t('people.scoreStandard', { score: index + 1 })}
                      </p>
                      <LongText>{s}</LongText>
                    </div>
                  ))}
                </CardContent>
              </Card>
            ) : null}
            {kind === 'models' ? (
              <Card>
                <CardHeader>
                  <CardTitle>{t('people.fields.items')}</CardTitle>
                </CardHeader>
                <CardContent className='flex flex-col gap-3'>
                  {(row.data.items as Data[]).map((item) => (
                    <div
                      key={textValue(item.dimensionId)}
                      className='flex justify-between gap-4 text-sm'
                    >
                      <span>{name('dimensions', item.dimensionId)}</span>
                      <span className='tabular-nums'>
                        {t('people.targetScore', { score: item.target })}
                      </span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            ) : null}
            {kind === 'evaluations' ? (
              <Card>
                <CardHeader>
                  <CardTitle>{t('people.dimensionTable')}</CardTitle>
                </CardHeader>
                <CardContent className='flex flex-col gap-4'>
                  {(row.data.ratings as Data[]).map((rating) => {
                    const dimension = (
                      (row.snapshot?.dimensions as Data[] | undefined) ?? []
                    ).find((d) => d.dimensionId === rating.dimensionId);
                    return (
                      <div
                        key={textValue(rating.dimensionId)}
                        className='flex flex-col gap-2 rounded-lg border p-4'
                      >
                        <p className='text-sm font-medium'>
                          {textValue(
                            dimension?.name ??
                              name('dimensions', rating.dimensionId),
                          )}
                        </p>
                        <div className='grid gap-3 sm:grid-cols-3'>
                          {['selfScore', 'managerScore', 'confirmedScore'].map(
                            (key) => (
                              <div key={key}>
                                <p className='text-xs text-muted-foreground'>
                                  {t(`people.fields.${textValue(key)}`)}
                                </p>
                                <p className='text-sm tabular-nums'>
                                  {typeof rating[key] === 'number'
                                    ? rating[key].toLocaleString(
                                        i18n.language,
                                        { maximumFractionDigits: 1 },
                                      )
                                    : t('people.unrated')}
                                </p>
                                <LongText>
                                  {textValue(
                                    rating[`${textValue(key)}Evidence`] ?? '—',
                                  )}
                                </LongText>
                              </div>
                            ),
                          )}
                        </div>
                        {dimension ? (
                          <p className='text-sm text-muted-foreground'>
                            {t('people.targetScore', {
                              score: dimension.target,
                            })}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            ) : null}
            {kind === 'workforcePlans' ? (
              <Card>
                <CardHeader>
                  <CardTitle>{t('people.fields.items')}</CardTitle>
                </CardHeader>
                <CardContent className='flex flex-col gap-4'>
                  {(row.data.items as Data[]).map((item) => {
                    const baseline = (
                      (row.snapshot?.items as Data[] | undefined) ?? []
                    ).find((v) => v.positionId === item.positionId);
                    return (
                      <div
                        key={textValue(item.positionId)}
                        className='flex flex-col gap-2 rounded-lg border p-4'
                      >
                        <p className='text-sm font-medium'>
                          {textValue(
                            baseline?.positionName ??
                              name('orgPositions', item.positionId),
                          )}
                        </p>
                        <div className='grid gap-3 sm:grid-cols-3'>
                          {[
                            ['baseline', baseline?.baseline],
                            ['requested', item.requested],
                            ['approved', item.approved],
                            [
                              'currentStaffing',
                              row.currentStaffing?.[textValue(item.positionId)],
                            ],
                          ].map(([key, value]) => (
                            <div key={textValue(key)}>
                              <p className='text-xs text-muted-foreground'>
                                {t(`people.fields.${textValue(key)}`)}
                              </p>
                              <p className='text-lg font-medium tabular-nums'>
                                {textValue(value ?? '—')}
                              </p>
                            </div>
                          ))}
                        </div>
                        <LongText>{textValue(item.basis)}</LongText>
                        {((row.data.taskResults as Data[] | undefined) ?? [])
                          .filter((task) => task.positionId === item.positionId)
                          .map((task) => (
                            <div
                              key={textValue(task.positionId)}
                              className='flex flex-col gap-2'
                            >
                              <p className='text-sm'>
                                {t('people.fields.owner')} ·{' '}
                                {textValue(task.owner)}
                              </p>
                              <StatusBadge>
                                {t(`people.states.${textValue(task.status)}`)}
                              </StatusBadge>
                              <LongText>
                                {textValue(task.result || '—')}
                              </LongText>
                              <p className='text-xs text-muted-foreground'>
                                {t('people.linkedAssignments', {
                                  count: (task.assignmentIds as string[])
                                    .length,
                                })}
                              </p>
                            </div>
                          ))}
                        <p className='text-sm text-muted-foreground'>
                          {t(`people.values.${textValue(item.approach)}`)} ·{' '}
                          {textValue(item.dueDate)}
                        </p>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            ) : null}
          </>
        )}
        {kind === 'changes' && row.checklist?.items.length ? (
          <ChangeChecklist
            changeId={row.id}
            checklist={row.checklist}
            canEdit={canWrite && row.status !== 'cancelled'}
          />
        ) : null}
        {kind === 'changes' && row.approval ? (
          <ApprovalTimeline approval={row.approval} />
        ) : null}
        {workflows.includes(kind) ? (
          <WorkflowActions kind={kind} row={row} />
        ) : null}
        {row.workflow ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('people.processingHistory')}</CardTitle>
            </CardHeader>
            <CardContent className='flex flex-col gap-4'>
              {row.workflow.history.map((entry) => (
                <div
                  key={entry.at + entry.transition}
                  className='flex flex-col gap-1 border-b pb-3 last:border-0'
                >
                  <p className='text-sm font-medium'>
                    {t(
                      entry.transition === '$create'
                        ? 'people.create'
                        : `people.transitions.${entry.transition}`,
                    )}
                  </p>
                  <p className='text-xs text-muted-foreground'>
                    {new Date(entry.at).toLocaleString(i18n.language)} ·{' '}
                    {entry.actorName || '—'}
                  </p>
                  <LongText>{textValue(entry.input.reason ?? '—')}</LongText>
                </div>
              ))}
            </CardContent>
          </Card>
        ) : null}
      </div>
    );
  if (['profiles', 'evaluations', 'workforcePlans'].includes(kind))
    return (
      <RouteChildPage>
        <PageContainer
          className={kind === 'profiles' ? 'max-w-7xl' : 'max-w-4xl'}
        >
          <BackButton />
          <PageHeader
            title={row?.name ?? t(`people.${kind}`)}
            actions={actions}
          />
          {body}
          <Outlet />
        </PageContainer>
      </RouteChildPage>
    );
  return (
    <RouteDrawer
      title={row?.name ?? t(`people.${kind}`)}
      footer={actions}
      className='sm:max-w-2xl'
    >
      {body}
      <Outlet />
    </RouteDrawer>
  );
}
