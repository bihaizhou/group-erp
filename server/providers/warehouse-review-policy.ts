import type { DatabaseConnection, RepositoryRecord } from '@nocobase/db';
import { executionText as text } from './execution-access.js';
import { executionRuleGroup } from './execution-workflow.js';
import { reviewScope } from './review-scope.js';

const alwaysControlled = new Set(['loss', 'transferDiscrepancy']);
const productionKinds = new Set(['productionReceipt', 'productionIssue']);

async function hasStockDocumentReviewRules(
  c: DatabaseConnection,
  subjectId: string,
): Promise<boolean> {
  if (!subjectId) return false;
  try {
    const rule = await c.repository('supplyChainParameterHeads').findOne({
      filter: {
        scope: reviewScope('stockDocuments', subjectId),
        groupKey: executionRuleGroup.key,
      },
    });
    return Boolean(
      rule &&
        Number(rule.revision ?? 0) > 0 &&
        text(rule.status) !== 'inactive',
    );
  } catch {
    return false;
  }
}

/**
 * Returns true when a `productionReceipt` or `productionIssue` document is
 * backed by a confirmed production shift report and explicitly linked from
 * that report's outputs or material consumption rows.
 *
 * Because the shift report itself has already been confirmed by a production
 * approver (with self-approval prohibited), these documents skip secondary
 * warehouse approval and go straight to warehouse verification & posting.
 * Manually created production receipts/issues without a confirmed shift report
 * link remain controlled and still require warehouse review.
 */
export async function isConfirmedShiftReportStockDocument(
  c: DatabaseConnection,
  head: RepositoryRecord,
): Promise<boolean> {
  if (!productionKinds.has(text(head.kind))) return false;
  const evidence = head.productionEvidence as
    { shiftReportId?: unknown } | null | undefined;
  const shiftReportId = text(evidence?.shiftReportId);
  if (!shiftReportId) return false;
  const docId = text(head.id);
  if (!docId) return false;
  const report = await c.repository('prdShiftReports').findOne({
    filter: {
      id: shiftReportId,
      subjectId: text(head.subjectId),
      status: 'confirmed',
    },
  });
  if (!report) return false;
  const [linkedOutput, linkedMaterial] = await Promise.all([
    c.repository('prdShiftReportOutputs').exists({
      filter: { reportId: shiftReportId, stockDocumentId: docId },
    }),
    c.repository('prdShiftReportMaterials').exists({
      filter: { reportId: shiftReportId, stockDocumentId: docId },
    }),
  ]);
  return linkedOutput || linkedMaterial;
}

export async function isRecordedWeighbillStockDocument(
  c: DatabaseConnection,
  head: RepositoryRecord,
): Promise<boolean> {
  if (text(head.kind) !== 'productionReceipt') return false;
  const docId = text(head.id);
  if (!docId) return false;
  const weighbill = await c.repository('prdSlagWeighbills').findOne({
    filter: {
      subjectId: text(head.subjectId),
      stockDocumentId: docId,
    },
  });
  return Boolean(weighbill && text(weighbill.status) !== 'void');
}

export async function stockDocumentRequiresReview(
  c: DatabaseConnection,
  head: RepositoryRecord,
): Promise<boolean> {
  const kind = text(head.kind);
  if (alwaysControlled.has(kind)) return true;
  if (kind === 'initial') {
    return hasStockDocumentReviewRules(c, text(head.subjectId));
  }
  if (productionKinds.has(kind)) {
    if (await isConfirmedShiftReportStockDocument(c, head)) return false;
    if (
      kind === 'productionReceipt' &&
      (await isRecordedWeighbillStockDocument(c, head))
    ) {
      return false;
    }
    return true;
  }
  return false;
}
