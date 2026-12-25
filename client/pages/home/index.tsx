import { useState, type FormEvent } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient, useSubmission, useToaster } from '@nocobase/app-client';
import { useAuthentication } from '@nocobase/app-plugin-authentication/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  Boxes,
  ChartNoAxesCombined,
  ArrowRightLeft,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Coins,
  FileCheck2,
  RefreshCw,
  PackageSearch,
  Scale,
  Settings,
  ShieldAlert,
  ShoppingCart,
  Tags,
  Truck,
  UsersRound,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useMobileWorkspace } from '../../hooks/use-mobile-workspace.js';
import { MobileWorkbench } from './mobile-workbench.js';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '#components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import { nativeSelectClass } from '#components/native-controls';
import { StatusBadge } from '#components/status-badge';
import { ExecutivePulseStrip } from '#components/executive-pulse-strip';
import {
  DashboardMetric,
  DashboardMetricGrid,
  useDashboardCount,
} from '#components/module-dashboard/index';
import { businessDate } from '#lib/business-date';
import { refreshApprovals } from '#lib/approval-refresh';
import { useAccountCompanyId } from '../../company/use-account-company.js';
import { reviewChecks } from '#lib/approval-access';
import { accessKey, useModuleAccess } from '../../hooks/use-module-access.js';
import {
  homeChecks,
  homeModules,
  type AccessCheck,
} from '../../modules/catalog.js';

type ShortcutItem = {
  id: string;
  labelKey: string;
  to: string;
  icon: LucideIcon;
  check: AccessCheck;
};

const page = (id: string): AccessCheck => ({
  type: 'page',
  id,
  action: 'access',
});

const dailyShortcuts: readonly ShortcutItem[] = [
  {
    id: 'operationsOverview',
    labelKey: 'erp.shortcut.operationsOverview',
    to: '/functions/operations/overview',
    icon: ChartNoAxesCombined,
    check: page('operations-overview'),
  },
  {
    id: 'issues',
    labelKey: 'handoff.issues',
    to: '/functions/operations/issues',
    icon: ShieldAlert,
    check: page('operations-issues'),
  },
  {
    id: 'financeOverview',
    labelKey: 'erp.shortcut.financeOverview',
    to: '/functions/finance',
    icon: Coins,
    check: page('finance-overview'),
  },
  {
    id: 'salesReceivables',
    labelKey: 'erp.shortcut.salesReceivables',
    to: '/functions/sales/receivables',
    icon: Coins,
    check: page('sales-receivables'),
  },
  {
    id: 'weighbills',
    labelKey: 'erp.shortcut.weighbills',
    to: '/functions/production/weighbills',
    icon: Scale,
    check: page('production-weighbills'),
  },
  {
    id: 'shiftEntry',
    labelKey: 'erp.shortcut.shiftEntry',
    to: '/functions/production/report',
    icon: ClipboardCheck,
    check: page('production-report'),
  },
  {
    id: 'shiftReview',
    labelKey: 'erp.shortcut.shiftReview',
    to: '/functions/production/shift-reports',
    icon: ClipboardList,
    check: page('production-shift-reports'),
  },
  {
    id: 'inbounds',
    labelKey: 'erp.shortcut.inbounds',
    to: '/functions/warehouse/inbounds',
    icon: ArrowDownToLine,
    check: page('warehouse-inbounds'),
  },
  {
    id: 'outbounds',
    labelKey: 'erp.shortcut.outbounds',
    to: '/functions/warehouse/outbounds',
    icon: ArrowUpFromLine,
    check: page('warehouse-outbounds'),
  },
  {
    id: 'inventory',
    labelKey: 'erp.shortcut.inventory',
    to: '/functions/warehouse/inventory',
    icon: Boxes,
    check: page('warehouse-inventory'),
  },
  {
    id: 'counts',
    labelKey: 'handoff.counts',
    to: '/functions/warehouse/counts',
    icon: Boxes,
    check: page('warehouse-counts'),
  },
  {
    id: 'purchaseRequests',
    labelKey: 'erp.shortcut.purchaseRequests',
    to: '/functions/procurement/requests',
    icon: ShoppingCart,
    check: page('procurement-requests'),
  },
  {
    id: 'purchaseOrders',
    labelKey: 'erp.shortcut.purchaseOrders',
    to: '/functions/procurement/orders',
    icon: ClipboardList,
    check: page('procurement-orders'),
  },
  {
    id: 'requisitions',
    labelKey: 'erp.shortcut.requisitions',
    to: '/functions/requisitions/requests',
    icon: Tags,
    check: page('requisitions-requests'),
  },
  {
    id: 'priceLists',
    labelKey: 'erp.shortcut.priceLists',
    to: '/functions/sales/prices',
    icon: Tags,
    check: page('sales-price-lists'),
  },
  {
    id: 'salesOrders',
    labelKey: 'erp.shortcut.salesOrders',
    to: '/functions/sales/orders',
    icon: Truck,
    check: page('sales-orders'),
  },
  {
    id: 'hseHazards',
    labelKey: 'erp.shortcut.hseHazards',
    to: '/functions/hse/hazards',
    icon: ShieldAlert,
    check: page('hse-hazards'),
  },
  {
    id: 'inspections',
    labelKey: 'handoff.inspections',
    to: '/functions/hse/inspections',
    icon: ShieldAlert,
    check: page('hse-inspections'),
  },
  {
    id: 'permits',
    labelKey: 'handoff.permits',
    to: '/functions/hse/work-permits',
    icon: ShieldAlert,
    check: page('hse-work-permits'),
  },
  {
    id: 'certificates',
    labelKey: 'handoff.certificates',
    to: '/functions/hse/certificates',
    icon: ShieldAlert,
    check: page('hse-certificates'),
  },
  {
    id: 'equipment',
    labelKey: 'erp.shortcut.equipment',
    to: '/functions/production/equipment',
    icon: Wrench,
    check: page('production-equipment'),
  },
  {
    id: 'assets',
    labelKey: 'erp.shortcut.assets',
    to: '/functions/assets',
    icon: Boxes,
    check: page('people-assets'),
  },
  {
    id: 'personnelChanges',
    labelKey: 'erp.shortcut.personnelChanges',
    to: '/functions/personnel/changes',
    icon: UsersRound,
    check: page('people-changes'),
  },
  {
    id: 'evaluate',
    labelKey: 'handoff.evaluate',
    to: '/human-resources/evaluations',
    icon: UsersRound,
    check: page('people-evaluations'),
  },
  {
    id: 'plan',
    labelKey: 'handoff.plan',
    to: '/human-resources/workforcePlans',
    icon: UsersRound,
    check: page('people-workforcePlans'),
  },
  {
    id: 'people',
    labelKey: 'handoff.people',
    to: '/functions/personnel/employees',
    icon: UsersRound,
    check: page('people-employees'),
  },
  {
    id: 'requests',
    labelKey: 'handoff.requests',
    to: '/functions/warehouse/materials/requests',
    icon: PackageSearch,
    check: page('warehouse-material-requests'),
  },
  {
    id: 'materials',
    labelKey: 'erp.shortcut.materials',
    to: '/functions/warehouse/materials',
    icon: PackageSearch,
    check: page('warehouse-materials'),
  },
  {
    id: 'transfers',
    labelKey: 'enterprise.inbox.domain.transfer',
    to: '/functions/warehouse/transfers',
    icon: ArrowRightLeft,
    check: page('warehouse-transfers'),
  },
  {
    id: 'corrective',
    labelKey: 'enterprise.mobileNav.tasks.hse-actions',
    to: '/functions/hse/actions',
    icon: ClipboardCheck,
    check: page('hse-actions'),
  },
  {
    id: 'suppliers',
    labelKey: 'procurement.suppliers',
    to: '/functions/procurement/suppliers',
    icon: UsersRound,
    check: page('procurement-suppliers'),
  },
  {
    id: 'customers',
    labelKey: 'customers.customers',
    to: '/functions/sales/customers',
    icon: UsersRound,
    check: page('sales-customers'),
  },
  {
    id: 'overtime',
    labelKey: 'enterprise.inbox.domain.overtime',
    to: '/functions/production/overtime',
    icon: Clock,
    check: page('production-overtime'),
  },
  {
    id: 'downtime',
    labelKey: 'erp.shortcut.downtime',
    to: '/functions/production/downtime',
    icon: Clock,
    check: page('production-downtime'),
  },
  {
    id: 'history',
    labelKey: 'handoff.history',
    to: '/organization/history',
    icon: Settings,
    check: page('organization-history'),
  },
  {
    id: 'positionPermissions',
    labelKey: 'erp.shortcut.positionPermissions',
    to: '/organization/position-permissions',
    icon: Settings,
    check: page('position-permissions'),
  },
];

const composite = (id: string, action: string): AccessCheck => ({
  type: 'composite',
  id,
  action,
});

const settingsCheck = (id: string, action: string): AccessCheck => ({
  type: 'settings',
  id,
  action,
});

const allHomeChecks: readonly AccessCheck[] = [
  ...homeChecks,
  ...dailyShortcuts.map((s) => s.check),
  ...reviewChecks,
  page('production-maintenance-plans'),
  settingsCheck('users', 'read'),
  settingsCheck('authorization.permission-sets', 'read'),
  settingsCheck('production', 'report'),
  settingsCheck('production', 'manage'),
  settingsCheck('hse', 'manage'),
  settingsCheck('operations', 'manage'),
  composite('warehouse.documents', 'read'),
  composite('warehouse.documents', 'create'),
  composite('warehouse.inventory', 'read'),
  composite('warehouse.counts', 'read'),
  composite('procurement.requests', 'read'),
  composite('procurement.requests', 'readAll'),
  composite('procurement.orders', 'read'),
  composite('procurement.orders', 'create'),
  composite('sales.orders', 'read'),
  composite('sales.orders', 'create'),
  composite('people.employees', 'read'),
  composite('people.changes', 'read'),
  composite('people.employments', 'read'),
  composite('materials.requests', 'review'),
];

// A multi-role account keeps every authorized page. Only the first row changes.
function dailyFocus(has: (check: AccessCheck) => boolean) {
  if (has(page('operations-overview')))
    return [
      'operationsOverview',
      'issues',
      'shiftReview',
      'financeOverview',
      'salesReceivables',
      'hseHazards',
    ];
  if (has(composite('warehouse.documents', 'create')))
    return [
      'inbounds',
      'outbounds',
      'inventory',
      'transfers',
      'counts',
      'weighbills',
    ];
  if (has(composite('sales.orders', 'create')))
    return [
      'salesOrders',
      'customers',
      'priceLists',
      'salesReceivables',
      'inventory',
    ];
  if (has(composite('procurement.orders', 'create')))
    return [
      'purchaseOrders',
      'purchaseRequests',
      'suppliers',
      'requests',
      'materials',
    ];
  if (
    has(page('production-equipment')) &&
    has(settingsCheck('production', 'approve'))
  )
    return [
      'shiftReview',
      'equipment',
      'downtime',
      'shiftEntry',
      'overtime',
      'financeOverview',
      'purchaseRequests',
      'requisitions',
    ];
  if (has(page('production-report')))
    return [
      'shiftEntry',
      'requisitions',
      'purchaseRequests',
      'hseHazards',
      'overtime',
      'weighbills',
    ];
  if (has(page('finance-overview')))
    return ['financeOverview', 'salesReceivables', 'weighbills'];
  if (has(page('position-permissions')))
    return ['positionPermissions', 'history'];
  if (has(page('people-overview')))
    return ['plan', 'evaluate', 'people', 'personnelChanges', 'history'];
  if (has(page('people-changes')))
    return ['personnelChanges', 'people', 'plan'];
  if (has(settingsCheck('hse', 'manage')))
    return [
      'hseHazards',
      'corrective',
      'inspections',
      'permits',
      'certificates',
    ];
  if (has(page('warehouse-material-requests')))
    return [
      'requests',
      'materials',
      'purchaseRequests',
      'suppliers',
      'customers',
    ];
  return [];
}

function formatCny(amount: number | undefined | null, language: string) {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '—';
  return `¥${Math.round(amount).toLocaleString(language)}`;
}

function FinanceRolePulse() {
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const today = businessDate();
  const monthStart = `${today.slice(0, 7)}-01`;
  const query = useQuery({
    retry: false,
    staleTime: 60_000,
    queryKey: ['home-role-pulse-finance', monthStart, today],
    queryFn: ({ signal }) =>
      api
        .request<{
          data?: {
            totalRevenue?: number;
            salesReceivableOutstanding?: number;
            payableOutstanding?: number;
            pendingPricing?: number;
          };
        }>({
          path: 'finance/summary',
          query: { dateFrom: monthStart, dateTo: today },
          signal,
        })
        .catch(() => null),
  });
  const summary = query.data?.data;
  if (!query.isPending && typeof summary?.totalRevenue !== 'number')
    return null;
  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2'>
        <CardTitle className='text-base'>
          {t('enterprise.rolePulse.financeTitle')}
        </CardTitle>
        <Button
          size='sm'
          variant='outline'
          nativeButton={false}
          render={<Link to='/functions/finance' />}
        >
          {t('dashboard.viewAll')}
          <ArrowRight className='size-3.5' />
        </Button>
      </CardHeader>
      <CardContent>
        <DashboardMetricGrid className='sm:grid-cols-2 lg:grid-cols-4'>
          <DashboardMetric
            label={t('enterprise.rolePulse.financeRevenue')}
            value={formatCny(summary?.totalRevenue, i18n.language)}
            icon={Coins}
            to='/functions/finance'
            isLoading={query.isPending}
          />
          <DashboardMetric
            label={t('enterprise.rolePulse.financeReceivable')}
            value={formatCny(
              summary?.salesReceivableOutstanding,
              i18n.language,
            )}
            icon={Coins}
            to='/functions/sales/receivables'
            isLoading={query.isPending}
          />
          <DashboardMetric
            label={t('enterprise.rolePulse.financePayable')}
            value={formatCny(summary?.payableOutstanding, i18n.language)}
            icon={Coins}
            to='/functions/finance'
            isLoading={query.isPending}
          />
          <DashboardMetric
            label={t('enterprise.rolePulse.financePendingPricing')}
            value={summary?.pendingPricing ?? 0}
            icon={Scale}
            to='/functions/production/weighbills'
            isLoading={query.isPending}
          />
        </DashboardMetricGrid>
      </CardContent>
    </Card>
  );
}

function WarehouseRolePulse({
  canDocs,
  canInventory,
  canCounts,
}: {
  canDocs: boolean;
  canInventory: boolean;
  canCounts: boolean;
}) {
  const { t } = useTranslation();
  const { companyId, isPending: companyPending } = useAccountCompanyId(true);
  const ready = Boolean(companyId);
  const withCompany = (path: string) =>
    companyId
      ? `${path}${path.includes('?') ? '&' : '?'}subjectId=${encodeURIComponent(companyId)}`
      : path;
  const approvedIn = useDashboardCount(
    'home-warehouse',
    'approvedIn',
    'warehouse/documents',
    {
      subjectId: companyId ?? '',
      direction: 'inbound',
      status: 'approved',
      projection: 'links',
    },
    ready && canDocs,
  );
  const approvedOut = useDashboardCount(
    'home-warehouse',
    'approvedOut',
    'warehouse/documents',
    {
      subjectId: companyId ?? '',
      direction: 'outbound',
      status: 'approved',
      projection: 'links',
    },
    ready && canDocs,
  );
  const inventory = useDashboardCount(
    'home-warehouse',
    'inventory',
    'warehouse/inventory',
    { subjectId: companyId ?? '' },
    ready && canInventory,
  );
  const counting = useDashboardCount(
    'home-warehouse',
    'counting',
    'warehouse/counts',
    { subjectId: companyId ?? '', status: 'counting', projection: 'links' },
    ready && canCounts,
  );
  if (
    (!companyPending && !companyId) ||
    (!canDocs && !canInventory && !canCounts)
  )
    return null;
  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2'>
        <CardTitle className='text-base'>
          {t('enterprise.rolePulse.warehouseTitle')}
        </CardTitle>
        <Button
          size='sm'
          variant='outline'
          nativeButton={false}
          render={<Link to={withCompany('/functions/warehouse/overview')} />}
        >
          {t('dashboard.viewAll')}
          <ArrowRight className='size-3.5' />
        </Button>
      </CardHeader>
      <CardContent>
        <DashboardMetricGrid className='sm:grid-cols-2 lg:grid-cols-4'>
          {canDocs ? (
            <>
              <DashboardMetric
                label={t('enterprise.rolePulse.warehousePendingIn')}
                value={approvedIn.data}
                icon={ArrowDownToLine}
                to={withCompany(
                  '/functions/warehouse/inbounds?status=approved',
                )}
                isLoading={companyPending || approvedIn.isPending}
              />
              <DashboardMetric
                label={t('enterprise.rolePulse.warehousePendingOut')}
                value={approvedOut.data}
                icon={ArrowUpFromLine}
                to={withCompany(
                  '/functions/warehouse/outbounds?status=approved',
                )}
                isLoading={companyPending || approvedOut.isPending}
              />
            </>
          ) : null}
          {canInventory ? (
            <DashboardMetric
              label={t('enterprise.rolePulse.warehouseInventory')}
              value={inventory.data}
              icon={Boxes}
              to={withCompany('/functions/warehouse/inventory')}
              isLoading={companyPending || inventory.isPending}
            />
          ) : null}
          {canCounts ? (
            <DashboardMetric
              label={t('enterprise.rolePulse.warehouseCounting')}
              value={counting.data}
              icon={Boxes}
              to={withCompany('/functions/warehouse/counts?status=counting')}
              isLoading={companyPending || counting.isPending}
            />
          ) : null}
        </DashboardMetricGrid>
      </CardContent>
    </Card>
  );
}

function ProcurementRolePulse({
  canPr,
  canPrReadAll,
  canPo,
}: {
  canPr: boolean;
  canPrReadAll: boolean;
  canPo: boolean;
}) {
  const { t } = useTranslation();
  const { companyId, isPending: companyPending } = useAccountCompanyId(true);
  const prScope: Record<string, string> = companyId
    ? { subjectId: companyId }
    : {};
  const prEnabled = canPr && (Boolean(companyId) || canPrReadAll);
  const withCompany = (path: string) =>
    companyId
      ? `${path}${path.includes('?') ? '&' : '?'}subjectId=${encodeURIComponent(companyId)}`
      : path;
  const pendingPr = useDashboardCount(
    'home-procurement',
    'pendingPr',
    'procurement/requests',
    { ...prScope, status: 'pending' },
    prEnabled,
  );
  const approvedPr = useDashboardCount(
    'home-procurement',
    'approvedPr',
    'procurement/requests',
    { ...prScope, status: 'approved' },
    prEnabled,
  );
  const orders = useDashboardCount(
    'home-procurement',
    'orders',
    'procurement/orders',
    { subjectId: companyId ?? '', projection: 'links' },
    Boolean(companyId) && canPo,
  );
  if (!companyPending && !prEnabled && !(Boolean(companyId) && canPo))
    return null;
  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2'>
        <CardTitle className='text-base'>
          {t('enterprise.rolePulse.procurementTitle')}
        </CardTitle>
        <Button
          size='sm'
          variant='outline'
          nativeButton={false}
          render={<Link to={withCompany('/functions/procurement/requests')} />}
        >
          {t('dashboard.viewAll')}
          <ArrowRight className='size-3.5' />
        </Button>
      </CardHeader>
      <CardContent>
        <DashboardMetricGrid className='sm:grid-cols-3'>
          {canPr ? (
            <>
              <DashboardMetric
                label={t('enterprise.rolePulse.procurementPendingPr')}
                value={pendingPr.data}
                icon={ShoppingCart}
                to={withCompany(
                  '/functions/procurement/requests?status=pending',
                )}
                isLoading={companyPending || pendingPr.isPending}
              />
              <DashboardMetric
                label={t('enterprise.rolePulse.procurementApprovedPr')}
                value={approvedPr.data}
                icon={ShoppingCart}
                to={withCompany(
                  '/functions/procurement/requests?status=approved',
                )}
                isLoading={companyPending || approvedPr.isPending}
              />
            </>
          ) : null}
          {canPo && companyId ? (
            <DashboardMetric
              label={t('enterprise.rolePulse.procurementOrders')}
              value={orders.data}
              icon={ClipboardList}
              to={withCompany('/functions/procurement/orders')}
              isLoading={orders.isPending}
            />
          ) : null}
        </DashboardMetricGrid>
      </CardContent>
    </Card>
  );
}

function SalesRolePulse({ canReceivables }: { canReceivables: boolean }) {
  const { t } = useTranslation();
  const { companyId, isPending: companyPending } = useAccountCompanyId(true);
  const ready = Boolean(companyId);
  const withCompany = (path: string) =>
    companyId
      ? `${path}${path.includes('?') ? '&' : '?'}subjectId=${encodeURIComponent(companyId)}`
      : path;
  const totalOrders = useDashboardCount(
    'home-sales',
    'orders',
    'sales/orders',
    { subjectId: companyId ?? '', projection: 'links' },
    ready,
  );
  const pendingOrders = useDashboardCount(
    'home-sales',
    'pendingOrders',
    'sales/orders',
    { subjectId: companyId ?? '', status: 'pending', projection: 'links' },
    ready,
  );
  const openReceivables = useDashboardCount(
    'home-sales',
    'openReceivables',
    'sales/receivables',
    { subjectId: companyId ?? '', status: 'open' },
    ready && canReceivables,
  );
  if (!companyPending && !companyId) return null;
  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2'>
        <CardTitle className='text-base'>
          {t('enterprise.rolePulse.salesTitle')}
        </CardTitle>
        <Button
          size='sm'
          variant='outline'
          nativeButton={false}
          render={<Link to={withCompany('/functions/sales/orders')} />}
        >
          {t('dashboard.viewAll')}
          <ArrowRight className='size-3.5' />
        </Button>
      </CardHeader>
      <CardContent>
        <DashboardMetricGrid className='sm:grid-cols-3'>
          <DashboardMetric
            label={t('enterprise.rolePulse.salesOrders')}
            value={totalOrders.data}
            icon={Truck}
            to={withCompany('/functions/sales/orders')}
            isLoading={companyPending || totalOrders.isPending}
          />
          <DashboardMetric
            label={t('enterprise.rolePulse.salesPendingOrders')}
            value={pendingOrders.data}
            icon={Truck}
            to={withCompany('/functions/sales/orders?status=pending')}
            isLoading={companyPending || pendingOrders.isPending}
          />
          {canReceivables ? (
            <DashboardMetric
              label={t('enterprise.rolePulse.salesOpenReceivables')}
              value={openReceivables.data}
              icon={Coins}
              to={withCompany('/functions/sales/receivables?status=open')}
              isLoading={companyPending || openReceivables.isPending}
            />
          ) : null}
        </DashboardMetricGrid>
      </CardContent>
    </Card>
  );
}

function HrRolePulse({
  canChanges,
  canEmployments,
}: {
  canChanges: boolean;
  canEmployments: boolean;
}) {
  const { t } = useTranslation();
  const activeEmployees = useDashboardCount(
    'home-hr',
    'activeEmployees',
    'people/employees',
    canEmployments ? { period: 'working' } : { status: 'active' },
    true,
  );
  const pendingChanges = useDashboardCount(
    'home-hr',
    'pendingChanges',
    'people/changes',
    { status: 'pending' },
    canChanges,
  );
  const expiringContracts = useDashboardCount(
    'home-hr',
    'expiringContracts',
    'people/contract-expiries',
    { days: 90 },
    canEmployments,
  );
  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2'>
        <CardTitle className='text-base'>
          {t('enterprise.rolePulse.hrTitle')}
        </CardTitle>
        <Button
          size='sm'
          variant='outline'
          nativeButton={false}
          render={<Link to='/functions/personnel/employees' />}
        >
          {t('dashboard.viewAll')}
          <ArrowRight className='size-3.5' />
        </Button>
      </CardHeader>
      <CardContent>
        <DashboardMetricGrid className='sm:grid-cols-3'>
          <DashboardMetric
            label={t('enterprise.rolePulse.hrActiveEmployees')}
            value={activeEmployees.data}
            icon={UsersRound}
            to='/functions/personnel/employees'
            isLoading={activeEmployees.isPending}
          />
          {canChanges ? (
            <DashboardMetric
              label={t('enterprise.rolePulse.hrPendingChanges')}
              value={pendingChanges.data}
              icon={ClipboardList}
              to='/functions/personnel/changes?status=pending'
              isLoading={pendingChanges.isPending}
            />
          ) : null}
          {canEmployments ? (
            <DashboardMetric
              label={t('enterprise.rolePulse.hrExpiringContracts')}
              value={expiringContracts.data}
              icon={Clock}
              to='/functions/personnel/employments?period=expiring'
              isLoading={expiringContracts.isPending}
            />
          ) : null}
        </DashboardMetricGrid>
      </CardContent>
    </Card>
  );
}

function ShiftLeadRolePulse({
  canEquipment,
  canMaintenancePlans,
}: {
  canEquipment: boolean;
  canMaintenancePlans: boolean;
}) {
  const { t } = useTranslation();
  const api = useApiClient();
  const contextQuery = useQuery({
    retry: false,
    staleTime: 60_000,
    queryKey: ['production-report-context'],
    queryFn: ({ signal }) =>
      api
        .request<{
          data?: {
            businessDate?: string;
            reportDate?: string;
            shift?: 'day' | 'night';
            identity?: {
              defaultUnitId?: string | null;
              units?: { id: string; name: string }[];
            };
          };
        }>({
          path: 'production/report-context',
          signal,
        })
        .catch(() => null),
  });
  const ctx = contextQuery.data?.data;
  const reportDate = ctx?.reportDate || ctx?.businessDate || '';
  const shift = ctx?.shift === 'night' ? 'night' : 'day';
  const units = ctx?.identity?.units ?? [];
  const defaultUnit =
    units.find((unit) => unit.id === ctx?.identity?.defaultUnitId) ??
    units[0] ??
    null;

  const defaultUnitId = defaultUnit?.id ?? '';

  const reportQuery = useQuery({
    retry: false,
    staleTime: 30_000,
    enabled: Boolean(defaultUnitId && reportDate),
    queryKey: ['home-shift-report-status', defaultUnitId, reportDate, shift],
    queryFn: ({ signal }) =>
      api
        .request<{
          data?: {
            report?: { status?: string } | null;
          };
        }>({
          path: 'production/report',
          query: {
            unitId: defaultUnitId,
            reportDate,
            shift,
          },
          signal,
        })
        .catch(() => null),
  });
  if (!contextQuery.isPending && !reportDate) return null;
  const status = reportQuery.data?.data?.report?.status ?? null;
  const statusLabel =
    status === 'confirmed'
      ? t('enterprise.rolePulse.shiftStatusConfirmed')
      : status === 'draft'
        ? t('enterprise.rolePulse.shiftStatusDraft')
        : status === 'void'
          ? t('enterprise.rolePulse.shiftStatusVoid')
          : t('enterprise.rolePulse.shiftStatusEmpty');
  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2'>
        <CardTitle className='text-base'>
          {t('enterprise.rolePulse.shiftLeadTitle')}
        </CardTitle>
        <Button
          size='sm'
          variant='outline'
          nativeButton={false}
          render={<Link to='/functions/production/report' />}
        >
          {t('erp.shortcut.shiftEntry')}
          <ArrowRight className='size-3.5' />
        </Button>
      </CardHeader>
      <CardContent>
        <DashboardMetricGrid className='sm:grid-cols-2 lg:grid-cols-4'>
          <DashboardMetric
            label={t('enterprise.rolePulse.shiftCurrent')}
            value={
              reportDate
                ? `${reportDate} · ${t(shift === 'night' ? 'enterprise.rolePulse.shiftNight' : 'enterprise.rolePulse.shiftDay')}`
                : '—'
            }
            hint={defaultUnit?.name}
            icon={Clock}
            to='/functions/production/report'
            isLoading={contextQuery.isPending}
          />
          <DashboardMetric
            label={t('enterprise.rolePulse.shiftReportStatus')}
            value={statusLabel}
            icon={ClipboardCheck}
            to='/functions/production/report'
            isLoading={
              contextQuery.isPending ||
              (Boolean(defaultUnit?.id && reportDate) && reportQuery.isPending)
            }
          />
          {canEquipment ? (
            <DashboardMetric
              label={t('enterprise.rolePulse.shiftEquipmentLink')}
              value={t('enterprise.rolePulse.shiftEquipmentLink')}
              hint={t('enterprise.rolePulse.shiftEquipmentHint')}
              icon={Wrench}
              to='/functions/production/equipment'
            />
          ) : null}
          {canMaintenancePlans ? (
            <DashboardMetric
              label={t('enterprise.rolePulse.shiftMaintenancePlansLink')}
              value={t('enterprise.rolePulse.shiftMaintenancePlansLink')}
              hint={t('enterprise.rolePulse.shiftMaintenancePlansHint')}
              icon={ClipboardList}
              to='/functions/production/maintenance-plans'
            />
          ) : null}
        </DashboardMetricGrid>
      </CardContent>
    </Card>
  );
}

function RolePulseStrip({ has }: { has: (check: AccessCheck) => boolean }) {
  if (has(page('finance-overview'))) return <FinanceRolePulse />;
  if (has(page('warehouse-overview')))
    return (
      <WarehouseRolePulse
        canDocs={has(composite('warehouse.documents', 'read'))}
        canInventory={has(composite('warehouse.inventory', 'read'))}
        canCounts={has(composite('warehouse.counts', 'read'))}
      />
    );
  if (has(page('production-report')))
    return (
      <ShiftLeadRolePulse
        canEquipment={has(page('production-equipment'))}
        canMaintenancePlans={has(page('production-maintenance-plans'))}
      />
    );
  if (has(composite('sales.orders', 'read')))
    return <SalesRolePulse canReceivables={has(page('sales-receivables'))} />;
  if (has(composite('procurement.orders', 'read')))
    return (
      <ProcurementRolePulse
        canPr={has(composite('procurement.requests', 'read'))}
        canPrReadAll={has(composite('procurement.requests', 'readAll'))}
        canPo
      />
    );
  if (has(composite('people.employees', 'read')))
    return (
      <HrRolePulse
        canChanges={has(composite('people.changes', 'read'))}
        canEmployments={has(composite('people.employments', 'read'))}
      />
    );
  if (has(composite('procurement.requests', 'read')))
    return (
      <ProcurementRolePulse
        canPr
        canPrReadAll={has(composite('procurement.requests', 'readAll'))}
        canPo={false}
      />
    );
  return null;
}

export default function HomePage() {
  const mobile = useMobileWorkspace();
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const toast = useToaster();
  const { session } = useAuthentication();
  const employeeAccount = session?.user.id;
  const overtimeSubmission = useSubmission({
    scope: `${employeeAccount}:account/ess/overtime`,
  });
  const hazardSubmission = useSubmission({
    scope: `${employeeAccount}:account/ess/hazard`,
  });
  const queryClient = useQueryClient();
  const { allowed, isPending } = useModuleAccess(allHomeChecks);
  const [essOvertimeOpen, setEssOvertimeOpen] = useState(false);
  const [essOtDate, setEssOtDate] = useState(() => businessDate());
  const [essOtHours, setEssOtHours] = useState('2');
  const [essOtType, setEssOtType] = useState<'weekday' | 'weekend' | 'holiday'>(
    'weekday',
  );
  const [essOtComp, setEssOtComp] = useState<'comp_off' | 'pay'>('comp_off');
  const [essOtReason, setEssOtReason] = useState('');

  const [essHazardOpen, setEssHazardOpen] = useState(false);
  const [essHazardLoc, setEssHazardLoc] = useState('');
  const [essHazardLevel, setEssHazardLevel] = useState<'general' | 'major'>(
    'general',
  );
  const [essHazardDesc, setEssHazardDesc] = useState('');
  const has = (check: AccessCheck) => allowed.has(accessKey(check));

  const canReview = reviewChecks.some(has);
  const showOperations = has(page('operations-overview'));
  // Single aggregated query replaces 11+ per-module count requests & includes delegated/transferred tasks
  const unifiedPending = useQuery({
    retry: false,
    staleTime: 20_000,
    enabled: !isPending,
    queryKey: ['unified-approvals-pending'],
    queryFn: ({ signal }) =>
      api.request<{
        data?: {
          total?: number;
          countsByDomain?: Record<string, number>;
        };
      }>({
        path: 'approvals/pending',
        signal,
      }),
  });
  const unifiedPayload =
    unifiedPending.data?.data && !Array.isArray(unifiedPending.data.data)
      ? unifiedPending.data.data
      : null;
  const pendingByDomain = unifiedPayload?.countsByDomain ?? {};
  const unifiedPendingTotal = Number(unifiedPayload?.total ?? 0);

  const canAccessSettings =
    allowed.has(accessKey({ type: 'settings', id: 'users', action: 'read' })) ||
    allowed.has(
      accessKey({
        type: 'settings',
        id: 'authorization.permission-sets',
        action: 'read',
      }),
    );

  const modules = [
    ...homeModules
      .filter((item) => item.path !== null)
      .map((item) => ({
        ...item,
        can:
          item.checks.length > 0 &&
          (item.any
            ? item.checks.some((check) => allowed.has(accessKey(check)))
            : item.checks.every((check) => allowed.has(accessKey(check)))),
      }))
      .filter((item) => item.can),
    ...(canAccessSettings
      ? [
          {
            id: 'settings',
            titleKey: 'erp.settingsTitle',
            descriptionKey: 'erp.settingsDescription',
            icon: Settings,
            path: '/settings',
            checks: [] as readonly AccessCheck[],
            can: true,
          },
        ]
      : []),
  ];

  const profileQuery = useQuery({
    retry: false,
    staleTime: 60_000,
    enabled: !isPending && modules.length === 0,
    queryKey: ['account-profile-summary', employeeAccount],
    queryFn: ({ signal }) =>
      api.request<{
        data?: {
          employee?: {
            code?: string;
            name?: string;
            companyName?: string | null;
            unitName?: string | null;
            positionName?: string | null;
          } | null;
          myAssetsCount?: number;
          myAssets?: {
            id: string;
            code: string;
            name: string;
            category: string;
            location: string;
            status: string;
          }[];
          recentInitiated?: {
            id: string;
            domain: string;
            code: string;
            title: string;
            status: string;
            detailUrl: string;
            createdAt: string;
          }[];
          dingtalkBound?: boolean;
        };
      }>({ path: 'account/profile-summary', signal }),
  });
  const essProfile =
    profileQuery.data?.data && !Array.isArray(profileQuery.data.data)
      ? profileQuery.data.data
      : null;

  const profileFeedback = profileQuery.isPending ? (
    <p role='status'>{t('listFeedback.loading')}</p>
  ) : profileQuery.isError || !essProfile ? (
    <div className='flex flex-wrap items-center gap-3'>
      <p role='alert' className='text-sm'>
        {t('enterprise.ess.profileUnavailable')}
      </p>
      <Button
        variant='outline'
        className='min-h-11'
        disabled={profileQuery.isFetching}
        onClick={() => void profileQuery.refetch()}
      >
        {t('enterprise.mobileNav.retry')}
      </Button>
    </div>
  ) : null;

  // Start a fresh form only on an explicit open. Failed submissions stay
  // editable with the employee's original input.
  const openOvertime = () => {
    if (overtimeSubmission.pending) return setEssOvertimeOpen(true);
    setEssOtDate(businessDate());
    setEssOtHours('2');
    setEssOtType('weekday');
    setEssOtComp('comp_off');
    setEssOtReason('');
    setEssOvertimeOpen(true);
  };
  const openHazard = () => {
    if (hazardSubmission.pending) return setEssHazardOpen(true);
    setEssHazardLoc(essProfile?.employee?.unitName ?? '');
    setEssHazardLevel('general');
    setEssHazardDesc('');
    setEssHazardOpen(true);
  };

  const submitEssOvertime = useMutation({
    retry: false,
    mutationFn: () =>
      overtimeSubmission.run(
        {
          businessDate: essOtDate,
          hours: Number(essOtHours),
          type: essOtType,
          compensation: essOtComp,
          reason: essOtReason.trim(),
        },
        (key, signal, json) =>
          api.request<{ data: { id: string; requestNo: string } }>({
            path: 'account/ess/overtime',
            method: 'POST',
            headers: { 'Idempotency-Key': key },
            signal,
            json,
          }),
      ),
    onSuccess: (res) => {
      if (!res) return;
      toast.show({
        type: 'success',
        title: t('enterprise.ess.overtimeSubmitted', {
          code: res.data?.requestNo ?? '',
        }),
      });
      setEssOvertimeOpen(false);
      refreshApprovals(queryClient);
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: overtimeSubmission.pending
          ? t('enterprise.ess.unconfirmed')
          : err instanceof Error
            ? err.message
            : String(err),
      });
    },
  });

  const submitEssHazard = useMutation({
    retry: false,
    mutationFn: () =>
      hazardSubmission.run(
        {
          location: essHazardLoc.trim(),
          level: essHazardLevel,
          description: essHazardDesc.trim(),
        },
        (key, signal, json) =>
          api.request<{ data: { id: string } }>({
            path: 'account/ess/hazard',
            method: 'POST',
            headers: { 'Idempotency-Key': key },
            signal,
            json,
          }),
      ),
    onSuccess: (res) => {
      if (!res) return;
      toast.show({
        type: 'success',
        title: t('enterprise.ess.hazardSubmitted'),
      });
      setEssHazardOpen(false);
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: hazardSubmission.pending
          ? t('enterprise.ess.unconfirmed')
          : err instanceof Error
            ? err.message
            : String(err),
      });
    },
  });

  const handleEssOvertime = (e: FormEvent) => {
    e.preventDefault();
    if (submitEssOvertime.isPending || essOtReason.trim().length < 2) return;
    submitEssOvertime.mutate();
  };

  const handleEssHazard = (e: FormEvent) => {
    e.preventDefault();
    if (
      submitEssHazard.isPending ||
      essHazardLoc.trim().length < 2 ||
      essHazardDesc.trim().length < 4
    )
      return;
    submitEssHazard.mutate();
  };

  const [expanded, setExpanded] = useState(false);
  const focus = dailyFocus(has);
  const rank = (id: string) => {
    const index = focus.indexOf(id);
    return index < 0 ? focus.length : index;
  };
  const shortcuts = dailyShortcuts
    .filter((item) => has(item.check))
    .sort((a, b) => rank(a.id) - rank(b.id));
  const shortcutLabel = (item: ShortcutItem) => {
    if (
      item.id === 'requests' &&
      !has(composite('materials.requests', 'review'))
    )
      return t('erp.shortcut.materialRequests');
    if (item.id === 'overtime' && has(settingsCheck('production', 'approve')))
      return t('enterprise.mobileNav.tasks.production-overtime');
    if (
      item.id === 'weighbills' &&
      !has(settingsCheck('production', 'report')) &&
      !has(settingsCheck('production', 'manage'))
    )
      return t('enterprise.mobileNav.read.production-weighbills');
    if (
      item.id === 'shiftReview' &&
      !has(settingsCheck('production', 'approve'))
    )
      return t('enterprise.inbox.domain.shift_report');
    if (item.id === 'issues' && !has(settingsCheck('operations', 'manage')))
      return t('enterprise.mobileNav.read.operations-issues');
    return t(item.labelKey);
  };
  const pendingQueues = Object.entries(pendingByDomain)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]);

  const dialogs = (
    <>
      {/* Self-Service Overtime Dialog */}
      <Dialog
        open={essOvertimeOpen}
        onOpenChange={(open) => {
          if (!submitEssOvertime.isPending) setEssOvertimeOpen(open);
        }}
      >
        <DialogContent showCloseButton={!submitEssOvertime.isPending}>
          <DialogHeader>
            <DialogTitle>{t('enterprise.ess.quickOvertime')}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={handleEssOvertime}
            aria-busy={submitEssOvertime.isPending}
          >
            {overtimeSubmission.pending && !submitEssOvertime.isPending && (
              <p role='alert' className='mb-3 text-sm'>
                {t('enterprise.ess.unconfirmed')}
              </p>
            )}
            <fieldset
              disabled={submitEssOvertime.isPending}
              className='min-w-0 space-y-3'
            >
              <div className='grid gap-3 sm:grid-cols-2'>
                <label className='grid gap-1 text-sm'>
                  <span className='text-muted-foreground'>
                    {t('enterprise.ess.overtimeDate')}
                  </span>
                  <Input
                    type='date'
                    value={essOtDate}
                    onChange={(e) => setEssOtDate(e.target.value)}
                    required
                  />
                </label>
                <label className='grid gap-1 text-sm'>
                  <span className='text-muted-foreground'>
                    {t('enterprise.ess.overtimeHours')}
                  </span>
                  <Input
                    type='number'
                    step='0.5'
                    min='0.5'
                    max='16'
                    value={essOtHours}
                    onChange={(e) => setEssOtHours(e.target.value)}
                    required
                  />
                </label>
                <label className='grid gap-1 text-sm'>
                  <span className='text-muted-foreground'>
                    {t('enterprise.ess.overtimeType')}
                  </span>
                  <select
                    value={essOtType}
                    onChange={(e) =>
                      setEssOtType(
                        e.target.value as 'weekday' | 'weekend' | 'holiday',
                      )
                    }
                    className={nativeSelectClass}
                  >
                    <option value='weekday'>
                      {t('enterprise.ess.overtimeWeekday')}
                    </option>
                    <option value='weekend'>
                      {t('enterprise.ess.overtimeWeekend')}
                    </option>
                    <option value='holiday'>
                      {t('enterprise.ess.overtimeHoliday')}
                    </option>
                  </select>
                </label>
                <label className='grid gap-1 text-sm'>
                  <span className='text-muted-foreground'>
                    {t('enterprise.ess.overtimeComp')}
                  </span>
                  <select
                    value={essOtComp}
                    onChange={(e) =>
                      setEssOtComp(e.target.value as 'comp_off' | 'pay')
                    }
                    className={nativeSelectClass}
                  >
                    <option value='comp_off'>
                      {t('enterprise.ess.overtimeCompOff')}
                    </option>
                    <option value='pay'>
                      {t('enterprise.ess.overtimeCompPay')}
                    </option>
                  </select>
                </label>
              </div>
              <label className='grid gap-1 text-sm'>
                <span className='text-muted-foreground'>
                  {t('enterprise.ess.overtimeReason')}
                </span>
                <Textarea
                  rows={3}
                  minLength={2}
                  maxLength={500}
                  value={essOtReason}
                  onChange={(e) => setEssOtReason(e.target.value)}
                  required
                  className='max-h-36 min-h-20'
                />
              </label>
            </fieldset>
            <DialogFooter className='mt-4'>
              <Button
                type='button'
                variant='outline'
                disabled={submitEssOvertime.isPending}
                onClick={() => setEssOvertimeOpen(false)}
              >
                {t('enterprise.inbox.cancelAction')}
              </Button>
              <Button
                type='submit'
                disabled={
                  submitEssOvertime.isPending || essOtReason.trim().length < 2
                }
              >
                {t('enterprise.inbox.confirmAction')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Self-Service Safety Hazard Dialog */}
      <Dialog
        open={essHazardOpen}
        onOpenChange={(open) => {
          if (!submitEssHazard.isPending) setEssHazardOpen(open);
        }}
      >
        <DialogContent showCloseButton={!submitEssHazard.isPending}>
          <DialogHeader>
            <DialogTitle>{t('enterprise.ess.quickHazard')}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={handleEssHazard}
            aria-busy={submitEssHazard.isPending}
          >
            {hazardSubmission.pending && !submitEssHazard.isPending && (
              <p role='alert' className='mb-3 text-sm'>
                {t('enterprise.ess.unconfirmed')}
              </p>
            )}
            <fieldset
              disabled={submitEssHazard.isPending}
              className='min-w-0 space-y-3'
            >
              {essProfile?.employee?.unitName && !essHazardLoc.trim() && (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() =>
                    setEssHazardLoc(essProfile.employee?.unitName ?? '')
                  }
                >
                  {t('handoff.selfLocation')} · {essProfile.employee.unitName}
                </Button>
              )}
              <div className='grid gap-3 sm:grid-cols-2'>
                <label className='grid gap-1 text-sm'>
                  <span className='text-muted-foreground'>
                    {t('enterprise.ess.hazardLocation')}
                  </span>
                  <Input
                    minLength={2}
                    maxLength={200}
                    value={essHazardLoc}
                    onChange={(e) => setEssHazardLoc(e.target.value)}
                    required
                  />
                </label>
                <label className='grid gap-1 text-sm'>
                  <span className='text-muted-foreground'>
                    {t('enterprise.ess.hazardLevel')}
                  </span>
                  <select
                    value={essHazardLevel}
                    onChange={(e) =>
                      setEssHazardLevel(e.target.value as 'general' | 'major')
                    }
                    className={nativeSelectClass}
                  >
                    <option value='general'>
                      {t('enterprise.ess.hazardGeneral')}
                    </option>
                    <option value='major'>
                      {t('enterprise.ess.hazardMajor')}
                    </option>
                  </select>
                </label>
              </div>
              <label className='grid gap-1 text-sm'>
                <span className='text-muted-foreground'>
                  {t('enterprise.ess.hazardDesc')}
                </span>
                <Textarea
                  rows={3}
                  minLength={4}
                  maxLength={1000}
                  value={essHazardDesc}
                  onChange={(e) => setEssHazardDesc(e.target.value)}
                  required
                  className='max-h-36 min-h-20'
                />
              </label>
            </fieldset>
            <DialogFooter className='mt-4'>
              <Button
                type='button'
                variant='outline'
                disabled={submitEssHazard.isPending}
                onClick={() => setEssHazardOpen(false)}
              >
                {t('enterprise.inbox.cancelAction')}
              </Button>
              <Button
                type='submit'
                disabled={
                  submitEssHazard.isPending ||
                  essHazardLoc.trim().length < 2 ||
                  essHazardDesc.trim().length < 4
                }
              >
                {t('enterprise.inbox.confirmAction')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );

  if (mobile) {
    return (
      <>
        <MobileWorkbench
          count={unifiedPayload?.total}
          pendingError={unifiedPending.isError}
          pendingByDomain={pendingByDomain}
          reviewer={canReview}
          selfService={
            !isPending &&
            modules.length === 0 &&
            !profileFeedback &&
            Boolean(essProfile?.employee)
          }
          profileFeedback={
            isPending || modules.length
              ? null
              : (profileFeedback ??
                (!essProfile?.employee && (
                  <p className='text-sm'>{t('enterprise.ess.unassigned')}</p>
                )))
          }
          overtime={openOvertime}
          hazard={openHazard}
        />
        {dialogs}
      </>
    );
  }

  return (
    <PageContainer className='max-w-6xl'>
      <PageHeader
        title={t('erp.title')}
        actions={
          !isPending && modules.length > 0 ? (
            <>
              <Button
                size='sm'
                variant='outline'
                nativeButton={false}
                render={<Link to='/inbox?tab=approvals&view=initiated' />}
              >
                {t('enterprise.inbox.viewInitiated')}
              </Button>
              {canReview && (
                <Button
                  size='sm'
                  variant='outline'
                  nativeButton={false}
                  render={<Link to='/inbox?tab=approvals&view=processed' />}
                >
                  {t('enterprise.inbox.viewProcessed')}
                </Button>
              )}
              {canReview && !unifiedPendingTotal && !unifiedPending.isError && (
                <Button
                  size='sm'
                  variant='outline'
                  nativeButton={false}
                  render={<Link to='/inbox?tab=approvals' />}
                >
                  <FileCheck2 />
                  {t('enterprise.inbox.tabApprovals')}
                  {unifiedPayload && <span className='tabular-nums'>0</span>}
                </Button>
              )}
            </>
          ) : null
        }
      />
      {!isPending && modules.length === 0 ? (
        <Card className='mb-4'>
          <CardHeader>
            <CardTitle>{t('enterprise.ess.title')}</CardTitle>
            <CardDescription>{t('enterprise.ess.description')}</CardDescription>
          </CardHeader>
          <CardContent className='space-y-4'>
            {profileFeedback ? (
              profileFeedback
            ) : essProfile?.employee ? (
              <>
                <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
                  <div className='rounded-lg border p-3'>
                    <div className='text-xs text-muted-foreground'>
                      {t('enterprise.ess.company')}
                    </div>
                    <div className='mt-1 font-medium'>
                      {essProfile.employee.companyName || '—'}
                    </div>
                  </div>
                  <div className='rounded-lg border p-3'>
                    <div className='text-xs text-muted-foreground'>
                      {t('enterprise.ess.unit')} /{' '}
                      {t('enterprise.ess.position')}
                    </div>
                    <div className='mt-1 font-medium'>
                      {[
                        essProfile.employee.unitName,
                        essProfile.employee.positionName,
                      ]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </div>
                  </div>
                  <div className='rounded-lg border p-3'>
                    <div className='text-xs text-muted-foreground'>
                      {t('enterprise.ess.myAssets')}
                    </div>
                    <div className='mt-1 font-medium tabular-nums'>
                      {essProfile.myAssetsCount ?? 0}
                    </div>
                  </div>
                  <div className='rounded-lg border p-3'>
                    <div className='text-xs text-muted-foreground'>
                      {t('enterprise.ess.dingtalkStatus')}
                    </div>
                    <div className='mt-1'>
                      <StatusBadge
                        tone={essProfile.dingtalkBound ? 'success' : 'neutral'}
                      >
                        {essProfile.dingtalkBound
                          ? t('enterprise.ess.dingtalkBound')
                          : t('enterprise.ess.dingtalkUnbound')}
                      </StatusBadge>
                    </div>
                  </div>
                </div>

                {/* Frontline Self-Service Quick Actions */}
                <div className='flex flex-wrap items-center gap-2'>
                  <Button type='button' size='sm' onClick={openOvertime}>
                    <Clock className='size-3.5' />
                    {t('enterprise.ess.quickOvertime')}
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    onClick={openHazard}
                  >
                    <ShieldAlert className='size-3.5' />
                    {t('enterprise.ess.quickHazard')}
                  </Button>
                  <Button
                    size='sm'
                    variant='outline'
                    nativeButton={false}
                    render={<Link to='/inbox?tab=approvals&view=initiated' />}
                  >
                    {t('enterprise.ess.openInitiated')}
                    <ArrowRight className='size-3.5' />
                  </Button>
                  <Button
                    size='sm'
                    variant='outline'
                    nativeButton={false}
                    render={<Link to='/inbox' />}
                  >
                    {t('enterprise.ess.openInbox')}
                    <ArrowRight className='size-3.5' />
                  </Button>
                </div>

                <div className='grid gap-4 lg:grid-cols-2'>
                  <div className='space-y-2 rounded-lg border p-3.5'>
                    <div className='text-sm font-medium'>
                      {t('enterprise.ess.myAssetsList')}
                    </div>
                    {(essProfile.myAssets ?? []).length === 0 ? (
                      <p className='text-xs text-muted-foreground'>
                        {t('enterprise.ess.noAssets')}
                      </p>
                    ) : (
                      <ul className='space-y-1.5 text-xs'>
                        {(essProfile.myAssets ?? []).map((a) => (
                          <li
                            key={a.id}
                            className='flex items-center justify-between gap-2 rounded bg-muted/25 px-2.5 py-1.5'
                          >
                            <span className='min-w-0 truncate font-medium'>
                              <span className='mr-1.5 font-mono text-muted-foreground'>
                                {a.code}
                              </span>
                              {a.name}
                            </span>
                            <span className='shrink-0 text-muted-foreground'>
                              {a.location || a.category || '—'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className='space-y-2 rounded-lg border p-3.5'>
                    <div className='text-sm font-medium'>
                      {t('enterprise.ess.recentInitiatedTitle')}
                    </div>
                    {(essProfile.recentInitiated ?? []).length === 0 ? (
                      <p className='text-xs text-muted-foreground'>
                        {t('enterprise.ess.noRecentInitiated')}
                      </p>
                    ) : (
                      <ul className='space-y-1.5 text-xs'>
                        {(essProfile.recentInitiated ?? []).map((item) => (
                          <li
                            key={item.id}
                            className='flex items-center justify-between gap-2 rounded bg-muted/25 px-2.5 py-1.5'
                          >
                            <div className='min-w-0'>
                              <span className='mr-1.5 font-mono font-medium'>
                                {item.code}
                              </span>
                              <span className='truncate text-muted-foreground'>
                                {item.title}
                              </span>
                            </div>
                            <div className='flex shrink-0 items-center gap-1.5'>
                              <StatusBadge
                                tone={
                                  item.status === 'approved'
                                    ? 'success'
                                    : item.status === 'rejected' ||
                                        item.status === 'returned'
                                      ? 'warning'
                                      : 'info'
                                }
                                size='sm'
                              >
                                {t(
                                  `enterprise.inbox.status.${item.status}` as never,
                                  { defaultValue: item.status },
                                )}
                              </StatusBadge>
                              <span className='text-[11px] text-muted-foreground'>
                                {item.createdAt
                                  ? new Date(item.createdAt).toLocaleDateString(
                                      i18n.language,
                                    )
                                  : ''}
                              </span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <p className='text-sm text-muted-foreground'>
                  {t('enterprise.ess.unassigned')}
                </p>
                <Button
                  size='sm'
                  variant='outline'
                  nativeButton={false}
                  render={<Link to='/inbox' />}
                >
                  {t('enterprise.ess.openInbox')}
                  <ArrowRight className='size-3.5' />
                </Button>
              </div>
            )}
            <div className='border-t pt-3 text-xs text-muted-foreground'>
              {t('enterprise.ess.securityHint')}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {dialogs}
      {unifiedPending.isError ? (
        <div
          role='alert'
          className='flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3 text-sm'
        >
          {t('erp.approvalsFailed')}
          <Button
            variant='outline'
            size='sm'
            onClick={() => void unifiedPending.refetch()}
            disabled={unifiedPending.isFetching}
          >
            <RefreshCw />
            {t('enterprise.mobileNav.retry')}
          </Button>
        </div>
      ) : unifiedPendingTotal > 0 ? (
        <Card className='border-primary/20'>
          <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2'>
            <CardTitle className='flex items-center gap-2'>
              <FileCheck2 className='size-4 text-primary' />
              {t('enterprise.inbox.tabApprovals')}
              <StatusBadge tone='warning'>{unifiedPendingTotal}</StatusBadge>
            </CardTitle>
            <Button
              size='sm'
              nativeButton={false}
              render={<Link to='/inbox?tab=approvals' />}
            >
              {t('dashboard.viewAll')}
              <ArrowRight />
            </Button>
          </CardHeader>
          {pendingQueues.length > 0 && (
            <CardContent className='flex flex-wrap gap-2'>
              {pendingQueues.map(([domain, count]) => (
                <Button
                  key={domain}
                  variant='outline'
                  nativeButton={false}
                  render={
                    <Link
                      to={
                        '/inbox?tab=approvals&view=pending&domain=' +
                        encodeURIComponent(domain)
                      }
                    />
                  }
                >
                  {t(('enterprise.inbox.domain.' + domain) as never, {
                    defaultValue: t('enterprise.inbox.tabApprovals'),
                  })}
                  <span data-figure='key'>{count}</span>
                </Button>
              ))}
            </CardContent>
          )}
        </Card>
      ) : null}
      <ExecutivePulseStrip enabled={!isPending && showOperations} />
      {!isPending && !showOperations && modules.length > 0 ? (
        <RolePulseStrip has={has} />
      ) : null}

      {shortcuts.length > 0 ? (
        <Card>
          <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2'>
            <CardTitle>{t('erp.dailyTasks')}</CardTitle>
            {shortcuts.length > 6 && (
              <Button
                size='sm'
                variant='ghost'
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded
                  ? t('handoff.less')
                  : t('handoff.more', { num: shortcuts.length })}
              </Button>
            )}
          </CardHeader>
          <CardContent
            className={
              shortcuts.length === 1
                ? 'grid gap-2'
                : shortcuts.length < 3
                  ? 'grid gap-2 sm:grid-cols-2'
                  : 'grid gap-2 sm:grid-cols-2 lg:grid-cols-3'
            }
          >
            {(expanded ? shortcuts : shortcuts.slice(0, 6)).map(
              (item, index) => {
                const Icon = item.icon;
                return (
                  <Button
                    key={item.id}
                    variant={
                      index === 0 && !showOperations && !unifiedPendingTotal
                        ? 'default'
                        : 'outline'
                    }
                    className='h-auto justify-between gap-2 px-3 py-3 text-left whitespace-normal'
                    nativeButton={false}
                    render={<Link to={item.to} />}
                  >
                    <span className='flex min-w-0 items-center gap-2'>
                      <Icon className='size-4 shrink-0' />
                      <span>{shortcutLabel(item)}</span>
                    </span>
                    <ArrowRight className='size-3.5 shrink-0 opacity-75' />
                  </Button>
                );
              },
            )}
          </CardContent>
        </Card>
      ) : null}

      {modules.length > 0 ? (
        <div className='grid gap-3'>
          {modules.map((module) => {
            const Icon = module.icon;
            return (
              <Card key={module.id} size='sm'>
                <CardContent className='flex flex-wrap items-center justify-between gap-3'>
                  <div className='flex min-w-0 items-center gap-2'>
                    <Icon className='size-4 shrink-0 text-primary' />
                    <CardTitle>{t(module.titleKey)}</CardTitle>
                  </div>
                  {module.path && module.can && (
                    <Button
                      size='sm'
                      variant='outline'
                      nativeButton={false}
                      render={<Link to={module.path} />}
                    >
                      {t(
                        module.id === 'organization'
                          ? 'erp.open'
                          : module.id === 'hr'
                            ? 'people.openHr'
                            : module.id === 'settings'
                              ? 'erp.openSettings'
                              : 'materials.open',
                      )}
                      <ArrowRight />
                    </Button>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : null}
    </PageContainer>
  );
}
