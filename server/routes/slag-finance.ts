import {
  authenticationToken,
  type AuthEnv,
} from '@nocobase/app-plugin-authentication';
import {
  authorizationToken,
  type AuthorizationEnv,
} from '@nocobase/app-plugin-authorization/server';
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
import { createHash, randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { warehouseCreate } from '../providers/execution-model.js';
import { warehouseServiceToken } from '../providers/execution.js';
import type { WarehouseAccess } from '../providers/warehouse-service.js';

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

const text = (value: unknown) =>
  typeof value === 'string' ? value : value == null ? '' : String(value);

const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const round2 = (value: number) => Math.round(value * 100) / 100;
const round3 = (value: number) => Math.round(value * 1000) / 1000;

function deterministicUuid(seed: string) {
  const hash = createHash('sha256').update(seed).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

const subjectQuery = z.object({
  subjectId: z.string().uuid().optional(),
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
  settlementMode: z.enum(['disposal_fee', 'purchase_cost']).default('disposal_fee'),
  unitPrice: z.number().min(0).default(0),
  autoSettlement: z.boolean().default(true),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const idParams = z.object({ id: z.string().uuid() });

const consumeOutboundBody = z.object({
  warehouseId: z.string().uuid().optional(),
});

const payableCreate = z.strictObject({
  subjectId: z.string().uuid(),
  sourceType: z.enum(['purchase_order', 'slag_weighbill', 'manual']).default('manual'),
  sourceId: z.string().uuid().nullable().optional(),
  counterpartyName: z.string().trim().min(1).max(200),
  direction: z.enum(['payable', 'receivable']).default('payable'),
  businessDate: z.iso.date(),
  dueDate: z.iso.date().nullable().optional(),
  amount: z.number().positive(),
  invoiceNo: z.string().trim().max(100).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const payableSettle = z.strictObject({
  amount: z.number().positive(),
  invoiceNo: z.string().trim().max(100).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const syncPoBody = z.strictObject({
  subjectId: z.string().uuid(),
});

export const slagFinanceRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const database = app.container.resolve(databaseManagerToken);
    const warehouse = app.container.resolve(warehouseServiceToken);
    const auth = app.container.resolve(authenticationToken);
    const authz = app.container.resolve(authorizationToken);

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

    const requirePerm = async (
      c: Context<Env>,
      checks: { type: 'page' | 'composite'; id: string; action: string }[],
    ) => {
      for (const check of checks) {
        const decision = await c.get('authz').authorize({
          resource: { type: check.type, id: check.id },
          action: check.action,
        });
        if (decision.effect !== 'deny') return;
      }
      throw new ApiError({
        status: 'PERMISSION_DENIED',
        domain: 'slag-finance',
        reason: 'PERMISSION_DENIED',
        message: 'Permission denied.',
      });
    };

    const slagRouter = new Hono<Env>();
    const finRouter = new Hono<Env>();

    for (const p of [
      '/weighbills',
      '/weighbills/:id/inbound',
      '/shift-reports/:id/consume-outbound',
    ]) {
      slagRouter.use(p, auth.required(), authz.middleware());
    }
    for (const p of [
      '/summary',
      '/payables',
      '/payables/sync-po',
      '/payables/:id/settle',
    ]) {
      finRouter.use(p, auth.required(), authz.middleware());
    }

    slagRouter.onError(apiErrorHandler);
    finRouter.onError(apiErrorHandler);

    // 1. List raw slag weighbills + totals
    slagRouter.get(
      '/weighbills',
      describeRoute({
        summary: 'List raw slag intake weighbills',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', subjectQuery),
      async (c) => {
        await requirePerm(c, [
          { type: 'page', id: 'production-overview', action: 'access' },
          { type: 'page', id: 'production-shift-reports', action: 'access' },
          { type: 'page', id: 'finance-overview', action: 'access' },
        ]);
        const { subjectId } = c.req.valid('query');
        const db = database;
        const rows = (
          (await db.repository('prdSlagWeighbills').findMany({
            filter: subjectId ? { subjectId } : {},
            limit: 200,
          })) as unknown as Row[]
        ).sort((a, b) => text(b.businessDate).localeCompare(text(a.businessDate)));
        const summary = rows.reduce<{
          count: number;
          netTons: number;
          dryTons: number;
          disposalFeeAmount: number;
          purchaseCostAmount: number;
        }>(
          (acc, row) => {
            if (text(row.status) === 'void') return acc;
            acc.count += 1;
            acc.netTons = round3(acc.netTons + num(row.netTons));
            acc.dryTons = round3(acc.dryTons + num(row.dryTons));
            if (text(row.settlementMode) === 'disposal_fee') {
              acc.disposalFeeAmount = round2(acc.disposalFeeAmount + num(row.amount));
            } else {
              acc.purchaseCostAmount = round2(acc.purchaseCostAmount + num(row.amount));
            }
            return acc;
          },
          {
            count: 0,
            netTons: 0,
            dryTons: 0,
            disposalFeeAmount: 0,
            purchaseCostAmount: 0,
          },
        );
        return c.json({ data: { items: rows, summary } });
      },
    );

    // 2. Create raw slag weighbill (auto-calculates netTons, dryTons, amount, optional finance entry)
    slagRouter.post(
      '/weighbills',
      describeRoute({
        summary: 'Create a raw slag intake weighbill',
        responses: { '201': dataResponse(object), ...errors },
      }),
      apiValidator('json', weighbillCreate),
      async (c) => {
        await requirePerm(c, [
          { type: 'composite', id: 'production.shiftReports', action: 'create' },
          { type: 'page', id: 'production-setup', action: 'access' },
        ]);
        const input = c.req.valid('json');
        if (input.grossTons <= input.tareTons) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'slag',
            reason: 'INVALID_WEIGHT',
            message: '毛重必须大于皮重。',
          });
        }
        const netTons = round3(input.grossTons - input.tareTons);
        const dryTons = round3(netTons * (1 - input.moisturePct / 100));
        const amount = round2(netTons * input.unitPrice);
        const now = new Date().toISOString();
        const id = randomUUID();
        const weighbillNo = `WB-${input.businessDate.replace(/-/g, '')}-${id.slice(0, 6).toUpperCase()}`;
        const db = database;
        const user = actor(c);

        await db.repository('prdSlagWeighbills').createOne({
          values: {
            id,
            subjectId: input.subjectId,
            unitId: input.unitId ?? null,
            weighbillNo,
            businessDate: input.businessDate,
            plateNo: input.plateNo,
            sourceName: input.sourceName,
            skuId: input.skuId ?? null,
            warehouseId: input.warehouseId ?? null,
            grossTons: String(round3(input.grossTons)),
            tareTons: String(round3(input.tareTons)),
            netTons: String(netTons),
            moisturePct: String(round2(input.moisturePct)),
            dryTons: String(dryTons),
            settlementMode: input.settlementMode,
            unitPrice: String(round2(input.unitPrice)),
            amount: String(amount),
            stockDocumentId: null,
            status: 'recorded',
            notes: input.notes ?? null,
            createdBy: user.id,
            createdAt: now,
            updatedAt: now,
          } as never,
        });

        // Automatically create finance settlement ledger row when unitPrice > 0
        if (input.autoSettlement && amount > 0) {
          const payId = randomUUID();
          await db.repository('finPayables').createOne({
            values: {
              id: payId,
              subjectId: input.subjectId,
              payableNo: `FIN-${input.businessDate.replace(/-/g, '')}-${payId.slice(0, 6).toUpperCase()}`,
              sourceType: 'slag_weighbill',
              sourceId: id,
              counterpartyName: input.sourceName,
              direction:
                input.settlementMode === 'disposal_fee'
                  ? 'receivable'
                  : 'payable',
              businessDate: input.businessDate,
              dueDate: null,
              amount: String(amount),
              paidAmount: '0',
              invoiceNo: null,
              status: 'open',
              notes: `原渣磅单 ${weighbillNo}（${input.plateNo}，净重 ${netTons} 吨，折干 ${dryTons} 吨）`,
              createdBy: user.id,
              createdAt: now,
              updatedAt: now,
            } as never,
          });
        }

        const created = await db
          .repository('prdSlagWeighbills')
          .findOne({ filter: { id } });
        return c.json({ data: created }, 201);
      },
    );

    // 3. One-click generate warehouse inbound draft for raw slag weighbill
    slagRouter.post(
      '/weighbills/:id/inbound',
      describeRoute({
        summary: 'Generate warehouse inbound draft for a raw slag weighbill',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('param', idParams),
      async (c) => {
        const [create, receipt] = await Promise.all([
          c.get('authz').authorize({
            resource: { type: 'composite', id: 'warehouse.documents' },
            action: 'create',
          }),
          c.get('authz').authorize({
            resource: { type: 'composite', id: 'warehouse.documents' },
            action: 'productionReceipt',
          }),
        ]);
        if (
          create.effect === 'deny' ||
          receipt.effect === 'deny' ||
          !create.conditions?.database ||
          !receipt.conditions?.database
        ) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'slag',
            reason: 'WAREHOUSE_PERMISSION_REQUIRED',
            message: '缺少仓库生产入库单创建权限。',
          });
        }
        const { id } = c.req.valid('param');
        const db = database;
        const wb = (await db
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
        if (wb.stockDocumentId) {
          return c.json({ data: wb });
        }
        const subjectId = text(wb.subjectId);
        let warehouseId = text(wb.warehouseId);
        let skuId = text(wb.skuId);
        if (!warehouseId) {
          const wh = (await db
            .repository('warehouses')
            .findOne({ filter: { subjectId, status: 'active' } })) as Row | null;
          warehouseId = text(wh?.id);
        }
        if (!skuId) {
          const sku = (await db
            .repository('materialSkus')
            .findOne({ filter: { code: 'SLAG-RAW' } })) as Row | null;
          skuId = text(sku?.id);
        }
        const sku = skuId
          ? ((await db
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
        const access: WarehouseAccess = {
          policies: create.conditions.database,
          types: { productionReceipt: receipt.conditions.database },
        };
        const doc = await warehouse.save(
          undefined,
          warehouseCreate.parse({
            requestKey: deterministicUuid(`slag-weighbill-inbound:${id}`),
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
                description: `由原渣过磅单自动生成，净重 ${text(wb.netTons)} 吨（折干 ${text(wb.dryTons)} 吨）。`,
                occurredOn: text(wb.businessDate),
              },
              lines: [
                {
                  id: randomUUID(),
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
        );
        const docId = typeof doc.id === 'string' ? doc.id : '';
        await db.repository('prdSlagWeighbills').updateOne({
          filter: { id },
          values: {
            stockDocumentId: docId,
            updatedAt: new Date().toISOString(),
          } as never,
        });
        const updated = await db
          .repository('prdSlagWeighbills')
          .findOne({ filter: { id } });
        return c.json({ data: updated });
      },
    );

    // 4. Generate feedstock/auxiliary consumption outbound draft from confirmed shift report
    slagRouter.post(
      '/shift-reports/:id/consume-outbound',
      describeRoute({
        summary: 'Generate consumption outbound draft for shift report feedstock & auxiliaries',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('param', idParams),
      apiValidator('json', consumeOutboundBody),
      async (c) => {
        const [create, outbound] = await Promise.all([
          c.get('authz').authorize({
            resource: { type: 'composite', id: 'warehouse.documents' },
            action: 'create',
          }),
          c.get('authz').authorize({
            resource: { type: 'composite', id: 'warehouse.documents' },
            action: 'productionIssue',
          }),
        ]);
        if (
          create.effect === 'deny' ||
          outbound.effect === 'deny' ||
          !create.conditions?.database ||
          !outbound.conditions?.database
        ) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'slag',
            reason: 'WAREHOUSE_PERMISSION_REQUIRED',
            message: '缺少仓库生产出库单创建权限。',
          });
        }
        const { id } = c.req.valid('param');
        const body = c.req.valid('json');
        const db = database;
        const report = (await db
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
        const materials = (await db.repository('prdShiftReportMaterials').findMany({
          filter: { reportId: id },
          limit: 100,
        })) as Row[];
        const consumed = materials.filter(
          (m) =>
            (text(m.role) === 'feedstock' || text(m.role) === 'auxiliary') &&
            num(m.quantity) > 0,
        );
        if (!consumed.length) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'slag',
            reason: 'NO_CONSUMED_MATERIALS',
            message: '该班报没有需要扣减的原料或辅料消耗记录。',
          });
        }
        const unitConfigs = (await db.repository('prdUnitMaterials').findMany({
          filter: { unitId: text(report.unitId) },
          limit: 100,
        })) as Row[];
        const whBySku = new Map(
          unitConfigs.map((u) => [text(u.skuId), text(u.defaultWarehouseId)]),
        );
        const fallbackWh = body.warehouseId
          ? body.warehouseId
          : text(
              (
                (await db.repository('warehouses').findOne({
                  filter: { subjectId, status: 'active' },
                })) as Row | null
              )?.id,
            );
        const byWh = new Map<string, { skuId: string; quantity: string; unitId: string }[]>();
        for (const m of consumed) {
          const sku = (await db
            .repository('materialSkus')
            .findOne({ filter: { id: text(m.skuId) } })) as Row | null;
          if (!sku?.baseUnitId) continue;
          const whId = whBySku.get(text(m.skuId)) || fallbackWh;
          if (!whId) continue;
          const arr = byWh.get(whId) ?? [];
          arr.push({
            skuId: text(m.skuId),
            quantity: text(m.quantity),
            unitId: text(sku.baseUnitId),
          });
          byWh.set(whId, arr);
        }
        if (!byWh.size) {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            domain: 'slag',
            reason: 'WAREHOUSE_REQUIRED',
            message: '请先为原料/辅料配置默认仓库或启用至少一个仓库。',
          });
        }
        const access: WarehouseAccess = {
          policies: create.conditions.database,
          types: { productionIssue: outbound.conditions.database },
        };
        const createdIds: string[] = [];
        for (const [whId, lines] of byWh.entries()) {
          const doc = await warehouse.save(
            undefined,
            warehouseCreate.parse({
              requestKey: deterministicUuid(`shift-consume-out:${id}:${whId}`),
              content: {
                kind: 'productionIssue',
                subjectId,
                warehouseId: whId,
                occurredOn: text(report.reportDate),
                reason: `生产班报原料/辅料消耗 ${text(report.reportDate)}`,
                notes: `班报 ID: ${id}`,
                productionEvidence: {
                  reference: id,
                  title: `生产班报消耗 ${text(report.reportDate)}`,
                  description: '由已确认生产班报自动生成原料/辅料消耗出库草稿。',
                  occurredOn: text(report.reportDate),
                  shiftReportId: id,
                },
                lines: lines.map((line) => ({
                  id: randomUUID(),
                  selection: {
                    kind: 'known' as const,
                    subjectId,
                    skuId: line.skuId,
                    quantity: line.quantity,
                    unitId: line.unitId,
                  },
                  quality: 'qualified' as const,
                  notes: '班报消耗自动扣减',
                })),
              },
            }),
            actor(c),
            access,
          );
          if (typeof doc.id === 'string') createdIds.push(doc.id);
        }
        return c.json({ data: { documentIds: createdIds } });
      },
    );

    // 5. Finance Summary & Slag Unit-Ton Cost / Margin Analytics
    finRouter.get(
      '/summary',
      describeRoute({
        summary: 'Get real finance summary and slag unit-ton cost/margin analytics',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', subjectQuery),
      async (c) => {
        await requirePerm(c, [
          { type: 'page', id: 'finance-overview', action: 'access' },
          { type: 'page', id: 'operations-overview', action: 'access' },
        ]);
        const { subjectId } = c.req.valid('query');
        const db = database;
        const filter = subjectId ? { subjectId } : {};

        const [wbRaw, payRaw, poRaw, soRaw, matRaw] = await Promise.all([
          db.repository('prdSlagWeighbills').findMany({ filter, limit: 500 }),
          db.repository('finPayables').findMany({ filter, limit: 500 }),
          db.repository('purchaseOrders').findMany({ filter, limit: 500 }),
          db.repository('salesOrders').findMany({ filter, limit: 500 }),
          db
            .repository('prdShiftReportMaterials')
            .findMany({ filter, limit: 1000 }),
        ]);
        const weighbills = wbRaw as unknown as Row[];
        const payables = payRaw as unknown as Row[];
        const poRows = poRaw as unknown as Row[];
        const soRows = soRaw as unknown as Row[];
        const shiftMaterials = matRaw as unknown as Row[];

        const activeWb = weighbills.filter((w) => text(w.status) !== 'void');
        const intakeNetTons = round3(activeWb.reduce((s, w) => s + num(w.netTons), 0));
        const intakeDryTons = round3(activeWb.reduce((s, w) => s + num(w.dryTons), 0));
        const disposalFeeRevenue = round2(
          activeWb
            .filter((w) => text(w.settlementMode) === 'disposal_fee')
            .reduce((s, w) => s + num(w.amount), 0),
        );
        const rawSlagPurchaseCost = round2(
          activeWb
            .filter((w) => text(w.settlementMode) === 'purchase_cost')
            .reduce((s, w) => s + num(w.amount), 0),
        );

        const processedTons = round3(
          shiftMaterials
            .filter((m) => text(m.role) === 'feedstock')
            .reduce((s, m) => s + num(m.quantity), 0),
        );

        const activePay = payables.filter((p) => text(p.status) !== 'void');
        const payableTotal = round2(
          activePay
            .filter((p) => text(p.direction) === 'payable')
            .reduce((s, p) => s + num(p.amount), 0),
        );
        const payablePaid = round2(
          activePay
            .filter((p) => text(p.direction) === 'payable')
            .reduce((s, p) => s + num(p.paidAmount), 0),
        );
        const receivableTotal = round2(
          activePay
            .filter((p) => text(p.direction) === 'receivable')
            .reduce((s, p) => s + num(p.amount), 0),
        );
        const receivablePaid = round2(
          activePay
            .filter((p) => text(p.direction) === 'receivable')
            .reduce((s, p) => s + num(p.paidAmount), 0),
        );

        const salesOrderAmount = round2(
          soRows
            .filter((r) => text(r.status) !== 'cancelled')
            .reduce((s, r) => s + num(r.totalAmount), 0),
        );
        const purchaseOrderAmount = round2(
          poRows
            .filter((r) => text(r.status) !== 'cancelled')
            .reduce((s, r) => s + num(r.totalAmount), 0),
        );

        const baseTons = Math.max(processedTons, intakeNetTons);
        const totalRevenue = round2(disposalFeeRevenue + salesOrderAmount);
        const totalCost = round2(rawSlagPurchaseCost + Math.max(payableTotal - rawSlagPurchaseCost, purchaseOrderAmount));
        const unitRevenue = baseTons > 0 ? round2(totalRevenue / baseTons) : 0;
        const unitCost = baseTons > 0 ? round2(totalCost / baseTons) : 0;
        const unitMargin = round2(unitRevenue - unitCost);

        return c.json({
          data: {
            intakeNetTons,
            intakeDryTons,
            processedTons,
            disposalFeeRevenue,
            rawSlagPurchaseCost,
            salesOrderAmount,
            purchaseOrderAmount,
            payableTotal,
            payablePaid,
            payableOutstanding: round2(payableTotal - payablePaid),
            receivableTotal,
            receivablePaid,
            receivableOutstanding: round2(receivableTotal - receivablePaid),
            totalRevenue,
            totalCost,
            unitRevenue,
            unitCost,
            unitMargin,
            poCount: poRows.length,
            soCount: soRows.length,
            weighbillCount: activeWb.length,
          },
        });
      },
    );

    // 6. Payables & Disposal Fee Settlement Ledger
    finRouter.get(
      '/payables',
      describeRoute({
        summary: 'List finance payables and disposal fee settlement entries',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', subjectQuery),
      async (c) => {
        await requirePerm(c, [
          { type: 'page', id: 'finance-overview', action: 'access' },
        ]);
        const { subjectId } = c.req.valid('query');
        const db = database;
        const items = (
          (await db.repository('finPayables').findMany({
            filter: subjectId ? { subjectId } : {},
            limit: 200,
          })) as unknown as Row[]
        ).sort((a, b) => text(b.businessDate).localeCompare(text(a.businessDate)));
        return c.json({ data: { items } });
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
        await requirePerm(c, [
          { type: 'page', id: 'finance-overview', action: 'access' },
        ]);
        const input = c.req.valid('json');
        const now = new Date().toISOString();
        const id = randomUUID();
        const payableNo = `FIN-${input.businessDate.replace(/-/g, '')}-${id.slice(0, 6).toUpperCase()}`;
        const db = database;
        await db.repository('finPayables').createOne({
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
            amount: String(round2(input.amount)),
            paidAmount: '0',
            invoiceNo: input.invoiceNo ?? null,
            status: 'open',
            notes: input.notes ?? null,
            createdBy: actor(c).id,
            createdAt: now,
            updatedAt: now,
          } as never,
        });
        const created = await db
          .repository('finPayables')
          .findOne({ filter: { id } });
        return c.json({ data: created }, 201);
      },
    );

    finRouter.post(
      '/payables/sync-po',
      describeRoute({
        summary: 'Sync purchase orders into finance payables ledger',
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', syncPoBody),
      async (c) => {
        await requirePerm(c, [
          { type: 'page', id: 'finance-overview', action: 'access' },
        ]);
        const { subjectId } = c.req.valid('json');
        const db = database;
        const pos = (await db.repository('purchaseOrders').findMany({
          filter: { subjectId },
          limit: 200,
        })) as Row[];
        const existing = (await db.repository('finPayables').findMany({
          filter: { subjectId, sourceType: 'purchase_order' },
          limit: 500,
        })) as Row[];
        const existingSourceIds = new Set(existing.map((r) => text(r.sourceId)));
        const partners = (await db.repository('businessPartners').findMany({
          limit: 500,
        })) as Row[];
        const partnerNames = new Map(partners.map((p) => [text(p.id), text(p.name)]));
        const now = new Date().toISOString();
        const user = actor(c);
        let created = 0;

        for (const po of pos) {
          const poId = text(po.id);
          if (text(po.status) === 'cancelled' || existingSourceIds.has(poId)) {
            continue;
          }
          const lines = (await db.repository('purchaseOrderLines').findMany({
            filter: { orderId: poId },
            limit: 100,
          })) as Row[];
          const lineTotal = round2(
            lines.reduce((s, l) => s + num(l.quantity) * num(l.unitPrice), 0),
          );
          const amount = round2(num(po.totalAmount) || lineTotal);
          if (amount <= 0) continue;
          const id = randomUUID();
          const bDate = text(po.occurredOn || now.slice(0, 10)).slice(0, 10);
          await db.repository('finPayables').createOne({
            values: {
              id,
              subjectId,
              payableNo: `AP-${bDate.replace(/-/g, '')}-${id.slice(0, 6).toUpperCase()}`,
              sourceType: 'purchase_order',
              sourceId: poId,
              counterpartyName:
                partnerNames.get(text(po.supplierId)) || text(po.code),
              direction: 'payable',
              businessDate: bDate,
              dueDate: null,
              amount: String(amount),
              paidAmount: '0',
              invoiceNo: null,
              status: 'open',
              notes: `同步自采购订单 ${text(po.code)}`,
              createdBy: user.id,
              createdAt: now,
              updatedAt: now,
            } as never,
          });
          created += 1;
        }
        return c.json({ data: { created } });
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
        await requirePerm(c, [
          { type: 'page', id: 'finance-overview', action: 'access' },
        ]);
        const { id } = c.req.valid('param');
        const input = c.req.valid('json');
        const db = database;
        const row = (await db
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
        const total = num(row.amount);
        const nextPaid = round2(num(row.paidAmount) + input.amount);
        const nextStatus = nextPaid >= total ? 'paid' : 'partial';
        await db.repository('finPayables').updateOne({
          filter: { id },
          values: {
            paidAmount: String(Math.min(nextPaid, total)),
            invoiceNo: input.invoiceNo ?? row.invoiceNo ?? null,
            status: nextStatus,
            notes: input.notes
              ? [text(row.notes), input.notes].filter(Boolean).join('；')
              : row.notes,
            updatedAt: new Date().toISOString(),
          } as never,
        });
        const updated = await db
          .repository('finPayables')
          .findOne({ filter: { id } });
        return c.json({ data: updated });
      },
    );

    const root = new Hono();
    root.route('/slag', slagRouter as never);
    root.route('/finance', finRouter as never);
    return root;
  });
