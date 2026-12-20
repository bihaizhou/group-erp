import { useState } from 'react';
import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '#components/ui/button';
import { useApprovalTimeline } from '#components/use-approval-timeline';

export const executionDomain = (kind: string) =>
  (
    ({
      purchaseOrders: 'po',
      salesOrders: 'so',
      inbounds: 'inbound',
      outbounds: 'outbound',
      stockTransfers: 'transfer',
      stockCounts: 'count',
    }) as Record<string, string>
  )[kind] ?? '';

interface Access {
  stageId?: string;
  canApprove?: boolean;
  canReturn?: boolean;
  hasNextStage?: boolean;
  alreadySigned?: boolean;
}
interface Capability {
  visible: boolean;
  enabled: boolean;
  reason?: string | null;
}

export function reviewCapability<T extends Capability>(
  action: string,
  cap: T | undefined,
  stage: Access | null,
  blocked: boolean,
) {
  if (action !== 'approve' && action !== 'return') return cap;
  if (blocked) return cap && { ...cap, enabled: false, reason: null };
  if (!stage) return cap;
  // Only the stage endpoint accepts intermediate signatures. Finalization and
  // return still require the document's own reviewer grant and row checks.
  if (stage.alreadySigned || !stage.stageId) return undefined;
  if (action === 'approve' && stage.canApprove && stage.hasNextStage)
    return { visible: true, enabled: true, reason: null };
  if (
    stage.hasNextStage ||
    !(action === 'approve' ? stage.canApprove : stage.canReturn)
  )
    return undefined;
  return cap;
}

export function useDocumentReview(
  domain: string,
  entityId?: string,
  action?: string,
) {
  const reviewing =
    action === undefined || action === 'approve' || action === 'return';
  const api = useApiClient(),
    cache = useQueryClient(),
    { t } = useTranslation();
  const query = useApprovalTimeline(domain, reviewing ? (entityId ?? '') : '');
  const data = query.data?.data;
  const stage = data?.instance?.status === 'pending' ? data.instance : null;
  const step = stage ? data?.stages[stage.currentStageIndex] : null;
  const waiting =
    reviewing && !!entityId && (query.isFetching || !data || query.isError);
  // Pin the first successful read for the open dialog, including a request
  // without a configured workflow. Never silently carry a comment to a new step.
  const fingerprint = JSON.stringify([
    domain,
    entityId,
    action,
    stage?.id,
    stage?.stageId,
    stage?.hasNextStage,
  ]);
  const [opened, setOpened] = useState<string>();
  if (action && reviewing && entityId && !waiting && opened === undefined)
    setOpened(fingerprint);

  const changed = opened !== undefined && opened !== fingerprint;
  const capability = (name: string, cap?: Capability) =>
    reviewCapability(name, cap, stage, waiting || changed);
  const intermediate =
    action === 'approve' &&
    stage?.canApprove === true &&
    stage.hasNextStage === true;
  const headers =
    reviewing && stage?.stageId
      ? { 'x-approval-stage': stage.stageId }
      : undefined;
  const advance = async (comment: string) => {
    if (!intermediate || !stage?.stageId || !entityId || waiting || changed)
      throw new Error(t('enterprise.inbox.reviewChanged'));
    const { data: vote } = await api.request<{
      data: {
        stageAdvanced: boolean;
        nextStageName?: string | null;
        readyForFinalApprove: boolean;
      };
    }>({
      path: 'approvals/stage-advance',
      method: 'POST',
      json: { domain, entityId, expectedStageId: stage.stageId, comment },
    });
    if (vote.readyForFinalApprove && !vote.stageAdvanced) {
      invalidate();
      throw new Error(t('enterprise.inbox.reviewChanged'));
    }
    return vote.stageAdvanced
      ? t('enterprise.inbox.stageAdvanced', { stage: vote.nextStageName ?? '' })
      : t('enterprise.inbox.waitingForSigners');
  };
  const invalidate = () => {
    void cache.invalidateQueries({
      queryKey: ['approval-timeline', domain, entityId],
    });
    for (const key of [
      'unified-approvals-pending',
      'unified-approvals-processed',
      'unified-approvals-initiated',
    ])
      void cache.invalidateQueries({ queryKey: [key] });
  };
  const note =
    reviewing &&
    !!entityId &&
    (query.isError ? (
      <div
        role='alert'
        className='flex flex-wrap items-center gap-2 text-sm text-destructive'
      >
        {t('enterprise.inbox.reviewFailed')}
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => void query.refetch()}
        >
          {t('enterprise.inbox.reviewRetry')}
        </Button>
      </div>
    ) : changed ? (
      <p role='alert' className='text-sm text-destructive'>
        {t('enterprise.inbox.reviewChanged')}
      </p>
    ) : stage &&
      step &&
      (stage.totalStages > 1 || step.mode === 'all' || stage.alreadySigned) ? (
      <div
        role='status'
        className='min-w-0 wrap-anywhere rounded-md bg-muted/50 px-3 py-2 text-sm'
      >
        <span className='font-medium'>
          {t('enterprise.inbox.reviewStep', {
            current: stage.currentStageIndex + 1,
            total: stage.totalStages,
            stage: step.name,
          })}
        </span>
        {step.mode === 'all' && (
          <span className='ml-2'>{t('enterprise.inbox.timeline.modeAll')}</span>
        )}
        {stage.alreadySigned && (
          <p>{t('enterprise.inbox.waitingForSigners')}</p>
        )}
        {!!stage.remainingApprovers?.length && (
          <p className='text-muted-foreground'>
            {t('enterprise.inbox.reviewWaiting', {
              names: stage.remainingApprovers.map((a) => a.name).join('、'),
            })}
          </p>
        )}
      </div>
    ) : null);
  return {
    capability,
    intermediate,
    headers,
    advance,
    invalidate,
    note,
    waiting,
    changed,
  };
}
