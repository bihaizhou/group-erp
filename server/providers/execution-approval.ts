import type { DatabaseConnection, DatabaseManager } from '@nocobase/db';
import type { ApprovalStageState } from './approval-orchestrator.js';
import type { ExecutionKind } from './execution-workflow.js';
import { executionText as text } from './execution-access.js';

export const stockKindsByDirection = {
  inbound: [
    'purchaseReceipt',
    'productionReceipt',
    'salesReturn',
    'issueReturn',
    'transferReceipt',
    'initial',
    'qualityTransfer',
    'reversal',
    'countAdjustment',
  ],
  outbound: [
    'salesShipment',
    'purchaseReturn',
    'issue',
    'productionIssue',
    'transferDispatch',
    'loss',
    'transferDiscrepancy',
  ],
};

export const stockDirection = (kind: unknown) =>
  stockKindsByDirection.outbound.includes(text(kind)) ? 'outbound' : 'inbound';

// Fire responses intentionally contain only identity and version fields. Resolve
// routing inside the server without adding private fields to that response.
export async function executionSubmission(
  db: DatabaseManager,
  kind: ExecutionKind,
  id: string,
  revision: unknown,
) {
  const head = await db.repository(kind).findOne({
    filter: { id, status: 'pending', revision: Number(revision) },
  });
  if (!head) return null;
  const task = await db.repository('executionReviewTasks').findOne({
    filter: {
      documentId: id,
      kind,
      subjectId: text(head.subjectId),
      status: 'pending',
      versionId: text(head.submittedVersionId),
      round: Number(head.reviewRound),
    },
  });
  const approvers = Array.isArray(task?.candidates)
    ? task.candidates.map(text).filter(Boolean)
    : [];
  if (!task || !approvers.length) return null;
  return {
    code: text(head.code),
    subjectId: text(head.subjectId),
    stockKind: text(head.kind),
    amount: text(head.totalAmount) || null,
    explicitApproverIds: approvers,
    executionReviewTaskId: text(task.id),
  };
}

// Only the default, single-step process tracks the execution task directly.
// Never rewrite a configured flow, a countersignature or a different round.
export async function syncExecutionReview(
  c: DatabaseConnection,
  task: Record<string, unknown>,
  candidates: readonly string[],
) {
  const instance = await c.repository('erpApprovalInstances').findOne({
    filter: {
      entityId: text(task.documentId),
      subjectId: text(task.subjectId),
      status: 'pending',
      totalStages: 1,
      currentStageIndex: 0,
    },
  });
  if (!instance) return;
  const stages = JSON.parse(
    text(instance.stagesSnapshotJson) || '[]',
  ) as ApprovalStageState[];
  const stage = stages[0];
  if (
    stages.length !== 1 ||
    stage?.executionReviewTaskId !== task.id ||
    stage.mode !== 'any' ||
    stage.status !== 'pending' ||
    stage.decisions.length
  )
    return;
  await c.repository('erpApprovalInstances').updateOne({
    filter: {
      id: text(instance.id),
      status: 'pending',
      stagesSnapshotJson: text(instance.stagesSnapshotJson),
    },
    values: {
      stagesSnapshotJson: JSON.stringify([
        { ...stage, approverUserIds: candidates },
      ]),
      currentApproverIdsJson: JSON.stringify(candidates),
      updatedAt: new Date().toISOString(),
    },
  });
}
