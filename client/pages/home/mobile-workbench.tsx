import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '#components/ui/button';
import { useTranslation } from '@nocobase/i18n/client';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ArrowRightLeft,
  BadgeCheck,
  Box,
  Boxes,
  CalendarClock,
  ChartNoAxesColumn,
  CheckCheck,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Coins,
  FileCheck2,
  FilePlus2,
  FileSearch,
  HardHat,
  Inbox,
  Monitor,
  PackageCheck,
  PackageSearch,
  ScrollText,
  Send,
  ShoppingCart,
  ShieldAlert,
  Truck,
  UsersRound,
  Scale,
  Siren,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { mobileTasks, taskPath } from '#lib/mobile-tasks';
import { useModuleAccess, accessKey } from '../../hooks/use-module-access.js';
import type { AccessCheck } from '../../modules/catalog.js';

type TaskId = (typeof mobileTasks)[number][0];
const icons: Record<TaskId, LucideIcon> = {
  'procurement-requests': ShoppingCart,
  'requisitions-requests': PackageCheck,
  'warehouse-materials': PackageSearch,
  'warehouse-material-requests': PackageSearch,
  'production-report': ClipboardCheck,
  'production-overtime': Clock,
  'hse-hazards': ShieldAlert,
  'hse-work-permits': HardHat,
  'people-changes': UsersRound,
  'production-weighbills': Scale,
  'production-downtime': Wrench,
  'hse-inspections': BadgeCheck,
  'hse-incidents': Siren,
  'hse-actions': CheckCheck,
  'hse-training-records': ScrollText,
  'operations-issues': FileSearch,
  'warehouse-inbounds': ArrowDownToLine,
  'warehouse-outbounds': ArrowUpFromLine,
  'warehouse-transfers': ArrowRightLeft,
  'warehouse-counts': Boxes,
  'procurement-orders': ClipboardList,
  'sales-orders': Truck,
  'sales-receivables': Coins,
  'people-assets': Box,
  'people-evaluations': ChartNoAxesColumn,
  'people-developmentPlans': FilePlus2,
  'people-workforcePlans': CalendarClock,
  'production-shift-reports': ClipboardList,
  'people-approvals': FileCheck2,
};

const page = (id: string): AccessCheck => ({
  type: 'page',
  id,
  action: 'access',
});
const create = (id: string): AccessCheck => ({
  type: 'composite',
  id,
  action: 'create',
});
const settings = (id: string, action: string): AccessCheck => ({
  type: 'settings',
  id,
  action,
});

// A visible ledger doesn't imply permission to register an event or payment.
const writeActions: Partial<Record<TaskId, AccessCheck[]>> = {
  'production-weighbills': [
    settings('production', 'manage'),
    settings('production', 'report'),
  ],
  'production-shift-reports': [settings('production', 'approve')],
  'production-overtime': [settings('production', 'approve')],
  'sales-receivables': [settings('finance', 'manage')],
  'hse-hazards': [settings('hse', 'manage'), settings('hse', 'report')],
  'hse-incidents': [settings('hse', 'manage'), settings('hse', 'report')],
  'hse-training-records': [settings('hse', 'manage')],
  'operations-issues': [settings('operations', 'manage')],
};
const checks = mobileTasks.flatMap(([id, , resource]) => [
  page(id),
  ...(resource ? [create(resource)] : []),
  ...(writeActions[id] ?? []),
]);
const views = [
  ['pending', 'viewPending', Inbox],
  ['initiated', 'viewInitiated', Send],
  ['processed', 'viewProcessed', CheckCheck],
  ['cc', 'viewCc', FileCheck2],
] as const;

type Task = { label: string; icon: LucideIcon; to?: string; open?: () => void };

function TaskGrid({ title, items }: { title: string; items: Task[] }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const collapsible = items.length > 12;
  const shown = !collapsible || expanded ? items : items.slice(0, 8);
  if (!items.length) return null;
  const single = shown.length === 1;
  const columns = single
    ? 'grid-cols-1'
    : shown.length === 2
      ? 'grid-cols-2'
      : shown.length === 3 || shown.length === 5 || shown.length === 6
        ? 'grid-cols-3'
        : shown.some(({ label }) => label.length > 5)
          ? 'grid-cols-3 min-[414px]:grid-cols-4 sm:grid-cols-6'
          : 'grid-cols-3 min-[360px]:grid-cols-4 sm:grid-cols-6';
  const cls = single
    ? 'flex min-w-0 items-center gap-3 rounded-xl bg-primary/10 p-3 text-start text-base font-medium text-primary active:bg-muted'
    : 'flex min-w-0 flex-col items-center gap-2 rounded-xl px-1 py-2 text-center text-[13px] leading-5 active:bg-muted';
  return (
    <section
      aria-label={title}
      className='rounded-2xl bg-card px-2 py-4 text-card-foreground shadow-xs'
    >
      <h2 className='mb-2 px-2 text-base font-semibold'>{title}</h2>
      <div className={'grid gap-y-1 ' + columns}>
        {shown.map(({ label, icon: Icon, to, open }) => {
          const content = (
            <>
              <span
                className={
                  single
                    ? 'grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground'
                    : 'grid size-10 place-items-center rounded-xl bg-primary/10 text-primary'
                }
              >
                <Icon className='size-[22px]' strokeWidth={1.8} />
              </span>
              <span className='w-full text-balance wrap-anywhere'>{label}</span>
              {single && <ChevronRight className='size-5 shrink-0' />}
            </>
          );
          return to ? (
            <Link key={to} to={to} className={cls}>
              {content}
            </Link>
          ) : (
            <Button
              key={label}
              variant='ghost'
              type='button'
              onClick={open}
              className={'h-auto justify-start whitespace-normal ' + cls}
            >
              {content}
            </Button>
          );
        })}
      </div>
      {collapsible && (
        <Button
          variant='ghost'
          className='mt-2 min-h-[44px] w-full rounded-lg border-t text-sm font-medium text-primary active:bg-muted'
          type='button'
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t(
            expanded ? 'enterprise.mobileNav.less' : 'enterprise.mobileNav.all',
            { count: items.length },
          )}
        </Button>
      )}
    </section>
  );
}

const oversight: TaskId[] = [
  'operations-issues',
  'production-shift-reports',
  'people-approvals',
  'hse-actions',
  'hse-work-permits',
  'production-downtime',
  'hse-hazards',
  'sales-receivables',
];

export function MobileWorkbench({
  count,
  pendingByDomain,
  pendingError,
  reviewer,
  selfService,
  profileFeedback,
  overtime,
  hazard,
}: {
  count?: number;
  pendingByDomain: Record<string, number>;
  pendingError?: boolean;
  reviewer: boolean;
  selfService: boolean;
  profileFeedback?: ReactNode;
  overtime: () => void;
  hazard: () => void;
}) {
  const { t } = useTranslation();
  const { allowed, isPending } = useModuleAccess(checks);
  const has = (check: AccessCheck) => allowed.has(accessKey(check));
  const forms: Task[] = [];
  const records: (Task & { id: TaskId })[] = [];
  for (const [id, path, resource] of mobileTasks) {
    if (!has(page(id))) continue;
    const canWrite = writeActions[id];
    const labels = canWrite && !canWrite.some(has) ? 'read' : 'tasks';
    const label = t(('enterprise.mobileNav.' + labels + '.' + id) as never);
    const icon = icons[id];
    const to = taskPath(path);
    const canCreate = resource && has(create(resource));
    if (canCreate) {
      const task = { label, icon, to: to + '/new' };
      if (id === 'procurement-orders') forms.unshift(task);
      else forms.push(task);
    }
    if (id === 'production-report') forms.unshift({ label, icon, to });
    else
      records.push({
        id,
        label: canCreate
          ? t('enterprise.mobileNav.progress', { name: label })
          : label,
        icon,
        to,
      });
  }
  if (selfService) {
    forms.push(
      { label: t('enterprise.ess.quickOvertime'), icon: Clock, open: overtime },
      {
        label: t('enterprise.ess.quickHazard'),
        icon: ShieldAlert,
        open: hazard,
      },
    );
  }
  // Use the account's actual work queue and authorized pages, never a role name.
  const priority = ({ id }: { id: TaskId }) => {
    if (id === 'sales-receivables' && has(settings('finance', 'manage')))
      return -1;
    if (reviewer || records.length > 12) {
      const rank = oversight.indexOf(id);
      if (rank >= 0) return rank;
    }
    return oversight.length;
  };
  records.sort((a, b) => priority(a) - priority(b));
  const hasApprovalAccess = Boolean(reviewer) || Boolean(count && count > 0);
  const visibleViews = hasApprovalAccess
    ? views
    : views.filter(([view]) => view === 'initiated' || view === 'cc');
  const approvalsFirst =
    hasApprovalAccess || (!forms.length && !records.length);
  const pending = Object.entries(pendingByDomain)
    .filter(([, total]) => total > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([domain, total]) => ({
      domain,
      total,
      name: t(('enterprise.inbox.domain.' + domain) as never, {
        defaultValue: '',
      }),
    }))
    .filter((item) => item.name)
    .slice(0, 3);
  const approvals = (
    <section
      aria-label={t('enterprise.mobileNav.approvals')}
      className='rounded-2xl bg-card px-1 py-2 shadow-xs'
    >
      <div
        className={hasApprovalAccess ? 'grid grid-cols-4' : 'grid grid-cols-2'}
      >
        {visibleViews.map(([view, key, Icon]) => (
          <Link
            key={view}
            to={'/inbox?tab=approvals&view=' + view}
            className='flex min-w-0 flex-col items-center gap-2 rounded-xl px-1 py-2 text-center text-[13px] leading-5 active:bg-muted'
          >
            <span
              className={
                'relative grid size-10 place-items-center rounded-xl ' +
                (view ===
                (approvalsFirst && hasApprovalAccess ? 'pending' : 'initiated')
                  ? 'bg-primary/10 text-primary'
                  : 'bg-muted text-muted-foreground')
              }
            >
              <Icon className='size-[22px]' strokeWidth={1.8} />
              {view === 'pending' &&
                !pendingError &&
                count != null &&
                count > 0 && (
                  <span className='absolute -top-1.5 -right-2.5 min-w-5 rounded-full bg-destructive px-1 text-xs leading-5 font-semibold text-destructive-foreground ring-2 ring-card'>
                    {count > 99 ? '99+' : count}
                  </span>
                )}
            </span>
            <span className='w-full text-balance wrap-anywhere'>
              {t(('enterprise.inbox.' + key) as never)}
            </span>
          </Link>
        ))}
      </div>
      {(pendingError || (reviewer && count == null)) && (
        <p
          role='status'
          className='mx-3 mt-1 border-t py-2 text-center text-sm text-muted-foreground'
        >
          {t('enterprise.inbox.viewPending')} ·{' '}
          {t(
            pendingError
              ? 'enterprise.mobileNav.failed'
              : 'listFeedback.loading',
          )}
        </p>
      )}
      {!pendingError && count != null && count > 0 && pending.length > 0 && (
        <div className='mx-3 mt-1 divide-y border-t'>
          {pending.map(({ domain, name, total }) => (
            <Link
              key={domain}
              to={
                '/inbox?tab=approvals&view=pending&domain=' +
                encodeURIComponent(domain)
              }
              className='flex min-h-[44px] items-center gap-2 py-1 text-sm active:bg-muted'
            >
              <span className='min-w-0 flex-1 wrap-anywhere'>{name}</span>
              <span className='font-medium text-primary tabular-nums'>
                {t('enterprise.mobileNav.pendingCount', { count: total })}
              </span>
              <ChevronRight className='size-4 text-muted-foreground' />
            </Link>
          ))}
        </div>
      )}
    </section>
  );
  return (
    <div className='mx-auto max-w-2xl space-y-3 p-3 pb-24'>
      {isPending ? (
        <p role='status' className='p-5 text-center text-sm'>
          {t('listFeedback.loading')}
        </p>
      ) : (
        <>
          {approvalsFirst && approvals}
          <TaskGrid title={t('enterprise.mobileNav.start')} items={forms} />
          <TaskGrid title={t('enterprise.mobileNav.records')} items={records} />
          {!approvalsFirst && approvals}
          {profileFeedback && (
            <div className='rounded-xl bg-card p-4'>{profileFeedback}</div>
          )}
          {!profileFeedback && !records.length && !forms.length && (
            <p className='flex items-center gap-3 rounded-xl bg-card p-4 text-sm leading-6 text-muted-foreground'>
              <Monitor className='size-5 shrink-0' />
              {t('enterprise.mobileNav.noTasks')}
            </p>
          )}
        </>
      )}
    </div>
  );
}
