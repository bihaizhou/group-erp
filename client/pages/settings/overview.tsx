import { useTranslation } from '@nocobase/i18n/client';
import { Link } from 'react-router';
import {
  ArrowRight,
  ClipboardCheck,
  Eye,
  KeyRound,
  ListFilter,
  MessageSquare,
  ScrollText,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { AuthorizationRequirement } from '@nocobase/app-plugin-authorization/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';

const REVIEW_ENTRY_CANDIDATES = [
  {
    pageId: 'procurement-review-settings',
    path: '/functions/procurement/settings',
  },
  {
    pageId: 'warehouse-review-settings',
    path: '/functions/warehouse/settings',
  },
  {
    pageId: 'sales-review-settings',
    path: '/functions/sales/settings',
  },
  {
    pageId: 'requisitions-review-settings',
    path: '/functions/requisitions/settings',
  },
  {
    pageId: 'people-approval-settings',
    path: '/functions/personnel/approval-settings',
  },
] as const;

const baseEntries = [
  {
    id: 'users',
    path: '/settings/users',
    icon: Users,
    titleKey: 'settingsHub.users',
    hintKey: 'settingsHub.usersHint',
    requirement: {
      resource: { type: 'user', id: '*' },
      action: 'read',
    } satisfies AuthorizationRequirement,
  },
  {
    id: 'roles',
    path: '/settings/roles',
    icon: KeyRound,
    titleKey: 'settingsHub.roles',
    hintKey: 'settingsHub.rolesHint',
    requirement: {
      resource: { type: 'settings', id: 'authorization.permission-sets' },
      action: 'read',
    } satisfies AuthorizationRequirement,
  },
  {
    id: 'default-access',
    path: '/settings/default-access',
    icon: ListFilter,
    titleKey: 'settingsHub.defaultAccess',
    hintKey: 'settingsHub.defaultAccessHint',
    requirement: {
      resource: { type: 'settings', id: 'authorization.default-access' },
      action: 'read',
    } satisfies AuthorizationRequirement,
  },
  {
    id: 'identity-preview',
    path: '/settings/identity-preview',
    icon: Eye,
    titleKey: 'settingsHub.identityPreview',
    hintKey: 'settingsHub.identityPreviewHint',
    // Root-only capability: only unrestricted superAdmin holds settings:identity-preview:manage.
    requirement: {
      resource: { type: 'settings', id: 'identity-preview' },
      action: 'manage',
    } satisfies AuthorizationRequirement,
  },
  {
    id: 'position-permissions',
    path: '/organization/position-permissions',
    icon: ShieldCheck,
    titleKey: 'org.positionPermissions',
    hintKey: 'settingsHub.positionPermissionsHint',
    requirement: {
      resource: { type: 'page', id: 'position-permissions' },
      action: 'access',
    } satisfies AuthorizationRequirement,
  },
  {
    id: 'dingtalk',
    path: '/settings/dingtalk',
    icon: MessageSquare,
    titleKey: 'settingsHub.dingtalk',
    hintKey: 'settingsHub.dingtalkHint',
    requirement: {
      resource: { type: 'settings', id: 'authorization.permission-sets' },
      action: 'read',
    } satisfies AuthorizationRequirement,
  },
  {
    id: 'audit-center',
    path: '/settings/audit-logs',
    icon: ScrollText,
    titleKey: 'settingsHub.auditCenter',
    hintKey: 'settingsHub.auditCenterHint',
    requirement: {
      resource: { type: 'settings', id: 'authorization.permission-sets' },
      action: 'read',
    } satisfies AuthorizationRequirement,
  },
] as const;

/** Landing page for the settings section: /settings itself has no other content once no page is selected. */
export default function SettingsOverviewPage() {
  const { t } = useTranslation();
  const usersAccess = useCan(baseEntries[0].requirement);
  const rolesAccess = useCan(baseEntries[1].requirement);
  const defaultAccessAccess = useCan(baseEntries[2].requirement);
  const identityPreviewAccess = useCan(baseEntries[3].requirement);
  const positionPermAccess = useCan(baseEntries[4].requirement);
  const dingtalkAccess = useCan(baseEntries[5].requirement);
  const auditCenterAccess = useCan(baseEntries[6].requirement);

  const procRev = useCan({
    resource: { type: 'page', id: REVIEW_ENTRY_CANDIDATES[0].pageId },
    action: 'access',
  });
  const whRev = useCan({
    resource: { type: 'page', id: REVIEW_ENTRY_CANDIDATES[1].pageId },
    action: 'access',
  });
  const salesRev = useCan({
    resource: { type: 'page', id: REVIEW_ENTRY_CANDIDATES[2].pageId },
    action: 'access',
  });
  const reqRev = useCan({
    resource: { type: 'page', id: REVIEW_ENTRY_CANDIDATES[3].pageId },
    action: 'access',
  });
  const peopleRev = useCan({
    resource: { type: 'page', id: REVIEW_ENTRY_CANDIDATES[4].pageId },
    action: 'access',
  });

  const reviewChecks = [procRev, whRev, salesRev, reqRev, peopleRev];
  const firstReviewIdx = reviewChecks.findIndex(
    (c) => !c.isPending && c.can,
  );
  const reviewPending = reviewChecks.some((c) => c.isPending);

  const baseAccess = [
    usersAccess,
    rolesAccess,
    defaultAccessAccess,
    identityPreviewAccess,
    positionPermAccess,
    dingtalkAccess,
    auditCenterAccess,
  ];
  const visible: {
    id: string;
    path: string;
    icon: typeof Users;
    titleKey: string;
    hintKey: string;
  }[] = baseEntries.filter((_, index) => {
    const { can, isPending } = baseAccess[index];
    return !isPending && can;
  });

  if (firstReviewIdx >= 0) {
    visible.push({
      id: 'review-settings',
      path: REVIEW_ENTRY_CANDIDATES[firstReviewIdx].path,
      icon: ClipboardCheck,
      titleKey: 'reviewSettings.hubTitle',
      hintKey: 'reviewSettings.hubHint',
    });
  }

  const pending =
    baseAccess.some(({ isPending }) => isPending) ||
    (firstReviewIdx < 0 && reviewPending);

  return (
    <PageContainer className='max-w-4xl'>
      <PageHeader
        title={t('settingsHub.title')}
        description={t('settingsHub.description')}
      />
      {pending ? null : visible.length === 0 ? (
        <p className='py-8 text-sm text-muted-foreground'>
          {t('settingsHub.empty')}
        </p>
      ) : (
        <div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-3'>
          {visible.map((entry) => {
            const Icon = entry.icon;
            return (
              <Link
                key={entry.id}
                to={entry.path}
                className='group rounded-xl transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none'
              >
                <Card className='h-full'>
                  <CardHeader>
                    <Icon className='mb-2 size-5 text-primary' />
                    <CardTitle className='flex items-center justify-between gap-2'>
                      {t(entry.titleKey)}
                      <ArrowRight className='size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5' />
                    </CardTitle>
                    <CardDescription>{t(entry.hintKey)}</CardDescription>
                  </CardHeader>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </PageContainer>
  );
}
