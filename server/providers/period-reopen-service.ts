import type { InAppStore } from '@nocobase/app-plugin-notification-in-app/server';
import { ApiError } from '@nocobase/app-server/router';
import type { DatabaseManager } from '@nocobase/db';
import {
  checkIntermediateStageGate,
  expandApproversWithDelegations,
  onApprovalDecided,
} from './approval-orchestrator.js';
import { recordFinanceAudit, recordSystemAudit } from './finance-governance.js';

const text = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

// Finance and delegated inbox decisions must record a single vote and use
// the same transaction for the final period change and its audit record.
export async function decidePeriodReopen(
  database: DatabaseManager,
  params: {
    existing: Record<string, unknown>;
    userId: string;
    actorName: string;
    userIsRoot: boolean;
    input: {
      decision: 'approve' | 'reject';
      expectedStageIndex?: number;
      reason?: string;
    };
    inAppStore?: InAppStore;
    proxy?: boolean;
  },
) {
  const { existing, actorName, userIsRoot, input, inAppStore } = params;
  const id = text(existing.id);
  const subjectId = text(existing.subjectId);
  const period = text(existing.period);
  const decisionReason = input.reason?.trim() ?? '';
  const now = new Date().toISOString();
  return database.transaction(async (tx) => {
    // Serialize the decision with other requests before reading this stage.
    const claimed = await tx.repository('finPeriods').updateOne({
      filter: { id, status: 'reopen_pending' },
      values: { updatedAt: now },
    });
    const gate = await checkIntermediateStageGate(tx, 'period_reopen', id);
    if (
      !claimed.record ||
      !gate.instance ||
      !gate.currentStage ||
      gate.currentStage.status !== 'pending' ||
      text(gate.instance.subjectId) !== subjectId
    ) {
      throw new ApiError({
        status: 'ABORTED',
        domain: 'finance',
        reason: 'PERIOD_NOT_PENDING_REOPEN',
        message: '未找到对应的待审反结账流程，请刷新后核对。',
      });
    }
    if (
      input.expectedStageIndex != null &&
      gate.currentIdx !== input.expectedStageIndex
    ) {
      throw new ApiError({
        status: 'ABORTED',
        domain: 'finance',
        reason: 'REOPEN_STAGE_CHANGED',
        message: '反结账审批节点已变化，请刷新待办后重新核对。',
      });
    }
    const initiatorUserId = text(gate.instance.initiatorUserId);
    if (!userIsRoot && initiatorUserId === params.userId) {
      throw new ApiError({
        status: 'PERMISSION_DENIED',
        domain: 'finance',
        reason: 'SELF_APPROVAL_FORBIDDEN',
        message: '遵循财务四眼复核原则，反结账申请发起人不可自审自批。',
      });
    }
    const assigned = gate.currentStage.approverUserIds;
    const rawDelegated = assigned.includes(params.userId)
      ? undefined
      : (
          await expandApproversWithDelegations(tx, 'period_reopen', assigned)
        ).delegateToDelegator.get(params.userId);
    const delegated =
      rawDelegated && assigned.includes(rawDelegated.userId)
        ? rawDelegated
        : undefined;
    if (!userIsRoot && !assigned.includes(params.userId) && !delegated) {
      throw new ApiError({
        status: 'PERMISSION_DENIED',
        domain: 'finance',
        reason: 'NOT_STAGE_REVIEWER',
        message: '请由当前审批节点的复核人处理。',
      });
    }
    if (
      gate.currentStage.decisions.some(
        (d) =>
          (d.onBehalfOfUserId || d.userId) ===
          (delegated?.userId || params.userId),
      )
    ) {
      throw new ApiError({
        status: 'ABORTED',
        domain: 'finance',
        reason: 'REOPEN_ALREADY_REVIEWED',
        message: '已完成本节点复核，请等待其他审批人。',
      });
    }
    if (params.proxy) {
      await recordSystemAudit(tx, {
        subjectId,
        module: 'approvals',
        entityType: 'period_reopen',
        entityId: id,
        action: input.decision === 'approve' ? 'proxy_approve' : 'proxy_reject',
        actorId: params.userId,
        actorName,
        summary: `${actorName}${delegated ? `（代 ${delegated.name}）` : ''}通过受托/转交审批通道${input.decision === 'approve' ? '同意' : '驳回'} ${period}：${decisionReason}`,
      });
    }
    const result = await onApprovalDecided(
      database,
      {
        domain: 'period_reopen',
        entityId: id,
        subjectId,
        code: period,
        title: text(gate.instance.title),
        action: input.decision,
        actorUserId: params.userId,
        actorName,
        onBehalfOfUserId: delegated?.userId,
        onBehalfOfName: delegated?.name,
        comment: decisionReason || null,
        detailUrl: `/functions/finance?subjectId=${encodeURIComponent(subjectId)}`,
        initiatorUserId,
        inAppStore,
      },
      tx,
    );
    if (!result.fullyCompleted) {
      return {
        id,
        subjectId,
        period,
        status: 'reopen_pending',
        stageAdvanced: result.stageAdvanced,
        nextStageName: result.nextStageName ?? null,
      };
    }
    const approved = input.decision === 'approve';
    const status = approved ? 'open' : 'closed';
    const updated = await tx.repository('finPeriods').updateOne({
      filter: { id, status: 'reopen_pending' },
      values: {
        status,
        updatedAt: now,
        ...(approved
          ? { reopenedBy: params.userId, reopenedAt: now }
          : {
              reason: decisionReason
                ? `反结账驳回：${decisionReason}`
                : text(existing.reason),
            }),
      },
    });
    if (!updated.record) {
      throw new ApiError({
        status: 'ABORTED',
        domain: 'finance',
        reason: 'PERIOD_NOT_PENDING_REOPEN',
        message: '期间状态已变更，请刷新后重试。',
      });
    }
    await recordFinanceAudit(
      tx,
      {
        subjectId,
        entityType: 'period',
        entityId: id,
        entityNo: period,
        action: approved ? 'reopen_period' : 'reject_reopen',
        actorId: params.userId,
        reason: decisionReason || text(existing.reason),
        before: existing,
        after: updated.record,
      },
      true,
    );
    return {
      id,
      subjectId,
      period,
      status,
      stageAdvanced: false,
      ...(!approved ? { rejected: true } : {}),
    };
  });
}
