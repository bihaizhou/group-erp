import { z } from 'zod';

export const sources = [
  'staff',
  'average',
  'budget',
  'vacant',
  'excess',
  'partTime',
  'managers',
  'entered',
  'left',
  'early',
  'newHires',
  'internal',
  'keyLost',
  'ready',
  'critical',
  'reviewed',
  'qualified',
  'due',
  'onTime',
  'overdue',
  'multi',
  'certified',
  'certRequired',
  'processed',
  'sales',
  'output',
  'revenue',
  'profit',
  'labor',
  'shifts',
  'extra',
  'hours',
  'external',
  'fte',
  'promoted',
] as const;
export type Source = (typeof sources)[number];
export const financeKeys = [
  'processed',
  'sales',
  'revenue',
  'shifts',
  'extra',
  'output',
  'profit',
  'labor',
  'hours',
  'external',
] as const;
const label = z.string().trim().max(48),
  note = z.string().trim().max(300),
  id = z.string().uuid();
const num = z.number().finite().min(-1e12).max(1e12),
  pos = num.nonnegative(),
  count = pos.int().max(100000);
const date = z.iso.date().nullable(),
  score = z.number().min(1).max(5);
export const month = z.string().regex(/^(19|20)[0-9]{2}-(0[1-9]|1[012])$/);
export const metricSchema = z.strictObject({
  name: label,
  left: z.enum(sources),
  op: z.enum(['value', '/', '*', '+', '-']),
  right: z.enum(sources),
  factor: num.positive(),
  unit: label,
  digits: count.max(4),
  direction: z.enum(['below', 'above']),
  target: num.nullable(),
  threshold: num.nullable(),
  owner: label.optional(),
  deadline: date.optional(),
  visible: z.boolean(),
  headline: z.boolean(),
  column: z.boolean().optional(),
});
export type Metric = z.infer<typeof metricSchema>;
export function metric(
  left: Source,
  right?: Source,
  factor = 1,
  unit = '',
  headline = false,
  digits = right ? 2 : 0,
): Metric {
  return {
    left,
    right: right ?? left,
    op: right ? '/' : 'value',
    name: '',
    factor,
    unit,
    digits,
    headline,
    visible: true,
    column: headline || ['budget', 'excess', 'partTime'].includes(left),
    target: null,
    threshold: null,
    direction: 'below',
  };
}
const distinct = (arr: string[]) => new Set(arr).size === arr.length;
export const layoutSchema = z
  .strictObject({
    group: label,
    shiftHours: pos.positive().max(24).nullable(),
    reviewMonths: count.min(1).max(60),
    warnDays: count.max(3650),
    earlyDays: count.min(1).max(3650),
    performance: z.tuple([score, score]).nullable(),
    potential: z.tuple([score, score]).nullable(),
    axes: z
      .array(
        z.strictObject({
          id,
          axis: z.enum(['performance', 'potential']),
          weight: pos.positive().max(10000),
          target: score,
        }),
      )
      .max(48),
    jobs: z
      .array(
        z.strictObject({
          id,
          category: label.min(1),
          budget: count.nullable(),
          critical: z.boolean(),
          management: z.boolean(),
          certificate: label,
          owner: label,
          deadline: date,
        }),
      )
      .max(500),
    successors: z
      .array(
        z.strictObject({
          id,
          personId: id,
          level: z.enum(['now', 'training', 'future']),
          eta: date,
          owner: label,
          evidence: note.min(1),
        }),
      )
      .max(500),
    people: z
      .array(
        z.strictObject({
          id,
          birthYear: count.min(1900).max(2100).nullable(),
          skills: label,
          otherJobs: z.array(id).max(50),
          promotion: date,
          license: label,
          expiry: date,
        }),
      )
      .max(1000),
    metrics: z.array(metricSchema).min(1).max(60),
    inputs: z.strictObject({
      processed: pos.nullable(),
      sales: num.nullable(),
      output: num.nullable(),
      revenue: num.nullable(),
      profit: num.nullable(),
      labor: pos.nullable(),
      hours: pos.nullable(),
      external: pos.nullable(),
      shifts: count.nullable(),
      extra: pos.nullable(),
    }),
    basis: note,
  })
  .superRefine((l, ctx) => {
    const check = (ok: boolean, path: string) => {
      if (!ok)
        ctx.addIssue({
          code: 'custom',
          path: [path],
          message: 'Invalid configuration',
        });
    };
    for (const axis of ['performance', 'potential'] as const) {
      const cut = l[axis];
      check(!cut || cut[0] < cut[1], axis);
    }
    for (const k of ['jobs', 'axes', 'people'] as const)
      check(distinct(l[k].map((r) => r.id)), k);
    check(
      distinct(l.successors.map((r) => r.id + r.personId)) &&
        l.successors.every((r) =>
          l.jobs.some((j) => j.id === r.id && j.critical),
        ),
      'successors',
    );
    check(
      l.people.every((p) => distinct(p.otherJobs) && !p.license === !p.expiry),
      'people',
    );
    check(
      l.metrics.some((m) => m.visible && m.headline) &&
        l.metrics.filter((m) => m.visible && m.headline).length <= 6 &&
        distinct(l.metrics.map(metricKey)),
      'metrics',
    );
    check(
      !Object.values(l.inputs).some((v) => v !== null) || !!l.basis,
      'basis',
    );
  });
export type Layout = z.infer<typeof layoutSchema>;
export const saveInsights = z.strictObject({
  subjectId: id,
  month,
  version: count,
  baseVersion: z.string().max(60),
  layout: layoutSchema,
  freeze: z.boolean(),
  reason: note.min(1),
});
export type SaveInsights = z.infer<typeof saveInsights>;
export function emptyInputs(): Layout['inputs'] {
  return {
    processed: null,
    sales: null,
    output: null,
    revenue: null,
    profit: null,
    labor: null,
    hours: null,
    external: null,
    shifts: null,
    extra: null,
  };
}
export function initialLayout(): Layout {
  return {
    group: '',
    shiftHours: null,
    reviewMonths: 12,
    warnDays: 30,
    earlyDays: 90,
    performance: null,
    potential: null,
    axes: [],
    jobs: [],
    successors: [],
    people: [],
    inputs: emptyInputs(),
    basis: '',
    metrics: [
      metric('staff', undefined, 1, '', true),
      metric('vacant', undefined, 1, '', true),
      metric('ready', 'critical', 100, '%', true, 1),
      metric('onTime', 'due', 100, '%', true, 1),
      metric('budget'),
      metric('partTime'),
      metric('excess'),
      metric('reviewed', 'staff', 100, '%', false, 1),
      metric('qualified', 'reviewed', 100, '%', false, 1),
      metric('left', 'average', 100, '%', false, 1),
      metric('processed', 'average'),
      metric('sales', 'average'),
      metric('output', 'average'),
      metric('profit', 'average'),
      metric('labor', 'processed'),
      metric('average', 'processed', 10000),
      metric('processed', 'hours'),
      metric('managers', 'staff', 100, '%', false, 1),
    ],
  };
}
export function metricKey(m: Metric) {
  return [m.left, m.op, m.op === 'value' ? '' : m.right, m.factor].join('|');
}
export type Facts = Record<Source, number | null>;
export function evaluate(m: Metric, f: Facts) {
  const a = f[m.left],
    b = f[m.right];
  if (a == null || (m.op !== 'value' && b == null) || (m.op === '/' && b === 0))
    return null;
  const v =
    (m.op === 'value'
      ? a
      : m.op === '/'
        ? a / b!
        : m.op === '*'
          ? a * b!
          : m.op === '+'
            ? a + b!
            : a - b!) * m.factor;
  return Number.isFinite(v) ? v : null;
}
export function sumFacts(rows: Facts[]): Facts {
  return Object.fromEntries(
    sources.map((k) => [
      k,
      rows.length && rows.every((r) => r[k] != null)
        ? rows.reduce((v, r) => v + r[k]!, 0)
        : null,
    ]),
  ) as Facts;
}
export function shiftMonth(period: string, offset: number) {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 7);
}
export function monthEnd(period: string) {
  return new Date(Date.parse(shiftMonth(period, 1) + '-01') - 86400000)
    .toISOString()
    .slice(0, 10);
}
export type Choice = { id: string; name: string };
export type Member = Choice & {
  profileId: string;
  job: string;
  hire: string;
  education: string;
  employment: string;
  performance: number | null;
  potential: number | null;
  cell: string;
  skills: Record<string, number | null>;
  evidence: string;
  period: string;
  // Older frozen reports contain only the display fields for these records.
  plans: {
    id?: string;
    name: string;
    owner: string;
    due: string;
    status: string;
  }[];
  history: { id?: string; period: string; ratings: string }[];
};
export type Job = Choice & {
  category: string;
  staff: number;
  budget: number | null;
  manager: boolean;
  critical: boolean;
  ready: number;
  backup: number;
  owner: string;
  deadline: string;
  certificate: string;
};
export type Summary = {
  facts: Facts;
  jobs: Job[];
  members: Member[];
  problems: number;
  missingPlans: number;
  source: Partial<Record<Source, string>>;
};
export type Company = Choice & {
  version: number;
  baseVersion: string;
  frozen: boolean;
  canEdit: boolean;
  layout: Layout;
  positions: Choice[];
  summary: Summary;
  history: { month: string; facts: Facts }[];
};
export type Insights = {
  companies: Company[];
  dimensions: Choice[];
  month: string;
  today: string;
};
