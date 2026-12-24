import { expect, it } from 'vitest';
import {
  initialLayout,
  evaluate,
  metric,
  sumFacts,
  layoutSchema,
} from '../../shared/talent.js';
import {
  summarize,
  type Personnel,
} from '../../server/providers/talent-analytics.js';
import type { PeopleRow } from '../../server/providers/people-model.js';
const month = '2026-11',
  today = '2026-12-24';
const role = '10000000-0000-4000-a000-000000000001',
  other = '10000000-0000-4000-a000-000000000002';
const item = (
  personId: string,
  positionId: string,
  data: Record<string, unknown>,
) =>
  ({
    id: personId,
    name: personId,
    personId,
    positionId,
    status: 'active',
    data,
    createdAt: '2026-10-20',
  }) as PeopleRow;
const sources: Personnel = {
  employees: [item('a', role, {}), item('b', other, {})],
  profiles: [],
  positions: [
    { id: role, name: 'Job A' },
    { id: other, name: 'Job B' },
  ],
  assignments: [
    item('a', role, { type: 'primary', startDate: '2026-10-01' }),
    item('a', other, { type: 'partTime', startDate: '2026-10-01' }),
    item('b', other, { type: 'primary', startDate: '2026-11-16' }),
    item('c', role, {
      type: 'primary',
      startDate: '2026-08-14',
      endDate: '2026-11-01',
    }),
  ],
  employments: [
    item('c', role, { startDate: '2026-08-14', endDate: '2026-11-01' }),
    item('b', other, { startDate: '2026-11-16' }),
  ],
  plans: [],
  evaluations: [],
};
it('counts person-days and leaves on exclusive dates, never cancels role shortages or adds part time to primary totals', () => {
  const l = initialLayout();
  l.jobs = [role, other].map((id, i) => ({
    id,
    category: 'X',
    management: false,
    budget: i ? 0 : 3,
    critical: true,
    certificate: '',
    deadline: null,
    owner: '',
  }));
  const { facts: f } = summarize(sources, l, month, today);
  expect(f).toMatchObject({
    staff: 2,
    average: 1.5,
    vacant: 2,
    excess: 1,
    partTime: 1,
    left: 1,
    entered: 1,
    early: 1,
    newHires: 1,
    keyLost: 1,
  });
  expect(f.hours).toBeNull();
});
it('keeps partial reporting and zero denominators out of ratios and uses a weighted roll-up', () => {
  const l = initialLayout();
  l.shiftHours = 8;
  l.inputs.shifts = 2;
  l.inputs.extra = 3;
  const { facts: f } = summarize(sources, l, month, today, {
    processed: 100,
    shifts: 3,
  });
  expect(f.hours).toBe(27);
  expect(evaluate(metric('processed', 'hours'), { ...f, hours: 0 })).toBeNull();
  expect(
    evaluate(
      metric('processed', 'average'),
      sumFacts([f, { ...f, processed: 200, average: 4.5 }]),
    ),
  ).toBe(50);
  expect(sumFacts([f, { ...f, processed: null }]).processed).toBeNull();
  expect(evaluate(metric('labor', 'processed'), { ...f, labor: 0 })).toBe(0);
  expect(layoutSchema.safeParse({ ...l, basis: 'Payroll' }).success).toBe(true);
});
it('requires independent weighted confirmed scores and cutoffs, excluding drafts and missing axes', () => {
  const l = initialLayout();
  l.performance = [3, 4];
  l.potential = [3, 4];
  l.axes = [
    { id: 'a', weight: 3, axis: 'performance', target: 2 },
    { id: 'b', weight: 1, axis: 'performance', target: 3 },
    { id: 'c', weight: 1, axis: 'potential', target: 3 },
  ];
  const data = {
    ...sources,
    evaluations: ['a', 'b'].map((id) => ({
      ...item(id, role, {
        evaluationDate: '2026-11-01',
        ratings: [
          { dimensionId: 'a', confirmedScore: 5 },
          { dimensionId: 'b', confirmedScore: 1 },
          { dimensionId: 'c', confirmedScore: 3 },
        ],
      }),
      status: id === 'a' ? 'confirmed' : 'draft',
    })),
  };
  const r = summarize(data, l, month, today);
  expect(r.members[0]).toMatchObject({
    performance: 4,
    potential: 3,
    cell: '12',
  });
  expect(r.members[1].cell).toBe('unrated');
  expect(r.facts.qualified).toBe(0);
  expect(r.facts.reviewed).toBe(1);
  l.potential = null;
  expect(summarize(data, l, month, today).members[0].cell).toBe('unrated');
});
it('keeps distinct IDs for matching reviews and plans without returning drafts or cancelled plans', () => {
  const data = {
    ...sources,
    evaluations: ['review-a', 'review-b', 'draft'].map((id) => ({
      ...item('a', role, { evaluationDate: '2026-11-01', period: month }),
      id,
      status: id === 'draft' ? 'draft' : 'confirmed',
    })),
    plans: ['plan-a', 'plan-b', 'cancelled'].map((id) => ({
      ...item('a', role, { goal: 'Mentoring', dueDate: '2026-11-30' }),
      id,
      status: id === 'cancelled' ? 'cancelled' : 'active',
    })),
  };
  const { members } = summarize(data, initialLayout(), month, today);
  expect(members[0].history.map((h) => h.id)).toEqual(['review-a', 'review-b']);
  expect(members[0].plans.map((p) => p.id)).toEqual(['plan-a', 'plan-b']);
});
it('rejects duplicate metrics, inverted cutoffs and missing cost basis', () => {
  const l = initialLayout();
  expect(
    layoutSchema.safeParse({ ...l, metrics: [...l.metrics, l.metrics[0]] })
      .success,
  ).toBe(false);
  expect(layoutSchema.safeParse({ ...l, performance: [4, 2] }).success).toBe(
    false,
  );
  l.inputs.labor = 0;
  expect(layoutSchema.safeParse(l).success).toBe(false);
});
