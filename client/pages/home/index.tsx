import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient } from '@nocobase/app-client';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  Boxes,
  ChartNoAxesCombined,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Coins,
  FileCheck2,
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
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from '#components/ui/card';
import { Button } from '#components/ui/button';
import { StatusBadge } from '#components/status-badge';
import {
  accessKey,
  useModuleAccess,
} from '../../hooks/use-module-access.js';
import {
  homeChecks,
  homeModules,
  type AccessCheck,
} from '../../modules/catalog.js';

const boundaryKeys: Record<string, string> = {
  organization: 'erp.organizationBoundary',
  hr: 'erp.hrBoundary',
  functions: 'erp.functionsBoundary',
  settings: 'erp.settingsBoundary',
};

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
    id: 'draftInbounds',
    labelKey: 'erp.shortcut.draftInbounds',
    to: '/functions/warehouse/inbounds?status=draft',
    icon: ArrowDownToLine,
    check: page('warehouse-inbounds'),
  },
  {
    id: 'draftOutbounds',
    labelKey: 'erp.shortcut.draftOutbounds',
    to: '/functions/warehouse/outbounds?status=draft',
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
    id: 'operationsOverview',
    labelKey: 'erp.shortcut.operationsOverview',
    to: '/functions/operations/overview',
    icon: ChartNoAxesCombined,
    check: page('operations-overview'),
  },
  {
    id: 'hseHazards',
    labelKey: 'erp.shortcut.hseHazards',
    to: '/functions/hse/hazards',
    icon: ShieldAlert,
    check: page('hse-hazards'),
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
    id: 'materials',
    labelKey: 'erp.shortcut.materials',
    to: '/functions/warehouse/materials',
    icon: PackageSearch,
    check: page('warehouse-materials'),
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
  page('hse-work-permits'),
  page('people-approvals'),
  page('warehouse-transfers'),
  page('warehouse-counts'),
  settingsCheck('users', 'read'),
  settingsCheck('authorization.permission-sets', 'read'),
  settingsCheck('hse', 'approve'),
  settingsCheck('assets', 'approve'),
  composite('purchase.requests', 'review'),
  composite('purchase.orders', 'review'),
  composite('issue.requests', 'review'),
  composite('sales.orders', 'review'),
  composite('warehouse.documents', 'review'),
  composite('warehouse.transfers', 'review'),
  composite('warehouse.counts', 'review'),
];

type QueueSpec = {
  id: string;
  path: string;
  companiesPath?: string;
  query?: Record<string, string | number>;
  countField?: 'scrapPending';
};

const approvalQueueSpecs: Record<string, QueueSpec> = {
  reviewPr: {
    id: 'reviewPr',
    path: 'procurement/requests',
    query: { status: 'pending', page: 1, pageSize: 1 },
  },
  reviewPo: {
    id: 'reviewPo',
    path: 'procurement/orders',
    companiesPath: 'procurement/orders/companies',
    query: { status: 'pending', page: 1, pageSize: 1 },
  },
  reviewReq: {
    id: 'reviewReq',
    path: 'requisitions/requests',
    companiesPath: 'requisitions/requestCompanies',
    query: { status: 'pending', page: 1, pageSize: 1 },
  },
  reviewSo: {
    id: 'reviewSo',
    path: 'sales/orders',
    companiesPath: 'sales/orders/companies',
    query: { status: 'pending', page: 1, pageSize: 1 },
  },
  reviewInbounds: {
    id: 'reviewInbounds',
    path: 'warehouse/documents',
    companiesPath: 'warehouse/documents/companies',
    query: { direction: 'inbound', status: 'pending', page: 1, pageSize: 1 },
  },
  reviewOutbounds: {
    id: 'reviewOutbounds',
    path: 'warehouse/documents',
    companiesPath: 'warehouse/documents/companies',
    query: { direction: 'outbound', status: 'pending', page: 1, pageSize: 1 },
  },
  reviewTransfers: {
    id: 'reviewTransfers',
    path: 'warehouse/transfers',
    companiesPath: 'warehouse/transfers/companies',
    query: { status: 'pending', page: 1, pageSize: 1 },
  },
  reviewCounts: {
    id: 'reviewCounts',
    path: 'warehouse/counts',
    companiesPath: 'warehouse/counts/companies',
    query: { status: 'pending', page: 1, pageSize: 1 },
  },
  reviewPermits: {
    id: 'reviewPermits',
    path: 'hse/work-permits',
    query: { status: 'submitted', page: 1, pageSize: 1 },
  },
  reviewAssets: {
    id: 'reviewAssets',
    path: 'assets',
    query: { page: 1, pageSize: 200 },
    countField: 'scrapPending',
  },
  reviewPersonnel: {
    id: 'reviewPersonnel',
    path: 'people/approvals/todo',
  },
};

export default function HomePage() {
  const { t } = useTranslation();
  const api = useApiClient();
  const { allowed, isPending } = useModuleAccess(allHomeChecks);
  const has = (check: AccessCheck) => allowed.has(accessKey(check));

  // Unified pending-approval capability checks driven via useModuleAccess so Plant GMs / Approvers never hunt across 8 menus.
  const canReviewPr = has(composite('purchase.requests', 'review'));
  const canReviewPo = has(composite('purchase.orders', 'review'));
  const canReviewReq = has(composite('issue.requests', 'review'));
  const canReviewSo = has(composite('sales.orders', 'review'));
  const canReviewStock = has(composite('warehouse.documents', 'review'));
  const canReviewTransfer = has(composite('warehouse.transfers', 'review'));
  const canReviewCount = has(composite('warehouse.counts', 'review'));
  const canApproveHse = has(settingsCheck('hse', 'approve'));
  const canApproveAsset = has(settingsCheck('assets', 'approve'));
  const canApprovePersonnel = has(page('people-approvals'));

  const approvalLinks = [
    canReviewPr && allowed.has(accessKey(page('procurement-requests')))
      ? {
          id: 'reviewPr',
          label: t('erp.shortcut.reviewPr'),
          to: '/functions/procurement/requests?status=pending',
        }
      : null,
    canReviewPo && allowed.has(accessKey(page('procurement-orders')))
      ? {
          id: 'reviewPo',
          label: t('erp.shortcut.reviewPo'),
          to: '/functions/procurement/orders?status=pending',
        }
      : null,
    canReviewReq && allowed.has(accessKey(page('requisitions-requests')))
      ? {
          id: 'reviewReq',
          label: t('erp.shortcut.reviewReq'),
          to: '/functions/requisitions/requests?status=pending',
        }
      : null,
    canReviewSo && allowed.has(accessKey(page('sales-orders')))
      ? {
          id: 'reviewSo',
          label: t('erp.shortcut.reviewSo'),
          to: '/functions/sales/orders?status=pending',
        }
      : null,
    canReviewStock && allowed.has(accessKey(page('warehouse-inbounds')))
      ? {
          id: 'reviewInbounds',
          label: t('erp.shortcut.reviewInbounds'),
          to: '/functions/warehouse/inbounds?status=pending',
        }
      : null,
    canReviewStock && allowed.has(accessKey(page('warehouse-outbounds')))
      ? {
          id: 'reviewOutbounds',
          label: t('erp.shortcut.reviewOutbounds'),
          to: '/functions/warehouse/outbounds?status=pending',
        }
      : null,
    canReviewTransfer && allowed.has(accessKey(page('warehouse-transfers')))
      ? {
          id: 'reviewTransfers',
          label: t('erp.shortcut.reviewTransfers'),
          to: '/functions/warehouse/transfers?status=pending',
        }
      : null,
    canReviewCount && allowed.has(accessKey(page('warehouse-counts')))
      ? {
          id: 'reviewCounts',
          label: t('erp.shortcut.reviewCounts'),
          to: '/functions/warehouse/counts?status=pending',
        }
      : null,
    canApproveHse && allowed.has(accessKey(page('hse-work-permits')))
      ? {
          id: 'reviewPermits',
          label: t('erp.shortcut.reviewPermits'),
          to: '/functions/hse/work-permits?status=submitted',
        }
      : null,
    canApproveAsset && allowed.has(accessKey(page('people-assets')))
      ? {
          id: 'reviewAssets',
          label: t('erp.shortcut.reviewAssets'),
          to: '/functions/assets',
        }
      : null,
    canApprovePersonnel
      ? {
          id: 'reviewPersonnel',
          label: t('erp.shortcut.reviewPersonnel'),
          to: '/functions/personnel/approvals',
        }
      : null,
  ].filter((x): x is { id: string; label: string; to: string } => x !== null);

  const approvalIds = approvalLinks.map((item) => item.id).join(',');
  const pendingCounts = useQuery({
    retry: false,
    staleTime: 30_000,
    enabled: !isPending && approvalLinks.length > 0,
    queryKey: ['home-approval-counts', approvalIds],
    queryFn: async ({ signal }) => {
      const companiesCache = new Map<string, Promise<string[]>>();
      const loadCompanies = (path: string) => {
        let cached = companiesCache.get(path);
        if (!cached) {
          cached = api
            .request<{ data: { id: string }[] }>({
              path,
              query: { page: 1, pageSize: 10 },
              signal,
            })
            .then((res) => (res.data ?? []).map((item) => item.id))
            .catch(() => []);
          companiesCache.set(path, cached);
        }
        return cached;
      };
      const entries = await Promise.all(
        approvalLinks.map(async (item): Promise<[string, number | null]> => {
          const spec = approvalQueueSpecs[item.id];
          if (!spec) return [item.id, null];
          try {
            if (spec.companiesPath) {
              const ids = await loadCompanies(spec.companiesPath);
              if (ids.length === 0) return [item.id, 0];
              const totals = await Promise.all(
                ids.map((subjectId) =>
                  api
                    .request<{ meta?: { total?: number } }>({
                      path: spec.path,
                      query: { ...spec.query, subjectId },
                      signal,
                    })
                    .then((res) => Number(res.meta?.total ?? 0))
                    .catch(() => 0),
                ),
              );
              return [
                item.id,
                totals.reduce((sum, value) => sum + value, 0),
              ];
            }
            const res = await api.request<{
              data?: { scrapPending?: boolean }[];
              meta?: { total?: number };
            }>({
              path: spec.path,
              query: spec.query,
              signal,
            });
            if (spec.countField === 'scrapPending') {
              return [
                item.id,
                (res.data ?? []).filter((row) => row.scrapPending === true)
                  .length,
              ];
            }
            return [item.id, Number(res.meta?.total ?? 0)];
          } catch {
            return [item.id, null];
          }
        }),
      );
      return Object.fromEntries(entries);
    },
  });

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

  const shortcuts = dailyShortcuts
    .filter((item) => allowed.has(accessKey(item.check)))
    .slice(0, 8);

  return (
    <PageContainer className='max-w-6xl'>
      <PageHeader title={t('erp.title')} description={t('erp.description')} />
      {!isPending && modules.length === 0 ? (
        <Card className='mb-4 border-dashed'>
          <CardHeader>
            <CardTitle>{t('erp.noModulesTitle')}</CardTitle>
            <CardDescription>{t('erp.noModulesDescription')}</CardDescription>
          </CardHeader>
        </Card>
      ) : null}

      {approvalLinks.length > 0 ? (
        <Card className='mb-4'>
          <CardHeader className='pb-3'>
            <CardTitle className='flex items-center gap-2 text-base'>
              <FileCheck2 className='size-4 text-primary' />
              {t('erp.approvalsTitle')}
            </CardTitle>
            <CardDescription>{t('erp.approvalsDescription')}</CardDescription>
          </CardHeader>
          <CardContent className='flex flex-wrap gap-2'>
            {approvalLinks.map((item) => {
              const count = pendingCounts.data?.[item.id];
              return (
                <Button
                  key={item.id}
                  variant='outline'
                  size='sm'
                  nativeButton={false}
                  render={<Link to={item.to} />}
                >
                  <CheckCircle2 className='size-3.5 text-primary' />
                  {item.label}
                  {typeof count === 'number' ? (
                    <StatusBadge
                      size='sm'
                      tone={count > 0 ? 'warning' : 'neutral'}
                      className='ml-1 px-1.5 tabular-nums'
                    >
                      {count}
                    </StatusBadge>
                  ) : null}
                </Button>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      {shortcuts.length > 0 ? (
        <Card className='mb-4'>
          <CardHeader className='pb-3'>
            <CardTitle className='text-base'>
              {t('erp.quickActionsTitle')}
            </CardTitle>
            <CardDescription>
              {t('erp.quickActionsDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent className='grid gap-2 sm:grid-cols-2 lg:grid-cols-4'>
            {shortcuts.map((item) => {
              const Icon = item.icon;
              return (
                <Button
                  key={item.id}
                  variant='outline'
                  className='h-auto justify-between px-3 py-2.5 font-normal'
                  nativeButton={false}
                  render={<Link to={item.to} />}
                >
                  <span className='flex min-w-0 items-center gap-2'>
                    <Icon className='size-4 shrink-0 text-primary' />
                    <span className='truncate'>{t(item.labelKey)}</span>
                  </span>
                  <ArrowRight className='size-3.5 shrink-0 text-muted-foreground' />
                </Button>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      {modules.length > 0 ? (
        <div className='grid gap-4 md:grid-cols-2'>
          {modules.map((module) => {
            const Icon = module.icon;
            return (
              <Card key={module.id} className='flex flex-col'>
                <CardHeader>
                  <div className='mb-2 flex items-center justify-between gap-2'>
                    <Icon className='size-5 text-primary' />
                    <StatusBadge tone='success'>
                      {t('erp.available')}
                    </StatusBadge>
                  </div>
                  <CardTitle>{t(module.titleKey)}</CardTitle>
                  <CardDescription>{t(module.descriptionKey)}</CardDescription>
                </CardHeader>
                <CardContent className='flex-1'>
                  <p className='text-sm text-muted-foreground'>
                    {t(boundaryKeys[module.id] ?? 'erp.functionsBoundary')}
                  </p>
                </CardContent>
                {module.path && module.can ? (
                  <CardFooter>
                    <Button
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
                  </CardFooter>
                ) : null}
              </Card>
            );
          })}
        </div>
      ) : null}
    </PageContainer>
  );
}
