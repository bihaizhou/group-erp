import { useSyncExternalStore, type ReactElement } from 'react';
import { Link, useLocation } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { Bell, FileCheck2, Home, UserRound } from 'lucide-react';
import { OPEN_ACCOUNT_CENTER_EVENT } from '#components/account-center-dialog';

const MOBILE_MEDIA_QUERY = '(max-width: 639px)';

function subscribeMobileMedia(callback: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mql = window.matchMedia(MOBILE_MEDIA_QUERY);
  mql.addEventListener('change', callback);
  return () => mql.removeEventListener('change', callback);
}

function getMobileMediaSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(MOBILE_MEDIA_QUERY).matches;
}

/**
 * Sticky bottom navigation bar rendered strictly on mobile viewports (<640px,
 * optimized for DingTalk Mobile Workbench screens) so managers and frontline
 * staff can switch between Home, Approvals, Notifications, and Account Center
 * with one thumb tap without polluting desktop accessibility landmarks.
 */
export function MobileBottomNav(): ReactElement | null {
  const isMobile = useSyncExternalStore(
    subscribeMobileMedia,
    getMobileMediaSnapshot,
    () => false,
  );
  const { t } = useTranslation();
  const location = useLocation();

  if (!isMobile) return null;

  const search = new URLSearchParams(location.search);
  const isHome = location.pathname === '/';
  const isApprovals =
    location.pathname === '/inbox' && search.get('tab') === 'approvals';
  const isInbox = location.pathname === '/inbox' && !isApprovals;

  const baseCls =
    'flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors';

  return (
    <nav
      aria-label={t('enterprise.mobileNav.ariaLabel')}
      className='fixed inset-x-0 bottom-0 z-20 flex items-center border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden'
    >
      <Link
        to='/'
        className={`${baseCls} ${
          isHome ? 'text-primary' : 'text-muted-foreground'
        }`}
      >
        <Home className='size-4' />
        <span>{t('enterprise.mobileNav.home')}</span>
      </Link>
      <Link
        to='/inbox?tab=approvals'
        className={`${baseCls} ${
          isApprovals ? 'text-primary' : 'text-muted-foreground'
        }`}
      >
        <FileCheck2 className='size-4' />
        <span>{t('enterprise.mobileNav.approvals')}</span>
      </Link>
      <Link
        to='/inbox'
        className={`${baseCls} ${
          isInbox ? 'text-primary' : 'text-muted-foreground'
        }`}
      >
        <Bell className='size-4' />
        <span>{t('enterprise.mobileNav.inbox')}</span>
      </Link>
      <button
        type='button'
        onClick={() =>
          window.dispatchEvent(new CustomEvent(OPEN_ACCOUNT_CENTER_EVENT))
        }
        className={`${baseCls} text-muted-foreground`}
      >
        <UserRound className='size-4' />
        <span>{t('enterprise.mobileNav.account')}</span>
      </button>
    </nav>
  );
}
