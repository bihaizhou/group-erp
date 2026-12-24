import { useState, type ReactNode } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCurrentCompany } from '../../company/use-company-scope.js';
import { useReadIdentity } from '#hooks/use-read-identity';
import { nativeSelectClass } from '#components/native-controls';
import { ProductBoard, ProjectProducts } from './product-board.js';
import { cardGroup, type CardGroup } from './product-model.js';
import { useProductSnapshot } from './use-product-snapshot.js';
import { SalesProjectCards } from '../execution/sales-project-cards.js';
import { Link, useSearchParams } from 'react-router';
import {
  ArrowLeft,
  ChartNoAxesCombined,
  LayoutGrid,
  PanelsTopLeft,
  Building2,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  ClipboardList,
  FileBadge,
  Info,
  RefreshCw,
  ShieldAlert,
  ShoppingCart,
  Siren,
  TriangleAlert,
  Users,
  Warehouse,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { cn } from 'cn';
import { PageContainer } from '#components/page-container';
import { businessDate } from '#hooks/business-date';
import {
  DashboardBanner,
  type BannerMetric,
} from '#components/dashboard-banner';
import { StatusBadge } from '#components/status-badge';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { DashboardViewAll } from '#components/module-dashboard/index';
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from '#components/ui/alert';
import { Button } from '#components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import { DatePicker } from '#components/date-picker';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '#components/ui/empty';
import { Skeleton } from '#components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#components/ui/tabs';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { OperationsTrendChart } from './trend-charts.js';
import type { OperationsCompanyOverview, OperationsOverview } from './model.js';

const displayNumber = (
  value: string | number | null | undefined,
  language: string,
): string => {
  if (value === null || value === undefined || value === '') return '—';
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric)
    ? numeric.toLocaleString(language)
    : String(value);
};

const shiftDate = (base: string, days: number): string => {
  const value = new Date(`${base}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

/**
 * Keeps the current company in the URL when jumping to another module, so the
 * destination page's CompanyGate does not silently switch context.
 */
const withSubject = (to: string, subjectId: string | null): string =>
  subjectId ? `${to}?subjectId=${encodeURIComponent(subjectId)}` : to;

type ShowField = (field: string) => boolean;

function ErrorNotice({
  error,
  onRetry,
}: {
  error?: unknown;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const detail = error instanceof Error && error.message ? error.message : null;
  return (
    <Alert variant='destructive'>
      <CircleAlert aria-hidden />
      <AlertTitle>{t('operations.loadFailed')}</AlertTitle>
      <AlertDescription className='break-words'>
        {detail ?? t('operations.loadFailedDescription')}
      </AlertDescription>
      <AlertAction>
        <Button type='button' variant='outline' size='sm' onClick={onRetry}>
          {t('operations.retry')}
        </Button>
      </AlertAction>
    </Alert>
  );
}

function EmptyPanel({
  icon: Icon,
  title,
  description,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  className?: string;
}) {
  return (
    <Empty className={cn('min-h-48 border border-dashed', className)}>
      <EmptyHeader>
        <EmptyMedia variant='icon'>
          <Icon aria-hidden />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function TableSkeleton({
  className,
  columns,
  rows,
}: {
  className?: string;
  columns: number;
  rows: number;
}) {
  return (
    <Card className={cn('flex h-full min-w-0 flex-col', className)}>
      <CardHeader>
        <Skeleton className='h-5 w-32' />
        <Skeleton className='h-3 w-56' />
      </CardHeader>
      <CardContent className='flex flex-1 flex-col gap-2'>
        <div className='flex gap-3 border-b pb-2'>
          {Array.from({ length: columns }, (_, index) => (
            <Skeleton key={index} className='h-3 flex-1' />
          ))}
        </div>
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className='flex gap-3 py-1.5'>
            {Array.from({ length: columns }, (_, column) => (
              <Skeleton key={column} className='h-4 flex-1' />
            ))}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function ListSkeleton({ className }: { className?: string }) {
  return (
    <Card className={cn('flex h-full min-w-0 flex-col', className)}>
      <CardHeader>
        <Skeleton className='h-5 w-32' />
        <Skeleton className='h-3 w-56' />
      </CardHeader>
      <CardContent className='flex flex-1 flex-col gap-4'>
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className='flex items-center gap-3'>
            <Skeleton className='size-8 shrink-0 rounded-lg' />
            <div className='flex-1 space-y-1.5'>
              <Skeleton className='h-3 w-24' />
              <Skeleton className='h-3 w-16' />
            </div>
            <Skeleton className='h-4 w-4 shrink-0' />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function GroupSkeleton() {
  return (
    <Card className='flex h-full min-h-60 min-w-0 flex-col'>
      <CardHeader>
        <Skeleton className='h-5 w-28' />
        <Skeleton className='h-3 w-48' />
      </CardHeader>
      <CardContent className='grid flex-1 grid-cols-2 gap-4'>
        {[0, 1, 2, 3].map((cell) => (
          <div key={cell} className='space-y-2'>
            <Skeleton className='h-3 w-20' />
            <Skeleton className='h-6 w-12' />
          </div>
        ))}
      </CardContent>
      <div className='px-4 pt-3'>
        <Skeleton className='h-3 w-20' />
      </div>
    </Card>
  );
}

function SummarySkeleton() {
  return (
    <div aria-busy='true' className='space-y-4'>
      <div className='grid gap-4 lg:grid-cols-3'>
        <TableSkeleton
          className='min-h-80 lg:col-span-2'
          columns={5}
          rows={5}
        />
        <ListSkeleton className='min-h-80' />
      </div>
      <div className='grid gap-4 lg:grid-cols-3'>
        <GroupSkeleton />
        <GroupSkeleton />
        <GroupSkeleton />
      </div>
    </div>
  );
}

type RiskItem = {
  key: string;
  label: string;
  hint?: string;
  count: number;
  to?: string;
  icon: LucideIcon;
};

function RiskCard({
  data,
  canOpenIssues,
  canOpenTargets,
  canOpenHseHazards,
  canOpenHseIncidents,
  canOpenHseCertificates,
}: {
  data: OperationsOverview;
  canOpenIssues: boolean;
  canOpenTargets: boolean;
  canOpenHseHazards: boolean;
  canOpenHseIncidents: boolean;
  canOpenHseCertificates: boolean;
}) {
  const { t, i18n } = useTranslation();
  const hasHse = data.hse !== null;
  const risks: RiskItem[] = [
    ...(data.issues.open > 0
      ? [
          {
            key: 'issues',
            label: t('operations.issueOpen'),
            hint:
              data.issues.overdue > 0
                ? t('operations.issueOverdue', {
                    count: data.issues.overdue.toLocaleString(i18n.language),
                  })
                : undefined,
            count: data.issues.open,
            to: canOpenIssues
              ? withSubject('/functions/operations/issues', data.subjectId)
              : undefined,
            icon: CircleAlert,
          },
        ]
      : []),
    ...(data.hse !== null && data.hse.hazardsOpen > 0
      ? [
          {
            key: 'hazards',
            label: t('operations.hazardsOpen'),
            hint:
              data.hse.hazardsOverdue > 0
                ? t('operations.hazardsOverdueHint', {
                    count: data.hse.hazardsOverdue.toLocaleString(
                      i18n.language,
                    ),
                  })
                : undefined,
            count: data.hse.hazardsOpen,
            to: canOpenHseHazards
              ? withSubject('/functions/hse/hazards', data.subjectId)
              : undefined,
            icon: ShieldAlert,
          },
        ]
      : []),
    ...(data.hse !== null && data.hse.incidentsOpen > 0
      ? [
          {
            key: 'incidents',
            label: t('operations.incidentsOpen'),
            count: data.hse.incidentsOpen,
            to: canOpenHseIncidents
              ? withSubject('/functions/hse/incidents', data.subjectId)
              : undefined,
            icon: Siren,
          },
        ]
      : []),
    ...(data.hse !== null && data.hse.certificatesExpiring90 > 0
      ? [
          {
            key: 'certificates',
            label: t('operations.certificatesExpiring90'),
            count: data.hse.certificatesExpiring90,
            to: canOpenHseCertificates
              ? withSubject('/functions/hse/certificates', data.subjectId)
              : undefined,
            icon: FileBadge,
          },
        ]
      : []),
  ];
  const footerLinks: FooterLink[] = [
    ...(canOpenIssues
      ? [
          {
            label: t('operations.issues'),
            to: withSubject('/functions/operations/issues', data.subjectId),
          },
        ]
      : []),
    ...(data.production === null && canOpenTargets
      ? [
          {
            label: t('operations.targets'),
            to: withSubject('/functions/operations/targets', data.subjectId),
          },
        ]
      : []),
  ];
  return (
    <Card className='flex h-full min-w-0 flex-col'>
      <CardHeader>
        <CardTitle>{t('operations.riskTitle')}</CardTitle>
        <CardDescription>
          {hasHse
            ? t('operations.riskDescription')
            : t('operations.riskDescriptionIssuesOnly')}
        </CardDescription>
      </CardHeader>
      <CardContent className='flex flex-1 flex-col gap-4'>
        {risks.length ? (
          <div className='-mx-2 flex flex-col'>
            {risks.map((risk) => {
              const rowContent = (
                <>
                  <span className='grid size-8 shrink-0 place-items-center rounded-md bg-destructive/8 text-destructive'>
                    <risk.icon aria-hidden className='size-4' />
                  </span>
                  <span className='min-w-0 flex-1'>
                    <span className='block truncate text-sm font-medium'>
                      {risk.label}
                    </span>
                    {risk.hint ? (
                      <span className='block truncate text-xs text-destructive'>
                        {risk.hint}
                      </span>
                    ) : null}
                  </span>
                  <span className='text-lg font-semibold tabular-nums'>
                    {risk.count.toLocaleString(i18n.language)}
                  </span>
                  {risk.to ? (
                    <ChevronRight
                      aria-hidden
                      className='size-4 shrink-0 text-muted-foreground'
                    />
                  ) : null}
                </>
              );
              return risk.to ? (
                <Link
                  key={risk.key}
                  to={risk.to}
                  className='flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-muted'
                >
                  {rowContent}
                </Link>
              ) : (
                <div
                  key={risk.key}
                  className='flex items-center gap-3 rounded-lg px-2 py-2.5'
                >
                  {rowContent}
                </div>
              );
            })}
          </div>
        ) : (
          <Empty className='min-h-40 flex-1 border border-dashed'>
            <EmptyHeader>
              <EmptyMedia variant='icon'>
                <CircleCheck aria-hidden />
              </EmptyMedia>
              <EmptyTitle>{t('operations.riskClear')}</EmptyTitle>
              <EmptyDescription>
                {hasHse
                  ? t('operations.riskClearDescription')
                  : t('operations.riskClearDescriptionIssuesOnly')}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {footerLinks.length > 0 ? (
          <div className='mt-auto flex flex-wrap gap-x-4 gap-y-1 border-t pt-3'>
            {footerLinks.map((link) => (
              <DashboardViewAll key={link.to} to={link.to}>
                {link.label}
              </DashboardViewAll>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function UnitOutputCard({
  data,
  showField,
  canOpenShiftReports,
}: {
  data: OperationsOverview;
  showField: ShowField;
  canOpenShiftReports: boolean;
}) {
  const { t, i18n } = useTranslation();
  const projects = useCurrentCompany()?.projects ?? [];
  const names = new Map(projects.map((c) => [c.id, c.name || c.code]));
  const units = data.units
    .filter((unit) => unit.reports > 0)
    .sort((a, b) => Number(b.processed) - Number(a.processed))
    .slice(0, 10);
  const maxProcessed = Math.max(
    0,
    ...units.map((unit) => Number(unit.processed)),
  );
  return (
    <Card className='flex h-full min-w-0 flex-col lg:col-span-2'>
      <CardHeader>
        <CardTitle>{t('operations.unitRanking')}</CardTitle>
        <CardDescription>
          {t('operations.unitRankingDescription')}
        </CardDescription>
      </CardHeader>
      <CardContent className='flex flex-1 flex-col'>
        {units.length ? (
          <Table>
            <TableHeader>
              <TableRow className='bg-muted/50 hover:bg-muted/50'>
                <TableHead scope='col' className='min-w-40'>
                  {t('operations.unit')}
                </TableHead>
                {showField('processed') ? (
                  <TableHead scope='col' className='text-right'>
                    {t('operations.processed')}
                  </TableHead>
                ) : null}
                <TableHead className='text-right'>
                  {t('operations.reports')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {units.map((unit) => {
                const width =
                  maxProcessed > 0
                    ? Math.round((Number(unit.processed) / maxProcessed) * 100)
                    : 0;
                return (
                  <TableRow key={unit.unitId}>
                    <TableCell className='max-w-56 truncate font-medium'>
                      {!data.subjectId &&
                        unit.subjectId &&
                        names.get(unit.subjectId) && (
                          <span className='mr-2 text-xs text-muted-foreground'>
                            {names.get(unit.subjectId)}
                          </span>
                        )}
                      {unit.unitName}
                    </TableCell>
                    {showField('processed') ? (
                      <TableCell className='text-right tabular-nums'>
                        <span className='inline-flex items-center justify-end gap-2 whitespace-nowrap'>
                          <span
                            aria-hidden
                            className='h-1.5 w-16 overflow-hidden rounded-full bg-muted'
                          >
                            <span
                              className='block h-full rounded-full bg-foreground/40'
                              style={{ width: `${width}%` }}
                            />
                          </span>
                          {displayNumber(unit.processed, i18n.language)}
                        </span>
                      </TableCell>
                    ) : null}
                    <TableCell className='text-right tabular-nums'>
                      {unit.reports}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <EmptyPanel
            icon={ClipboardList}
            title={t('operations.emptyUnits')}
            description={t('operations.emptyUnitsDescription')}
            className='flex-1'
          />
        )}
        {canOpenShiftReports ? (
          <div className='mt-auto pt-3'>
            <DashboardViewAll
              to={
                data.subjectId
                  ? `/functions/production/shift-reports?subjectId=${encodeURIComponent(data.subjectId)}`
                  : '/functions/production/shift-reports'
              }
            >
              {t('operations.viewShiftReports')}
            </DashboardViewAll>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

type StatItem = { label: string; value: string; hint?: string };
type FooterLink = { label: string; to: string };

function GroupCard({
  title,
  description,
  icon: Icon,
  stats,
  links,
}: {
  title: string;
  description: string;
  icon: LucideIcon;
  stats: readonly StatItem[];
  links: readonly FooterLink[];
}) {
  return (
    <Card className='flex h-full min-w-0 flex-col'>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
        <CardAction>
          <span className='grid size-8 place-items-center rounded-lg bg-muted text-muted-foreground'>
            <Icon aria-hidden className='size-4' />
          </span>
        </CardAction>
      </CardHeader>
      <CardContent className='flex flex-1 flex-col gap-4'>
        <dl className='grid grid-cols-2 gap-x-4 gap-y-4'>
          {stats.map((stat) => (
            <div key={stat.label}>
              <dt className='text-xs leading-5 text-muted-foreground'>
                {stat.label}
              </dt>
              <dd className='font-heading text-xl font-semibold tabular-nums'>
                {stat.value}
              </dd>
              {stat.hint ? (
                <dd className='text-xs text-muted-foreground'>{stat.hint}</dd>
              ) : null}
            </div>
          ))}
        </dl>
        {links.length > 0 ? (
          <div className='mt-auto flex flex-wrap gap-x-4 gap-y-1 border-t pt-3'>
            {links.map((link) => (
              <DashboardViewAll key={link.to} to={link.to}>
                {link.label}
              </DashboardViewAll>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function SummaryView({
  data,
  showField,
}: {
  data: OperationsOverview;
  showField: ShowField;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const production = data.production;
  const { can: canOpenWarehouse } = useCan({
    resource: { type: 'page', id: 'warehouse-overview' },
    action: 'access',
  });
  const { can: canOpenSales } = useCan({
    resource: { type: 'page', id: 'sales-overview' },
    action: 'access',
  });
  const { can: canOpenProcurement } = useCan({
    resource: { type: 'page', id: 'procurement-overview' },
    action: 'access',
  });
  const { can: canOpenPeople } = useCan({
    resource: { type: 'page', id: 'people-personnel-overview' },
    action: 'access',
  });
  const { can: canOpenEquipment } = useCan({
    resource: { type: 'page', id: 'production-equipment' },
    action: 'access',
  });
  const { can: canOpenShiftReports } = useCan({
    resource: { type: 'page', id: 'production-shift-reports' },
    action: 'access',
  });
  const { can: canOpenTargets } = useCan({
    resource: { type: 'page', id: 'operations-targets' },
    action: 'access',
  });
  const { can: canOpenIssues } = useCan({
    resource: { type: 'page', id: 'operations-issues' },
    action: 'access',
  });
  const { can: canOpenHseHazards } = useCan({
    resource: { type: 'page', id: 'hse-hazards' },
    action: 'access',
  });
  const { can: canOpenHseIncidents } = useCan({
    resource: { type: 'page', id: 'hse-incidents' },
    action: 'access',
  });
  const { can: canOpenHseCertificates } = useCan({
    resource: { type: 'page', id: 'hse-certificates' },
    action: 'access',
  });
  const groupCards: ReactNode[] = [];
  if (data.warehouse !== null) {
    groupCards.push(
      <GroupCard
        key='warehouse'
        title={t('operations.stockTitle')}
        description={
          data.warehouse.stockConfigured
            ? t('operations.stockHint')
            : t('operations.stockNotConfigured')
        }
        icon={Warehouse}
        stats={[
          {
            label: t('operations.receiptDraft'),
            value: displayNumber(data.warehouse.receiptDraft, language),
          },
          {
            label: t('operations.receiptPostedLabel'),
            value: displayNumber(data.warehouse.receiptPosted, language),
          },
        ]}
        links={
          canOpenWarehouse
            ? [
                {
                  label: t('operations.openWarehouse'),
                  to: withSubject(
                    '/functions/warehouse/overview',
                    data.subjectId,
                  ),
                },
              ]
            : []
        }
      />,
    );
  }

  if (data.sales !== null || data.procurement !== null) {
    const tradeStats: StatItem[] = [];
    const tradeLinks: FooterLink[] = [];
    if (data.sales !== null) {
      tradeStats.push(
        {
          label: t('operations.salesOpen'),
          value: displayNumber(data.sales.openOrders, language),
        },
        {
          label: t('operations.salesShippedToday'),
          value: displayNumber(data.sales.shippedToday, language),
        },
      );
      if (canOpenSales) {
        tradeLinks.push({
          label: t('operations.openSales'),
          to: withSubject('/functions/sales/overview', data.subjectId),
        });
      }
    }
    if (data.procurement !== null) {
      tradeStats.push(
        {
          label: t('operations.procurementOpen'),
          value: displayNumber(data.procurement.openOrders, language),
        },
        {
          label: t('operations.procurementReceivedToday'),
          value: displayNumber(data.procurement.receivedToday, language),
        },
      );
      if (canOpenProcurement) {
        tradeLinks.push({
          label: t('operations.openProcurement'),
          to: withSubject('/functions/procurement/overview', data.subjectId),
        });
      }
    }
    const tradeTitle =
      data.sales !== null && data.procurement !== null
        ? t('operations.tradeTitle')
        : data.sales !== null
          ? t('operations.salesCardTitle')
          : t('operations.procurementCardTitle');
    groupCards.push(
      <GroupCard
        key='trade'
        title={tradeTitle}
        description={t('operations.tradeDescription')}
        icon={ShoppingCart}
        stats={tradeStats}
        links={tradeLinks}
      />,
    );
  }

  const hasPeople = data.people !== null;
  const hasEquipment = data.maintenance !== null || data.downtime !== null;
  if (hasPeople || hasEquipment) {
    const peopleEquipmentStats: StatItem[] = [];
    const peopleEquipmentLinks: FooterLink[] = [];
    if (data.people !== null) {
      peopleEquipmentStats.push(
        {
          label: t('operations.peopleActive'),
          value: displayNumber(data.people.active, language),
        },
        {
          label: t('operations.peopleProductionLabel'),
          value: displayNumber(data.people.production, language),
        },
      );
      if (canOpenPeople) {
        peopleEquipmentLinks.push({
          label: t('operations.openPeople'),
          to: withSubject('/functions/personnel', data.subjectId),
        });
      }
    }
    if (data.maintenance !== null) {
      peopleEquipmentStats.push({
        label: t('operations.maintenanceOpen'),
        value: displayNumber(data.maintenance.openOrders, language),
      });
    }
    if (data.downtime !== null) {
      peopleEquipmentStats.push({
        label: t('operations.downtimeOpen'),
        value: displayNumber(data.downtime.open, language),
        hint: t('operations.downtimeMinutes', {
          minutes: data.downtime.minutesToday.toLocaleString(language),
        }),
      });
    }
    if (hasEquipment && data.production !== null && canOpenEquipment) {
      peopleEquipmentLinks.push({
        label: t('operations.openEquipment'),
        to: withSubject('/functions/production/equipment', data.subjectId),
      });
    }
    const peopleEquipmentTitle =
      hasPeople && hasEquipment
        ? t('operations.peopleEquipmentTitle')
        : hasPeople
          ? t('operations.peopleCardTitle')
          : t('operations.equipmentCardTitle');
    const peopleEquipmentDescription =
      hasPeople && hasEquipment
        ? t('operations.peopleEquipmentDescription')
        : hasPeople
          ? t('operations.peopleHint')
          : t('operations.maintenanceHint');
    groupCards.push(
      <GroupCard
        key='people-equipment'
        title={peopleEquipmentTitle}
        description={peopleEquipmentDescription}
        icon={hasPeople ? Users : Wrench}
        stats={peopleEquipmentStats}
        links={peopleEquipmentLinks}
      />,
    );
  }

  const riskCard = (
    <RiskCard
      data={data}
      canOpenIssues={canOpenIssues}
      canOpenTargets={canOpenTargets}
      canOpenHseHazards={canOpenHseHazards}
      canOpenHseIncidents={canOpenHseIncidents}
      canOpenHseCertificates={canOpenHseCertificates}
    />
  );

  return (
    <div className='space-y-4'>
      {production !== null ? (
        <div className='grid gap-4 lg:grid-cols-3'>
          <UnitOutputCard
            data={data}
            showField={showField}
            canOpenShiftReports={canOpenShiftReports}
          />
          {riskCard}
        </div>
      ) : (
        riskCard
      )}
      {production && showField('processed') && (
        <details className='rounded-lg border bg-card p-3'>
          <summary className='cursor-pointer text-sm font-medium'>
            {t('operations.rawTrend')}
          </summary>
          <div className='mt-3'>
            <OperationsTrendChart subjectId={data.subjectId} date={data.date} />
          </div>
        </details>
      )}

      {groupCards.length > 0 ? (
        <div
          className={cn(
            'grid gap-4',
            groupCards.length === 2 && 'lg:grid-cols-2',
            groupCards.length >= 3 && 'lg:grid-cols-3',
          )}
        >
          {groupCards}
        </div>
      ) : null}
    </div>
  );
}

function projectRows(
  data: OperationsCompanyOverview | undefined,
  subjectId: string,
) {
  return (data?.items ?? []).filter(
    (item) =>
      (!item.subjectType || item.subjectType === 'company') &&
      (!subjectId || item.subjectId === subjectId),
  );
}

function CompanyComparison({
  date,
  subjectId,
  data,
  loading,
  onSelect,
  showField,
}: {
  date: string;
  subjectId: string;
  data: OperationsCompanyOverview | undefined;
  loading: boolean;
  onSelect: (subjectId: string) => void;
  showField: ShowField;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const snapshot = useProductSnapshot(date);
  const items = projectRows(data, subjectId);
  const [group, setGroup] = useState<CardGroup>('outputMetrics');
  const groups = new Set(
    items.flatMap((c) => {
      const layout = snapshot.layouts.get(c.subjectId ?? '');
      return layout ? snapshot.metricsFor(layout).map(cardGroup) : [];
    }),
  );
  const split = items.length > 1 && groups.size > 1;
  const activeGroup = split ? group : 'allMetrics';
  const fullWidth = split && activeGroup === 'allMetrics';
  const partial = (isNull: (item: OperationsOverview) => boolean) =>
    Boolean(items.length > 1 && items.some(isNull) && !items.every(isNull));
  const totalsPartiallyMasked =
    partial((item) => item.production === null) ||
    partial((item) => item.warehouse === null) ||
    partial((item) => item.sales === null) ||
    partial((item) => item.procurement === null) ||
    partial((item) => item.people === null);

  return (
    <div className='space-y-5'>
      {snapshot.failed && (
        <div role='alert' className='flex flex-wrap items-center gap-2 text-sm'>
          {t('operations.board.failed')}
          <Button variant='outline' size='sm' onClick={snapshot.retry}>
            {t('operations.retry')}
          </Button>
        </div>
      )}
      {snapshot.wantSales && snapshot.sales.isError && (
        <p role='alert' className='text-sm'>
          {t('operations.board.salesFailed')}
        </p>
      )}
      <div className='space-y-3'>
        <div className='flex flex-wrap items-baseline justify-between gap-2'>
          <div>
            <h2 className='text-base font-semibold tracking-tight'>
              {t('operations.companiesTitle')}
            </h2>
            <p className='text-xs text-muted-foreground'>
              {t('operations.companiesDescription')}
            </p>
          </div>
          {split && (
            <div
              className='board-group-switch'
              role='group'
              aria-label={t('operations.board.metrics')}
            >
              {(['outputMetrics', 'salesMetrics', 'allMetrics'] as const).map(
                (k) => (
                  <Button
                    key={k}
                    size='sm'
                    type='button'
                    variant='ghost'
                    aria-pressed={k === activeGroup}
                    onClick={() => setGroup(k)}
                  >
                    {t('operations.' + k)}
                  </Button>
                ),
              )}
            </div>
          )}
          {totalsPartiallyMasked ? (
            <span className='text-xs text-muted-foreground'>
              {t('operations.companiesTotalPartial')}
            </span>
          ) : null}
        </div>

        {loading ? (
          <div className='grid gap-4 md:grid-cols-2 xl:grid-cols-3'>
            {[0, 1, 2].map((idx) => (
              <GroupSkeleton key={idx} />
            ))}
          </div>
        ) : items.length > 0 ? (
          <div
            className={cn(
              'grid min-w-0 gap-4',
              items.length > 1 && !fullWidth && 'xl:grid-cols-2',
            )}
          >
            {items.map((item) => {
              const openRisks =
                item.issues.open +
                (item.hse?.hazardsOpen ?? 0) +
                (item.hse?.incidentsOpen ?? 0);
              const overdueRisks =
                item.issues.overdue + (item.hse?.hazardsOverdue ?? 0);
              const companyName =
                item.subjectName ?? t('operations.allCompanies');

              const primaryCells: ReactNode[] = [];
              if (item.production !== null && showField('processed')) {
                primaryCells.push(
                  <div key='processed'>
                    <div className='text-[11px] text-muted-foreground'>
                      {t('operations.processed')}
                    </div>
                    <div className='mt-0.5 text-lg font-semibold tabular-nums'>
                      {item.production.reports === 0
                        ? t('handoff.noReport')
                        : `${displayNumber(item.production.processed, language)} ${t('operations.unitTon')}`}
                    </div>
                  </div>,
                  <div key='reportCount'>
                    <div className='text-xs text-muted-foreground'>
                      {t('operations.reports')}
                    </div>
                    <div className='mt-0.5 tabular-nums'>
                      {item.production.reports.toLocaleString(language)}
                    </div>
                  </div>,
                );
              }
              if (item.people !== null && showField('peopleActive')) {
                primaryCells.push(
                  <div key='peopleActive'>
                    <div className='text-[11px] text-muted-foreground'>
                      {t('operations.peopleActive')}
                    </div>
                    <div className='mt-0.5 text-sm font-medium tabular-nums'>
                      {displayNumber(item.people.active, language)}
                    </div>
                  </div>,
                );
              }

              const secondaryRows: ReactNode[] = [];
              if (item.sales !== null && showField('salesOpen')) {
                secondaryRows.push(
                  <div
                    key='salesOpen'
                    className='flex items-center justify-between gap-2'
                  >
                    <span className='text-muted-foreground'>
                      {t('operations.salesOpen')}
                    </span>
                    <span className='font-medium tabular-nums'>
                      {displayNumber(item.sales.openOrders, language)}
                    </span>
                  </div>,
                );
              }
              if (item.procurement !== null && showField('procurementOpen')) {
                secondaryRows.push(
                  <div
                    key='procurementOpen'
                    className='flex items-center justify-between gap-2'
                  >
                    <span className='text-muted-foreground'>
                      {t('operations.procurementOpen')}
                    </span>
                    <span className='font-medium tabular-nums'>
                      {displayNumber(item.procurement.openOrders, language)}
                    </span>
                  </div>,
                );
              }
              if (showField('issueOpen')) {
                secondaryRows.push(
                  <div
                    key='issueOpen'
                    className='flex items-center justify-between gap-2'
                  >
                    <span className='text-muted-foreground'>
                      {t('operations.issueOpen')}
                    </span>
                    <span
                      className={cn(
                        'font-medium tabular-nums',
                        item.issues.open > 0 && 'text-destructive',
                      )}
                    >
                      {displayNumber(item.issues.open, language)}
                    </span>
                  </div>,
                );
              }
              if (item.hse !== null) {
                secondaryRows.push(
                  <div
                    key='hazardsOpen'
                    className='flex items-center justify-between gap-2'
                  >
                    <span className='text-muted-foreground'>
                      {t('operations.hazardsOpen')}
                    </span>
                    <span
                      className={cn(
                        'font-medium tabular-nums',
                        item.hse.hazardsOpen > 0 && 'text-destructive',
                      )}
                    >
                      {displayNumber(item.hse.hazardsOpen, language)}
                    </span>
                  </div>,
                );
              }

              return (
                <article
                  key={item.subjectId ?? item.subjectName}
                  data-company-card={item.subjectId}
                  className='flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4'
                >
                  {/* Card Header */}
                  <div className='flex items-start justify-between gap-3'>
                    <div className='flex min-w-0 items-start gap-2.5'>
                      <span className='mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary'>
                        <Building2 aria-hidden className='size-4' />
                      </span>
                      <div className='min-w-0'>
                        <h3 className='truncate text-base font-semibold tracking-tight transition-colors group-hover:text-primary'>
                          {companyName}
                        </h3>
                        <div className='mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground'>
                          {item.subjectCode ? (
                            <span className='font-mono'>
                              {item.subjectCode}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                    <StatusBadge
                      tone={
                        overdueRisks > 0
                          ? 'warning'
                          : openRisks > 0
                            ? 'info'
                            : 'success'
                      }
                      size='sm'
                    >
                      {overdueRisks > 0
                        ? t('operations.companyCardOverdue', {
                            count: overdueRisks,
                          })
                        : openRisks > 0
                          ? t('operations.companyCardAttention', {
                              count: openRisks,
                            })
                          : t('operations.companyCardHealthy')}
                    </StatusBadge>
                  </div>

                  {/* Primary KPI Panel (only authorized metrics) */}
                  {primaryCells.length > 0 ? (
                    <div className='company-kpis grid grid-flow-col auto-cols-fr gap-3 rounded-lg bg-muted/35 px-3 py-2'>
                      {primaryCells}
                    </div>
                  ) : null}

                  {item.subjectId && !snapshot.failed && (
                    <ProjectProducts
                      snapshot={snapshot}
                      subjectId={item.subjectId}
                      compact={items.length > 1}
                      metricGroup={activeGroup}
                    />
                  )}
                  {/* Secondary Cross-Module Snapshot (only authorized modules) */}
                  {secondaryRows.length > 0 ? (
                    <div
                      className={cn(
                        'grid gap-x-4 gap-y-2 text-xs',
                        secondaryRows.length === 1
                          ? 'grid-cols-1'
                          : 'grid-cols-2',
                      )}
                    >
                      {secondaryRows}
                    </div>
                  ) : null}

                  <div className='mt-auto flex items-center justify-between border-t pt-2'>
                    <span className='text-xs text-muted-foreground'>
                      {item.date}
                    </span>
                    <Button
                      variant='ghost'
                      size='sm'
                      aria-label={t('operations.companyDetail', {
                        name: companyName,
                      })}
                      onClick={() => onSelect(item.subjectId ?? '')}
                    >
                      {t('operations.enterCompanySummary')}
                      <ChevronRight aria-hidden />
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyPanel
            icon={Building2}
            title={t('operations.noCompanies')}
            description={t('operations.noCompaniesDescription')}
          />
        )}
      </div>
    </div>
  );
}

function DataNote({
  truncated,
  scoped,
}: {
  truncated: boolean;
  scoped: boolean;
}) {
  const { t } = useTranslation();
  return (
    <p className='flex items-start gap-2 text-xs leading-5 text-muted-foreground'>
      <Info aria-hidden className='mt-0.5 size-3.5 shrink-0' />
      <span>
        {scoped ? t('operations.notesScoped') : t('operations.notes')}
        {truncated ? (
          <span className='mt-1 flex items-start gap-1.5 font-medium text-foreground'>
            <TriangleAlert aria-hidden className='mt-0.5 size-3.5 shrink-0' />
            {t('operations.notesTruncated')}
          </span>
        ) : null}
      </span>
    </p>
  );
}

const hasHiddenSource = (item: OperationsOverview): boolean =>
  item.production === null ||
  item.warehouse === null ||
  item.hse === null ||
  item.sales === null ||
  item.procurement === null ||
  item.people === null ||
  item.maintenance === null ||
  item.downtime === null;

export default function OperationsOverviewPage() {
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const pageFields = usePageFieldVisibility('operations-overview');
  const showField = (field: string) =>
    pageFields.visible('operations.overview', field);
  const [params, setParams] = useSearchParams();
  const subjectId = params.get('subjectId') ?? '';
  const salesPage = useCan({
    resource: { type: 'page', id: 'sales-overview' },
    action: 'access',
  });
  const salesOrders = useCan({
    resource: { type: 'composite', id: 'sales.orders' },
    action: 'read',
  });
  const canCompareSales =
    salesPage.can && salesOrders.can && showField('salesOpen');
  const [view, setView] = useState<'summary' | 'companies' | 'sales'>(
    'summary',
  );
  const [returnScope, setReturnScope] = useState<string | null>(null);
  const { identity } = useReadIdentity();
  const current = useCurrentCompany();
  const projects = current?.projects ?? [];
  const canOpenShifts = useCan({
    resource: { type: 'page', id: 'production-shift-reports' },
    action: 'access',
  });

  const todayStr = businessDate();
  const yesterdayStr = shiftDate(todayStr, -1);
  const [date, setDate] = useState(() => todayStr);
  const overview = useQuery<{ data: OperationsOverview }>({
    retry: false,
    placeholderData: undefined,
    queryKey: ['operations-overview', subjectId, date, identity],
    queryFn: ({ signal }) =>
      api.request<{ data: OperationsOverview }>({
        path: 'operations/overview',
        query: {
          ...(subjectId ? { subjectId } : { scope: 'projects' }),
          date,
        },
        signal,
      }),
  });
  const companies = useQuery({
    retry: false,
    enabled: view === 'companies',
    placeholderData: undefined,
    queryKey: ['operations-company-overview', date, identity],
    queryFn: ({ signal }) =>
      api.request<{ data: OperationsCompanyOverview }>({
        path: 'operations/company-overview',
        query: { date },
        signal,
      }),
  });
  const busy = overview.isFetching || companies.isFetching;
  const truncated =
    view === 'summary'
      ? Boolean(overview.data?.data.notes.truncated?.length)
      : (companies.data?.data.items ?? []).some((item) =>
          Boolean(item.notes.truncated?.length),
        );
  const scoped =
    view === 'summary'
      ? overview.data
        ? hasHiddenSource(overview.data.data)
        : false
      : (companies.data?.data.items ?? []).some(hasHiddenSource);
  const hasLoadedView =
    view === 'summary' ? Boolean(overview.data) : Boolean(companies.data);
  const queryClient = useQueryClient();
  const refresh = () => {
    void overview.refetch();
    void queryClient.invalidateQueries({ queryKey: ['product-board'] });
    void queryClient.invalidateQueries({
      queryKey: ['moduleDashboard', 'sales'],
    });
    void queryClient.invalidateQueries({ queryKey: ['slag-trends'] });
    if (view === 'companies') void companies.refetch();
  };
  const switchProject = (id: string) => {
    const next = new URLSearchParams();
    if (id) next.set('subjectId', id);
    setParams(next, { replace: true });
  };
  const selectCompany = (id: string) => {
    setReturnScope(subjectId);
    switchProject(id);
    setView('summary');
  };
  const rows =
    view === 'companies'
      ? projectRows(companies.data?.data, subjectId)
      : view === 'summary' && overview.data
        ? [overview.data.data]
        : [];
  const metrics: BannerMetric[] = [];
  const sum = (fn: (row: OperationsOverview) => number) =>
    rows.reduce((n, row) => n + fn(row), 0);
  const format = (v: number) => displayNumber(v, i18n.language);
  const label = (key: string) =>
    rows.length > 1
      ? t('operations.companiesTotal') + ' · ' + t('operations.' + key)
      : t('operations.' + key);
  if (rows.some((r) => r.production) && showField('processed')) {
    const reports = sum((r) => r.production?.reports ?? 0);
    metrics.push(
      {
        label: label('processed'),
        value: reports ? (
          <>
            {format(sum((r) => Number(r.production?.processed ?? 0)))}{' '}
            <small>{t('operations.unitTon')}</small>
          </>
        ) : (
          t('handoff.noReport')
        ),
        to: canOpenShifts.can
          ? withSubject('/functions/production/shift-reports', subjectId)
          : undefined,
      },
      { label: t('operations.reports'), value: format(reports) },
    );
  }
  if (rows.length && showField('issueOpen')) {
    const open = sum((r) => r.issues.open);
    const overdue = sum((r) => r.issues.overdue);
    metrics.push(
      {
        label:
          rows.length > 1 ? label('issueOpen') : t('operations.pendingIssues'),
        value: format(open),
        attention: open > 0,
      },
      {
        label: t('operations.lateIssues'),
        value: format(overdue),
        attention: overdue > 0,
      },
    );
  }
  const scope = subjectId
    ? current?.name || current?.code || overview.data?.data.subjectName
    : t('operations.allProjects');
  return (
    <PageContainer
      className='performance-board space-y-4'
      data-operations-dashboard=''
    >
      <DashboardBanner
        title={t('operations.overview')}
        scope={[
          scope,
          view === 'sales' ? t('dashboard.sales.projects.operations') : date,
        ]
          .filter(Boolean)
          .join(' · ')}
        metrics={metrics}
        actions={
          <Button
            type='button'
            variant='outline'
            disabled={busy}
            onClick={refresh}
          >
            <RefreshCw
              aria-hidden
              className={cn('size-4', busy && 'animate-spin')}
            />
            {t('operations.refresh')}
          </Button>
        }
      />
      <Tabs
        className='gap-4'
        value={view}
        onValueChange={(value) => {
          setReturnScope(null);
          setView(
            value === 'sales'
              ? 'sales'
              : value === 'companies'
                ? 'companies'
                : 'summary',
          );
        }}
      >
        <div className='board-controls flex flex-wrap items-center justify-between gap-3'>
          <div className='flex min-w-0 flex-wrap items-center gap-2'>
            {projects.length > 0 && (
              <label className='board-project inline-flex max-w-full items-center gap-2 text-sm font-medium'>
                <Building2 className='size-4 shrink-0 text-muted-foreground' />
                <span className='shrink-0'>
                  {t('operations.board.company')}
                </span>
                <select
                  className={cn(
                    nativeSelectClass,
                    'w-auto max-w-64 bg-card font-medium',
                  )}
                  aria-label={t('operations.board.company')}
                  value={subjectId}
                  onChange={(e) => {
                    setReturnScope(null);
                    switchProject(e.target.value);
                  }}
                >
                  {projects.length > 1 && (
                    <option value=''>{t('operations.allProjects')}</option>
                  )}
                  {projects.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name || c.code}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {view !== 'sales' && (
              <>
                <div className='w-full sm:w-40'>
                  <DatePicker
                    value={date}
                    label={t('operations.date')}
                    onChange={(next) => {
                      if (next) setDate(next);
                    }}
                  />
                </div>
                <div className='inline-flex items-center gap-1'>
                  <Button
                    type='button'
                    size='sm'
                    variant={date === yesterdayStr ? 'secondary' : 'outline'}
                    aria-pressed={date === yesterdayStr}
                    onClick={() => setDate(yesterdayStr)}
                  >
                    {t('operations.yesterday')}
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    variant={date === todayStr ? 'secondary' : 'outline'}
                    aria-pressed={date === todayStr}
                    onClick={() => setDate(todayStr)}
                  >
                    {t('operations.today')}
                  </Button>
                </div>
              </>
            )}
          </div>
          <TabsList
            className='w-full sm:w-fit'
            aria-label={t('operations.viewLabel')}
          >
            <TabsTrigger value='summary'>
              <PanelsTopLeft aria-hidden />
              {t('operations.viewSummary')}
            </TabsTrigger>
            <TabsTrigger value='companies'>
              <LayoutGrid aria-hidden />
              {t('operations.viewCompanies')}
            </TabsTrigger>
            {canCompareSales && (
              <TabsTrigger value='sales'>
                <ChartNoAxesCombined aria-hidden />
                {t('dashboard.sales.projects.operations')}
              </TabsTrigger>
            )}
          </TabsList>
        </div>

        {canCompareSales && (
          <TabsContent value='sales'>
            {view === 'sales' && (
              <SalesProjectCards
                key={subjectId}
                subjectId={subjectId}
                compact
              />
            )}
          </TabsContent>
        )}
        <TabsContent value='summary' className='space-y-4'>
          {returnScope !== null && overview.data?.data.subjectName ? (
            <div className='flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3.5 py-2 text-sm'>
              <div className='flex items-center gap-2 font-medium'>
                <Building2 aria-hidden className='size-4 text-primary' />
                <span>
                  {t('operations.viewingCompany', {
                    name: overview.data.data.subjectName,
                  })}
                </span>
              </div>
              <Button
                type='button'
                size='sm'
                variant='outline'
                onClick={() => {
                  switchProject(returnScope);
                  setReturnScope(null);
                  setView('companies');
                }}
              >
                <ArrowLeft aria-hidden className='size-3.5' />
                {t('operations.backToCompanies')}
              </Button>
            </div>
          ) : null}
          {overview.isError ? (
            <ErrorNotice
              error={overview.error}
              onRetry={() => void overview.refetch()}
            />
          ) : null}
          {overview.isPending ? (
            <SummarySkeleton />
          ) : overview.data ? (
            <>
              <ProductBoard key={subjectId} subjectId={subjectId} date={date} />
              <SummaryView data={overview.data.data} showField={showField} />
            </>
          ) : null}
        </TabsContent>

        <TabsContent value='companies' className='space-y-4'>
          {companies.isError ? (
            <ErrorNotice
              error={companies.error}
              onRetry={() => void companies.refetch()}
            />
          ) : (
            <CompanyComparison
              date={date}
              subjectId={subjectId}
              data={companies.data?.data}
              loading={companies.isPending}
              onSelect={selectCompany}
              showField={showField}
            />
          )}
        </TabsContent>
      </Tabs>
      {view !== 'sales' && (hasLoadedView || truncated) ? (
        <DataNote truncated={truncated} scoped={scoped} />
      ) : null}
    </PageContainer>
  );
}
