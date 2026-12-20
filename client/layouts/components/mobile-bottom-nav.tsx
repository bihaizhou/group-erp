import type { ReactElement } from 'react';
import { useMobileWorkspace } from '../../hooks/use-mobile-workspace.js';
import { Link, useLocation } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { Bell, FileCheck2, Home, UserRound } from 'lucide-react';
import { OPEN_ACCOUNT_CENTER_EVENT } from '#components/account-center-dialog';

export function MobileBottomNav(): ReactElement | null {
  const isMobile = useMobileWorkspace();
  const { t } = useTranslation();
  const location = useLocation();

  if (!isMobile) return null;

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
      <Link
        to='/inbox?tab=approvals'
        aria-current={isApprovals ? 'page' : undefined}
        className={`${baseCls} ${
          isApprovals ? 'text-primary' : 'text-muted-foreground'
        }`}
      >
        <FileCheck2 className='size-5' />
        <span>{t('enterprise.mobileNav.approvals')}</span>
      </Link>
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
