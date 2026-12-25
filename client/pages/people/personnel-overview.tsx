import { Link, useSearchParams } from 'react-router';
import { usePeopleOptions } from './hooks.js';
import { PeopleSelect } from './controls.js';
import type { Kind } from './model.js';
import { useTranslation } from '@nocobase/i18n/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import {
  ArrowLeftRight,
  BriefcaseBusiness,
  CalendarClock,
  Contact,
  FileUser,
} from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import {
  DashboardMetric,
  DashboardMetricGrid,
  DashboardRefresh,
  DashboardStatus,
  DashboardTableCard,
  DashboardTodoCard,
  DashboardViewAll,
  formatDashboardDate,
  useDashboardCount,
  useDashboardList,
  useDashboardRefresh,
} from '#components/module-dashboard/index';
import { TableCell, TableRow } from '#components/ui/table';
import { Badge } from '#components/ui/badge';
import { PersonnelContractChart } from '#components/module-charts';

type EmployeeRow = {
  id: string;
  code: string;
  name: string;
  status: string;
  updatedAt: string;
};

type ChangeRow = {
  id: string;
  code: string;
  name: string;
  status: string;
  data?: { type?: string; effectiveDate?: string };
};

type ContractRow = {
  id: string;
  code: string;
  name: string;
  subjectId: string | null;
  contractEnd: string;
  daysLeft: number;
};

function ProjectFilter({ kind }: { kind: Kind }) {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const options = usePeopleOptions(kind);
  return (
    <div className='w-full sm:w-56'>
      <PeopleSelect
        label={t('people.fields.subjectId')}
        value={params.get('subjectId') ?? ''}
        onChange={(id) => {
          const next = new URLSearchParams(params);
          if (id) next.set('subjectId', id);
          else next.delete('subjectId');
          setParams(next, { replace: true });
        }}
        items={[
          { value: '', label: t('people.allCompanies') },
          ...(options.data?.data.orgSubjects?.rows ?? []).map((v) => ({
            value: v.id,
            label: v.name,
          })),
        ]}
      />
    </div>
  );
}

export default function PersonnelOverviewPage() {
  const { t, i18n } = useTranslation();
  const { refresh, busy } = useDashboardRefresh();
  const employees = useCan({
    resource: { type: 'composite', id: 'people.employees' },
    action: 'read',
  });
  const employments = useCan({
    resource: { type: 'composite', id: 'people.employments' },
    action: 'read',
  });
  const assignments = useCan({
    resource: { type: 'composite', id: 'people.assignments' },
    action: 'read',
  });
  const changes = useCan({
    resource: { type: 'composite', id: 'people.changes' },
    action: 'read',
  });

  const [params] = useSearchParams();
  const subjectId = params.get('subjectId');
  const scope: Record<string, string> = subjectId ? { subjectId } : {};
  const detail = (path: string) =>
    subjectId
      ? path +
        (path.includes('?') ? '&' : '?') +
        'subjectId=' +
        encodeURIComponent(subjectId)
      : path;
  const filterKind = employees.can
    ? 'employees'
    : employments.can
      ? 'employments'
      : assignments.can
        ? 'assignments'
        : changes.can
          ? 'changes'
          : null;

  const activeEmployees = useDashboardCount(
    'people',
    'activeEmployees',
    'people/employees',
    { ...scope, period: 'working' },
    employees.can && employments.can,
  );
  const waiting = useDashboardCount(
    'people',
    'waiting',
    'people/employees',
    { ...scope, period: 'waiting' },
    employees.can && employments.can,
  );
  const handover = useDashboardCount(
    'people',
    'handover',
    'people/changes',
    { ...scope, period: 'handover' },
    changes.can,
  );
  const pendingChanges = useDashboardCount(
    'people',
    'pendingChanges',
    'people/changes',
    { ...scope, status: 'pending' },
    changes.can,
  );
  const employmentCount = useDashboardCount(
    'people',
    'employments',
    'people/employments',
    { ...scope, period: 'current' },
    employments.can,
  );
  const assignmentCount = useDashboardCount(
    'people',
    'assignments',
    'people/assignments',
    { ...scope, period: 'current' },
    assignments.can,
  );
  const recentContracts = useDashboardList<ContractRow>(
    'people',
    'recentContracts',
    'people/contract-expiries',
    { ...scope, days: 90 },
    employments.can,
  );
  const recentEmployees = useDashboardList<EmployeeRow>(
    'people',
    'recentEmployees',
    'people/employees',
    scope,
    employees.can,
  );
  const recentChanges = useDashboardList<ChangeRow>(
    'people',
    'recentChanges',
    'people/changes',
    scope,
    changes.can,
  );

  return (
    <PageContainer className='performance-board space-y-4'>
      <PageHeader
        title={t('dashboard.people.title')}
        description={t('dashboard.people.description')}
        actions={<DashboardRefresh busy={busy} onClick={refresh} />}
      />
      {filterKind && <ProjectFilter kind={filterKind} />}
      <DashboardMetricGrid className='lg:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))]!'>
        {employees.can && employments.can ? (
          <DashboardMetric
            label={t('dashboard.people.metrics.activeEmployees')}
            value={activeEmployees.data}
            isLoading={activeEmployees.isLoading}
            icon={Contact}
            to={detail('/functions/personnel/employees?period=working')}
          />
        ) : null}
        {employees.can && employments.can && (
          <DashboardMetric
            label={t('people.ux.waiting')}
            value={waiting.data}
            isLoading={waiting.isLoading}
            icon={CalendarClock}
            to={detail('/functions/personnel/employees?period=waiting')}
          />
        )}
        {changes.can && (
          <DashboardMetric
            label={t('people.ux.handover')}
            value={handover.data}
            isLoading={handover.isLoading}
            icon={ArrowLeftRight}
            to={detail('/functions/personnel/changes?period=handover')}
          />
        )}

        {changes.can ? (
          <DashboardMetric
            label={t('dashboard.people.metrics.pendingChanges')}
            value={pendingChanges.data}
            isLoading={pendingChanges.isLoading}
            icon={ArrowLeftRight}
            to={detail('/functions/personnel/changes?status=pending')}
          />
        ) : null}
        {employments.can ? (
          <DashboardMetric
            label={t('dashboard.people.metrics.employments')}
            value={employmentCount.data}
            isLoading={employmentCount.isLoading}
            icon={FileUser}
            to={detail('/functions/personnel/employments')}
          />
        ) : null}
        {assignments.can ? (
          <DashboardMetric
            label={t('dashboard.people.metrics.assignments')}
            value={assignmentCount.data}
            isLoading={assignmentCount.isLoading}
            icon={BriefcaseBusiness}
            to={detail('/functions/personnel/assignments')}
          />
        ) : null}
        {employments.can ? (
          <DashboardMetric
            label={t('dashboard.people.metrics.contracts')}
            value={recentContracts.total}
            isLoading={recentContracts.isLoading}
            icon={CalendarClock}
            to={detail('/functions/personnel/employments?period=expiring')}
          />
        ) : null}
      </DashboardMetricGrid>
      {employments.can ? (
        <PersonnelContractChart
          detailUrl={detail('/functions/personnel/employments?period=expiring')}
          contracts={recentContracts.data ?? []}
          loading={recentContracts.isLoading}
        />
      ) : null}
      {employments.can ? (
        <DashboardTableCard
          title={t('dashboard.people.contractExpiries')}
          description={t('dashboard.people.contractExpiriesDescription')}
          columns={[
            t('dashboard.common.name'),
            t('dashboard.people.contractDate'),
            t('dashboard.people.contractLeft'),
          ]}
          isLoading={recentContracts.isPending}
          isError={recentContracts.isError}
          onRetry={() => void recentContracts.refetch()}
          isEmpty={recentContracts.data?.length === 0}
          footer={
            <DashboardViewAll
              to={detail('/functions/personnel/employments?period=expiring')}
            >
              {t('dashboard.viewAll')}
            </DashboardViewAll>
          }
        >
          {recentContracts.data?.slice(0, 5).map((row) => (
            <TableRow key={row.id}>
              <TableCell className='font-medium'>
                <Link
                  className='text-primary hover:underline'
                  to={detail(
                    '/functions/personnel/employments/' +
                      row.id +
                      '?period=expiring',
                  )}
                >
                  {row.name}
                </Link>
              </TableCell>
              <TableCell className='text-muted-foreground'>
                {formatDashboardDate(row.contractEnd, i18n.language)}
              </TableCell>
              <TableCell>
                <Badge
                  variant={row.daysLeft < 0 ? 'destructive' : 'secondary'}
                  className='tabular-nums'
                >
                  {row.daysLeft < 0
                    ? t('dashboard.people.contractExpired', {
                        count: Math.abs(row.daysLeft),
                      })
                    : t('dashboard.people.contractDays', {
                        count: row.daysLeft,
                      })}
                </Badge>
              </TableCell>
            </TableRow>
          ))}
        </DashboardTableCard>
      ) : null}
      <div className='grid gap-4 2xl:grid-cols-2'>
        {employees.can ? (
          <DashboardTableCard
            title={t('dashboard.people.recentEmployees')}
            description={t('dashboard.people.recentEmployeesDescription')}
            columns={[
              t('people.fields.code', { defaultValue: '工号' }),
              t('people.fields.name', { defaultValue: '姓名' }),
              t('dashboard.common.status'),
              t('dashboard.common.date'),
            ]}
            isLoading={recentEmployees.isPending}
            isError={recentEmployees.isError}
            onRetry={() => void recentEmployees.refetch()}
            isEmpty={recentEmployees.data?.length === 0}
            footer={
              <DashboardViewAll to={detail('/functions/personnel/employees')}>
                {t('dashboard.viewAll')}
              </DashboardViewAll>
            }
          >
            {recentEmployees.data?.map((row) => (
              <TableRow key={row.id}>
                <TableCell className='font-medium'>{row.code}</TableCell>
                <TableCell>{row.name}</TableCell>
                <TableCell>
                  <DashboardStatus status={row.status} />
                </TableCell>
                <TableCell className='text-muted-foreground'>
                  {formatDashboardDate(row.updatedAt, i18n.language)}
                </TableCell>
              </TableRow>
            ))}
          </DashboardTableCard>
        ) : null}
        {changes.can ? (
          <DashboardTableCard
            title={t('dashboard.people.recentChanges')}
            description={t('dashboard.people.recentChangesDescription')}
            columns={[
              t('dashboard.common.code'),
              t('dashboard.common.name'),
              t('dashboard.common.type'),
              t('dashboard.common.status'),
            ]}
            isLoading={recentChanges.isPending}
            isError={recentChanges.isError}
            onRetry={() => void recentChanges.refetch()}
            isEmpty={recentChanges.data?.length === 0}
            footer={
              <DashboardViewAll to={detail('/functions/personnel/changes')}>
                {t('dashboard.viewAll')}
              </DashboardViewAll>
            }
          >
            {recentChanges.data?.map((row) => (
              <TableRow key={row.id}>
                <TableCell className='font-medium'>{row.code}</TableCell>
                <TableCell>{row.name}</TableCell>
                <TableCell>
                  {row.data?.type ? t(`people.values.${row.data.type}`) : '—'}
                </TableCell>
                <TableCell>
                  <DashboardStatus status={row.status} />
                </TableCell>
              </TableRow>
            ))}
          </DashboardTableCard>
        ) : null}
      </div>
      <DashboardTodoCard
        title={t('dashboard.people.todos')}
        description={t('dashboard.people.todosDescription')}
        items={[
          ...(employees.can && employments.can
            ? [
                {
                  label: t('dashboard.people.todo.employees'),
                  to: detail('/functions/personnel/employees?period=working'),
                  icon: Contact,
                  count: activeEmployees.data,
                },
              ]
            : []),
          ...(changes.can
            ? [
                {
                  label: t('dashboard.people.todo.pending'),
                  to: detail('/functions/personnel/changes?status=pending'),
                  icon: ArrowLeftRight,
                  count: pendingChanges.data,
                },
              ]
            : []),
          ...(employments.can
            ? [
                {
                  label: t('dashboard.people.todo.employments'),
                  to: detail('/functions/personnel/employments'),
                  icon: FileUser,
                },
              ]
            : []),
          ...(assignments.can
            ? [
                {
                  label: t('dashboard.people.todo.assignments'),
                  to: detail('/functions/personnel/assignments'),
                  icon: BriefcaseBusiness,
                },
              ]
            : []),
        ]}
      />
    </PageContainer>
  );
}
