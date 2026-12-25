import { ApiError } from '@nocobase/app-server/router';
import type { RepositoryRecord } from '@nocobase/db';
import type { ExecutionRecords } from './execution-records.js';
import type { ExecutionReviewService } from './execution-review-service.js';
import type { ExecutionKind } from './execution-workflow.js';
import type { MaterialPolicies } from './material-service.js';
import {
  executionActor,
  executionText as text,
  executionWrite,
} from './execution-access.js';
import { inventoryError as fail, stockMicros } from './inventory-quantity.js';
import { executionRules } from './execution-workflow.js';
import {
  isConfirmedShiftReportStockDocument,
  stockDocumentRequiresReview,
} from './warehouse-review-policy.js';

const states: Record<string, readonly string[]> = {
  update: ['draft', 'counting'],
  submit: ['draft', 'counting'],
  approve: ['pending'],
  return: ['pending'],
  withdraw: ['pending'],
  revise: ['approved'],
  cancel: ['draft', 'counting', 'pending', 'approved'],
  reassign: ['pending'],
  copy: [
    'draft',
    'pending',
    'approved',
    'inExecution',
    'partiallyFulfilled',
    'fulfilled',
    'completed',
    'closed',
    'posted',
    'cancelled',
  ],
  start: ['draft'],
  post: ['draft', 'approved'],
  dispatch: ['approved'],
  receive: ['approved'],
  discrepancy: ['approved'],
  initial: ['draft'],
  loss: ['draft'],
  productionReceipt: ['draft'],
  productionIssue: ['draft'],
  quality: ['draft'],
  reverse: ['draft', 'posted'],
};
/** Read-only hints. Every mutation independently repeats its actual guards. */
export async function executionCapabilities(
  records: ExecutionRecords,
  reviews: ExecutionReviewService,
  kind: ExecutionKind,
  id: string,
  actorId: string,
  p: MaterialPolicies,
  decisions: Record<string, MaterialPolicies | null>,
  checkType?: (head: RepositoryRecord) => Promise<void>,
) {
  const c = records.db.connection(),
    head = await records.head(c, kind, id, p),
    actions: Record<
      string,
      { visible: boolean; enabled: boolean; reason?: string }
    > = {};
  await executionActor(c, records.users, actorId);
  const stockDocRequiresReview =
    kind === 'stockDocuments'
      ? await stockDocumentRequiresReview(c, head)
      : false;
  const linkedShift =
    kind === 'stockDocuments' &&
    !stockDocRequiresReview &&
    (await isConfirmedShiftReportStockDocument(c, head));
  let typeAllowed = true;
  if (kind === 'stockDocuments' && checkType) {
    try {
      await checkType(head);
    } catch (error) {
      if (!(error instanceof ApiError) || ![403, 404].includes(error.code))
        throw error;
      typeAllowed = false;
    }
  }
  let lines: Awaited<ReturnType<ExecutionRecords['lines']>> | undefined;
  for (const [action, permission] of Object.entries(decisions)) {
    if (
      !permission ||
      (!typeAllowed &&
        ['post', 'update', 'copy', 'submit', 'cancel'].includes(action)) ||
      (linkedShift && ['copy', 'update', 'cancel'].includes(action))
    ) {
      actions[action] = { visible: false, enabled: false };
      continue;
    }
    try {
      await records.head(c, kind, id, permission);
      await executionWrite(
        c,
        kind,
        { updatedBy: actorId },
        permission,
        action === 'copy' ? 'create' : 'update',
        action === 'copy' ? undefined : id,
      );
      actions[action] = {
        visible: true,
        enabled: false,
        reason: 'STOCK_ACTION_UNAVAILABLE',
      };
      if (!states[action]?.includes(text(head.status))) continue;
      if (action === 'copy') {
        if (
          (kind === 'stockTransfers' || kind === 'stockCounts') &&
          head.status !== 'cancelled'
        )
          return fail('STOCK_COPY_NOT_CANCELLED');
        if (kind === 'stockDocuments' && head.kind === 'countAdjustment')
          continue;
      }
      if (
        kind === 'stockCounts' &&
        action === 'submit' &&
        head.status !== 'counting'
      )
        continue;
      if (kind === 'stockCounts' && action === 'submit') {
        lines ??= await records.lines(c, kind, id);
        for (const line of lines) {
          if (line.actualQuantity === null || !line.countedBy)
            return fail('STOCK_COUNT_INCOMPLETE');
          if (
            stockMicros(text(line.actualQuantity)) !==
              stockMicros(text(line.baselineQuantity)) &&
            !text(line.reason).trim()
          )
            return fail('STOCK_COUNT_REASON_REQUIRED');
        }
      }
      if (
        kind === 'stockTransfers' &&
        head.status === 'approved' &&
        ['dispatch', 'receive', 'discrepancy', 'cancel', 'revise'].includes(
          action,
        )
      ) {
        lines ??= await records.lines(c, kind, id);
        if (
          !head.approvedVersionId &&
          ['dispatch', 'receive', 'discrepancy'].includes(action)
        ) {
          actions[action] = {
            visible: false,
            enabled: false,
            reason: 'TRANSFER_APPROVAL_MISSING',
          };
          continue;
        }
        const inTransit = lines.some(
          (line) =>
            stockMicros(text(line.dispatchedQuantity)) >
            stockMicros(text(line.receivedQuantity)) +
              stockMicros(text(line.discrepancyQuantity)),
        );
        if (inTransit && ['cancel', 'revise'].includes(action))
          return fail('STOCK_TRANSFER_IN_TRANSIT');
        if (!inTransit && ['receive', 'discrepancy'].includes(action))
          return fail('STOCK_SOURCE_REMAINING_EXCEEDED');
        if (
          action === 'dispatch' &&
          !lines.some(
            (line) =>
              stockMicros(text(line.baseQuantity)) >
              stockMicros(text(line.dispatchedQuantity)),
          )
        )
          return fail('STOCK_SOURCE_REMAINING_EXCEEDED');
      }
      if (kind === 'stockDocuments') {
        if (
          [
            'submit',
            'approve',
            'return',
            'withdraw',
            'reassign',
            'revise',
          ].includes(action) &&
          !stockDocRequiresReview &&
          !(
            head.status === 'pending' &&
            ['approve', 'return', 'withdraw', 'reassign'].includes(action)
          )
        )
          continue;
        if (
          action === 'post' &&
          (stockDocRequiresReview
            ? head.status !== 'approved'
            : head.status !== 'draft' && head.status !== 'approved')
        )
          continue;
      }
      if (
        action === 'withdraw' &&
        head.createdBy !== actorId &&
        head.submittedBy !== actorId
      )
        returnUnavailable();
      if (
        ['approve', 'return'].includes(action) &&
        !(await reviews.canReview(c, kind, head, actorId))
      )
        returnUnavailable();
      if (action === 'submit') {
        // The parameter store opens its own transaction, so this read cannot
        // reuse the request connection.
        const settings = await records.db.transaction((tx) =>
          reviews.settings(tx, kind, text(head.subjectId)),
        );
        if (!executionRules.safeParse(settings.values).success)
          return fail('STOCK_REVIEW_NOT_CONFIGURED');
      }
      if (action === 'reassign')
        await reviews.requireVacantReview(c, kind, head);
      actions[action] = { visible: true, enabled: true };
    } catch (error) {
      if (error instanceof ApiError)
        actions[action] = {
          visible: error.code !== 404,
          enabled: false,
          reason: error.reason,
        };
      else throw error;
    }
  }
  const posting =
    kind === 'stockDocuments' && head.status === 'posted'
      ? await c.repository('stockPostings').findOne({
          filter: { documentId: id, subjectId: text(head.subjectId) },
        })
      : null;
  return {
    ...(kind === 'stockDocuments'
      ? { typeAllowed, linkedShift, requiresReview: stockDocRequiresReview }
      : {}),
    recordRevision: Number(head.revision),
    lifecycleVersion: Number(head.lifecycleVersion),
    ...(posting
      ? {
          alreadyReversed: await c.repository('stockPostings').exists({
            filter: { reversesPostingId: text(posting.id) },
          }),
        }
      : {}),
    actions,
  };
  function returnUnavailable(): never {
    return fail('STOCK_ACTION_UNAVAILABLE');
  }
}
