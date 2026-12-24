import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseManager } from '@nocobase/db';
import { ApiError } from '@nocobase/app-server/router';
import { companyScopedWarehouseDraftAccess } from './company-scoped-policies.js';
import { warehouseCreate } from './execution-model.js';
import {
  ProductionError,
  type ProductionPrincipal,
  type ProductionScope,
  type ProductionService,
} from './production-service.js';
import type { WarehouseAccess, WarehouseService } from './warehouse-service.js';

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const shiftLabel = (shift: string) => (shift === 'night' ? '夜班' : '白班');

export function deterministicStockUuid(seed: string) {
  const hash = createHash('sha256').update(seed).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export function productionInboundRequestKey(
  reportId: string,
  version: number,
  warehouseId?: string,
) {
  // Stable across retries, distinct per warehouse for multi-warehouse splits,
  // and distinct after a report is voided/reopened and confirmed again.
  const seed = warehouseId
    ? `production-inbound:${reportId}:${version}:${warehouseId}`
    : `production-inbound:${reportId}:${version}`;
  return deterministicStockUuid(seed);
}

export async function syncShiftReportInbounds(params: {
  database: DatabaseManager;
  service: ProductionService;
  warehouse: WarehouseService;
  actor: ProductionPrincipal;
  reportId: string;
  scope: ProductionScope;
  explicitAccess?: WarehouseAccess | null;
}): Promise<{ documentIds: string[] }> {
  const {
    database,
    service,
    warehouse,
    actor,
    reportId,
    scope,
    explicitAccess,
  } = params;
  const draft = await service.inboundDraft(actor, reportId, scope);
  if (draft.documentId) {
    return { documentIds: [draft.documentId] };
  }
  const subjectId = draft.report.subjectId;
  const access: WarehouseAccess =
    explicitAccess ??
    (await companyScopedWarehouseDraftAccess(
      database,
      subjectId,
      'productionReceipt',
    ));
  // Group output lines by destination warehouse so multi-warehouse shift
  // reports (e.g. metals -> metal warehouse, tailing sand -> tailing yard)
  // generate one production receipt per warehouse.
  const byWarehouse = new Map<string, typeof draft.lines>();
  for (const line of draft.lines) {
    const group = byWarehouse.get(line.warehouseId) ?? [];
    group.push(line);
    byWarehouse.set(line.warehouseId, group);
  }
  const reportTitle = [
    draft.report.unitName,
    draft.report.reportDate,
    shiftLabel(draft.report.shift),
  ]
    .filter(Boolean)
    .join(' ');
  const multiWarehouse = byWarehouse.size > 1;
  const documentIds: string[] = [];
  for (const [warehouseId, groupLines] of byWarehouse.entries()) {
    const requestKey = productionInboundRequestKey(
      draft.report.id,
      draft.report.version,
      multiWarehouse ? warehouseId : undefined,
    );
    const document = await warehouse.save(
      undefined,
      warehouseCreate.parse({
        requestKey,
        content: {
          kind: 'productionReceipt',
          subjectId,
          warehouseId,
          occurredOn: draft.report.reportDate,
          reason: `生产班报 ${reportTitle}`,
          notes: '',
          productionEvidence: {
            reference: draft.report.id,
            title: reportTitle,
            description:
              '由生产班报确认后自动生成，免二次审批，待仓库核对过账。',
            occurredOn: draft.report.reportDate,
            shiftReportId: draft.report.id,
          },
          lines: groupLines.map((line) => ({
            id: randomUUID(),
            selection: {
              kind: 'known' as const,
              subjectId,
              skuId: line.skuId,
              quantity: line.quantity,
              unitId: line.unitId,
            },
            quality: 'qualified' as const,
            notes: '',
          })),
        },
      }),
      actor,
      access,
    );
    const documentId = typeof document.id === 'string' ? document.id : '';
    if (!documentId) {
      throw new ProductionError(
        'PRODUCTION_CONFLICT',
        'INBOUND_DOCUMENT_MISSING',
      );
    }
    await service.linkInbound(
      actor,
      draft.report.id,
      documentId,
      scope,
      multiWarehouse ? warehouseId : undefined,
      groupLines.map((line) => line.skuId),
    );
    documentIds.push(documentId);
  }
  return { documentIds };
}

export async function syncShiftReportConsumeOutbounds(params: {
  database: DatabaseManager;
  warehouse: WarehouseService;
  actor: ProductionPrincipal;
  reportId: string;
  warehouseId?: string;
  explicitAccess?: WarehouseAccess | null;
  allowEmpty?: boolean;
}): Promise<{ documentIds: string[] }> {
  const {
    database,
    warehouse,
    actor,
    reportId,
    warehouseId,
    explicitAccess,
    allowEmpty = false,
  } = params;
  const report = await database
    .repository('prdShiftReports')
    .findOne({ filter: { id: reportId } });
  if (!report || text(report.status) !== 'confirmed') {
    throw new ApiError({
      status: 'INVALID_ARGUMENT',
      domain: 'slag',
      reason: 'REPORT_NOT_CONFIRMED',
      message: '仅已确认的班报可生成原料/辅料消耗出库单。',
    });
  }
  const subjectId = text(report.subjectId);
  const materials = await database
    .repository('prdShiftReportMaterials')
    .findMany({
      filter: { reportId },
      limit: 100,
    });
  const consumed = materials.filter(
    (m) =>
      (text(m.role) === 'feedstock' || text(m.role) === 'auxiliary') &&
      num(m.quantity) > 0,
  );
  if (!consumed.length) {
    if (allowEmpty) return { documentIds: [] };
    throw new ApiError({
      status: 'INVALID_ARGUMENT',
      domain: 'slag',
      reason: 'NO_CONSUMED_MATERIALS',
      message: '该班报没有需要扣减的原料或辅料消耗记录。',
    });
  }
  // Idempotent short-circuit if all consumed lines already point to active outbound documents
  const existingDocIds = [
    ...new Set(consumed.map((m) => text(m.stockDocumentId)).filter(Boolean)),
  ];
  const activeDocIds = new Set<string>();
  if (existingDocIds.length > 0) {
    const existingDocs = await Promise.all(
      existingDocIds.map((docId) =>
        database
          .repository('stockDocuments')
          .findOne({ filter: { id: docId } }),
      ),
    );
    for (const d of existingDocs) {
      if (d && text(d.status) !== 'cancelled') {
        activeDocIds.add(text(d.id));
      }
    }
    if (
      activeDocIds.size > 0 &&
      consumed.every((m) => activeDocIds.has(text(m.stockDocumentId)))
    ) {
      return { documentIds: [...activeDocIds] };
    }
  }
  const pendingConsumed = consumed.filter(
    (m) => !activeDocIds.has(text(m.stockDocumentId)),
  );
  const unitConfigs = await database.repository('prdUnitMaterials').findMany({
    filter: { unitId: text(report.unitId) },
    limit: 100,
  });
  const whBySku = new Map(
    unitConfigs.map((u) => [text(u.skuId), text(u.defaultWarehouseId)]),
  );
  const fallbackWh = warehouseId
    ? warehouseId
    : text(
        (
          await database.repository('warehouses').findOne({
            filter: { subjectId, status: 'active' },
          })
        )?.id,
      );
  const byWh = new Map<
    string,
    {
      materialRowIds: string[];
      skuId: string;
      quantity: string;
      unitId: string;
    }[]
  >();
  for (const m of pendingConsumed) {
    const sku = await database
      .repository('materialSkus')
      .findOne({ filter: { id: text(m.skuId) } });
    if (
      !sku?.baseUnitId ||
      text(sku.status) !== 'active' ||
      text(sku.managementMode) !== 'stock'
    ) {
      continue;
    }
    const whId = whBySku.get(text(m.skuId)) || fallbackWh;
    if (!whId) continue;
    const arr = byWh.get(whId) ?? [];
    arr.push({
      materialRowIds: [text(m.id)],
      skuId: text(m.skuId),
      quantity: text(m.quantity),
      unitId: text(sku.baseUnitId),
    });
    byWh.set(whId, arr);
  }
  if (!byWh.size) {
    if (allowEmpty) return { documentIds: [...activeDocIds] };
    throw new ApiError({
      status: 'INVALID_ARGUMENT',
      domain: 'slag',
      reason: 'WAREHOUSE_REQUIRED',
      message: '请先为原料/辅料配置默认仓库或启用至少一个仓库。',
    });
  }
  const unit = text(report.unitId)
    ? await database
        .repository('orgUnits')
        .findOne({ filter: { id: text(report.unitId) } })
    : null;
  const reportTitle = [
    text(unit?.name),
    text(report.reportDate),
    shiftLabel(text(report.shift)),
  ]
    .filter(Boolean)
    .join(' ');
  const access: WarehouseAccess =
    explicitAccess ??
    (await companyScopedWarehouseDraftAccess(
      database,
      subjectId,
      'productionIssue',
    ));
  const createdIds: string[] = [...activeDocIds];
  const now = new Date().toISOString();
  for (const [whId, lines] of byWh.entries()) {
    const doc = await warehouse.save(
      undefined,
      warehouseCreate.parse({
        requestKey: deterministicStockUuid(
          `shift-consume-out:${reportId}:v${text(report.version)}:${whId}`,
        ),
        content: {
          kind: 'productionIssue',
          subjectId,
          warehouseId: whId,
          occurredOn: text(report.reportDate),
          reason: `生产班报原料/辅料消耗 ${reportTitle}`,
          notes: `来源班报：${reportTitle}`,
          productionEvidence: {
            reference: reportId,
            title: `生产班报消耗 ${reportTitle}`,
            description:
              '由生产班报确认后自动生成原料/辅料消耗出库单，免二次审批，待仓库核对过账。',
            occurredOn: text(report.reportDate),
            shiftReportId: reportId,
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
      actor,
      access,
    );
    if (typeof doc.id === 'string' && doc.id) {
      createdIds.push(doc.id);
      for (const line of lines) {
        for (const matRowId of line.materialRowIds) {
          if (!matRowId) continue;
          await database.repository('prdShiftReportMaterials').updateOne({
            filter: { id: matRowId },
            values: {
              stockDocumentId: doc.id,
              updatedBy: actor.id,
              updatedAt: now,
            } as never,
          });
        }
      }
    }
  }
  return { documentIds: createdIds };
}

export async function cancelShiftReportStockDocuments(params: {
  database: DatabaseManager;
  warehouse: WarehouseService;
  actor: ProductionPrincipal;
  subjectId: string;
  reportId: string;
  reportVersion: number;
  reason: string;
  documents: readonly {
    id: string;
    kind: 'productionReceipt' | 'productionIssue';
    revision: number;
    lifecycleVersion: number;
  }[];
}) {
  const {
    database,
    warehouse,
    actor,
    subjectId,
    reportId,
    reportVersion,
    reason,
    documents,
  } = params;
  if (!documents.length) return;
  const accessByKind = new Map<
    'productionReceipt' | 'productionIssue',
    WarehouseAccess
  >();
  for (const doc of documents) {
    let access = accessByKind.get(doc.kind);
    if (!access) {
      access = await companyScopedWarehouseDraftAccess(
        database,
        subjectId,
        doc.kind,
      );
      accessByKind.set(doc.kind, access);
    }
    await warehouse.fire(
      doc.id,
      'cancel',
      {
        version: doc.revision,
        lifecycleVersion: doc.lifecycleVersion,
        reason: `生产班报作废联动取消：${reason}`.slice(0, 500),
        requestKey: deterministicStockUuid(
          `shift-void-cancel:${reportId}:v${reportVersion}:${doc.id}`,
        ),
      },
      actor,
      access,
    );
  }
}
