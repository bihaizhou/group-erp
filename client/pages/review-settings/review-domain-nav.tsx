import { Link, useLocation } from 'react-router';
import { cn } from 'cn';

const DOMAINS = [
  { path: '/functions/procurement/settings', label: '采购审核（申请 + 订单）' },
  { path: '/functions/requisitions/settings', label: '领用审核' },
  { path: '/functions/warehouse/settings', label: '仓库审核（出入库/调拨/盘库）' },
  { path: '/functions/sales/settings', label: '销售审核' },
  { path: '/functions/personnel/approval-settings', label: '人事审批' },
] as const;

export function ReviewDomainNav() {
  const location = useLocation();
  return (
    <nav
      aria-label='审批规则中心导航'
      className='mb-4 flex flex-wrap gap-1.5 rounded-lg border bg-muted/30 p-1.5'
    >
      {DOMAINS.map((item) => {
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
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
