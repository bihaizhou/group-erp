import { useTranslation } from '@nocobase/i18n/client';
import type {
  AppClientRegisteredRoute,
  AppClientRouteComponentModule,
} from '@nocobase/app-client/plugins';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { NamespaceScope } from '@nocobase/i18n/client';
import { type ReactElement, type ReactNode, useEffect, useState } from 'react';
import { Link, useInRouterContext, useLocation } from 'react-router';
import { ErrorBoundary } from 'react-error-boundary';

import { CompanyGate } from '../company/company-gate.js';
import { useDeclareCompanyScope } from '../company/company-route-scope.js';
import {
  companyLockForRoute,
  companyScopeForRoute,
} from '../company/route-scopes.js';
import { pagePermissionTitles } from '../pages/settings/page-permission-titles.js';
import { Loading } from '#components/loading';
import { Button } from '#components/ui/button';

export interface ClientRouteProps {
  readonly route: AppClientRegisteredRoute;
}

export function ClientRoute({ route }: ClientRouteProps): ReactElement {
  const { authz, componentLoader } = route;
  const endpoint = companyScopeForRoute(route.path),
    locked = companyLockForRoute(route.path);
  const checkAccess = authz !== 'skip';
  const { can: allowed, isPending: accessLoading } = useCan(
    authz === 'skip' ? undefined : authz,
  );
  const [componentModule, setComponentModule] =
    useState<AppClientRouteComponentModule>();
  const [loadError, setLoadError] = useState<unknown>();

  useEffect(() => {
    if (checkAccess && !allowed) return;
    let active = true;

    componentLoader!().then(
      (module) => {
        if (active) {
          setComponentModule(module);
          setLoadError(undefined);
        }
      },
      (error: unknown) => {
        if (active) {
          setLoadError(error);
        }
      },
    );

    return () => {
      active = false;
    };
  }, [allowed, checkAccess, componentLoader]);

  if (loadError) {
    return <ClientPageError route={route} />;
  }

  if (checkAccess && accessLoading) return <ClientPageLoading />;
  if (checkAccess && !allowed) return <ClientPageDenied route={route} />;

  if (!componentModule) {
    return <ClientPageLoading />;
  }

  const Component = componentModule.default;

  const page = (
    // The owning package is the page's namespace, so a plugin page translates with a bare useTranslation().
    <NamespaceScope ns={route.packageName}>
      <Component />
    </NamespaceScope>
  );
  return (
    <RouteErrorBoundary route={route}>
      <CompanyScopeDeclaration endpoint={endpoint} locked={locked} />
      {endpoint ? <CompanyGate endpoint={endpoint}>{page}</CompanyGate> : page}
    </RouteErrorBoundary>
  );
}

function RouteErrorBoundary({
  route,
  children,
}: {
  route: AppClientRegisteredRoute;
  children: ReactNode;
}): ReactElement {
  return useInRouterContext() ? (
    <RoutedErrorBoundary route={route}>{children}</RoutedErrorBoundary>
  ) : (
    <ErrorBoundary fallback={<ClientPageError route={route} />}>
      {children}
    </ErrorBoundary>
  );
}

function RoutedErrorBoundary({
  route,
  children,
}: {
  route: AppClientRegisteredRoute;
  children: ReactNode;
}): ReactElement {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary
      fallback={<ClientPageError route={route} />}
      resetKeys={[pathname]}
    >
      {children}
    </ErrorBoundary>
  );
}

function ClientPageDenied(inputProps: ClientRouteProps): ReactElement {
  const { t, i18n } = useTranslation();
  const { route } = inputProps;
  const titleKey =
    route.navigation?.title ??
    route.breadcrumb?.title ??
    pagePermissionTitles[route.name];
  const label = titleKey
    ? route.packageName && i18n.exists(titleKey, { ns: route.packageName })
      ? t(titleKey, { ns: route.packageName })
      : i18n.exists(titleKey)
        ? t(titleKey)
        : titleKey
    : t('status.thisPage', { defaultValue: '当前页面' });

  return (
    <section
      data-access-denied='true'
      className='grid min-h-[calc(100svh-4rem)] place-items-center px-6'
    >
      <section className='w-full max-w-lg space-y-4 text-center'>
        <h1 className='text-xl font-semibold'>
          {t('status.denied', { defaultValue: 'Access denied' })}
        </h1>
        <p className='text-sm text-muted-foreground'>
          {t('status.deniedDescription', {
            label,
            defaultValue: `You do not have permission to access ${label}.`,
          })}
        </p>
        <div>
          <Button
            variant='outline'
            nativeButton={false}
            render={<Link to='/' />}
          >
            {t('navigation.backHome', { defaultValue: '返回首页' })}
          </Button>
        </div>
      </section>
    </section>
  );
}

function ClientPageLoading(): ReactElement {
  const { t } = useTranslation();

  return (
    <Loading
      className='min-h-[calc(100svh-4rem)]'
      label={t('status.loadingPage', { defaultValue: 'Loading page' })}
    />
  );
}

function ClientPageError(inputProps: ClientRouteProps): ReactElement {
  const { t } = useTranslation();
  const { route } = inputProps;

  return (
    <section className='grid min-h-[calc(100svh-4rem)] place-items-center px-6'>
      <section className='w-full max-w-lg space-y-4 text-center'>
        <h1 className='text-xl font-semibold'>
          {t('status.pageFailed', { defaultValue: 'Unable to load page' })}
        </h1>
        <p className='text-sm text-muted-foreground'>
          {t('status.routeFailedDescription', {
            label: route.name,
            packageName: route.packageName,
            defaultValue: `Route ${route.name} from ${route.packageName} could not be loaded.`,
          })}
        </p>
        <Button onClick={() => window.location.reload()}>
          {t('status.retry', { defaultValue: 'Retry' })}
        </Button>
      </section>
    </section>
  );
}

function CompanyScopeDeclaration({
  endpoint,
  locked,
}: {
  endpoint: string | undefined;
  locked: boolean;
}): ReactElement | null {
  return useInRouterContext() ? (
    <DeclareAtLocation endpoint={endpoint} locked={locked} />
  ) : null;
}

function DeclareAtLocation({
  endpoint,
  locked,
}: {
  endpoint: string | undefined;
  locked: boolean;
}): null {
  const { pathname } = useLocation();
  useDeclareCompanyScope(pathname, endpoint, locked);
  return null;
}
