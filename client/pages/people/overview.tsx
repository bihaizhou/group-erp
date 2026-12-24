import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ApiClientError, useApiClient } from '@nocobase/app-client';
import { useQuery } from '@tanstack/react-query';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import {
  DashboardMetric,
  DashboardMetricGrid,
} from '#components/module-dashboard/dashboard';
import { PeopleLoading, PeopleErrorNotice, PeopleRefresh } from './controls.js';
import {
  evaluate,
  metricKey,
  sumFacts,
  monthEnd,
  type Insights,
  type Company,
} from '../../../shared/talent.js';
import { Box, Nav, Grid, Pick, Notice } from './insights/ui.js';
import {
  useTalent,
  sameMetric,
  ProfileAccessContext,
} from './insights/use-talent.js';
import {
  Trend,
  Attention,
  Productivity,
  Structure,
  Matrix,
  Skills,
  Bench,
} from './insights/analysis.js';
import { TalentEditor } from './insights/editor.js';

const sections = [
  'overview',
  'staffing',
  'analytics',
  'grid',
  'bench',
  'skills',
];
function Shortcut({ kind }: { kind: string }) {
  const { t } = useTalent();
  const { can } = useCan({
    resource: { type: 'page', id: 'people-' + kind },
    action: 'access',
  });
  return can ? (
    <Link
      className='rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-muted'
      to={'/human-resources/' + kind}
    >
      {t(('people.' + kind) as never)}
    </Link>
  ) : null;
}
export default function PeopleOverviewPage() {
  const api = useApiClient(),
    { tr, t, num, fmt, title } = useTalent();
  const { can: viewProfiles } = useCan({
    resource: { type: 'page', id: 'people-profiles' },
    action: 'access',
  });
  const [params, set] = useSearchParams();
  const [edit, setEdit] = useState<{ data: Insights; co: Company } | null>(
    null,
  );
  const [saved, setSaved] = useState(false);
  const period = params.get('month') ?? '',
    subject = params.get('subjectId') ?? '',
    section = params.get('view') ?? 'overview';
  const active = sections.includes(section) ? section : 'overview';
  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    set(next, { replace: true });
    setSaved(false);
  }
  const query = useQuery({
    queryKey: ['people-insights', period],
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      api.request<{ data: Insights }>({
        path: 'people/insights',
        query: period ? { month: period } : {},
        signal,
      }),
  });
  const accessDenied =
    query.error instanceof ApiClientError &&
    (query.error.status === 401 || query.error.status === 403);
  const data = accessDenied ? undefined : query.data?.data,
    all = data?.companies ?? [],
    co = all.find((c) => c.id === subject);
  const cs = co ? [co] : subject ? [] : all;
  const first = cs[0];
  const seenMetrics = new Set<string>();
  const metrics = (
    co ? co.layout.metrics : all.flatMap((c) => c.layout.metrics)
  ).filter((m) => {
    if (!m.visible) return false;
    const id = metricKey(m);
    if (seenMetrics.has(id)) return false;
    seenMetrics.add(id);
    return true;
  });
  const columns = metrics.filter((m) => m.column ?? m.headline);
  const heads = metrics
    .filter((m) => m.headline && (co || cs.every((c) => sameMetric(c, m))))
    .slice(0, 6);
  const selected =
    metrics.find((m) => metricKey(m) === params.get('measure')) ?? metrics[0];
  const choose = (s: string) => change('subjectId', s);
  const trend = {
    companies: cs,
    all,
    metric: selected,
    metrics,
    select: (k: string) => change('measure', k),
  };
  async function startEdit(id: string) {
    const current = await query.refetch();
    const fresh = current.data?.data;
    const project = fresh?.companies.find((c) => c.id === id);
    if (!current.isError && fresh && project?.canEdit)
      setEdit({ co: project, data: fresh });
  }
  const facts = sumFacts(cs.map((c) => c.summary.facts));
  const end = data
    ? data.month === data.today.slice(0, 7)
      ? data.today
      : monthEnd(data.month)
    : '';
  return (
    <PageContainer
      className='performance-board space-y-4'
      data-talent-overview=''
    >
      <PageHeader
        title={t('people.overview')}
        description={tr('subtitle')}
        actions={
          !edit && (
            <PeopleRefresh
              busy={query.isFetching}
              onClick={() => void query.refetch()}
            />
          )
        }
      />
      {edit ? (
        <TalentEditor
          co={edit.co}
          data={edit.data}
          done={async (ok) => {
            if (!ok) {
              setEdit(null);
              return;
            }
            setSaved(false);
            const result = await query.refetch();
            setSaved(!result.isError);
            setEdit(null);
          }}
        />
      ) : query.isError && !data ? (
        <PeopleErrorNotice
          error={query.error}
          retry={() => void query.refetch()}
        />
      ) : !data ? (
        <PeopleLoading />
      ) : (
        <>
          {query.isError && (
            <>
              <Notice>{tr('stale')}</Notice>
              <PeopleErrorNotice
                error={query.error}
                retry={() => void query.refetch()}
              />
            </>
          )}
          <div className='flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3'>
            <div className='w-64 max-w-full'>
              <Pick
                value={co?.id ?? ''}
                set={choose}
                items={all}
                empty={tr('all')}
                label={tr('project')}
              />
            </div>
            <Input
              type='month'
              className='w-44'
              aria-label={tr('month')}
              value={data.month}
              max={data.today.slice(0, 7)}
              onChange={(e) => {
                if (e.target.value && e.target.value <= data.today.slice(0, 7))
                  change('month', e.target.value);
              }}
            />
            <div className='ml-auto flex flex-wrap items-center gap-3'>
              {saved && !query.isError && (
                <span role='status' className='text-sm'>
                  {tr('saved')}
                </span>
              )}
              {co?.canEdit ? (
                <Button
                  variant='outline'
                  size='sm'
                  disabled={query.isFetching}
                  onClick={() => void startEdit(co.id)}
                >
                  {tr('manage')}
                </Button>
              ) : co?.frozen ? (
                <span className='text-xs text-muted-foreground'>
                  {tr('locked')}
                </span>
              ) : (
                !co && <Notice>{tr('configure')}</Notice>
              )}
            </div>
          </div>
          {first && selected ? (
            <ProfileAccessContext.Provider value={!!viewProfiles}>
              {!heads.length && <Notice>{tr('dataMissing')}</Notice>}
              <DashboardMetricGrid>
                {heads.map((m) => (
                  <DashboardMetric
                    key={metricKey(m)}
                    label={title(m)}
                    value={num(evaluate(m, facts), m.digits)}
                    unit={m.unit}
                    hint={
                      co && m.target != null
                        ? tr('target') + ' ' + fmt(m.target, m)
                        : undefined
                    }
                  />
                ))}
              </DashboardMetricGrid>
              <Nav
                keys={sections}
                value={active}
                set={(v) => change('view', v)}
              />
              {active === 'overview' && (
                <>
                  {co ? (
                    <Box title={tr('jobList')} hint={tr('jobHelp')}>
                      <Grid
                        heads={[
                          'job',
                          'category',
                          'budget',
                          'staff',
                          'vacant',
                          'excess',
                          'now',
                        ]}
                        nums={[2, 3, 4, 5, 6]}
                        keys={[3, 4]}
                        rows={co.summary.jobs.map((j) => [
                          `${co.id}:${j.id}`,
                          j.name,
                          j.category || '—',
                          j.budget,
                          j.staff,
                          j.budget == null
                            ? null
                            : Math.max(0, j.budget - j.staff),
                          j.budget == null
                            ? null
                            : Math.max(0, j.staff - j.budget),
                          j.critical ? j.ready : '—',
                        ])}
                        limit={6}
                      />
                    </Box>
                  ) : (
                    <Box title={tr('compare')} hint={tr('locations')}>
                      <Grid
                        heads={[
                          'project',
                          ...columns.map((m) => ({
                            id: metricKey(m),
                            name: title(m),
                          })),
                        ]}
                        nums={columns.map((_, i) => i + 1)}
                        keys={columns.flatMap((m, i) =>
                          m.headline ? [i + 1] : [],
                        )}
                        rows={cs.map((c) => [
                          c.id,
                          <Button
                            key={c.id}
                            variant='link'
                            className='h-auto p-0'
                            onClick={() => choose(c.id)}
                          >
                            {c.name}
                          </Button>,
                          ...columns.map((m) =>
                            sameMetric(c, m)
                              ? fmt(evaluate(m, c.summary.facts), m)
                              : '—',
                          ),
                        ])}
                      />
                    </Box>
                  )}
                  <Trend {...trend} />
                  <Attention companies={cs} end={end} choose={choose} />
                </>
              )}
              {active === 'analytics' && <Productivity cs={cs} {...trend} />}
              {active === 'staffing' && <Structure cs={cs} end={end} />}
              {active === 'grid' && (
                <Matrix
                  key={subject + data.month}
                  cs={cs}
                  dimensions={data.dimensions}
                />
              )}
              {active === 'bench' && <Bench cs={cs} />}
              {active === 'skills' && (
                <Skills cs={cs} dimensions={data.dimensions} />
              )}
            </ProfileAccessContext.Provider>
          ) : (
            <Box title={tr('overview')}>
              <Notice>{tr('free')}</Notice>
            </Box>
          )}
          <Box title={tr('ref')}>
            <div className='flex flex-wrap gap-2'>
              {[
                'dimensions',
                'models',
                'profiles',
                'evaluations',
                'developmentPlans',
                'workforcePlans',
              ].map((k) => (
                <Shortcut key={k} kind={k} />
              ))}
            </div>
          </Box>
        </>
      )}
    </PageContainer>
  );
}
