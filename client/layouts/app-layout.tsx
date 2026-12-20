import { useSyncServerLocale } from '@nocobase/app-plugin-i18n/client';
import { useAuthentication } from '@nocobase/app-plugin-authentication/client';
import { ChatProvider } from '@nocobase/app-plugin-agents/client/chat';
import type { ReactElement } from 'react';
import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { ErrorBoundary } from 'react-error-boundary';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';

import { AccountCenterDialog } from '#components/account-center-dialog';
import { BrandWatermark } from '#components/brand-watermark';
import { Breadcrumbs } from '#components/breadcrumbs';
import { CommandPalette } from '#components/command-palette';

import { RouteTreeProvider } from '../routing/route-context.js';

import { FloatingChat } from '../agents/floating-chat.js';

import { PageBreadcrumbProvider } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { LayoutHeader } from './components/layout-header.js';
import { CompanyScopeMemory } from './components/company-scope-memory.js';
import {
  AppSidebar,
  AppSidebarProvider,
  AppSidebarToggle,
} from './components/app-sidebar.js';
import { NavigationMenu } from './components/navigation-menu.js';
import { ArrowLeft, Monitor } from 'lucide-react';
import { UserMenu } from './components/user-menu.js';
import { useMobileWorkspace } from '../hooks/use-mobile-workspace.js';
import { supportsMobileTask } from '#lib/mobile-tasks';
import { HeaderActions } from './components/header-actions.js';
import { CompanySwitcher } from './components/company-switcher.js';
import { IdentityPreviewBanner } from './components/identity-preview-banner.js';
import { MobileBottomNav } from './components/mobile-bottom-nav.js';
import { AppSidebarFooter } from './components/sidebar-footer.js';
import {
  useRouteNavigation,
  selectedNavigationId,
} from '../routing/route-navigation.js';

export interface AppLayoutProps {
  readonly routes: readonly AppClientRegisteredRoute[];
}

export function AppLayout({ routes }: AppLayoutProps): ReactElement {
  // The browser decides what it renders; this tells the server the same language so its messages match.
  useSyncServerLocale();

  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const mobile = useMobileWorkspace();
  const desktopOnly =
    mobile && !supportsMobileTask(location.pathname, location.search);
  const home = location.pathname === '/';
  const inbox = location.pathname === '/inbox';
  const { session } = useAuthentication();
  const { items: menuItems, denied } = useRouteNavigation(routes);
  const selectedKey = selectedNavigationId(routes, location.pathname, denied);
  const navigationLabel = t('navigation.label', {
    defaultValue: 'Application navigation',
  });

  return (
    // The shell owns the business route tree used by its pages and navigation.
    <ErrorBoundary
      fallback={
        <div className='grid min-h-svh place-items-center p-6 text-center'>
          <div className='space-y-3'>
            <p className='text-sm text-muted-foreground'>
              {t('status.pageFailed', { defaultValue: 'Unable to load page' })}
            </p>
            <button
              type='button'
              className='rounded-md border px-3 py-1.5 text-sm'
              onClick={() => window.location.reload()}
            >
              {t('status.retry', { defaultValue: 'Retry' })}
            </button>
          </div>
        </div>
      }
    >
      <RouteTreeProvider routes={routes}>
        <ChatProvider available memoryScope={session?.user?.id}>
          <PageBreadcrumbProvider>
            {!desktopOnly && <CompanyScopeMemory />}
            <AppSidebarProvider>
              {!mobile && (
                <AppSidebar
                  label={navigationLabel}
                  footer={<AppSidebarFooter />}
                >
                  <NavigationMenu
                    items={menuItems}
                    label={navigationLabel}
                    selectedKey={selectedKey}
                  />
                </AppSidebar>
              )}
              <div className='flex min-w-0 flex-1 flex-col'>
                {mobile ? (
                  <LayoutHeader
                    data-mobile-header
                    className='h-13 justify-between gap-2'
                  >
                    {home || (inbox && !desktopOnly) ? (
                      <span className='pl-1 text-lg font-semibold'>
                        {t(
                          home
                            ? 'enterprise.mobileNav.home'
                            : new URLSearchParams(location.search).get(
                                  'tab',
                                ) === 'approvals'
                              ? 'enterprise.mobileNav.approvals'
                              : 'enterprise.mobileNav.inbox',
                        )}
                      </span>
                    ) : (
                      <div className='flex min-w-0 items-center gap-1'>
                        <button
                          type='button'
                          className='grid size-11 shrink-0 place-items-center rounded-md active:bg-muted'
                          aria-label={t('enterprise.mobileNav.back')}
                          onClick={() => {
                            if (
                              ((window.history.state as { idx?: number } | null)
                                ?.idx ?? 0) > 0
                            )
                              void navigate(-1);
                            else void navigate('/', { replace: true });
                          }}
                        >
                          <ArrowLeft className='size-5' />
                        </button>
                        {!desktopOnly && <CompanySwitcher />}
                      </div>
                    )}
                    <UserMenu />
                  </LayoutHeader>
                ) : (
                  <LayoutHeader className='sticky top-0 z-40 gap-2 justify-between'>
                    <div className='flex min-w-0 flex-1 items-center gap-2 overflow-hidden sm:gap-3'>
                      <AppSidebarToggle />
                      <CompanySwitcher />
                      <div className='hidden h-5 w-px shrink-0 bg-border sm:block' />
                      {/* The current page's trail: the route tree's, or the one the page declares (`usePageBreadcrumb`). */}
                      <Breadcrumbs denied={denied} />
                    </div>
                    <HeaderActions />
                  </LayoutHeader>
                )}
                <IdentityPreviewBanner />
                {/* Keep the fixed mobile bar outside the containing block of every nested page. */}
                <main
                  data-mobile-workspace={mobile || undefined}
                  className='app-brand-surface relative isolate mb-[var(--erp-mobile-nav-height,0px)] min-w-0 flex-1 overflow-hidden'
                >
                  {!mobile && <BrandWatermark className='-z-10' />}
                  {/* main only positions; the page scrolls in here, so a child page layer laid over main is neither
              moved by the page's scrolling nor stretched by its height. */}
                  <div className='h-full overflow-y-auto'>
                    {desktopOnly ? (
                      <section className='mx-auto flex max-w-sm flex-col items-center px-6 py-14 text-center'>
                        <Monitor className='mb-5 size-10 text-primary' />
                        <h1 className='text-lg font-semibold'>
                          {t('enterprise.mobileNav.desktop')}
                        </h1>
                        <p className='mt-2 text-sm leading-6 text-muted-foreground'>
                          {t('enterprise.mobileNav.desktopHint')}
                        </p>
                        <Link
                          to='/'
                          replace
                          className='mt-6 rounded-lg bg-primary px-6 py-3 font-medium text-primary-foreground'
                        >
                          {t('enterprise.mobileNav.return')}
                        </Link>
                      </section>
                    ) : (
                      <Outlet />
                    )}
                  </div>
                </main>
              </div>
            </AppSidebarProvider>
          </PageBreadcrumbProvider>
          {!mobile && <FloatingChat />}
          {!mobile && <CommandPalette menuItems={menuItems} />}
          <AccountCenterDialog />
          <MobileBottomNav />
        </ChatProvider>
      </RouteTreeProvider>
    </ErrorBoundary>
  );
}
