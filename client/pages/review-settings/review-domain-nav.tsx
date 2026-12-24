import { Link, useLocation } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { cn } from 'cn';

const DOMAINS = [
  {
    pageId: 'procurement-review-settings',
    path: '/functions/procurement/settings',
    labelKey: 'reviewSettings.navProcurement',
  },
  {
    pageId: 'requisitions-review-settings',
    path: '/functions/requisitions/settings',
    labelKey: 'reviewSettings.navRequisitions',
  },
  {
    pageId: 'warehouse-review-settings',
    path: '/functions/warehouse/settings',
    labelKey: 'reviewSettings.navWarehouse',
  },
  {
    pageId: 'sales-review-settings',
    path: '/functions/sales/settings',
    labelKey: 'reviewSettings.navSales',
  },
  {
    pageId: 'people-approval-settings',
    path: '/functions/personnel/approval-settings',
    labelKey: 'reviewSettings.navPeople',
  },
  {
    pageId: 'position-permissions',
    path: '/organization/position-permissions',
    labelKey: 'reviewSettings.navPositionPermissions',
  },
] as const;

export function ReviewDomainNav() {
  const { t } = useTranslation();
  const location = useLocation();
  const c0 = useCan({
    resource: { type: 'page', id: DOMAINS[0].pageId },
    action: 'access',
  });
  const c1 = useCan({
    resource: { type: 'page', id: DOMAINS[1].pageId },
    action: 'access',
  });
  const c2 = useCan({
    resource: { type: 'page', id: DOMAINS[2].pageId },
    action: 'access',
  });
  const c3 = useCan({
    resource: { type: 'page', id: DOMAINS[3].pageId },
    action: 'access',
  });
  const c4 = useCan({
    resource: { type: 'page', id: DOMAINS[4].pageId },
    action: 'access',
  });
  const c5 = useCan({
    resource: { type: 'page', id: DOMAINS[5].pageId },
    action: 'access',
  });
  const checks = [c0, c1, c2, c3, c4, c5];

  const visible = DOMAINS.filter((_, idx) => {
    const check = checks[idx];
    return !check.isPending && check.can;
  });

  if (visible.length <= 1) return null;

  return (
    <nav
      aria-label={t('reviewSettings.hubTitle')}
      className='mb-4 flex flex-wrap gap-1.5 rounded-lg border bg-muted/30 p-1.5'
    >
      {visible.map((item) => {
        const active = location.pathname.endsWith(item.path);
        return (
          <Link
            key={item.path}
            to={{ pathname: item.path, search: location.search }}
            className={cn(
              'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              active
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:bg-background/60 hover:text-foreground',
            )}
          >
            {t(item.labelKey)}
          </Link>
        );
      })}
    </nav>
  );
}
