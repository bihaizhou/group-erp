import type {
  DatabaseConnection,
  FilterBuilder,
  RepositoryRecord,
} from '@nocobase/db';
import type { MaterialPolicies } from './material-service.js';
import { businessDate } from './business-date.js';
import {
  executionRepo as repo,
  executionCompany,
  executionText as text,
  executionJson as json,
} from './execution-access.js';
import {
  inventoryError as fail,
  stockMicros,
  stockQuantity,
} from './inventory-quantity.js';
import { materialIdFilter } from './material-filters.js';

const sourceKinds = {
  purchaseReceipt: [
    'purchaseOrders',
    'purchaseOrderLines',
    'orderId',
    'approved',
  ],
  salesShipment: ['salesOrders', 'salesOrderLines', 'orderId', 'approved'],
  issue: [
    'materialIssueRequests',
    'materialIssueRequestLines',
    'requestId',
    'approved',
  ],
  transferDispatch: [
    'stockTransfers',
    'stockTransferLines',
    'transferId',
    'approved',
  ],
  transferReceipt: [
    'stockTransfers',
    'stockTransferLines',
    'transferId',
    'approved',
  ],
  transferDiscrepancy: [
    'stockTransfers',
    'stockTransferLines',
    'transferId',
    'approved',
  ],
  purchaseReturn: [
    'stockDocuments',
    'stockDocumentLines',
    'documentId',
    'posted',
  ],
  salesReturn: ['stockDocuments', 'stockDocumentLines', 'documentId', 'posted'],
  issueReturn: ['stockDocuments', 'stockDocumentLines', 'documentId', 'posted'],
  reversal: ['stockDocuments', 'stockDocumentLines', 'documentId', 'posted'],
} as const;
export type WarehouseSourceKind = keyof typeof sourceKinds;
export const warehouseSourceKinds = Object.keys(
  sourceKinds,
) as WarehouseSourceKind[];

const dateOnly = (value: unknown, timeZone = 'Asia/Shanghai'): string | null => {
  if (!value) return null;
  if (value instanceof Date) return businessDate(timeZone, value);
  if (typeof value === 'string') return value.slice(0, 10) || null;
  return null;
};

const snapshotName = (value: unknown): string => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  return text((value as { name?: unknown }).name).trim();
};

/** Minimal business facade: no prices, identity payloads, HR or arbitrary JSON. */
export async function warehouseSources(
  c: DatabaseConnection,
  q: {
    kind: WarehouseSourceKind;
    subjectId: string;
    warehouseId: string;
    q: string;
    page: number;
    pageSize: number;
    sourceId?: string;
    excludeReserved?: boolean;
  },
  p: MaterialPolicies,
) {
  await executionCompany(c, q.subjectId, p);
  if (
    !(await repo(c, 'warehouses', p).exists({
      filter: { id: q.warehouseId, subjectId: q.subjectId },
    }))
  )
    return fail('STOCK_WAREHOUSE_UNAVAILABLE');
  const [table, lineTable, parent, status] = sourceKinds[q.kind],
    original = {
      purchaseReturn: 'purchaseReceipt',
      salesReturn: 'salesShipment',
      issueReturn: 'issue',
    }[q.kind as 'purchaseReturn' | 'salesReturn' | 'issueReturn'],
    filter = (f: FilterBuilder) =>
      f.and([
        f.string('subjectId').eq(q.subjectId),
        f.string('status').eq(status),
        ...(q.sourceId ? [f.string('id').eq(q.sourceId)] : []),
        // A discrepancy can be recorded at either end of the transfer.
        // Dispatch and receipt stay restricted to their respective warehouse.
        ...(table === 'materialIssueRequests'
          ? []
          : q.kind === 'transferDiscrepancy'
            ? [
                f.or([
                  f.string('warehouseId').eq(q.warehouseId),
                  f.string('destinationWarehouseId').eq(q.warehouseId),
                ]),
              ]
            : [
                f
                  .string(
                    q.kind === 'transferReceipt'
                      ? 'destinationWarehouseId'
                      : 'warehouseId',
                  )
                  .eq(q.warehouseId),
              ]),
        ...(original ? [f.string('kind').eq(original)] : []),
        ...(q.kind === 'reversal' ? [f.string('kind').ne('reversal')] : []),
        ...(q.q
          ? [f.string('code').includes(q.q, { mode: 'insensitive' })]
          : []),
      ]),
    scoped = repo(c, table, p),
    readPolicy = p[table]?.read,
    canSortField = (field: string) =>
      readPolicy === true ||
      (typeof readPolicy === 'object' &&
        Array.isArray(readPolicy.fields) &&
        readPolicy.fields.includes(field)),
    sortField = canSortField('updatedAt')
      ? 'updatedAt'
      : canSortField('createdAt')
        ? 'createdAt'
        : 'code';

  type Evaluated = {
    head: RepositoryRecord;
    available: boolean;
    postingId: string | null;
    projected: Record<string, unknown>[];
  };

  const evaluateHead = async (head: RepositoryRecord): Promise<Evaluated> => {
    if (typeof head.id !== 'string' || typeof head.code !== 'string')
      return fail('STOCK_FORBIDDEN');
    let available = table !== 'stockTransfers' || !!head.approvedVersionId;
    let postingId: string | null = null;
    if (table === 'stockDocuments') {
      const posting = await c
        .repository('stockPostings')
        .findOne({ filter: { documentId: head.id, subjectId: q.subjectId } });
      postingId = posting ? text(posting.id) || null : null;
      if (
        !posting ||
        (await c
          .repository('stockPostings')
          .exists({ filter: { reversesPostingId: text(posting.id) } }))
      )
        available = false;
    }
    const lines = await repo(c, lineTable, p).findMany({
        filter: { [parent]: head.id, subjectId: q.subjectId, status: 'active' },
        limit: 101,
        // Issue requester policies expose the business columns but not the
        // internal line order; sorting on it would reject the whole source list.
        sort:
          lineTable === 'materialIssueRequestLines'
            ? (s) => [s.field('id').asc()]
            : (s) => [s.field('lineNo').asc()],
      }),
      projected: Record<string, unknown>[] = [];
    if (lines.length > 100) return fail('STOCK_LINES_INVALID');
    for (const line of lines) {
      if (
        [
          'id',
          'skuId',
          'baseUnitId',
          'baseQuantity',
          'unitId',
          'numeratorSnapshot',
          'denominatorSnapshot',
        ].some((key) => !(key in line))
      )
        return fail('STOCK_FORBIDDEN');
      let remaining = stockMicros(text(line.baseQuantity));
      if (table.endsWith('Orders'))
        remaining +=
          stockMicros(text(line.replacementQuantity)) -
          stockMicros(text(line.fulfilledQuantity)) -
          stockMicros(text(line.closedQuantity));
      if (table === 'materialIssueRequests') {
        const fulfillment = await c
          .repository('stockIssueFulfillments')
          .findOne({ filter: { id: text(line.id) } });
        remaining -= stockMicros(
          fulfillment ? text(fulfillment.issuedQuantity) : '0',
        );
      }
      if (
        q.excludeReserved &&
        (table === 'salesOrders' || table === 'materialIssueRequests')
      ) {
        const reservations = await c.repository('stockReservations').findMany({
          filter:
            table === 'salesOrders'
              ? { sourceKind: 'sales', salesOrderLineId: text(line.id) }
              : { sourceKind: 'issue', issueRequestLineId: text(line.id) },
          limit: 1001,
        });
        const held = reservations.reduce(
          (sum, row) => sum + stockMicros(text(row.remainingQuantity)),
          0n,
        );
        remaining -= held;
      }
      if (table === 'stockTransfers')
        remaining =
          q.kind === 'transferDispatch'
            ? remaining - stockMicros(text(line.dispatchedQuantity))
            : stockMicros(text(line.dispatchedQuantity)) -
              stockMicros(text(line.receivedQuantity)) -
              stockMicros(text(line.discrepancyQuantity));
      if (table === 'stockDocuments')
        remaining -= stockMicros(text(line.returnedQuantity));
      projected.push(
        json({
          id: line.id,
          skuId: line.skuId,
          baseUnitId: line.baseUnitId,
          unitId: line.unitId,
          unitRuleId: line.unitRuleId ?? null,
          quantity: line.quantity ?? line.requestedQuantity,
          baseQuantity: line.baseQuantity,
          numeratorSnapshot: line.numeratorSnapshot,
          denominatorSnapshot: line.denominatorSnapshot,
          conversionMode: text(line.conversionModeSnapshot) || 'exact',
          variancePercent: text(line.variancePercentSnapshot) || null,
          materialSnapshot: line.materialSnapshot ?? {},
          quality: line.quality ?? 'qualified',
          remainingQuantity: stockQuantity(remaining > 0n ? remaining : 0n),
        }),
      );
    }
    return { head, available, postingId, projected };
  };

  const offset = (q.page - 1) * q.pageSize;
  const selected: Evaluated[] = [];
  let total = 0;

  if (q.sourceId) {
    const heads = await scoped.findMany({
      filter,
      limit: q.pageSize,
      offset,
      sort: (s) => [s.field(sortField).desc(), s.field('id').desc()],
    });
    for (const head of heads) {
      selected.push(await evaluateHead(head));
    }
    total = await scoped.count({ filter });
  } else {
    // Picker browse mode: filter out unavailable or fully exhausted heads
    // before slicing the requested page so the user never sees dead sources.
    const batchSize = 100;
    const maxScan = 2000;
    for (let scanOffset = 0; scanOffset < maxScan; scanOffset += batchSize) {
      const batch = await scoped.findMany({
        filter,
        limit: batchSize,
        offset: scanOffset,
        sort: (s) => [s.field(sortField).desc(), s.field('id').desc()],
      });
      for (const head of batch) {
        const evaluated = await evaluateHead(head);
        if (!evaluated.available) continue;
        if (
          q.kind !== 'reversal' &&
          !evaluated.projected.some(
            (line) => text(line.remainingQuantity) !== '0',
          )
        )
          continue;
        if (total >= offset && selected.length < q.pageSize) {
          selected.push(evaluated);
        }
        total += 1;
      }
      if (batch.length < batchSize) break;
    }
  }

  // Enrich only the selected page items with display-only metadata.
  const linkedPoIds = new Set<string>();
  const linkedSoIds = new Set<string>();
  const linkedIssueIds = new Set<string>();
  const partnerIds = new Set<string>();
  const employeeIds = new Set<string>();
  const warehouseIds = new Set<string>();
  if (q.warehouseId) warehouseIds.add(q.warehouseId);

  for (const { head } of selected) {
    if (table === 'purchaseOrders' || table === 'salesOrders') {
      if (!snapshotName(head.partnerSnapshot) && text(head.partnerId)) {
        partnerIds.add(text(head.partnerId));
      }
    } else if (table === 'materialIssueRequests') {
      if (text(head.requesterEmployeeId))
        employeeIds.add(text(head.requesterEmployeeId));
      if (text(head.recipientEmployeeId))
        employeeIds.add(text(head.recipientEmployeeId));
    } else if (table === 'stockDocuments') {
      if (text(head.purchaseOrderId))
        linkedPoIds.add(text(head.purchaseOrderId));
      if (text(head.salesOrderId)) linkedSoIds.add(text(head.salesOrderId));
      if (text(head.issueRequestId))
        linkedIssueIds.add(text(head.issueRequestId));
    }
    if (text(head.warehouseId)) warehouseIds.add(text(head.warehouseId));
    if (text(head.destinationWarehouseId))
      warehouseIds.add(text(head.destinationWarehouseId));
  }

  const fetchMap = async (
    targetTable: string,
    ids: Set<string>,
  ): Promise<Map<string, RepositoryRecord>> => {
    const list = [...ids].filter(Boolean);
    if (!list.length) return new Map();
    const rows = await c.repository(targetTable).findMany({
      filter: (f) => materialIdFilter(f, 'id', list),
      limit: list.length,
    });
    return new Map(rows.map((row) => [text(row.id), row]));
  };

  const [linkedPos, linkedSos, linkedIssues] = await Promise.all([
    fetchMap('purchaseOrders', linkedPoIds),
    fetchMap('salesOrders', linkedSoIds),
    fetchMap('materialIssueRequests', linkedIssueIds),
  ]);

  for (const order of [...linkedPos.values(), ...linkedSos.values()]) {
    if (!snapshotName(order.partnerSnapshot) && text(order.partnerId)) {
      partnerIds.add(text(order.partnerId));
    }
  }
  for (const issue of linkedIssues.values()) {
    if (text(issue.requesterEmployeeId))
      employeeIds.add(text(issue.requesterEmployeeId));
    if (text(issue.recipientEmployeeId))
      employeeIds.add(text(issue.recipientEmployeeId));
  }

  const [partnersById, employeesById, warehousesById] = await Promise.all([
    fetchMap('businessPartners', partnerIds),
    fetchMap('personnelEmployees', employeeIds),
    fetchMap('warehouses', warehouseIds),
  ]);

  const partnerNameFor = (order: RepositoryRecord | undefined): string | null => {
    if (!order) return null;
    const fromSnap = snapshotName(order.partnerSnapshot);
    if (fromSnap) return fromSnap;
    const partner = partnersById.get(text(order.partnerId));
    return partner ? text(partner.name).trim() || null : null;
  };

  const employeeNameFor = (id: unknown): string | null => {
    const emp = employeesById.get(text(id));
    return emp ? text(emp.name).trim() || null : null;
  };

  const warehouseNameFor = (id: unknown): string | null => {
    const wh = warehousesById.get(text(id));
    return wh ? text(wh.name).trim() || null : null;
  };

  const data = selected.map(({ head, available, postingId, projected }) => {
    let counterpartyName: string | null = null;
    let applicantName: string | null = null;
    let recipientName: string | null = null;
    if (table === 'purchaseOrders' || table === 'salesOrders') {
      counterpartyName = partnerNameFor(head);
    } else if (table === 'materialIssueRequests') {
      applicantName = employeeNameFor(head.requesterEmployeeId);
      recipientName = employeeNameFor(head.recipientEmployeeId);
    } else if (table === 'stockDocuments') {
      if (text(head.purchaseOrderId)) {
        counterpartyName = partnerNameFor(
          linkedPos.get(text(head.purchaseOrderId)),
        );
      } else if (text(head.salesOrderId)) {
        counterpartyName = partnerNameFor(
          linkedSos.get(text(head.salesOrderId)),
        );
      }
      if (text(head.issueRequestId)) {
        const issue = linkedIssues.get(text(head.issueRequestId));
        if (issue) {
          applicantName = employeeNameFor(issue.requesterEmployeeId);
          recipientName = employeeNameFor(issue.recipientEmployeeId);
        }
      }
    }
    const warehouseId = text(head.warehouseId) || q.warehouseId;
    const destinationWarehouseId = text(head.destinationWarehouseId) || null;
    const occurredOn =
      table === 'materialIssueRequests'
        ? (dateOnly(head.neededOn) ??
          dateOnly(head.approvedAt) ??
          dateOnly(head.createdAt))
        : dateOnly(head.occurredOn);

    return json({
      id: head.id,
      code: head.code,
      available,
      subjectId: head.subjectId,
      warehouseId,
      destinationWarehouseId,
      warehouseName: warehouseNameFor(warehouseId),
      destinationWarehouseName: destinationWarehouseId
        ? warehouseNameFor(destinationWarehouseId)
        : null,
      counterpartyName,
      applicantName,
      recipientName,
      occurredOn,
      status: head.status,
      revision: head.revision,
      lifecycleVersion: head.lifecycleVersion,
      versionId: head.approvedVersionId ?? null,
      postingId,
      lines: projected,
    });
  });

  return {
    data,
    meta: {
      page: q.page,
      pageSize: q.pageSize,
      total,
    },
  };
}
