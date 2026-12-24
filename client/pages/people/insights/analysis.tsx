import { useTalent, sameMetric, ProfileAccessContext } from './use-talent.js';
import { useState, useContext } from 'react';
import { Link } from 'react-router';
import { LongText } from '#components/long-text';
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '#components/ui/collapsible';
import { Button } from '#components/ui/button';
import { EChartBox } from '#components/echart-box';
import {
  evaluate,
  metricKey,
  sumFacts,
  financeKeys,
  type Company,
  type Member,
  type Insights,
  type Metric,
  type Source,
} from '../../../../shared/talent.js';
import { Box, Grid, Pick, Notice, type GridRow } from './ui.js';

function identified<T extends { id?: string }>(records: T[]): [string, T][] {
  // Frozen reports predating record IDs can contain identical display values.
  const copies = new Map<string, number>();
  return records.map((record) => {
    if (record.id) return [record.id, record];
    const content = JSON.stringify(record);
    const copy = (copies.get(content) ?? 0) + 1;
    copies.set(content, copy);
    return [`frozen:${content}:${copy}`, record];
  });
}

export function Attention({
  companies,
  end,
  choose,
}: {
  companies: Company[];
  end: string;
  choose: (id: string) => void;
}) {
  const { tr, title, fmt, num } = useTalent();
  const items: GridRow[] = [];
  for (const c of companies) {
    const { members, jobs, facts, problems, missingPlans } = c.summary;
    const add = (id: string, msg: string, who?: string, date?: string) =>
      items.push([
        `${c.id}:${id}`,
        <Button
          key={c.id}
          variant='link'
          className='h-auto justify-start p-0'
          onClick={() => choose(c.id)}
        >
          {c.name}
        </Button>,
        msg,
        who || '—',
        date || '—',
      ]);
    if (problems) add('badData', tr('badData'));
    if (facts.vacant == null && facts.staff)
      add('basisMissing', tr('basisMissing'));
    for (const m of c.layout.metrics.filter(
      (m) => m.visible && m.threshold != null,
    )) {
      const v = evaluate(m, facts);
      if (
        v != null &&
        (m.direction === 'above' ? v > m.threshold! : v < m.threshold!)
      )
        add(
          'metric:' + metricKey(m),
          title(m) +
            ' ' +
            fmt(v, m) +
            ' · ' +
            tr(m.direction) +
            ' ' +
            fmt(m.threshold, m),
          m.owner || tr('unassigned'),
          m.deadline ?? '',
        );
    }
    for (const j of jobs) {
      if (j.budget != null && j.budget !== j.staff)
        add(
          'budget:' + j.id,
          j.name +
            ' · ' +
            tr(j.budget > j.staff ? 'vacant' : 'excess') +
            ' ' +
            num(Math.abs(j.budget - j.staff)),
          j.owner,
          j.deadline,
        );
      if (j.critical && j.ready === 0)
        add(
          'noReady:' + j.id,
          j.name + ' · ' + tr('noReady'),
          j.owner,
          j.deadline,
        );
    }
    const jobById = new Map(jobs.map((j) => [j.id, j]));
    const personById = new Map(c.layout.people.map((p) => [p.id, p]));
    for (const p of members) {
      const job = jobById.get(p.job),
        extra = personById.get(p.id);
      if (
        job?.certificate &&
        (extra?.license !== job.certificate ||
          !extra?.expiry ||
          Date.parse(extra.expiry) - Date.parse(end) <=
            c.layout.warnDays * 86400000)
      )
        add(
          'certificate:' + p.id,
          p.name + ' · ' + job.certificate + ' · ' + tr('riskCert'),
          job.owner,
          extra?.expiry ?? '',
        );
      for (const [planId, plan] of identified(p.plans))
        if (plan.status === 'active' && plan.due < end)
          add(
            `plan:${p.id}:${planId}`,
            p.name + ' · ' + plan.name,
            plan.owner,
            plan.due,
          );
    }
    if (missingPlans) add('overdue', tr('overdue') + ' ' + missingPlans);
  }
  return (
    <Box title={tr('alerts') + ' · ' + items.length}>
      {items.length ? (
        <Grid
          heads={['project', 'issue', 'owner', 'deadline']}
          rows={items}
          limit={6}
        />
      ) : (
        <Notice>{tr('noAlert')}</Notice>
      )}
    </Box>
  );
}
export function Trend({
  companies,
  all,
  metric,
  metrics,
  select,
}: {
  companies: Company[];
  all: Company[];
  metric: Metric;
  metrics: Metric[];
  select: (v: string) => void;
}) {
  const { tr, title, fmt } = useTalent();
  const group = companies.length === 1 ? companies[0].layout.group : '';
  const keys = companies[0].history.map((h) => h.month);
  const series = (cs: Company[]) =>
    keys.map((_, i) =>
      cs.length && cs.every((c) => sameMetric(c, metric))
        ? evaluate(metric, sumFacts(cs.map((c) => c.history[i].facts)))
        : null,
    );
  const local = series(companies),
    total = series(all);
  const peers = series(all.filter((c) => group && c.layout.group === group));
  const current = local[12],
    prev = local[11];
  const lines = [
    {
      name: companies.length === 1 ? companies[0].name : tr('mean'),
      data: local.slice(1),
    },
    ...(companies.length === 1 && all.length > 1
      ? [{ name: tr('mean'), data: total.slice(1) }]
      : []),
    ...(group && all.filter((c) => c.layout.group === group).length > 1
      ? [{ name: tr('peers'), data: peers.slice(1) }]
      : []),
  ];
  const target = companies.length === 1 ? metric.target : null;
  return (
    <Box
      title={tr('trend')}
      hint={tr('sourceHint')}
      action={
        <div className='w-56 max-w-full'>
          <Pick
            value={metricKey(metric)}
            label={tr('monthMetric')}
            items={metrics.map((m) => ({ id: metricKey(m), name: title(m) }))}
            set={select}
          />
        </div>
      }
    >
      <div className='mb-3 flex flex-wrap gap-x-7 gap-y-2 text-xs text-muted-foreground'>
        {[
          [tr('current'), current],
          [tr('previous'), prev],
          [
            tr('delta'),
            current != null && prev != null ? current - prev : null,
          ],
          [tr('lastYear'), local[0]],
          [
            tr('yearDelta'),
            current != null && local[0] != null ? current - local[0] : null,
          ],
          ...(companies.length === 1 ? [[tr('mean'), total[12]] as const] : []),
          ...(group ? [[tr('peers'), peers[12]] as const] : []),
          ...(target != null ? [[tr('target'), target] as const] : []),
        ].map(([key, v]) => (
          <span key={String(key)}>
            {key}{' '}
            <span data-figure={key === tr('current') ? 'key' : 'value'}>
              {fmt(v as number | null, metric)}
            </span>
          </span>
        ))}
      </div>
      <EChartBox
        height={226}
        empty={!lines.some((s) => s.data.some((v) => v != null))}
        emptyText={tr('noTrend')}
        option={{
          grid: {
            left: 12,
            right: 20,
            top: 18,
            bottom: 44,
            containLabel: true,
          },
          legend: { bottom: 0 },
          tooltip: { trigger: 'axis', renderMode: 'richText' },
          xAxis: { type: 'category', data: keys.slice(1), boundaryGap: false },
          yAxis: { type: 'value', scale: true },
          series: lines.map((s) => ({
            type: 'line' as const,
            ...s,
            showSymbol: true,
            symbolSize: 5,
            connectNulls: false,
          })),
        }}
      />
    </Box>
  );
}
export function Productivity({
  cs,
  all,
  metric,
  metrics,
  select,
}: {
  cs: Company[];
  all: Company[];
  metric: Metric;
  metrics: Metric[];
  select: (v: string) => void;
}) {
  const { tr, title, num, pct, fmt } = useTalent();
  const keys = cs[0].history.slice(1).map((h) => h.month);
  const movement = (key: Source) =>
    keys.map((_, i) => sumFacts(cs.map((c) => c.history[i + 1].facts))[key]);
  const f = sumFacts(cs.map((c) => c.summary.facts));
  return (
    <>
      <Trend
        companies={cs}
        all={all}
        metric={metric}
        metrics={metrics}
        select={select}
      />
      <Box title={tr('analytics')} hint={tr('sourceHelp')}>
        <Grid
          heads={[
            'monthMetric',
            'current',
            'previous',
            'lastYear',
            'target',
            'mean',
          ]}
          nums={[1, 2, 3, 4, 5]}
          keys={[1]}
          rows={metrics.map((m) => {
            const v = (l: Company[], i: number) =>
              l.every((c) => sameMetric(c, m))
                ? fmt(
                    evaluate(m, sumFacts(l.map((c) => c.history[i].facts))),
                    m,
                  )
                : '—';
            return [
              metricKey(m),
              title(m),
              v(cs, 12),
              v(cs, 11),
              v(cs, 0),
              cs.length === 1 ? fmt(m.target, m) : '—',
              v(all, 12),
            ];
          })}
        />
      </Box>
      <Box title={tr('flow')} hint={tr('cohort')}>
        <EChartBox
          height={214}
          option={{
            grid: {
              left: 12,
              right: 16,
              top: 12,
              bottom: 42,
              containLabel: true,
            },
            legend: { bottom: 0 },
            tooltip: { trigger: 'axis' },
            xAxis: { type: 'category', data: keys },
            yAxis: { type: 'value', minInterval: 1 },
            series: (['entered', 'left'] as const).map((key) => ({
              name: tr(key),
              type: 'line',
              data: movement(key),
            })),
          }}
        />
        <Grid
          heads={[
            'project',
            'entered',
            'left',
            'left_average',
            'early_newHires',
            'keyLost',
            'internal',
            'promoted',
          ]}
          nums={[1, 2, 3, 4, 5, 6, 7]}
          keys={[3]}
          rows={cs.map((c) => {
            const r = c.summary.facts;
            return [
              c.id,
              c.name,
              r.entered,
              r.left,
              pct(r.left, r.average),
              pct(r.early, r.newHires),
              r.keyLost,
              r.internal,
              r.promoted,
            ];
          })}
        />
      </Box>
      <Box title={tr('source')} hint={tr('sourceHint')}>
        <Grid
          heads={['monthMetric', 'summary', ...cs]}
          nums={[1]}
          keys={[1]}
          rows={financeKeys.map((k) => [
            k,
            tr(k),
            num(f[k], 2),
            ...cs.map((c) => (
              <span key={c.id}>
                {num(c.summary.facts[k], 2)}{' '}
                <small data-figure='note'>
                  {tr(c.summary.source[k] ?? 'absent')}
                </small>
              </span>
            )),
          ])}
        />
        {cs
          .filter((c) => c.layout.basis)
          .map((c) => (
            <Notice key={c.id}>
              {c.name} · {c.layout.basis}
            </Notice>
          ))}
      </Box>
    </>
  );
}

type Person = { id: string; p: Member; c: Company };
const list = (cs: Company[]) =>
  cs.flatMap((c) =>
    c.summary.members.map((p) => ({ id: `${c.id}:${p.id}`, p, c })),
  );
const job = ({ c, p }: Person) => c.summary.jobs.find((j) => j.id === p.job);
function Name({ row, compact = false }: { row: Person; compact?: boolean }) {
  const { p } = row;
  const { tr } = useTalent();
  const can = useContext(ProfileAccessContext);
  if (!can || !p.profileId) return <span>{compact ? '—' : p.name}</span>;
  return (
    <Link
      className='font-medium hover:underline'
      target='_blank'
      rel='noopener noreferrer'
      title={tr('newTab')}
      to={'/human-resources/profiles/' + p.profileId}
    >
      {compact ? tr('viewFile') : p.name}
    </Link>
  );
}
export function Structure({ cs, end }: { cs: Company[]; end: string }) {
  const { tr, num, pct } = useTalent();
  const members = list(cs);
  const seen = new Set<string>();
  const rows = members.filter((r) => {
    if (seen.has(r.p.id)) return false;
    seen.add(r.p.id);
    return true;
  });
  const distribution = (key: string, fn: (r: Person) => string | undefined) => {
    const buckets = new Map<string, number>();
    for (const row of rows) {
      const k = fn(row) || tr('unknown');
      buckets.set(k, (buckets.get(k) ?? 0) + 1);
    }
    return (
      <Box key={key} title={tr(key)}>
        <Grid
          heads={[key, 'staff', { id: 'percent', name: '%' }]}
          nums={[1, 2]}
          keys={[1]}
          rows={[...buckets]
            .sort((a, b) => b[1] - a[1])
            .map(([k, n]) => [k, k, n, pct(n, rows.length)])}
          limit={5}
        />
      </Box>
    );
  };
  const year = Number(end.slice(0, 4));
  return (
    <>
      <Box title={tr('jobList')} hint={tr('jobHelp')}>
        <Grid
          heads={[
            'project',
            'job',
            'category',
            'budget',
            'staff',
            'vacant',
            'excess',
            'key',
          ]}
          nums={[3, 4, 5, 6]}
          keys={[4, 5]}
          rows={cs.flatMap((c) =>
            c.summary.jobs.map((j): GridRow => [
              `${c.id}:${j.id}`,
              c.name,
              j.name,
              j.category || '—',
              j.budget,
              j.staff,
              j.budget == null ? null : Math.max(j.budget - j.staff, 0),
              j.budget == null ? null : Math.max(j.staff - j.budget, 0),
              j.critical ? tr('key') : '—',
            ]),
          )}
        />
      </Box>
      <div className='grid gap-4 lg:grid-cols-2'>
        {distribution('category', (r) => job(r)?.category)}
        {distribution('employment', (r) =>
          ['employee', 'contractor', 'other', 'intern'].includes(r.p.employment)
            ? tr(r.p.employment)
            : undefined,
        )}
        {distribution('years', (r) =>
          r.p.hire
            ? num(
                Math.max(
                  0,
                  Math.floor(
                    (Date.parse(end) - Date.parse(r.p.hire)) / 31557600000,
                  ),
                ),
              ) +
              ' ' +
              tr('yearUnit')
            : undefined,
        )}
        {distribution('age', ({ p, c }) => {
          const yearOfBirth = c.layout.people.find(
            (r) => r.id === p.id,
          )?.birthYear;
          return yearOfBirth ? String(year - yearOfBirth) : undefined;
        })}
        {distribution('education', (r) => r.p.education)}
        {distribution(
          'skillLevel',
          ({ c, p }) => c.layout.people.find((v) => v.id === p.id)?.skills,
        )}
      </div>
    </>
  );
}
export function Matrix({
  cs,
  dimensions,
}: {
  cs: Company[];
  dimensions: ChoiceList;
}) {
  const { tr, num } = useTalent(),
    [cell, setCell] = useState('allRows'),
    [id, setId] = useState('');
  const members = list(cs),
    selected = members.filter(({ p }) => cell === 'allRows' || p.cell === cell);
  const person = selected.find((r) => r.id === id) ?? selected[0];
  const cellButton = (k: string) => (
    <Button
      key={k}
      className='h-auto min-h-16 flex-col gap-1 whitespace-normal px-1 py-2 text-center'
      variant={cell === k ? 'secondary' : 'outline'}
      aria-pressed={cell === k}
      onClick={() => {
        setCell(k);
        setId('');
      }}
    >
      <span className='text-xs text-muted-foreground'>{tr('cell' + k)}</span>
      <span className='text-lg' data-figure='key'>
        {members.filter((r) => r.p.cell === k).length}
      </span>
    </Button>
  );
  return (
    <>
      <div className='grid gap-4 xl:grid-cols-2'>
        <Box title={tr('grid')} hint={tr('matrixDesc')}>
          <div className='grid grid-cols-[minmax(3.5rem,0.7fr)_repeat(3,minmax(0,1fr))] items-center gap-1.5'>
            {[2, 1, 0].flatMap((y) => [
              <span className='text-xs text-muted-foreground' key={'y' + y}>
                {tr('row' + y)}
              </span>,
              ...[0, 1, 2].map((x) => cellButton(String(y) + x)),
            ])}
            <span />
            {[0, 1, 2].map((x) => (
              <span
                className='text-center text-xs text-muted-foreground'
                key={x}
              >
                {tr('col' + x)}
              </span>
            ))}
          </div>
          <div className='mt-4 flex flex-wrap gap-2'>
            {['allRows', 'unrated'].map((k) => (
              <Button
                key={k}
                size='sm'
                variant={cell === k ? 'secondary' : 'outline'}
                aria-pressed={cell === k}
                onClick={() => {
                  setCell(k);
                  setId('');
                }}
              >
                {tr(k)} ·{' '}
                {k === 'allRows'
                  ? members.length
                  : members.filter((r) => r.p.cell === k).length}
              </Button>
            ))}
          </div>
        </Box>
        <Box
          title={
            person
              ? person.p.name + ' · ' + (job(person)?.name ?? '—')
              : tr('detail')
          }
          hint={tr('scoreHelp')}
        >
          {person ? (
            <div className='space-y-3 text-sm'>
              <div className='flex flex-wrap gap-4'>
                <span>
                  {tr('performance')}{' '}
                  <b data-figure='key'>{num(person.p.performance, 2)}</b>
                </span>
                <span>
                  {tr('potential')}{' '}
                  <b data-figure='key'>{num(person.p.potential, 2)}</b>
                </span>
                <span>{person.p.period}</span>
              </div>
              <Notice>
                <LongText lines={3}>
                  {tr('evidence') + ' · ' + (person.p.evidence || '—')}
                </LongText>
              </Notice>
              <Grid
                heads={['dimension', 'axis', 'score', 'goal', 'weight']}
                rows={person.c.layout.axes.map((a) => [
                  `${person.id}:${a.id}`,
                  dimensions.find((d) => d.id === a.id)?.name ?? '—',
                  tr(a.axis),
                  person.p.skills[a.id],
                  a.target,
                  a.weight,
                ])}
                nums={[2, 3, 4]}
                keys={[2]}
                limit={4}
              />
              <Collapsible key={person.id}>
                <CollapsibleTrigger
                  render={<Button variant='outline' size='sm' />}
                >
                  {tr('history')} · {person.p.history.length}
                </CollapsibleTrigger>
                <CollapsibleContent>
                  {!person.p.history.length && <Notice>{tr('none')}</Notice>}
                  {identified(person.p.history).map(([historyId, h]) => (
                    <Notice key={historyId}>
                      {h.period} · {h.ratings}
                    </Notice>
                  ))}
                </CollapsibleContent>
              </Collapsible>
              <Notice>
                {tr('plan')} ·{' '}
                {person.p.plans.map((v) => v.name + ' ' + v.due).join(' / ') ||
                  '—'}
              </Notice>
            </div>
          ) : (
            <Notice>{tr('none')}</Notice>
          )}
        </Box>
      </div>
      <Box
        title={tr('detail') + ' · ' + selected.length}
        hint={tr('detailHelp')}
      >
        <Grid
          key={cell}
          heads={[
            'person',
            'project',
            'job',
            'performance',
            'potential',
            'grid',
            'link',
          ]}
          nums={[3, 4]}
          keys={[3]}
          rows={selected.map((r) => [
            r.id,
            <Button
              key={r.id}
              size='sm'
              variant={r === person ? 'secondary' : 'ghost'}
              onClick={() => setId(r.id)}
            >
              {r.p.name}
            </Button>,
            r.c.name,
            job(r)?.name,
            num(r.p.performance, 2),
            num(r.p.potential, 2),
            tr(r.p.cell === 'unrated' ? 'unrated' : 'cell' + r.p.cell),
            <Name key={r.id} row={r} compact />,
          ])}
        />
      </Box>
    </>
  );
}
type ChoiceList = Insights['dimensions'];
export function Bench({ cs }: { cs: Company[] }) {
  const { tr } = useTalent();
  return (
    <Box title={tr('bench')} hint={tr('scoreHelp')}>
      <Grid
        heads={[
          'project',
          'job',
          'holders',
          'backup',
          'level',
          'eta',
          'owner',
          'evidence',
        ]}
        rows={cs.flatMap((c) =>
          c.summary.jobs
            .filter((j) => j.critical)
            .flatMap((j): GridRow[] => {
              const members = c.summary.members,
                holders =
                  members
                    .filter((p) => p.job === j.id)
                    .map((p) => p.name)
                    .join(' / ') || '—';
              const successors = c.layout.successors.filter(
                (s) =>
                  s.id === j.id &&
                  members.some((m) => m.id === s.personId && m.job !== j.id),
              );
              return successors.length
                ? successors.map((s) => [
                    `${c.id}:${j.id}:${s.personId}`,
                    c.name,
                    j.name,
                    holders,
                    members.find((p) => p.id === s.personId)?.name,
                    tr(s.level),
                    s.eta,
                    s.owner || j.owner,
                    s.evidence,
                  ])
                : [
                    [
                      `${c.id}:${j.id}`,
                      c.name,
                      j.name,
                      holders,
                      tr('noReady'),
                      '—',
                      j.deadline || '—',
                      j.owner || '—',
                      '—',
                    ],
                  ];
            }),
        )}
      />
    </Box>
  );
}
export function Skills({
  cs,
  dimensions,
}: {
  cs: Company[];
  dimensions: ChoiceList;
}) {
  const { tr, t, num, pct } = useTalent(),
    members = list(cs);
  const active = dimensions.filter((d) =>
    cs.some(
      (c) =>
        c.layout.axes.some((a) => a.id === d.id) ||
        c.summary.members.some((p) => p.skills[d.id] != null),
    ),
  );
  const f = sumFacts(cs.map((c) => c.summary.facts));
  return (
    <>
      <Box
        title={tr('skills')}
        hint={
          tr('certificateRate') +
          ' ' +
          pct(f.certified, f.certRequired) +
          ' · ' +
          tr('multi') +
          ' ' +
          num(f.multi) +
          ' · ' +
          tr('overdue') +
          ' ' +
          num(f.overdue)
        }
      >
        <Grid
          heads={[
            'person',
            'project',
            'job',
            ...active,
            'otherJobs',
            'license',
            'expiry',
          ]}
          nums={active.map((_, i) => i + 3)}
          rows={members.map((r) => {
            const extra = r.c.layout.people.find((v) => v.id === r.p.id);
            return [
              r.id,
              <Name key={r.id} row={r} />,
              r.c.name,
              job(r)?.name,
              ...active.map((d) => num(r.p.skills[d.id], 1)),
              extra?.otherJobs
                .map((id) => r.c.positions.find((p) => p.id === id)?.name)
                .join(' / ') || '—',
              extra?.license || '—',
              extra?.expiry,
            ];
          })}
        />
      </Box>
      <Box title={tr('duePlan')}>
        <Grid
          heads={['person', 'project', 'plan', 'owner', 'deadline', 'progress']}
          rows={members.flatMap((r) =>
            identified(r.p.plans).map(([planId, plan]): GridRow => [
              `${r.id}:${planId}`,
              <Name key={r.id} row={r} />,
              r.c.name,
              plan.name,
              plan.owner,
              plan.due,
              t(('people.states.' + plan.status) as never, {
                defaultValue: plan.status,
              }),
            ]),
          )}
        />
      </Box>
    </>
  );
}
