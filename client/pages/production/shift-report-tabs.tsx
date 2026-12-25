import { Link, useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { ClipboardCheck, FileText } from 'lucide-react';

export function ShiftReportTabs({
  active,
  query,
}: {
  active: 'report' | 'records';
  query?: string;
}) {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const subjectId = params.get('subjectId');
  const suffix = query
    ? '?' + query
    : subjectId
      ? `?subjectId=${encodeURIComponent(subjectId)}`
      : '';
  const { can: canReport } = useCan({
    resource: { type: 'page', id: 'production-report' },
    action: 'access',
  });
  const { can: canRecords } = useCan({
    resource: { type: 'page', id: 'production-shift-reports' },
    action: 'access',
  });

  if (!canReport || !canRecords) return null;

  return (
    <div
      className='mb-4 inline-flex flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1'
      role='tablist'
    >
      <Link
        role='tab'
        aria-selected={active === 'report'}
        to={`/functions/production/report${suffix}`}
        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
          active === 'report'
            ? 'bg-background text-foreground shadow-xs'
            : 'text-muted-foreground hover:text-foreground'
        }`}
      >
        <ClipboardCheck className='size-4' />
        {t('production.shiftReportTabEntry')}
      </Link>
      <Link
        role='tab'
        aria-selected={active === 'records'}
        to={`/functions/production/shift-reports${suffix}`}
        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
          active === 'records'
            ? 'bg-background text-foreground shadow-xs'
            : 'text-muted-foreground hover:text-foreground'
        }`}
      >
        <FileText className='size-4' />
        {t('production.shiftReportTabRecords')}
      </Link>
    </div>
  );
}
