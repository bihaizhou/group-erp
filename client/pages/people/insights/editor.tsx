import { useState, useEffect, useRef, type ReactNode } from 'react';
import {
  ApiClientError,
  useApiClient,
  useNavigationGuard,
} from '@nocobase/app-client';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
} from '#components/ui/alert-dialog';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Checkbox } from '#components/ui/checkbox';
import { DatePicker } from '#components/date-picker';
import { useDiscardConfirm } from '../use-discard-confirm.js';
import { usePeopleError } from '../hooks.js';
import {
  financeKeys,
  layoutSchema,
  metric,
  sources,
  type Layout,
  type Choice,
  type Company,
  type Insights,
} from '../../../../shared/talent.js';
import { Box, Nav, Notice, Pick } from './ui.js';
import { useTalent } from './use-talent.js';

function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className='min-w-0 space-y-1 text-sm'>
      <div className='text-xs text-muted-foreground'>{name}</div>
      {children}
    </div>
  );
}
function Change({
  label,
  value,
  on,
}: {
  label: string;
  value: boolean;
  on: (v: boolean) => void;
}) {
  return (
    <label className='flex items-center gap-2 py-2 text-sm'>
      <Checkbox checked={value} onCheckedChange={on} />
      {label}
    </label>
  );
}
type Section = 'metrics' | 'jobs' | 'axes' | 'people' | 'successors' | 'inputs';
const sections: Section[] = [
  'metrics',
  'jobs',
  'axes',
  'successors',
  'people',
  'inputs',
];
const cols = 'grid gap-3 sm:grid-cols-2 lg:grid-cols-4';
export function TalentEditor({
  data,
  co,
  done,
}: {
  data: Insights;
  co: Company;
  done: (saved: boolean) => Promise<void>;
}) {
  const { tr, title, t } = useTalent(),
    api = useApiClient(),
    errorText = usePeopleError(),
    discard = useDiscardConfirm();
  const [section, setSection] = useState<Section>('metrics'),
    [layout, setLayout] = useState(co.layout);
  const [index, setIndex] = useState(0),
    [pending, setPending] = useState(false),
    [freeze, setFreeze] = useState(false),
    [reason, setReason] = useState(''),
    [error, setError] = useState('');
  const messageRef = useRef<HTMLDivElement>(null);
  const dirty = layout !== co.layout || !!reason || freeze;
  const [archiving, setArchiving] = useState(false);
  useNavigationGuard(
    () => !pending && (!dirty || window.confirm(t('people.unsaved'))),
  );
  const [baseline] = useState({
    month: data.month,
    version: co.version,
    baseVersion: co.baseVersion,
  });
  useEffect(() => {
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  function change(fn: (copy: Layout) => void) {
    const copy = structuredClone(layout);
    fn(copy);
    setLayout(copy);
    setError('');
  }
  function selectSection(k: string) {
    setSection(k as Section);
    setIndex(0);
  }
  const members = co.summary.members.map((p) => ({
    id: p.id,
    name:
      p.name + ' · ' + (co.positions.find((j) => j.id === p.job)?.name || '—'),
  }));
  const jobs = co.positions,
    critical = jobs.filter((j) =>
      layout.jobs.some((v) => v.critical && v.id === j.id),
    );
  const options = (keys: readonly string[]) =>
    keys.map((id) => ({
      id,
      name: ['/', '*', '+', '-'].includes(id) ? id : tr(id),
    }));
  const field = (k: string, node: ReactNode) => (
    <Field
      key={k}
      name={
        tr(k) +
        ([
          'reason',
          'job',
          'category',
          'dimension',
          'weight',
          'goal',
          'evidence',
          'person',
          'factor',
          'mid',
          'high',
          'earlyDays',
          'reviewMonths',
        ].includes(k) ||
        (k === 'basis' && Object.values(layout.inputs).some((v) => v != null))
          ? ' · ' + tr('mandatory')
          : '')
      }
    >
      {node}
    </Field>
  );
  const pick = (
    k: string,
    v: string,
    items: Choice[],
    fn: (v: string) => void,
  ) =>
    field(
      k,
      <Pick
        value={v}
        set={fn}
        items={items}
        empty={v ? undefined : tr('select')}
        label={tr(k)}
      />,
    );
  const text = (
    k: string,
    v: string,
    fn: (v: string) => void,
    placeholder = '',
  ) =>
    field(
      k,
      <Input
        aria-label={tr(k)}
        value={v}
        onChange={(e) => fn(e.target.value)}
        placeholder={placeholder}
      />,
    );
  const number = (
    k: string,
    v: number | null,
    fn: (v: number | null) => void,
  ) =>
    field(
      k,
      <Input
        aria-label={tr(k)}
        type='number'
        step='any'
        value={v ?? ''}
        onChange={(e) =>
          fn(e.target.value === '' ? null : e.target.valueAsNumber)
        }
      />,
    );
  const date = (k: string, v: string | null, fn: (v: string | null) => void) =>
    field(
      k,
      <DatePicker
        value={v ?? ''}
        label={tr(k)}
        onChange={(s) => fn(s || null)}
      />,
    );
  const tick = (k: string, v: boolean, fn: (v: boolean) => void) => (
    <Change key={k} label={tr(k)} value={v} on={fn} />
  );
  function add() {
    if (section === 'inputs') return;
    setIndex(layout[section].length);
    change((d) => {
      if (section === 'metrics') d.metrics.push(metric('entered'));
      if (section === 'jobs')
        d.jobs.push({
          id: '',
          budget: null,
          category: '',
          management: false,
          critical: false,
          owner: '',
          deadline: null,
          certificate: '',
        });
      if (section === 'axes')
        d.axes.push({ id: '', axis: 'performance', weight: 1, target: 3 });
      if (section === 'successors')
        d.successors.push({
          id: '',
          personId: '',
          eta: null,
          owner: '',
          level: 'training',
          evidence: '',
        });
      if (section === 'people')
        d.people.push({
          id: '',
          birthYear: null,
          promotion: null,
          skills: '',
          license: '',
          expiry: null,
          otherJobs: [],
        });
    });
  }
  const find = (items: Choice[], id: string) =>
    items.find((i) => i.id === id)?.name || tr('select');
  const names =
    section === 'inputs'
      ? []
      : section === 'metrics'
        ? layout.metrics.map(title)
        : section === 'successors'
          ? layout.successors.map(
              (r) => find(jobs, r.id) + ' / ' + find(members, r.personId),
            )
          : layout[section].map((r) =>
              find(
                section === 'people'
                  ? members
                  : section === 'axes'
                    ? data.dimensions
                    : jobs,
                r.id,
              ),
            );
  const m = layout.metrics[index],
    a = layout.axes[index],
    j = layout.jobs[index],
    p = layout.people[index],
    s = layout.successors[index];
  const move = (offset: number) => {
    const next = index + offset;
    change((d) => {
      d.metrics.splice(next, 0, ...d.metrics.splice(index, 1));
    });
    setIndex(next);
  };
  const fieldsRef = useRef<HTMLFieldSetElement>(null);
  function problem(msg: string, field?: string) {
    setError(msg);
    requestAnimationFrame(() => {
      const el = field
        ? Array.from(
            fieldsRef.current?.querySelectorAll<HTMLElement>('[aria-label]') ??
              [],
          ).find((n) => n.getAttribute('aria-label') === tr(field))
        : null;
      if (el) {
        el.focus();
        el.scrollIntoView({ block: 'nearest' });
      } else {
        messageRef.current?.focus();
        messageRef.current?.scrollIntoView({ block: 'nearest' });
      }
    });
  }
  async function save() {
    const check = layoutSchema.safeParse(layout);
    if (!check.success) {
      const issue = check.error.issues[0],
        k = String(issue.path[0]);
      if (sections.includes(k as Section)) {
        selectSection(k);
        setIndex(Number(issue.path[1]) || 0);
      }
      const fieldNames: Record<string, string> = {
        personId: 'person',
        management: 'manager',
        critical: 'key',
        target: k === 'axes' ? 'goal' : 'target',
        left: 'operand',
        id: k === 'axes' ? 'dimension' : k === 'people' ? 'person' : 'job',
        skills: 'skillLevel',
      };
      const field = String(issue.path.at(-1));
      const key = fieldNames[field] ?? field;
      if (['performance', 'potential', 'reviewMonths'].includes(k))
        selectSection('axes');
      if (k === 'basis') selectSection('inputs');
      if (['shiftHours', 'group', 'warnDays', 'earlyDays'].includes(k))
        selectSection('metrics');
      const label = issue.path
        .map((v) =>
          typeof v === 'number'
            ? String(v + 1)
            : tr(fieldNames[String(v)] ?? String(v)),
        )
        .join(' · ');
      return problem(tr('invalid') + ' — ' + label, key);
    }
    if (!reason.trim())
      return problem(tr('invalid') + ' — ' + tr('reason'), 'reason');
    if (freeze && !archiving) {
      setArchiving(true);
      return;
    }
    setArchiving(false);
    setPending(true);
    try {
      await api.request({
        path: 'people/insights',
        method: 'PUT',
        json: {
          subjectId: co.id,
          ...baseline,
          layout: check.data,
          freeze,
          reason,
        },
      });
      await done(true);
    } catch (e) {
      problem(
        e instanceof ApiClientError && e.status === 409
          ? tr('conflict')
          : errorText(e),
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div data-talent-editor=''>
      <Box
        title={tr('manage') + ' · ' + co.name + ' · ' + data.month}
        hint={tr('settingsNote')}
      >
        <fieldset
          ref={fieldsRef}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              (e.ctrlKey || e.metaKey) &&
              !e.nativeEvent.isComposing &&
              !pending
            ) {
              e.preventDefault();
              void save();
            }
          }}
          disabled={pending}
          className='flex flex-col gap-4 min-w-0'
        >
          <Nav keys={sections} value={section} set={selectSection} />
          {section === 'inputs' ? (
            <>
              <Notice>{tr('monthlyHelp')}</Notice>
              <div className={cols}>
                {financeKeys.map((k) =>
                  number(k, layout.inputs[k], (v) =>
                    change((d) => (d.inputs[k] = v)),
                  ),
                )}
              </div>
              {text('basis', layout.basis, (v) => change((d) => (d.basis = v)))}
            </>
          ) : (
            <>
              {section === 'metrics' && (
                <>
                  <div className={cols}>
                    {text('group', layout.group, (v) =>
                      change((d) => (d.group = v)),
                    )}
                    {number('shiftHours', layout.shiftHours, (v) =>
                      change((d) => (d.shiftHours = v)),
                    )}
                    {number('earlyDays', layout.earlyDays, (v) =>
                      change((d) => (d.earlyDays = v ?? 0)),
                    )}
                    {number('warnDays', layout.warnDays, (v) =>
                      change((d) => (d.warnDays = v ?? 0)),
                    )}
                  </div>
                  <Notice>{tr('metricHelp')}</Notice>
                </>
              )}
              {section === 'axes' && (
                <>
                  <Notice>{tr('axisHelp')}</Notice>
                  <div className={cols}>
                    {number('reviewMonths', layout.reviewMonths, (v) =>
                      change((d) => (d.reviewMonths = v ?? 0)),
                    )}
                  </div>
                  {(['performance', 'potential'] as const).map((axis) => (
                    <div key={axis} className={cols}>
                      {tick(axis, !!layout[axis], (v) =>
                        change((d) => (d[axis] = v ? [3, 4] : null)),
                      )}
                      {layout[axis] &&
                        [0, 1].map((i) =>
                          number(i ? 'high' : 'mid', layout[axis]![i], (v) =>
                            change((d) => (d[axis]![i] = v ?? 0)),
                          ),
                        )}
                    </div>
                  ))}
                </>
              )}
              {section === 'jobs' && <Notice>{tr('jobHelp')}</Notice>}
              <div className='flex flex-wrap items-center gap-2 border-t pt-3'>
                {names.length > 0 && (
                  <div className='min-w-0 max-w-full sm:w-80'>
                    <Pick
                      label={tr(section)}
                      value={String(index)}
                      set={(v) => setIndex(Number(v))}
                      items={names.map((name, i) => ({
                        id: String(i),
                        name: i + 1 + ' · ' + name,
                      }))}
                    />
                  </div>
                )}
                <Button type='button' size='sm' variant='outline' onClick={add}>
                  {tr('add')}
                  {' · '}
                  {tr(section)}
                </Button>
                {section === 'metrics' && m && (
                  <>
                    <Button
                      size='sm'
                      variant='ghost'
                      disabled={index === 0}
                      onClick={() => move(-1)}
                    >
                      {tr('up')}
                    </Button>
                    <Button
                      size='sm'
                      variant='ghost'
                      disabled={index === names.length - 1}
                      onClick={() => move(1)}
                    >
                      {tr('down')}
                    </Button>
                  </>
                )}
                {names.length > 0 && (
                  <Button
                    size='sm'
                    variant='ghost'
                    onClick={() => {
                      change((d) => d[section].splice(index, 1));
                      setIndex(Math.max(0, index - 1));
                    }}
                  >
                    {tr('remove')}
                  </Button>
                )}
              </div>
              <div className={cols} key={section + index}>
                {section === 'metrics' && m && (
                  <>
                    {text(
                      'name',
                      m.name,
                      (v) => change((d) => (d.metrics[index].name = v)),
                      title(m),
                    )}
                    {pick('operand', m.left, options(sources), (v) =>
                      change(
                        (d) => (d.metrics[index].left = v as typeof m.left),
                      ),
                    )}
                    {pick(
                      'op',
                      m.op,
                      options(['value', '+', '-', '*', '/']),
                      (v) =>
                        change((d) => (d.metrics[index].op = v as typeof m.op)),
                    )}
                    {m.op !== 'value' &&
                      pick('right', m.right, options(sources), (v) =>
                        change(
                          (d) => (d.metrics[index].right = v as typeof m.right),
                        ),
                      )}
                    {number('factor', m.factor, (v) =>
                      change((d) => (d.metrics[index].factor = v ?? 0)),
                    )}
                    {text('unit', m.unit, (v) =>
                      change((d) => (d.metrics[index].unit = v)),
                    )}
                    {number('digits', m.digits, (v) =>
                      change((d) => (d.metrics[index].digits = v ?? 0)),
                    )}
                    {number('target', m.target, (v) =>
                      change((d) => (d.metrics[index].target = v)),
                    )}
                    {pick(
                      'direction',
                      m.direction,
                      options(['below', 'above']),
                      (v) =>
                        change(
                          (d) =>
                            (d.metrics[index].direction =
                              v as typeof m.direction),
                        ),
                    )}
                    {number('threshold', m.threshold, (v) =>
                      change((d) => (d.metrics[index].threshold = v)),
                    )}
                    {text('owner', m.owner ?? '', (v) =>
                      change((d) => (d.metrics[index].owner = v)),
                    )}
                    {date('deadline', m.deadline ?? null, (v) =>
                      change((d) => (d.metrics[index].deadline = v)),
                    )}
                    {tick('visible', m.visible, (v) =>
                      change((d) => (d.metrics[index].visible = v)),
                    )}
                    {tick('column', m.column ?? m.headline, (v) =>
                      change((d) => (d.metrics[index].column = v)),
                    )}
                    {tick('headline', m.headline, (v) =>
                      change((d) => (d.metrics[index].headline = v)),
                    )}
                  </>
                )}
                {section === 'jobs' && j && (
                  <>
                    {pick('job', j.id, jobs, (v) =>
                      change((d) => (d.jobs[index].id = v)),
                    )}
                    {text('category', j.category, (v) =>
                      change((d) => (d.jobs[index].category = v)),
                    )}
                    {number('budget', j.budget, (v) =>
                      change((d) => (d.jobs[index].budget = v)),
                    )}
                    {text('certificate', j.certificate, (v) =>
                      change((d) => (d.jobs[index].certificate = v)),
                    )}
                    {text('owner', j.owner, (v) =>
                      change((d) => (d.jobs[index].owner = v)),
                    )}
                    {date('deadline', j.deadline, (v) =>
                      change((d) => (d.jobs[index].deadline = v)),
                    )}
                    {tick('manager', j.management, (v) =>
                      change((d) => (d.jobs[index].management = v)),
                    )}
                    {tick('key', j.critical, (v) =>
                      change((d) => (d.jobs[index].critical = v)),
                    )}
                  </>
                )}
                {section === 'axes' && a && (
                  <>
                    {pick('dimension', a.id, data.dimensions, (v) =>
                      change((d) => (d.axes[index].id = v)),
                    )}
                    {pick(
                      'axis',
                      a.axis,
                      options(['performance', 'potential']),
                      (v) =>
                        change(
                          (d) => (d.axes[index].axis = v as typeof a.axis),
                        ),
                    )}
                    {number('weight', a.weight, (v) =>
                      change((d) => (d.axes[index].weight = v ?? 0)),
                    )}
                    {number('goal', a.target, (v) =>
                      change((d) => (d.axes[index].target = v ?? 0)),
                    )}
                  </>
                )}
                {section === 'successors' && s && (
                  <>
                    {pick('job', s.id, critical, (v) =>
                      change((d) => {
                        d.successors[index].id = v;
                        d.successors[index].personId = '';
                      }),
                    )}
                    {pick(
                      'person',
                      s.personId,
                      members.filter(
                        (x) =>
                          co.summary.members.find((b) => b.id === x.id)?.job !==
                          s.id,
                      ),
                      (v) => change((d) => (d.successors[index].personId = v)),
                    )}
                    {pick(
                      'level',
                      s.level,
                      options(['now', 'training', 'future']),
                      (v) =>
                        change(
                          (d) =>
                            (d.successors[index].level = v as typeof s.level),
                        ),
                    )}
                    {date('eta', s.eta, (v) =>
                      change((d) => (d.successors[index].eta = v)),
                    )}
                    {text('owner', s.owner, (v) =>
                      change((d) => (d.successors[index].owner = v)),
                    )}
                    {text('evidence', s.evidence, (v) =>
                      change((d) => (d.successors[index].evidence = v)),
                    )}
                  </>
                )}
                {section === 'people' && p && (
                  <>
                    {pick('person', p.id, members, (v) =>
                      change((d) => (d.people[index].id = v)),
                    )}
                    {number('birthYear', p.birthYear, (v) =>
                      change((d) => (d.people[index].birthYear = v)),
                    )}
                    {text('skillLevel', p.skills, (v) =>
                      change((d) => (d.people[index].skills = v)),
                    )}
                    {date('promotion', p.promotion, (v) =>
                      change((d) => (d.people[index].promotion = v)),
                    )}
                    {text('license', p.license, (v) =>
                      change((d) => (d.people[index].license = v)),
                    )}
                    {date('expiry', p.expiry, (v) =>
                      change((d) => (d.people[index].expiry = v)),
                    )}
                    <div className='col-span-full'>
                      <Notice>{tr('otherJobs')}</Notice>
                      <div className={cols}>
                        {jobs
                          .filter(
                            (q) =>
                              q.id !==
                              co.summary.members.find((v) => v.id === p.id)
                                ?.job,
                          )
                          .map((q) => (
                            <Change
                              key={q.id}
                              label={q.name}
                              value={p.otherJobs.includes(q.id)}
                              on={(v) =>
                                change(
                                  (d) =>
                                    (d.people[index].otherJobs = v
                                      ? [...p.otherJobs, q.id]
                                      : p.otherJobs.filter(
                                          (id) => id !== q.id,
                                        )),
                                )
                              }
                            />
                          ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
          <div className='space-y-2 border-t pt-4'>
            {text('reason', reason, (v) => setReason(v))}
            {tick('archive', freeze, setFreeze)}
            {freeze && <Notice>{tr('archiveHelp')}</Notice>}
            {error && (
              <div
                className='text-sm text-destructive'
                ref={messageRef}
                tabIndex={-1}
                role='alert'
              >
                {error}
              </div>
            )}
            <div className='flex justify-end gap-2'>
              <Button
                variant='outline'
                onClick={() => {
                  if (!dirty) void done(false);
                  else
                    void discard.confirm().then((ok) => {
                      if (ok) void done(false);
                    });
                }}
              >
                {tr('cancel')}
              </Button>
              <Button disabled={pending} onClick={() => void save()}>
                {tr(pending ? 'saving' : freeze ? 'archive' : 'save')}
              </Button>
            </div>
          </div>
        </fieldset>
        {discard.dialog}
        <AlertDialog open={archiving} onOpenChange={setArchiving}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {tr('archive')} · {co.name} · {data.month}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {tr('archiveConfirm')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <Button variant='outline' onClick={() => setArchiving(false)}>
                {tr('cancel')}
              </Button>
              <Button variant='destructive' onClick={() => void save()}>
                {tr('archive')}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Box>
    </div>
  );
}
