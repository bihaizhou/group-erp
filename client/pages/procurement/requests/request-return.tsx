import type { Decision } from './current-return.js';
import { useTranslation } from '@nocobase/i18n/client';
import { LongText } from '#components/long-text';
import { StatusBadge } from '#components/status-badge';

export function ReturnedStatus() {
  const { t } = useTranslation();
  return (
    <StatusBadge tone='warning'>{t('reviewAudit.states.returned')}</StatusBadge>
  );
}

export function RequestReturnNote({
  decision,
  editing,
}: {
  decision?: Decision;
  editing?: boolean;
}) {
  const { t } = useTranslation();
  if (!decision || (!editing && !decision.reason?.trim())) return null;
  return (
    <section className='flex min-w-0 flex-col gap-1 rounded-lg border border-(--status-warning)/20 bg-(--status-warning-background) px-3 py-2 text-sm'>
      <div className='flex items-center gap-2 font-medium'>
        {editing && <ReturnedStatus />}
        {decision.reason?.trim() && t('enterprise.inbox.returnReason')}
      </div>
      {decision.reason?.trim() && (
        <LongText className='[overflow-wrap:anywhere]'>
          {decision.reason}
        </LongText>
      )}
    </section>
  );
}
