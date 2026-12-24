import { randomUUID } from 'node:crypto';
import type { DatabaseConnection, DatabaseManager } from '@nocobase/db';
import {
  type Insights,
  type Layout,
  type Summary,
  type Company,
  type Choice,
  type SaveInsights,
  shiftMonth,
  initialLayout,
  emptyInputs,
  layoutSchema,
} from '../../shared/talent.js';
import {
  type PeopleActor,
  type PeopleRow as Row,
  peopleFail as fail,
  scalar,
} from './people-model.js';
import type { PeoplePolicies } from './people-service.js';
import { summarize, type Personnel } from './talent-analytics.js';
import { sourceSeries, type Access } from './talent-facts.js';
type RecordRow = Record<string, unknown>;
const choice = (r: RecordRow) => ({ id: scalar(r.id), name: scalar(r.name) });
type Permissions = { read: PeoplePolicies; edit: PeoplePolicies | null };
async function collect(conn: DatabaseConnection, perm: Permissions) {
  async function scan(table: string, policy = perm.read) {
    if (!policy[table]) return fail('PEOPLE_FORBIDDEN');
    const list: Row[] = [];
    for (let offset = 0; ; offset += 1000) {
      const page = await conn
        .repository(table)
        .withPolicy(policy[table])
        .findMany({ limit: 1000, offset, sort: (s) => s.field('id').asc() });
      list.push(...(page as unknown as Row[]));
      if (page.length < 1000) break;
      if (offset >= 100000) return fail('PEOPLE_TOO_MANY_RECORDS');
    }
    return list;
  }
  const [
    employees,
    profiles,
    assignments,
    employments,
    evaluations,
    plans,
    companies,
    units,
    positions,
    dimensions,
    editable,
  ] = await Promise.all([
    scan('personnelEmployees'),
    scan('hrProfiles'),
    scan('personnelAssignments'),
    scan('personnelEmployments'),
    scan('hrEvaluations'),
    scan('hrDevelopmentPlans'),
    scan('orgSubjects'),
    scan('orgUnits'),
    scan('orgPositions'),
    scan('hrDimensions'),
    perm.edit ? scan('hrProfiles', perm.edit) : [],
  ]);
  const ids = new Set(profiles.map((p) => p.subjectId)),
    editableIds = new Set(editable.map((p) => p.id));
  const projects = companies.filter((c) => ids.has(c.id));
  function project(id: string) {
    const inCo = (row: Row) => row.subjectId === id;
    const us = new Set(units.filter(inCo).map((u) => u.id));
    const cards = profiles.filter(inCo);
    const available = new Set(cards.map((p) => p.personId));
    const data: Personnel = {
      employees: employees.filter((e) => available.has(e.id)),
      profiles: cards,
      employments: employments.filter(inCo),
      assignments: assignments.filter(inCo),
      evaluations: evaluations.filter(inCo),
      plans: plans.filter(inCo),
      positions: positions.filter((p) => us.has(scalar(p.unitId))).map(choice),
    };
    return {
      data,
      canEdit: !!cards.length && cards.every((p) => editableIds.has(p.id)),
    };
  }
  return {
    projects,
    project,
    dimensions: dimensions.filter((d) => d.status === 'active').map(choice),
  };
}
async function entries(conn: DatabaseConnection, ids: string[]) {
  const all: RecordRow[] = [];
  for (let i = 0; i < ids.length; i += 75) {
    const batch = ids.slice(i, i + 75);
    for (let offset = 0; ; offset += 500) {
      const page = await conn.repository('hrTalentBoards').findMany({
        filter: (f) => f.or(batch.map((id) => f.string('subjectId').eq(id))),
        sort: (s) => s.field('id').desc(),
        limit: 500,
        offset,
      });
      all.push(...page);
      if (page.length < 500) break;
    }
  }
  return all;
}
function effective(list: RecordRow[], period: string) {
  const latest = list.find((s) => scalar(s.period) <= period);
  const same = latest?.period === period;
  const layout = latest ? layoutSchema.parse(latest.layout) : initialLayout();
  const baseVersion = latest
    ? scalar(latest.period) + '/' + scalar(latest.version)
    : '';
  if (!same) {
    layout.inputs = emptyInputs();
    layout.basis = '';
  }
  return {
    layout,
    baseVersion,
    version: same ? Number(latest?.version) : 0,
    snapshot: same ? (latest?.frozen as Summary | null) : null,
  };
}
function ensureReferences(
  layout: Layout,
  data: Personnel,
  dimensions: Choice[],
  summary: Summary,
) {
  const validJobs = new Set(data.positions.map((j) => j.id)),
    validDims = new Set(dimensions.map((d) => d.id));
  const members = new Map(summary.members.map((m) => [m.id, m.job]));
  if (
    layout.jobs.some((j) => !validJobs.has(j.id)) ||
    layout.axes.some((a) => !validDims.has(a.id)) ||
    layout.successors.some(
      (s) => !members.has(s.personId) || members.get(s.personId) === s.id,
    ) ||
    layout.people.some(
      (p) =>
        !members.has(p.id) ||
        p.otherJobs.some((j) => !validJobs.has(j) || j === members.get(p.id)),
    )
  )
    return fail('PEOPLE_INVALID_INPUT', 'layout');
}
export async function insights(
  db: DatabaseManager,
  perm: Permissions,
  access: Access,
  today: string,
  period: string,
): Promise<Insights> {
  if (period > today.slice(0, 7)) return fail('PEOPLE_INVALID_INPUT', 'month');
  const conn = db.connection(),
    scope = await collect(conn, perm);
  const ids = scope.projects.map((p) => p.id);
  const [configs, stream] = await Promise.all([
    entries(conn, ids),
    sourceSeries(db, ids, access, period, today),
  ]);
  const companies: Company[] = [];
  for (const co of scope.projects) {
    const { data, canEdit } = scope.project(co.id),
      list = configs.filter((r) => r.subjectId === co.id);
    // Partial grants never grant access to an entire company's archived records or settings.
    if (
      data.profiles.length !==
      (await conn
        .repository('hrProfiles')
        .count({ filter: { subjectId: co.id } }))
    )
      continue;
    const { version, baseVersion, layout, snapshot } = effective(list, period);
    const history: Company['history'] = [];
    let summary: Summary | undefined;
    for (let offset = -12; offset <= 0; offset++) {
      const m = shiftMonth(period, offset);
      const e = offset ? effective(list, m) : { layout, snapshot };
      const result =
        e.snapshot ??
        summarize(
          data,
          e.layout,
          m,
          today,
          stream.get(co.id + '/' + m),
          offset === 0,
        );
      if (offset === 0) summary = result;
      history.push({ month: m, facts: result.facts });
    }
    const current = summary!;
    const active = new Set(current.members.map((r) => r.id));
    if (!snapshot) {
      layout.people = layout.people.filter((p) => active.has(p.id));
      layout.successors = layout.successors.filter((s) =>
        active.has(s.personId),
      );
    }
    companies.push({
      ...choice(co),
      version,
      baseVersion,
      layout,
      positions: data.positions,
      canEdit: canEdit && !snapshot,
      frozen: !!snapshot,
      summary: current,
      history,
    });
  }
  return { month: period, today, companies, dimensions: scope.dimensions };
}
export async function saveTalent(
  db: DatabaseManager,
  perm: Permissions,
  actor: PeopleActor,
  today: string,
  input: SaveInsights,
) {
  if (!perm.edit) return fail('PEOPLE_FORBIDDEN');
  const { subjectId, month, layout, version, freeze, reason } = input;
  if (month > today.slice(0, 7)) return fail('PEOPLE_INVALID_INPUT', 'month');
  return db.transaction(async (conn) => {
    await conn.repository('orgMutationLock').updateOne({
      filter: { id: 'organization' },
      values: { nonce: randomUUID() },
    });
    const scope = await collect(conn, perm);
    if (!scope.projects.some((c) => c.id === subjectId))
      return fail('PEOPLE_FORBIDDEN');
    const { data, canEdit } = scope.project(subjectId);
    if (
      !canEdit ||
      data.profiles.length !==
        (await conn.repository('hrProfiles').count({ filter: { subjectId } }))
    )
      return fail('PEOPLE_FORBIDDEN');
    const records = await entries(conn, [subjectId]),
      prev = effective(records, month);
    if (
      prev.version !== version ||
      prev.baseVersion !== input.baseVersion ||
      prev.snapshot
    )
      return fail('PEOPLE_VERSION_CONFLICT');
    const summary = summarize(data, layout, month, today);
    ensureReferences(layout, data, scope.dimensions, summary);
    const id = subjectId + '/' + month;
    const values = {
      version: version + 1,
      layout: layout,
      updatedAt: new Date(),
      updatedBy: actor.id,
      frozen: freeze ? summary : null,
    };
    const repo = conn.repository('hrTalentBoards');
    if (version) {
      const res = await repo.updateOne({ filter: { id, version }, values });
      if (!res.record) return fail('PEOPLE_VERSION_CONFLICT');
    } else
      await repo.createOne({
        values: { id, subjectId, period: month, ...values },
      });
    const audit = (l: Layout) => ({
      month,
      jobs: l.jobs.length,
      metrics: l.metrics.length,
      axes: l.axes.length,
      successors: l.successors.length,
    });
    await conn.repository('peopleAudit').createOne({
      values: {
        id: randomUUID(),
        kind: 'profiles',
        recordId: data.profiles[0].id,
        recordName: 'Talent board ' + month,
        subjectId,
        personId: null,
        operation: freeze ? 'archiveTalentBoard' : 'updateTalentBoard',
        actorId: actor.id,
        actorName: actor.name ?? actor.id,
        reason,
        beforeValue: { ...audit(prev.layout), version },
        afterValue: { ...audit(layout), version: version + 1 },
        createdAt: new Date(),
      },
    });
    return { subjectId, version: version + 1 };
  });
}
