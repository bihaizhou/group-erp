import type { ReactElement } from 'react';
import { useApiClient } from '@nocobase/app-client';
import { useQuery } from '@tanstack/react-query';
import { useMobileWorkspace } from '../../hooks/use-mobile-workspace.js';
import { accessKey, useModuleAccess } from '../../hooks/use-module-access.js';
import { reviewChecks } from '#lib/approval-access';
import { Link, useLocation } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { Bell, FileCheck2, Home, UserRound } from 'lucide-react';
import { OPEN_ACCOUNT_CENTER_EVENT } from '#components/account-center-dialog';

function MobileBottomNavBar(): ReactElement {
  const { t } = useTranslation();
  const api = useApiClient();
  const location = useLocation();
  const { allowed, isPending } = useModuleAccess(reviewChecks);
  const canReview = reviewChecks.some((check) => allowed.has(accessKey(check)));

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
  const pendingTotal = Number(
    unifiedPending.data?.data && !Array.isArray(unifiedPending.data.data)
      ? (unifiedPending.data.data.total ?? 0)
      : 0,
  );
  const showApprovals = canReview || pendingTotal > 0;

  const search = new URLSearchParams(location.search);
  const isHome = location.pathname === '/';
  const isApprovals =
    location.pathname === '/inbox' && search.get('tab') === 'approvals';
  const isInbox =
    location.pathname === '/inbox' &&
    (!search.get('tab') || search.get('tab') === 'notifications');

  const baseCls =
    'flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium transition-colors';

  return (
    <nav
      aria-label={t('enterprise.mobileNav.ariaLabel')}
      className='fixed inset-x-0 bottom-0 z-20 flex items-center border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur'
    >
      <Link
        to='/'
        aria-current={isHome ? 'page' : undefined}
        className={`${baseCls} ${
          isHome ? 'text-primary' : 'text-muted-foreground'
        }`}
      >
        <Home className='size-5' />
        <span>{t('enterprise.mobileNav.home')}</span>
      </Link>
      {showApprovals ? (
        <Link
          to='/inbox?tab=approvals'
          aria-current={isApprovals ? 'page' : undefined}
          className={`${baseCls} ${
            isApprovals ? 'text-primary' : 'text-muted-foreground'
          }`}
        >
          <span className='relative'>
            <FileCheck2 className='size-5' />
            {pendingTotal > 0 ? (
              <span className='absolute -top-1.5 -right-2.5 min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] leading-4 font-semibold text-destructive-foreground'>
                {pendingTotal > 99 ? '99+' : pendingTotal}
              </span>
            ) : null}
          </span>
          <span>{t('enterprise.mobileNav.approvals')}</span>
        </Link>
      ) : null}
      <Link
        to='/inbox'
        aria-current={isInbox ? 'page' : undefined}
        className={`${baseCls} ${
          isInbox ? 'text-primary' : 'text-muted-foreground'
        }`}
      >
        <Bell className='size-5' />
        <span>{t('enterprise.mobileNav.inbox')}</span>
      </Link>
      <button
        type='button'
        onClick={() =>
          window.dispatchEvent(new CustomEvent(OPEN_ACCOUNT_CENTER_EVENT))
        }
        className={`${baseCls} text-muted-foreground`}
      >
        <UserRound className='size-5' />
        <span>{t('enterprise.mobileNav.account')}</span>
      </button>
    </nav>
  );
}

export function MobileBottomNav(): ReactElement | null {
  const isMobile = useMobileWorkspace();
  if (!isMobile) return null;
  return <MobileBottomNavBar />;
}
