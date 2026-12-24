import { ApiError } from '@nocobase/app-server/router';
import { randomUUID } from 'node:crypto';
import type {
  DatabaseConnection,
  DatabaseManager,
  FilterBuilder,
  FilterNode,
} from '@nocobase/db';
import type { InAppStore } from '@nocobase/app-plugin-notification-in-app/server';
import { businessDate } from './business-date.js';
import {
  completeDingtalkTodoTasks,
  createDingtalkTodoTasks,
  notifyInitiatorDecisionToDingtalk,
  sendDingtalkWorkNotice,
} from './dingtalk-service.js';
import { recordSystemAudit } from './finance-governance.js';
import { inAppDeliveryId } from './in-app-delivery-id.js';
import { isSuperAdmin } from './super-admin.js';

type Row = Record<string, unknown>;
type ApprovalStore = DatabaseManager | DatabaseConnection;

export function approvalFieldIn(
  f: FilterBuilder,
  field: string,
  ids: readonly string[],
): FilterNode {
  if (!ids.length) return f.string(field).eq('__none__');
  if (ids.length <= 100) return f.or(ids.map((id) => f.string(field).eq(id)));
  const mid = Math.floor(ids.length / 2);
  return f.or([
    approvalFieldIn(f, field, ids.slice(0, mid)),
    approvalFieldIn(f, field, ids.slice(mid)),
  ]);
}

export async function approvalUserNames(
  database: ApprovalStore,
  userIds: Iterable<string>,
): Promise<Map<string, string>> {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return new Map();
  const users = await database
    .repository('user')
    .findMany({
      select: (s) => s.fields('id', 'name', 'email'),
      filter: (f) => approvalFieldIn(f, 'id', ids),
      limit: ids.length,
    })
    .catch(() => [] as Row[]);
  return new Map(
    users.map((u) => [text(u.id), text(u.name) || text(u.email) || text(u.id)]),
  );
}

// Transactions own approval history and state. Delivery uses the root services
// and must only begin once that transaction is durable.
async function deliverAfterCommit(
  tx: DatabaseConnection | undefined,
  deliver: () => Promise<unknown>,
) {
  if (!tx) {
    await deliver();
    return;
  }
  tx.afterCommit(async () => {
    await deliver().catch(() => undefined);
  });
}

const text = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : typeof v === 'number' || typeof v === 'boolean'
      ? String(v)
      : '';

const parseJson = <T>(raw: unknown, fallback: T): T => {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

export const APPROVAL_DOMAIN_LABELS: Readonly<Record<string, string>> = {
  pr: '采购申请',
  po: '采购订单',
  requisition: '领用申请',
  so: '销售订单',
  inbound: '入库单',
  outbound: '出库单',
  transfer: '调拨单',
  count: '盘点单',
  hse_permit: '特种作业票',
  asset_scrap: '资产报废',
  shift_report: '生产班报',
  overtime: '加班申请',
  period_reopen: '财务反结账',
  people_change: '人事异动',
  org_change: '组织变更',
};

export interface ApprovalStageDecision {
  userId: string;
  userName: string;
  action: 'approve' | 'reject' | 'return';
  comment?: string;
  at: string;
  onBehalfOfUserId?: string;
  onBehalfOfName?: string;
}

export interface ApprovalStageState {
  stageId?: string;
  configured?: boolean;
  executionReviewTaskId?: string;
  transferred?: boolean;
  stageIndex: number;
  name: string;
  mode: 'any' | 'all';
  approverUserIds: string[];
  status: 'pending' | 'waiting' | 'approved' | 'rejected' | 'returned';
  decisions: ApprovalStageDecision[];
}

export interface MatchedFlowRule {
  ruleId: string | null;
  ruleName: string | null;
  stages: ApprovalStageState[];
  ccUserIds: string[];
  slaHours: number | null;
  escalateToUserIds: string[];
}

export interface ActiveDelegationGrant {
  id: string;
  delegatorUserId: string;
  delegatorName: string;
  delegateUserId: string;
  domains: string[];
}

/**
 * Pure helper evaluating whether a numeric document amount falls within a
 * flow rule's optional `[minAmount, maxAmount]` tier.
 */
export function matchesAmountTier(
  amount: number | null,
  minRaw: string | null | undefined,
  maxRaw: string | null | undefined,
): boolean {
  const hasMin = minRaw != null && String(minRaw).trim() !== '';
  const hasMax = maxRaw != null && String(maxRaw).trim() !== '';
  if (!hasMin && !hasMax) return true;
  if (amount == null || !Number.isFinite(amount)) return !hasMin;
  if (hasMin) {
    const minVal = Number(minRaw);
    if (Number.isFinite(minVal) && amount < minVal) return false;
  }
  if (hasMax) {
    const maxVal = Number(maxRaw);
    if (Number.isFinite(maxVal) && amount > maxVal) return false;
  }
  return true;
}

/**
 * Looks up active amount-tiered multi-stage approval flow rules matching the
 * given `(domain, subjectId, amount)`. Company-specific rules take priority
 * over group-level (`subjectId = null`) rules, ordered by `priority ASC`.
 */
export async function matchApprovalFlowRule(
  database: ApprovalStore,
  params: {
    domain: string;
    subjectId?: string | null;
    amount?: string | number | null;
  },
): Promise<MatchedFlowRule | null> {
  let rows: Row[];
  try {
    rows = await database.repository('erpApprovalFlowRules').findMany({
      filter: { domain: params.domain, enabled: true } as never,
      limit: 100,
    });
  } catch {
    return null;
  }
  const numAmount =
    params.amount != null && String(params.amount).trim() !== ''
      ? Number(params.amount)
      : null;

  const eligible = rows
    .filter((r) => {
      const ruleSubject = text(r.subjectId) || null;
      if (ruleSubject && params.subjectId && ruleSubject !== params.subjectId) {
        return false;
      }
      if (ruleSubject && !params.subjectId) return false;
      return matchesAmountTier(
        numAmount,
        text(r.minAmount) || null,
        text(r.maxAmount) || null,
      );
    })
    .sort((a, b) => {
      const aSpec = text(a.subjectId) ? 0 : 1;
      const bSpec = text(b.subjectId) ? 0 : 1;
      if (aSpec !== bSpec) return aSpec - bSpec;
      return (Number(a.priority) || 100) - (Number(b.priority) || 100);
    });

  const best = eligible[0];
  if (!best) return null;

  const rawStages = parseJson<
    {
      name?: string;
      mode?: 'any' | 'all';
      approverUserIds?: string[];
    }[]
  >(best.stagesJson, []);
  if (rawStages.length === 0) return null;

  const stages: ApprovalStageState[] = rawStages.map((s, idx) => ({
    stageIndex: idx,
    configured: true,
    name: text(s.name) || `第 ${idx + 1} 级审批`,
    mode: s.mode === 'all' ? 'all' : 'any',
    approverUserIds: Array.isArray(s.approverUserIds)
      ? [...new Set(s.approverUserIds.map(String).filter(Boolean))]
      : [],
    status: idx === 0 ? 'pending' : 'waiting',
    decisions: [],
  }));

  return {
    ruleId: text(best.id),
    ruleName: text(best.name),
    stages,
    ccUserIds: [
      ...new Set(parseJson<string[]>(best.ccUserIdsJson, []).filter(Boolean)),
    ],
    slaHours:
      best.slaHours != null && Number(best.slaHours) > 0
        ? Number(best.slaHours)
        : null,
    escalateToUserIds: [
      ...new Set(
        parseJson<string[]>(best.escalateToUserIdsJson, []).filter(Boolean),
      ),
    ],
  };
}

/**
 * Finds all currently active out-of-office approval delegations for a domain.
 */
export async function findActiveDelegationsForDomain(
  database: ApprovalStore,
  domain: string,
  timeZone = 'Asia/Shanghai',
): Promise<ActiveDelegationGrant[]> {
  const today = businessDate(timeZone);
  let rows: Row[];
  try {
    rows = await database.repository('erpApprovalDelegations').findMany({
      filter: { status: 'active' } as never,
      limit: 500,
    });
  } catch {
    return [];
  }
  const active = rows.filter((r) => {
    const start = text(r.startDate);
    const end = text(r.endDate);
    if (start && start > today) return false;
    if (end && end < today) return false;
    const domains = parseJson<string[]>(r.domains, ['all']);
    return domains.includes('all') || domains.includes(domain);
  });
  if (active.length === 0) return [];

  const delegatorIdSet = new Set(
    active.map((r) => text(r.delegatorUserId)).filter(Boolean),
  );
  const nameMap = await approvalUserNames(database, delegatorIdSet);

  return active.map((r) => ({
    id: text(r.id),
    delegatorUserId: text(r.delegatorUserId),
    delegatorName:
      nameMap.get(text(r.delegatorUserId)) ?? text(r.delegatorUserId),
    delegateUserId: text(r.delegateUserId),
    domains: parseJson<string[]>(r.domains, ['all']),
  }));
}

/**
 * Expands a list of target approver IDs with any colleagues currently holding
 * an active OOO delegation from those approvers.
 */
export async function expandApproversWithDelegations(
  database: ApprovalStore,
  domain: string,
  approverIds: readonly string[],
): Promise<{
  recipientIds: string[];
  delegateToDelegator: Map<string, { userId: string; name: string }>;
}> {
  const directApprovers = new Set(approverIds.filter(Boolean));
  const recipientSet = new Set(directApprovers);
  const delegateToDelegator = new Map<
    string,
    { userId: string; name: string }
  >();
  if (directApprovers.size === 0) {
    return { recipientIds: [], delegateToDelegator };
  }
  const grants = await findActiveDelegationsForDomain(database, domain);
  for (const g of grants) {
    if (directApprovers.has(g.delegatorUserId)) {
      recipientSet.add(g.delegateUserId);
      if (!delegateToDelegator.has(g.delegateUserId)) {
        delegateToDelegator.set(g.delegateUserId, {
          userId: g.delegatorUserId,
          name: g.delegatorName,
        });
      }
    }
  }
  return { recipientIds: [...recipientSet], delegateToDelegator };
}

/**
 * Resolves fallback approver account IDs for a domain by checking permission-set
 * grants + company employment membership when no explicit flow rule exists.
 */
export async function resolveDefaultApproversForDomain(
  database: ApprovalStore,
  params: {
    domain: string;
    subjectId?: string | null;
    excludeUserId?: string;
    // A handoff checks one colleague, not the first page of notification recipients.
    candidateId?: string;
    candidateIds?: readonly string[];
  },
): Promise<string[]> {
  const resourceMap: Record<
    string,
    { type: string; id: string; action: string }
  > = {
    pr: { type: 'composite', id: 'procurement.requests', action: 'review' },
    po: { type: 'composite', id: 'procurement.orders', action: 'review' },
    requisition: {
      type: 'composite',
      id: 'requisitions.requests',
      action: 'review',
    },
    so: { type: 'composite', id: 'sales.orders', action: 'review' },
    inbound: {
      type: 'composite',
      id: 'warehouse.documents',
      action: 'review',
    },
    outbound: {
      type: 'composite',
      id: 'warehouse.documents',
      action: 'review',
    },
    transfer: {
      type: 'composite',
      id: 'warehouse.transfers',
      action: 'review',
    },
    count: { type: 'composite', id: 'warehouse.counts', action: 'review' },
    hse_permit: { type: 'settings', id: 'hse', action: 'approve' },
    asset_scrap: { type: 'settings', id: 'assets', action: 'approve' },
    shift_report: { type: 'settings', id: 'production', action: 'approve' },
    overtime: { type: 'settings', id: 'production', action: 'approve' },
    period_reopen: { type: 'settings', id: 'finance', action: 'approve' },
    org_change: { type: 'settings', id: 'organization', action: 'approve' },
  };

  const target =
    params.candidateId && params.domain === 'people_change'
      ? { type: 'page', id: 'people-approvals', action: 'access' }
      : resourceMap[params.domain];
  if (!target) return [];

  try {
    const [sets, assignments, employees] = await Promise.all([
      database
        .repository('authorizationPermissionSets')
        .findMany({ limit: 500 })
        .catch(() => [] as Row[]),
      database
        .repository('authorizationPermissionSetAssignments')
        .findMany({ filter: { subjectType: 'user' } as never, limit: 2000 })
        .catch(() => [] as Row[]),
      params.subjectId
        ? database
            .repository('personnelEmployees')
            .findMany({
              filter: {
                subjectId: params.subjectId,
                status: 'active',
              } as never,
              limit: 1000,
            })
            .catch(() => [] as Row[])
        : Promise.resolve<Row[]>([]),
    ]);

    const matchingKeys = new Set<string>(['root']);
    for (const s of sets) {
      const key = text(s.key);
      let grants = s.grants;
      if (typeof grants === 'string') {
        grants = parseJson<unknown[]>(grants, []);
      }
      if (!Array.isArray(grants)) continue;
      for (const g of grants) {
        if (!g || typeof g !== 'object') continue;
        const gr = g as {
          resource?: { type?: string; id?: string };
          actions?: { action?: string }[];
        };
        if (
          gr.resource?.type === target.type &&
          gr.resource?.id === target.id &&
          Array.isArray(gr.actions) &&
          gr.actions.some((a) => a.action === target.action)
        ) {
          matchingKeys.add(key);
        }
      }
    }

    const companyAccounts = new Set(
      employees.map((e) => text(e.accountId)).filter(Boolean),
    );
    const nonRootMatches = new Set<string>();
    const rootMatches = new Set<string>();

    for (const a of assignments) {
      const key = text(a.permissionSetKey);
      const uid = text(a.subjectId);
      if (!uid || uid === params.excludeUserId) continue;
      if (!matchingKeys.has(key)) continue;
      if (key === 'root') {
        rootMatches.add(uid);
      } else if (
        !params.subjectId ||
        companyAccounts.size === 0 ||
        companyAccounts.has(uid)
      ) {
        nonRootMatches.add(uid);
      }
    }

    const chosen =
      nonRootMatches.size > 0 ? [...nonRootMatches] : [...rootMatches];
    if (params.candidateIds) {
      const wanted = new Set(params.candidateIds);
      return chosen.filter((id) => wanted.has(id));
    }
    return params.candidateId
      ? chosen.filter((id) => id === params.candidateId)
      : chosen.slice(0, 15);
  } catch {
    return [];
  }
}

export async function deliverInAppSafe(
  store: InAppStore | undefined,
  userIds: readonly string[],
  title: string,
  body: string,
  prefix: string,
): Promise<void> {
  if (!store || userIds.length === 0) return;
  const now = new Date().toISOString();
  // A new reminder or resubmission is a separate event for the same entity.
  const eventId = randomUUID();
  await Promise.all(
    [...new Set(userIds)].map((uid) =>
      store
        .deliver({
          deliveryId: inAppDeliveryId(`${prefix}:${uid}:${eventId}`),
          notificationId: randomUUID(),
          userId: uid,
          createdAt: now,
          message: { to: uid, title, body },
        })
        .catch(() => undefined),
    ),
  );
}

export async function appendApprovalHistory(
  database: ApprovalStore,
  entry: {
    instanceId?: string | null;
    subjectId?: string | null;
    domain: string;
    entityId: string;
    code: string;
    title?: string | null;
    stageIndex?: number;
    stageName?: string | null;
    action:
      | 'submit'
      | 'approve'
      | 'reject'
      | 'return'
      | 'transfer'
      | 'add_signer'
      | 'withdraw'
      | 'cancel'
      | 'remind'
      | 'escalate';
    actorUserId: string;
    actorName?: string | null;
    onBehalfOfUserId?: string | null;
    onBehalfOfName?: string | null;
    comment?: string | null;
  },
): Promise<void> {
  try {
    await database.repository('erpApprovalHistory').createOne({
      values: {
        id: randomUUID(),
        instanceId: entry.instanceId ?? null,
        subjectId: entry.subjectId ?? null,
        domain: entry.domain.slice(0, 48),
        entityId: entry.entityId.slice(0, 64),
        code: entry.code.slice(0, 128),
        title: entry.title ? entry.title.slice(0, 300) : null,
        stageIndex: entry.stageIndex ?? 0,
        stageName: entry.stageName ? entry.stageName.slice(0, 120) : null,
        action: entry.action.slice(0, 32),
        actorUserId: entry.actorUserId.slice(0, 64),
        actorName: entry.actorName ? entry.actorName.slice(0, 120) : null,
        onBehalfOfUserId: entry.onBehalfOfUserId
          ? entry.onBehalfOfUserId.slice(0, 64)
          : null,
        onBehalfOfName: entry.onBehalfOfName
          ? entry.onBehalfOfName.slice(0, 120)
          : null,
        comment: entry.comment ?? null,
        createdAt: new Date().toISOString(),
      } as never,
    });
  } catch (error) {
    if ('dialect' in database) throw error;
    // Non-blocking when table not yet migrated in isolated tests
  }
}

/**
 * Triggered automatically whenever ANY business document is submitted for
 * approval:
 * 1. Matches amount-tiered multi-stage rules (or falls back to authorized domain approvers).
 * 2. Persists `erpApprovalInstances` + `erpApprovalHistory` (`submit`).
 * 3. Pushes DingTalk Work Notice + Official DingTalk Todo Center tasks + In-App alerts
 *    to current-stage approvers, active OOO delegates, and CC users.
 */
export async function onApprovalSubmitted(
  database: DatabaseManager,
  params: {
    domain: string;
    entityId: string;
    subjectId?: string | null;
    code: string;
    title: string;
    amount?: string | number | null;
    initiatorUserId: string;
    initiatorName?: string | null;
    detailUrl: string;
    explicitApproverIds?: readonly string[];
    executionReviewTaskId?: string;
    inAppStore?: InAppStore;
  },
  tx?: DatabaseConnection,
): Promise<{ instanceId: string | null; approverIds: string[] }> {
  const store = tx ?? database;
  const domainLabel = APPROVAL_DOMAIN_LABELS[params.domain] ?? params.domain;
  const now = new Date();
  const nowIso = now.toISOString();

  try {
    const matched = await matchApprovalFlowRule(store, {
      domain: params.domain,
      subjectId: params.subjectId,
      amount: params.amount,
    });

    let stages: ApprovalStageState[];
    let ccUserIds: string[] = [];
    let slaHours: number | null = 24;

    if (matched) {
      stages = matched.stages;
      ccUserIds = matched.ccUserIds;
      slaHours = matched.slaHours ?? 24;
    } else {
      const defaultApprovers =
        params.explicitApproverIds && params.explicitApproverIds.length > 0
          ? [...params.explicitApproverIds]
          : await resolveDefaultApproversForDomain(store, {
              domain: params.domain,
              subjectId: params.subjectId,
              excludeUserId: params.initiatorUserId,
            });
      stages = [
        {
          stageIndex: 0,
          name: `${domainLabel}审批`,
          mode: 'any',
          approverUserIds: defaultApprovers,
          ...(params.executionReviewTaskId
            ? { executionReviewTaskId: params.executionReviewTaskId }
            : {}),
          status: 'pending',
          decisions: [],
        },
      ];
    }

    // Ensure first stage has approvers; fall back to domain approvers if rule stage left empty
    if (stages[0] && stages[0].approverUserIds.length === 0) {
      stages[0].approverUserIds = await resolveDefaultApproversForDomain(
        store,
        {
          domain: params.domain,
          subjectId: params.subjectId,
          excludeUserId: params.initiatorUserId,
        },
      );
    }

    // A new round must invalidate open dialogs even when it repeats the same stage.
    for (const stage of stages) stage.stageId = randomUUID();
    const baseApprovers = stages[0]?.approverUserIds ?? [];
    if (tx && stages.some((stage) => !stage.approverUserIds.length))
      return { instanceId: null, approverIds: [] };
    const expanded = await expandApproversWithDelegations(
      store,
      params.domain,
      baseApprovers,
    );
    const slaDueAt = slaHours
      ? new Date(now.getTime() + slaHours * 3600_000).toISOString()
      : null;

    const existing = (await store
      .repository('erpApprovalInstances')
      .findOne({
        filter: { domain: params.domain, entityId: params.entityId } as never,
      })
      .catch(() => null)) as Row | null;

    const instanceId = existing ? text(existing.id) : randomUUID();
    const recordValues = {
      subjectId: params.subjectId ?? null,
      domain: params.domain,
      entityId: params.entityId,
      code: params.code,
      title: params.title.slice(0, 300),
      amount:
        params.amount != null && String(params.amount).trim() !== ''
          ? String(params.amount)
          : null,
      initiatorUserId: params.initiatorUserId,
      initiatorName: params.initiatorName ?? null,
      status: 'pending',
      currentStageIndex: 0,
      totalStages: stages.length,
      stagesSnapshotJson: JSON.stringify(stages),
      currentApproverIdsJson: JSON.stringify(baseApprovers),
      ccUserIdsJson: JSON.stringify(ccUserIds),
      detailUrl: params.detailUrl,
      slaDueAt,
      escalatedAt: null,
      updatedAt: nowIso,
      completedAt: null,
    };

    if (existing) {
      await store.repository('erpApprovalInstances').updateOne({
        filter: { id: instanceId },
        values: recordValues as never,
      });
    } else {
      await store.repository('erpApprovalInstances').createOne({
        values: {
          id: instanceId,
          ...recordValues,
          createdAt: nowIso,
        } as never,
      });
    }

    await appendApprovalHistory(store, {
      instanceId,
      subjectId: params.subjectId,
      domain: params.domain,
      entityId: params.entityId,
      code: params.code,
      title: params.title,
      stageIndex: 0,
      stageName: stages[0]?.name ?? `${domainLabel}审批`,
      action: 'submit',
      actorUserId: params.initiatorUserId,
      actorName: params.initiatorName,
      comment: matched?.ruleName ? `匹配审批流：${matched.ruleName}` : null,
    });

    // Dispatch notifications asynchronously without blocking/failing business commit
    if (expanded.recipientIds.length > 0) {
      const amountLine =
        params.amount != null && String(params.amount).trim() !== ''
          ? `\n- **金额**：¥${Number(params.amount).toLocaleString('zh-CN')}`
          : '';
      const stageLine =
        stages.length > 1
          ? `\n- **当前节点**：第 1/${stages.length} 级（${stages[0]?.name}）`
          : '';
      const markdown = [
        `### [${domainLabel}] 待您审批：${params.code}`,
        '',
        `- **摘要**：${params.title}`,
        `- **发起人**：${params.initiatorName || params.initiatorUserId}${amountLine}${stageLine}`,
      ].join('\n');

      await deliverAfterCommit(tx, () =>
        Promise.all([
          sendDingtalkWorkNotice(database, {
            recipientUserIds: expanded.recipientIds,
            title: `待审批：${domainLabel} ${params.code}`,
            markdown,
            actionPath: params.detailUrl,
            category: 'approval_submit',
            subjectId: params.subjectId,
          }).catch(() => undefined),
          createDingtalkTodoTasks(database, {
            domain: params.domain,
            entityId: params.entityId,
            recipientUserIds: expanded.recipientIds,
            subject: `[待审批] ${domainLabel} ${params.code}`,
            description: `${params.title}（发起人：${params.initiatorName || params.initiatorUserId}）`,
            actionPath: params.detailUrl,
            dueTimeMs: slaDueAt ? new Date(slaDueAt).getTime() : undefined,
            subjectId: params.subjectId,
          }).catch(() => undefined),
          deliverInAppSafe(
            params.inAppStore,
            expanded.recipientIds,
            `待审批：${domainLabel} ${params.code}`,
            `${params.initiatorName || params.initiatorUserId} 提交了 ${params.title}`,
            `approval-submit:${params.domain}:${params.entityId}`,
          ),
        ]),
      );
    }

    if (ccUserIds.length > 0) {
      await deliverAfterCommit(tx, () =>
        Promise.all([
          deliverInAppSafe(
            params.inAppStore,
            ccUserIds,
            `[抄送] ${domainLabel} ${params.code}`,
            `${params.initiatorName || params.initiatorUserId} 发起的 ${params.title} 已抄送给您知悉`,
            `approval-cc:${params.domain}:${params.entityId}`,
          ),
          sendDingtalkWorkNotice(database, {
            recipientUserIds: ccUserIds,
            title: `[抄送] ${domainLabel} ${params.code}`,
            markdown: `### [抄送知悉] ${domainLabel} ${params.code}\n\n- **摘要**：${params.title}\n- **发起人**：${params.initiatorName || params.initiatorUserId}`,
            actionPath: params.detailUrl,
            category: 'approval_cc',
            subjectId: params.subjectId,
          }).catch(() => undefined),
        ]),
      );
    }

    return { instanceId, approverIds: expanded.recipientIds };
  } catch {
    return { instanceId: null, approverIds: [] };
  }
}

/**
 * Triggered whenever an approval decision (`approve` / `reject` / `return` / `withdraw` / `cancel`)
 * occurs. Automatically closes open DingTalk Todo tasks, advances multi-stage flows when needed,
 * records immutable history, and pushes decision receipts back to the initiator.
 */
export async function onApprovalDecided(
  database: DatabaseManager,
  params: {
    domain: string;
    entityId: string;
    subjectId?: string | null;
    code: string;
    title: string;
    action: 'approve' | 'reject' | 'return' | 'withdraw' | 'cancel';
    actorUserId: string;
    actorName?: string | null;
    onBehalfOfUserId?: string | null;
    onBehalfOfName?: string | null;
    comment?: string | null;
    detailUrl: string;
    initiatorUserId?: string | null;
    inAppStore?: InAppStore;
  },
  tx?: DatabaseConnection,
): Promise<{
  stageAdvanced: boolean;
  fullyCompleted: boolean;
  nextStageName?: string;
}> {
  const domainLabel = APPROVAL_DOMAIN_LABELS[params.domain] ?? params.domain;
  const nowIso = new Date().toISOString();

  try {
    const store = tx ?? database;
    const instance = (await store
      .repository('erpApprovalInstances')
      .findOne({
        filter: { domain: params.domain, entityId: params.entityId } as never,
      })
      .catch(() => null)) as Row | null;

    const stages = instance
      ? parseJson<ApprovalStageState[]>(instance.stagesSnapshotJson, [])
      : [];
    const currentIdx = instance ? Number(instance.currentStageIndex) || 0 : 0;
    const currentStage = stages[currentIdx];
    if (tx && (!currentStage || instance?.status !== 'pending')) {
      throw new Error('Missing active approval stage');
    }

    await appendApprovalHistory(store, {
      instanceId: instance ? text(instance.id) : null,
      subjectId:
        params.subjectId ??
        (instance ? text(instance.subjectId) || null : null),
      domain: params.domain,
      entityId: params.entityId,
      code:
        params.code ||
        (instance ? text(instance.code) : params.entityId.slice(0, 8)),
      title: params.title || (instance ? text(instance.title) : domainLabel),
      stageIndex: currentIdx,
      stageName: currentStage?.name ?? `${domainLabel}审批`,
      action: params.action,
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      onBehalfOfUserId: params.onBehalfOfUserId,
      onBehalfOfName: params.onBehalfOfName,
      comment: params.comment,
    });

    // A partial vote must leave colleagues' reminders open until this stage is complete.
    const closesStage =
      params.action !== 'approve' ||
      currentStage?.mode !== 'all' ||
      remainingApprovers(currentStage).every(
        (id) => id === (params.onBehalfOfUserId ?? params.actorUserId),
      );
    if (closesStage)
      await deliverAfterCommit(tx, () =>
        completeDingtalkTodoTasks(database, {
          domain: params.domain,
          entityId: params.entityId,
          status:
            params.action === 'withdraw' || params.action === 'cancel'
              ? 'cancelled'
              : 'done',
          subjectId: params.subjectId,
        }).catch(() => undefined),
      );

    const effectiveInitiator =
      params.initiatorUserId ||
      (instance ? text(instance.initiatorUserId) : '');
    const effectiveCode =
      params.code ||
      (instance ? text(instance.code) : params.entityId.slice(0, 8));
    const effectiveTitle =
      params.title || (instance ? text(instance.title) : domainLabel);
    const effectiveUrl =
      params.detailUrl ||
      (instance ? text(instance.detailUrl) : '/inbox?tab=approvals');

    // Multi-stage progression when an intermediate stage approves
    if (instance && params.action === 'approve' && currentStage) {
      currentStage.decisions.push({
        userId: params.actorUserId,
        userName: params.actorName || params.actorUserId,
        action: 'approve',
        comment: params.comment ?? undefined,
        at: nowIso,
        onBehalfOfUserId: params.onBehalfOfUserId ?? undefined,
        onBehalfOfName: params.onBehalfOfName ?? undefined,
      });

      const waiting = remainingApprovers(currentStage);
      const stageDone = currentStage.mode === 'any' || waiting.length === 0;
      if (!stageDone) {
        await store.repository('erpApprovalInstances').updateOne({
          filter: { id: text(instance.id) },
          values: {
            stagesSnapshotJson: JSON.stringify(stages),
            currentApproverIdsJson: JSON.stringify(waiting),
            updatedAt: nowIso,
          } as never,
        });
        return { stageAdvanced: false, fullyCompleted: false };
      }

      currentStage.status = 'approved';
      const nextStage = stages[currentIdx + 1];
      if (nextStage) {
        nextStage.status = 'pending';
        const expandedNext = await expandApproversWithDelegations(
          store,
          params.domain,
          remainingApprovers(nextStage),
        );
        await store.repository('erpApprovalInstances').updateOne({
          filter: { id: text(instance.id) },
          values: {
            currentStageIndex: currentIdx + 1,
            stagesSnapshotJson: JSON.stringify(stages),
            currentApproverIdsJson: JSON.stringify(
              remainingApprovers(nextStage),
            ),
            escalatedAt: null,
            updatedAt: nowIso,
          } as never,
        });

        if (expandedNext.recipientIds.length > 0) {
          const markdown = [
            `### [${domainLabel}] 轮到您审批：${effectiveCode}`,
            '',
            `- **当前节点**：第 ${currentIdx + 2}/${stages.length} 级（${nextStage.name}）`,
            `- **上一节点审批人**：${params.actorName || params.actorUserId}`,
            `- **摘要**：${effectiveTitle}`,
          ].join('\n');
          await deliverAfterCommit(tx, () =>
            Promise.all([
              sendDingtalkWorkNotice(database, {
                recipientUserIds: expandedNext.recipientIds,
                title: `待审批(${nextStage.name})：${domainLabel} ${effectiveCode}`,
                markdown,
                actionPath: effectiveUrl,
                category: 'approval_next_stage',
                subjectId: params.subjectId,
              }).catch(() => undefined),
              createDingtalkTodoTasks(database, {
                domain: params.domain,
                entityId: params.entityId,
                recipientUserIds: expandedNext.recipientIds,
                subject: `[${nextStage.name}] ${domainLabel} ${effectiveCode}`,
                description: effectiveTitle,
                actionPath: effectiveUrl,
                subjectId: params.subjectId,
              }).catch(() => undefined),
              deliverInAppSafe(
                params.inAppStore,
                expandedNext.recipientIds,
                `待审批(${nextStage.name})：${domainLabel} ${effectiveCode}`,
                `${effectiveTitle} 已流转至本节点，请及时处理`,
                `approval-stage:${params.domain}:${params.entityId}:${currentIdx + 1}`,
              ),
            ]),
          );
        }

        return {
          stageAdvanced: true,
          fullyCompleted: false,
          nextStageName: nextStage.name,
        };
      }
    }

    // Final completion (approved / rejected / returned / cancelled)
    const finalStatus =
      params.action === 'approve'
        ? 'approved'
        : params.action === 'reject'
          ? 'rejected'
          : params.action === 'return'
            ? 'returned'
            : 'cancelled';

    if (instance) {
      if (currentStage && params.action !== 'approve') {
        currentStage.status =
          params.action === 'reject'
            ? 'rejected'
            : params.action === 'return'
              ? 'returned'
              : currentStage.status;
      }
      await store.repository('erpApprovalInstances').updateOne({
        filter: { id: text(instance.id) },
        values: {
          status: finalStatus,
          stagesSnapshotJson: JSON.stringify(stages),
          currentApproverIdsJson: '[]',
          updatedAt: nowIso,
          completedAt: nowIso,
        } as never,
      });
    }

    if (
      effectiveInitiator &&
      effectiveInitiator !== params.actorUserId &&
      (finalStatus === 'approved' ||
        finalStatus === 'rejected' ||
        finalStatus === 'returned')
    ) {
      const verb =
        finalStatus === 'approved'
          ? '已审批通过'
          : finalStatus === 'rejected'
            ? '已被驳回'
            : '已被退回修改';
      await deliverAfterCommit(tx, () =>
        Promise.all([
          notifyInitiatorDecisionToDingtalk(database, {
            initiatorUserId: effectiveInitiator,
            domainLabel,
            code: effectiveCode,
            title: effectiveTitle,
            action: finalStatus,
            actorName: params.actorName || params.actorUserId,
            reason: params.comment ?? undefined,
            actionPath: effectiveUrl,
            subjectId: params.subjectId,
          }),
          deliverInAppSafe(
            params.inAppStore,
            [effectiveInitiator],
            `${domainLabel} ${effectiveCode} ${verb}`,
            `审批人：${params.actorName || params.actorUserId}${params.comment ? `；意见：${params.comment}` : ''}`,
            `approval-receipt:${params.domain}:${params.entityId}:${finalStatus}`,
          ),
        ]),
      );
    }

    return { stageAdvanced: false, fullyCompleted: true };
  } catch (error) {
    if (tx) throw error;
    return { stageAdvanced: false, fullyCompleted: true };
  }
}

/**
 * Checks whether an approval instance requires an intermediate stage approval
 * BEFORE executing the underlying ERP business entity's final approve action.
 */
export async function checkIntermediateStageGate(
  database: ApprovalStore,
  domain: string,
  entityId: string,
): Promise<{
  hasPendingIntermediateStage: boolean;
  instance: Row | null;
  currentStage: ApprovalStageState | null;
  stages: ApprovalStageState[];
  currentIdx: number;
}> {
  const instance = (await database
    .repository('erpApprovalInstances')
    .findOne({
      filter: { domain, entityId, status: 'pending' } as never,
    })
    .catch(() => null)) as Row | null;
  if (!instance) {
    return {
      hasPendingIntermediateStage: false,
      instance: null,
      currentStage: null,
      stages: [],
      currentIdx: 0,
    };
  }
  const stages = parseJson<ApprovalStageState[]>(
    instance.stagesSnapshotJson,
    [],
  );
  const currentIdx = Number(instance.currentStageIndex) || 0;
  const currentStage = stages[currentIdx] ?? null;
  const hasNextStage = currentIdx + 1 < stages.length;
  const isCountersignPending =
    currentStage?.mode === 'all' && remainingApprovers(currentStage).length > 1;
  return {
    hasPendingIntermediateStage: Boolean(
      currentStage && (hasNextStage || isCountersignPending),
    ),
    instance,
    currentStage,
    stages,
    currentIdx,
  };
}

export function remainingApprovers(stage: ApprovalStageState): string[] {
  return stage.approverUserIds.filter(
    (id) =>
      !stage.decisions.some(
        (d) =>
          d.action === 'approve' && (d.onBehalfOfUserId || d.userId) === id,
      ),
  );
}

export function stageChanged() {
  return new ApiError({
    status: 'FAILED_PRECONDITION',
    domain: 'approvals',
    httpStatus: 409,
    reason: 'STAGE_CHANGED',
    message: '审批节点或办理人已变化，请刷新待办后重试。',
  });
}

export function assertStageVersion(
  stage: ApprovalStageState | undefined,
  expected?: string,
) {
  if (expected && stage?.stageId !== expected) throw stageChanged();
}

export async function recordStageVote(
  db: DatabaseManager,
  instance: Row,
  params: Parameters<typeof onApprovalDecided>[1],
) {
  return db.transaction(async (tx) => {
    const result = await tx.repository('erpApprovalInstances').updateMany({
      filter: {
        id: text(instance.id),
        status: 'pending',
        currentStageIndex: Number(instance.currentStageIndex),
        stagesSnapshotJson: text(instance.stagesSnapshotJson),
      },
      values: { updatedAt: new Date().toISOString() },
    });
    if (result.updatedCount !== 1) throw stageChanged();
    const vote = await onApprovalDecided(db, params, tx);
    // Intermediate votes may not finalize a business document.
    if (vote.fullyCompleted) throw stageChanged();
    return vote;
  });
}

export interface StageAccessEvaluation {
  alreadySigned: boolean;
  enforceStageAssignment: boolean;
  isAssigned: boolean;
  matchedDelegatorId: string | null;
  needsIntermediateAdvance: boolean;
  stageName: string;
  stageNumber: number;
  totalStages: number;
}

/**
 * Pure evaluator determining whether an actor is authorized for the current
 * workflow stage and whether approving only advances an intermediate/countersign
 * step rather than finalizing the underlying business document.
 */
export function evaluateStageAccess(params: {
  stages: readonly ApprovalStageState[];
  currentIdx: number;
  currentApproverIds: readonly string[];
  actorUserId: string;
  activeDelegatorIds: ReadonlySet<string>;
  isSuperAdmin: boolean;
}): StageAccessEvaluation {
  const {
    stages,
    currentIdx,
    currentApproverIds,
    actorUserId,
    activeDelegatorIds,
    isSuperAdmin,
  } = params;
  const totalStages = Math.max(1, stages.length);
  const currentStage = stages[currentIdx] ?? null;
  const stageName = currentStage?.name ?? '';
  const alreadySigned = Boolean(
    currentStage?.decisions.some(
      (d) =>
        d.action === 'approve' &&
        (d.userId === actorUserId || d.onBehalfOfUserId === actorUserId),
    ),
  );
  const matchedDelegatorId = currentApproverIds.includes(actorUserId)
    ? null
    : (currentApproverIds.find((uid) => activeDelegatorIds.has(uid)) ?? null);
  const enforceStageAssignment =
    totalStages > 1 ||
    currentStage?.mode === 'all' ||
    currentStage?.transferred === true ||
    currentStage?.configured === true;
  const isAssigned =
    !alreadySigned &&
    ((isSuperAdmin && !enforceStageAssignment) ||
      (currentApproverIds.length === 0 && !enforceStageAssignment) ||
      currentApproverIds.includes(actorUserId) ||
      Boolean(matchedDelegatorId));
  const signer = matchedDelegatorId ?? actorUserId;
  const needsIntermediateAdvance = Boolean(
    currentStage &&
    (currentIdx + 1 < stages.length ||
      (currentStage.mode === 'all' &&
        remainingApprovers(currentStage).some((id) => id !== signer))),
  );
  return {
    alreadySigned,
    enforceStageAssignment,
    isAssigned,
    matchedDelegatorId,
    needsIntermediateAdvance,
    stageName,
    stageNumber: currentIdx + 1,
    totalStages,
  };
}

/**
 * Loads active, date-valid approval delegations where `delegateUserId` is the
 * designated proxy for `domain` (or `'all'`) today.
 */
export async function resolveActiveDelegationsForDelegate(
  database: DatabaseManager,
  delegateUserId: string,
  domain?: string,
): Promise<{
  delegatorIds: Set<string>;
  delegatorNameMap: Map<string, string>;
  rows: Row[];
}> {
  const today = businessDate('Asia/Shanghai');
  const allRows = (await database
    .repository('erpApprovalDelegations')
    .findMany({
      filter: { delegateUserId, status: 'active' } as never,
      limit: 50,
    })
    .catch(() => [])) as unknown as Row[];
  const rows = allRows.filter((d) => {
    const start = text(d.startDate);
    const end = text(d.endDate);
    if (start > today || today > end) return false;
    if (!domain) return true;
    const domains = parseJson<string[]>(d.domains, ['all']);
    return domains.includes('all') || domains.includes(domain);
  });
  const delegatorIds = new Set(
    rows.map((d) => text(d.delegatorUserId)).filter(Boolean),
  );
  const delegatorNameMap = await approvalUserNames(database, delegatorIds);
  return { delegatorIds, delegatorNameMap, rows };
}

/**
 * Enforces multi-stage approval gating directly inside business approve
 * endpoints so approving from a document detail page can never bypass
 * intermediate stages or jump ahead of the current stage's assigned approvers.
 */
export async function enforceDirectApproveStageGate(
  database: DatabaseManager,
  params: {
    domain: string;
    entityId: string;
    actorUserId: string;
    actorName: string;
    expectedStageId?: string;
    decision?: 'approve' | 'reject';
    isSuperAdmin?: boolean;
    comment?: string | null;
    subjectId?: string | null;
    code?: string;
    title?: string;
    detailUrl?: string;
    inAppStore?: InAppStore;
  },
): Promise<
  | {
      intercepted: false;
      onBehalfOfUserId: string | null;
      onBehalfOfName: string | null;
    }
  | {
      intercepted: true;
      denied: true;
      message: string;
    }
  | {
      intercepted: true;
      denied: false;
      stageAdvanced: boolean;
      nextStageName: string | null;
    }
> {
  const instance = (await database
    .repository('erpApprovalInstances')
    .findOne({
      filter: {
        domain: params.domain,
        entityId: params.entityId,
        status: 'pending',
      } as never,
    })
    .catch(() => null)) as Row | null;
  if (!instance) {
    if (params.expectedStageId) throw stageChanged();
    return { intercepted: false, onBehalfOfUserId: null, onBehalfOfName: null };
  }
  const stages = parseJson<ApprovalStageState[]>(
    instance.stagesSnapshotJson,
    [],
  );
  const currentIdx = Number(instance.currentStageIndex) || 0;
  const currentApproverIds = parseJson<string[]>(
    instance.currentApproverIdsJson,
    [],
  );
  const { delegatorIds, delegatorNameMap } =
    await resolveActiveDelegationsForDelegate(
      database,
      params.actorUserId,
      params.domain,
    );
  const callerIsSuperAdmin =
    params.isSuperAdmin ??
    (await isSuperAdmin(database, {
      type: 'user',
      id: params.actorUserId,
    }).catch(() => false));
  const evalRes = evaluateStageAccess({
    stages,
    currentIdx,
    currentApproverIds,
    actorUserId: params.actorUserId,
    activeDelegatorIds: delegatorIds,
    isSuperAdmin: callerIsSuperAdmin,
  });

  assertStageVersion(stages[currentIdx], params.expectedStageId);
  const onBehalfOfUserId = evalRes.matchedDelegatorId;
  const onBehalfOfName = onBehalfOfUserId
    ? (delegatorNameMap.get(onBehalfOfUserId) ?? onBehalfOfUserId)
    : null;

  if (
    evalRes.enforceStageAssignment &&
    (!evalRes.isAssigned || instance.initiatorUserId === params.actorUserId)
  ) {
    return {
      intercepted: true,
      denied: true,
      message: `当前处于第 ${evalRes.stageNumber}/${evalRes.totalStages} 级审批（${evalRes.stageName || '待审节点'}），请等待当前节点审批人处理。`,
    };
  }

  if (params.decision !== 'reject' && evalRes.needsIntermediateAdvance) {
    const adv = await recordStageVote(database, instance, {
      domain: params.domain,
      entityId: params.entityId,
      subjectId: params.subjectId ?? (text(instance.subjectId) || null),
      code: params.code || text(instance.code),
      title: params.title || text(instance.title),
      action: 'approve',
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      onBehalfOfUserId,
      onBehalfOfName,
      comment: params.comment ?? null,
      detailUrl:
        params.detailUrl || text(instance.detailUrl) || '/inbox?tab=approvals',
      initiatorUserId: text(instance.initiatorUserId) || null,
      inAppStore: params.inAppStore,
    });
    return {
      intercepted: true,
      denied: false,
      stageAdvanced: adv.stageAdvanced,
      nextStageName: adv.nextStageName ?? null,
    };
  }

  return { intercepted: false, onBehalfOfUserId, onBehalfOfName };
}

/**
 * Transfers the active approval step to another colleague, updates DingTalk Todo
 * tasks, sends Work Notice to the new assignee, and logs immutable history.
 */
export async function transferApprovalTask(
  database: DatabaseManager,
  params: {
    expectedSnapshot?: string;
    domain: string;
    entityId: string;
    subjectId?: string | null;
    code: string;
    title: string;
    detailUrl: string;
    actorUserId: string;
    actorName: string;
    toUserId: string;
    toUserName: string;
    reason: string;
    inAppStore?: InAppStore;
  },
): Promise<{ transferred: true }> {
  const domainLabel = APPROVAL_DOMAIN_LABELS[params.domain] ?? params.domain;
  const nowIso = new Date().toISOString();

  const instance = (await database
    .repository('erpApprovalInstances')
    .findOne({
      filter: { domain: params.domain, entityId: params.entityId } as never,
    })
    .catch(() => null)) as Row | null;
  if (
    params.expectedSnapshot &&
    (instance?.status !== 'pending' ||
      instance.stagesSnapshotJson !== params.expectedSnapshot)
  )
    throw stageChanged();

  const instanceId = instance ? text(instance.id) : randomUUID();
  if (!instance) {
    const stage: ApprovalStageState = {
      stageIndex: 0,
      name: `${domainLabel}审批`,
      mode: 'any',
      approverUserIds: [params.toUserId],
      status: 'pending',
      decisions: [],
    };
    await database.repository('erpApprovalInstances').createOne({
      values: {
        id: instanceId,
        subjectId: params.subjectId ?? null,
        domain: params.domain,
        entityId: params.entityId,
        code: params.code,
        title: params.title,
        initiatorUserId: params.actorUserId,
        initiatorName: params.actorName,
        status: 'pending',
        currentStageIndex: 0,
        totalStages: 1,
        stagesSnapshotJson: JSON.stringify([stage]),
        currentApproverIdsJson: JSON.stringify([params.toUserId]),
        ccUserIdsJson: '[]',
        detailUrl: params.detailUrl,
        createdAt: nowIso,
        updatedAt: nowIso,
      } as never,
    });
  } else {
    const stages = parseJson<ApprovalStageState[]>(
      instance.stagesSnapshotJson,
      [],
    );
    const idx = Number(instance.currentStageIndex) || 0;
    const stage = stages[idx];
    if (stage) {
      const nextApprovers = [
        ...new Set([
          ...stage.approverUserIds.filter((id) => id !== params.actorUserId),
          params.toUserId,
        ]),
      ];
      stage.transferred = true;
      stage.stageId = randomUUID();
      stage.approverUserIds = nextApprovers;
      const updated = await database
        .repository('erpApprovalInstances')
        .updateMany({
          filter: {
            id: instanceId,
            status: 'pending',
            stagesSnapshotJson: text(instance.stagesSnapshotJson),
          },
          values: {
            stagesSnapshotJson: JSON.stringify(stages),
            currentApproverIdsJson: JSON.stringify(remainingApprovers(stage)),
            updatedAt: nowIso,
          } as never,
        });
      if (updated.updatedCount !== 1) throw stageChanged();
    }
  }

  await completeDingtalkTodoTasks(database, {
    domain: params.domain,
    entityId: params.entityId,
    status: 'cancelled',
    subjectId: params.subjectId,
  }).catch(() => undefined);

  await appendApprovalHistory(database, {
    instanceId,
    subjectId: params.subjectId,
    domain: params.domain,
    entityId: params.entityId,
    code: params.code,
    title: params.title,
    stageIndex: Number(instance?.currentStageIndex) || 0,
    action: 'transfer',
    actorUserId: params.actorUserId,
    actorName: params.actorName,
    comment: `转交给 ${params.toUserName}：${params.reason}`,
  });

  await recordSystemAudit(database, {
    subjectId: params.subjectId,
    module: 'approvals',
    entityType: params.domain,
    entityId: params.entityId,
    action: 'transfer',
    actorId: params.actorUserId,
    actorName: params.actorName,
    summary: `审批转交 ${params.code} 至 ${params.toUserName}（${params.reason}）`,
  });

  await Promise.all([
    sendDingtalkWorkNotice(database, {
      recipientUserIds: [params.toUserId],
      title: `[转交待办] ${domainLabel} ${params.code}`,
      markdown: `### [${domainLabel}] 审批已转交给您：${params.code}\n\n- **转交人**：${params.actorName}\n- **说明**：${params.reason}\n- **摘要**：${params.title}`,
      actionPath: params.detailUrl,
      category: 'approval_transfer',
      subjectId: params.subjectId,
    }).catch(() => undefined),
    createDingtalkTodoTasks(database, {
      domain: params.domain,
      entityId: params.entityId,
      recipientUserIds: [params.toUserId],
      subject: `[转交审批] ${domainLabel} ${params.code}`,
      description: `${params.actorName} 转交：${params.reason}`,
      actionPath: params.detailUrl,
      subjectId: params.subjectId,
    }).catch(() => undefined),
    deliverInAppSafe(
      params.inAppStore,
      [params.toUserId],
      `[转交待办] ${domainLabel} ${params.code}`,
      `${params.actorName} 将 ${params.title} 转交给您审批（${params.reason}）`,
      `approval-transfer:${params.domain}:${params.entityId}`,
    ),
  ]);

  return { transferred: true };
}

/**
 * Adds a before-signer (前加签) or after-signer (后加签) stage dynamically onto
 * a pending approval instance and synchronizes DingTalk Work Notice + Todo.
 */
export async function addSignerToApprovalTask(
  database: DatabaseManager,
  params: {
    expectedSnapshot?: string;
    domain: string;
    entityId: string;
    subjectId?: string | null;
    code: string;
    title: string;
    detailUrl: string;
    actorUserId: string;
    actorName: string;
    signerUserId: string;
    signerUserName: string;
    position: 'before' | 'after';
    reason: string;
    inAppStore?: InAppStore;
  },
): Promise<{ totalStages: number }> {
  const domainLabel = APPROVAL_DOMAIN_LABELS[params.domain] ?? params.domain;
  const nowIso = new Date().toISOString();

  const existing = (await database
    .repository('erpApprovalInstances')
    .findOne({
      filter: { domain: params.domain, entityId: params.entityId } as never,
    })
    .catch(() => null)) as Row | null;
  if (
    params.expectedSnapshot &&
    (existing?.status !== 'pending' ||
      existing.stagesSnapshotJson !== params.expectedSnapshot)
  )
    throw stageChanged();

  let stages: ApprovalStageState[] = existing
    ? parseJson<ApprovalStageState[]>(existing.stagesSnapshotJson, [])
    : [
        {
          stageIndex: 0,
          name: `${domainLabel}审批`,
          mode: 'any',
          approverUserIds: [params.actorUserId],
          status: 'pending',
          decisions: [],
        },
      ];
  const currentIdx = existing ? Number(existing.currentStageIndex) || 0 : 0;

  const newStage: ApprovalStageState = {
    stageId: randomUUID(),
    stageIndex: 0,
    name: `${params.position === 'before' ? '前加签' : '后加签'}（${params.signerUserName}）`,
    mode: 'any',
    approverUserIds: [params.signerUserId],
    status: params.position === 'before' ? 'pending' : 'waiting',
    decisions: [],
  };

  if (stages[currentIdx]) stages[currentIdx].stageId = randomUUID();
  if (params.position === 'before') {
    if (stages[currentIdx]) stages[currentIdx].status = 'waiting';
    stages.splice(currentIdx, 0, newStage);
  } else {
    stages.splice(currentIdx + 1, 0, newStage);
  }
  stages = stages.map((s, idx) => ({ ...s, stageIndex: idx }));

  const activeApprovers = stages[currentIdx]
    ? remainingApprovers(stages[currentIdx])
    : [params.signerUserId];
  const instanceId = existing ? text(existing.id) : randomUUID();

  if (existing) {
    const updated = await database
      .repository('erpApprovalInstances')
      .updateMany({
        filter: {
          id: instanceId,
          status: 'pending',
          stagesSnapshotJson: text(existing.stagesSnapshotJson),
        },
        values: {
          totalStages: stages.length,
          stagesSnapshotJson: JSON.stringify(stages),
          currentApproverIdsJson: JSON.stringify(activeApprovers),
          updatedAt: nowIso,
        } as never,
      });
    if (updated.updatedCount !== 1) throw stageChanged();
  } else {
    await database.repository('erpApprovalInstances').createOne({
      values: {
        id: instanceId,
        subjectId: params.subjectId ?? null,
        domain: params.domain,
        entityId: params.entityId,
        code: params.code,
        title: params.title,
        initiatorUserId: params.actorUserId,
        initiatorName: params.actorName,
        status: 'pending',
        currentStageIndex: currentIdx,
        totalStages: stages.length,
        stagesSnapshotJson: JSON.stringify(stages),
        currentApproverIdsJson: JSON.stringify(activeApprovers),
        ccUserIdsJson: '[]',
        detailUrl: params.detailUrl,
        createdAt: nowIso,
        updatedAt: nowIso,
      } as never,
    });
  }

  await appendApprovalHistory(database, {
    instanceId,
    subjectId: params.subjectId,
    domain: params.domain,
    entityId: params.entityId,
    code: params.code,
    title: params.title,
    stageIndex: currentIdx + (params.position === 'before' ? 0 : 1),
    stageName: newStage.name,
    action: 'add_signer',
    actorUserId: params.actorUserId,
    actorName: params.actorName,
    comment: `${params.position === 'before' ? '前加签' : '后加签'} ${params.signerUserName}：${params.reason}`,
  });

  if (params.position === 'before') {
    await Promise.all([
      sendDingtalkWorkNotice(database, {
        recipientUserIds: [params.signerUserId],
        title: `[前加签待办] ${domainLabel} ${params.code}`,
        markdown: `### [${domainLabel}] ${params.actorName} 邀请您前加签：${params.code}\n\n- **说明**：${params.reason}\n- **摘要**：${params.title}`,
        actionPath: params.detailUrl,
        category: 'approval_add_signer',
        subjectId: params.subjectId,
      }).catch(() => undefined),
      createDingtalkTodoTasks(database, {
        domain: params.domain,
        entityId: params.entityId,
        recipientUserIds: [params.signerUserId],
        subject: `[加签审批] ${domainLabel} ${params.code}`,
        description: `${params.actorName} 发起前加签：${params.reason}`,
        actionPath: params.detailUrl,
        subjectId: params.subjectId,
      }).catch(() => undefined),
      deliverInAppSafe(
        params.inAppStore,
        [params.signerUserId],
        `[加签待办] ${domainLabel} ${params.code}`,
        `${params.actorName} 邀请您对 ${params.title} 进行前加签审批`,
        `approval-addsigner:${params.domain}:${params.entityId}`,
      ),
    ]);
  }

  return { totalStages: stages.length };
}

/**
 * Sends a targeted DingTalk + In-App reminder to the ACTUAL pending approvers
 * (and their active OOO delegates) of a document, instead of reminding self.
 */
export async function remindActualApprovers(
  database: DatabaseManager,
  params: {
    domain: string;
    entityId: string;
    subjectId?: string | null;
    code: string;
    title: string;
    detailUrl: string;
    actorUserId: string;
    actorName: string;
    inAppStore?: InAppStore;
  },
): Promise<{
  recipientCount: number;
  workNotice: { sent: number; failed: number; skipped: number; error?: string };
}> {
  const domainLabel = APPROVAL_DOMAIN_LABELS[params.domain] ?? params.domain;
  const instance = (await database
    .repository('erpApprovalInstances')
    .findOne({
      filter: { domain: params.domain, entityId: params.entityId } as never,
    })
    .catch(() => null)) as Row | null;

  let baseApprovers = instance
    ? parseJson<string[]>(instance.currentApproverIdsJson, [])
    : [];
  if (baseApprovers.length === 0) {
    baseApprovers = await resolveDefaultApproversForDomain(database, {
      domain: params.domain,
      subjectId: params.subjectId,
      excludeUserId: params.actorUserId,
    });
  }
  const expanded = await expandApproversWithDelegations(
    database,
    params.domain,
    baseApprovers,
  );
  const recipients =
    expanded.recipientIds.length > 0
      ? expanded.recipientIds
      : [params.actorUserId];

  const workNotice = await sendDingtalkWorkNotice(database, {
    recipientUserIds: recipients,
    title: `[审批催办] ${domainLabel} ${params.code}`,
    markdown: `### [${domainLabel}] 审批催办提醒：${params.code}\n\n- **摘要**：${params.title}\n- **催办人**：${params.actorName}\n- 请尽快登录 ERP 完成审批处理。`,
    actionPath: params.detailUrl,
    category: 'approval_remind',
    subjectId: params.subjectId,
  });

  await deliverInAppSafe(
    params.inAppStore,
    recipients,
    `[审批催办] ${domainLabel} ${params.code}`,
    `${params.actorName} 提醒您及时审批：${params.title}`,
    `approval-remind:${params.domain}:${params.entityId}`,
  );

  await appendApprovalHistory(database, {
    instanceId: instance ? text(instance.id) : null,
    subjectId: params.subjectId,
    domain: params.domain,
    entityId: params.entityId,
    code: params.code,
    title: params.title,
    action: 'remind',
    actorUserId: params.actorUserId,
    actorName: params.actorName,
    comment: `向 ${recipients.length} 位待审人发送钉钉及站内催办`,
  });

  return { recipientCount: recipients.length, workNotice };
}

/**
 * Checks overdue pending approval instances (`slaDueAt < now` and not yet
 * escalated) and dispatches automatic DingTalk escalation reminders.
 */
export async function runSlaEscalationSweep(
  database: DatabaseManager,
  inAppStore?: InAppStore,
): Promise<{ checked: number; escalated: number }> {
  let pending: Row[];
  try {
    pending = await database.repository('erpApprovalInstances').findMany({
      filter: { status: 'pending' } as never,
      limit: 500,
    });
  } catch {
    return { checked: 0, escalated: 0 };
  }

  const nowIso = new Date().toISOString();
  let escalated = 0;

  for (const inst of pending) {
    const slaDueAt = text(inst.slaDueAt);
    if (!slaDueAt || slaDueAt > nowIso || text(inst.escalatedAt)) continue;

    const domain = text(inst.domain);
    const entityId = text(inst.entityId);
    const code = text(inst.code);
    const title = text(inst.title);
    const detailUrl = text(inst.detailUrl) || '/inbox?tab=approvals';
    const subjectId = text(inst.subjectId) || null;
    const domainLabel = APPROVAL_DOMAIN_LABELS[domain] ?? domain;

    const currentApprovers = parseJson<string[]>(
      inst.currentApproverIdsJson,
      [],
    );
    const matched = await matchApprovalFlowRule(database, {
      domain,
      subjectId,
      amount: text(inst.amount) || null,
    });
    const targets = [
      ...new Set([...currentApprovers, ...(matched?.escalateToUserIds ?? [])]),
    ];

    if (targets.length > 0) {
      await Promise.all([
        sendDingtalkWorkNotice(database, {
          recipientUserIds: targets,
          title: `[审批超时升级] ${domainLabel} ${code}`,
          markdown: `### [${domainLabel}] 审批已超时，请立即处理：${code}\n\n- **摘要**：${title}\n- **SLA 截止时间**：${slaDueAt}`,
          actionPath: detailUrl,
          category: 'approval_sla_escalation',
          subjectId,
        }).catch(() => undefined),
        deliverInAppSafe(
          inAppStore,
          targets,
          `[审批超时升级] ${domainLabel} ${code}`,
          `${title} 已超过审批时限（${slaDueAt.slice(0, 16).replace('T', ' ')}），请尽快处理`,
          `approval-sla:${domain}:${entityId}`,
        ),
      ]);
    }

    await database
      .repository('erpApprovalInstances')
      .updateOne({
        filter: { id: text(inst.id) },
        values: { escalatedAt: nowIso, updatedAt: nowIso } as never,
      })
      .catch(() => undefined);

    await appendApprovalHistory(database, {
      instanceId: text(inst.id),
      subjectId,
      domain,
      entityId,
      code,
      title,
      action: 'escalate',
      actorUserId: 'system',
      actorName: 'SLA 监控引擎',
      comment: `审批超过截止时间 ${slaDueAt}，已自动升级催办 ${targets.length} 人`,
    });

    escalated += 1;
  }

  return { checked: pending.length, escalated };
}
