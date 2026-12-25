import {
  saveWeighbill,
  ensurePriced,
  ensureProductionPosted,
  lockSlagPeriod,
  repriceWeighbill,
} from '../providers/slag-pricing.js';
import {
  checkReversible,
  lockPurchasePayables,
  netPayables,
  purchaseReturnBody,
  purchaseReturns,
  readNetPayables,
  returnValue,
  settlePurchaseReturn,
  targetCredits,
} from '../providers/purchase-return-service.js';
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
import { databaseManagerToken } from '@nocobase/db';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { warehouseCreate } from '../providers/execution-model.js';
import { warehouseServiceToken } from '../providers/execution.js';
import type { WarehouseAccess } from '../providers/warehouse-service.js';
import { currentCompanyForUser } from '../providers/company-identity.js';
import { isSuperAdmin } from '../providers/super-admin.js';
import { companyScopedWarehouseDraftAccess } from '../providers/company-scoped-policies.js';
import { syncShiftReportConsumeOutbounds } from '../providers/production-stock-sync.js';
import { businessDate } from '../providers/business-date.js';
import {
  calcDryTonsMilli,
  calcIncludedTaxCents,
  formatMoney,
  formatScaled,
  formatTons,
  moneyNumber,
  parseScaled,
  toCents,
  toMilliTons,
} from '../providers/decimal.js';
import {
  computeFinanceSummarySql,
  findAllChunked,
} from '../providers/finance-analytics.js';
import {
  accountingPeriodPattern,
  assertFinanceFourEyes,
  assertPeriodOpen,
  recordFinanceAudit,
} from '../providers/finance-governance.js';
import {
  matchApprovalFlowRule,
  onApprovalSubmitted,
} from '../providers/approval-orchestrator.js';
import { decidePeriodReopen } from '../providers/period-reopen-service.js';
import {
  computeMovingWeightedCostReport,
  formatVouchersForExternalErp,
  generatePeriodVouchers,
  voucherMonthEnd,
} from '../providers/cost-voucher-service.js';
import {
  dispatchImNotification,
  validateSafeWebhookUrl,
  type ImWebhookProvider,
} from '../providers/im-webhook.js';

type Env = AuthEnv & AuthorizationEnv;
type Row = Record<string, unknown>;

const errors = {
  ...apiErrorResponses,
  '400': apiErrorResponse(400),
  '403': apiErrorResponse(403),
  '404': apiErrorResponse(404),
  '409': apiErrorResponse(409),
};
const object = z.record(z.string(), z.unknown());

const EFFECTIVE_ORDER_STATUSES = new Set([
  'approved',
  'inExecution',
  'partiallyFulfilled',
  'fulfilled',
  'completed',
  'closed',
]);

const text = (value: unknown) =>
  typeof value === 'string'
    ? value
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : '';

function deterministicUuid(seed: string) {
  const hash = createHash('sha256').update(seed).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

const subjectQuery = z.object({
  subjectId: z.string().uuid().optional(),
});

const summaryQuery = z.object({
  subjectId: z.string().uuid().optional(),
  dateFrom: z.iso.date().optional(),
  dateTo: z.iso.date().optional(),
});

const weighbillListQuery = z.object({
  subjectId: z.string().uuid().optional(),
  dateFrom: z.iso.date().optional(),
  dateTo: z.iso.date().optional(),
  status: z.enum(['recorded', 'void']).optional(),
  pricingState: z.literal('pending').optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(2000).default(200),
});

const payableListQuery = z.object({
  subjectId: z.string().uuid().optional(),
  dateFrom: z.iso.date().optional(),
  dateTo: z.iso.date().optional(),
  direction: z.enum(['payable', 'receivable']).optional(),
  status: z.enum(['open', 'partial', 'paid', 'void', 'reversed']).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(2000).default(200),
});

const weighbillCreate = z.strictObject({
  subjectId: z.string().uuid(),
  unitId: z.string().uuid().nullable().optional(),
  businessDate: z.iso.date(),
  plateNo: z.string().trim().min(1).max(32),
  sourceName: z.string().trim().min(1).max(200),
  skuId: z.string().uuid().nullable().optional(),
  warehouseId: z.string().uuid().nullable().optional(),
  grossTons: z.number().positive(),
  tareTons: z.number().min(0),
  moisturePct: z.number().min(0).max(80).default(0),
  settlementMode: z
    .enum(['disposal_fee', 'purchase_cost'])
    .default('disposal_fee'),
  unitPrice: z.number().min(0).default(0),
  autoSettlement: z.boolean().default(true),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const weighbillVoidBody = z.strictObject({
  reason: z.string().trim().min(2).max(500),
});

const sourcePriceListQuery = z.object({
  subjectId: z.string().uuid().optional(),
  includeInactive: z.coerce.boolean().optional(),
});

const sourcePriceUpsertBody = z.strictObject({
  id: z.string().uuid().optional(),
  subjectId: z.string().uuid(),
  sourceName: z.string().trim().min(1).max(200),
  settlementMode: z
    .enum(['disposal_fee', 'purchase_cost'])
    .default('disposal_fee'),
  unitPrice: z.number().min(0),
  taxRate: z.coerce.number().min(0).max(50).default(0),
  effectiveFrom: z.iso.date(),
  effectiveTo: z.iso.date().nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const weighbillImportRow = z.object({
  businessDate: z.string().trim().min(1),
  plateNo: z.string().trim().min(1).max(32),
  sourceName: z.string().trim().min(1).max(200),
  grossTons: z.coerce.number(),
  tareTons: z.coerce.number(),
  moisturePct: z.coerce.number().default(0),
  settlementMode: z
    .enum(['disposal_fee', 'purchase_cost'])
    .default('disposal_fee'),
  unitPrice: z.coerce.number().default(0),
  autoSettlement: z.boolean().default(true),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const weighbillImportBody = z.strictObject({
  subjectId: z.string().uuid(),
  warehouseId: z.string().uuid().nullable().optional(),
  skuId: z.string().uuid().nullable().optional(),
  rows: z.array(weighbillImportRow).min(1).max(500),
});

const idParams = z.object({ id: z.string().uuid() });

const consumeOutboundBody = z.object({
  warehouseId: z.string().uuid().optional(),
});

const payableCreate = z.strictObject({
  subjectId: z.string().uuid(),
  sourceType: z
    .enum(['purchase_order', 'slag_weighbill', 'manual'])
    .default('manual'),
  sourceId: z.string().uuid().nullable().optional(),
  counterpartyName: z.string().trim().min(1).max(200),
  direction: z.enum(['payable', 'receivable']).default('payable'),
  businessDate: z.iso.date(),
  dueDate: z.iso.date().nullable().optional(),
  amount: z.number().positive(),
  taxRate: z.number().min(0).max(50).default(0),
  invoiceNo: z.string().trim().max(100).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const payableImportRow = z.object({
  counterpartyName: z.string().trim().min(1).max(200),
  direction: z.enum(['payable', 'receivable']).default('payable'),
  businessDate: z.string().trim().min(1),
  dueDate: z.string().trim().nullable().optional(),
  amount: z.coerce.number(),
  taxRate: z.coerce.number().default(0),
  invoiceNo: z.string().trim().max(100).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const payableImportBody = z.strictObject({
  subjectId: z.string().uuid(),
  rows: z.array(payableImportRow).min(1).max(500),
});

const payableSettle = z.strictObject({
  expectedPaidAmount: z
    .string()
    .trim()
    .regex(/^\d{1,16}(?:\.\d{1,2})?$/)
    .optional(),
  amount: z
    .number()
    .positive()
    .refine((v) => /^\d{1,13}(?:\.\d{1,2})?$/.test(String(v))),
  settledAt: z.iso.date().optional(),
  invoiceNo: z.string().trim().max(100).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const payableReverseBody = z.strictObject({
  reason: z.string().trim().min(2).max(500),
  reversalDate: z.iso.date().optional(),
});

const syncPoBody = z.strictObject({
  subjectId: z.string().uuid(),
});

const accountingPeriod = z
  .string()
  .regex(accountingPeriodPattern, '会计期间格式须为 YYYY-MM');
const periodActionBody = z.strictObject({
  subjectId: z.string().uuid(),
  period: accountingPeriod,
  reason: z.string().trim().max(500).optional(),
});

const periodReopenDecisionBody = z.strictObject({
  decision: z.enum(['approve', 'reject']),
  reason: z.string().trim().max(300).optional(),
  expectedStageIndex: z.number().int().nonnegative().optional(),
});

const auditLogQuery = z.object({
  subjectId: z.string().uuid().optional(),
  entityType: z
    .enum(['weighbill', 'payable', 'period', 'sales_payment', 'shift_report'])
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const deviceWeighbillPush = z.strictObject({
  subjectId: z.string().uuid(),
  deviceId: z.string().trim().min(1).max(64),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
  businessDate: z.iso.date(),
  plateNo: z.string().trim().min(1).max(32),
  sourceName: z.string().trim().min(1).max(200),
  grossTons: z.number().positive(),
  tareTons: z.number().min(0),
  moisturePct: z.number().min(0).max(80).default(0),
  settlementMode: z
    .enum(['disposal_fee', 'purchase_cost'])
    .default('disposal_fee'),
  unitPrice: z.number().min(0).default(0),
  autoSettlement: z.boolean().default(true),
  capturePhotoUrl: z.string().trim().max(500).nullable().optional(),
  rawPayload: z.string().max(4000).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const costingQuery = z.object({
  subjectId: z.string().uuid().optional(),
  period: accountingPeriod.optional(),
});

const voucherListQuery = z.object({
  subjectId: z.string().uuid().optional(),
  period: accountingPeriod.optional(),
});

const voucherGenerateBody = z.strictObject({
  subjectId: z.string().uuid(),
  period: accountingPeriod,
});

const voucherExportQuery = z.object({
  subjectId: z.string().uuid(),
  period: accountingPeriod,
  format: z.enum(['kingdee', 'yonyou']).default('kingdee'),
});

const notificationTestBody = z.strictObject({
  provider: z.enum(['wecom', 'dingtalk']).optional(),
  webhookUrl: z.string().url().optional(),
  secret: z.string().max(256).optional(),
  message: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .default('秦望集团 ERP 告警通道连通性测试'),
});

function verifyDeviceToken(provided: string | undefined): boolean {
  const expected = process.env.WEIGHBRIDGE_DEVICE_TOKEN?.trim();
  if (!expected || !provided) return false;
  const a = Buffer.from(provided.trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Enforces optional per-device company bindings configured via
 * `WEIGHBRIDGE_DEVICE_BINDINGS` (JSON object `{ "DEVICE-01": "<subjectId>" }`).
 */
function assertDeviceCompanyBinding(deviceId: string, subjectId: string): void {
  const raw = process.env.WEIGHBRIDGE_DEVICE_BINDINGS?.trim();
  if (!raw) return;
  let boundSubjectId: unknown;
  try {
    const bindings: unknown = JSON.parse(raw);
    if (bindings && typeof bindings === 'object' && !Array.isArray(bindings))
      boundSubjectId = (bindings as Row)[deviceId];
  } catch {
    // A configured but unreadable binding must never disable scope checks.
  }
  if (!boundSubjectId || boundSubjectId !== subjectId) {
    throw new ApiError({
      status: 'PERMISSION_DENIED',
      domain: 'slag',
      reason: 'DEVICE_COMPANY_MISMATCH',
      message: `安全拦截：地磅设备 ${deviceId} 未绑定至目标项目公司，禁止跨厂推送过磅数据。`,
    });
  }
}

export const slagFinanceRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const database = app.container.resolve(databaseManagerToken);
    const warehouse = app.container.resolve(warehouseServiceToken);
    const auth = app.container.resolve(authenticationToken);
    const authz = app.container.resolve(authorizationToken);
    const timeZone =
      app.config.get<string>('people.timeZone') ?? 'Asia/Shanghai';

    const actor = (c: Context<Env>) => {
      const user = c.get('auth')?.user;
      if (!user?.id) {
        throw new ApiError({
          status: 'UNAUTHENTICATED',
          domain: 'auth',
          reason: 'UNAUTHENTICATED',
          message: 'Sign in required.',
        });
      }
      return { id: String(user.id) };
    };

    const principalOf = (c: Context<Env>) => ({
      type: 'user',
      id: actor(c).id,
    });

    const denied = (domain = 'slag-finance', message = 'Permission denied.') =>
      new ApiError({
        status: 'PERMISSION_DENIED',
        domain,
        reason: 'PERMISSION_DENIED',
        message,
      });

    const permits = async (
      c: Context<Env>,
      type: 'settings' | 'composite' | 'page',
      id: string,
      action: string,
    ): Promise<boolean> => {
      const decision = await c.get('authz').authorize({
        resource: { type, id },
        action,
      });
      if (type === 'composite') {
        return (
          decision.effect !== 'deny' && Boolean(decision.conditions?.database)
        );
      }
      return decision.effect === 'permit';
    };

    /**
     * Resolves and strictly validates company scope for slag / finance routes.
     * - Non-readAll users are strictly bound to their active employment company.
     * - Cross-company writes are blocked unless the caller is superAdmin.
     */
    const resolveScopedSubject = async (
      c: Context<Env>,
      requested: string | undefined,
      readAllResources: readonly ('production' | 'finance' | 'operations')[],
      write: boolean,
    ): Promise<string | null> => {
      const principal = principalOf(c);
      const superAdmin = await isSuperAdmin(database, principal);
      if (superAdmin) return requested ?? null;

      let canReadAll = false;
      for (const res of readAllResources) {
        if (await permits(c, 'settings', res, 'readAll')) {
          canReadAll = true;
          break;
        }
      }
      const ownCompany = await currentCompanyForUser(
        database,
        timeZone,
        principal,
      );

      if (write) {
        if (!ownCompany) {
          throw denied(
            'slag-finance',
            '当前账号未绑定有效在职公司，无法执行业务写入。',
          );
        }
        if (requested && requested !== ownCompany) {
          throw denied('slag-finance', '无权操作其他项目公司的数据。');
        }
        return ownCompany;
      }

      if (canReadAll) return requested ?? null;
      if (!ownCompany) {
        throw denied(
          'slag-finance',
          '当前账号未绑定有效在职公司，无法查看业务数据。',
        );
      }
      if (requested && requested !== ownCompany) {
        throw denied('slag-finance', '无权查看其他项目公司的数据。');
      }
      return ownCompany;
    };

    const listPermittedCompanies = async (
      c: Context<Env>,
      readAllResources: readonly ('production' | 'finance' | 'operations')[],
    ) => {
      const principal = principalOf(c);
      const superAdmin = await isSuperAdmin(database, principal);
      let canReadAll = superAdmin;
      if (!canReadAll) {
        for (const res of readAllResources) {
          if (await permits(c, 'settings', res, 'readAll')) {
            canReadAll = true;
            break;
          }
        }
      }
      if (canReadAll) {
        const rows = (await database.repository('orgSubjects').findMany({
          filter: { status: 'active', type: 'company' },
          limit: 500,
        })) as unknown as Row[];
        return rows.map((row) => ({
          id: text(row.id),
          code: text(row.code),
          name: text(row.name),
          ...(row.shortName ? { shortName: text(row.shortName) } : {}),
        }));
      }
      const ownCompany = await currentCompanyForUser(
        database,
        timeZone,
        principal,
      );
      if (!ownCompany) return [];
      const row = (await database.repository('orgSubjects').findOne({
        filter: { id: ownCompany, status: 'active' },
      })) as unknown as Row | null;
      if (!row || text(row.type) !== 'company') return [];
      return [
        {
          id: text(row.id),
          code: text(row.code),
          name: text(row.name),
          ...(row.shortName ? { shortName: text(row.shortName) } : {}),
        },
      ];
    };

    const isStockDocumentReversed = async (docId: string): Promise<boolean> => {
      const posting = (await database
        .repository('stockPostings')
        .findOne({ filter: { documentId: docId } })) as Row | null;
      if (!posting?.id) return false;
      const reversal = (await database.repository('stockPostings').findOne({
        filter: { reversesPostingId: text(posting.id) },
      })) as Row | null;
      return Boolean(reversal?.id);
    };

    const tryAutoWeighbillInbound = async (
      wbRow: Record<string, unknown>,
      actorUser: { id: string },
    ): Promise<Record<string, unknown>> => {
      const wbId = text(wbRow.id);
      const wbSubjectId = text(wbRow.subjectId);
      if (text(wbRow.stockDocumentId)) return wbRow;
      let warehouseId = text(wbRow.warehouseId);
      let skuId = text(wbRow.skuId);
      if (!warehouseId) {
        const wh = await database
          .repository('warehouses')
          .findOne({ filter: { subjectId: wbSubjectId, status: 'active' } });
        warehouseId = text(wh?.id);
      }
      if (!skuId) {
        for (const candidateCode of ['SLAG-RAW', 'SLAG01']) {
          const found = await database
            .repository('materialSkus')
            .findOne({ filter: { code: candidateCode } });
          if (found?.id) {
            skuId = text(found.id);
            break;
          }
        }
      }
      const sku = skuId
        ? await database
            .repository('materialSkus')
            .findOne({ filter: { id: skuId } })
        : null;
      if (
        !warehouseId ||
        !sku?.id ||
        !sku.baseUnitId ||
        text(sku.status) !== 'active' ||
        text(sku.managementMode) !== 'stock'
      ) {
        return wbRow;
      }
      const access = await companyScopedWarehouseDraftAccess(
        database,
        wbSubjectId,
        'productionReceipt',
      );
      const doc = await warehouse.save(
        undefined,
        warehouseCreate.parse({
          requestKey: deterministicUuid(`slag-weighbill-inbound:${wbId}`),
          content: {
            kind: 'productionReceipt',
            subjectId: wbSubjectId,
            warehouseId,
            occurredOn: text(wbRow.businessDate),
            reason: `原渣过磅入厂 ${text(wbRow.weighbillNo)}`,
            notes: `来源：${text(wbRow.sourceName)} / 车牌：${text(wbRow.plateNo)} / 含水率：${text(wbRow.moisturePct)}%`,
            productionEvidence: {
              reference: text(wbRow.weighbillNo),
              title: `原渣过磅 ${text(wbRow.weighbillNo)} (${text(wbRow.plateNo)})`,
              description: `由原渣过磅单自动生成，净重 ${text(wbRow.netTons)} 吨（折干 ${text(wbRow.dryTons)} 吨），免二次审批，待仓库核对过账。`,
              occurredOn: text(wbRow.businessDate),
            },
            lines: [
              {
                id: randomUUID(),
                selection: {
                  kind: 'known' as const,
                  subjectId: wbSubjectId,
                  skuId: text(sku.id),
                  quantity: text(wbRow.netTons),
                  unitId: text(sku.baseUnitId),
                },
                quality: 'qualified' as const,
                notes: '',
              },
            ],
          },
        }),
        actorUser,
        access,
      );
      const docId = typeof doc.id === 'string' ? doc.id : '';
      await database.repository('prdSlagWeighbills').updateOne({
        filter: { id: wbId },
        values: {
          stockDocumentId: docId,
          warehouseId,
          skuId: text(sku.id),
          updatedAt: new Date().toISOString(),
        } as never,
      });
      return (
        (await database
          .repository('prdSlagWeighbills')
          .findOne({ filter: { id: wbId } })) ?? wbRow
      );
    };

    const redactWeighbillCommercialFields = (row: Record<string, unknown>) => ({
      ...row,
      unitPrice: null,
      amount: null,
      taxRate: null,
      taxAmount: null,
    });

    const slagRouter = new Hono<Env>();
    const finRouter = new Hono<Env>();

    for (const p of [
      '/companies',
      '/options',
      '/source-prices',
      '/source-prices/:id',
      '/weighbills',
      '/weighbills/plate-defaults',
      '/weighbills/import',
      '/weighbills/:id/inbound',
      '/weighbills/:id/reprice',
      '/weighbills/:id/void',
      '/shift-reports/:id/consume-outbound',
      '/trends',
    ]) {
      slagRouter.use(p, auth.required(), authz.middleware());
    }
    finRouter.use('*', auth.required(), authz.middleware());

    slagRouter.onError(apiErrorHandler);
    finRouter.onError(apiErrorHandler);

    // 0a. Slag weighbridge company selector (accessible to production, warehouse, and finance roles)
    slagRouter.get(
      '/companies',
      describeRoute({
        summary: 'List companies available to raw slag weighbridge operations',
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        const canRead =
          (await permits(c, 'settings', 'production', 'read')) ||
          (await permits(c, 'settings', 'production', 'report')) ||
          (await permits(c, 'settings', 'finance', 'read')) ||
          (await permits(c, 'composite', 'warehouse.documents', 'read'));
        if (!canRead) throw denied('slag');
        const items = await listPermittedCompanies(c, [
          'production',
          'finance',
        ]);
        return c.json({
          data: items,
          meta: { total: items.length, page: 1, pageSize: items.length || 1 },
        });
      },
    );

    // 0b. Lightweight options for weighbill dialog (warehouses, units, slag SKUs)
    slagRouter.get(
      '/options',
      describeRoute({
        summary:
          'List company warehouses, production units and SKUs for slag weighbills',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', subjectQuery),
      async (c) => {
        const canRead =
          (await permits(c, 'settings', 'production', 'read')) ||
          (await permits(c, 'settings', 'production', 'report')) ||
          (await permits(c, 'settings', 'finance', 'read')) ||
          (await permits(c, 'composite', 'warehouse.documents', 'read'));
        if (!canRead) throw denied('slag');
        const subjectId = await resolveScopedSubject(
          c,
          c.req.valid('query').subjectId,
          ['production', 'finance'],
          false,
        );
        const [unitsRaw, whRaw, skusRaw] = await Promise.all([
          database.repository('orgUnits').findMany({
            filter: subjectId
              ? { subjectId, status: 'active' }
              : { status: 'active' },
            limit: 200,
          }),
          database.repository('warehouses').findMany({
            filter: subjectId
              ? { subjectId, status: 'active' }
              : { status: 'active' },
            limit: 200,
          }),
          database.repository('materialSkus').findMany({
            filter: { status: 'active' },
            limit: 500,
          }),
        ]);
        const units = (unitsRaw as unknown as Row[]).map((u) => ({
          id: text(u.id),
          subjectId: text(u.subjectId),
          code: text(u.code),
          name: text(u.name),
        }));
        const warehouses = (whRaw as unknown as Row[]).map((w) => ({
          id: text(w.id),
          subjectId: text(w.subjectId),
          code: text(w.code),
          name: text(w.name),
        }));
        const skus = (skusRaw as unknown as Row[]).map((s) => ({
          id: text(s.id),
          code: text(s.code),
          name: text(s.name),
        }));
        return c.json({ data: { units, warehouses, skus } });
      },
    );

    // 0b2. Incineration plant contract unit price table (maintained by Finance / GM; price masked for weighers)
    slagRouter.get(
      '/source-prices',
      describeRoute({
        summary:
          'List incineration plant contract prices for raw slag settlement',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', sourcePriceListQuery),
      async (c) => {
        const canRead =
          (await permits(c, 'settings', 'production', 'read')) ||
          (await permits(c, 'settings', 'production', 'report')) ||
          (await permits(c, 'settings', 'finance', 'read')) ||
          (await permits(c, 'composite', 'warehouse.documents', 'read'));
        if (!canRead) throw denied('slag');
        const query = c.req.valid('query');
        const scopedSubjectId = await resolveScopedSubject(
          c,
          query.subjectId,
          ['production', 'finance'],
          false,
        );
        const canViewPrice = await permits(c, 'settings', 'finance', 'read');
        const filter: Record<string, unknown> = {};
        if (scopedSubjectId) filter.subjectId = scopedSubjectId;
        if (!query.includeInactive) filter.status = 'active';
        const rows: Row[] = await database
          .repository('prdSlagSourcePrices')
          .findMany({ filter: filter as never, limit: 500 })
          .catch(() => [] as Row[]);
        rows.sort((a, b) => {
          const s = text(a.sourceName).localeCompare(text(b.sourceName));
          if (s !== 0) return s;
          return text(b.effectiveFrom).localeCompare(text(a.effectiveFrom));
        });
        const items = rows.map((r) => ({
          id: text(r.id),
          subjectId: text(r.subjectId),
          sourceName: text(r.sourceName),
          settlementMode:
            text(r.settlementMode) === 'purchase_cost'
              ? 'purchase_cost'
              : 'disposal_fee',
          unitPrice: canViewPrice ? text(r.unitPrice) : null,
          taxRate: canViewPrice
            ? formatScaled(parseScaled(r.taxRate ?? 0, 2), 2)
            : null,
          effectiveFrom: text(r.effectiveFrom),
          effectiveTo: text(r.effectiveTo) || null,
          status: text(r.status) || 'active',
          notes: text(r.notes) || null,
          updatedAt: text(r.updatedAt),
        }));
        return c.json({ data: { items, priceMasked: !canViewPrice } });
      },
    );

    slagRouter.post(
      '/source-prices',
      describeRoute({
        summary:
          'Create or update an incineration plant contract unit price (Finance / GM only)',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', sourcePriceUpsertBody),
      async (c) => {
        const canWrite =
          (await permits(c, 'settings', 'finance', 'manage')) ||
          (await permits(c, 'settings', 'finance', 'approve'));
        if (!canWrite) {
          throw denied('slag', '仅财务会计或项目厂长可维护焚烧厂合同价目表。');
        }
        const input = c.req.valid('json');
        await resolveScopedSubject(c, input.subjectId, ['finance'], true);
        if (input.effectiveTo && input.effectiveTo < input.effectiveFrom) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'slag',
            reason: 'INVALID_DATE_RANGE',
            message: '失效日期不能早于生效日期。',
          });
        }
        const user = actor(c);
        const now = new Date().toISOString();
        const priceStr = formatMoney(toCents(input.unitPrice));
        const taxRateStr = formatScaled(parseScaled(input.taxRate, 2), 2);

        if (input.id) {
          const existing = (await database
            .repository('prdSlagSourcePrices')
            .findOne({ filter: { id: input.id } })) as Row | null;
          if (!existing || text(existing.subjectId) !== input.subjectId) {
            throw new ApiError({
              status: 'NOT_FOUND',
              domain: 'slag',
              reason: 'SOURCE_PRICE_NOT_FOUND',
              message: '合同价目记录不存在。',
            });
          }
          await database.repository('prdSlagSourcePrices').updateOne({
            filter: { id: input.id },
            values: {
              sourceName: input.sourceName,
              settlementMode: input.settlementMode,
              unitPrice: priceStr,
              taxRate: taxRateStr,
              effectiveFrom: input.effectiveFrom,
              effectiveTo: input.effectiveTo ?? null,
              notes: input.notes ?? null,
              status: 'active',
              updatedBy: user.id,
              updatedAt: now,
            } as never,
          });
          const updated = await database
            .repository('prdSlagSourcePrices')
            .findOne({ filter: { id: input.id } });
          await recordFinanceAudit(database, {
            subjectId: input.subjectId,
            entityType: 'weighbill',
            entityId: input.id,
            entityNo: input.sourceName,
            action: 'update_price',
            actorId: user.id,
            before: existing,
            after: updated,
          });
          return c.json({ data: updated });
        }

        const id = randomUUID();
        await database.repository('prdSlagSourcePrices').createOne({
          values: {
            id,
            subjectId: input.subjectId,
            sourceName: input.sourceName,
            settlementMode: input.settlementMode,
            unitPrice: priceStr,
            taxRate: taxRateStr,
            effectiveFrom: input.effectiveFrom,
            effectiveTo: input.effectiveTo ?? null,
            status: 'active',
            notes: input.notes ?? null,
            createdBy: user.id,
            updatedBy: user.id,
            createdAt: now,
            updatedAt: now,
          } as never,
        });
        const created = await database
          .repository('prdSlagSourcePrices')
          .findOne({ filter: { id } });
        await recordFinanceAudit(database, {
          subjectId: input.subjectId,
          entityType: 'weighbill',
          entityId: id,
          entityNo: input.sourceName,
          action: 'create_price',
          actorId: user.id,
          after: created,
        });
        return c.json({ data: created }, 201);
      },
    );

    slagRouter.delete(
      '/source-prices/:id',
      describeRoute({
        summary:
          'Deactivate an incineration plant contract unit price (Finance / GM only)',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('param', idParams),
      async (c) => {
        const canWrite =
          (await permits(c, 'settings', 'finance', 'manage')) ||
          (await permits(c, 'settings', 'finance', 'approve'));
        if (!canWrite) {
          throw denied('slag', '仅财务会计或项目厂长可停用焚烧厂合同价目。');
        }
        const { id } = c.req.valid('param');
        const existing = (await database
          .repository('prdSlagSourcePrices')
          .findOne({ filter: { id } })) as Row | null;
        if (!existing) {
          throw new ApiError({
            status: 'NOT_FOUND',
            domain: 'slag',
            reason: 'SOURCE_PRICE_NOT_FOUND',
            message: '合同价目记录不存在。',
          });
        }
        const subjectId = text(existing.subjectId);
        await resolveScopedSubject(c, subjectId, ['finance'], true);
        const user = actor(c);
        const now = new Date().toISOString();
        await database.repository('prdSlagSourcePrices').updateOne({
          filter: { id },
          values: {
            status: 'inactive',
            updatedBy: user.id,
            updatedAt: now,
          } as never,
        });
        await recordFinanceAudit(database, {
          subjectId,
          entityType: 'weighbill',
          entityId: id,
          entityNo: text(existing.sourceName),
          action: 'deactivate_price',
          actorId: user.id,
          before: existing,
        });
        return c.json({ data: { id, status: 'inactive' } });
      },
    );

    // 0c. Server-side plate & plant historical defaults for zero-redundant weighbill entry
    slagRouter.get(
      '/weighbills/plate-defaults',
      describeRoute({
        summary:
          'Lookup latest historical weighbill defaults by plate number and company',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator(
        'query',
        z.object({
          subjectId: z.string().uuid().optional(),
          plateNo: z.string().trim().max(32).optional(),
        }),
      ),
      async (c): Promise<Response> => {
        const canRead =
          (await permits(c, 'settings', 'production', 'read')) ||
          (await permits(c, 'settings', 'production', 'report')) ||
          (await permits(c, 'settings', 'finance', 'read')) ||
          (await permits(c, 'composite', 'warehouse.documents', 'read'));
        if (!canRead) throw denied('slag');
        const query = c.req.valid('query');
        const scopedSubjectId = await resolveScopedSubject(
          c,
          query.subjectId,
          ['production', 'finance'],
          false,
        );
        const filter: Record<string, unknown> = {};
        if (scopedSubjectId) filter.subjectId = scopedSubjectId;
        const rows = (
          await findAllChunked(database, 'prdSlagWeighbills', filter, 500)
        )
          .filter((r) => text(r.status) !== 'void')
          .sort((a, b) => {
            const d = text(b.businessDate).localeCompare(text(a.businessDate));
            return d !== 0
              ? d
              : text(b.createdAt).localeCompare(text(a.createdAt));
          });

        const latest = rows[0] ?? null;
        const normalizedPlate = (query.plateNo ?? '').trim().toUpperCase();
        const matched = normalizedPlate
          ? (rows.find(
              (r) => text(r.plateNo).trim().toUpperCase() === normalizedPlate,
            ) ?? null)
          : null;

        const canViewPrice = await permits(c, 'settings', 'finance', 'read');
        const pickFields = (r: Record<string, unknown> | null) =>
          r
            ? {
                plateNo: text(r.plateNo),
                tareTons: Number(r.tareTons) || 0,
                sourceName: text(r.sourceName),
                moisturePct: Number(r.moisturePct) || 0,
                settlementMode:
                  text(r.settlementMode) === 'purchase_cost'
                    ? 'purchase_cost'
                    : 'disposal_fee',
                unitPrice: canViewPrice ? Number(r.unitPrice) || 0 : null,
                warehouseId: text(r.warehouseId) || null,
                skuId: text(r.skuId) || null,
                businessDate: text(r.businessDate),
              }
            : null;

        return c.json({
          data: {
            plateMatch: pickFields(matched),
            plantDefaults: pickFields(latest),
            priceMasked: !canViewPrice,
          },
        });
      },
    );

    // 1. List raw slag weighbills + full-dataset SQL totals (no silent truncation)
    slagRouter.get(
      '/weighbills',
      describeRoute({
        summary: 'List raw slag intake weighbills with SQL-backed summary',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', weighbillListQuery),
      async (c) => {
        const canRead =
          (await permits(c, 'settings', 'production', 'read')) ||
          (await permits(c, 'settings', 'production', 'report')) ||
          (await permits(c, 'settings', 'finance', 'read')) ||
          (await permits(c, 'composite', 'warehouse.documents', 'read'));
        if (!canRead) throw denied('slag');
        const query = c.req.valid('query');
        const scopedSubjectId = await resolveScopedSubject(
          c,
          query.subjectId,
          ['production', 'finance'],
          false,
        );
        const filter: Record<string, unknown> = {};
        if (scopedSubjectId) filter.subjectId = scopedSubjectId;
        if (query.status) filter.status = query.status;

        if (query.pricingState) {
          filter.pricingState = query.pricingState;
          filter.status = 'recorded';
        }
        const allRows = (
          await findAllChunked(database, 'prdSlagWeighbills', filter, 500)
        )
          .filter((row) => {
            const bDate = text(row.businessDate);
            if (query.dateFrom && bDate < query.dateFrom) return false;
            if (query.dateTo && bDate > query.dateTo) return false;
            if (query.q) {
              const needle = query.q.toLowerCase();
              const hay =
                `${text(row.weighbillNo)} ${text(row.plateNo)} ${text(row.sourceName)} ${text(row.notes)}`.toLowerCase();
              if (!hay.includes(needle)) return false;
            }
            return true;
          })
          .sort((a, b) => {
            const d = text(b.businessDate).localeCompare(text(a.businessDate));
            return d !== 0
              ? d
              : text(b.createdAt).localeCompare(text(a.createdAt));
          });

        // Compute exact summary over full filtered set (or SQL when unfiltered by search text)
        let summary: {
          count: number;
          netTons: number;
          dryTons: number;
          disposalFeeAmount: number;
          purchaseCostAmount: number;
        };
        if (!query.q && !query.status && !query.pricingState) {
          const sqlSum = await computeFinanceSummarySql(database, {
            subjectId: scopedSubjectId,
            dateFrom: query.dateFrom,
            dateTo: query.dateTo,
          });
          summary = {
            count: sqlSum.weighbillCount,
            netTons: sqlSum.intakeNetTons,
            dryTons: sqlSum.intakeDryTons,
            disposalFeeAmount: sqlSum.disposalFeeRevenue,
            purchaseCostAmount: sqlSum.rawSlagPurchaseCost,
          };
        } else {
          let count = 0;
          let netMilli = 0n;
          let dryMilli = 0n;
          let disposalCents = 0n;
          let purchaseCents = 0n;
          for (const row of allRows) {
            if (text(row.status) === 'void') continue;
            count += 1;
            netMilli += toMilliTons(row.netTons);
            dryMilli += toMilliTons(row.dryTons);
            if (text(row.settlementMode) === 'disposal_fee') {
              disposalCents += toCents(row.amount);
            } else {
              purchaseCents += toCents(row.amount);
            }
          }
          summary = {
            count,
            netTons: Number(formatTons(netMilli)),
            dryTons: Number(formatTons(dryMilli)),
            disposalFeeAmount: moneyNumber(disposalCents),
            purchaseCostAmount: moneyNumber(purchaseCents),
          };
        }

        const canViewPrice = await permits(c, 'settings', 'finance', 'read');
        const total = allRows.length;
        const start = (query.page - 1) * query.pageSize;
        const slice = allRows.slice(start, start + query.pageSize);
        const docIds = [
          ...new Set(
            slice.map((row) => text(row.stockDocumentId)).filter(Boolean),
          ),
        ];
        const statuses = new Map<string, Row>();
        for (let i = 0; i < docIds.length; i += 200) {
          const ids = docIds.slice(i, i + 200);
          const docs = await database.repository('stockDocuments').findMany({
            filter: (f) => f.or(ids.map((id) => f.string('id').eq(id))),
            limit: 200,
          });
          for (const doc of docs) statuses.set(text(doc.id), doc);
        }
        const pageItems = slice.map((row) => {
          const doc = statuses.get(text(row.stockDocumentId));
          return {
            ...row,
            stockDocumentStatus: doc?.status ?? null,
            stockDocumentUpdatedAt: doc?.updatedAt ?? null,
          };
        });
        const items = canViewPrice
          ? pageItems
          : pageItems.map((row) => redactWeighbillCommercialFields(row));
        const finalSummary = canViewPrice
          ? summary
          : {
              ...summary,
              disposalFeeAmount: 0,
              purchaseCostAmount: 0,
            };
        return c.json({
          data: { items, summary: finalSummary, priceMasked: !canViewPrice },
          meta: { total, page: query.page, pageSize: query.pageSize },
        });
      },
    );

    // 2. Create raw slag weighbill (exact decimal + period lock + audit log)
    slagRouter.post(
      '/weighbills',
      describeRoute({
        summary: 'Create a raw slag intake weighbill',
        responses: { '201': dataResponse(object), ...errors },
      }),
      apiValidator('json', weighbillCreate),
      async (c) => {
        const canWrite =
          (await permits(c, 'settings', 'production', 'manage')) ||
          (await permits(c, 'settings', 'production', 'report'));
        if (!canWrite) throw denied('slag', '缺少原渣过磅登记权限。');
        const input = c.req.valid('json');
        await resolveScopedSubject(c, input.subjectId, ['production'], true);
        await assertPeriodOpen(database, input.subjectId, input.businessDate);

        const grossMilli = toMilliTons(input.grossTons);
        const tareMilli = toMilliTons(input.tareTons);
        if (grossMilli <= tareMilli) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'slag',
            reason: 'INVALID_WEIGHT',
            message: '毛重必须大于皮重。',
          });
        }
        const netMilli = grossMilli - tareMilli;
        const netTonsStr = formatTons(netMilli);
        const dryMilli = calcDryTonsMilli(netTonsStr, input.moisturePct);
        const dryTonsStr = formatTons(dryMilli);
        const canViewPrice = await permits(c, 'settings', 'finance', 'read');
        const now = new Date().toISOString();
        const id = randomUUID();
        const weighbillNo = `WB-${input.businessDate.replace(/-/g, '')}-${id.slice(0, 6).toUpperCase()}`;
        const user = actor(c);

        await saveWeighbill(
          database,
          {
            id,
            subjectId: input.subjectId,
            unitId: input.unitId ?? null,
            weighbillNo,
            businessDate: input.businessDate,
            plateNo: input.plateNo,
            sourceName: input.sourceName,
            skuId: input.skuId ?? null,
            warehouseId: input.warehouseId ?? null,
            grossTons: formatTons(grossMilli),
            tareTons: formatTons(tareMilli),
            netTons: netTonsStr,
            moisturePct: formatScaled(parseScaled(input.moisturePct, 2), 2),
            dryTons: dryTonsStr,
            settlementMode: input.settlementMode,

            stockDocumentId: null,
            status: 'recorded',
            sourceChannel: 'manual',
            notes: input.notes ?? null,
            createdBy: user.id,
            createdAt: now,
            updatedAt: now,
          },
          canViewPrice ? input.unitPrice : 0,
          input.autoSettlement,
        );
        let created: Record<string, unknown> | undefined = await database
          .repository('prdSlagWeighbills')
          .findOne({ filter: { id } });
        if (created) {
          created = await tryAutoWeighbillInbound(created, user);
        }
        await recordFinanceAudit(database, {
          subjectId: input.subjectId,
          entityType: 'weighbill',
          entityId: id,
          entityNo: weighbillNo,
          action: 'create',
          actorId: user.id,
          after: created,
        });
        return c.json(
          {
            data:
              created && !canViewPrice
                ? redactWeighbillCommercialFields(created)
                : created,
          },
          201,
        );
      },
    );

    slagRouter.post(
      '/weighbills/:id/reprice',
      describeRoute({
        summary:
          'Apply effective contract price to an unpriced intake and post its settlement once',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('param', idParams),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'manage')))
          throw denied('finance');
        const { id } = c.req.valid('param');
        const row = await database
          .repository('prdSlagWeighbills')
          .findOne({ filter: { id } });
        if (!row)
          throw new ApiError({
            status: 'NOT_FOUND',
            domain: 'slag',
            reason: 'WEIGHBILL_NOT_FOUND',
            message: '磅单不存在。',
          });
        const subjectId = text(row.subjectId);
        await resolveScopedSubject(c, subjectId, ['finance'], true);
        const updated = await repriceWeighbill(
          database,
          id,
          subjectId,
          text(row.businessDate),
          actor(c).id,
        );
        return c.json({ data: updated });
      },
    );
    // 2b. Void / reverse raw slag weighbill (no physical delete; full audit trail)
    slagRouter.post(
      '/weighbills/:id/void',
      describeRoute({
        summary:
          'Void a raw slag weighbill with mandatory reason and audit log',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('param', idParams),
      apiValidator('json', weighbillVoidBody),
      async (c) => {
        const canWrite =
          (await permits(c, 'settings', 'production', 'manage')) ||
          (await permits(c, 'settings', 'finance', 'manage'));
        if (!canWrite) {
          throw denied('slag', '仅生产主管或财务会计可作废过磅单。');
        }
        const { id } = c.req.valid('param');
        const { reason } = c.req.valid('json');
        const wb = (await database
          .repository('prdSlagWeighbills')
          .findOne({ filter: { id } })) as Row | null;
        if (!wb) {
          throw new ApiError({
            status: 'NOT_FOUND',
            domain: 'slag',
            reason: 'WEIGHBILL_NOT_FOUND',
            message: '磅单不存在。',
          });
        }
        const subjectId = text(wb.subjectId);
        await resolveScopedSubject(
          c,
          subjectId,
          ['production', 'finance'],
          true,
        );
        await assertPeriodOpen(database, subjectId, text(wb.businessDate));
        if (text(wb.status) === 'void') {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'slag',
            reason: 'WEIGHBILL_ALREADY_VOID',
            message: '该过磅单已作废，不可重复作废。',
          });
        }

        // Block voiding only if linked warehouse inbound document is already posted;
        // any unposted linked document (draft/pending/approved) is cascade-cancelled via warehouse.fire.
        const linkedDocId = text(wb.stockDocumentId);
        let linkedCancellableDoc: {
          id: string;
          revision: number;
          lifecycleVersion: number;
        } | null = null;
        if (linkedDocId) {
          const stockDoc = await database
            .repository('stockDocuments')
            .findOne({ filter: { id: linkedDocId } });
          const docStatus = text(stockDoc?.status);
          if (stockDoc && docStatus && docStatus !== 'cancelled') {
            if (docStatus === 'posted') {
              const reversed = await isStockDocumentReversed(linkedDocId);
              if (!reversed) {
                throw new ApiError({
                  status: 'ABORTED',
                  domain: 'slag',
                  reason: 'WEIGHBILL_STOCK_ACTIVE',
                  message:
                    '关联原渣入库单已正式过账入库，请先在仓库模块红字冲销入库单后再作废磅单。',
                });
              }
            } else {
              linkedCancellableDoc = {
                id: linkedDocId,
                revision: Number(stockDoc.revision ?? 1),
                lifecycleVersion: Number(stockDoc.lifecycleVersion ?? 1),
              };
            }
          }
        }

        // Block voiding only if an active (non-void, non-reversed, non-reversal-voucher) finance settlement has paidAmount > 0
        const linkedPayables = (await database
          .repository('finPayables')
          .findMany({
            filter: { sourceType: 'slag_weighbill', sourceId: id },
            limit: 50,
          })) as unknown as Row[];
        for (const p of linkedPayables) {
          const pst = text(p.status);
          if (
            pst === 'void' ||
            pst === 'reversed' ||
            Boolean(p.reversedFromId)
          ) {
            continue;
          }
          if (toCents(p.paidAmount) > 0n) {
            throw new ApiError({
              status: 'ABORTED',
              domain: 'slag',
              reason: 'WEIGHBILL_SETTLED',
              message: `关联财务结算单 ${text(p.payableNo)} 已有核销金额，请先在财务模块红冲该结算单后再作废磅单。`,
            });
          }
        }

        const now = new Date().toISOString();
        const user = actor(c);
        if (linkedCancellableDoc) {
          const cancelAccess = await companyScopedWarehouseDraftAccess(
            database,
            subjectId,
            'productionReceipt',
          );
          await warehouse.fire(
            linkedCancellableDoc.id,
            'cancel',
            {
              version: linkedCancellableDoc.revision,
              lifecycleVersion: linkedCancellableDoc.lifecycleVersion,
              reason:
                `关联原渣过磅单 ${text(wb.weighbillNo)} 已作废：${reason}`.slice(
                  0,
                  500,
                ),
              requestKey: deterministicUuid(
                `slag-weighbill-void-cancel:${id}:${linkedCancellableDoc.id}`,
              ),
            },
            user,
            cancelAccess,
          );
        }
        await database.repository('prdSlagWeighbills').updateOne({
          filter: { id },
          values: {
            status: 'void',
            stockDocumentId: null,
            voidReason: reason,
            voidedBy: user.id,
            voidedAt: now,
            updatedAt: now,
          } as never,
        });

        for (const p of linkedPayables) {
          const pst = text(p.status);
          if (pst !== 'void' && pst !== 'reversed' && !p.reversedFromId) {
            await database.repository('finPayables').updateOne({
              filter: { id: text(p.id) },
              values: {
                status: 'void',
                voidReason: `关联磅单 ${text(wb.weighbillNo)} 作废：${reason}`,
                voidedBy: user.id,
                voidedAt: now,
                updatedAt: now,
              } as never,
            });
          }
        }

        const updated = await database
          .repository('prdSlagWeighbills')
          .findOne({ filter: { id } });
        await recordFinanceAudit(database, {
          subjectId,
          entityType: 'weighbill',
          entityId: id,
          entityNo: text(wb.weighbillNo),
          action: 'void',
          actorId: user.id,
          reason,
          before: wb,
          after: updated,
        });
        void dispatchImNotification({
          title: '原渣过磅单作废预警',
          severity: 'warning',
          category: 'weighbill_void',
          summary: `过磅单 ${text(wb.weighbillNo)}（车牌 ${text(wb.plateNo)}，净重 ${text(wb.netTons)} 吨）已作废`,
          details: { 原因: reason, 结算金额: `¥${text(wb.amount)}` },
        });
        return c.json({ data: updated });
      },
    );

    // 2d. Weighbridge Hardware IoT Direct Push (anti-fraud device capture)
    slagRouter.post(
      '/weighbills/device-push',
      auth.optional(),
      async (c, next) => {
        if (verifyDeviceToken(c.req.header('x-weighbridge-token'))) {
          await next();
          return;
        }
        // Authorization requires an authenticated principal. A gateway
        // without a valid token or user session cannot enter that middleware.
        actor(c);
        return authz.middleware()(
          c as unknown as Context<AuthorizationEnv, string>,
          next,
        );
      },
      describeRoute({
        summary:
          'Ingest raw slag weighbill directly from weighbridge IoT gateway (anti-fraud)',
        responses: {
          '200': dataResponse(object),
          '201': dataResponse(object),
          ...errors,
        },
      }),
      apiValidator('json', deviceWeighbillPush),
      async (c) => {
        const deviceTokenOk = verifyDeviceToken(
          c.req.header('x-weighbridge-token'),
        );
        let actorId: string;
        const input = c.req.valid('json');
        if (!deviceTokenOk) {
          const canWrite =
            (await permits(c, 'settings', 'production', 'manage')) ||
            (await permits(c, 'settings', 'production', 'report'));
          if (!canWrite) {
            throw denied('slag', '无效的地磅网关令牌或缺少过磅上报权限。');
          }
          await resolveScopedSubject(c, input.subjectId, ['production'], true);
          actorId = actor(c).id;
        } else {
          assertDeviceCompanyBinding(input.deviceId, input.subjectId);
          const company = await database
            .repository('orgSubjects')
            .findOne({ filter: { id: input.subjectId } });
          if (
            !company ||
            company.type !== 'company' ||
            company.status !== 'active'
          ) {
            throw new ApiError({
              status: 'NOT_FOUND',
              domain: 'slag',
              reason: 'SUBJECT_NOT_FOUND',
              message: '目标项目公司不存在，地磅数据推送已拒绝。',
            });
          }
          actorId = `device:${input.deviceId.length > 57 ? deterministicUuid(input.deviceId) : input.deviceId}`;
        }

        const headerKey = c.req.header('x-idempotency-key')?.trim();
        const idemKey = input.idempotencyKey ?? headerKey;
        if (
          idemKey === '' ||
          (idemKey && idemKey.length > 128) ||
          (headerKey && headerKey !== idemKey)
        ) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'slag',
            reason: 'WEIGHBILL_KEY_INVALID',
            message: '上报编号须一致，且长度为 1 至 128 个字符。',
          });
        }
        const digest = createHash('sha256')
          .update(
            JSON.stringify([actorId, { ...input, idempotencyKey: undefined }]),
          )
          .digest('hex');
        const grossMilli = toMilliTons(input.grossTons);
        const tareMilli = toMilliTons(input.tareTons);
        if (grossMilli <= tareMilli) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'slag',
            reason: 'INVALID_WEIGHT',
            message: '地磅采集毛重必须大于皮重。',
          });
        }
        const netMilli = grossMilli - tareMilli;
        const netTonsStr = formatTons(netMilli);
        const dryMilli = calcDryTonsMilli(netTonsStr, input.moisturePct);
        const dryTonsStr = formatTons(dryMilli);
        const now = new Date().toISOString();
        const id = randomUUID();
        const weighbillNo = `WBD-${input.businessDate.replace(/-/g, '')}-${id.slice(0, 6).toUpperCase()}`;

        const replay = await saveWeighbill(
          database,
          {
            id,
            subjectId: input.subjectId,
            unitId: null,
            weighbillNo,
            businessDate: input.businessDate,
            plateNo: input.plateNo,
            sourceName: input.sourceName,
            skuId: null,
            warehouseId: null,
            grossTons: formatTons(grossMilli),
            tareTons: formatTons(tareMilli),
            netTons: netTonsStr,
            moisturePct: formatScaled(parseScaled(input.moisturePct, 2), 2),
            dryTons: dryTonsStr,
            settlementMode: input.settlementMode,

            stockDocumentId: null,
            status: 'recorded',
            sourceChannel: 'device',
            deviceId: input.deviceId,
            idempotencyKey: idemKey || null,
            capturePhotoUrl: input.capturePhotoUrl ?? null,
            rawPayload: input.rawPayload ?? null,
            notes: input.notes ?? `地磅网关 ${input.deviceId} 自动直采`,
            createdBy: actorId,
            createdAt: now,
            updatedAt: now,
          },
          deviceTokenOk ? input.unitPrice : 0,
          input.autoSettlement,
          digest,
        );
        // Stock drafts require an active person. The device commits intake,
        // pricing and audit together, then an operator uses /inbound.
        const saved =
          replay ??
          (await database
            .repository('prdSlagWeighbills')
            .findOne({ filter: { id } }));
        const data =
          saved &&
          !deviceTokenOk &&
          !(await permits(c, 'settings', 'finance', 'read'))
            ? redactWeighbillCommercialFields(saved)
            : saved;
        return replay
          ? c.json({ data, idempotentReplay: true }, 200)
          : c.json({ data }, 201);
      },
    );

    // 2c. Bulk import weighbills (CSV/Excel onboarding with row-level validation)
    slagRouter.post(
      '/weighbills/import',
      describeRoute({
        summary: 'Bulk import raw slag weighbills with per-row validation',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', weighbillImportBody),
      async (c) => {
        const canWrite =
          (await permits(c, 'settings', 'production', 'manage')) ||
          (await permits(c, 'settings', 'production', 'report'));
        if (!canWrite) throw denied('slag', '缺少原渣过磅批量导入权限。');
        const input = c.req.valid('json');
        await resolveScopedSubject(c, input.subjectId, ['production'], true);

        const canViewPrice = await permits(c, 'settings', 'finance', 'read');
        const user = actor(c);
        const now = new Date().toISOString();
        let imported = 0;
        const rowErrors: { row: number; message: string }[] = [];

        for (let idx = 0; idx < input.rows.length; idx++) {
          const r = input.rows[idx];
          const rowNo = idx + 1;
          try {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(r.businessDate)) {
              throw new Error(
                `业务日期格式错误（需 YYYY-MM-DD）：${r.businessDate}`,
              );
            }
            await assertPeriodOpen(database, input.subjectId, r.businessDate);
            if (!Number.isFinite(r.grossTons) || !Number.isFinite(r.tareTons)) {
              throw new Error('毛重/皮重必须为数字');
            }
            if (r.grossTons <= r.tareTons || r.tareTons < 0) {
              throw new Error('毛重必须大于皮重且皮重不能为负');
            }
            if (r.moisturePct < 0 || r.moisturePct > 80) {
              throw new Error('含水率必须在 0~80% 之间');
            }
            if (canViewPrice && r.unitPrice < 0) {
              throw new Error('单价不能为负');
            }

            const grossMilli = toMilliTons(r.grossTons);
            const tareMilli = toMilliTons(r.tareTons);
            const netMilli = grossMilli - tareMilli;
            const netTonsStr = formatTons(netMilli);
            const dryMilli = calcDryTonsMilli(netTonsStr, r.moisturePct);
            const dryTonsStr = formatTons(dryMilli);
            const id = randomUUID();
            const weighbillNo = `WB-${r.businessDate.replace(/-/g, '')}-${id.slice(0, 6).toUpperCase()}`;

            await saveWeighbill(
              database,
              {
                id,
                subjectId: input.subjectId,
                unitId: null,
                weighbillNo,
                businessDate: r.businessDate,
                plateNo: r.plateNo,
                sourceName: r.sourceName,
                skuId: input.skuId ?? null,
                warehouseId: input.warehouseId ?? null,
                grossTons: formatTons(grossMilli),
                tareTons: formatTons(tareMilli),
                netTons: netTonsStr,
                moisturePct: formatScaled(parseScaled(r.moisturePct, 2), 2),
                dryTons: dryTonsStr,
                settlementMode: r.settlementMode,

                stockDocumentId: null,
                status: 'recorded',
                sourceChannel: 'import',
                notes: r.notes ?? '批量导入',
                createdBy: user.id,
                createdAt: now,
                updatedAt: now,
              },
              canViewPrice ? r.unitPrice : 0,
              r.autoSettlement,
            );
            const createdRow = await database
              .repository('prdSlagWeighbills')
              .findOne({ filter: { id } });
            if (createdRow) {
              await tryAutoWeighbillInbound(createdRow, user);
            }
            imported += 1;
          } catch (err) {
            rowErrors.push({
              row: rowNo,
              message: err instanceof Error ? err.message : String(err),
            });
          }
        }

        if (imported > 0) {
          await recordFinanceAudit(database, {
            subjectId: input.subjectId,
            entityType: 'weighbill',
            entityId: randomUUID(),
            action: 'import',
            actorId: user.id,
            after: { imported, failed: rowErrors.length },
          });
        }

        return c.json({
          data: {
            imported,
            failed: rowErrors.length,
            errors: rowErrors,
          },
        });
      },
    );

    // 3. Generate warehouse inbound draft for raw slag weighbill
    // Allows warehouse operator (explicit warehouse perms) OR own-company production/weigher (draft-only bridge)
    slagRouter.post(
      '/weighbills/:id/inbound',
      describeRoute({
        summary: 'Generate warehouse inbound draft for a raw slag weighbill',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('param', idParams),
      async (c) => {
        const { id } = c.req.valid('param');
        const wb = (await database
          .repository('prdSlagWeighbills')
          .findOne({ filter: { id } })) as Row | null;
        if (!wb) {
          throw new ApiError({
            status: 'NOT_FOUND',
            domain: 'slag',
            reason: 'WEIGHBILL_NOT_FOUND',
            message: '磅单不存在。',
          });
        }
        const subjectId = text(wb.subjectId);
        const [create, receipt, prodManage, prodReport] = await Promise.all([
          c.get('authz').authorize({
            resource: { type: 'composite', id: 'warehouse.documents' },
            action: 'create',
          }),
          c.get('authz').authorize({
            resource: { type: 'composite', id: 'warehouse.documents' },
            action: 'productionReceipt',
          }),
          permits(c, 'settings', 'production', 'manage'),
          permits(c, 'settings', 'production', 'report'),
        ]);
        const hasExplicitWarehouse =
          create.effect !== 'deny' &&
          receipt.effect !== 'deny' &&
          Boolean(create.conditions?.database) &&
          Boolean(receipt.conditions?.database);
        if (!hasExplicitWarehouse && !prodManage && !prodReport) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'slag',
            reason: 'WAREHOUSE_PERMISSION_REQUIRED',
            message: '缺少生成原渣入库草稿的权限。',
          });
        }
        await resolveScopedSubject(c, subjectId, ['production'], true);
        const canReadPrices = await permits(c, 'settings', 'finance', 'read');
        await assertPeriodOpen(database, subjectId, text(wb.businessDate));
        if (text(wb.status) === 'void') {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'slag',
            reason: 'WEIGHBILL_VOID',
            message: '已作废的过磅单不可生成入库草稿。',
          });
        }
        const previousDocId = text(wb.stockDocumentId);
        if (previousDocId) {
          const existingDoc = (await database
            .repository('stockDocuments')
            .findOne({ filter: { id: previousDocId } })) as Row | null;
          const existingStatus = text(existingDoc?.status);
          const isStale =
            !existingDoc ||
            existingStatus === 'cancelled' ||
            (existingStatus === 'posted' &&
              (await isStockDocumentReversed(previousDocId)));
          if (!isStale) {
            return c.json({
              data: canReadPrices ? wb : redactWeighbillCommercialFields(wb),
            });
          }
        }
        let warehouseId = text(wb.warehouseId);
        let skuId = text(wb.skuId);
        if (!skuId) {
          for (const candidateCode of ['SLAG-RAW', 'SLAG01']) {
            const sku = (await database
              .repository('materialSkus')
              .findOne({ filter: { code: candidateCode } })) as Row | null;
            if (sku?.id) {
              skuId = text(sku.id);
              break;
            }
          }
        }
        if (!warehouseId && wb.sourceChannel === 'device') {
          const configs = await database
            .repository('prdUnitMaterials')
            .findMany({
              filter: { subjectId, skuId, status: 'active', role: 'feedstock' },
            });
          const targets = new Set(
            configs
              .map((entry) => text(entry.defaultWarehouseId))
              .filter(Boolean),
          );
          if (targets.size === 1) warehouseId = [...targets][0];
        }
        if (!warehouseId) {
          const warehouses = await database.repository('warehouses').findMany({
            filter: { subjectId, status: 'active' },
            limit: 2,
          });
          if (wb.sourceChannel === 'device' && warehouses.length > 1)
            throw new ApiError({
              status: 'ABORTED',
              domain: 'slag',
              reason: 'WEIGHBILL_WAREHOUSE_AMBIGUOUS',
              message:
                '请在生产配置中确认原渣物料的唯一默认仓库后再生成入库草稿。',
            });
          warehouseId = text(warehouses[0]?.id);
        }
        const sku = skuId
          ? ((await database
              .repository('materialSkus')
              .findOne({ filter: { id: skuId } })) as Row | null)
          : null;
        if (!warehouseId || !sku?.id || !sku.baseUnitId) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'slag',
            reason: 'WAREHOUSE_OR_SKU_MISSING',
            message: '请先在磅单指定目标原料仓库及炉渣物料 SKU。',
          });
        }
        const access: WarehouseAccess = hasExplicitWarehouse
          ? {
              policies: create.conditions!.database!,
              types: { productionReceipt: receipt.conditions!.database! },
            }
          : await companyScopedWarehouseDraftAccess(
              database,
              subjectId,
              'productionReceipt',
            );
        await warehouse.save(
          undefined,
          warehouseCreate.parse({
            requestKey: deterministicUuid(
              previousDocId
                ? `slag-weighbill-inbound:${id}:after:${previousDocId}`
                : `slag-weighbill-inbound:${id}`,
            ),
            content: {
              kind: 'productionReceipt',
              subjectId,
              warehouseId,
              occurredOn: text(wb.businessDate),
              reason: `原渣过磅入厂 ${text(wb.weighbillNo)}`,
              notes: `来源：${text(wb.sourceName)} / 车牌：${text(wb.plateNo)} / 含水率：${text(wb.moisturePct)}%`,
              productionEvidence: {
                reference: text(wb.weighbillNo),
                title: `原渣过磅 ${text(wb.weighbillNo)} (${text(wb.plateNo)})`,
                description: `由原渣过磅单自动生成，净重 ${text(wb.netTons)} 吨（折干 ${text(wb.dryTons)} 吨），免二次审批，待仓库核对过账。`,
                occurredOn: text(wb.businessDate),
              },
              lines: [
                {
                  id: deterministicUuid(
                    `slag-weighbill-line:${id}:${previousDocId}`,
                  ),
                  selection: {
                    kind: 'known' as const,
                    subjectId,
                    skuId: text(sku.id),
                    quantity: text(wb.netTons),
                    unitId: text(sku.baseUnitId),
                  },
                  quality: 'qualified' as const,
                  notes: '',
                },
              ],
            },
          }),
          actor(c),
          access,
          undefined,
          async (tx, stockDocumentId) => {
            await lockSlagPeriod(tx, subjectId, text(wb.businessDate));
            const repo = tx.repository('prdSlagWeighbills');
            const current = await repo.findOne({ filter: { id, subjectId } });
            if (
              current?.status !== 'recorded' ||
              text(current.stockDocumentId) !== previousDocId
            )
              throw new ApiError({
                status: 'ABORTED',
                domain: 'slag',
                reason: 'WEIGHBILL_CHANGED',
                message: '磅单已变更，请刷新后核对关联入库单。',
              });
            await repo.updateOne({
              filter: { id },
              values: {
                stockDocumentId,
                warehouseId,
                skuId,
                updatedAt: new Date().toISOString(),
              },
            });
          },
        );
        const updated = await database
          .repository('prdSlagWeighbills')
          .findOne({ filter: { id } });
        return c.json({
          data:
            updated && !canReadPrices
              ? redactWeighbillCommercialFields(updated)
              : updated,
        });
      },
    );

    // 4. Generate feedstock/auxiliary consumption outbound draft from confirmed shift report
    slagRouter.post(
      '/shift-reports/:id/consume-outbound',
      describeRoute({
        summary:
          'Generate consumption outbound draft for shift report feedstock & auxiliaries',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('param', idParams),
      apiValidator('json', consumeOutboundBody),
      async (c) => {
        const { id } = c.req.valid('param');
        const body = c.req.valid('json');
        const report = (await database
          .repository('prdShiftReports')
          .findOne({ filter: { id } })) as Row | null;
        if (!report || text(report.status) !== 'confirmed') {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'slag',
            reason: 'REPORT_NOT_CONFIRMED',
            message: '仅已确认的班报可生成原料/辅料消耗出库草稿。',
          });
        }
        const subjectId = text(report.subjectId);
        const [create, outbound, prodManage] = await Promise.all([
          c.get('authz').authorize({
            resource: { type: 'composite', id: 'warehouse.documents' },
            action: 'create',
          }),
          c.get('authz').authorize({
            resource: { type: 'composite', id: 'warehouse.documents' },
            action: 'productionIssue',
          }),
          permits(c, 'settings', 'production', 'manage'),
        ]);
        const hasExplicitWarehouse =
          create.effect !== 'deny' &&
          outbound.effect !== 'deny' &&
          Boolean(create.conditions?.database) &&
          Boolean(outbound.conditions?.database);
        if (!hasExplicitWarehouse && !prodManage) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'slag',
            reason: 'WAREHOUSE_PERMISSION_REQUIRED',
            message: '缺少生成生产消耗出库草稿的权限。',
          });
        }
        if (!hasExplicitWarehouse) {
          await resolveScopedSubject(c, subjectId, ['production'], true);
        }
        await assertPeriodOpen(database, subjectId, text(report.reportDate));
        const explicitAccess: WarehouseAccess | null = hasExplicitWarehouse
          ? {
              policies: create.conditions!.database!,
              types: { productionIssue: outbound.conditions!.database! },
            }
          : null;
        const result = await syncShiftReportConsumeOutbounds({
          database,
          warehouse,
          actor: { type: 'user', id: actor(c).id },
          reportId: id,
          warehouseId: body.warehouseId,
          explicitAccess,
          allowEmpty: false,
        });
        return c.json({ data: result });
      },
    );

    // 5a. Finance company selector (dedicated to Finance — no longer hijacks operations/companies!)
    finRouter.get(
      '/companies',
      describeRoute({
        summary: 'List companies accessible to Finance',
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        const canRead =
          (await permits(c, 'settings', 'finance', 'read')) ||
          (await permits(c, 'settings', 'operations', 'read'));
        if (!canRead) throw denied('finance');
        const items = await listPermittedCompanies(c, [
          'finance',
          'operations',
        ]);
        return c.json({
          data: items,
          meta: { total: items.length, page: 1, pageSize: items.length || 1 },
        });
      },
    );

    // 5b. Finance Summary & Slag Unit-Ton Cost / Margin Analytics (SQL aggregation — zero 500/5000 silent truncation)
    finRouter.get(
      '/summary',
      describeRoute({
        summary:
          'Get real finance summary and slag unit-ton cost/margin analytics via SQL aggregation',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', summaryQuery),
      async (c) => {
        const canRead =
          (await permits(c, 'settings', 'finance', 'read')) ||
          (await permits(c, 'settings', 'operations', 'read'));
        if (!canRead) throw denied('finance');
        const query = c.req.valid('query');
        const scopedSubjectId = await resolveScopedSubject(
          c,
          query.subjectId,
          ['finance', 'operations'],
          false,
        );
        const summary = await computeFinanceSummarySql(database, {
          subjectId: scopedSubjectId,
          dateFrom: query.dateFrom,
          dateTo: query.dateTo,
        });
        const pendingPricing = await database
          .repository('prdSlagWeighbills')
          .count({
            filter: {
              ...(scopedSubjectId ? { subjectId: scopedSubjectId } : {}),
              status: 'recorded',
              pricingState: 'pending',
            },
          });
        return c.json({ data: { ...summary, pendingPricing } });
      },
    );

    finRouter.get(
      '/purchaseReturns',
      describeRoute({
        summary:
          'Reconcile posted supplier returns with source receipts and outstanding payables',
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c, next) => {
        if (!(await permits(c, 'settings', 'finance', 'read')))
          throw denied('finance');
        return next();
      },
      apiValidator('query', syncPoBody),
      async (c) => {
        const { subjectId } = c.req.valid('query');
        await resolveScopedSubject(c, subjectId, ['finance'], false);
        return c.json({
          data: { items: await purchaseReturns(database, subjectId) },
        });
      },
    );

    finRouter.post(
      '/purchaseReturns',
      describeRoute({
        summary: 'Apply a documented supplier refund, reduction or credit once',
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c, next) => {
        if (!(await permits(c, 'settings', 'finance', 'manage')))
          throw denied('finance');
        return next();
      },
      apiValidator('json', purchaseReturnBody),
      async (c) => {
        const input = c.req.valid('json');
        await resolveScopedSubject(c, input.subjectId, ['finance'], true);
        const data = await settlePurchaseReturn(
          database,
          input,
          actor(c).id,
          businessDate(timeZone),
        );
        return c.json({ data });
      },
    );

    // 6. Payables & Disposal Fee Settlement Ledger (strictly company-scoped, paginated, filterable)
    finRouter.get(
      '/payables',
      describeRoute({
        summary: 'List finance payables and disposal fee settlement entries',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', payableListQuery),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'read'))) {
          throw denied('finance');
        }
        const query = c.req.valid('query');
        const scopedSubjectId = await resolveScopedSubject(
          c,
          query.subjectId,
          ['finance'],
          false,
        );
        const filter: Record<string, unknown> = {};
        if (scopedSubjectId) filter.subjectId = scopedSubjectId;
        if (query.direction) filter.direction = query.direction;

        const allRows = (await readNetPayables(database, filter))
          .filter((row) => {
            if (query.status && row.status !== query.status) return false;
            const bDate = text(row.businessDate);
            if (query.dateFrom && bDate < query.dateFrom) return false;
            if (query.dateTo && bDate > query.dateTo) return false;
            if (query.q) {
              const needle = query.q.toLowerCase();
              const hay =
                `${text(row.payableNo)} ${text(row.counterpartyName)} ${text(row.invoiceNo)} ${text(row.notes)}`.toLowerCase();
              if (!hay.includes(needle)) return false;
            }
            return true;
          })
          .sort((a, b) => {
            const d = text(b.businessDate).localeCompare(text(a.businessDate));
            return d !== 0
              ? d
              : text(b.createdAt).localeCompare(text(a.createdAt));
          });

        const total = allRows.length;
        const start = (query.page - 1) * query.pageSize;
        const items = allRows.slice(start, start + query.pageSize);
        return c.json({
          data: { items },
          meta: { total, page: query.page, pageSize: query.pageSize },
        });
      },
    );

    finRouter.post(
      '/payables',
      describeRoute({
        summary: 'Create a payable or disposal fee receivable entry',
        responses: { '201': dataResponse(object), ...errors },
      }),
      apiValidator('json', payableCreate),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'manage'))) {
          throw denied('finance', '缺少财务登记权限。');
        }
        const input = c.req.valid('json');
        await resolveScopedSubject(c, input.subjectId, ['finance'], true);
        await assertPeriodOpen(database, input.subjectId, input.businessDate);

        const now = new Date().toISOString();
        const id = randomUUID();
        const user = actor(c);
        const payableNo = `FIN-${input.businessDate.replace(/-/g, '')}-${id.slice(0, 6).toUpperCase()}`;
        const amountCents = toCents(input.amount);
        const taxRateStr = formatScaled(parseScaled(input.taxRate, 2), 2);
        const taxCents = calcIncludedTaxCents(
          formatMoney(amountCents),
          taxRateStr,
        );

        await database.repository('finPayables').createOne({
          values: {
            id,
            subjectId: input.subjectId,
            payableNo,
            sourceType: input.sourceType,
            sourceId: input.sourceId ?? null,
            counterpartyName: input.counterpartyName,
            direction: input.direction,
            businessDate: input.businessDate,
            dueDate: input.dueDate ?? null,
            amount: formatMoney(amountCents),
            paidAmount: '0.00',
            taxRate: taxRateStr,
            taxAmount: formatMoney(taxCents),
            invoiceNo: input.invoiceNo ?? null,
            status: 'open',
            notes: input.notes ?? null,
            createdBy: user.id,
            createdAt: now,
            updatedAt: now,
          } as never,
        });
        const created = await database
          .repository('finPayables')
          .findOne({ filter: { id } });
        await recordFinanceAudit(database, {
          subjectId: input.subjectId,
          entityType: 'payable',
          entityId: id,
          entityNo: payableNo,
          action: 'create',
          actorId: user.id,
          after: created,
        });
        return c.json({ data: created }, 201);
      },
    );

    // 6b. Bulk import opening payables / receivables (for new project onboarding)
    finRouter.post(
      '/payables/import',
      describeRoute({
        summary:
          'Bulk import opening payables/receivables with row-level validation',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', payableImportBody),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'manage'))) {
          throw denied('finance', '缺少财务批量导入权限。');
        }
        const input = c.req.valid('json');
        await resolveScopedSubject(c, input.subjectId, ['finance'], true);
        const user = actor(c);
        const now = new Date().toISOString();
        let imported = 0;
        const rowErrors: { row: number; message: string }[] = [];

        for (let idx = 0; idx < input.rows.length; idx++) {
          const r = input.rows[idx];
          const rowNo = idx + 1;
          try {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(r.businessDate)) {
              throw new Error(
                `业务日期格式错误（需 YYYY-MM-DD）：${r.businessDate}`,
              );
            }
            if (r.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(r.dueDate)) {
              throw new Error(`到期日格式错误（需 YYYY-MM-DD）：${r.dueDate}`);
            }
            await assertPeriodOpen(database, input.subjectId, r.businessDate);
            if (!Number.isFinite(r.amount) || r.amount <= 0) {
              throw new Error('金额必须大于 0');
            }
            if (r.taxRate < 0 || r.taxRate > 50) {
              throw new Error('税率必须在 0~50% 之间');
            }
            const amountCents = toCents(r.amount);
            const taxRateStr = formatScaled(parseScaled(r.taxRate, 2), 2);
            const taxCents = calcIncludedTaxCents(
              formatMoney(amountCents),
              taxRateStr,
            );
            const id = randomUUID();
            const payableNo = `FIN-${r.businessDate.replace(/-/g, '')}-${id.slice(0, 6).toUpperCase()}`;

            await database.repository('finPayables').createOne({
              values: {
                id,
                subjectId: input.subjectId,
                payableNo,
                sourceType: 'manual',
                sourceId: null,
                counterpartyName: r.counterpartyName,
                direction: r.direction,
                businessDate: r.businessDate,
                dueDate: r.dueDate || null,
                amount: formatMoney(amountCents),
                paidAmount: '0.00',
                taxRate: taxRateStr,
                taxAmount: formatMoney(taxCents),
                invoiceNo: r.invoiceNo || null,
                status: 'open',
                notes: r.notes || '期初/批量导入',
                createdBy: user.id,
                createdAt: now,
                updatedAt: now,
              } as never,
            });
            imported += 1;
          } catch (err) {
            rowErrors.push({
              row: rowNo,
              message: err instanceof Error ? err.message : String(err),
            });
          }
        }

        if (imported > 0) {
          await recordFinanceAudit(database, {
            subjectId: input.subjectId,
            entityType: 'payable',
            entityId: randomUUID(),
            action: 'import',
            actorId: user.id,
            after: { imported, failed: rowErrors.length },
          });
        }
        return c.json({
          data: { imported, failed: rowErrors.length, errors: rowErrors },
        });
      },
    );

    finRouter.post(
      '/payables/sync-po',
      describeRoute({
        summary:
          'Sync approved purchase orders into finance payables ledger (chunked, no truncation)',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', syncPoBody),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'manage'))) {
          throw denied('finance', '缺少财务同步采购应付权限。');
        }
        const { subjectId } = c.req.valid('json');
        await resolveScopedSubject(c, subjectId, ['finance'], true);

        const [pos, existing, partners] = await Promise.all([
          findAllChunked(database, 'purchaseOrders', { subjectId }, 500),
          findAllChunked(
            database,
            'finPayables',
            { subjectId, sourceType: 'purchase_order' },
            500,
          ),
          findAllChunked(database, 'businessPartners', undefined, 500),
        ]);
        const existingSourceIds = new Set(
          existing
            .filter(
              (r) =>
                text(r.status) !== 'void' &&
                text(r.status) !== 'reversed' &&
                !r.reversedFromId,
            )
            .map((r) => text(r.sourceId)),
        );
        const partnerNames = new Map(
          partners.map((p) => [text(p.id), text(p.name)]),
        );
        const now = new Date().toISOString();
        const user = actor(c);
        let created = 0;
        let skippedClosedPeriod = 0;

        for (const po of pos) {
          const poId = text(po.id);
          if (
            !EFFECTIVE_ORDER_STATUSES.has(text(po.status)) ||
            existingSourceIds.has(poId)
          ) {
            continue;
          }
          const bDate = text(po.occurredOn || now.slice(0, 10)).slice(0, 10);
          try {
            await assertPeriodOpen(database, subjectId, bDate);
          } catch {
            skippedClosedPeriod += 1;
            continue;
          }
          const lines = await findAllChunked(database, 'purchaseOrderLines', {
            subjectId,
            orderId: poId,
            status: 'active',
          });
          let lineTotalCents = 0n;
          let receivedTotalCents = 0n;
          let hasReceived = false;
          for (const l of lines) {
            const fulfilled = parseScaled(l.fulfilledQuantity, 6);
            const baseQty = parseScaled(l.baseQuantity, 6);
            const qty = parseScaled(l.quantity, 6);
            const price = parseScaled(l.unitPrice, 6);
            if (baseQty <= 0n || qty <= 0n) continue;
            lineTotalCents += returnValue(qty, baseQty, price, baseQty);
            if (fulfilled > 0n) {
              hasReceived = true;
              // Replacement receipts must not create another payable.
              receivedTotalCents += returnValue(
                qty,
                baseQty,
                price,
                fulfilled > baseQty ? baseQty : fulfilled,
              );
            }
          }
          const poAmountCents = toCents(po.totalAmount);
          const fallbackCents =
            poAmountCents > 0n ? poAmountCents : lineTotalCents;
          const amountCents =
            hasReceived && receivedTotalCents > 0n
              ? receivedTotalCents
              : fallbackCents;
          if (amountCents <= 0n) continue;
          const baseDueRef = text(po.deliveryOn || bDate).slice(0, 10);
          const dueMs = Date.parse(`${baseDueRef}T00:00:00Z`);
          const computedDueDate = Number.isFinite(dueMs)
            ? new Date(dueMs + 30 * 86_400_000).toISOString().slice(0, 10)
            : null;
          const id = randomUUID();
          const snap =
            typeof po.partnerSnapshot === 'string'
              ? (() => {
                  try {
                    return JSON.parse(po.partnerSnapshot) as Row;
                  } catch {
                    return null;
                  }
                })()
              : (po.partnerSnapshot as Row | null);
          const counterpartyName =
            partnerNames.get(text(po.partnerId)) ||
            text(snap?.name) ||
            text(po.code);
          const inserted = await database.transaction(async (tx) => {
            await lockPurchasePayables(tx, subjectId);
            await lockSlagPeriod(tx, subjectId, bDate);
            const alreadySynced = await tx.repository('finPayables').exists({
              filter: (f) =>
                f.and([
                  f.string('subjectId').eq(subjectId),
                  f.string('sourceType').eq('purchase_order'),
                  f.string('sourceId').eq(poId),
                  f.string('reversedFromId').eq(null),
                  f.or(
                    ['open', 'partial', 'paid'].map((s) =>
                      f.string('status').eq(s),
                    ),
                  ),
                ]),
            });
            if (alreadySynced) return false;
            const rawTaxRate = parseScaled(po.taxRate ?? 0, 2);
            const taxRateStr = formatScaled(
              rawTaxRate > 0n && rawTaxRate <= 5000n ? rawTaxRate : 0n,
              2,
            );
            const taxAmountCents = calcIncludedTaxCents(
              formatMoney(amountCents),
              taxRateStr,
            );
            await tx.repository('finPayables').createOne({
              values: {
                id,
                subjectId,
                payableNo: `AP-${bDate.replace(/-/g, '')}-${id.slice(0, 6).toUpperCase()}`,
                sourceType: 'purchase_order',
                sourceId: poId,
                counterpartyName,
                direction: 'payable',
                businessDate: bDate,
                dueDate: computedDueDate,
                amount: formatMoney(amountCents),
                paidAmount: '0.00',
                taxRate: taxRateStr,
                taxAmount: formatMoney(taxAmountCents),
                invoiceNo: null,
                status: 'open',
                notes:
                  hasReceived && receivedTotalCents > 0n
                    ? `三单匹配同步自采购订单 ${text(po.code)}（按实收入库核算）`
                    : `同步自采购订单 ${text(po.code)}`,
                createdBy: user.id,
                createdAt: now,
                updatedAt: now,
              } as never,
            });
            return true;
          });
          if (inserted) created += 1;
        }
        if (created > 0) {
          await recordFinanceAudit(database, {
            subjectId,
            entityType: 'payable',
            entityId: randomUUID(),
            action: 'sync_po',
            actorId: user.id,
            after: { created, skippedClosedPeriod },
          });
        }
        return c.json({ data: { created, skippedClosedPeriod } });
      },
    );

    finRouter.post(
      '/payables/:id/settle',
      describeRoute({
        summary: 'Record payment or collection settlement on a finance entry',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('param', idParams),
      apiValidator('json', payableSettle),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'manage'))) {
          throw denied('finance', '缺少财务核销权限。');
        }
        const { id } = c.req.valid('param');
        const input = c.req.valid('json');
        const row = (await database
          .repository('finPayables')
          .findOne({ filter: { id } })) as Row | null;
        if (!row) {
          throw new ApiError({
            status: 'NOT_FOUND',
            domain: 'finance',
            reason: 'PAYABLE_NOT_FOUND',
            message: '结算记录不存在。',
          });
        }
        const subjectId = text(row.subjectId);
        await resolveScopedSubject(c, subjectId, ['finance'], true);
        const settledAt =
          input.settledAt ??
          new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
        await assertPeriodOpen(database, subjectId, settledAt);
        const user = actor(c);

        const updated = await database.transaction(async (tx) => {
          await lockPurchasePayables(tx, subjectId);
          await lockSlagPeriod(tx, subjectId, settledAt);
          const fresh = (await tx
            .repository('finPayables')
            .findOne({ filter: { id } })) as Row | null;
          if (!fresh) {
            throw new ApiError({
              status: 'NOT_FOUND',
              domain: 'finance',
              reason: 'PAYABLE_NOT_FOUND',
              message: '结算记录不存在。',
            });
          }
          if (
            input.expectedPaidAmount !== undefined &&
            toCents(input.expectedPaidAmount) !== toCents(fresh.paidAmount)
          ) {
            throw new ApiError({
              status: 'ABORTED',
              domain: 'finance',
              reason: 'PAYABLE_CHANGED',
              message: '已核销金额发生变化，请核对最新余额和银行流水。',
            });
          }
          const st = text(fresh.status);
          if (st === 'paid' || st === 'void' || st === 'reversed') {
            throw new ApiError({
              status: 'INVALID_ARGUMENT',
              domain: 'finance',
              reason: 'PAYABLE_ALREADY_CLOSED',
              message: '该结算记录已结清、已红冲或已作废，不可重复核销。',
            });
          }
          // Older clients omit the balance. On disposal fees this can safely
          // mean only the first collection. Free-text notes cannot distinguish
          // a retry from a second instalment.
          if (
            fresh.sourceType === 'slag_weighbill' &&
            fresh.direction === 'receivable' &&
            input.expectedPaidAmount === undefined &&
            toCents(fresh.paidAmount) > 0n
          ) {
            throw new ApiError({
              status: 'ABORTED',
              domain: 'finance',
              reason: 'PAYABLE_CHANGED',
              message:
                '该处置费已有核销记录。请使用新版页面核对已核销金额和银行流水，再登记后续收款。',
            });
          }
          const credits = await targetCredits(tx, subjectId, id);
          if (
            fresh.sourceType === 'purchase_order' &&
            (await purchaseReturns(tx, subjectId)).some(
              (r) =>
                r.orderId === fresh.sourceId &&
                (toCents(r.reduce) > 0n ||
                  (r.issue && r.issue !== 'replacement')),
            )
          ) {
            throw new ApiError({
              status: 'ABORTED',
              domain: 'finance',
              reason: 'RETURN_REVIEW_REQUIRED',
              message:
                'Reconcile the supplier return before paying this order.',
            });
          }
          const totalCents = toCents(netPayables([fresh], credits)[0].amount);
          const paidCents = toCents(fresh.paidAmount);
          const deltaCents = toCents(input.amount);
          const remainingCents = totalCents - paidCents;
          if (deltaCents > remainingCents) {
            throw new ApiError({
              status: 'INVALID_ARGUMENT',
              domain: 'finance',
              reason: 'SETTLEMENT_EXCEEDS_REMAINING',
              message: `本次核销金额 ¥${formatMoney(deltaCents)} 超出剩余未结金额 ¥${formatMoney(remainingCents)}。`,
            });
          }
          const nextPaidCents = paidCents + deltaCents;
          const nextStatus =
            nextPaidCents >= toCents(fresh.amount) ? 'paid' : 'partial';
          const settleNote = input.notes
            ? `${settledAt} 核销：${input.notes}`
            : input.settledAt
              ? `${settledAt} 核销 ¥${formatMoney(deltaCents)}`
              : '';
          await tx.repository('finPayables').updateOne({
            filter: { id },
            values: {
              paidAmount: formatMoney(nextPaidCents),
              invoiceNo: input.invoiceNo ?? fresh.invoiceNo ?? null,
              status: nextStatus,
              notes: settleNote
                ? [text(fresh.notes), settleNote].filter(Boolean).join('；')
                : fresh.notes,
              updatedAt: new Date().toISOString(),
            } as never,
          });
          const saved = await tx
            .repository('finPayables')
            .findOne({ filter: { id } });
          return saved && netPayables([saved], credits)[0];
        });
        await recordFinanceAudit(database, {
          subjectId,
          entityType: 'payable',
          entityId: id,
          entityNo: text(row.payableNo),
          action: 'settle',
          actorId: user.id,
          reason: input.notes ?? `核销日期 ${settledAt}`,
          before: row,
          after: updated,
        });
        return c.json({ data: updated });
      },
    );

    // 6c. Red-flush / Void a finance payable (ERP accounting rule: never physically delete!)
    finRouter.post(
      '/payables/:id/reverse',
      describeRoute({
        summary:
          'Void an unsettled entry or generate a paired negative red-flush entry for a settled entry',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('param', idParams),
      apiValidator('json', payableReverseBody),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'manage'))) {
          throw denied('finance', '缺少财务红冲/作废权限。');
        }
        const { id } = c.req.valid('param');
        const { reason, reversalDate } = c.req.valid('json');
        const row = (await database
          .repository('finPayables')
          .findOne({ filter: { id } })) as Row | null;
        if (!row) {
          throw new ApiError({
            status: 'NOT_FOUND',
            domain: 'finance',
            reason: 'PAYABLE_NOT_FOUND',
            message: '结算记录不存在。',
          });
        }
        const subjectId = text(row.subjectId);
        await resolveScopedSubject(c, subjectId, ['finance'], true);
        const st = text(row.status);
        if (st === 'void' || st === 'reversed') {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'finance',
            reason: 'PAYABLE_ALREADY_REVERSED',
            message: '该单据已作废或已红冲，不可重复操作。',
          });
        }
        if (row.reversedFromId) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'finance',
            reason: 'CANNOT_REVERSE_REVERSAL',
            message: '红冲凭证本身不可再次红冲。',
          });
        }

        const now = new Date().toISOString();
        const user = actor(c);
        const paidCents = toCents(row.paidAmount);
        const origAmountCents = toCents(row.amount);

        // Unsettled entry in open period -> mark void directly
        if (paidCents === 0n) {
          await assertPeriodOpen(database, subjectId, text(row.businessDate));
          await database.transaction(async (tx) => {
            await checkReversible(tx, row);
            await lockSlagPeriod(tx, subjectId, text(row.businessDate));
            await tx.repository('finPayables').updateOne({
              filter: { id },
              values: {
                status: 'void',
                voidReason: reason,
                voidedBy: user.id,
                voidedAt: now,
                updatedAt: now,
              } as never,
            });
          });
          const updated = await database
            .repository('finPayables')
            .findOne({ filter: { id } });
          await recordFinanceAudit(database, {
            subjectId,
            entityType: 'payable',
            entityId: id,
            entityNo: text(row.payableNo),
            action: 'void',
            actorId: user.id,
            reason,
            before: row,
            after: updated,
          });
          return c.json({ data: { original: updated, reversal: null } });
        }

        // Settled entry -> enforce four-eyes SoD, then create paired negative red-flush voucher in an open period
        const [canFinApprove, userIsRoot] = await Promise.all([
          permits(c, 'settings', 'finance', 'approve'),
          isSuperAdmin(database, { type: 'user', id: user.id }),
        ]);
        assertFinanceFourEyes({
          actorId: user.id,
          originActorId: text(row.createdBy),
          isSuperAdmin: userIsRoot,
          canApprove: canFinApprove,
          actionLabel: '已核销财务单据红冲',
        });
        const revDate = reversalDate ?? now.slice(0, 10);
        await assertPeriodOpen(database, subjectId, revDate);
        const revId = randomUUID();
        const revNo = `REV-${revDate.replace(/-/g, '')}-${revId.slice(0, 6).toUpperCase()}`;
        const taxCents = toCents(row.taxAmount);

        const { origUpdated, revCreated } = await database.transaction(
          async (tx) => {
            await checkReversible(tx, row);
            await lockSlagPeriod(tx, subjectId, revDate);
            await tx.repository('finPayables').updateOne({
              filter: { id },
              values: {
                status: 'reversed',
                voidReason: reason,
                voidedBy: user.id,
                voidedAt: now,
                updatedAt: now,
              } as never,
            });

            await tx.repository('finPayables').createOne({
              values: {
                id: revId,
                subjectId,
                payableNo: revNo,
                sourceType: text(row.sourceType) || 'manual',
                sourceId: row.sourceId ?? null,
                reversedFromId: id,
                counterpartyName: text(row.counterpartyName),
                direction: text(row.direction) || 'payable',
                businessDate: revDate,
                dueDate: null,
                amount: formatMoney(-origAmountCents),
                paidAmount: formatMoney(-paidCents),
                taxRate: text(row.taxRate || '0.00'),
                taxAmount: formatMoney(-taxCents),
                invoiceNo: row.invoiceNo ?? null,
                status: 'paid',
                notes: `红冲原单 ${text(row.payableNo)}：${reason}`,
                createdBy: user.id,
                createdAt: now,
                updatedAt: now,
              } as never,
            });

            const originalRow = await tx
              .repository('finPayables')
              .findOne({ filter: { id } });
            const reversalRow = await tx
              .repository('finPayables')
              .findOne({ filter: { id: revId } });
            return { origUpdated: originalRow, revCreated: reversalRow };
          },
        );

        await recordFinanceAudit(database, {
          subjectId,
          entityType: 'payable',
          entityId: id,
          entityNo: text(row.payableNo),
          action: 'reverse',
          actorId: user.id,
          reason,
          before: row,
          after: { original: origUpdated, reversal: revCreated },
        });
        void dispatchImNotification(
          {
            subjectId,
            title: '财务已核销单据红冲预警',
            severity: 'warning',
            category: 'finance_reversal',
            summary: `结算单 ${text(row.payableNo)}（往来：${text(row.counterpartyName)}）已生成负数红冲凭证 ${revNo}`,
            details: {
              红冲金额: `¥-${formatMoney(origAmountCents)}`,
              原因: reason,
            },
          },
          undefined,
          database,
        );
        return c.json({
          data: { original: origUpdated, reversal: revCreated },
        });
      },
    );

    // 7. Accounting Period Monthly Close / Reopen Lock Management
    finRouter.get(
      '/periods',
      describeRoute({
        summary: 'List monthly accounting period locks',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', subjectQuery),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'read'))) {
          throw denied('finance');
        }
        const scopedSubjectId = await resolveScopedSubject(
          c,
          c.req.valid('query').subjectId,
          ['finance'],
          false,
        );
        const rows = (
          await findAllChunked(
            database,
            'finPeriods',
            scopedSubjectId ? { subjectId: scopedSubjectId } : undefined,
            200,
          )
        ).sort((a, b) => text(b.period).localeCompare(text(a.period)));
        return c.json({ data: { items: rows } });
      },
    );

    finRouter.post(
      '/periods/close',
      describeRoute({
        summary: 'Close and lock a monthly accounting period',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', periodActionBody),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'manage'))) {
          throw denied('finance', '缺少月结锁账权限。');
        }
        const input = c.req.valid('json');
        await resolveScopedSubject(c, input.subjectId, ['finance'], true);
        const now = new Date().toISOString();
        const user = actor(c);
        const updated = await database.transaction(async (tx) => {
          await lockSlagPeriod(tx, input.subjectId, input.period);
          await ensurePriced(tx, input.subjectId, input.period);
          await ensureProductionPosted(
            tx,
            input.subjectId,
            voucherMonthEnd(input.period),
          );
          const existing = (await tx.repository('finPeriods').findOne({
            filter: { subjectId: input.subjectId, period: input.period },
          })) as Row | null;

          let id: string;
          if (existing) {
            id = text(existing.id);
            await tx.repository('finPeriods').updateOne({
              filter: { id },
              values: {
                status: 'closed',
                closedBy: user.id,
                closedAt: now,
                reason: input.reason ?? '月度结账锁定',
                updatedAt: now,
              } as never,
            });
          } else {
            id = randomUUID();
            await tx.repository('finPeriods').createOne({
              values: {
                id,
                subjectId: input.subjectId,
                period: input.period,
                status: 'closed',
                closedBy: user.id,
                closedAt: now,
                reopenedBy: null,
                reopenedAt: null,
                reason: input.reason ?? '月度结账锁定',
                createdAt: now,
                updatedAt: now,
              } as never,
            });
          }
          const updated = await tx
            .repository('finPeriods')
            .findOne({ filter: { id } });
          await recordFinanceAudit(tx, {
            subjectId: input.subjectId,
            entityType: 'period',
            entityId: id,
            entityNo: input.period,
            action: 'close_period',
            actorId: user.id,
            reason: input.reason ?? '月度结账锁定',
            before: existing,
            after: updated,
          });
          return updated;
        });
        void dispatchImNotification(
          {
            subjectId: input.subjectId,
            title: `会计期间 ${input.period} 已月结锁账`,
            severity: 'info',
            category: 'period_lock',
            summary: `期间 ${input.period} 已锁定，禁止新增或篡改该月过磅/班报/财务单据`,
            details: { 说明: input.reason ?? '月度结账锁定' },
          },
          undefined,
          database,
        );
        return c.json({ data: updated });
      },
    );

    finRouter.post(
      '/periods/reopen-request',
      describeRoute({
        summary:
          'Submit a monthly period reopen request into the configurable multi-stage approval flow',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', periodActionBody),
      async (c) => {
        const [canManageFin, canApproveFin] = await Promise.all([
          permits(c, 'settings', 'finance', 'manage'),
          permits(c, 'settings', 'finance', 'approve'),
        ]);
        if (!canManageFin && !canApproveFin) {
          throw denied('finance', '缺少申请反结账权限。');
        }
        const input = c.req.valid('json');
        const reason = (input.reason ?? '').trim();
        if (reason.length < 2) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'finance',
            reason: 'REOPEN_REASON_REQUIRED',
            message: '申请反结账必须填写原因，以便审批与留痕审计。',
          });
        }
        await resolveScopedSubject(c, input.subjectId, ['finance'], true);
        const existing = (await database.repository('finPeriods').findOne({
          filter: { subjectId: input.subjectId, period: input.period },
        })) as Row | null;
        if (!existing || text(existing.status) === 'open') {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'finance',
            reason: 'PERIOD_NOT_CLOSED',
            message: `会计期间 ${input.period} 当前未锁账，无需反结账。`,
          });
        }
        if (text(existing.status) === 'reopen_pending') {
          throw new ApiError({
            status: 'ABORTED',
            domain: 'finance',
            reason: 'REOPEN_ALREADY_PENDING',
            message: `会计期间 ${input.period} 已有在途反结账审批，请前往待办审批中心处理。`,
          });
        }
        const now = new Date().toISOString();
        const user = actor(c);
        const authUser = c.get('auth')?.user;
        const actorName =
          text(authUser?.name) || text(authUser?.email) || user.id;
        const id = text(existing.id);

        const inAppStore = app.container.has(inAppNotificationStoreToken)
          ? app.container.resolve(inAppNotificationStoreToken)
          : undefined;
        const submitted = await database.transaction(async (tx) => {
          const claimed = await tx.repository('finPeriods').updateOne({
            filter: { id, status: 'closed' },
            values: { status: 'reopen_pending', reason, updatedAt: now },
          });
          if (!claimed.record) {
            throw new ApiError({
              status: 'ABORTED',
              domain: 'finance',
              reason: 'REOPEN_ALREADY_PENDING',
              message: '期间状态已变更，请刷新后核对已有审批。',
            });
          }
          const result = await onApprovalSubmitted(
            database,
            {
              domain: 'period_reopen',
              entityId: id,
              subjectId: input.subjectId,
              code: input.period,
              title: `${input.period} 会计期间反结账：${reason}`,
              initiatorUserId: user.id,
              initiatorName: actorName,
              detailUrl: `/functions/finance?subjectId=${encodeURIComponent(input.subjectId)}`,
              inAppStore,
            },
            tx,
          );
          if (!result.instanceId || !result.approverIds.length) {
            throw new ApiError({
              status: 'ABORTED',
              domain: 'finance',
              reason: 'REOPEN_SUBMISSION_FAILED',
              message:
                '未能创建反结账审批，期间仍已锁账。请核对审批人及审批规则后重试。',
            });
          }
          await recordFinanceAudit(
            tx,
            {
              subjectId: input.subjectId,
              entityType: 'period',
              entityId: id,
              entityNo: input.period,
              action: 'request_reopen',
              actorId: user.id,
              reason,
              before: existing,
              after: claimed.record,
            },
            true,
          );
          return result;
        });
        void dispatchImNotification(
          {
            subjectId: input.subjectId,
            title: `会计期间 ${input.period} 反结账申请已提交审批`,
            severity: 'info',
            category: 'period_lock',
            actorName,
            summary: `${actorName} 申请解锁会计期间 ${input.period}，审批终审通过前期间仍保持锁账。`,
            details: { 申请原因: reason },
          },
          undefined,
          database,
        );
        return c.json({
          data: {
            id,
            subjectId: input.subjectId,
            period: input.period,
            status: 'reopen_pending',
            reason,
            instanceId: submitted.instanceId,
            approverCount: submitted.approverIds.length,
          },
        });
      },
    );

    finRouter.post(
      '/periods/:id/reopen-decision',
      describeRoute({
        summary:
          'Approve or reject a pending monthly period reopen request (supports multi-stage routing)',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('param', idParams),
      apiValidator('json', periodReopenDecisionBody),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'approve'))) {
          throw denied('finance', '缺少反结账审批权限。');
        }
        const { id } = c.req.valid('param');
        const input = c.req.valid('json');
        const existing = (await database
          .repository('finPeriods')
          .findOne({ filter: { id } })) as Row | null;
        if (!existing) {
          throw new ApiError({
            status: 'NOT_FOUND',
            domain: 'finance',
            reason: 'PERIOD_NOT_FOUND',
            message: '目标会计期间记录不存在。',
          });
        }
        const subjectId = text(existing.subjectId);
        const principal = principalOf(c);
        const [userIsRoot, canReadAllFin] = await Promise.all([
          isSuperAdmin(database, principal),
          permits(c, 'settings', 'finance', 'readAll'),
        ]);
        if (!userIsRoot && !canReadAllFin) {
          const ownCompany = await currentCompanyForUser(
            database,
            timeZone,
            principal,
          );
          if (!ownCompany || ownCompany !== subjectId) {
            throw denied(
              'finance',
              '无权审批其他项目公司的会计期间反结账申请。',
            );
          }
        }
        if (text(existing.status) !== 'reopen_pending') {
          throw new ApiError({
            status: 'ABORTED',
            domain: 'finance',
            reason: 'PERIOD_NOT_PENDING_REOPEN',
            message: `会计期间 ${text(existing.period)} 当前不处于待反结账审批状态。`,
          });
        }

        const user = actor(c);
        const authUser = c.get('auth')?.user;
        const actorName =
          text(authUser?.name) || text(authUser?.email) || user.id;
        const period = text(existing.period);
        const inAppStore = app.container.has(inAppNotificationStoreToken)
          ? app.container.resolve(inAppNotificationStoreToken)
          : undefined;
        const decisionReason = (input.reason ?? '').trim();
        const data = await decidePeriodReopen(database, {
          existing,
          userId: user.id,
          actorName,
          userIsRoot,
          input,
          inAppStore,
        });
        if (data.status === 'open') {
          void dispatchImNotification(
            {
              subjectId,
              title: `会计期间 ${period} 反结账已审批通过并解锁`,
              severity: 'warning',
              category: 'period_lock',
              actorName,
              summary: `已锁定期间 ${period} 经审批终审通过重新打开，请关注后续凭证与账务变动`,
              details: {
                申请原因: text(existing.reason) || '—',
                审批意见: decisionReason || '同意',
              },
            },
            undefined,
            database,
          );
        }
        return c.json({ data });
      },
    );

    finRouter.post(
      '/periods/reopen',
      describeRoute({
        summary:
          'Reopen a previously closed accounting period with mandatory audit reason',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', periodActionBody),
      async (c) => {
        const [canManageFin, canApproveFin] = await Promise.all([
          permits(c, 'settings', 'finance', 'manage'),
          permits(c, 'settings', 'finance', 'approve'),
        ]);
        if (!canManageFin && !canApproveFin) {
          throw denied('finance', '缺少反结账权限。');
        }
        const input = c.req.valid('json');
        if (!input.reason || input.reason.trim().length < 2) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'finance',
            reason: 'REOPEN_REASON_REQUIRED',
            message: '反结账必须填写原因，以便留痕审计。',
          });
        }
        await resolveScopedSubject(c, input.subjectId, ['finance'], true);
        const existing = (await database.repository('finPeriods').findOne({
          filter: { subjectId: input.subjectId, period: input.period },
        })) as Row | null;
        if (
          !existing ||
          (text(existing.status) !== 'closed' &&
            text(existing.status) !== 'reopen_pending')
        ) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'finance',
            reason: 'PERIOD_NOT_CLOSED',
            message: `会计期间 ${input.period} 当前未锁账，无需反结账。`,
          });
        }
        const now = new Date().toISOString();
        const user = actor(c);
        const [canFinApprove, userIsRoot] = await Promise.all([
          permits(c, 'settings', 'finance', 'approve'),
          isSuperAdmin(database, { type: 'user', id: user.id }),
        ]);
        assertFinanceFourEyes({
          actorId: user.id,
          originActorId: text(existing.closedBy),
          isSuperAdmin: userIsRoot,
          canApprove: canFinApprove,
          actionLabel: `会计期间 ${input.period} 反结账`,
        });
        const id = text(existing.id);
        const updated = await database.transaction(async (tx) => {
          const flow = await matchApprovalFlowRule(tx, {
            domain: 'period_reopen',
            subjectId: input.subjectId,
          });
          const active = await tx.repository('erpApprovalInstances').exists({
            filter: {
              domain: 'period_reopen',
              entityId: id,
              status: 'pending',
            },
          });
          const direct =
            !flow && !active && existing.status === 'closed'
              ? await tx.repository('finPeriods').updateOne({
                  filter: { id, status: 'closed' },
                  values: {
                    status: 'open',
                    reopenedBy: user.id,
                    reopenedAt: now,
                    reason: input.reason,
                    updatedAt: now,
                  },
                })
              : undefined;
          if (!direct?.record) {
            throw new ApiError({
              status: 'ABORTED',
              domain: 'finance',
              reason: 'REOPEN_APPROVAL_REQUIRED',
              message: '此期间须通过反结账申请和审批流程解锁。',
            });
          }
          await recordFinanceAudit(
            tx,
            {
              subjectId: input.subjectId,
              entityType: 'period',
              entityId: id,
              entityNo: input.period,
              action: 'reopen_period',
              actorId: user.id,
              reason: input.reason,
              before: existing,
              after: direct.record,
            },
            true,
          );
          return direct.record;
        });
        void dispatchImNotification(
          {
            subjectId: input.subjectId,
            title: `会计期间 ${input.period} 已执行反结账`,
            severity: 'warning',
            category: 'period_lock',
            actorName: user.id,
            summary: `已锁定期间 ${input.period} 被重新打开，请关注后续凭证与账务变动`,
            details: { 反结账原因: input.reason },
          },
          undefined,
          database,
        );
        return c.json({ data: updated });
      },
    );

    // 8. Immutable Finance Audit Trail
    finRouter.get(
      '/audit-logs',
      describeRoute({
        summary: 'List append-only finance & weighbill audit logs',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', auditLogQuery),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'read'))) {
          throw denied('finance');
        }
        const query = c.req.valid('query');
        const scopedSubjectId = await resolveScopedSubject(
          c,
          query.subjectId,
          ['finance'],
          false,
        );
        const filter: Record<string, unknown> = {};
        if (scopedSubjectId) filter.subjectId = scopedSubjectId;
        if (query.entityType) filter.entityType = query.entityType;
        const offset = (query.page - 1) * query.limit;
        const [rawRows, total] = await Promise.all([
          database.repository('finAuditLogs').findMany({
            ...(Object.keys(filter).length > 0
              ? { filter: filter as never }
              : {}),
            sort: (s) => [s.field('createdAt').desc()],
            limit: query.limit,
            offset,
          }),
          database
            .repository('finAuditLogs')
            .count(
              Object.keys(filter).length > 0
                ? { filter: filter as never }
                : undefined,
            ),
        ]);
        const rows = rawRows as unknown as Row[];
        const actorIds = new Set(
          rows.map((r) => text(r.actorId)).filter(Boolean),
        );
        const actorNames = new Map<string, string>();
        if (actorIds.size > 0) {
          const users = (await database
            .repository('user')
            .findMany({ limit: 500 })
            .catch(() => [])) as unknown as Row[];
          for (const user of users) {
            const id = text(user.id);
            if (!actorIds.has(id)) continue;
            actorNames.set(
              id,
              text(user.name) || text(user.username) || text(user.email) || id,
            );
          }
        }
        const enriched = rows.map((r) => ({
          ...r,
          actorName: actorNames.get(text(r.actorId)) ?? text(r.actorId) ?? '—',
        }));
        return c.json({
          data: {
            items: enriched,
            total,
            page: query.page,
            pageSize: query.limit,
          },
        });
      },
    );

    // 9. Moving Weighted Average Inventory Costing (移动加权平均成本核算)
    finRouter.get(
      '/costing',
      describeRoute({
        summary: 'Compute moving weighted average inventory cost report by SKU',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', costingQuery),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'read'))) {
          throw denied('finance');
        }
        const query = c.req.valid('query');
        const scopedSubjectId = await resolveScopedSubject(
          c,
          query.subjectId,
          ['finance'],
          false,
        );
        if (!scopedSubjectId) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'finance',
            reason: 'SUBJECT_REQUIRED',
            message: '请先选择要核算成本的项目公司。',
          });
        }
        const report = await computeMovingWeightedCostReport(
          database,
          scopedSubjectId,
          query.period,
        );
        return c.json({ data: report });
      },
    );

    // 10. Double-Entry General Ledger Vouchers (标准借贷平衡会计凭证)
    finRouter.get(
      '/vouchers',
      describeRoute({
        summary:
          'List double-entry accounting vouchers with debit/credit lines',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', voucherListQuery),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'read'))) {
          throw denied('finance');
        }
        const query = c.req.valid('query');
        const scopedSubjectId = await resolveScopedSubject(
          c,
          query.subjectId,
          ['finance'],
          false,
        );
        const filter: Record<string, unknown> = {};
        if (scopedSubjectId) filter.subjectId = scopedSubjectId;
        if (query.period) filter.period = query.period;
        const vouchers = (
          await findAllChunked(database, 'finVouchers', filter, 200)
        ).sort((a, b) => text(b.voucherNo).localeCompare(text(a.voucherNo)));
        const items = await Promise.all(
          vouchers.map(async (v) => {
            const lines = (
              (await database.repository('finVoucherLines').findMany({
                filter: { voucherId: text(v.id) },
                limit: 100,
              })) as unknown as Row[]
            ).sort((a, b) => Number(a.lineNo ?? 0) - Number(b.lineNo ?? 0));
            return { ...v, lines };
          }),
        );
        const returnReviewCount =
          scopedSubjectId && query.period
            ? (await purchaseReturns(database, scopedSubjectId)).filter(
                (item) =>
                  item.date.startsWith(query.period!) ||
                  item.history.some((r) => r.date.startsWith(query.period!)),
              ).length
            : 0;
        return c.json({ data: { items, returnReviewCount } });
      },
    );

    finRouter.post(
      '/vouchers/generate',
      describeRoute({
        summary:
          'Auto-generate balanced CAS double-entry vouchers for a monthly period',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', voucherGenerateBody),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'manage'))) {
          throw denied('finance', '缺少生成会计凭证权限。');
        }
        const input = c.req.valid('json');
        await resolveScopedSubject(c, input.subjectId, ['finance'], true);
        await assertPeriodOpen(database, input.subjectId, `${input.period}-01`);
        await ensurePriced(database, input.subjectId, input.period);
        const result = await generatePeriodVouchers(
          database,
          input.subjectId,
          input.period,
          actor(c).id,
        );
        return c.json({ data: result });
      },
    );

    const exportVouchersPayload = async (
      subjectId: string,
      period: string,
      format: 'kingdee' | 'yonyou',
    ) => {
      const company = (await database
        .repository('orgSubjects')
        .findOne({ filter: { id: subjectId } })) as Row | null;
      const companyCode = text(company?.code) || subjectId.slice(0, 8);

      const vouchers = (
        await findAllChunked(
          database,
          'finVouchers',
          { subjectId, period },
          200,
        )
      ).sort((a, b) => text(a.voucherNo).localeCompare(text(b.voucherNo)));

      const hydrated = await Promise.all(
        vouchers.map(async (v) => {
          const lines = (
            (await database.repository('finVoucherLines').findMany({
              filter: { voucherId: text(v.id) },
              limit: 100,
            })) as unknown as Row[]
          ).sort((a, b) => Number(a.lineNo ?? 0) - Number(b.lineNo ?? 0));
          return { ...v, lines };
        }),
      );

      const csv = formatVouchersForExternalErp(format, companyCode, hydrated);
      return {
        vouchers,
        payload: {
          format,
          period,
          count: hydrated.length,
          filename: `${format === 'kingdee' ? '金蝶云星空' : '用友U8NC'}-凭证-${companyCode}-${period}.csv`,
          csv,
        },
      };
    };

    finRouter.get(
      '/vouchers/export',
      describeRoute({
        summary:
          'Read-only export of monthly double-entry vouchers to Kingdee or Yonyou CSV',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', voucherExportQuery),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'read'))) {
          throw denied('finance');
        }
        const query = c.req.valid('query');
        const scopedSubjectId = await resolveScopedSubject(
          c,
          query.subjectId,
          ['finance'],
          false,
        );
        const subjectId = scopedSubjectId || query.subjectId;
        const { payload } = await exportVouchersPayload(
          subjectId,
          query.period,
          query.format,
        );
        return c.json({ data: payload });
      },
    );

    finRouter.post(
      '/vouchers/export',
      describeRoute({
        summary:
          'Export monthly double-entry vouchers and mark draft vouchers as exported',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', voucherExportQuery),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'read'))) {
          throw denied('finance');
        }
        const input = c.req.valid('json');
        const canMarkExported = await permits(
          c,
          'settings',
          'finance',
          'manage',
        );
        const scopedSubjectId = await resolveScopedSubject(
          c,
          input.subjectId,
          ['finance'],
          canMarkExported,
        );
        const subjectId = scopedSubjectId || input.subjectId;
        const { vouchers, payload } = await exportVouchersPayload(
          subjectId,
          input.period,
          input.format,
        );
        const now = new Date().toISOString();
        if (canMarkExported && vouchers.length > 0) {
          for (const v of vouchers) {
            if (text(v.status) === 'draft') {
              await database.repository('finVouchers').updateOne({
                filter: { id: text(v.id) },
                values: {
                  status: 'exported',
                  exportedFormat: input.format,
                  exportedAt: now,
                  updatedAt: now,
                } as never,
              });
            }
          }
        }
        return c.json({ data: payload });
      },
    );

    // 11. WeCom / DingTalk IM Notification Connectivity Test
    finRouter.post(
      '/notifications/test',
      describeRoute({
        summary: 'Test Enterprise WeChat or DingTalk webhook alert delivery',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', notificationTestBody),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'manage'))) {
          throw denied('finance', '缺少财务告警通道测试权限。');
        }
        const input = c.req.valid('json');
        const provider: ImWebhookProvider =
          input.provider ??
          (input.webhookUrl?.includes('dingtalk') ? 'dingtalk' : 'wecom');
        if (input.webhookUrl) {
          const safe = validateSafeWebhookUrl(input.webhookUrl, provider);
          if (!safe.ok) {
            throw new ApiError({
              status: 'INVALID_ARGUMENT',
              domain: 'finance',
              reason: 'UNSAFE_WEBHOOK_URL',
              message: safe.error,
            });
          }
        }
        const override = input.webhookUrl
          ? {
              provider,
              url: input.webhookUrl,
              secret: input.secret,
            }
          : undefined;
        const result = await dispatchImNotification(
          {
            title: '告警通道测试',
            severity: 'info',
            category: 'system_test',
            actorName: actor(c).id,
            summary: input.message,
          },
          override,
          database,
        );
        return c.json({ data: result });
      },
    );

    // 12. Executive Financial Analytics (Monthly Trends, AR/AP Aging, Group Consolidation)
    finRouter.get(
      '/analytics',
      describeRoute({
        summary:
          'Executive financial analytics: monthly trends, AR/AP aging buckets, cost breakdown, and group consolidation',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator(
        'query',
        z.object({
          subjectId: z.string().uuid().optional(),
          months: z.coerce.number().int().min(3).max(24).default(6),
        }),
      ),
      async (c) => {
        if (!(await permits(c, 'settings', 'finance', 'read'))) {
          throw denied('finance');
        }
        const query = c.req.valid('query');
        const canReadAll = await permits(c, 'settings', 'finance', 'readAll');
        const scopedSubjectId = query.subjectId
          ? await resolveScopedSubject(c, query.subjectId, ['finance'], false)
          : canReadAll
            ? null
            : await resolveScopedSubject(c, undefined, ['finance'], false);

        const now = new Date();
        const todayIso = now.toISOString().slice(0, 10);
        const todayMs = Date.parse(`${todayIso}T00:00:00Z`);

        // Generate ordered YYYY-MM buckets
        const monthKeys: string[] = [];
        for (let i = query.months - 1; i >= 0; i--) {
          const d = new Date(
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1),
          );
          monthKeys.push(
            `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
          );
        }
        const minMonth = monthKeys[0] ?? '2026-01';

        const filterObj = scopedSubjectId
          ? { subjectId: scopedSubjectId }
          : undefined;

        const [grossPayables, returns, receivables, weighbills, companies] =
          await Promise.all([
            findAllChunked(database, 'finPayables', filterObj, 500),
            findAllChunked(database, 'finPurchaseReturns', filterObj, 500),
            findAllChunked(database, 'salesReceivables', filterObj, 500),
            findAllChunked(database, 'prdSlagWeighbills', filterObj, 500),
            findAllChunked(
              database,
              'orgSubjects',
              { type: 'company', status: 'active' },
              500,
            ),
          ]);

        const companyMap = new Map(
          companies.map((co) => [text(co.id), text(co.name) || text(co.code)]),
        );

        const trendMap = new Map<
          string,
          {
            month: string;
            revenueCents: bigint;
            costCents: bigint;
            tonsMilli: bigint;
          }
        >();
        for (const m of monthKeys) {
          trendMap.set(m, {
            month: m,
            revenueCents: 0n,
            costCents: 0n,
            tonsMilli: 0n,
          });
        }

        const aging = {
          receivable: { d0_30: 0n, d31_60: 0n, d61_90: 0n, d90_plus: 0n },
          payable: { d0_30: 0n, d31_60: 0n, d61_90: 0n, d90_plus: 0n },
        };
        const costBySource = new Map<string, bigint>();
        const companyRollup = new Map<
          string,
          {
            subjectId: string;
            companyName: string;
            revenueCents: bigint;
            costCents: bigint;
            outstandingArCents: bigint;
            outstandingApCents: bigint;
          }
        >();

        const ensureCompany = (sid: string) => {
          let entry = companyRollup.get(sid);
          if (!entry) {
            entry = {
              subjectId: sid,
              companyName: companyMap.get(sid) ?? sid.slice(0, 8),
              revenueCents: 0n,
              costCents: 0n,
              outstandingArCents: 0n,
              outstandingApCents: 0n,
            };
            companyRollup.set(sid, entry);
          }
          return entry;
        };

        const addAging = (
          bucket: {
            d0_30: bigint;
            d31_60: bigint;
            d61_90: bigint;
            d90_plus: bigint;
          },
          refDate: string,
          outstandingCents: bigint,
        ) => {
          if (outstandingCents <= 0n) return;
          const refMs = Date.parse(`${refDate.slice(0, 10)}T00:00:00Z`);
          const days = Number.isFinite(refMs)
            ? Math.max(0, Math.floor((todayMs - refMs) / 86_400_000))
            : 0;
          if (days <= 30) bucket.d0_30 += outstandingCents;
          else if (days <= 60) bucket.d31_60 += outstandingCents;
          else if (days <= 90) bucket.d61_90 += outstandingCents;
          else bucket.d90_plus += outstandingCents;
        };

        for (const p of netPayables(grossPayables, returns)) {
          const st = text(p.status);
          if (st === 'void') continue;
          const sid = text(p.subjectId);
          const bDate = text(p.businessDate);
          const month = bDate.slice(0, 7);
          const amt = toCents(p.amount);
          const paid = toCents(p.paidAmount);
          const outstanding = amt > paid ? amt - paid : 0n;
          const dir = text(p.direction);
          const src = text(p.sourceType) || 'manual';

          const co = sid ? ensureCompany(sid) : null;
          if (dir === 'receivable') {
            if (month >= minMonth && trendMap.has(month)) {
              trendMap.get(month)!.revenueCents += amt;
            }
            if (co) co.revenueCents += amt;
            if (st === 'open' || st === 'partial') {
              addAging(aging.receivable, text(p.dueDate) || bDate, outstanding);
              if (co) co.outstandingArCents += outstanding;
            }
          } else {
            if (month >= minMonth && trendMap.has(month)) {
              trendMap.get(month)!.costCents += toCents(
                p.grossAmount ?? p.amount,
              );
            }
            const original = toCents(p.grossAmount ?? p.amount);
            costBySource.set(src, (costBySource.get(src) ?? 0n) + original);
            if (co) co.costCents += original;
            if (st === 'open' || st === 'partial') {
              addAging(aging.payable, text(p.dueDate) || bDate, outstanding);
              if (co) co.outstandingApCents += outstanding;
            }
          }
        }

        // Credit ageing against the target payable but allocate the cost
        // adjustment once, in the period in which the evidence was recorded.
        for (const entry of returns) {
          const month = text(entry.businessDate).slice(0, 7);
          const value = toCents(entry.amount);
          const trend = trendMap.get(month);
          if (trend) trend.costCents -= value;
          ensureCompany(text(entry.subjectId)).costCents -= value;
          costBySource.set(
            'purchase_order',
            (costBySource.get('purchase_order') ?? 0n) - value,
          );
        }

        for (const r of receivables) {
          const st = text(r.status);
          if (st === 'void' || st === 'cancelled') continue;
          const sid = text(r.subjectId);
          const refDate = text(r.createdAt).slice(0, 10);
          const month = refDate.slice(0, 7);
          const amt = toCents(r.amount);
          const paid = toCents(r.paidAmount);
          const outstanding = amt > paid ? amt - paid : 0n;
          if (month >= minMonth && trendMap.has(month)) {
            trendMap.get(month)!.revenueCents += amt;
          }
          const co = sid ? ensureCompany(sid) : null;
          if (co) co.revenueCents += amt;
          if (outstanding > 0n) {
            addAging(aging.receivable, text(r.dueDate) || refDate, outstanding);
            if (co) co.outstandingArCents += outstanding;
          }
        }

        for (const wb of weighbills) {
          if (text(wb.status) === 'void') continue;
          const month = text(wb.businessDate).slice(0, 7);
          if (month >= minMonth && trendMap.has(month)) {
            trendMap.get(month)!.tonsMilli += toMilliTons(wb.netTons);
          }
        }

        const monthlyTrend = monthKeys.map((m) => {
          const row = trendMap.get(m)!;
          const rev = moneyNumber(row.revenueCents);
          const cost = moneyNumber(row.costCents);
          return {
            month: m,
            revenue: rev,
            cost,
            margin: Number((rev - cost).toFixed(2)),
            weighbillTons: Number(formatTons(row.tonsMilli)),
          };
        });

        return c.json({
          data: {
            consolidated: !scopedSubjectId,
            canReadAll,
            monthlyTrend,
            aging: {
              receivable: {
                d0_30: moneyNumber(aging.receivable.d0_30),
                d31_60: moneyNumber(aging.receivable.d31_60),
                d61_90: moneyNumber(aging.receivable.d61_90),
                d90_plus: moneyNumber(aging.receivable.d90_plus),
              },
              payable: {
                d0_30: moneyNumber(aging.payable.d0_30),
                d31_60: moneyNumber(aging.payable.d31_60),
                d61_90: moneyNumber(aging.payable.d61_90),
                d90_plus: moneyNumber(aging.payable.d90_plus),
              },
            },
            costBreakdown: [...costBySource.entries()].map(
              ([source, cents]) => ({
                source,
                amount: moneyNumber(cents),
              }),
            ),
            companyConsolidation: [...companyRollup.values()]
              .map((co) => ({
                subjectId: co.subjectId,
                companyName: co.companyName,
                revenue: moneyNumber(co.revenueCents),
                cost: moneyNumber(co.costCents),
                margin: moneyNumber(co.revenueCents - co.costCents),
                outstandingAr: moneyNumber(co.outstandingArCents),
                outstandingAp: moneyNumber(co.outstandingApCents),
              }))
              .sort((a, b) => b.revenue - a.revenue),
          },
        });
      },
    );

    // 13. Slag Production & Weighbill Multi-Day Trends (Executive Operations Cockpit)
    slagRouter.get(
      '/trends',
      describeRoute({
        summary:
          'Multi-day slag intake, processed tonnage, metal output, and recovery rate trend series',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator(
        'query',
        z.object({
          subjectId: z.string().uuid().optional(),
          days: z.coerce.number().int().min(7).max(90).default(14),
          date: z.iso.date().optional(),
        }),
      ),
      async (c) => {
        const canRead =
          (await permits(c, 'settings', 'operations', 'read')) ||
          (await permits(c, 'settings', 'production', 'read')) ||
          (await permits(c, 'settings', 'finance', 'read'));
        if (!canRead) {
          throw denied('slag');
        }
        const query = c.req.valid('query');
        const canReadAll =
          (await permits(c, 'settings', 'operations', 'readAll')) ||
          (await permits(c, 'settings', 'production', 'readAll'));
        const scopedSubjectId = query.subjectId
          ? await resolveScopedSubject(
              c,
              query.subjectId,
              ['operations', 'production', 'finance'],
              false,
            )
          : canReadAll
            ? null
            : await resolveScopedSubject(
                c,
                undefined,
                ['operations', 'production', 'finance'],
                false,
              );

        const todayBiz = query.date ?? businessDate();
        const todayUtcMs = Date.parse(`${todayBiz}T00:00:00Z`);
        const dateKeys: string[] = [];
        for (let i = query.days - 1; i >= 0; i--) {
          const d = new Date(todayUtcMs - i * 86_400_000);
          dateKeys.push(d.toISOString().slice(0, 10));
        }
        const minDate = dateKeys[0] ?? '2026-01-01';
        const filterObj = scopedSubjectId
          ? { subjectId: scopedSubjectId }
          : undefined;

        const [weighbills, reports, reportMats, unitMats] = await Promise.all([
          findAllChunked(database, 'prdSlagWeighbills', filterObj, 500),
          findAllChunked(
            database,
            'prdShiftReports',
            scopedSubjectId
              ? { subjectId: scopedSubjectId, status: 'confirmed' }
              : { status: 'confirmed' },
            500,
          ),
          findAllChunked(database, 'prdShiftReportMaterials', undefined, 500),
          findAllChunked(database, 'prdUnitMaterials', undefined, 500),
        ]);

        const skuOutputType = new Map<string, 'metal' | 'sand'>();
        for (const um of unitMats) {
          const skuId = text(um.skuId);
          if (!skuId) continue;
          const ot = text(um.outputType).toLowerCase();
          const role = text(um.role).toLowerCase();
          if (ot === 'metal' || ot === 'sand') {
            skuOutputType.set(skuId, ot);
          } else if (role === 'product') {
            skuOutputType.set(skuId, 'metal');
          } else if (role === 'byproduct') {
            skuOutputType.set(skuId, 'sand');
          }
        }

        const dayMap = new Map<
          string,
          {
            date: string;
            weighbillTons: number;
            processedTons: number;
            metalTons: number;
            sandTons: number;
          }
        >();
        for (const dk of dateKeys) {
          dayMap.set(dk, {
            date: dk,
            weighbillTons: 0,
            processedTons: 0,
            metalTons: 0,
            sandTons: 0,
          });
        }

        for (const wb of weighbills) {
          if (text(wb.status) === 'void') continue;
          const dk = text(wb.businessDate).slice(0, 10);
          const slot = dayMap.get(dk);
          if (slot) slot.weighbillTons += Number(wb.netTons) || 0;
        }

        const reportDateById = new Map<string, string>();
        const reportHasHeaderTotals = new Set<string>();
        for (const rep of reports) {
          const dk = text(rep.reportDate).slice(0, 10);
          if (dk >= minDate && dayMap.has(dk)) {
            const repId = text(rep.id);
            reportDateById.set(repId, dk);
            const proc = Number(rep.processedQuantity) || 0;
            const met = Number(rep.metalQuantity) || 0;
            const snd = Number(rep.sandQuantity) || 0;
            if (proc > 0 || met > 0 || snd > 0) {
              const slot = dayMap.get(dk)!;
              slot.processedTons += proc;
              slot.metalTons += met;
              slot.sandTons += snd;
              reportHasHeaderTotals.add(repId);
            }
          }
        }

        for (const m of reportMats) {
          const repId = text(m.reportId);
          if (reportHasHeaderTotals.has(repId)) continue;
          const dk = reportDateById.get(repId);
          if (!dk) continue;
          const slot = dayMap.get(dk);
          if (!slot) continue;
          const qty = Number(m.quantity) || 0;
          if (qty <= 0) continue;
          const role = text(m.role).toLowerCase();
          const legacyCat = text(m.category).toLowerCase();
          if (
            role === 'feedstock' ||
            legacyCat === 'feedstock' ||
            legacyCat === 'raw' ||
            legacyCat === 'input'
          ) {
            slot.processedTons += qty;
          } else {
            const skuOut = skuOutputType.get(text(m.skuId));
            if (
              skuOut === 'metal' ||
              role === 'product' ||
              legacyCat === 'metal' ||
              legacyCat === 'output_metal'
            ) {
              slot.metalTons += qty;
            } else if (
              skuOut === 'sand' ||
              role === 'byproduct' ||
              legacyCat === 'sand' ||
              legacyCat === 'tailing' ||
              legacyCat === 'eco_sand'
            ) {
              slot.sandTons += qty;
            }
          }
        }

        const series = dateKeys.map((dk) => {
          const s = dayMap.get(dk)!;
          return {
            date: dk,
            weighbillTons: Number(s.weighbillTons.toFixed(2)),
            processedTons: Number(s.processedTons.toFixed(2)),
            metalTons: Number(s.metalTons.toFixed(2)),
            sandTons: Number(s.sandTons.toFixed(2)),
            metalRatePct:
              s.processedTons > 0
                ? Number(((s.metalTons / s.processedTons) * 100).toFixed(2))
                : 0,
          };
        });

        return c.json({ data: { days: query.days, series } });
      },
    );

    const root = new Hono();
    root.route('/slag', slagRouter as never);
    root.route('/finance', finRouter as never);
    return root;
  });
