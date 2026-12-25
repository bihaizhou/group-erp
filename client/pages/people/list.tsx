import { periodOf, textValue } from './model.js';
import { useRef } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient } from '@nocobase/app-client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, Outlet, useLocation } from 'react-router';
import {
  Download,
  MoreHorizontalIcon,
  PlusIcon,
  UsersRound,
  ArrowDownUp,
} from 'lucide-react';
import { buildExcelCsv, downloadCsvFile } from '#lib/data-exchange';
import { businessDate } from '#lib/business-date';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '#components/ui/table';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '#components/ui/dropdown-menu';
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
} from '#components/ui/empty';
import { useUrlSearch } from '#hooks/use-url-search';
import { usePeopleRefresh, usePeopleOptions, usePeopleCan } from './hooks.js';
import { ContractEndAction } from './contract-end.js';
import {
  PeopleLoading,
  PeopleErrorNotice,
  PeopleSelect,
  PeopleRefresh,
} from './controls.js';
import { readOnly, statuses, workflows, type Kind, type Row } from './model.js';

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

export default function PeopleList({ kind }: { kind: Kind }) {
  const pageFields = usePageFieldVisibility(`people-${kind}`),
    resource = `people.${peopleResources[kind]}`,
    showColumn = (field: string) => pageFields.visible(resource, field);
  const gradeVisible =
    showColumn('grade') && pageFields.visible('people.employee.grade', 'grade');
  const { t, i18n } = useTranslation(),
    api = useApiClient(),
    location = useLocation();
  const writable = usePeopleCan(kind),
    employmentRead = usePeopleCan('employments', 'read'),
    temporal = readOnly.includes(kind),
    canWrite = writable && !temporal,
    canRenew = writable && kind === 'employments',
    refresh = usePeopleRefresh(),
    options = usePeopleOptions(kind);
  const search = useUrlSearch({ resetParams: ['page'] }),
    searchRef = useRef<HTMLInputElement>(null);
  const params = search.searchParams;
  const query = Object.fromEntries(
    [...params].filter(
      ([k, v]) =>
        [
          'q',
          'period',
          'personId',
          'status',
          'subjectId',
          'page',
          'orderBy',
        ].includes(k) && v,
    ),
  );
  const periods =
    kind === 'employees'
      ? employmentRead
        ? ['working', 'waiting']
        : []
      : kind === 'changes'
        ? ['handover']
        : temporal
          ? [
              'current',
              'ended',
              'future',
              ...(kind === 'employments' ? ['expiring'] : []),
            ]
          : [];
  if (temporal && !query.period) query.period = 'current';
  if (
    !periods.includes(query.period) &&
    !(kind === 'employees' && ['working', 'waiting'].includes(query.period))
  )
    delete query.period;
  if (query.status === 'all') delete query.status;
  // Talent cards follow the employee lifecycle: show the active ones first.
  else if (kind === 'profiles' && !query.status) query.status = 'active';
  const data = useQuery({
    retry: false,
    queryKey: ['people-list', kind, params.toString()],
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      api.request<{
        data: Row[];
        meta: {
          page: number;
          pageSize: number;
          businessDate?: string;
          total: number;
        };
      }>({ path: `people/${kind}`, query, signal }),
  });
  const rows = data.data?.data ?? [],
    total = data.data?.meta.total ?? 0,
    page = data.data?.meta.page ?? 1;
  const filtered = Boolean(
    search.search ||
    params.get('period') ||
    params.get('personId') ||
    params.get('status') ||
    params.get('subjectId'),
  );
  const clear = () => {
    search.clear((p) => {
      p.delete('status');
      p.delete('subjectId');
      p.delete('period');
      p.delete('personId');
      p.delete('page');
    });
    searchRef.current?.focus();
  };
  const optionName = (source: string, id: unknown) =>
    options.data?.data[source]?.rows.find((v) => v.id === id)?.name ?? '—';
  const today =
    data.data?.meta.businessDate ??
    options.data?.meta?.businessDate ??
    businessDate();
  const stateLabel = (r: Row) =>
    temporal
      ? t('people.ux.' + periodOf(r, today))
      : t('people.states.' + r.status);
  const extra: { key: string; label: string; value: (row: Row) => string }[] =
    [];
  if (kind === 'assignments' && showColumn('positionId'))
    extra.push({
      key: 'positionId',
      label: t('people.fields.positionId'),
      value: (r) => optionName('orgPositions', r.positionId),
    });
  if (temporal && showColumn('type'))
    extra.push({
      key: 'type',
      label: t('people.fields.type'),
      value: (r) => t('people.values.' + textValue(r.data.type)),
    });
  if (temporal && showColumn('startDate') && showColumn('endDate'))
    extra.push({
      key: 'startDate',
      label: t('people.ux.dates'),
      value: (r) =>
        textValue(r.data.startDate) +
        ' – ' +
        (textValue(r.data.endDate) || t('people.ux.open')),
    });
  if (kind === 'employments' && showColumn('contractEnd'))
    extra.push({
      key: 'contractEnd',
      label: t('people.fields.contractEnd'),
      value: (r) => {
        const date = textValue(r.data.contractEnd),
          days = (Date.parse(date) - Date.parse(today)) / 86400000;
        return !date
          ? '—'
          : periodOf(r, today) !== 'current'
            ? date
            : date +
              ' · ' +
              t(
                days < 0
                  ? 'dashboard.people.contractExpired'
                  : 'dashboard.people.contractDays',
                { count: Math.abs(days) },
              );
      },
    });
  const tracking = query.period === 'handover';
  if (tracking && showColumn('effectiveDate'))
    extra.push({
      key: 'effectiveDate',
      label: t('people.ux.deadline'),
      value: (r) => textValue(r.data.effectiveDate),
    });
  if (tracking)
    extra.push({
      key: 'outstanding',
      label: t('people.ux.openItems'),
      value: (r) =>
        r.outstanding
          ?.map((i) => [i.title, i.owner].filter(Boolean).join(' · '))
          .join(' / ') ?? '—',
    });

  const link = (path: string) => ({ pathname: path, search: location.search });
  const add = (
    <Button nativeButton={false} render={<Link to={link('new')} />}>
      <PlusIcon />
      {t('people.newRecord', { kind: t(`people.${kind}`) })}
    </Button>
  );
  const updateFilter = (key: string, value: string) =>
    search.updateParams((p) => {
      if (value) p.set(key, value);
      else p.delete(key);
      if (key !== 'page') p.delete('page');
    });
  const sort = (field: string) =>
    search.updateParams((p) =>
      p.set('orderBy', p.get('orderBy') === `-${field}` ? field : `-${field}`),
    );
  return (
    <PageContainer>
      <PageHeader
        title={t(`people.${kind}`)}
        description={t(`people.descriptions.${kind}`)}
        actions={
          <>
            {data.data && (rows.length > 0 || filtered) && canWrite
              ? add
              : null}
            {rows.length > 0 ? (
              <Button
                variant='outline'
                size='sm'
                disabled={data.isFetching || data.isError}
                onClick={() => {
                  const csv = buildExcelCsv(
                    rows,
                    [
                      { key: 'code', label: t('people.fields.code') },
                      {
                        key: 'name',
                        label: t(
                          kind === 'employees'
                            ? 'people.fields.employeeName'
                            : 'people.fields.name',
                        ),
                      },
                      {
                        key: 'status',
                        label: t('people.fields.status'),
                        value: stateLabel,
                      },
                      ...extra,
                    ].filter(({ key }) => key === 'name' || showColumn(key)),
                  );
                  downloadCsvFile(`people-${kind}-${businessDate()}.csv`, csv);
                }}
              >
                <Download className='size-4' />
                {t('enterprise.print.exportPage')}
              </Button>
            ) : null}
            <PeopleRefresh
              busy={data.isFetching || options.isFetching}
              onClick={() => {
                void data.refetch();
                void options.refetch();
              }}
            />
          </>
        }
      />
      {canRenew ? (
        <p className='text-sm text-muted-foreground'>
          {t('people.ux.renewHint')}
        </p>
      ) : (
        <ReadOnlyNotice canManage={canWrite} />
      )}
      <div className='flex flex-wrap items-end gap-3'>
        <div className='w-full sm:max-w-xs'>
          <Label htmlFor={`people-search-${kind}`} className='sr-only'>
            {t('people.search')}
          </Label>
          <Input
            ref={searchRef}
            id={`people-search-${kind}`}
            placeholder={t('people.search')}
            {...search.inputProps}
          />
        </div>
        {!temporal && !(kind === 'employees' && query.period) && !tracking && (
          <div className='w-full sm:w-40'>
            <PeopleSelect
              label={t('people.fields.status')}
              value={
                params.get('status') ?? (kind === 'profiles' ? 'active' : 'all')
              }
              onChange={(v) => updateFilter('status', v)}
              items={[
                { value: 'all', label: t('people.allStatuses') },
                ...statuses[kind].map((value) => ({
                  value,
                  label: t(`people.states.${textValue(value)}`),
                })),
              ]}
            />
          </div>
        )}
        {periods.length > 0 && (
          <div className='w-full sm:w-52'>
            <PeopleSelect
              label={t('people.ux.period')}
              value={params.get('period') ?? (temporal ? 'current' : 'all')}
              items={['all', ...periods].map((value) => ({
                value,
                label: t('people.ux.' + value),
              }))}
              onChange={(v) =>
                search.updateParams((p) => {
                  p.set('period', v);
                  p.delete('page');
                  if (kind === 'employees' && v !== 'all') p.delete('status');
                })
              }
            />
          </div>
        )}
        {query.personId && (
          <Button
            variant='outline'
            onClick={() => updateFilter('personId', '')}
          >
            {optionName('employees', query.personId)} ×
          </Button>
        )}
        {kind !== 'dimensions' ? (
          <div className='w-full sm:w-40'>
            <PeopleSelect
              label={t('people.fields.subjectId')}
              value={params.get('subjectId') ?? ''}
              onChange={(v) => updateFilter('subjectId', v)}
              items={[
                { value: '', label: t('people.allCompanies') },
                ...(options.data?.data.orgSubjects?.rows ?? []).map((v) => ({
                  value: v.id,
                  label: v.name,
                })),
              ]}
            />
          </div>
        ) : null}
        {filtered ? (
          <Button variant='ghost' onClick={clear}>
            {t('people.clearFilters')}
          </Button>
        ) : null}
        <span className='text-sm text-muted-foreground'>
          {t('people.total', { count: total })}
        </span>
      </div>
      {options.data &&
      Object.values(options.data.data).some((v) => v.truncated) ? (
        <p className='text-sm text-muted-foreground'>
          {t('people.optionCap', { limit: 1000 })}
        </p>
      ) : null}
      {data.isError || options.isError ? (
        <PeopleErrorNotice
          error={data.error ?? options.error}
          retry={() => {
            void data.refetch();
            void options.refetch();
          }}
        />
      ) : !data.data ? (
        <PeopleLoading />
      ) : rows.length === 0 ? (
        <Empty className='min-h-48 border border-dashed'>
          <EmptyHeader>
            <EmptyMedia variant='icon'>
              <UsersRound />
            </EmptyMedia>
            <EmptyTitle>
              {t(filtered ? 'people.noResults' : 'people.empty', {
                kind: t(`people.${kind}`),
              })}
            </EmptyTitle>
            <EmptyDescription>
              {t(
                filtered
                  ? 'people.noResultsDescription'
                  : canWrite
                    ? 'people.emptyDescription'
                    : 'people.readOnlyEmpty',
              )}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>{!filtered && canWrite ? add : null}</EmptyContent>
        </Empty>
      ) : (
        <div className='overflow-x-auto rounded-lg border'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  {t(
                    kind === 'employees'
                      ? 'people.fields.employeeName'
                      : 'people.fields.name',
                  )}
                </TableHead>
                {showColumn('code') ? (
                  <TableHead>{t('people.fields.code')}</TableHead>
                ) : null}
                {showColumn('subjectId') ? (
                  <TableHead>{t('people.fields.subjectId')}</TableHead>
                ) : null}
                {kind === 'profiles' ? (
                  gradeVisible ? (
                    <TableHead className='text-right'>
                      <Button
                        variant='ghost'
                        size='sm'
                        onClick={() => sort('grade')}
                      >
                        {t('people.fields.grade')}
                        <ArrowDownUp />
                        {params.get('orderBy')?.includes('grade')
                          ? params.get('orderBy')?.startsWith('-')
                            ? '↓'
                            : '↑'
                          : null}
                      </Button>
                    </TableHead>
                  ) : null
                ) : ['changes', 'evaluations', 'developmentPlans'].includes(
                    kind,
                  ) && showColumn('personId') ? (
                  <TableHead>{t('people.fields.personId')}</TableHead>
                ) : null}
                {extra.map((col) => (
                  <TableHead key={col.key}>{col.label}</TableHead>
                ))}
                {showColumn('status') ? (
                  <TableHead>{t('people.fields.status')}</TableHead>
                ) : null}
                {!temporal && !tracking && showColumn('updatedAt') ? (
                  <TableHead>
                    <Button
                      variant='ghost'
                      size='sm'
                      onClick={() => sort('updatedAt')}
                    >
                      {t('people.fields.updatedAt')}
                      <ArrowDownUp />
                      {(params.get('orderBy') ?? '-updatedAt').includes(
                        'updatedAt',
                      )
                        ? (params.get('orderBy') ?? '-updatedAt').startsWith(
                            '-',
                          )
                          ? '↓'
                          : '↑'
                        : null}
                    </Button>
                  </TableHead>
                ) : null}
                <TableHead className='sticky right-0 z-10 w-12 bg-hover text-right shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.08)]'>
                  <span className='sr-only'>{t('people.actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <Link
                      className='block max-w-64 truncate font-medium text-primary underline-offset-4 hover:underline'
                      title={row.name}
                      to={link(row.id)}
                    >
                      {row.name}
                    </Link>
                  </TableCell>
                  {showColumn('code') ? (
                    <TableCell
                      className='max-w-44 truncate font-mono text-xs'
                      title={row.code}
                    >
                      {row.code}
                    </TableCell>
                  ) : null}
                  {showColumn('subjectId') ? (
                    <TableCell>
                      <span
                        className='block max-w-48 truncate'
                        title={optionName('orgSubjects', row.subjectId)}
                      >
                        {optionName('orgSubjects', row.subjectId)}
                      </span>
                    </TableCell>
                  ) : null}
                  {kind === 'profiles' ? (
                    gradeVisible ? (
                      <TableCell
                        data-figure='key'
                        className='text-right tabular-nums'
                      >
                        {row.grade === null
                          ? '—'
                          : t('people.gradeValue', { grade: row.grade })}
                      </TableCell>
                    ) : null
                  ) : ['changes', 'evaluations', 'developmentPlans'].includes(
                      kind,
                    ) && showColumn('personId') ? (
                    <TableCell>
                      {optionName('employees', row.personId)}
                    </TableCell>
                  ) : null}
                  {extra.map((col) => (
                    <TableCell key={col.key} className='whitespace-normal'>
                      <span>{col.value(row)}</span>
                      {col.key === 'contractEnd' &&
                        canRenew &&
                        periodOf(row, today) === 'current' && (
                          <div className='mt-1'>
                            <ContractEndAction
                              row={row}
                              onSaved={() => void refresh()}
                            />
                          </div>
                        )}
                    </TableCell>
                  ))}
                  {showColumn('status') ? (
                    <TableCell>
                      <StatusBadge
                        tone={
                          temporal && periodOf(row, today) !== 'current'
                            ? 'neutral'
                            : [
                                  'active',
                                  'confirmed',
                                  'effective',
                                  'approved',
                                  'completed',
                                ].includes(row.status)
                              ? 'success'
                              : row.status === 'pending'
                                ? 'warning'
                                : 'neutral'
                        }
                      >
                        {stateLabel(row)}
                      </StatusBadge>
                    </TableCell>
                  ) : null}
                  {!temporal && !tracking && showColumn('updatedAt') ? (
                    <TableCell className='whitespace-nowrap text-xs text-muted-foreground tabular-nums'>
                      {new Date(row.updatedAt).toLocaleString(i18n.language)}
                    </TableCell>
                  ) : null}
                  <TableCell className='sticky right-0 z-10 w-12 bg-card text-right shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.08)]'>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant='ghost'
                            size='icon-sm'
                            aria-label={t('people.recordActions', {
                              name: row.name,
                            })}
                          />
                        }
                      >
                        <MoreHorizontalIcon />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align='end'
                        className='w-auto min-w-40'
                      >
                        <DropdownMenuItem render={<Link to={link(row.id)} />}>
                          {t('people.view')}
                        </DropdownMenuItem>
                        {canWrite &&
                        (!workflows.includes(kind) ||
                          row.status === 'draft') ? (
                          <DropdownMenuItem
                            render={<Link to={link(`edit/${row.id}`)} />}
                          >
                            {t('people.edit')}
                          </DropdownMenuItem>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {total > 20 ? (
        <div className='flex flex-wrap items-center justify-end gap-2'>
          <Button
            variant='outline'
            disabled={page <= 1 || data.isFetching}
            onClick={() => updateFilter('page', textValue(page - 1))}
          >
            {t('people.previous')}
          </Button>
          <span className='text-sm'>
            {t('people.page', { page, pages: Math.ceil(total / 20) })}
          </span>
          <Button
            variant='outline'
            disabled={page * 20 >= total || data.isFetching}
            onClick={() =>
              search.updateParams((p) => p.set('page', textValue(page + 1)))
            }
          >
            {t('people.next')}
          </Button>
        </div>
      ) : null}
      <Outlet />
    </PageContainer>
  );
}
