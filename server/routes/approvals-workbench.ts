import {
  authenticationToken,
  type AuthEnv,
} from '@nocobase/app-plugin-authentication';
import {
  authorizationToken,
  type AuthorizationEnv,
} from '@nocobase/app-plugin-authorization/server';
import { inAppNotificationStoreToken } from '@nocobase/app-plugin-notification-in-app/server';
import type { Application } from '@nocobase/app-server/application';
import {
  ApiError,
  apiErrorHandler,
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  defineApiRoutes,
  describeRoute,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import {
  databaseManagerToken,
  type FilterBuilder,
  type FilterNode,
} from '@nocobase/db';
import { randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { currentCompanyForUser } from '../providers/company-identity.js';
import { executionResourceIds } from '../providers/execution-resources.js';
import { recordSystemAudit } from '../providers/finance-governance.js';
import { inAppDeliveryId } from '../providers/in-app-delivery-id.js';
import { decidePeriodReopen } from '../providers/period-reopen-service.js';
import { isSuperAdmin } from '../providers/super-admin.js';
import { businessDate } from '../providers/business-date.js';
import {
  addSignerToApprovalTask,
  checkIntermediateStageGate,
  evaluateStageAccess,
  onApprovalDecided,
  onApprovalSubmitted,
  remindActualApprovers,
  resolveActiveDelegationsForDelegate,
  runSlaEscalationSweep,
  transferApprovalTask,
  type ApprovalStageState,
} from '../providers/approval-orchestrator.js';

type Env = AuthEnv & AuthorizationEnv;
type Row = Record<string, unknown>;

const ASSET_CATEGORY_ZH: Record<string, string> = {
  electronics: '电子设备',
  furniture: '办公家具',
  vehicle: '车辆',
  machinery: '机械设备',
  instrument: '检测仪器',
  other: '其他',
};

const ORG_KIND_ZH: Record<string, string> = {
  subjects: '组织主体',
  units: '组织单元',
  positions: '岗位',
  sectors: '业务板块',
  regions: '业务区域',
  relations: '组织关系',
};

function fieldIn(
  f: FilterBuilder,
  field: string,
  ids: readonly string[],
): FilterNode {
  if (!ids.length) return f.string(field).eq('__none__');
  if (ids.length <= 100) return f.or(ids.map((id) => f.string(field).eq(id)));
  const mid = Math.floor(ids.length / 2);
  return f.or([
    fieldIn(f, field, ids.slice(0, mid)),
    fieldIn(f, field, ids.slice(mid)),
  ]);
}

const errors = {
  ...apiErrorResponses,
  '400': apiErrorResponse(400),
  '403': apiErrorResponse(403),
  '404': apiErrorResponse(404),
};

const object = z.record(z.string(), z.unknown());

const text = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : '';

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

export interface PendingApprovalItem {
  id: string;
  domain:
    | 'pr'
    | 'po'
    | 'requisition'
    | 'so'
    | 'inbound'
    | 'outbound'
    | 'transfer'
    | 'count'
    | 'hse_permit'
    | 'asset_scrap'
    | 'shift_report'
    | 'overtime'
    | 'period_reopen'
    | 'people_change'
    | 'org_change';
  code: string;
  title: string;
  subjectId: string | null;
  companyName: string;
  amount: string | null;
  status: string;
  version: number;
  lifecycleVersion: number;
  createdAt: string;
  detailUrl: string;
  approveEndpoint: string | null;
  rejectEndpoint?: string | null;
  approveBodyKind:
    | 'execution'
    | 'demand'
    | 'hse_permit'
    | 'shift_report'
    | 'overtime'
    | 'asset_scrap'
    | 'period_reopen'
    | 'org_change'
    | 'people_change'
    | 'none';
  workflow?: {
    instanceId: string;
    supportsPeriodStageCheck?: boolean;
    currentStageIndex: number;
    totalStages: number;
    currentStageName: string;
    hasNextStage: boolean;
    slaDueAt: string | null;
    isOverdue: boolean;
    initiatorName: string | null;
    delegatedFromUserId?: string | null;
    delegatedFromName?: string | null;
    needsProxyDecision?: boolean;
  };
  context?: {
    lineCount?: number;
    onHandQty?: string | null;
    lastPoUnitPrice?: string | null;
    currentUnitPrice?: string | null;
    priceVariancePct?: number | null;
    partnerName?: string | null;
  };
}

const timelineQuery = z.object({
  domain: z.string().trim().min(1).max(48),
  entityId: z.string().trim().min(1).max(64),
});

const stageAdvanceBody = z.strictObject({
  domain: z.string().trim().min(1).max(48),
  entityId: z.string().trim().min(1).max(64),
  comment: z.string().trim().max(1000).optional(),
  onBehalfOfUserId: z.string().trim().max(64).nullable().optional(),
  onBehalfOfName: z.string().trim().max(120).nullable().optional(),
});

const proxyDecisionBody = z.strictObject({
  domain: z.string().trim().min(1).max(48),
  entityId: z.string().trim().min(1).max(64),
  decision: z.enum(['approve', 'reject']),
  expectedStageIndex: z.number().int().nonnegative().optional(),
  reason: z.string().trim().min(1).max(1000),
});

const transferBody = z.strictObject({
  domain: z.string().trim().min(1).max(48),
  entityId: z.string().trim().min(1).max(64),
  code: z.string().trim().max(128).default(''),
  title: z.string().trim().max(300).default(''),
  subjectId: z.string().uuid().nullable().optional(),
  detailUrl: z.string().trim().max(300).default('/inbox?tab=approvals'),
  toUserId: z.string().trim().min(1).max(64),
  reason: z.string().trim().min(1).max(500),
});

const addSignerBody = z.strictObject({
  domain: z.string().trim().min(1).max(48),
  entityId: z.string().trim().min(1).max(64),
  code: z.string().trim().max(128).default(''),
  title: z.string().trim().max(300).default(''),
  subjectId: z.string().uuid().nullable().optional(),
  detailUrl: z.string().trim().max(300).default('/inbox?tab=approvals'),
  signerUserId: z.string().trim().min(1).max(64),
  position: z.enum(['before', 'after']).default('before'),
  reason: z.string().trim().min(1).max(500),
});

const remindBody = z.strictObject({
  domain: z.string().trim().min(1).max(48),
  entityId: z.string().trim().min(1).max(64),
  code: z.string().trim().max(128).default(''),
  title: z.string().trim().max(300).default(''),
  subjectId: z.string().uuid().nullable().optional(),
  detailUrl: z.string().trim().max(300).default('/inbox?tab=approvals'),
});

const flowRuleStageSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  mode: z.enum(['any', 'all']).default('any'),
  approverUserIds: z.array(z.string().trim().min(1).max(64)).max(30).default([]),
});

const flowRuleSaveBody = z.strictObject({
  subjectId: z.string().uuid().nullable().optional(),
  domain: z.string().trim().min(1).max(48),
  name: z.string().trim().min(1).max(160),
  minAmount: z.string().trim().max(40).nullable().optional(),
  maxAmount: z.string().trim().max(40).nullable().optional(),
  stages: z.array(flowRuleStageSchema).min(1).max(8),
  ccUserIds: z.array(z.string().trim().min(1).max(64)).max(30).default([]),
  slaHours: z.coerce.number().int().min(1).max(720).nullable().optional(),
  escalateToUserIds: z.array(z.string().trim().min(1).max(64)).max(20).default([]),
  priority: z.coerce.number().int().min(1).max(1000).default(100),
  enabled: z.boolean().default(true),
});

const commentsQuery = z.object({
  entityType: z.string().trim().min(1).max(64),
  entityId: z.string().trim().min(1).max(64),
});

const commentCreateBody = z.strictObject({
  subjectId: z.string().uuid().nullable().optional(),
  entityType: z.string().trim().min(1).max(64),
  entityId: z.string().trim().min(1).max(64),
  content: z.string().trim().min(1).max(2000),
  mentionedUserIds: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
});

const delegationCreateBody = z.strictObject({
  subjectId: z.string().uuid().nullable().optional(),
  delegateUserId: z.string().trim().min(1).max(64),
  domains: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  reason: z.string().trim().max(256).optional(),
});

const idParam = z.object({ id: z.string().uuid() });

const globalSearchQuery = z.object({
  q: z.string().trim().min(1).max(100),
  limit: z.coerce.number().int().min(1).max(30).default(12),
});

const auditCenterQuery = z.object({
  module: z.string().trim().max(64).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

const essOvertimeBody = z.strictObject({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  hours: z.coerce.number().min(0.5).max(16),
  type: z.enum(['weekday', 'weekend', 'holiday']).default('weekday'),
  compensation: z.enum(['pay', 'comp_off']).default('comp_off'),
  reason: z.string().trim().min(2).max(500),
});

const essHazardBody = z.strictObject({
  location: z.string().trim().min(2).max(200),
  level: z.enum(['general', 'major']).default('general'),
  description: z.string().trim().min(4).max(1000),
});

export const approvalsWorkbenchRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const database = app.container.resolve(databaseManagerToken);
    const auth = app.container.resolve(authenticationToken);
    const authz = app.container.resolve(authorizationToken);
    const timeZone =
      app.config.get<string>('people.timeZone') ?? 'Asia/Shanghai';

    const isRoot = (c: Context<Env>) =>
      isSuperAdmin(database, { type: 'user', id: String(c.get('auth')!.user.id) });

    const permits = async (
      c: Context<Env>,
      type: 'page' | 'settings' | 'composite',
      id: string,
      action: string,
    ): Promise<boolean> => {
      if (await isRoot(c)) return true;
      const decision = await c.get('authz').authorize({
        resource: { type, id },
        action,
      });
      if (type === 'composite') {
        return decision.effect !== 'deny';
      }
      return decision.effect === 'permit';
    };

    const resolveAllowedCompanies = async (
      c: Context<Env>,
      readAllCheck?: () => Promise<boolean>,
    ): Promise<{ all: boolean; ids: string[]; map: Map<string, string> }> => {
      const companies = (await database
        .repository('orgSubjects')
        .findMany({
          filter: { type: 'company', status: 'active' },
          limit: 500,
        })
        .catch(() => [])) as unknown as Row[];
      const map = new Map<string, string>();
      for (const row of companies) {
        map.set(text(row.id), text(row.name) || text(row.code));
      }
      if ((await isRoot(c)) || (readAllCheck && (await readAllCheck()))) {
        return { all: true, ids: [...map.keys()], map };
      }
      const userId = String(c.get('auth')!.user.id);
      const own = await currentCompanyForUser(
        database,
        timeZone,
        { type: 'user', id: userId },
      );
      return { all: false, ids: own ? [own] : [], map };
    };

    const filterByCompanies = (
      rows: Row[],
      allowedIds: readonly string[],
      all: boolean,
    ): Row[] => {
      if (all) return rows;
      if (allowedIds.length === 0) return [];
      const set = new Set(allowedIds);
      return rows.filter((r) => set.has(text(r.subjectId)));
    };

    const router = new Hono<Env>();
    router.onError((error, c) => apiErrorHandler(error, c));

    for (const prefix of [
      '/approvals',
      '/approvals/*',
      '/comments',
      '/comments/*',
      '/search',
      '/search/*',
      '/audit-center',
      '/audit-center/*',
      '/account',
      '/account/*',
    ]) {
      router.use(prefix, auth.required(), authz.middleware());
    }

    // 1. Unified Pending Approvals Aggregator with Decision Context
    router.get(
      '/approvals/pending',
      describeRoute({
        operationId: 'getUnifiedPendingApprovals',
        summary:
          'Aggregate pending approval tasks across all ERP modules with decision context',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        const userId = String(c.get('auth')!.user.id);

        const [
          canPr,
          canPo,
          canReq,
          canSo,
          canStock,
          canTransfer,
          canCount,
          canHse,
          canAsset,
          canProd,
          canOrg,
          canPeople,
          canFinApprove,
          canReadAllOps,
          canReadAllFin,
        ] = await Promise.all([
          permits(c, 'composite', 'procurement.requests', 'review'),
          permits(c, 'composite', executionResourceIds.purchaseOrders, 'review'),
          permits(c, 'composite', 'requisitions.requests', 'review'),
          permits(c, 'composite', executionResourceIds.salesOrders, 'review'),
          permits(c, 'composite', executionResourceIds.stockDocuments, 'review'),
          permits(c, 'composite', executionResourceIds.stockTransfers, 'review'),
          permits(c, 'composite', executionResourceIds.stockCounts, 'review'),
          permits(c, 'settings', 'hse', 'approve'),
          permits(c, 'settings', 'assets', 'approve'),
          permits(c, 'settings', 'production', 'approve'),
          permits(c, 'settings', 'organization', 'approve'),
          permits(c, 'page', 'people-approvals', 'access'),
          permits(c, 'settings', 'finance', 'approve'),
          permits(c, 'settings', 'operations', 'readAll'),
          permits(c, 'settings', 'finance', 'readAll'),
        ]);

        const safeFind = async (
          collection: string,
          filter: Record<string, unknown>,
          limit = 100,
        ): Promise<Row[]> =>
          await database
            .repository(collection)
            .findMany({
              filter: filter as never,
              sort: (s) => [s.field('createdAt').desc()],
              limit,
            })
            .catch(() => []);

        const [{ delegatorIds, delegatorNameMap, rows: validDelegations }, pendingInstances] =
          await Promise.all([
            resolveActiveDelegationsForDelegate(database, userId),
            safeFind('erpApprovalInstances', { status: 'pending' }, 300),
          ]);

        // Map delegator domains so a delegate only receives approvals in the delegated scope
        const delegatorDomainsByUser = new Map<string, Set<string>>();
        for (const d of validDelegations) {
          const dUid = text(d.delegatorUserId);
          if (!dUid) continue;
          let doms: string[];
          try {
            const parsed: unknown = d.domains ? JSON.parse(text(d.domains)) : ['all'];
            doms = Array.isArray(parsed) ? parsed.map((v) => String(v)) : ['all'];
          } catch {
            doms = ['all'];
          }
          const set = delegatorDomainsByUser.get(dUid) ?? new Set<string>();
          for (const dm of doms) set.add(dm);
          delegatorDomainsByUser.set(dUid, set);
        }

        const delegatorsForDomain = (dom: string): Set<string> => {
          const matched = new Set<string>();
          for (const dUid of delegatorIds) {
            const doms = delegatorDomainsByUser.get(dUid);
            if (!doms || doms.has('all') || doms.has(dom)) matched.add(dUid);
          }
          return matched;
        };

        const instByKey = new Map<string, Row>();
        const assignedEntityKeys = new Set<string>();
        const assignedDomains = new Set<string>();
        for (const inst of pendingInstances) {
          const dom = text(inst.domain);
          const eid = text(inst.entityId);
          const key = `${dom}:${eid}`;
          instByKey.set(key, inst);
          let curApprovers: string[];
          try {
            curApprovers = JSON.parse(
              text(inst.currentApproverIdsJson) || '[]',
            ) as string[];
          } catch {
            curApprovers = [];
          }
          const domDelegators = delegatorsForDomain(dom);
          if (
            curApprovers.includes(userId) ||
            curApprovers.some((uid) => domDelegators.has(uid))
          ) {
            assignedEntityKeys.add(key);
            assignedDomains.add(dom);
          }
        }

        // Fast-path exit for frontline/non-approver roles with zero approval permissions
        // and zero delegated/assigned tasks: skips 500-row orgSubjects + 13 domain scans!
        const hasAnyApprovalAccess =
          canPr ||
          canPo ||
          canReq ||
          canSo ||
          canStock ||
          canTransfer ||
          canCount ||
          canHse ||
          canAsset ||
          canProd ||
          canOrg ||
          canPeople ||
          canFinApprove ||
          assignedDomains.size > 0;
        if (!hasAnyApprovalAccess) {
          return c.json({
            data: {
              total: 0,
              countsByDomain: {},
              items: [],
              activeDelegations: validDelegations.map((d) => ({
                id: text(d.id),
                delegatorUserId: text(d.delegatorUserId),
                delegatorName:
                  delegatorNameMap.get(text(d.delegatorUserId)) ??
                  text(d.delegatorUserId),
                startDate: text(d.startDate),
                endDate: text(d.endDate),
              })),
            },
          });
        }

        const [scope, callerIsRoot] = await Promise.all([
          resolveAllowedCompanies(c, async () => canReadAllOps || canReadAllFin),
          isRoot(c),
        ]);
        const companyName = (sid: string | null) =>
          (sid ? scope.map.get(sid) : undefined) ?? '集团/总部';

        const keepRows = (rows: Row[], domain: string, hasNative: boolean): Row[] => {
          const allowedSet = new Set(scope.ids);
          return rows.filter((r) => {
            const id = text(r.id);
            if (assignedEntityKeys.has(`${domain}:${id}`)) return true;
            if (!hasNative) return false;
            return scope.all || allowedSet.has(text(r.subjectId));
          });
        };

        const items: PendingApprovalItem[] = [];
        const addCompanySuffix = (url: string, sid: string | null) => {
          if (!sid) return url;
          return url.includes('?')
            ? `${url}&subjectId=${encodeURIComponent(sid)}`
            : `${url}?subjectId=${encodeURIComponent(sid)}`;
        };

        const [
          prRows,
          poRows,
          reqRows,
          soRows,
          docRows,
          transferRows,
          countRows,
          permitRows,
          assetRows,
          shiftRows,
          overtimeRows,
          orgChangeRows,
          periodReopenRows,
          peopleTaskRows,
        ] = await Promise.all([
          canPr || assignedDomains.has('pr')
            ? safeFind('purchaseRequests', { status: 'pending' })
            : [],
          canPo || assignedDomains.has('po')
            ? safeFind('purchaseOrders', { status: 'pending' })
            : [],
          canReq || assignedDomains.has('requisition')
            ? safeFind('materialIssueRequests', { status: 'pending' })
            : [],
          canSo || assignedDomains.has('so')
            ? safeFind('salesOrders', { status: 'pending' })
            : [],
          canStock ||
          assignedDomains.has('inbound') ||
          assignedDomains.has('outbound')
            ? safeFind('stockDocuments', { status: 'pending' })
            : [],
          canTransfer || assignedDomains.has('transfer')
            ? safeFind('stockTransfers', { status: 'pending' })
            : [],
          canCount || assignedDomains.has('count')
            ? safeFind('stockCounts', { status: 'pending' })
            : [],
          canHse || assignedDomains.has('hse_permit')
            ? safeFind('hseWorkPermits', { status: 'submitted' })
            : [],
          canAsset || assignedDomains.has('asset_scrap')
            ? safeFind('assets', { scrapPending: true })
            : [],
          canProd || assignedDomains.has('shift_report')
            ? safeFind('prdShiftReports', { status: 'submitted' })
            : [],
          canProd || assignedDomains.has('overtime')
            ? database
                .repository('prdOvertimeRequests')
                .findMany({
                  filter: (f) =>
                    f.or([
                      f.string('status').eq('submitted'),
                      f.string('status').eq('pending'),
                    ]),
                  sort: (s) => [s.field('createdAt').desc()],
                  limit: 100,
                })
                .catch(() => [] as Row[])
            : Promise.resolve([] as Row[]),
          canOrg || assignedDomains.has('org_change')
            ? safeFind('orgPendingChanges', { status: 'awaiting_approval' })
            : [],
          canFinApprove || assignedDomains.has('period_reopen')
            ? safeFind('finPeriods', { status: 'reopen_pending' })
            : [],
          canPeople || assignedDomains.has('people_change')
            ? safeFind('peopleApprovalTasks', { status: 'pending' }, 100)
            : [],
        ]);

        // Load decision context caches (strictly company-scoped or explicitly assigned) for PO/SO/PR/Requisition enrichment
        const scopedPo = keepRows(poRows, 'po', canPo);
        const scopedSo = keepRows(soRows, 'so', canSo);
        const scopedPr = keepRows(prRows, 'pr', canPr);
        const scopedReq = keepRows(reqRows, 'requisition', canReq);

        const contextSubjectIds = [
          ...new Set(
            [...scopedPo, ...scopedSo, ...scopedPr, ...scopedReq]
              .map((r) => text(r.subjectId))
              .filter(Boolean),
          ),
        ];

        const loadLineContext = async (
          lineTable: string,
          fkField: string,
          parentIds: string[],
        ): Promise<Map<string, Row[]>> => {
          const grouped = new Map<string, Row[]>();
          if (parentIds.length === 0) return grouped;
          const lines = (await database
            .repository(lineTable)
            .findMany({
              filter: (f) => fieldIn(f, fkField, parentIds),
              limit: 2000,
            })
            .catch(() => [])) as unknown as Row[];
          for (const l of lines) {
            const pid = text(l[fkField]);
            const arr = grouped.get(pid) ?? [];
            arr.push(l);
            grouped.set(pid, arr);
          }
          return grouped;
        };

        const [poLinesMap, soLinesMap, prLinesMap, reqLinesMap] =
          await Promise.all([
            loadLineContext(
              'purchaseOrderLines',
              'orderId',
              scopedPo.map((r) => text(r.id)),
            ),
            loadLineContext(
              'salesOrderLines',
              'orderId',
              scopedSo.map((r) => text(r.id)),
            ),
            loadLineContext(
              'purchaseRequestLines',
              'requestId',
              scopedPr.map((r) => text(r.id)),
            ),
            loadLineContext(
              'materialIssueRequestLines',
              'requestId',
              scopedReq.map((r) => text(r.id)),
            ),
          ]);

        // Load decision context ONLY for the exact SKUs present in pending lines (tiny indexed query!)
        const targetSkuIds = [
          ...new Set(
            [
              ...[...poLinesMap.values()].flat(),
              ...[...soLinesMap.values()].flat(),
              ...[...prLinesMap.values()].flat(),
              ...[...reqLinesMap.values()].flat(),
            ]
              .map((l) => text(l.skuId))
              .filter(Boolean),
          ),
        ];

        const onHandBySubjectSku = new Map<string, number>();
        const lastPoPriceBySubjectSku = new Map<string, number>();
        if (contextSubjectIds.length > 0 && targetSkuIds.length > 0) {
          const [balances, histPoLines] = await Promise.all([
            database
              .repository('stockBalances')
              .findMany({
                filter: (f) =>
                  f.and([
                    fieldIn(f, 'subjectId', contextSubjectIds),
                    fieldIn(f, 'skuId', targetSkuIds),
                  ]),
                limit: 500,
              })
              .catch(() => []) as Promise<unknown> as Promise<Row[]>,
            database
              .repository('purchaseOrderLines')
              .findMany({
                filter: (f) =>
                  f.and([
                    fieldIn(f, 'subjectId', contextSubjectIds),
                    fieldIn(f, 'skuId', targetSkuIds),
                  ]),
                sort: (s) => [s.field('createdAt').desc()],
                limit: 300,
              })
              .catch(() => []) as Promise<unknown> as Promise<Row[]>,
          ]);
          for (const b of balances) {
            const k = `${text(b.subjectId)}:${text(b.skuId)}`;
            onHandBySubjectSku.set(
              k,
              (onHandBySubjectSku.get(k) ?? 0) + num(b.availableQuantity ?? b.quantity),
            );
          }
          for (const pl of histPoLines) {
            const up = num(pl.unitPrice);
            if (up <= 0) continue;
            const k = `${text(pl.subjectId)}:${text(pl.skuId)}`;
            if (!lastPoPriceBySubjectSku.has(k)) {
              lastPoPriceBySubjectSku.set(k, up);
            }
          }
        }

        const buildOrderContext = (
          sid: string,
          lines: Row[],
          partnerSnapshot?: unknown,
        ): PendingApprovalItem['context'] => {
          let totalOnHand = 0;
          let matchedStock = false;
          let firstCurrentPrice: number | null = null;
          let firstHistPrice: number | null = null;
          for (const line of lines) {
            const skuId = text(line.skuId);
            if (skuId) {
              const k = `${sid}:${skuId}`;
              if (onHandBySubjectSku.has(k)) {
                totalOnHand += onHandBySubjectSku.get(k) ?? 0;
                matchedStock = true;
              }
              const curr = num(line.unitPrice);
              if (curr > 0 && firstCurrentPrice === null) {
                firstCurrentPrice = curr;
                firstHistPrice = lastPoPriceBySubjectSku.get(k) ?? null;
              }
            }
          }
          let partnerName: string | null = null;
          if (
            partnerSnapshot &&
            typeof partnerSnapshot === 'object' &&
            'name' in (partnerSnapshot as Record<string, unknown>)
          ) {
            partnerName = text((partnerSnapshot as Record<string, unknown>).name);
          }
          const variance =
            firstCurrentPrice !== null &&
            firstHistPrice !== null &&
            firstHistPrice > 0
              ? Number(
                  (
                    ((firstCurrentPrice - firstHistPrice) / firstHistPrice) *
                    100
                  ).toFixed(1),
                )
              : null;
          return {
            lineCount: lines.length,
            onHandQty: matchedStock ? totalOnHand.toFixed(2) : null,
            lastPoUnitPrice:
              firstHistPrice !== null ? firstHistPrice.toFixed(2) : null,
            currentUnitPrice:
              firstCurrentPrice !== null ? firstCurrentPrice.toFixed(2) : null,
            priceVariancePct: variance,
            partnerName,
          };
        };

        for (const r of scopedPr) {
          const sid = text(r.subjectId) || null;
          const id = text(r.id);
          const lines = prLinesMap.get(id) ?? [];
          items.push({
            id,
            domain: 'pr',
            code: text(r.code) || id.slice(0, 8),
            title: text(r.usage) || text(r.notes) || text(r.code) || '采购申请',
            subjectId: sid,
            companyName: companyName(sid),
            amount: null,
            status: text(r.status),
            version: num(r.revision) || 1,
            lifecycleVersion: num(r.lifecycleVersion) || 0,
            createdAt: text(r.createdAt),
            detailUrl: addCompanySuffix(
              `/functions/procurement/requests/${id}`,
              sid,
            ),
            approveEndpoint: `procurement/requests/${id}/approve`,
            rejectEndpoint: `procurement/requests/${id}/return`,
            approveBodyKind: 'demand',
            context: sid ? buildOrderContext(sid, lines) : undefined,
          });
        }

        for (const r of scopedPo) {
          const sid = text(r.subjectId) || null;
          const id = text(r.id);
          const lines = poLinesMap.get(id) ?? [];
          items.push({
            id,
            domain: 'po',
            code: text(r.code) || id.slice(0, 8),
            title: text(r.notes) || text(r.reason) || text(r.code) || '采购订单',
            subjectId: sid,
            companyName: companyName(sid),
            amount: text(r.totalAmount) || null,
            status: text(r.status),
            version: num(r.revision) || 1,
            lifecycleVersion: num(r.lifecycleVersion) || 0,
            createdAt: text(r.createdAt),
            detailUrl: addCompanySuffix(
              `/functions/procurement/orders/${id}`,
              sid,
            ),
            approveEndpoint: `procurement/orders/${id}/approve`,
            rejectEndpoint: `procurement/orders/${id}/return`,
            approveBodyKind: 'execution',
            context: sid
              ? buildOrderContext(sid, lines, r.partnerSnapshot)
              : undefined,
          });
        }

        for (const r of scopedReq) {
          const sid = text(r.subjectId) || null;
          const id = text(r.id);
          const lines = reqLinesMap.get(id) ?? [];
          items.push({
            id,
            domain: 'requisition',
            code: text(r.code) || id.slice(0, 8),
            title: text(r.usage) || text(r.notes) || text(r.code) || '领用申请',
            subjectId: sid,
            companyName: companyName(sid),
            amount: null,
            status: text(r.status),
            version: num(r.revision) || 1,
            lifecycleVersion: num(r.lifecycleVersion) || 0,
            createdAt: text(r.createdAt),
            detailUrl: addCompanySuffix(
              `/functions/requisitions/requests/${id}`,
              sid,
            ),
            approveEndpoint: `requisitions/requests/${id}/approve`,
            rejectEndpoint: `requisitions/requests/${id}/return`,
            approveBodyKind: 'demand',
            context: sid ? buildOrderContext(sid, lines) : undefined,
          });
        }

        for (const r of scopedSo) {
          const sid = text(r.subjectId) || null;
          const id = text(r.id);
          const lines = soLinesMap.get(id) ?? [];
          items.push({
            id,
            domain: 'so',
            code: text(r.code) || id.slice(0, 8),
            title: text(r.notes) || text(r.reason) || text(r.code) || '销售订单',
            subjectId: sid,
            companyName: companyName(sid),
            amount: text(r.totalAmount) || null,
            status: text(r.status),
            version: num(r.revision) || 1,
            lifecycleVersion: num(r.lifecycleVersion) || 0,
            createdAt: text(r.createdAt),
            detailUrl: addCompanySuffix(`/functions/sales/orders/${id}`, sid),
            approveEndpoint: `sales/orders/${id}/approve`,
            rejectEndpoint: `sales/orders/${id}/return`,
            approveBodyKind: 'execution',
            context: sid
              ? buildOrderContext(sid, lines, r.partnerSnapshot)
              : undefined,
          });
        }

        for (const r of docRows.filter((row) => {
          const dom = text(row.direction) === 'outbound' ? 'outbound' : 'inbound';
          const id = text(row.id);
          if (assignedEntityKeys.has(`${dom}:${id}`)) return true;
          if (!canStock) return false;
          return scope.all || scope.ids.includes(text(row.subjectId));
        })) {
          const sid = text(r.subjectId) || null;
          const id = text(r.id);
          const isOut = text(r.direction) === 'outbound';
          items.push({
            id,
            domain: isOut ? 'outbound' : 'inbound',
            code: text(r.code) || id.slice(0, 8),
            title: text(r.notes) || text(r.kind) || text(r.code),
            subjectId: sid,
            companyName: companyName(sid),
            amount: null,
            status: text(r.status),
            version: num(r.revision) || 1,
            lifecycleVersion: num(r.lifecycleVersion) || 0,
            createdAt: text(r.createdAt),
            detailUrl: addCompanySuffix(
              isOut
                ? `/functions/warehouse/outbounds/${id}`
                : `/functions/warehouse/inbounds/${id}`,
              sid,
            ),
            approveEndpoint: `warehouse/documents/${id}/approve`,
            rejectEndpoint: `warehouse/documents/${id}/return`,
            approveBodyKind: 'execution',
          });
        }

        for (const r of keepRows(transferRows, 'transfer', canTransfer)) {
          const sid = text(r.subjectId) || null;
          const id = text(r.id);
          items.push({
            id,
            domain: 'transfer',
            code: text(r.code) || id.slice(0, 8),
            title: text(r.notes) || text(r.code) || '库存调拨',
            subjectId: sid,
            companyName: companyName(sid),
            amount: null,
            status: text(r.status),
            version: num(r.revision) || 1,
            lifecycleVersion: num(r.lifecycleVersion) || 0,
            createdAt: text(r.createdAt),
            detailUrl: addCompanySuffix(
              `/functions/warehouse/transfers/${id}`,
              sid,
            ),
            approveEndpoint: `warehouse/transfers/${id}/approve`,
            rejectEndpoint: `warehouse/transfers/${id}/return`,
            approveBodyKind: 'execution',
          });
        }

        for (const r of keepRows(countRows, 'count', canCount)) {
          const sid = text(r.subjectId) || null;
          const id = text(r.id);
          items.push({
            id,
            domain: 'count',
            code: text(r.code) || id.slice(0, 8),
            title: text(r.notes) || text(r.code) || '库存盘点',
            subjectId: sid,
            companyName: companyName(sid),
            amount: null,
            status: text(r.status),
            version: num(r.revision) || 1,
            lifecycleVersion: num(r.lifecycleVersion) || 0,
            createdAt: text(r.createdAt),
            detailUrl: addCompanySuffix(`/functions/warehouse/counts/${id}`, sid),
            approveEndpoint: `warehouse/counts/${id}/approve`,
            rejectEndpoint: `warehouse/counts/${id}/return`,
            approveBodyKind: 'execution',
          });
        }

        for (const r of keepRows(permitRows, 'hse_permit', canHse)) {
          const sid = text(r.subjectId) || null;
          const id = text(r.id);
          items.push({
            id,
            domain: 'hse_permit',
            code: text(r.permitNo) || id.slice(0, 8),
            title:
              text(r.workDescription) ||
              text(r.location) ||
              text(r.type) ||
              '特种作业票',
            subjectId: sid,
            companyName: companyName(sid),
            amount: null,
            status: text(r.status),
            version: num(r.version) || 1,
            lifecycleVersion: 0,
            createdAt: text(r.createdAt),
            detailUrl: addCompanySuffix(
              '/functions/hse/work-permits?status=submitted',
              sid,
            ),
            approveEndpoint: `hse/work-permits/${id}/transitions`,
            rejectEndpoint: `hse/work-permits/${id}/transitions`,
            approveBodyKind: 'hse_permit',
          });
        }

        for (const r of keepRows(assetRows, 'asset_scrap', canAsset)) {
          const sid = text(r.subjectId) || null;
          const id = text(r.id);
          const rawCat = text(r.category);
          const catLabel =
            ASSET_CATEGORY_ZH[rawCat] || rawCat || text(r.location);
          items.push({
            id,
            domain: 'asset_scrap',
            code: text(r.code) || id.slice(0, 8),
            title: catLabel ? `${text(r.name)}（${catLabel}）` : text(r.name),
            subjectId: sid,
            companyName: companyName(sid),
            amount: text(r.originalCost) || null,
            status: 'scrapPending',
            version: num(r.version) || 1,
            lifecycleVersion: 0,
            createdAt: text(r.updatedAt) || text(r.createdAt),
            detailUrl: addCompanySuffix('/functions/assets', sid),
            approveEndpoint: `assets/${id}/scrap/decision`,
            rejectEndpoint: `assets/${id}/scrap/decision`,
            approveBodyKind: 'asset_scrap',
          });
        }

        for (const r of keepRows(shiftRows, 'shift_report', canProd)) {
          const sid = text(r.subjectId) || null;
          const id = text(r.id);
          items.push({
            id,
            domain: 'shift_report',
            code: `${text(r.reportDate)}-${text(r.shift)}`,
            title: text(r.notes) || `${text(r.reportDate)} 生产班报`,
            subjectId: sid,
            companyName: companyName(sid),
            amount: null,
            status: text(r.status),
            version: num(r.version) || 1,
            lifecycleVersion: 0,
            createdAt: text(r.createdAt),
            detailUrl: addCompanySuffix('/functions/production/shift-reports', sid),
            approveEndpoint: `production/shift-reports/${id}/confirm`,
            rejectEndpoint: `production/shift-reports/${id}/void`,
            approveBodyKind: 'shift_report',
          });
        }

        for (const r of keepRows(overtimeRows, 'overtime', canProd)) {
          const sid = text(r.subjectId) || null;
          const id = text(r.id);
          items.push({
            id,
            domain: 'overtime',
            code:
              text(r.requestNo) ||
              `${text(r.businessDate)} (${text(r.hours)}h)`,
            title: text(r.reason) || '生产加班审批',
            subjectId: sid,
            companyName: companyName(sid),
            amount: null,
            status: text(r.status),
            version: num(r.version) || 1,
            lifecycleVersion: 0,
            createdAt: text(r.createdAt),
            detailUrl: addCompanySuffix('/functions/production/overtime', sid),
            approveEndpoint: `production/overtime/${id}/decision`,
            rejectEndpoint: `production/overtime/${id}/decision`,
            approveBodyKind: 'overtime',
          });
        }

        for (const r of orgChangeRows.filter(
          (row) => canOrg || assignedEntityKeys.has(`org_change:${text(row.id)}`),
        )) {
          const id = text(r.id);
          const kind = text(r.kind);
          const recordId = text(r.recordId);
          items.push({
            id,
            domain: 'org_change',
            code: ORG_KIND_ZH[kind] || kind || id.slice(0, 8),
            title: text(r.reason) || text(r.operation) || '组织架构变更审批',
            subjectId: null,
            companyName: '集团总部',
            amount: null,
            status: text(r.status),
            version: num(r.version) || 1,
            lifecycleVersion: 0,
            createdAt: text(r.createdAt),
            detailUrl:
              kind && recordId ? `/organization/${kind}/${recordId}` : '/organization',
            approveEndpoint: `organization/pending/${id}/approve`,
            rejectEndpoint: `organization/pending/${id}/cancel`,
            approveBodyKind: 'org_change',
          });
        }

        const peopleChangeById = new Map<string, Row>();
        if (peopleTaskRows.length > 0) {
          const changeIds = [
            ...new Set(
              peopleTaskRows.map((row) => text(row.changeId)).filter(Boolean),
            ),
          ];
          if (changeIds.length > 0) {
            const changeRows = (await database
              .repository('personnelChanges')
              .findMany({
                filter: (f) => fieldIn(f, 'id', changeIds),
                limit: 200,
              })
              .catch(() => [])) as unknown as Row[];
            for (const ch of changeRows) {
              peopleChangeById.set(text(ch.id), ch);
            }
          }
        }

        for (const r of peopleTaskRows) {
          const changeId = text(r.changeId);
          const change = peopleChangeById.get(changeId);
          const candidates = Array.isArray(r.candidates)
            ? (r.candidates as Array<{ id?: unknown }>)
            : [];
          const candidateIds = candidates
            .map((cand) => text(cand?.id))
            .filter(Boolean);
          const canActOnTask =
            callerIsRoot ||
            (candidateIds.length > 0
              ? candidateIds.includes(userId) ||
                candidateIds.some((cid) => delegatorIds.has(cid))
              : canPeople);
          if (!canActOnTask) continue;
          const changeData =
            change?.data && typeof change.data === 'object'
              ? (change.data as Record<string, unknown>)
              : {};
          const sid =
            text(changeData.targetSubjectId) ||
            text(change?.subjectId) ||
            null;
          const stageTitle = text(r.title) || text(r.stageKey) || '人事异动审批';
          const changeLabel = text(change?.name) || text(change?.code);
          const title = changeLabel
            ? `${changeLabel} · ${stageTitle}`
            : stageTitle;
          items.push({
            id: changeId || text(r.id),
            domain: 'people_change',
            code: text(change?.code) || changeId.slice(0, 8) || text(r.id).slice(0, 8),
            title,
            subjectId: sid,
            companyName: companyName(sid),
            amount: null,
            status: text(r.status),
            version: num(change?.version) || num(change?.revision) || 1,
            lifecycleVersion: 0,
            createdAt: text(r.createdAt),
            detailUrl: addCompanySuffix(
              changeId
                ? `/functions/personnel/changes/${changeId}`
                : '/functions/personnel/approvals',
              sid,
            ),
            approveEndpoint: changeId ? `people/changes/${changeId}/fire` : null,
            rejectEndpoint: changeId ? `people/changes/${changeId}/fire` : null,
            approveBodyKind: changeId ? 'people_change' : 'none',
          });
        }

        for (const r of keepRows(periodReopenRows, 'period_reopen', canFinApprove)) {
          const sid = text(r.subjectId) || null;
          const id = text(r.id);
          const periodCode = text(r.period) || id.slice(0, 7);
          const reopenReason = text(r.reason);
          items.push({
            id,
            domain: 'period_reopen',
            code: periodCode,
            title: reopenReason
              ? `${periodCode} 会计期间反结账：${reopenReason}`
              : `${periodCode} 会计期间反结账`,
            subjectId: sid,
            companyName: companyName(sid),
            amount: null,
            status: text(r.status),
            version: 1,
            lifecycleVersion: 0,
            createdAt: text(r.updatedAt) || text(r.createdAt),
            detailUrl: addCompanySuffix('/functions/finance', sid),
            approveEndpoint: `finance/periods/${id}/reopen-decision`,
            rejectEndpoint: `finance/periods/${id}/reopen-decision`,
            approveBodyKind: 'period_reopen',
          });
        }

        const nativeCanByDomain: Record<string, boolean> = {
          pr: canPr,
          po: canPo,
          requisition: canReq,
          so: canSo,
          inbound: canStock,
          outbound: canStock,
          transfer: canTransfer,
          count: canCount,
          hse_permit: canHse,
          asset_scrap: canAsset,
          shift_report: canProd,
          overtime: canProd,
          period_reopen: canFinApprove,
          org_change: canOrg,
          people_change: canPeople,
        };

        // Enrich pending items with runtime multi-stage workflow, SLA & delegation info,
        // and filter out multi-stage items not yet routed to the current user (or their delegators).
        const nowIso = new Date().toISOString();
        const visibleItems: PendingApprovalItem[] = [];
        for (const item of items) {
          const inst = instByKey.get(`${item.domain}:${item.id}`);
          const hasNative = Boolean(nativeCanByDomain[item.domain]);
          if (!inst) {
            if (hasNative) visibleItems.push(item);
            continue;
          }
          let stages: ApprovalStageState[];
          try {
            stages = JSON.parse(
              text(inst.stagesSnapshotJson) || '[]',
            ) as ApprovalStageState[];
          } catch {
            stages = [];
          }
          const currentIdx = num(inst.currentStageIndex);
          const totalStages = Math.max(1, num(inst.totalStages) || stages.length);
          let currentApprovers: string[];
          try {
            currentApprovers = JSON.parse(
              text(inst.currentApproverIdsJson) || '[]',
            ) as string[];
          } catch {
            currentApprovers = [];
          }
          const evalRes = evaluateStageAccess({
            stages,
            currentIdx,
            currentApproverIds: currentApprovers,
            actorUserId: userId,
            activeDelegatorIds: delegatorsForDomain(item.domain),
            isSuperAdmin: callerIsRoot,
          });
          // Enforce multi-stage precision: Stage 2 approvers should not see Stage 1 items prematurely
          if (evalRes.enforceStageAssignment && !evalRes.isAssigned) {
            continue;
          }
          if (item.domain === 'period_reopen') {
            const signer = currentApprovers.includes(userId)
              ? userId
              : evalRes.matchedDelegatorId ?? userId;
            if (!evalRes.isAssigned ||
                (!callerIsRoot && text(inst.initiatorUserId) === userId) ||
                stages[currentIdx]?.decisions.some(
                  (decision) => (decision.onBehalfOfUserId || decision.userId) === signer,
                )) {
              continue;
            }
          }
          const slaDueAt = text(inst.slaDueAt) || null;
          item.workflow = {
            instanceId: text(inst.id),
            ...(item.domain === 'period_reopen' ? { supportsPeriodStageCheck: true } : {}),
            currentStageIndex: currentIdx,
            totalStages,
            currentStageName: evalRes.stageName,
            hasNextStage: evalRes.needsIntermediateAdvance,
            slaDueAt,
            isOverdue: Boolean(slaDueAt && slaDueAt < nowIso),
            initiatorName: text(inst.initiatorName) || null,
            delegatedFromUserId: evalRes.matchedDelegatorId,
            delegatedFromName: evalRes.matchedDelegatorId
              ? (delegatorNameMap.get(evalRes.matchedDelegatorId) ??
                evalRes.matchedDelegatorId)
              : null,
            needsProxyDecision: !hasNative,
          };
          visibleItems.push(item);
        }

        visibleItems.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

        const countsByDomain: Record<string, number> = {};
        for (const item of visibleItems) {
          countsByDomain[item.domain] = (countsByDomain[item.domain] ?? 0) + 1;
        }

        return c.json({
          data: {
            total: visibleItems.length,
            countsByDomain,
            items: visibleItems,
            activeDelegations: validDelegations,
          },
        });
      },
    );

    // 1b. Four-View Approval Center: Processed (我已审批) / Initiated (我发起的) / CC (抄送我的)
    router.get(
      '/approvals/processed',
      describeRoute({
        operationId: 'listProcessedApprovals',
        summary: 'List approval actions already processed by the signed-in user',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        const userId = String(c.get('auth')!.user.id);
        const rows = await database
          .repository('erpApprovalHistory')
          .findMany({
            filter: { actorUserId: userId } as never,
            sort: (s) => [s.field('createdAt').desc()],
            limit: 120,
          })
          .catch(() => [] as Row[]);
        const items = rows
          .filter((r) =>
            ['approve', 'reject', 'return', 'transfer', 'add_signer'].includes(
              text(r.action),
            ),
          )
          .map((r) => ({
            id: text(r.id),
            domain: text(r.domain),
            entityId: text(r.entityId),
            code: text(r.code),
            title: text(r.title),
            stageName: text(r.stageName),
            action: text(r.action),
            comment: text(r.comment) || null,
            onBehalfOfName: text(r.onBehalfOfName) || null,
            createdAt: text(r.createdAt),
          }));
        return c.json({ data: { items, total: items.length } });
      },
    );

    router.get(
      '/approvals/initiated',
      describeRoute({
        operationId: 'listInitiatedApprovals',
        summary: 'List approval instances initiated by the signed-in user',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        const userId = String(c.get('auth')!.user.id);
        const rows = await database
          .repository('erpApprovalInstances')
          .findMany({
            filter: { initiatorUserId: userId } as never,
            sort: (s) => [s.field('updatedAt').desc()],
            limit: 120,
          })
          .catch(() => [] as Row[]);
        const nowIso = new Date().toISOString();
        const items = rows.map((r) => {
          let stages: ApprovalStageState[];
          try {
            stages = JSON.parse(
              text(r.stagesSnapshotJson) || '[]',
            ) as ApprovalStageState[];
          } catch {
            stages = [];
          }
          const idx = num(r.currentStageIndex);
          const slaDueAt = text(r.slaDueAt) || null;
          return {
            id: text(r.id),
            domain: text(r.domain),
            entityId: text(r.entityId),
            subjectId: text(r.subjectId) || null,
            code: text(r.code),
            title: text(r.title),
            amount: text(r.amount) || null,
            status: text(r.status),
            currentStageIndex: idx,
            totalStages: Math.max(1, num(r.totalStages) || stages.length),
            currentStageName: stages[idx]?.name ?? '',
            detailUrl: text(r.detailUrl) || '/inbox?tab=approvals',
            slaDueAt,
            isOverdue: Boolean(
              text(r.status) === 'pending' && slaDueAt && slaDueAt < nowIso,
            ),
            createdAt: text(r.createdAt),
            updatedAt: text(r.updatedAt),
            completedAt: text(r.completedAt) || null,
          };
        });
        return c.json({ data: { items, total: items.length } });
      },
    );

    router.get(
      '/approvals/cc',
      describeRoute({
        operationId: 'listCcApprovals',
        summary: 'List approval instances copied (CC) to the signed-in user',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        const userId = String(c.get('auth')!.user.id);
        const rows = await database
          .repository('erpApprovalInstances')
          .findMany({
            sort: (s) => [s.field('updatedAt').desc()],
            limit: 300,
          })
          .catch(() => [] as Row[]);
        const items = rows
          .filter((r) => {
            try {
              const cc = JSON.parse(text(r.ccUserIdsJson) || '[]') as string[];
              return Array.isArray(cc) && cc.includes(userId);
            } catch {
              return false;
            }
          })
          .slice(0, 100)
          .map((r) => ({
            id: text(r.id),
            domain: text(r.domain),
            entityId: text(r.entityId),
            subjectId: text(r.subjectId) || null,
            code: text(r.code),
            title: text(r.title),
            amount: text(r.amount) || null,
            status: text(r.status),
            initiatorName: text(r.initiatorName) || null,
            detailUrl: text(r.detailUrl) || '/inbox?tab=approvals',
            createdAt: text(r.createdAt),
            updatedAt: text(r.updatedAt),
          }));
        return c.json({ data: { items, total: items.length } });
      },
    );

    // 1c. Document Approval Flow Timeline (node stepper + audit history)
    router.get(
      '/approvals/timeline',
      describeRoute({
        operationId: 'getApprovalTimeline',
        summary: 'Read multi-stage workflow stepper and approval history for a document',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', timelineQuery),
      async (c) => {
        const { domain, entityId } = c.req.valid('query');
        const [instance, history] = await Promise.all([
          database
            .repository('erpApprovalInstances')
            .findOne({ filter: { domain, entityId } as never })
            .catch(() => null),
          database
            .repository('erpApprovalHistory')
            .findMany({
              filter: { domain, entityId } as never,
              sort: (s) => [s.field('createdAt').asc()],
              limit: 100,
            })
            .catch(() => [] as Row[]),
        ]);

        let stages: ApprovalStageState[] = [];
        const userIds = new Set<string>();
        if (instance) {
          try {
            stages = JSON.parse(
              text(instance.stagesSnapshotJson) || '[]',
            ) as ApprovalStageState[];
          } catch {
            stages = [];
          }
          for (const st of stages) {
            for (const uid of st.approverUserIds) userIds.add(uid);
          }
        }
        const nameMap = new Map<string, string>();
        if (userIds.size > 0) {
          const users = (await database
            .repository('user')
            .findMany({ limit: 500 })
            .catch(() => [] as Row[])) as Row[];
          for (const u of users) {
            const id = text(u.id);
            if (!userIds.has(id)) continue;
            nameMap.set(id, text(u.name) || text(u.email) || id);
          }
        }

        return c.json({
          data: {
            instance: instance
              ? {
                  id: text(instance.id),
                  status: text(instance.status),
                  currentStageIndex: num(instance.currentStageIndex),
                  totalStages: Math.max(
                    1,
                    num(instance.totalStages) || stages.length,
                  ),
                  initiatorName: text(instance.initiatorName) || null,
                  slaDueAt: text(instance.slaDueAt) || null,
                  escalatedAt: text(instance.escalatedAt) || null,
                  completedAt: text(instance.completedAt) || null,
                }
              : null,
            stages: stages.map((s) => ({
              ...s,
              approvers: s.approverUserIds.map((uid) => ({
                id: uid,
                name: nameMap.get(uid) ?? uid,
              })),
            })),
            history: history.map((h) => ({
              id: text(h.id),
              stageIndex: num(h.stageIndex),
              stageName: text(h.stageName),
              action: text(h.action),
              actorName: text(h.actorName) || text(h.actorUserId),
              onBehalfOfName: text(h.onBehalfOfName) || null,
              comment: text(h.comment) || null,
              createdAt: text(h.createdAt),
            })),
          },
        });
      },
    );

    // 1d. Intermediate Multi-Stage Approval Advance / Transfer / Add-Signer / Targeted Remind / SLA Sweep
    router.post(
      '/approvals/stage-advance',
      describeRoute({
        operationId: 'advanceApprovalStage',
        summary: 'Approve an intermediate stage in a multi-stage approval flow',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', stageAdvanceBody),
      async (c) => {
        const input = c.req.valid('json');
        // Legacy inbox clients call the document endpoint when this preflight
        // returns false. Finance records the vote there, including countersigns.
        if (input.domain === 'period_reopen') {
          return c.json({
            data: { stageAdvanced: false, readyForFinalApprove: true },
          });
        }
        const user = c.get('auth')!.user;
        const gate = await checkIntermediateStageGate(
          database,
          input.domain,
          input.entityId,
        );
        if (!gate.hasPendingIntermediateStage || !gate.instance) {
          return c.json({
            data: { stageAdvanced: false, readyForFinalApprove: true },
          });
        }
        const inAppStore = app.container.has(inAppNotificationStoreToken)
          ? app.container.resolve(inAppNotificationStoreToken)
          : undefined;
        const result = await onApprovalDecided(database, {
          domain: input.domain,
          entityId: input.entityId,
          subjectId: text(gate.instance.subjectId) || null,
          code: text(gate.instance.code),
          title: text(gate.instance.title),
          action: 'approve',
          actorUserId: String(user.id),
          actorName: text(user.name) || text(user.email),
          onBehalfOfUserId: input.onBehalfOfUserId ?? null,
          onBehalfOfName: input.onBehalfOfName ?? null,
          comment: input.comment ?? null,
          detailUrl: text(gate.instance.detailUrl) || '/inbox?tab=approvals',
          initiatorUserId: text(gate.instance.initiatorUserId) || null,
          inAppStore,
        });
        return c.json({
          data: {
            stageAdvanced: result.stageAdvanced,
            readyForFinalApprove: result.fullyCompleted,
            nextStageName: result.nextStageName ?? null,
          },
        });
      },
    );

    router.post(
      '/approvals/proxy-decision',
      describeRoute({
        operationId: 'executeProxyApprovalDecision',
        summary:
          'Execute an audited approval decision for a verified delegate, transferee, or co-signer',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', proxyDecisionBody),
      async (c) => {
        const input = c.req.valid('json');
        const user = c.get('auth')!.user;
        const userId = String(user.id);
        const actorName = text(user.name) || text(user.email);
        const callerIsRoot = await isRoot(c);

        const inst = (await database
          .repository('erpApprovalInstances')
          .findOne({
            filter: {
              domain: input.domain,
              entityId: input.entityId,
              status: 'pending',
            } as never,
          })
          .catch(() => null)) as Row | null;
        if (!inst) {
          throw new ApiError({
            status: 'NOT_FOUND',
            domain: 'approvals',
            reason: 'INSTANCE_NOT_FOUND',
            message: '未找到进行中的审批流程实例。',
          });
        }

        let stages: ApprovalStageState[];
        try {
          stages = JSON.parse(
            text(inst.stagesSnapshotJson) || '[]',
          ) as ApprovalStageState[];
        } catch {
          stages = [];
        }
        const currentIdx = num(inst.currentStageIndex);
        let currentApprovers: string[];
        try {
          currentApprovers = JSON.parse(
            text(inst.currentApproverIdsJson) || '[]',
          ) as string[];
        } catch {
          currentApprovers = [];
        }
        const { delegatorIds, delegatorNameMap } =
          await resolveActiveDelegationsForDelegate(
            database,
            userId,
            input.domain,
          );
        const evalRes = evaluateStageAccess({
          stages,
          currentIdx,
          currentApproverIds: currentApprovers,
          actorUserId: userId,
          activeDelegatorIds: delegatorIds,
          isSuperAdmin: callerIsRoot,
        });
        const explicitlyAssigned =
          callerIsRoot ||
          currentApprovers.includes(userId) ||
          Boolean(evalRes.matchedDelegatorId);
        if (!explicitlyAssigned) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'approvals',
            reason: 'PROXY_NOT_AUTHORIZED',
            message: '当前账号不在本节点的授权审批人或有效代理名单内。',
          });
        }

        const onBehalfOfUserId = evalRes.matchedDelegatorId;
        const onBehalfOfName = onBehalfOfUserId
          ? (delegatorNameMap.get(onBehalfOfUserId) ?? onBehalfOfUserId)
          : null;
        const inAppStore = app.container.has(inAppNotificationStoreToken)
          ? app.container.resolve(inAppNotificationStoreToken)
          : undefined;
        const code = text(inst.code) || input.entityId.slice(0, 8);
        const title = text(inst.title) || code;
        const subjectId = text(inst.subjectId) || null;
        const detailUrl = text(inst.detailUrl) || '/inbox?tab=approvals';
        const initiatorUserId = text(inst.initiatorUserId) || null;

        if (input.domain === 'period_reopen') {
          const existing = await database.repository('finPeriods').findOne({
            filter: { id: input.entityId },
          });
          if (!existing) {
            throw new ApiError({
              status: 'NOT_FOUND',
              domain: 'approvals',
              reason: 'PERIOD_NOT_FOUND',
              message: '目标会计期间记录不存在。',
            });
          }
          const data = await decidePeriodReopen(database, {
            existing,
            userId,
            actorName,
            userIsRoot: callerIsRoot,
            input: {
              ...input,
              expectedStageIndex: input.expectedStageIndex ?? currentIdx,
            },
            inAppStore,
            proxy: true,
          });
          return c.json({
            data: {
              ...data,
              nextStageName: data.nextStageName ?? null,
              completed: data.status !== 'reopen_pending',
            },
          });
        }

        await recordSystemAudit(database, {
          subjectId,
          module: 'approvals',
          entityType: input.domain,
          entityId: input.entityId,
          action:
            input.decision === 'approve' ? 'proxy_approve' : 'proxy_reject',
          actorId: userId,
          actorName,
          summary: `${actorName}${onBehalfOfName ? `（代 ${onBehalfOfName}）` : ''}通过受托/转交审批通道${input.decision === 'approve' ? '同意' : '驳回'} ${code}：${input.reason}`,
        });

        // 1. Intermediate stage or countersign step: works across all 14 domains cleanly
        if (input.decision === 'approve' && evalRes.needsIntermediateAdvance) {
          const adv = await onApprovalDecided(database, {
            domain: input.domain,
            entityId: input.entityId,
            subjectId,
            code,
            title,
            action: 'approve',
            actorUserId: userId,
            actorName,
            onBehalfOfUserId,
            onBehalfOfName,
            comment: input.reason,
            detailUrl,
            initiatorUserId,
            inAppStore,
          });
          return c.json({
            data: {
              stageAdvanced: adv.stageAdvanced,
              nextStageName: adv.nextStageName ?? null,
              completed: false,
            },
          });
        }

        // 2. Final stage or reject on direct-status operational domains
        const now = new Date();
        if (input.domain === 'hse_permit') {
          await database.repository('hseWorkPermits').updateOne({
            filter: { id: input.entityId },
            values: {
              status: input.decision === 'approve' ? 'approved' : 'rejected',
              approverId: userId,
              approvedAt: now.toISOString(),
              updatedAt: now.toISOString(),
            } as never,
          });
        } else if (input.domain === 'asset_scrap') {
          await database.repository('assets').updateOne({
            filter: { id: input.entityId },
            values: {
              scrapPending: false,
              status: input.decision === 'approve' ? 'scrapped' : 'in_use',
              updatedAt: now.toISOString(),
            } as never,
          });
        } else if (input.domain === 'overtime') {
          await database.repository('prdOvertimeRequests').updateOne({
            filter: { id: input.entityId },
            values: {
              status: input.decision === 'approve' ? 'approved' : 'rejected',
              approverId: userId,
              approverName: actorName,
              decidedAt: now.toISOString(),
              rejectReason: input.decision === 'reject' ? input.reason : null,
              updatedAt: now.toISOString(),
            } as never,
          });
        } else if (input.domain === 'shift_report' && input.decision === 'reject') {
          await database.repository('prdShiftReports').updateOne({
            filter: { id: input.entityId },
            values: {
              status: 'voided',
              voidReason: input.reason,
              voidedBy: userId,
              voidedAt: now.toISOString(),
              updatedAt: now.toISOString(),
            } as never,
          });
        } else {
          throw new ApiError({
            status: 'FAILED_PRECONDITION',
            domain: 'approvals',
            reason: 'PROXY_FINAL_POSTING_REQUIRES_ROLE',
            message:
              '该单据已到终审过账环节（涉及库存或订单台账），需由具备对应模块复核权限的审批人执行终审；中间节点或加签节点可由受托人直接流转。',
          });
        }

        await onApprovalDecided(database, {
          domain: input.domain,
          entityId: input.entityId,
          subjectId,
          code,
          title,
          action: input.decision,
          actorUserId: userId,
          actorName,
          onBehalfOfUserId,
          onBehalfOfName,
          comment: input.reason,
          detailUrl,
          initiatorUserId,
          inAppStore,
        });

        return c.json({
          data: {
            stageAdvanced: false,
            nextStageName: null,
            completed: true,
          },
        });
      },
    );

    router.post(
      '/approvals/transfer',
      describeRoute({
        operationId: 'transferApproval',
        summary: 'Transfer a pending approval item to another colleague',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', transferBody),
      async (c) => {
        const input = c.req.valid('json');
        const user = c.get('auth')!.user;
        const targetUser = (await database
          .repository('user')
          .findOne({ filter: { id: input.toUserId } })
          .catch(() => null)) as Row | null;
        if (!targetUser) {
          throw new ApiError({
            status: 'NOT_FOUND',
            domain: 'approvals',
            reason: 'USER_NOT_FOUND',
            message: '目标转交同事不存在。',
          });
        }
        const inAppStore = app.container.has(inAppNotificationStoreToken)
          ? app.container.resolve(inAppNotificationStoreToken)
          : undefined;
        const result = await transferApprovalTask(database, {
          domain: input.domain,
          entityId: input.entityId,
          subjectId: input.subjectId ?? null,
          code: input.code || input.entityId.slice(0, 8),
          title: input.title || input.code,
          detailUrl: input.detailUrl,
          actorUserId: String(user.id),
          actorName: text(user.name) || text(user.email),
          toUserId: input.toUserId,
          toUserName:
            text(targetUser.name) ||
            text(targetUser.email) ||
            input.toUserId,
          reason: input.reason,
          inAppStore,
        });
        return c.json({ data: result });
      },
    );

    router.post(
      '/approvals/add-signer',
      describeRoute({
        operationId: 'addApprovalSigner',
        summary: 'Dynamically insert a before/after co-signer stage onto a pending approval',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', addSignerBody),
      async (c) => {
        const input = c.req.valid('json');
        const user = c.get('auth')!.user;
        const signerUser = (await database
          .repository('user')
          .findOne({ filter: { id: input.signerUserId } })
          .catch(() => null)) as Row | null;
        if (!signerUser) {
          throw new ApiError({
            status: 'NOT_FOUND',
            domain: 'approvals',
            reason: 'USER_NOT_FOUND',
            message: '加签目标同事不存在。',
          });
        }
        const inAppStore = app.container.has(inAppNotificationStoreToken)
          ? app.container.resolve(inAppNotificationStoreToken)
          : undefined;
        const result = await addSignerToApprovalTask(database, {
          domain: input.domain,
          entityId: input.entityId,
          subjectId: input.subjectId ?? null,
          code: input.code || input.entityId.slice(0, 8),
          title: input.title || input.code,
          detailUrl: input.detailUrl,
          actorUserId: String(user.id),
          actorName: text(user.name) || text(user.email),
          signerUserId: input.signerUserId,
          signerUserName:
            text(signerUser.name) ||
            text(signerUser.email) ||
            input.signerUserId,
          position: input.position,
          reason: input.reason,
          inAppStore,
        });
        return c.json({ data: result });
      },
    );

    router.post(
      '/approvals/remind',
      describeRoute({
        operationId: 'remindApprovalApprovers',
        summary: 'Send targeted DingTalk & in-app reminder to actual pending approvers',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', remindBody),
      async (c) => {
        const input = c.req.valid('json');
        const user = c.get('auth')!.user;
        const inAppStore = app.container.has(inAppNotificationStoreToken)
          ? app.container.resolve(inAppNotificationStoreToken)
          : undefined;
        const result = await remindActualApprovers(database, {
          domain: input.domain,
          entityId: input.entityId,
          subjectId: input.subjectId ?? null,
          code: input.code || input.entityId.slice(0, 8),
          title: input.title || input.code,
          detailUrl: input.detailUrl,
          actorUserId: String(user.id),
          actorName: text(user.name) || text(user.email),
          inAppStore,
        });
        return c.json({ data: result });
      },
    );

    router.post(
      '/approvals/check-sla',
      describeRoute({
        operationId: 'checkApprovalSlaEscalation',
        summary: 'Run SLA overdue check and escalate overdue approvals via DingTalk',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        const canAdmin =
          (await isRoot(c)) ||
          (await permits(c, 'settings', 'authorization.permission-sets', 'assign'));
        if (!canAdmin) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'approvals',
            reason: 'FORBIDDEN',
            message: '缺少执行超时升级检查的权限。',
          });
        }
        const inAppStore = app.container.has(inAppNotificationStoreToken)
          ? app.container.resolve(inAppNotificationStoreToken)
          : undefined;
        const result = await runSlaEscalationSweep(database, inAppStore);
        return c.json({ data: result });
      },
    );

    // 1e. Amount-Tiered Multi-Stage Approval Flow Rules CRUD
    router.get(
      '/approvals/rules',
      describeRoute({
        operationId: 'listApprovalFlowRules',
        summary: 'List configured amount-tiered multi-stage approval routing rules',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        const rows = await database
          .repository('erpApprovalFlowRules')
          .findMany({
            sort: (s) => [s.field('priority').asc(), s.field('createdAt').desc()],
            limit: 200,
          })
          .catch(() => [] as Row[]);
        const items = rows.map((r) => ({
          id: text(r.id),
          subjectId: text(r.subjectId) || null,
          domain: text(r.domain),
          name: text(r.name),
          minAmount: text(r.minAmount) || null,
          maxAmount: text(r.maxAmount) || null,
          stages: (() => {
            try {
              return JSON.parse(text(r.stagesJson) || '[]') as unknown[];
            } catch {
              return [];
            }
          })(),
          ccUserIds: (() => {
            try {
              return JSON.parse(text(r.ccUserIdsJson) || '[]') as string[];
            } catch {
              return [];
            }
          })(),
          slaHours: r.slaHours != null ? Number(r.slaHours) : null,
          escalateToUserIds: (() => {
            try {
              return JSON.parse(
                text(r.escalateToUserIdsJson) || '[]',
              ) as string[];
            } catch {
              return [];
            }
          })(),
          priority: num(r.priority) || 100,
          enabled: r.enabled !== false,
          createdAt: text(r.createdAt),
        }));
        const canManageRules =
          (await isRoot(c)) ||
          (await permits(c, 'settings', 'authorization.permission-sets', 'assign'));
        return c.json({ data: { items, canManageRules } });
      },
    );

    router.post(
      '/approvals/rules',
      describeRoute({
        operationId: 'createApprovalFlowRule',
        summary: 'Create an amount-tiered multi-stage approval routing rule',
        tags: ['Approvals'],
        responses: { '201': dataResponse(object), ...errors },
      }),
      apiValidator('json', flowRuleSaveBody),
      async (c) => {
        const canManageRules =
          (await isRoot(c)) ||
          (await permits(c, 'settings', 'authorization.permission-sets', 'assign'));
        if (!canManageRules) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'approvals',
            reason: 'FORBIDDEN',
            message: '缺少配置审批流规则的权限。',
          });
        }
        const input = c.req.valid('json');
        const user = c.get('auth')!.user;
        const id = randomUUID();
        const nowIso = new Date().toISOString();
        await database.repository('erpApprovalFlowRules').createOne({
          values: {
            id,
            subjectId: input.subjectId ?? null,
            domain: input.domain,
            name: input.name,
            minAmount: input.minAmount || null,
            maxAmount: input.maxAmount || null,
            stagesJson: JSON.stringify(input.stages),
            ccUserIdsJson: JSON.stringify(input.ccUserIds),
            slaHours: input.slaHours ?? null,
            escalateToUserIdsJson: JSON.stringify(input.escalateToUserIds),
            priority: input.priority,
            enabled: input.enabled,
            createdBy: String(user.id),
            createdAt: nowIso,
            updatedAt: nowIso,
          } as never,
        });
        await recordSystemAudit(database, {
          subjectId: input.subjectId ?? null,
          module: 'approvals',
          entityType: 'approvalFlowRule',
          entityId: id,
          action: 'create',
          actorId: String(user.id),
          actorName: text(user.name) || text(user.email),
          summary: `新增审批流规则「${input.name}」（业务域：${input.domain}，共 ${input.stages.length} 级节点）`,
        });
        return c.json({ data: { id, ...input } }, 201);
      },
    );

    router.delete(
      '/approvals/rules/:id',
      describeRoute({
        operationId: 'deleteApprovalFlowRule',
        summary: 'Delete an approval routing rule',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('param', idParam),
      async (c) => {
        const canManageRules =
          (await isRoot(c)) ||
          (await permits(c, 'settings', 'authorization.permission-sets', 'assign'));
        if (!canManageRules) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'approvals',
            reason: 'FORBIDDEN',
            message: '缺少删除审批流规则的权限。',
          });
        }
        const { id } = c.req.valid('param');
        const user = c.get('auth')!.user;
        await database
          .repository('erpApprovalFlowRules')
          .deleteMany({ filter: { id } as never });
        await recordSystemAudit(database, {
          module: 'approvals',
          entityType: 'approvalFlowRule',
          entityId: id,
          action: 'delete',
          actorId: String(user.id),
          actorName: text(user.name) || text(user.email),
          summary: `删除审批流规则 ${id}`,
        });
        return c.json({ data: { deleted: true } });
      },
    );

    // 2. Approval Delegation (Out-of-Office Proxy)
    router.get(
      '/approvals/delegate-candidates',
      describeRoute({
        operationId: 'listDelegateCandidates',
        summary: 'List colleagues available for approval delegation',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        const currentUserId = String(c.get('auth')!.user.id);
        const users = (await database
          .repository('user')
          .findMany({ limit: 300 })
          .catch(() => [])) as unknown as Row[];
        const items = users
          .filter((u) => text(u.id) && text(u.id) !== currentUserId && !u.banned)
          .map((u) => ({
            id: text(u.id),
            name: text(u.name) || text(u.username) || text(u.email),
            email: text(u.email),
          }));
        return c.json({ data: { items } });
      },
    );

    router.get(
      '/approvals/delegations',
      describeRoute({
        operationId: 'listApprovalDelegations',
        summary: 'List approval delegations created by or assigned to the signed-in user',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        const userId = String(c.get('auth')!.user.id);
        const [outgoing, incoming] = await Promise.all([
          database
            .repository('erpApprovalDelegations')
            .findMany({
              filter: { delegatorUserId: userId } as never,
              sort: (s) => [s.field('createdAt').desc()],
              limit: 100,
            })
            .catch(() => []) as Promise<unknown> as Promise<Row[]>,
          database
            .repository('erpApprovalDelegations')
            .findMany({
              filter: { delegateUserId: userId } as never,
              sort: (s) => [s.field('createdAt').desc()],
              limit: 100,
            })
            .catch(() => []) as Promise<unknown> as Promise<Row[]>,
        ]);

        const userIds = [
          ...new Set(
            [...outgoing, ...incoming]
              .flatMap((r) => [text(r.delegatorUserId), text(r.delegateUserId)])
              .filter(Boolean),
          ),
        ];
        const userIdSet = new Set(userIds);
        const nameMap = new Map<string, string>();
        if (userIdSet.size > 0) {
          const users = (await database
            .repository('user')
            .findMany({ limit: 500 })
            .catch(() => [])) as unknown as Row[];
          for (const u of users) {
            const id = text(u.id);
            if (!userIdSet.has(id)) continue;
            nameMap.set(
              id,
              text(u.name) || text(u.username) || text(u.email) || id,
            );
          }
        }
        const decorate = (r: Row) => ({
          ...r,
          delegatorName:
            nameMap.get(text(r.delegatorUserId)) ?? text(r.delegatorUserId),
          delegateName:
            nameMap.get(text(r.delegateUserId)) ?? text(r.delegateUserId),
          domains: ((): string[] => {
            try {
              const parsed: unknown = r.domains
                ? JSON.parse(text(r.domains))
                : ['all'];
              return Array.isArray(parsed)
                ? parsed.map((v) => String(v))
                : ['all'];
            } catch {
              return ['all'];
            }
          })(),
        });
        return c.json({
          data: {
            outgoing: outgoing.map(decorate),
            incoming: incoming.map(decorate),
          },
        });
      },
    );

    router.post(
      '/approvals/delegations',
      describeRoute({
        operationId: 'createApprovalDelegation',
        summary: 'Create a temporary approval delegation (out-of-office proxy)',
        tags: ['Approvals'],
        responses: { '201': dataResponse(object), ...errors },
      }),
      apiValidator('json', delegationCreateBody),
      async (c) => {
        const user = c.get('auth')!.user;
        const userId = String(user.id);
        const input = c.req.valid('json');
        if (input.delegateUserId === userId) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'approvals',
            reason: 'CANNOT_DELEGATE_TO_SELF',
            message: '不能将审批代理授权给自己。',
          });
        }
        if (input.endDate < input.startDate) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'approvals',
            reason: 'INVALID_DATE_RANGE',
            message: '代理结束日期不能早于开始日期。',
          });
        }
        const now = new Date().toISOString();
        const id = randomUUID();
        const domains =
          input.domains && input.domains.length > 0 ? input.domains : ['all'];
        await database.repository('erpApprovalDelegations').createOne({
          values: {
            id,
            subjectId: input.subjectId ?? null,
            delegatorUserId: userId,
            delegateUserId: input.delegateUserId,
            domains: JSON.stringify(domains),
            startDate: input.startDate,
            endDate: input.endDate,
            reason: input.reason ?? null,
            status: 'active',
            createdBy: userId,
            createdAt: now,
            updatedAt: now,
          } as never,
        });
        const created = await database
          .repository('erpApprovalDelegations')
          .findOne({ filter: { id } });
        await recordSystemAudit(database, {
          subjectId: input.subjectId ?? null,
          module: 'approvals',
          entityType: 'approvalDelegation',
          entityId: id,
          action: 'create',
          actorId: userId,
          actorName: text(user.name) || text(user.email),
          summary: `创建审批代理（${input.startDate} ~ ${input.endDate}）`,
          after: created,
        });
        return c.json({ data: created }, 201);
      },
    );

    router.post(
      '/approvals/delegations/:id/revoke',
      describeRoute({
        operationId: 'revokeApprovalDelegation',
        summary: 'Revoke an active approval delegation',
        tags: ['Approvals'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('param', idParam),
      async (c) => {
        const user = c.get('auth')!.user;
        const userId = String(user.id);
        const { id } = c.req.valid('param');
        const row = (await database
          .repository('erpApprovalDelegations')
          .findOne({ filter: { id } })) as Row | null;
        if (!row) {
          throw new ApiError({
            status: 'NOT_FOUND',
            domain: 'approvals',
            reason: 'DELEGATION_NOT_FOUND',
            message: '审批代理记录不存在。',
          });
        }
        if (text(row.delegatorUserId) !== userId && !(await isRoot(c))) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'approvals',
            reason: 'FORBIDDEN',
            message: '仅授权人本人或超级管理员可撤销该审批代理。',
          });
        }
        const now = new Date().toISOString();
        await database.repository('erpApprovalDelegations').updateOne({
          filter: { id },
          values: { status: 'revoked', updatedAt: now } as never,
        });
        const updated = await database
          .repository('erpApprovalDelegations')
          .findOne({ filter: { id } });
        await recordSystemAudit(database, {
          subjectId: text(row.subjectId) || null,
          module: 'approvals',
          entityType: 'approvalDelegation',
          entityId: id,
          action: 'revoke',
          actorId: userId,
          actorName: text(user.name) || text(user.email),
          summary: '撤销审批代理授权',
          before: row,
          after: updated,
        });
        return c.json({ data: updated });
      },
    );

    // 3. Cross-Module Document Comments & @Mentions
    router.get(
      '/comments',
      describeRoute({
        operationId: 'listDocumentComments',
        summary: 'List collaboration comments for an ERP document',
        tags: ['Comments'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', commentsQuery),
      async (c) => {
        const q = c.req.valid('query');
        const rows = (await database
          .repository('erpDocumentComments')
          .findMany({
            filter: { entityType: q.entityType, entityId: q.entityId } as never,
            sort: (s) => [s.field('createdAt').asc()],
            limit: 200,
          })
          .catch(() => [])) as unknown as Row[];
        return c.json({ data: { items: rows } });
      },
    );

    router.post(
      '/comments',
      describeRoute({
        operationId: 'createDocumentComment',
        summary: 'Post a collaboration comment with optional @mentions on an ERP document',
        tags: ['Comments'],
        responses: { '201': dataResponse(object), ...errors },
      }),
      apiValidator('json', commentCreateBody),
      async (c) => {
        const user = c.get('auth')!.user;
        const userId = String(user.id);
        const authorName = text(user.name) || text(user.email) || userId;
        const input = c.req.valid('json');
        const now = new Date().toISOString();
        const id = randomUUID();
        const mentioned = [...new Set(input.mentionedUserIds ?? [])].filter(
          (uid) => uid !== userId,
        );
        await database.repository('erpDocumentComments').createOne({
          values: {
            id,
            subjectId: input.subjectId ?? null,
            entityType: input.entityType,
            entityId: input.entityId,
            authorId: userId,
            authorName,
            content: input.content,
            mentionedUserIds:
              mentioned.length > 0 ? JSON.stringify(mentioned) : null,
            createdAt: now,
          } as never,
        });
        const created = await database
          .repository('erpDocumentComments')
          .findOne({ filter: { id } });

        // Send in-app notification to @mentioned colleagues
        if (mentioned.length > 0) {
          try {
            const store = app.container.resolve(inAppNotificationStoreToken);
            await Promise.all(
              mentioned.map((recipientId) =>
                store
                  .deliver({
                    deliveryId: inAppDeliveryId(
                      `comment-mention:${id}:${recipientId}`,
                    ),
                    notificationId: randomUUID(),
                    userId: recipientId,
                    createdAt: now,
                    message: {
                      to: recipientId,
                      title: `${authorName} 在单据讨论中 @ 了你`,
                      body: input.content.slice(0, 200),
                    },
                  })
                  .catch(() => undefined),
              ),
            );
          } catch {
            // In-app store optional in minimal tests
          }
        }
        return c.json({ data: created }, 201);
      },
    );

    // 4. Global Command Palette Quick Search (`Cmd+K`)
    router.get(
      '/search/global',
      describeRoute({
        operationId: 'globalErpSearch',
        summary: 'Search ERP documents, materials, partners, and employees across authorized scopes',
        tags: ['Search'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', globalSearchQuery),
      async (c) => {
        const { q, limit } = c.req.valid('query');
        const needle = q.toLowerCase();
        const [
          canPr,
          canPo,
          canSo,
          canReq,
          canIn,
          canOut,
          canWb,
          canSku,
          canSup,
          canCust,
          canEmp,
          canReadAllOps,
        ] = await Promise.all([
          permits(c, 'page', 'procurement-requests', 'access'),
          permits(c, 'page', 'procurement-orders', 'access'),
          permits(c, 'page', 'sales-orders', 'access'),
          permits(c, 'page', 'requisitions-requests', 'access'),
          permits(c, 'page', 'warehouse-inbounds', 'access'),
          permits(c, 'page', 'warehouse-outbounds', 'access'),
          permits(c, 'page', 'production-weighbills', 'access'),
          permits(c, 'page', 'warehouse-materials', 'access'),
          permits(c, 'page', 'procurement-suppliers', 'access'),
          permits(c, 'page', 'sales-customers', 'access'),
          permits(c, 'page', 'people-employees', 'access'),
          permits(c, 'settings', 'operations', 'readAll'),
        ]);
        const scope = await resolveAllowedCompanies(c, async () => canReadAllOps);

        type Hit = {
          id: string;
          type: string;
          code: string;
          title: string;
          subtitle: string;
          to: string;
        };
        const hits: Hit[] = [];
        const withSid = (url: string, sid: string) =>
          sid ? `${url}?subjectId=${encodeURIComponent(sid)}` : url;

        const matchRow = (r: Row, fields: string[]) =>
          fields.some((f) => text(r[f]).toLowerCase().includes(needle));

        const fetchRecent = async (table: string, max = 200): Promise<Row[]> =>
          await database
            .repository(table)
            .findMany({
              sort: (s) => [s.field('createdAt').desc()],
              limit: max,
            })
            .catch(() => []);

        const [
          pos,
          sos,
          prs,
          reqs,
          docs,
          wbs,
          skus,
          partners,
          emps,
        ] = await Promise.all([
          canPo ? fetchRecent('purchaseOrders') : [],
          canSo ? fetchRecent('salesOrders') : [],
          canPr ? fetchRecent('purchaseRequests') : [],
          canReq ? fetchRecent('materialIssueRequests') : [],
          canIn || canOut ? fetchRecent('stockDocuments') : [],
          canWb ? fetchRecent('prdSlagWeighbills') : [],
          canSku ? fetchRecent('materialSkus', 300) : [],
          canSup || canCust ? fetchRecent('businessPartners', 300) : [],
          canEmp ? fetchRecent('personnelEmployees', 300) : [],
        ]);

        for (const r of filterByCompanies(pos, scope.ids, scope.all)) {
          if (matchRow(r, ['code', 'notes', 'reason'])) {
            hits.push({
              id: text(r.id),
              type: 'po',
              code: text(r.code),
              title: text(r.notes) || text(r.code),
              subtitle: scope.map.get(text(r.subjectId)) ?? '',
              to: withSid(
                `/functions/procurement/orders/${text(r.id)}`,
                text(r.subjectId),
              ),
            });
          }
        }
        for (const r of filterByCompanies(sos, scope.ids, scope.all)) {
          if (matchRow(r, ['code', 'notes', 'reason'])) {
            hits.push({
              id: text(r.id),
              type: 'so',
              code: text(r.code),
              title: text(r.notes) || text(r.code),
              subtitle: scope.map.get(text(r.subjectId)) ?? '',
              to: withSid(
                `/functions/sales/orders/${text(r.id)}`,
                text(r.subjectId),
              ),
            });
          }
        }
        for (const r of filterByCompanies(prs, scope.ids, scope.all)) {
          if (matchRow(r, ['code', 'usage', 'notes'])) {
            hits.push({
              id: text(r.id),
              type: 'pr',
              code: text(r.code),
              title: text(r.usage) || text(r.code),
              subtitle: scope.map.get(text(r.subjectId)) ?? '',
              to: withSid(
                `/functions/procurement/requests/${text(r.id)}`,
                text(r.subjectId),
              ),
            });
          }
        }
        for (const r of filterByCompanies(reqs, scope.ids, scope.all)) {
          if (matchRow(r, ['code', 'usage', 'notes'])) {
            hits.push({
              id: text(r.id),
              type: 'requisition',
              code: text(r.code),
              title: text(r.usage) || text(r.code),
              subtitle: scope.map.get(text(r.subjectId)) ?? '',
              to: withSid(
                `/functions/requisitions/requests/${text(r.id)}`,
                text(r.subjectId),
              ),
            });
          }
        }
        for (const r of filterByCompanies(docs, scope.ids, scope.all)) {
          const isOut = text(r.direction) === 'outbound';
          if ((isOut && !canOut) || (!isOut && !canIn)) continue;
          if (matchRow(r, ['code', 'notes'])) {
            hits.push({
              id: text(r.id),
              type: isOut ? 'outbound' : 'inbound',
              code: text(r.code),
              title: text(r.notes) || text(r.code),
              subtitle: scope.map.get(text(r.subjectId)) ?? '',
              to: withSid(
                isOut
                  ? `/functions/warehouse/outbounds/${text(r.id)}`
                  : `/functions/warehouse/inbounds/${text(r.id)}`,
                text(r.subjectId),
              ),
            });
          }
        }
        for (const r of filterByCompanies(wbs, scope.ids, scope.all)) {
          if (matchRow(r, ['weighbillNo', 'plateNo', 'sourceName'])) {
            hits.push({
              id: text(r.id),
              type: 'weighbill',
              code: text(r.weighbillNo),
              title: `${text(r.plateNo)} · ${text(r.sourceName)}`,
              subtitle: `${text(r.businessDate)} · ${text(r.netTons)}t`,
              to: withSid('/functions/production/weighbills', text(r.subjectId)),
            });
          }
        }
        for (const r of skus) {
          if (matchRow(r, ['code', 'name', 'spec'])) {
            hits.push({
              id: text(r.id),
              type: 'material',
              code: text(r.code),
              title: text(r.name),
              subtitle: text(r.spec),
              to: `/functions/warehouse/materials/${text(r.id)}`,
            });
          }
        }
        for (const r of partners) {
          if (matchRow(r, ['code', 'name', 'registrationCode', 'contactName'])) {
            hits.push({
              id: text(r.id),
              type: 'partner',
              code: text(r.code),
              title: text(r.name),
              subtitle: text(r.registrationCode),
              to: canSup
                ? '/functions/procurement/suppliers'
                : '/functions/sales/customers',
            });
          }
        }
        for (const r of filterByCompanies(emps, scope.ids, scope.all)) {
          if (matchRow(r, ['code', 'name', 'workEmail', 'phone'])) {
            hits.push({
              id: text(r.id),
              type: 'employee',
              code: text(r.code),
              title: text(r.name),
              subtitle: scope.map.get(text(r.subjectId)) ?? '',
              to: `/functions/personnel/employees/${text(r.id)}`,
            });
          }
        }

        return c.json({ data: { items: hits.slice(0, limit) } });
      },
    );

    // 5. Self-Service Employee Profile Summary & Quick Frontline Actions (ESS)
    router.get(
      '/account/profile-summary',
      describeRoute({
        operationId: 'getAccountProfileSummary',
        summary:
          'Read self-scoped profile, company, assets list, roles, initiated requests, and DingTalk binding',
        tags: ['Account'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        const user = c.get('auth')!.user;
        const userId = String(user.id);
        const callerIsRoot = await isRoot(c);
        const [employee, binding, permAssignments, allSets, initiatedRows] =
          await Promise.all([
            database
              .repository('personnelEmployees')
              .findOne({ filter: { accountId: userId } })
              .catch(() => null) as Promise<Row | null>,
            database
              .repository('userDingtalkBindings')
              .findOne({ filter: { userId } })
              .catch(() => null) as Promise<Row | null>,
            database
              .repository('authorizationPermissionSetAssignments')
              .findMany({
                filter: { subjectType: 'user', subjectId: userId } as never,
                limit: 100,
              })
              .catch(() => []) as Promise<unknown> as Promise<Row[]>,
            database
              .repository('authorizationPermissionSets')
              .findMany({ limit: 300 })
              .catch(() => []) as Promise<unknown> as Promise<Row[]>,
            database
              .repository('erpApprovalInstances')
              .findMany({
                filter: { initiatorUserId: userId } as never,
                sort: (s) => [s.field('createdAt').desc()],
                limit: 5,
              })
              .catch(() => []) as Promise<unknown> as Promise<Row[]>,
          ]);

        let companyName: string | null = null;
        let positionName: string | null = null;
        let unitName: string | null = null;
        let myAssets: {
          id: string;
          code: string;
          name: string;
          category: string;
          location: string;
          status: string;
        }[] = [];

        if (employee) {
          const empId = text(employee.id);
          const sid = text(employee.subjectId);
          const [company, assignments, assetRows] = await Promise.all([
            sid
              ? database
                  .repository('orgSubjects')
                  .findOne({ filter: { id: sid } })
                  .catch(() => null)
              : null,
            database
              .repository('personnelAssignments')
              .findMany({
                filter: { personId: empId, status: 'active' } as never,
                limit: 10,
              })
              .catch(() => []) as Promise<unknown> as Promise<Row[]>,
            database
              .repository('assets')
              .findMany({
                filter: { custodianEmployeeId: empId } as never,
                limit: 20,
              })
              .catch(() => []) as Promise<unknown> as Promise<Row[]>,
          ]);
          companyName =
            company && typeof company.name === 'string' ? company.name : null;
          myAssets = assetRows.map((a) => ({
            id: text(a.id),
            code: text(a.code),
            name: text(a.name),
            category: text(a.category),
            location: text(a.location),
            status: text(a.status),
          }));
          const primary = assignments[0];
          if (primary) {
            const pos = text(primary.positionId)
              ? ((await database
                  .repository('orgPositions')
                  .findOne({ filter: { id: text(primary.positionId) } })
                  .catch(() => null)) as Row | null)
              : null;
            const resolvedUnitId =
              text(primary.unitId) || (pos ? text(pos.unitId) : '');
            const unit = resolvedUnitId
              ? ((await database
                  .repository('orgUnits')
                  .findOne({ filter: { id: resolvedUnitId } })
                  .catch(() => null)) as Row | null)
              : null;
            positionName =
              pos && typeof pos.name === 'string' ? pos.name : null;
            unitName = unit && typeof unit.name === 'string' ? unit.name : null;
          }
        }

        const setTitleMap = new Map<string, string>();
        for (const s of allSets) {
          const key = text(s.key);
          if (!key) continue;
          let title = key;
          if (typeof s.title === 'string') {
            try {
              const parsed: unknown = JSON.parse(s.title);
              if (typeof parsed === 'string') title = parsed;
              else if (parsed && typeof parsed === 'object') {
                const obj = parsed as Record<string, unknown>;
                title = text(obj['zh-CN']) || text(obj['en-US']) || key;
              }
            } catch {
              title = s.title || key;
            }
          } else if (s.title && typeof s.title === 'object') {
            const obj = s.title as Record<string, unknown>;
            title = text(obj['zh-CN']) || text(obj['en-US']) || key;
          }
          setTitleMap.set(key, title);
        }

        const permissionSets = [
          ...new Set(
            permAssignments
              .map((a) => text(a.permissionSetKey))
              .filter(Boolean),
          ),
        ].map((key) => ({
          key,
          title: setTitleMap.get(key) ?? key,
        }));

        const recentInitiated = initiatedRows.map((r) => ({
          id: text(r.id),
          domain: text(r.domain),
          code: text(r.code),
          title: text(r.title),
          status: text(r.status),
          detailUrl: text(r.detailUrl) || '/inbox?tab=approvals&view=initiated',
          createdAt: text(r.createdAt),
        }));

        return c.json({
          data: {
            user: {
              id: userId,
              name: text(user.name),
              email: text(user.email),
            },
            isSuperAdmin: callerIsRoot,
            permissionSets,
            employee: employee
              ? {
                  id: text(employee.id),
                  code: text(employee.code),
                  name: text(employee.name),
                  companyName,
                  unitName,
                  positionName,
                }
              : null,
            myAssetsCount: myAssets.length,
            myAssets,
            recentInitiated,
            dingtalkBound: Boolean(binding?.dingtalkUserId),
            dingtalkName: binding ? text(binding.dingtalkName) || null : null,
          },
        });
      },
    );

    router.post(
      '/account/ess/overtime',
      describeRoute({
        operationId: 'submitEssOvertimeRequest',
        summary: 'Allow any employee to submit a self-scoped overtime request',
        tags: ['Account'],
        responses: { '201': dataResponse(object), ...errors },
      }),
      apiValidator('json', essOvertimeBody),
      async (c) => {
        const user = c.get('auth')!.user;
        const userId = String(user.id);
        const actorName = text(user.name) || text(user.email);
        const input = c.req.valid('json');

        const employee = (await database
          .repository('personnelEmployees')
          .findOne({ filter: { accountId: userId, status: 'active' } })
          .catch(() => null)) as Row | null;
        if (!employee) {
          throw new ApiError({
            status: 'FAILED_PRECONDITION',
            domain: 'account',
            reason: 'EMPLOYEE_PROFILE_REQUIRED',
            message: '当前账号尚未关联有效员工档案，无法发起加班申请。',
          });
        }
        const empId = text(employee.id);
        const subjectId = text(employee.subjectId);
        const assignments = (await database
          .repository('personnelAssignments')
          .findMany({
            filter: { personId: empId, status: 'active' } as never,
            limit: 5,
          })
          .catch(() => [])) as unknown as Row[];
        const primary = assignments[0];
        const positionId = primary ? text(primary.positionId) : '';
        let unitId = primary ? text(primary.unitId) : '';
        if (!unitId && positionId) {
          const pos = (await database
            .repository('orgPositions')
            .findOne({ filter: { id: positionId } })
            .catch(() => null)) as Row | null;
          unitId = pos ? text(pos.unitId) : '';
        }
        if (!subjectId || !unitId || !positionId) {
          throw new ApiError({
            status: 'FAILED_PRECONDITION',
            domain: 'account',
            reason: 'ASSIGNMENT_REQUIRED',
            message: '当前员工档案缺少有效部门或岗位任职，请联系人事完善。',
          });
        }

        const id = randomUUID();
        const requestNo = `OT-${input.businessDate.replace(/-/gu, '')}-${id.slice(0, 4).toUpperCase()}`;
        const nowIso = new Date().toISOString();
        await database.repository('prdOvertimeRequests').createOne({
          values: {
            id,
            subjectId,
            unitId,
            personId: empId,
            positionId,
            businessDate: input.businessDate,
            requestNo,
            hours: input.hours.toFixed(2),
            type: input.type,
            reason: input.reason,
            compensation: input.compensation,
            status: 'submitted',
            approverId: null,
            approverName: null,
            decidedAt: null,
            rejectReason: null,
            version: 1,
            createdBy: userId,
            updatedBy: userId,
            createdAt: nowIso,
            updatedAt: nowIso,
          } as never,
        });

        const inAppStore = app.container.has(inAppNotificationStoreToken)
          ? app.container.resolve(inAppNotificationStoreToken)
          : undefined;
        await onApprovalSubmitted(database, {
          domain: 'overtime',
          entityId: id,
          subjectId,
          code: requestNo,
          title: input.reason,
          initiatorUserId: userId,
          initiatorName: actorName,
          detailUrl: `/functions/production/overtime?subjectId=${encodeURIComponent(subjectId)}`,
          inAppStore,
        });

        return c.json({ data: { id, requestNo, status: 'submitted' } }, 201);
      },
    );

    router.post(
      '/account/ess/hazard',
      describeRoute({
        operationId: 'submitEssHazardReport',
        summary: 'Allow any employee to report a workplace safety/environmental hazard',
        tags: ['Account'],
        responses: { '201': dataResponse(object), ...errors },
      }),
      apiValidator('json', essHazardBody),
      async (c) => {
        const user = c.get('auth')!.user;
        const userId = String(user.id);
        const actorName = text(user.name) || text(user.email);
        const input = c.req.valid('json');

        const employee = (await database
          .repository('personnelEmployees')
          .findOne({ filter: { accountId: userId, status: 'active' } })
          .catch(() => null)) as Row | null;
        if (!employee || !text(employee.subjectId)) {
          throw new ApiError({
            status: 'FAILED_PRECONDITION',
            domain: 'account',
            reason: 'EMPLOYEE_PROFILE_REQUIRED',
            message: '当前账号尚未关联有效员工所属公司，无法提交隐患上报。',
          });
        }
        const subjectId = text(employee.subjectId);
        const nowIso = new Date().toISOString();
        const id = randomUUID();
        await database.repository('hseHazards').createOne({
          values: {
            id,
            subjectId,
            unitId: null,
            source: 'report',
            level: input.level,
            description: input.description,
            location: input.location,
            discoveredAt: businessDate(timeZone, new Date(nowIso)),
            ownerId: null,
            ownerName: '',
            dueAt: null,
            sourceRef: null,
            inspectorId: null,
            status: 'open',
            history: [],
            rectification: '',
            verifiedBy: null,
            verifiedAt: null,
            closedBy: null,
            closedAt: null,
            version: 1,
            createdBy: userId,
            updatedBy: userId,
            createdAt: nowIso,
            updatedAt: nowIso,
          } as never,
        });

        await recordSystemAudit(database, {
          subjectId,
          module: 'hse',
          entityType: 'hseHazard',
          entityId: id,
          action: 'ess_report',
          actorId: userId,
          actorName,
          summary: `员工自助随手拍上报${input.level === 'major' ? '重大' : '一般'}隐患（${input.location}）：${input.description.slice(0, 80)}`,
        });

        return c.json({ data: { id, status: 'open' } }, 201);
      },
    );

    // 6. Unified Global Audit Log Center (IAM / Settings / Finance / Org)
    router.get(
      '/audit-center/logs',
      describeRoute({
        operationId: 'listGlobalAuditLogs',
        summary: 'Query unified governance, finance, and organization audit logs',
        tags: ['Audit'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', auditCenterQuery),
      async (c) => {
        const allowed =
          (await isRoot(c)) ||
          (await permits(
            c,
            'settings',
            'authorization.permission-sets',
            'read',
          ));
        if (!allowed) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'audit',
            reason: 'AUDIT_FORBIDDEN',
            message: '缺少全局审计日志查看权限。',
          });
        }
        const { module: mod, q, page, pageSize } = c.req.valid('query');
        const needle = (q ?? '').toLowerCase();

        const fetchAuditRows = async (
          collection: string,
          limit: number,
          filter?: Record<string, unknown>,
        ): Promise<Row[]> => {
          try {
            return await database.repository(collection).findMany({
              ...(filter ? { filter: filter as never } : {}),
              sort: (s) => [s.field('createdAt').desc()],
              limit,
            });
          } catch {
            return [];
          }
        };

        const [sysRows, finRows, orgRows] = await Promise.all([
          !mod || !['finance', 'organization'].includes(mod)
            ? fetchAuditRows(
                'erpSystemAuditLogs',
                300,
                mod ? { module: mod } : undefined,
              )
            : Promise.resolve<Row[]>([]),
          !mod || mod === 'finance'
            ? fetchAuditRows('finAuditLogs', 300)
            : Promise.resolve<Row[]>([]),
          !mod || mod === 'organization'
            ? fetchAuditRows('orgAudit', 200)
            : Promise.resolve<Row[]>([]),
        ]);

        type UnifiedLog = {
          id: string;
          module: string;
          entityType: string;
          entityId: string;
          action: string;
          actorId: string;
          actorName: string;
          summary: string;
          createdAt: string;
        };

        const combined: UnifiedLog[] = [
          ...sysRows.map((r) => ({
            id: text(r.id),
            module: text(r.module),
            entityType: text(r.entityType),
            entityId: text(r.entityId),
            action: text(r.action),
            actorId: text(r.actorId),
            actorName: text(r.actorName) || text(r.actorId),
            summary: text(r.summary),
            createdAt: text(r.createdAt),
          })),
          ...finRows.map((r) => ({
            id: text(r.id),
            module: 'finance',
            entityType: text(r.entityType),
            entityId: text(r.entityNo) || text(r.entityId),
            action: text(r.action),
            actorId: text(r.actorId),
            actorName: text(r.actorId),
            summary: text(r.reason) || `${text(r.entityType)}:${text(r.action)}`,
            createdAt: text(r.createdAt),
          })),
          ...orgRows.map((r) => ({
            id: text(r.id),
            module: 'organization',
            entityType: text(r.kind) || 'org',
            entityId: text(r.recordId),
            action: text(r.operation) || text(r.action),
            actorId: text(r.actorId),
            actorName: text(r.actorId),
            summary: text(r.reason) || `${text(r.kind)}:${text(r.operation)}`,
            createdAt: text(r.createdAt),
          })),
        ];

        const filtered = combined
          .filter(
            (row) =>
              !needle ||
              row.summary.toLowerCase().includes(needle) ||
              row.entityId.toLowerCase().includes(needle) ||
              row.action.toLowerCase().includes(needle) ||
              row.module.toLowerCase().includes(needle) ||
              row.actorName.toLowerCase().includes(needle),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

        const actorIdSet = new Set(
          filtered.map((r) => r.actorId).filter(Boolean),
        );
        if (actorIdSet.size > 0) {
          const users = (await database
            .repository('user')
            .findMany({ limit: 500 })
            .catch(() => [])) as unknown as Row[];
          const nameMap = new Map<string, string>();
          for (const u of users) {
            const id = text(u.id);
            if (!actorIdSet.has(id)) continue;
            nameMap.set(
              id,
              text(u.name) || text(u.username) || text(u.email) || id,
            );
          }
          for (const item of filtered) {
            item.actorName = nameMap.get(item.actorId) ?? item.actorName;
          }
        }

        const start = (page - 1) * pageSize;
        return c.json({
          data: {
            items: filtered.slice(start, start + pageSize),
            total: filtered.length,
            page,
            pageSize,
          },
        });
      },
    );

    const root = new Hono();
    root.route('/', router);
    return root;
  });
