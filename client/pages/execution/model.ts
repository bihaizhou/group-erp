import { randomUuid } from '#lib/random-id';
export const executionPages = [
  {
    kind: 'purchaseOrders',
    base: '/functions/procurement/orders',
    api: 'procurement/orders',
    resource: 'procurement.orders',
    page: 'procurement-orders',
  },
  {
    kind: 'salesOrders',
    base: '/functions/sales/orders',
    api: 'sales/orders',
    resource: 'sales.orders',
    page: 'sales-orders',
  },
  {
    kind: 'inbounds',
    base: '/functions/warehouse/inbounds',
    api: 'warehouse/documents',
    resource: 'warehouse.documents',
    page: 'warehouse-inbounds',
  },
  {
    kind: 'outbounds',
    base: '/functions/warehouse/outbounds',
    api: 'warehouse/documents',
    resource: 'warehouse.documents',
    page: 'warehouse-outbounds',
  },
  {
    kind: 'stockTransfers',
    base: '/functions/warehouse/transfers',
    api: 'warehouse/transfers',
    resource: 'warehouse.transfers',
    page: 'warehouse-transfers',
  },
  {
    kind: 'stockCounts',
    base: '/functions/warehouse/counts',
    api: 'warehouse/counts',
    resource: 'warehouse.counts',
    page: 'warehouse-counts',
  },
] as const;
export type ExecutionPage = (typeof executionPages)[number];
// A child form loads its own source document. Its parent should not fetch
// history and versions until it is visible again. Dialogs keep the detail.
export function executionDetailCovered(pathname: string, detailPath: string) {
  const parent = detailPath.replace(/\/$/u, '');
  if (!pathname.startsWith(`${parent}/`)) return false;
  const child = pathname.slice(parent.length + 1).replace(/\/$/u, '');
  return (
    /^(?:documents|versions|related)\//u.test(child) ||
    /^(?:copy|edit)$/u.test(child) ||
    /^(?:receipts|shipments|dispatch|receive|discrepancy|reversal|returns)\/new$/u.test(
      child,
    )
  );
}

export const pageFor = (pathname: string) => {
  const child = /\/(receipts|shipments|documents)\/(?!new(?:\/|$))[^/]+/u.exec(
    pathname,
  );
  if (child)
    return executionPages.find(
      (page) =>
        page.kind ===
        (child[1] === 'shipments' ||
        (child[1] === 'documents' &&
          pathname.startsWith('/functions/sales/orders/'))
          ? 'outbounds'
          : 'inbounds'),
    )!;
  return executionPages.find(
    (page) => pathname === page.base || pathname.startsWith(`${page.base}/`),
  )!;
};
export const isOrder = (page: ExecutionPage) =>
  page.kind === 'purchaseOrders' || page.kind === 'salesOrders';
export const isWarehouse = (page: ExecutionPage) =>
  page.kind === 'inbounds' || page.kind === 'outbounds';

export const canCopyExecution = (page: ExecutionPage, status?: string) =>
  (page.kind !== 'stockCounts' && page.kind !== 'stockTransfers') ||
  status === 'cancelled';

export const sourceIsExhausted = (
  lines: ReadonlyArray<Pick<SourceLine, 'remainingQuantity'>>,
) =>
  lines.length > 0 &&
  lines.every((item) => /^0(?:\.0+)?$/.test(item.remainingQuantity));

// The router shares child paths across lists. A stale link must follow the
// same rules as the actions on the actual source document.
export function canStartDocument(
  parent: ExecutionPage,
  operation: string,
  source: { status: string; kind?: string | null },
) {
  if (isOrder(parent)) {
    return (
      source.status === 'approved' &&
      operation ===
        (parent.kind === 'purchaseOrders' ? 'receipts' : 'shipments')
    );
  }
  if (parent.kind === 'stockTransfers') {
    return (
      source.status === 'approved' &&
      ['dispatch', 'receive', 'discrepancy'].includes(operation)
    );
  }
  if (!isWarehouse(parent) || source.status !== 'posted' || !source.kind)
    return false;
  return operation === 'reversal'
    ? source.kind !== 'reversal'
    : operation === 'returns' &&
        ['purchaseReceipt', 'salesShipment', 'issue'].includes(source.kind);
}
export const inboundKinds = [
  'purchaseReceipt',
  'productionReceipt',
  'salesReturn',
  'issueReturn',
  'transferReceipt',
  'initial',
  'qualityTransfer',
] as const;
export const outboundKinds = [
  'salesShipment',
  'purchaseReturn',
  'issue',
  'productionIssue',
  'transferDispatch',
  'loss',
] as const;
export type DocumentKind =
  | (typeof inboundKinds)[number]
  | (typeof outboundKinds)[number]
  | 'qualityTransfer'
  | 'transferDiscrepancy'
  | 'reversal'
  | 'countAdjustment';
export const sourceField: Partial<Record<DocumentKind, string>> = {
  purchaseReceipt: 'purchaseOrderId',
  salesShipment: 'salesOrderId',
  issue: 'issueRequestId',
  purchaseReturn: 'originalDocumentId',
  salesReturn: 'originalDocumentId',
  issueReturn: 'originalDocumentId',
  transferDispatch: 'transferId',
  transferReceipt: 'transferId',
  transferDiscrepancy: 'transferId',
  reversal: 'originalDocumentId',
};
export const sourceLineField: Partial<Record<DocumentKind, string>> = {
  purchaseReceipt: 'purchaseOrderLineId',
  salesShipment: 'salesOrderLineId',
  issue: 'issueRequestLineId',
  purchaseReturn: 'originalLineId',
  salesReturn: 'originalLineId',
  issueReturn: 'originalLineId',
  transferDispatch: 'transferLineId',
  transferReceipt: 'transferLineId',
  transferDiscrepancy: 'transferLineId',
  qualityTransfer: 'sourceBalanceId',
};
export interface Choice {
  id: string;
  code?: string;
  name?: string;
  availability?: string;
}
export interface Page<T> {
  data: T[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    businessDate?: string;
  };
}
// A link may point beyond the first page. Only a complete version list
// proves that a version is absent, including on exempt warehouse receipts.
export function missingExecutionVersion(
  versions: Page<{ id: string }> | undefined,
  versionId: string | undefined,
) {
  return (
    !!versionId &&
    !!versions &&
    versions.meta.page === 1 &&
    versions.data.length === versions.meta.total &&
    !versions.data.some((version) => version.id === versionId)
  );
}
export interface Selection {
  kind: 'known';
  subjectId: string;
  skuId: string;
  unitId: string;
  unitRuleId?: string;
  quantity: string;
  baseQuantity?: string;
}
export interface Snapshot {
  code?: string;
  name?: string;
  standardName?: string;
  unitName?: string;
  baseUnitName?: string;
  specification?: string;
  attributeValues?: Record<string, string>;
}
export interface Allocation {
  requestId: string;
  requestLineId: string;
  requestVersionId: string;
  baseQuantity: string;
}
export interface InputLine {
  id: string;
  selection?: Selection;
  quantity?: string;
  baseQuantity?: string;
  notes: string;
  quality?: 'qualified' | 'inspection' | 'frozen';
  targetQuality?: 'qualified' | 'inspection' | 'frozen';
  condition?: string;
  rejectedQuantity?: string;
  replenishmentRequested?: boolean;
  unitPrice?: string | null;
  allocations?: Allocation[];
  purchaseOrderLineId?: string;
  salesOrderLineId?: string;
  issueRequestLineId?: string;
  transferLineId?: string;
  originalLineId?: string;
  sourceBalanceId?: string;
  skuId?: string;
  actualQuantity?: string | null;
  reason?: string;
}
export interface StoredLine extends InputLine {
  skuId: string;
  baseUnitId: string;
  unitId: string;
  unitRuleId?: string;
  quantity: string;
  baseQuantity: string;
  conversionModeSnapshot?: 'exact' | 'reference' | null;
  variancePercentSnapshot?: string | null;
  amount?: string | null;
  materialSnapshot: Snapshot;
  selectionInput: InputLine;
  fulfilledQuantity?: string;
  returnedQuantity?: string;
  replacementQuantity?: string;
  closedQuantity?: string;
  dispatchedQuantity?: string;
  receivedQuantity?: string;
  discrepancyQuantity?: string;
  baselineQuantity?: string;
  actualQuantity?: string | null;
  sourceSnapshot?: {
    kind: string;
    id: string;
    code: string;
    versionId: string;
    baseQuantity?: string;
    quantity?: string;
  };
  revision: number;
}
export interface ExecutionRecord {
  id: string;
  code: string;
  subjectId: string;
  warehouseId: string;
  kind?: DocumentKind;
  destinationWarehouseId?: string;
  partnerId?: string;
  currency?: string;
  taxRate?: string | null;
  totalAmount?: string | null;
  sourceChannel?: 'manual' | 'import' | 'api' | 'device';
  sourceRef?: string | null;
  sourceDoc?: string | null;
  onBehalfOf?: string | null;
  period?: string | null;
  deliveryOn?: string | null;
  deliveryTerms?: string;
  occurredOn: string;
  reason: string;
  notes: string;
  status:
    'draft' | 'counting' | 'pending' | 'approved' | 'posted' | 'cancelled';
  revision: number;
  lifecycleVersion: number;
  contentVersion: number;
  updatedAt: string;
  baselineAt?: string | null;
  purchaseOrderId?: string;
  salesOrderId?: string;
  issueRequestId?: string;
  transferId?: string;
  originalDocumentId?: string;
  originalPostingId?: string;
  initializationReference?: string;
  productionEvidence?: ProductionEvidence;
  lossEvidence?: string;
  inspectionEvidence?: string;
  evidence?: string;
  lines: StoredLine[];
  linesRestricted?: boolean;
  demandMode?: 'request' | 'temporary' | null;
  temporaryReason?: string | null;
  demand?: {
    order: { id: string; code: string };
    mode: 'request' | 'temporary' | null;
    temporaryReason: string | null;
    items: {
      requestId: string;
      requestCode: string | null;
      requestLineId: string;
      orderLineId: string;
      materialName: string | null;
      allocatedBaseQuantity: string;
      receivedBaseQuantity: string;
    }[];
  } | null;
  review?: ReviewContext;
  allocations?: {
    restricted: boolean;
    items: {
      id: string;
      orderLineId: string;
      status: string;
      baseQuantity: string;
      source: {
        id: string;
        code: string;
        versionId: string;
        lineId: string;
        baseQuantity: string;
        materialSnapshot: Snapshot;
      };
    }[];
  };
  display: {
    company: Choice | null;
    warehouse: Choice | null;
    destinationWarehouse: Choice | null;
    partner: Choice | null;
    issueRequest?: {
      id: string;
      code: string;
      fulfillmentStatus: string | null;
    } | null;
    recipient?: Choice | null;
  };
}
export interface ReviewContext {
  restricted: boolean;
  tasks?: {
    id: string;
    round: number;
    status: string;
    createdAt?: string | null;
    decidedAt?: string | null;
    reason?: string;
    reviewers: { id: string; name: string | null }[];
    parameterSnapshot?: {
      revision?: number | null;
      references: {
        group: number;
        type: 'position' | 'user';
        name: string | null;
        code: string | null;
      }[];
    } | null;
  }[];
}
const amount = (value: string | undefined) => {
  if (value === undefined || !/^(0|[1-9]\d*)(\.\d{1,6})?$/u.test(value))
    return undefined;
  const [w, f = ''] = value.split('.');
  return BigInt(w) * 1000000n + BigInt(f.padEnd(6, '0'));
};
const decimal = (value: bigint) => {
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}${absolute / 1000000n}.${String(absolute % 1000000n).padStart(6, '0')}`
    .replace(/0+$/u, '')
    .replace(/\.$/u, '');
};
/** Read-only facts are computed for this one SKU line, never across materials. */
export function lineFacts(line: StoredLine) {
  const planned = amount(line.baseQuantity),
    fulfilled = amount(line.fulfilledQuantity),
    returned = amount(line.returnedQuantity),
    replacement = amount(line.replacementQuantity),
    closed = amount(line.closedQuantity),
    dispatched = amount(line.dispatchedQuantity),
    received = amount(line.receivedQuantity),
    discrepancy = amount(line.discrepancyQuantity);
  return {
    net:
      fulfilled !== undefined && returned !== undefined
        ? decimal(fulfilled - returned)
        : undefined,
    remaining:
      planned !== undefined &&
      fulfilled !== undefined &&
      replacement !== undefined &&
      closed !== undefined
        ? decimal(planned + replacement - fulfilled - closed)
        : undefined,
    transferRemaining:
      planned !== undefined &&
      received !== undefined &&
      discrepancy !== undefined
        ? decimal(planned - received - discrepancy)
        : undefined,
    transit:
      dispatched !== undefined &&
      received !== undefined &&
      discrepancy !== undefined
        ? decimal(dispatched - received - discrepancy)
        : undefined,
  };
}
export function exceedsReleaseBalance(quantity: string, remaining?: string) {
  const entered = amount(quantity);
  const balance = amount(remaining);
  return entered !== undefined && balance !== undefined && entered > balance;
}

export function reservationQuantityError(
  quantity: string,
  remaining: string | undefined,
  release: boolean,
) {
  if (
    !/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/u.test(quantity) ||
    !/[1-9]/u.test(quantity)
  )
    return 'quantityInvalid';
  if (exceedsReleaseBalance(quantity, remaining))
    return release ? 'releaseOverBalance' : 'reserveOverBalance';
  return undefined;
}

export function quantityDifference(
  actual: string | null | undefined,
  baseline: string | undefined,
) {
  const a = amount(actual ?? undefined),
    b = amount(baseline);
  return a !== undefined && b !== undefined ? decimal(a - b) : undefined;
}
/** Convert a base-unit remaining quantity into the source line's packaged unit when exact conversion applies. */
export function exactSourceQuantity(
  remainingBase: string,
  numerator?: string | null,
  denominator?: string | null,
): string | undefined {
  const base = amount(remainingBase);
  if (base === undefined || base <= 0n) return undefined;
  if (!numerator || !denominator || numerator === denominator)
    return remainingBase;
  const num = amount(numerator),
    den = amount(denominator);
  if (num === undefined || den === undefined || num <= 0n || den <= 0n)
    return undefined;
  const scaled = base * den;
  if (scaled % num !== 0n) return undefined;
  return decimal(scaled / num);
}
export const isWeightUnit = (unit?: string) =>
  /^(吨|吨位|公吨|千克|公斤|t|kg|ton|tonne)$/i.test(unit?.trim() ?? '');
export function buildSourceInputLine(
  kind: DocumentKind,
  value: SourceLine,
): InputLine | undefined {
  const field = sourceLineField[kind];
  if (!field) return undefined;
  const defaultRemaining =
    value.remainingQuantity && value.remainingQuantity !== '0'
      ? value.remainingQuantity
      : '';
  const isReturnKind = [
    'purchaseReturn',
    'salesReturn',
    'issueReturn',
  ].includes(kind);
  const weighed =
    kind === 'salesShipment' &&
    isWeightUnit(
      value.conversionMode === 'reference'
        ? value.materialSnapshot?.baseUnitName
        : (value.materialSnapshot?.unitName ??
            value.materialSnapshot?.baseUnitName),
    );
  let prefillQty = '';
  if (value.conversionMode === 'reference') {
    prefillQty = isReturnKind ? defaultRemaining : '';
  } else if (defaultRemaining) {
    if (defaultRemaining === value.baseQuantity && value.quantity) {
      prefillQty = value.quantity;
    } else {
      prefillQty =
        exactSourceQuantity(
          defaultRemaining,
          value.numeratorSnapshot,
          value.denominatorSnapshot,
        ) ?? '';
    }
  }
  return {
    id: randomUuid(),
    [field]: value.id,
    quantity: weighed ? '' : prefillQty,
    quality:
      kind === 'salesReturn' ? 'inspection' : (value.quality ?? 'qualified'),
    notes: '',
    condition: '',
    rejectedQuantity: '0',
    replenishmentRequested: false,
    ...(value.conversionMode === 'reference' &&
    (kind === 'purchaseReceipt' || kind === 'salesShipment')
      ? { baseQuantity: weighed ? '' : defaultRemaining }
      : {}),
  };
}
export interface ProductionEvidence {
  shiftReportId?: string;
  reference: string;
  title: string;
  description: string;
  occurredOn: string;
}
export interface Draft {
  subjectId: string;
  warehouseId: string;
  destinationWarehouseId: string;
  partnerId: string;
  occurredOn: string;
  currency: string;
  taxRate: string;
  sourceRef: string;
  sourceDoc: string;
  period: string;
  deliveryOn: string;
  deliveryTerms: string;
  reason: string;
  notes: string;
  demandMode: '' | 'request' | 'temporary';
  temporaryReason: string;
  kind: DocumentKind;
  sourceId: string;
  originalPostingId: string;
  initializationReference: string;
  productionEvidence: ProductionEvidence;
  lossEvidence: string;
  inspectionEvidence: string;
  evidence: string;
  lines: InputLine[];
}
export interface Capability {
  visible: boolean;
  enabled: boolean;
  reason?: string | null;
}
export interface Capabilities {
  typeAllowed?: boolean;
  linkedShift?: boolean;
  requiresReview?: boolean;
  recordRevision: number;
  lifecycleVersion: number;
  alreadyReversed?: boolean;
  actions: Record<string, Capability>;
}
export interface SourceLine {
  id: string;
  skuId: string;
  baseUnitId: string;
  unitId: string;
  unitRuleId?: string | null;
  quantity: string;
  baseQuantity: string;
  numeratorSnapshot?: string;
  denominatorSnapshot?: string;
  conversionMode?: 'exact' | 'reference';
  variancePercent?: string | null;
  remainingQuantity: string;
  materialSnapshot: Snapshot;
  quality: 'qualified' | 'inspection' | 'frozen';
}
export interface Source extends Choice {
  subjectId: string;
  warehouseId: string;
  destinationWarehouseId?: string | null;
  warehouseName?: string | null;
  destinationWarehouseName?: string | null;
  counterpartyName?: string | null;
  applicantName?: string | null;
  recipientName?: string | null;
  occurredOn?: string | null;
  status: string;
  revision: number;
  lifecycleVersion: number;
  versionId?: string;
  postingId?: string;
  lines: SourceLine[];
  available?: boolean;
}

export function sourcePrimaryParty(
  source: Pick<
    Source,
    | 'counterpartyName'
    | 'applicantName'
    | 'recipientName'
    | 'warehouseName'
    | 'destinationWarehouseName'
  >,
): string {
  if (source.counterpartyName?.trim()) return source.counterpartyName.trim();
  const applicant = source.applicantName?.trim() ?? '';
  const recipient = source.recipientName?.trim() ?? '';
  if (applicant || recipient) {
    if (applicant && recipient && applicant !== recipient) {
      return `${applicant} / ${recipient}`;
    }
    return recipient || applicant;
  }
  const from = source.warehouseName?.trim() ?? '';
  const to = source.destinationWarehouseName?.trim() ?? '';
  if (from && to) return `${from} → ${to}`;
  return '';
}

export function formatSourceReason(
  kindLabel: string,
  source: Pick<
    Source,
    | 'code'
    | 'counterpartyName'
    | 'applicantName'
    | 'recipientName'
    | 'warehouseName'
    | 'destinationWarehouseName'
    | 'lines'
  >,
): string {
  const party = sourcePrimaryParty(source);
  const open = (source.lines ?? []).filter((line) => !sourceIsExhausted([line]));
  const summaryLines = open.length > 0 ? open : (source.lines ?? []);
  const topNames = summaryLines
    .slice(0, 2)
    .map(
      (line) =>
        line.materialSnapshot?.name ||
        line.materialSnapshot?.standardName ||
        line.materialSnapshot?.code ||
        '',
    )
    .filter(Boolean);
  const summary = topNames.length
    ? `${topNames.join(' / ')}${summaryLines.length > 2 ? ` +${summaryLines.length - 2}` : ''}`
    : '';
  const header = [kindLabel, party, source.code].filter(Boolean).join(' · ');
  return summary ? `${header}（${summary}）` : header;
}

export function computeTaxBreakdown(
  totalAmount: string | number | null | undefined,
  taxRate: string | null | undefined,
): { gross: number; net: number; tax: number; rate: number } | null {
  if (
    totalAmount === null ||
    totalAmount === undefined ||
    totalAmount === '' ||
    taxRate === null ||
    taxRate === undefined ||
    taxRate === ''
  )
    return null;
  const gross = Number(totalAmount);
  const rate = Number(taxRate);
  if (!Number.isFinite(gross) || !Number.isFinite(rate) || rate < 0) return null;
  const net = Math.round((gross / (1 + rate / 100)) * 100) / 100;
  const tax = Math.round((gross - net) * 100) / 100;
  return { gross, net, tax, rate };
}
export const newLine = (subjectId: string): InputLine => ({
  id: randomUuid(),
  selection: { kind: 'known', subjectId, skuId: '', unitId: '', quantity: '' },
  notes: '',
  unitPrice: null,
  allocations: [],
  quality: 'qualified',
});
export const blankDraft = (subjectId = '', date = ''): Draft => ({
  subjectId,
  warehouseId: '',
  destinationWarehouseId: '',
  partnerId: '',
  occurredOn: date,
  currency: 'CNY',
  taxRate: '',
  sourceRef: '',
  sourceDoc: '',
  period: '',
  deliveryOn: '',
  deliveryTerms: '',
  reason: '',
  notes: '',
  demandMode: '',
  temporaryReason: '',
  kind: 'purchaseReceipt',
  sourceId: '',
  originalPostingId: '',
  initializationReference: '',
  productionEvidence: {
    reference: '',
    title: '',
    description: '',
    occurredOn: date,
  },
  lossEvidence: '',
  inspectionEvidence: '',
  evidence: '',
  lines: [],
});
export function recordDraft(row: ExecutionRecord): Draft {
  // A reversal references the original posting as a whole. Its stored rows
  // contain originalLineId only and have no editable quantity.
  const editableLines = row.kind === 'reversal' ? [] : row.lines;
  const value = {
    ...blankDraft(row.subjectId, row.occurredOn),
    ...Object.fromEntries(
      [
        'warehouseId',
        'destinationWarehouseId',
        'partnerId',
        'currency',
        'taxRate',
        'sourceRef',
        'sourceDoc',
        'period',
        'deliveryOn',
        'deliveryTerms',
        'reason',
        'notes',
        'demandMode',
        'temporaryReason',
        'kind',
        'originalPostingId',
        'initializationReference',
        'productionEvidence',
        'lossEvidence',
        'inspectionEvidence',
        'evidence',
      ]
        .filter((key) => row[key as keyof ExecutionRecord] != null)
        .map((key) => [key, row[key as keyof ExecutionRecord]]),
    ),
    lines: editableLines.map((line) =>
      line.baselineQuantity !== undefined
        ? {
            id: line.id,
            skuId: line.skuId,
            quality: line.quality,
            actualQuantity: line.actualQuantity ?? null,
            reason: line.reason ?? '',
            notes: line.notes,
          }
        : structuredClone(line.selectionInput),
    ),
  };
  if (row.kind) {
    const source = row[sourceField[row.kind] as keyof ExecutionRecord];
    value.sourceId = typeof source === 'string' ? source : '';
  }
  return value;
}
export function copiedLines(
  page: ExecutionPage,
  lines: InputLine[],
): InputLine[] {
  if (page.kind === 'stockCounts') return [];
  return lines.map((line) => ({
    ...line,
    id: randomUuid(),
    // The old order still owns its demand. A copy must claim a new allocation.
    ...(page.kind === 'purchaseOrders' ? { allocations: [] } : {}),
  }));
}

export function unchangedCopyQuantity(line: InputLine, baseline: InputLine[]) {
  if (!line.selection || line.allocations?.length) return false;
  const original = baseline.find((entry) => entry.id === line.id);
  return !!original && same(original.selection, line.selection);
}

export function requestContent(page: ExecutionPage, draft: Draft) {
  const common = {
    subjectId: draft.subjectId,
    warehouseId: draft.warehouseId,
    occurredOn: draft.occurredOn,
    reason: draft.reason,
    notes: draft.notes,
  };
  if (isOrder(page))
    return {
      ...common,
      partnerId: draft.partnerId,
      sourceChannel: 'manual',
      sourceRef: draft.sourceRef.trim() || null,
      sourceDoc: draft.sourceDoc.trim() || null,
      period:
        draft.period.trim() ||
        (draft.occurredOn ? draft.occurredOn.slice(0, 7) : null),
      currency: draft.currency.trim().toUpperCase(),
      ...(page.kind === 'purchaseOrders'
        ? { taxRate: draft.taxRate.trim() || null }
        : {}),
      deliveryOn: draft.deliveryOn || null,
      deliveryTerms: draft.deliveryTerms,
      demandMode: draft.demandMode || null,
      temporaryReason: draft.temporaryReason.trim() || null,
      lines: draft.lines.map((line) => ({
        id: line.id,
        selection: line.selection,
        notes: line.notes,
        unitPrice: line.unitPrice ?? null,
        allocations: line.allocations ?? [],
      })),
    };
  if (page.kind === 'stockTransfers')
    return {
      ...common,
      destinationWarehouseId: draft.destinationWarehouseId,
      lines: draft.lines.map((line) => ({
        id: line.id,
        selection: line.selection,
        notes: line.notes,
      })),
    };
  if (page.kind === 'stockCounts')
    return {
      ...common,
      ...(draft.lines.length
        ? {
            lines: draft.lines.map((line) => ({
              id: line.id,
              skuId: line.skuId,
              quality: line.quality,
              actualQuantity: line.actualQuantity ?? null,
              reason: line.reason ?? '',
              notes: line.notes,
            })),
          }
        : {}),
    };
  const kind = draft.kind,
    field = sourceField[kind],
    body: Record<string, unknown> = {
      ...common,
      kind,
      ...(field ? { [field]: draft.sourceId } : {}),
    };
  if (kind === 'reversal')
    return {
      ...body,
      originalPostingId: draft.originalPostingId,
      evidence: draft.evidence,
    };
  if (['productionReceipt', 'productionIssue'].includes(kind))
    body.productionEvidence = draft.productionEvidence;
  if (kind === 'initial')
    body.initializationReference = draft.initializationReference;
  if (kind === 'loss') body.lossEvidence = draft.lossEvidence;
  if (kind === 'qualityTransfer')
    body.inspectionEvidence = draft.inspectionEvidence;
  if (kind === 'transferDiscrepancy') body.evidence = draft.evidence;
  body.lines = draft.lines.map((line) => {
    const result: Record<string, unknown> = { id: line.id, notes: line.notes };
    if (
      ['initial', 'productionReceipt', 'productionIssue', 'loss'].includes(kind)
    )
      return {
        ...result,
        selection: line.selection,
        quality: line.quality,
        ...(kind === 'initial'
          ? { unitPrice: line.unitPrice?.trim() || null }
          : {}),
      };
    const lineField = sourceLineField[kind];
    if (lineField) result[lineField] = line[lineField as keyof InputLine];
    result.quantity = line.quantity;
    if (
      (kind === 'purchaseReceipt' || kind === 'salesShipment') &&
      line.baseQuantity !== undefined
    )
      result.baseQuantity = line.baseQuantity;
    if (['purchaseReceipt', 'purchaseReturn', 'issueReturn'].includes(kind))
      result.quality = line.quality;
    if (kind === 'purchaseReceipt')
      result.rejectedQuantity = line.rejectedQuantity ?? '0';
    if (kind === 'purchaseReturn')
      result.replenishmentRequested = line.replenishmentRequested ?? false;
    if (kind === 'salesReturn' || kind === 'issueReturn')
      result.condition = line.condition ?? '';
    if (kind === 'qualityTransfer') result.targetQuality = line.targetQuality;
    return result;
  });
  return body;
}
export const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
export function warehouseLabel(row?: Choice | null) {
  return [row?.name, row?.code].filter(Boolean).join(' · ') || '—';
}
export function countSubmissionErrors(
  lines: InputLine[],
  original: StoredLine[],
) {
  const errors: Record<string, string> = {};
  const baseline = new Map(
    original.map((row) => [row.id, row.baselineQuantity ?? '0']),
  );
  for (const line of lines) {
    if (!line.actualQuantity?.trim()) {
      errors['line-' + line.id + '-quantity'] = 'countIncomplete';
      continue;
    }
    const diff = quantityDifference(
      line.actualQuantity,
      baseline.get(line.id) ?? '0',
    );
    if (diff !== undefined && diff !== '0' && !line.reason?.trim())
      errors['line-' + line.id + '-reason'] = 'countReasonRequired';
  }
  return errors;
}
// Compare scaled integers. Reference conversions use the warehouse's measured base quantity.
export function exceedsReceiptLimit(line: InputLine, ordered: SourceLine) {
  const limit = amount(ordered.remainingQuantity);
  const measured = ordered.conversionMode === 'reference';
  const qty = amount(measured ? line.baseQuantity : line.quantity);
  if (limit === undefined || qty === undefined) return false;
  if (measured) return qty > limit;
  if (
    ordered.unitId !== ordered.baseUnitId &&
    (!ordered.numeratorSnapshot || !ordered.denominatorSnapshot)
  )
    return false;
  const num = amount(ordered.numeratorSnapshot ?? '1'),
    den = amount(ordered.denominatorSnapshot ?? '1');
  return !!num && !!den && qty * num > limit * den;
}
export function validateDraft(
  page: ExecutionPage,
  draft: Draft,
  changeReason?: string,
  source?: Source,
) {
  const errors: Record<string, string> = {};
  for (const key of ['subjectId', 'warehouseId', 'occurredOn'] as const)
    if (!draft[key]) errors[key] = 'required';
  if (isOrder(page)) {
    if (!draft.partnerId) errors.partnerId = 'required';
    if (!/^[A-Za-z]{3}$/u.test(draft.currency))
      errors.currency = 'currencyInvalid';
  }
  if (page.kind === 'purchaseOrders') {
    const trimmedTax = draft.taxRate.trim();
    if (
      trimmedTax !== '' &&
      (!/^(0|[1-9]\d?)(\.\d{1,4})?$/u.test(trimmedTax) ||
        Number(trimmedTax) > 50)
    )
      errors.taxRate = 'taxRateInvalid';
    const allocated = draft.lines.some(
      (line) => (line.allocations?.length ?? 0) > 0,
    );
    if (!draft.demandMode) errors.demandMode = 'required';
    else if (draft.demandMode === 'temporary') {
      if (draft.temporaryReason.trim().length < 5)
        errors.temporaryReason = 'demandReasonRequired';
    } else if (!allocated) errors.demandMode = 'demandAllocationRequired';
  }
  if (
    page.kind === 'stockTransfers' &&
    (!draft.destinationWarehouseId ||
      draft.destinationWarehouseId === draft.warehouseId)
  )
    errors.destinationWarehouseId = 'differentWarehouse';
  if (isWarehouse(page)) {
    if (!draft.reason.trim()) errors.reason = 'required';
    if (sourceField[draft.kind] && !draft.sourceId)
      errors.sourceId = 'required';
    for (const field of [
      'initializationReference',
      'lossEvidence',
      'inspectionEvidence',
      'evidence',
    ] as const)
      if (
        ({
          initializationReference: 'initial',
          lossEvidence: 'loss',
          inspectionEvidence: 'qualityTransfer',
          evidence: 'reversal',
        }[field] === draft.kind ||
          (field === 'evidence' && draft.kind === 'transferDiscrepancy')) &&
        !draft[field].trim()
      )
        errors[field] = 'required';
    if (['productionReceipt', 'productionIssue'].includes(draft.kind))
      for (const field of [
        'reference',
        'title',
        'description',
        'occurredOn',
      ] as const)
        if (!draft.productionEvidence[field].trim())
          errors[`productionEvidence.${field}`] = 'required';
  }
  if (changeReason !== undefined && !changeReason.trim())
    errors.changeReason = 'required';
  if (
    page.kind !== 'stockCounts' &&
    draft.kind !== 'reversal' &&
    !draft.lines.length
  )
    errors.lines = 'linesRequired';
  for (const line of draft.lines) {
    const prefix = `line-${line.id}-`,
      quantity =
        page.kind === 'stockCounts'
          ? line.actualQuantity
          : (line.selection?.quantity ?? line.quantity);
    if (page.kind === 'stockCounts' && quantity === null) continue;
    if (
      !quantity ||
      !/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/u.test(quantity) ||
      (page.kind !== 'stockCounts' && !/[1-9]/u.test(quantity))
    )
      errors[`${prefix}quantity`] = 'quantityInvalid';
    const counted = line.selection?.baseQuantity ?? line.baseQuantity;
    if (
      counted !== undefined &&
      (!/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/u.test(counted) ||
        !/[1-9]/u.test(counted))
    )
      errors[`${prefix}baseQuantity`] = 'quantityInvalid';
    if (
      ['purchaseReceipt', 'salesShipment', 'salesReturn'].includes(
        draft.kind,
      ) &&
      source &&
      draft.sourceId === source.id
    ) {
      const ordered = source.lines.find(
        (l) =>
          l.id ===
          (draft.kind === 'salesShipment'
            ? line.salesOrderLineId
            : draft.kind === 'salesReturn'
              ? line.originalLineId
              : line.purchaseOrderLineId),
      );
      if (ordered && exceedsReceiptLimit(line, ordered)) {
        const field =
          ordered.conversionMode === 'reference' ? 'baseQuantity' : 'quantity';
        errors[prefix + field] ??=
          draft.kind === 'salesShipment'
            ? 'shipLimit'
            : draft.kind === 'salesReturn'
              ? 'salesReturnLimit'
              : 'receiptLimit';
      }
    }
    if (line.selection && (!line.selection.skuId || !line.selection.unitId))
      errors[`${prefix}selection`] = 'required';
    if (
      page.kind === 'stockCounts' &&
      line.actualQuantity !== null &&
      !line.skuId
    )
      errors[`${prefix}selection`] = 'required';
    if (
      (isOrder(page) || (isWarehouse(page) && draft.kind === 'initial')) &&
      line.unitPrice !== undefined &&
      line.unitPrice !== null &&
      line.unitPrice !== '' &&
      !/^(0|[1-9]\d{0,17})(\.\d{1,8})?$/u.test(line.unitPrice)
    )
      errors[`${prefix}unitPrice`] = 'quantityInvalid';
    if (
      ['salesReturn', 'issueReturn'].includes(draft.kind) &&
      !line.condition?.trim()
    )
      errors[`${prefix}condition`] = 'required';
  }
  return errors;
}
