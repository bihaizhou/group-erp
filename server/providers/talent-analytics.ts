import {
  financeKeys,
  monthEnd,
  shiftMonth,
  type Facts,
  type Layout,
  type Member,
  type Summary,
  type Choice,
} from '../../shared/talent.js';
import { scalar, type PeopleRow as Row } from './people-model.js';

export type Personnel = {
  assignments: Row[];
  employees: Row[];
  profiles: Row[];
  evaluations: Row[];
  employments: Row[];
  plans: Row[];
  positions: Choice[];
};
type Data = Record<string, unknown>;
const day = (s: string) => Date.parse(s) / 86400000;
const active = (r: Row, date: string) =>
  scalar(r.data?.startDate) <= date &&
  !!r.data?.startDate &&
  (!r.data.endDate || scalar(r.data.endDate) > date);
const persons = (rows: Row[]) =>
  new Set(rows.map((r) => r.personId).filter(Boolean));
export function weighted(
  axes: Layout['axes'],
  scores: Member['skills'],
  axis: 'performance' | 'potential',
) {
  const items = axes.filter((a) => a.axis === axis);
  if (!items.length || items.some((a) => scores[a.id] == null)) return null;
  return (
    items.reduce((sum, a) => sum + a.weight * scores[a.id]!, 0) /
    items.reduce((sum, a) => sum + a.weight, 0)
  );
}
function band(score: number | null, cuts: [number, number] | null) {
  return score === null || !cuts
    ? null
    : score < cuts[0]
      ? 0
      : score < cuts[1]
        ? 1
        : 2;
}
export function periodEnd(period: string, today: string) {
  return period === today.slice(0, 7) ? today : monthEnd(period);
}
export type SourceData = Partial<Layout['inputs']>;
export function summarize(
  personnel: Personnel,
  layout: Layout,
  period: string,
  today: string,
  live: SourceData = {},
  details = true,
): Summary {
  const {
    employees,
    assignments,
    profiles,
    employments,
    evaluations,
    plans,
    positions,
  } = personnel;
  const end = periodEnd(period, today),
    start = period + '-01',
    from = shiftMonth(period, 1 - layout.reviewMonths) + '-01';
  const within = (v: unknown) => scalar(v) >= start && scalar(v) <= end;
  const current = assignments.filter((a) => active(a, end));
  const main = current.filter((a) => a.data.type === 'primary'),
    primary = assignments.filter((a) => a.data?.type === 'primary');
  const people = persons(main),
    counts = new Map<string, number>();
  let problems =
    current.filter(
      (a) => !['primary', 'partTime'].includes(scalar(a.data.type)),
    ).length +
    main.length -
    people.size;
  let personDays = 0;
  for (let d = day(start); d <= day(end); d++) {
    const date = new Date(d * 86400000).toISOString().slice(0, 10);
    personDays += persons(primary.filter((a) => active(a, date))).size;
  }
  const mainByPerson = new Map(main.map((r) => [r.personId, r]));
  const info = new Map(layout.people.map((p) => [p.id, p]));
  const cards = new Map(profiles.map((r) => [r.personId, r])),
    staff = new Map(employees.map((r) => [r.id, r]));
  const jobConfig = new Map(layout.jobs.map((r) => [r.id, r]));
  const positionNames = new Map(positions.map((p) => [p.id, p.name]));
  for (const a of mainByPerson.values()) {
    if (a.positionId)
      counts.set(a.positionId, (counts.get(a.positionId) ?? 0) + 1);
    if (!positionNames.has(a.positionId ?? '')) problems++;
  }
  const jobs = positions
    .filter((p) => counts.has(p.id) || jobConfig.has(p.id))
    .map((p) => {
      const cfg = jobConfig.get(p.id),
        backups = layout.successors.filter(
          (s) =>
            s.id === p.id &&
            people.has(s.personId) &&
            mainByPerson.get(s.personId)?.positionId !== p.id,
        );
      return {
        ...p,
        staff: counts.get(p.id) ?? 0,
        budget: cfg?.budget ?? null,
        category: cfg?.category ?? '',
        manager: !!cfg?.management,
        critical: !!cfg?.critical,
        ready: backups.filter((s) => s.level === 'now').length,
        backup: backups.length,
        owner: cfg?.owner ?? '',
        deadline: cfg?.deadline ?? '',
        certificate: cfg?.certificate ?? '',
      };
    });
  const complete =
    jobs.length > 0 && jobs.every((j) => j.budget != null) && !problems;
  const addJobs = (fn: (j: (typeof jobs)[number]) => number) =>
    jobs.reduce((sum, j) => sum + fn(j), 0);
  const valid = evaluations
    .filter(
      (r) => r.status === 'confirmed' && scalar(r.data.evaluationDate) <= end,
    )
    .sort(
      (a, b) =>
        scalar(b.data.evaluationDate).localeCompare(
          scalar(a.data.evaluationDate),
        ) || scalar(b.updatedAt).localeCompare(scalar(a.updatedAt)),
    );
  const ratingList = (r: Row) =>
    Array.isArray(r.data.ratings) ? (r.data.ratings as Data[]) : [];
  const evs = new Map<string, Row[]>(),
    dev = new Map<string, Row[]>();
  for (const [arr, index] of [
    [valid, evs],
    [plans, dev],
  ] as const)
    for (const r of arr)
      if (r.personId) {
        const list = index.get(r.personId) ?? [];
        list.push(r);
        index.set(r.personId, list);
      }
  const employment = new Map(
    employments.filter((r) => active(r, end)).map((r) => [r.personId, r]),
  );
  let reviewed = 0,
    qualified = 0,
    certRequired = 0,
    certified = 0,
    multi = 0;
  const members: Member[] = [];
  for (const [id, a] of mainByPerson) {
    if (!id) continue;
    const meta = info.get(id),
      job = a.positionId ?? '',
      cfg = jobConfig.get(job),
      person = staff.get(id),
      card = cards.get(id),
      contract = employment.get(id);
    const history = evs.get(id) ?? [],
      latest = history[0],
      skills: Member['skills'] = {};
    const recent = latest && scalar(latest.data.evaluationDate) >= from;
    const ratings = recent ? ratingList(latest) : [];
    for (const r of ratings)
      if (
        typeof r.confirmedScore === 'number' &&
        r.confirmedScore >= 1 &&
        r.confirmedScore <= 5
      )
        skills[scalar(r.dimensionId)] = r.confirmedScore;
    if (recent && Object.keys(skills).length) {
      reviewed++;
      if (
        layout.axes.length &&
        layout.axes.every(
          (x) => skills[x.id] != null && skills[x.id]! >= x.target,
        )
      )
        qualified++;
    }
    if (cfg?.certificate) {
      certRequired++;
      if (
        meta?.license === cfg.certificate &&
        meta?.expiry &&
        meta.expiry >= end
      )
        certified++;
    }
    if (meta?.otherJobs.some((j) => j !== job)) multi++;
    if (!details) continue;
    const performance = weighted(layout.axes, skills, 'performance'),
      potential = weighted(layout.axes, skills, 'potential');
    const x = band(performance, layout.performance),
      y = band(potential, layout.potential);
    members.push({
      id,
      // A scoped primary assignment can predate the employee's talent card.
      name: person?.name || card?.name || a.name || a.code,
      profileId: card?.id ?? '',
      job,
      skills,
      performance,
      potential,
      cell: x === null || y === null ? 'unrated' : String(y) + x,
      hire: scalar(contract?.data.startDate),
      education: scalar(person?.data.education),
      employment: scalar(contract?.data.type),
      evidence: recent
        ? [
            scalar(latest.data.summary),
            ...ratings.map((r) => scalar(r.evidence)),
          ]
            .filter(Boolean)
            .join(' · ')
            .slice(0, 900)
        : '',
      period: recent ? scalar(latest.data.period) : '',
      history: history.slice(0, 12).map((r) => ({
        id: r.id,
        period: scalar(r.data.period),
        ratings: ratingList(r)
          .filter((i) => typeof i.confirmedScore === 'number')
          .map((i) => scalar(i.confirmedScore))
          .join(' / '),
      })),
      plans: (dev.get(id) ?? [])
        .filter(
          (r) =>
            r.status !== 'cancelled' && scalar(r.createdAt).slice(0, 10) <= end,
        )
        .map((r) => ({
          id: r.id,
          name: scalar(r.data.goal) || r.name,
          due: scalar(r.data.dueDate),
          owner: scalar(r.data.owner),
          status: r.status,
        })),
    });
  }
  const entered = employments.filter((e) => within(e.data.startDate)),
    left = employments.filter((e) => within(e.data.endDate));
  const moved = primary.filter(
    (a) =>
      within(a.data.startDate) &&
      !entered.some(
        (e) =>
          e.personId === a.personId && e.data.startDate === a.data.startDate,
      ),
  );
  const due = plans.filter(
    (r) => ['active', 'completed'].includes(r.status) && within(r.data.dueDate),
  );
  const mature = employments.filter((e) => {
    const d = day(scalar(e.data.startDate)) + layout.earlyDays;
    return d >= day(start) && d <= day(end);
  });
  const expiring = plans.filter(
    (r) =>
      r.status === 'active' &&
      scalar(r.data.dueDate) < end &&
      scalar(r.createdAt).slice(0, 10) <= end,
  );
  const keyLost = persons(
    left.filter((e) =>
      primary.some(
        (a) =>
          a.personId === e.personId &&
          a.data.endDate === e.data.endDate &&
          jobConfig.get(a.positionId ?? '')?.critical,
      ),
    ),
  ).size;
  const source: Summary['source'] = {},
    inputs = { ...layout.inputs };
  for (const key of financeKeys) {
    if (live[key] != null) {
      inputs[key] = live[key]!;
      source[key] = 'live';
    } else if (inputs[key] != null) source[key] = 'published';
  }
  if (
    inputs.hours === null &&
    inputs.shifts !== null &&
    layout.shiftHours &&
    inputs.extra !== null
  ) {
    inputs.hours = inputs.shifts * layout.shiftHours + inputs.extra;
    source.hours = 'estimate';
  }
  const average = personDays / (day(end) - day(start) + 1);
  const facts: Facts = {
    ...inputs,
    staff: people.size,
    average,
    fte: inputs.external == null ? null : average + inputs.external,
    budget: complete ? addJobs((j) => j.budget!) : null,
    vacant: complete ? addJobs((j) => Math.max(j.budget! - j.staff, 0)) : null,
    excess: complete ? addJobs((j) => Math.max(j.staff - j.budget!, 0)) : null,
    partTime: current.filter((a) => a.data.type === 'partTime').length,
    managers: jobs.every((j) => jobConfig.has(j.id))
      ? addJobs((j) => (j.manager ? j.staff : 0))
      : null,
    entered: persons(entered).size,
    left: persons(left).size,
    internal: persons(moved).size,
    keyLost: layout.jobs.some((j) => j.critical) ? keyLost : null,
    early: persons(
      mature.filter(
        (e) =>
          e.data.endDate &&
          day(scalar(e.data.endDate)) - day(scalar(e.data.startDate)) <=
            layout.earlyDays,
      ),
    ).size,
    newHires: persons(mature).size,
    critical: jobs.filter((j) => j.critical).length,
    ready: jobs.filter((j) => j.critical && j.ready > 0).length,
    reviewed,
    qualified: layout.axes.length ? qualified : null,
    due: due.length,
    onTime: due.filter(
      (r) =>
        r.status === 'completed' &&
        scalar(r.statusChangedAt || r.updatedAt).slice(0, 10) <=
          scalar(r.data.dueDate),
    ).length,
    overdue: expiring.length,
    multi,
    certified,
    certRequired,
    promoted: layout.people.filter(
      (p) => people.has(p.id) && within(p.promotion),
    ).length,
  };
  return {
    facts,
    source,
    members,
    jobs: details ? jobs : [],
    problems,
    missingPlans: expiring.filter((r) => !people.has(r.personId)).length,
  };
}
