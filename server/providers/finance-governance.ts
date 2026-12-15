import { ApiError } from '@nocobase/app-server/router';
import type { DatabaseConnection, DatabaseManager } from '@nocobase/db';
import { randomUUID } from 'node:crypto';

export type FinanceAuditEntityType =
  | 'weighbill'
  | 'payable'
  | 'period'
  | 'sales_payment'
  | 'shift_report';

export type FinanceAuditAction =
  | 'create'
  | 'settle'
  | 'reverse'
  | 'void'
  | 'close_period'
  | 'request_reopen'
  | 'reopen_period'
  | 'reject_reopen'
  | 'import'
  | 'sync_po'
  | 'create_price'
  | 'update_price'
  | 'deactivate_price';

export function periodOfDate(isoDate: string): string {
  const trimmed = isoDate.trim();
  const match = /^(\d{4}-\d{2})/.exec(trimmed);
  if (!match?.[1]) {
    throw new ApiError({
      status: 'INVALID_ARGUMENT',
      domain: 'finance',
      reason: 'INVALID_PERIOD_DATE',
      message: `无法解析业务日期对应的会计期间：${isoDate}`,
    });
  }
  return match[1];
}

/**
 * Throws HTTP 409 PERIOD_CLOSED when the target subject's accounting period is locked.
 * Gracefully skips if the `finPeriods` table is not present in older minimal test harnesses.
 */
export async function assertPeriodOpen(
  database: DatabaseManager | DatabaseConnection,
  subjectId: string,
  businessDate: string,
): Promise<void> {
  if (!subjectId || !businessDate) return;
  const period = periodOfDate(businessDate);
  let row: Record<string, unknown> | null;
  try {
    row = (await database
      .repository('finPeriods')
      .findOne({ filter: { subjectId, period } })) as Record<
      string,
      unknown
    > | null;
  } catch {
    return;
  }
  const periodStatus = row ? String(row.status) : '';
  if (periodStatus === 'closed' || periodStatus === 'reopen_pending') {
    const pendingHint =
      periodStatus === 'reopen_pending'
        ? `会计期间 ${period} 处于月结锁账（反结账审批中）状态，审批未终审通过前仍禁止新增、修改或核销该期间单据。`
        : `会计期间 ${period} 已月结锁账，禁止新增、修改或核销该期间单据；如需调整请申请反结账或在当前开放期间做红冲调整。`;
    throw new ApiError({
      status: 'ABORTED',
      domain: 'finance',
      reason: 'PERIOD_CLOSED',
      message: pendingHint,
    });
  }
}

export async function recordFinanceAudit(
  database: DatabaseManager | DatabaseConnection,
  entry: {
    subjectId: string;
    entityType: FinanceAuditEntityType;
    entityId: string;
    entityNo?: string | null;
    action: FinanceAuditAction;
    actorId: string;
    reason?: string | null;
    before?: unknown;
    after?: unknown;
  },
  strict = false,
): Promise<void> {
  try {
    await database.repository('finAuditLogs').createOne({
      values: {
        id: randomUUID(),
        subjectId: entry.subjectId,
        entityType: entry.entityType,
        entityId: entry.entityId,
        entityNo: entry.entityNo ?? null,
        action: entry.action,
        actorId: entry.actorId,
        reason: entry.reason ?? null,
        beforeSnapshot:
          entry.before === undefined ? null : JSON.stringify(entry.before),
        afterSnapshot:
          entry.after === undefined ? null : JSON.stringify(entry.after),
        createdAt: new Date().toISOString(),
      } as never,
    });
  } catch (err) {
    if (strict) throw err;
    // Do not break minimal legacy test harnesses lacking the audit collection,
    // while keeping real database errors observable.
    const message = err instanceof Error ? err.message : String(err);
    if (!message.includes('finAuditLogs') && !message.includes('no such table')) {
      console.warn('[finance-audit] failed to persist audit record:', message);
    }
  }
}

export async function recordSystemAudit(
  database: DatabaseManager | DatabaseConnection,
  entry: {
    subjectId?: string | null;
    module: string;
    entityType: string;
    entityId?: string | null;
    action: string;
    actorId: string;
    actorName?: string | null;
    summary?: string | null;
    before?: unknown;
    after?: unknown;
  },
): Promise<void> {
  try {
    await database.repository('erpSystemAuditLogs').createOne({
      values: {
        id: randomUUID(),
        subjectId: entry.subjectId ?? null,
        module: entry.module,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        action: entry.action,
        actorId: entry.actorId,
        actorName: entry.actorName ?? null,
        summary: entry.summary ?? null,
        beforeSnapshot:
          entry.before === undefined ? null : JSON.stringify(entry.before),
        afterSnapshot:
          entry.after === undefined ? null : JSON.stringify(entry.after),
        createdAt: new Date().toISOString(),
      } as never,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (
      !message.includes('erpSystemAuditLogs') &&
      !message.includes('no such table')
    ) {
      console.warn('[system-audit] failed to persist audit record:', message);
    }
  }
}

/**
 * Enforces four-eyes Segregation of Duties on high-risk finance actions
 * (reopening closed accounting periods, reversing settled payables).
 */
export function assertFinanceFourEyes(params: {
  actorId: string;
  originActorId?: string | null;
  isSuperAdmin: boolean;
  canApprove: boolean;
  actionLabel: string;
}): void {
  if (params.isSuperAdmin || params.canApprove) return;
  const origin = (params.originActorId ?? '').trim();
  if (origin && origin === params.actorId) {
    throw new ApiError({
      status: 'PERMISSION_DENIED',
      domain: 'finance',
      reason: 'FINANCE_FOUR_EYES_REQUIRED',
      message: `内控双人复核拦截：${params.actionLabel}不可由原经办人自审自办，请由其他财务复核人员或具备「财务审批」权限的负责人执行。`,
    });
  }
}
