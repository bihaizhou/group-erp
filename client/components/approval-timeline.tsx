import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  GitCommitHorizontal,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { Button } from '#components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import { StatusBadge } from '#components/status-badge';

interface TimelineStage {
  stageIndex: number;
  name: string;
  mode: 'any' | 'all';
  status: 'pending' | 'waiting' | 'approved' | 'rejected' | 'returned';
  approvers: { id: string; name: string }[];
  decisions: {
    userId: string;
    userName: string;
    action: string;
    comment?: string;
    at: string;
    onBehalfOfName?: string;
  }[];
}

interface TimelineHistoryRow {
  id: string;
  stageIndex: number;
  stageName: string;
  action: string;
  actorName: string;
  onBehalfOfName: string | null;
  comment: string | null;
  createdAt: string;
}

interface TimelinePayload {
  data: {
    instance: {
      id: string;
      status: string;
      currentStageIndex: number;
      totalStages: number;
      initiatorName: string | null;
      slaDueAt: string | null;
      escalatedAt: string | null;
      completedAt: string | null;
    } | null;
    stages: TimelineStage[];
    history: TimelineHistoryRow[];
  };
}

/**
 * Reusable visual approval flow stepper + immutable audit timeline for any ERP
 * document detail page or inline drawer in the Unified Approval Center.
 */
export function ApprovalTimeline({
  domain,
  entityId,
  compact = false,
}: {
  domain: string;
  entityId: string;
  compact?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const api = useApiClient();

  const query = useQuery({
    retry: false,
    enabled: Boolean(domain && entityId),
    queryKey: ['approval-timeline', domain, entityId],
    queryFn: ({ signal }) =>
      api.request<TimelinePayload>({
        path: 'approvals/timeline',
        query: { domain, entityId },
        signal,
      }),
  });

  const data = query.data?.data;
  const instance = data?.instance ?? null;
  const stages = data?.stages ?? [];
  const history = data?.history ?? [];

  if (query.isLoading) return null;

  const content = (
    <div className='space-y-4'>
      {stages.length > 0 ? (
        <div className='flex flex-wrap items-start gap-2'>
          {instance?.initiatorName ? (
            <div className='flex items-center gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-xs'>
              <CheckCircle2 className='size-4 shrink-0 text-primary' />
              <div>
                <div className='font-medium'>
                  {t('enterprise.inbox.timeline.initiator')}
                </div>
                <div className='text-muted-foreground'>
                  {instance.initiatorName}
                </div>
              </div>
            </div>
          ) : null}
          {stages.map((st) => {
            const isApproved = st.status === 'approved';
            const isRejected =
              st.status === 'rejected' || st.status === 'returned';
            const isPending = st.status === 'pending';
            return (
              <div
                key={`${st.stageIndex}-${st.name}`}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                  isPending
                    ? 'border-primary/50 bg-primary/5'
                    : 'bg-muted/20'
                }`}
              >
                {isApproved ? (
                  <CheckCircle2 className='size-4 shrink-0 text-primary' />
                ) : isRejected ? (
                  <XCircle className='size-4 shrink-0 text-destructive' />
                ) : (
                  <Clock className='size-4 shrink-0 text-muted-foreground' />
                )}
                <div className='min-w-0'>
                  <div className='flex items-center gap-1.5 font-medium'>
                    <span>{st.name}</span>
                    <StatusBadge tone={isPending ? 'info' : 'neutral'} size='sm'>
                      {t(
                        st.mode === 'all'
                          ? 'enterprise.inbox.timeline.modeAll'
                          : 'enterprise.inbox.timeline.modeAny',
                      )}
                    </StatusBadge>
                  </div>
                  <div className='truncate text-muted-foreground'>
                    {st.approvers.map((a) => a.name).join('、') || '—'}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {instance?.slaDueAt ? (
        <div className='flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
          <Clock className='size-3.5' />
          <span>
            {t('enterprise.inbox.timeline.slaDue')}:{' '}
            {new Date(instance.slaDueAt).toLocaleString(i18n.language)}
          </span>
          {instance.escalatedAt ? (
            <StatusBadge tone='warning' size='sm'>
              {t('enterprise.inbox.action.escalate')}
            </StatusBadge>
          ) : null}
        </div>
      ) : null}

      {history.length > 0 ? (
        <ol className='space-y-2 border-l pl-4'>
          {history.map((h) => (
            <li key={h.id} className='relative text-xs'>
              <span className='bg-primary absolute -left-[21px] top-1 size-2.5 rounded-full' />
              <div className='flex flex-wrap items-center gap-1.5'>
                <span className='font-medium text-foreground'>
                  {h.actorName}
                </span>
                {h.onBehalfOfName ? (
                  <StatusBadge tone='info' size='sm'>
                    <UserCheck className='mr-0.5 inline size-3' />
                    {t('enterprise.inbox.delegatedBadge', {
                      name: h.onBehalfOfName,
                    })}
                  </StatusBadge>
                ) : null}
                <StatusBadge
                  tone={
                    h.action === 'approve'
                      ? 'success'
                      : h.action === 'reject' ||
                          h.action === 'return' ||
                          h.action === 'escalate'
                        ? 'warning'
                        : 'neutral'
                  }
                  size='sm'
                >
                  {t(`enterprise.inbox.action.${h.action}` as never, {
                    defaultValue: h.action,
                  })}
                </StatusBadge>
                {h.stageName ? (
                  <span className='text-muted-foreground'>{h.stageName}</span>
                ) : null}
                <span className='ml-auto text-muted-foreground'>
                  {h.createdAt
                    ? new Date(h.createdAt).toLocaleString(i18n.language)
                    : ''}
                </span>
              </div>
              {h.comment ? (
                <p className='mt-1 text-muted-foreground'>{h.comment}</p>
              ) : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className='text-xs text-muted-foreground'>
          {t('enterprise.inbox.timeline.empty')}
        </p>
      )}
    </div>
  );

  if (compact) {
    return (
      <div className='mt-3 rounded-lg border bg-muted/15 p-3'>{content}</div>
    );
  }

  return (
    <Card>
      <CardHeader className='pb-3'>
        <CardTitle className='flex items-center gap-2 text-base'>
          <GitCommitHorizontal className='size-4 text-primary' />
          {t('enterprise.inbox.timeline.title')}
          {instance ? (
            <StatusBadge
              tone={
                instance.status === 'approved'
                  ? 'success'
                  : instance.status === 'rejected' ||
                      instance.status === 'returned'
                    ? 'warning'
                    : 'info'
              }
            >
              {t(`enterprise.inbox.status.${instance.status}` as never, {
                defaultValue: instance.status,
              })}
            </StatusBadge>
          ) : null}
        </CardTitle>
      </CardHeader>
      <CardContent>{content}</CardContent>
    </Card>
  );
}

/**
 * Sticky bottom mobile H5 approval action bar optimized for DingTalk Mobile
 * Workbench screens so managers can approve/reject with one thumb tap.
 */
export function MobileApprovalBar({
  visible,
  busy = false,
  onApprove,
  onReject,
}: {
  visible: boolean;
  busy?: boolean;
  onApprove?: () => void;
  onReject?: () => void;
}) {
  const { t } = useTranslation();
  if (!visible || (!onApprove && !onReject)) return null;
  return (
    <div className='fixed inset-x-0 bottom-0 z-30 flex items-center gap-2 border-t bg-background/95 p-3 shadow-lg backdrop-blur sm:hidden'>
      {onReject ? (
        <Button
          type='button'
          variant='outline'
          disabled={busy}
          onClick={onReject}
          className='min-h-11 flex-1 border-destructive/40 text-destructive'
        >
          <XCircle className='size-4' />
          {t('enterprise.inbox.rejectOne')}
        </Button>
      ) : null}
      {onApprove ? (
        <Button
          type='button'
          disabled={busy}
          onClick={onApprove}
          className='min-h-11 flex-1'
        >
          <CheckCircle2 className='size-4' />
          {t('enterprise.inbox.approveOne')}
        </Button>
      ) : null}
    </div>
  );
}
