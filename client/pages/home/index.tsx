import { useState, type FormEvent } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
  Clock,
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
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { nativeSelectClass } from '#components/native-controls';
import { StatusBadge } from '#components/status-badge';
import { ExecutivePulseStrip } from '#components/module-charts';
import { businessDate } from '#lib/business-date';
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
    id: 'operationsOverview',
    labelKey: 'erp.shortcut.operationsOverview',
    to: '/functions/operations/overview',
    icon: ChartNoAxesCombined,
    check: page('operations-overview'),
  },
  {id:'issues',labelKey:'handoff.issues',to:'/functions/operations/issues',icon:ShieldAlert,check:page('operations-issues')},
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
  { id: 'counts',labelKey:'handoff.counts',to:'/functions/warehouse/counts',icon:Boxes,check:page('warehouse-counts') },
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
  { id: 'inspections',labelKey:'handoff.inspections',to:'/functions/hse/inspections',icon:ShieldAlert,check:page('hse-inspections') },
  { id: 'permits',labelKey:'handoff.permits',to:'/functions/hse/work-permits',icon:ShieldAlert,check:page('hse-work-permits') },
  { id: 'certificates',labelKey:'handoff.certificates',to:'/functions/hse/certificates',icon:ShieldAlert,check:page('hse-certificates') },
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
  {id:'evaluate',labelKey:'handoff.evaluate',to:'/human-resources/evaluations',icon:UsersRound,check:page('people-evaluations')},
  {id:'plan',labelKey:'handoff.plan',to:'/human-resources/workforcePlans',icon:UsersRound,check:page('people-workforcePlans')},
  { id: 'people',labelKey:'handoff.people',to:'/functions/personnel/employees',icon:UsersRound,check:page('people-employees') },
  { id: 'requests',labelKey:'handoff.requests',to:'/functions/warehouse/materials/requests',icon:PackageSearch,check:page('warehouse-material-requests') },
  {
    id: 'materials',
    labelKey: 'erp.shortcut.materials',
    to: '/functions/warehouse/materials',
    icon: PackageSearch,
    check: page('warehouse-materials'),
  },
  { id: 'history',labelKey:'handoff.history',to:'/organization/history',icon:Settings,check:page('organization-history') },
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
  settingsCheck('production', 'approve'),
  settingsCheck('organization', 'approve'),
  page('production-overtime'),
  composite('procurement.requests', 'review'),
  composite('procurement.orders', 'review'),
  composite('requisitions.requests', 'review'),
  composite('sales.orders', 'review'),
  composite('warehouse.documents', 'review'),
  composite('warehouse.transfers', 'review'),
  composite('warehouse.counts', 'review'),
];

export default function HomePage() {
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const toast = useToaster();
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

  // Unified pending-approval capability checks driven via useModuleAccess so Plant GMs / Approvers never hunt across 8 menus.
  const canReviewPr = has(composite('procurement.requests', 'review'));
  const canReviewPo = has(composite('procurement.orders', 'review'));
  const canReviewReq = has(composite('requisitions.requests', 'review'));
  const canReviewSo = has(composite('sales.orders', 'review'));
  const canReviewStock = has(composite('warehouse.documents', 'review'));
  const canReviewTransfer = has(composite('warehouse.transfers', 'review'));
  const canReviewCount = has(composite('warehouse.counts', 'review'));
  const canApproveHse = has(settingsCheck('hse', 'approve'));
  const canApproveAsset = has(settingsCheck('assets', 'approve'));
  const canApproveProd = has(settingsCheck('production', 'approve'));
  const canApproveOrg = has(settingsCheck('organization', 'approve'));
  const canApprovePersonnel = has(page('people-approvals'));

  const approvalLinks = [
    canReviewPr && allowed.has(accessKey(page('procurement-requests')))
      ? {
          id: 'reviewPr',
          domain: 'pr',
          label: t('erp.shortcut.reviewPr'),
          to: '/functions/procurement/requests?status=pending',
        }
      : null,
    canReviewPo && allowed.has(accessKey(page('procurement-orders')))
      ? {
          id: 'reviewPo',
          domain: 'po',
          label: t('erp.shortcut.reviewPo'),
          to: '/functions/procurement/orders?status=pending',
        }
      : null,
    canReviewReq && allowed.has(accessKey(page('requisitions-requests')))
      ? {
          id: 'reviewReq',
          domain: 'requisition',
          label: t('erp.shortcut.reviewReq'),
          to: '/functions/requisitions/requests?status=pending',
        }
      : null,
    canReviewSo && allowed.has(accessKey(page('sales-orders')))
      ? {
          id: 'reviewSo',
          domain: 'so',
          label: t('erp.shortcut.reviewSo'),
          to: '/functions/sales/orders?status=pending',
        }
      : null,
    canReviewStock && allowed.has(accessKey(page('warehouse-inbounds')))
      ? {
          id: 'reviewInbounds',
          domain: 'inbound',
          label: t('erp.shortcut.reviewInbounds'),
          to: '/functions/warehouse/inbounds?status=pending',
        }
      : null,
    canReviewStock && allowed.has(accessKey(page('warehouse-outbounds')))
      ? {
          id: 'reviewOutbounds',
          domain: 'outbound',
          label: t('erp.shortcut.reviewOutbounds'),
          to: '/functions/warehouse/outbounds?status=pending',
        }
      : null,
    canReviewTransfer && allowed.has(accessKey(page('warehouse-transfers')))
      ? {
          id: 'reviewTransfers',
          domain: 'transfer',
          label: t('erp.shortcut.reviewTransfers'),
          to: '/functions/warehouse/transfers?status=pending',
        }
      : null,
    canReviewCount && allowed.has(accessKey(page('warehouse-counts')))
      ? {
          id: 'reviewCounts',
          domain: 'count',
          label: t('erp.shortcut.reviewCounts'),
          to: '/functions/warehouse/counts?status=pending',
        }
      : null,
    canApproveHse && allowed.has(accessKey(page('hse-work-permits')))
      ? {
          id: 'reviewPermits',
          domain: 'hse_permit',
          label: t('erp.shortcut.reviewPermits'),
          to: '/functions/hse/work-permits?status=submitted',
        }
      : null,
    canApproveAsset && allowed.has(accessKey(page('people-assets')))
      ? {
          id: 'reviewAssets',
          domain: 'asset_scrap',
          label: t('erp.shortcut.reviewAssets'),
          to: '/functions/assets',
        }
      : null,
    canApproveProd && allowed.has(accessKey(page('production-shift-reports')))
      ? {
          id: 'reviewShiftReports',
          domain: 'shift_report',
          label: t('enterprise.inbox.domain.shift_report'),
          to: '/functions/production/shift-reports',
        }
      : null,
    canApproveProd && allowed.has(accessKey(page('production-overtime')))
      ? {
          id: 'reviewOvertime',
          domain: 'overtime',
          label: t('enterprise.inbox.domain.overtime'),
          to: '/functions/production/overtime',
        }
      : null,
    canApproveOrg
      ? {
          id: 'reviewOrgChange',
          domain: 'org_change',
          label: t('enterprise.inbox.domain.org_change'),
          to: '/inbox?tab=approvals&domain=org_change',
        }
      : null,
    canApprovePersonnel
      ? {
          id: 'reviewPersonnel',
          domain: 'people_change',
          label: t('erp.shortcut.reviewPersonnel'),
          to: '/functions/personnel/approvals',
        }
      : null,
  ].filter(
    (x): x is { id: string; domain: string; label: string; to: string } =>
      x !== null,
  );

  // Single aggregated query replaces 11+ per-module count requests & includes delegated/transferred tasks
  const unifiedPending = useQuery({
    retry: false,
    staleTime: 20_000,
    enabled: !isPending,
    queryKey: ['unified-approvals-pending'],
    queryFn: ({ signal }) =>
      api
        .request<{
          data?: {
            total?: number;
            countsByDomain?: Record<string, number>;
          };
        }>({
          path: 'approvals/pending',
          signal,
        })
        .catch(() => null),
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
    queryKey: ['account-profile-summary'],
    queryFn: ({ signal }) =>
      api
        .request<{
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
        }>({ path: 'account/profile-summary', signal })
        .catch(() => null),
  });
  const essProfile =
    profileQuery.data?.data && !Array.isArray(profileQuery.data.data)
      ? profileQuery.data.data
      : null;

  const submitEssOvertime = useMutation({
    mutationFn: () =>
      api.request<{ data: { id: string; requestNo: string } }>({
        path: 'account/ess/overtime',
        method: 'POST',
        json: {
          businessDate: essOtDate,
          hours: Number(essOtHours),
          type: essOtType,
          compensation: essOtComp,
          reason: essOtReason.trim(),
        },
      }),
    onSuccess: (res) => {
      toast.show({
        type: 'success',
        title: t('enterprise.ess.overtimeSubmitted', {
          code: res.data?.requestNo ?? '',
        }),
      });
      setEssOvertimeOpen(false);
      setEssOtReason('');
      void queryClient.invalidateQueries({
        queryKey: ['account-profile-summary'],
      });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const submitEssHazard = useMutation({
    mutationFn: () =>
      api.request<{ data: { id: string } }>({
        path: 'account/ess/hazard',
        method: 'POST',
        json: {
          location: essHazardLoc.trim(),
          level: essHazardLevel,
          description: essHazardDesc.trim(),
        },
      }),
    onSuccess: () => {
      toast.show({
        type: 'success',
        title: t('enterprise.ess.hazardSubmitted'),
      });
      setEssHazardOpen(false);
      setEssHazardLoc('');
      setEssHazardDesc('');
      setEssHazardLevel('general');
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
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
    if (submitEssHazard.isPending || essHazardLoc.trim().length < 2 || essHazardDesc.trim().length < 4) return;
    submitEssHazard.mutate();
  };

  const [expanded,setExpanded]=useState(false);
  const shortcuts = dailyShortcuts.filter((item) =>
    allowed.has(accessKey(item.check)),
  );

  return (
    <PageContainer className='max-w-6xl'>
      <PageHeader title={t('erp.title')} description={t('erp.description')} />
      {!isPending && modules.length === 0 ? (
        <Card className='mb-4'>
          <CardHeader>
            <CardTitle>{t('enterprise.ess.title')}</CardTitle>
            <CardDescription>{t('enterprise.ess.description')}</CardDescription>
          </CardHeader>
          <CardContent className='space-y-4'>
            {essProfile?.employee ? (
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
                      {t('enterprise.ess.unit')} / {t('enterprise.ess.position')}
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
                  <Button
                    type='button'
                    size='sm'
                    onClick={() => setEssOvertimeOpen(true)}
                  >
                    <Clock className='size-3.5' />
                    {t('enterprise.ess.quickOvertime')}
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    onClick={() => {
                      if (!essHazardLoc.trim()) setEssHazardLoc(essProfile.employee?.unitName ?? '');
                      setEssHazardOpen(true);
                    }}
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
                                  ? new Date(
                                      item.createdAt,
                                    ).toLocaleDateString(i18n.language)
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

      {/* Self-Service Overtime Dialog */}
      <Dialog open={essOvertimeOpen} onOpenChange={setEssOvertimeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('enterprise.ess.quickOvertime')}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleEssOvertime} className='space-y-3'>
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
              <textarea
                rows={3}
                minLength={2} maxLength={500}
                value={essOtReason}
                onChange={(e) => setEssOtReason(e.target.value)}
                required
                className='w-full rounded-md border border-input bg-background px-3 py-2 text-sm'
              />
            </label>
            <DialogFooter>
              <Button
                type='button'
                variant='outline'
                onClick={() => setEssOvertimeOpen(false)}
              >
                {t('enterprise.inbox.cancelAction')}
              </Button>
              <Button type='submit' disabled={submitEssOvertime.isPending || essOtReason.trim().length < 2}>
                {t('enterprise.inbox.confirmAction')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Self-Service Safety Hazard Dialog */}
      <Dialog open={essHazardOpen} onOpenChange={setEssHazardOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('enterprise.ess.quickHazard')}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleEssHazard} className='space-y-3'>
            {essProfile?.employee?.unitName && !essHazardLoc.trim() && <Button type='button' variant='outline' size='sm' onClick={()=>setEssHazardLoc(essProfile.employee?.unitName??'')}>
              {t('handoff.selfLocation')} · {essProfile.employee.unitName}
            </Button>}
            <div className='grid gap-3 sm:grid-cols-2'>
              <label className='grid gap-1 text-sm'>
                <span className='text-muted-foreground'>
                  {t('enterprise.ess.hazardLocation')}
                </span>
                <Input
                  minLength={2} maxLength={200}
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
              <textarea
                rows={3}
                minLength={4} maxLength={1000}
                value={essHazardDesc}
                onChange={(e) => setEssHazardDesc(e.target.value)}
                required
                className='w-full rounded-md border border-input bg-background px-3 py-2 text-sm'
              />
            </label>
            <DialogFooter>
              <Button
                type='button'
                variant='outline'
                onClick={() => setEssHazardOpen(false)}
              >
                {t('enterprise.inbox.cancelAction')}
              </Button>
              <Button type='submit' disabled={submitEssHazard.isPending || essHazardLoc.trim().length < 2 || essHazardDesc.trim().length < 4}>
                {t('enterprise.inbox.confirmAction')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ExecutivePulseStrip
        enabled={
          !isPending &&
          (has(page('operations-overview')) || has(page('finance-overview')))
        }
      />

      {approvalLinks.length > 0 || unifiedPendingTotal > 0 ? (
        <Card className='mb-4'>
          <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2 pb-3'>
            <div>
              <CardTitle className='flex items-center gap-2 text-base'>
                <FileCheck2 className='size-4 text-primary' />
                {t('erp.approvalsTitle')}
                {unifiedPendingTotal > 0 ? (
                  <StatusBadge tone='warning' size='sm'>
                    {unifiedPendingTotal}
                  </StatusBadge>
                ) : null}
              </CardTitle>
              <CardDescription>{t('erp.approvalsDescription')}</CardDescription>
            </div>
            <Button
              size='sm'
              nativeButton={false}
              render={<Link to='/inbox?tab=approvals' />}
            >
              {t('enterprise.inbox.tabApprovals')}
              <ArrowRight className='size-3.5' />
            </Button>
          </CardHeader>
          {approvalLinks.length > 0 ? (
            <CardContent className='flex flex-wrap gap-2'>
              {[...approvalLinks].sort((a,b)=>(pendingByDomain[b.domain]??0)-(pendingByDomain[a.domain]??0)).map((item) => {
                const count = pendingByDomain[item.domain];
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
          ) : null}
        </Card>
      ) : null}

      {shortcuts.length > 0 ? (
        <Card className='mb-4'>
          <CardHeader className='pb-3'>
            <CardTitle className='text-base'>
              {t('erp.quickActionsTitle')}
              {shortcuts.length>6 && <Button size='sm' variant='ghost' className='ml-2' aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?t('handoff.less'):t('handoff.more',{num:shortcuts.length})}</Button>}
            </CardTitle>
            <CardDescription>
              {t('erp.quickActionsDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent className='grid gap-2 sm:grid-cols-2 lg:grid-cols-4'>
            {(expanded ? shortcuts : shortcuts.slice(0,6)).map((item) => {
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
