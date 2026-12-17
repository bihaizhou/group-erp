import { createHash, randomUUID } from 'node:crypto';
import { ApiError } from '@nocobase/app-server/router';
import type { DatabaseConnection, DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import { formatMoney, parseScaled, toCents, minMoney } from './decimal.js';
import { recordFinanceAudit } from './finance-governance.js';
import { lockSlagPeriod } from './slag-pricing.js';
import { materialIdFilter } from './material-filters.js';
import {
  findAllChunked,
  type RawSqlClient,
  type SqlRow as Row,
} from './sql-helpers.js';

type Store = DatabaseConnection | DatabaseManager;
const text = (x: unknown) => (typeof x === 'string' ? x : '');
const byId = (rows: Row[]) => new Map(rows.map((r) => [text(r.id), r]));
function groupBy(rows: Row[], field: string) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const id = text(row[field]);
    const bucket = groups.get(id) ?? [];
    bucket.push(row);
    groups.set(id, bucket);
  }
  return groups;
}
const active = (p: Row) =>
  !p.reversedFromId && ['open', 'partial', 'paid'].includes(text(p.status));
const balance = (p: Row) => toCents(p.amount) - toCents(p.paidAmount);
const sum = (rows: Row[]) => rows.reduce((n, r) => n + toCents(r.amount), 0n);

function conflict(reason: string, message: string): never {
  throw new ApiError({ domain: 'finance', status: 'ABORTED', reason, message });
}

export const purchaseReturnBody = z
  .strictObject({
    subjectId: z.string().uuid(),
    returnId: z.string().uuid(),
    payableId: z.string().uuid(),
    targetId: z.string().uuid().optional(),
    method: z.enum(['reduce', 'refund', 'offset']),
    amount: z
      .string()
      .trim()
      .regex(/^\d{1,14}(?:\.\d{1,2})?$/)
      .refine((v) => toCents(v) > 0n),
    businessDate: z.iso.date(),
    evidence: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/[\p{L}\p{N}]/u),
  })
  .refine((v) => (v.method === 'offset') === Boolean(v.targetId));

// The same lock is held by AP sync, settlement, void/reversal and return
// registration. SQLite already serializes writes. Lock the posting separately
// when registering, to coordinate with stock reversal in warehousePosting.
export async function lockPurchasePayables(
  tx: DatabaseConnection,
  subjectId: string,
) {
  if (tx.dialect === 'postgres') {
    const client = await tx.client<RawSqlClient>();
    await client.raw('SELECT pg_advisory_xact_lock(hashtext(?),hashtext(?))', [
      subjectId,
      'finance.purchasePayables',
    ]);
  }
}

export async function checkReversible(tx: DatabaseConnection, row: Row) {
  const subjectId = text(row.subjectId),
    id = text(row.id);
  await lockPurchasePayables(tx, subjectId);
  const fresh = await tx
    .repository('finPayables')
    .findOne({ filter: { subjectId, id } });
  if (
    !fresh ||
    !active(fresh) ||
    fresh.status !== row.status ||
    fresh.paidAmount !== row.paidAmount
  )
    conflict('PAYABLE_CHANGED', 'The payable has changed.');
  const returns = tx.repository('finPurchaseReturns');
  if (
    (await returns.exists({ filter: { subjectId, payableId: id } })) ||
    (await returns.exists({ filter: { subjectId, targetId: id } }))
  )
    conflict(
      'RETURN_ALREADY_APPLIED',
      'A supplier return is already linked to this payable.',
    );
}

// The two source amounts are immutable for a return. Project credits only
// onto the target AP. A recorded refund leaves the payment history intact.
export function netPayables(rows: Row[], entries: Row[]): Row[] {
  const credits = groupBy(entries, 'targetId');
  const sources = new Set(entries.map((e) => text(e.payableId)));
  return rows.map((p) => {
    const id = text(p.id);
    const credit = sum(credits.get(id) ?? []);
    if (!credit) return sources.has(id) ? { ...p, hasReturn: true } : p;
    const net = toCents(p.amount) - credit;
    return {
      ...p,
      hasReturn: true,
      grossAmount: p.amount,
      returnCredit: formatMoney(credit),
      amount: formatMoney(net),
      status: net === toCents(p.paidAmount) ? 'paid' : 'partial',
    };
  });
}

export const targetCredits = (db: Store, subjectId: string, targetId: string) =>
  findAllChunked(db, 'finPurchaseReturns', { subjectId, targetId }, 500, true);

export async function readNetPayables(db: Store, filter: Row = {}) {
  const rows = await findAllChunked(db, 'finPayables', filter, 500, true);
  const entries = await findAllChunked(
    db,
    'finPurchaseReturns',
    filter.subjectId ? { subjectId: filter.subjectId } : {},
    500,
    true,
  );
  return netPayables(rows, entries);
}

// Allocate by cumulative returned base quantity at the receipt's frozen
// commercial terms. Split returns therefore retain the last cent.
export function returnValue(
  quantity: bigint,
  base: bigint,
  price: bigint,
  returned: bigint,
) {
  const divisor = base * 10000000000n;
  return (quantity * price * returned + divisor / 2n) / divisor;
}

export async function purchaseReturns(db: Store, subjectId: string) {
  const read = (table: string, filter: Row = {}) =>
    findAllChunked(db, table, { subjectId, ...filter }, 500, true);
  // Only load the receipts, posting records and lines referenced by returns.
  // The other stock movements can be much larger than this company's AP ledger.
  async function linked(table: string, field: string, values: unknown[]) {
    const ids = [...new Set(values.map(text).filter(Boolean))],
      rows: Row[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100);
      for (let offset = 0; ; offset += 500) {
        const chunk = await db.repository(table).findMany({
          filter: (f) =>
            f.and([
              f.string('subjectId').eq(subjectId),
              materialIdFilter(f, field, batch),
            ]),
          offset,
          limit: 500,
          sort: (s) => [s.field('id').asc()],
        });
        rows.push(...chunk);
        if (chunk.length < 500) break;
      }
    }
    return rows;
  }
  const docs = await read('stockDocuments', {
    status: 'posted',
    kind: 'purchaseReturn',
  });
  if (!docs.length) return [];
  const receipts = byId(
    (
      await linked(
        'stockDocuments',
        'id',
        docs.map((d) => d.originalDocumentId),
      )
    ).filter((d) => d.status === 'posted' && d.kind === 'purchaseReceipt'),
  );
  const documentIds = [...receipts.keys(), ...docs.map((d) => d.id)];
  const postings = await linked('stockPostings', 'documentId', documentIds);
  const reversals = await linked(
    'stockPostings',
    'reversesPostingId',
    postings.map((p) => p.id),
  );
  const reversed = new Set(reversals.map((p) => text(p.reversesPostingId)));
  const posted = new Map(
    postings
      .filter((p) => !reversed.has(text(p.id)))
      .map((p) => [text(p.documentId), Date.parse(String(p.createdAt))]),
  );
  const lines = (
    await linked('stockDocumentLines', 'documentId', documentIds)
  ).filter((l) => l.status === 'active');
  const stockLines = byId(lines);
  const docLines = groupBy(lines, 'documentId');
  const poLines = byId(
    (
      await linked(
        'purchaseOrderLines',
        'id',
        lines.map((l) => l.purchaseOrderLineId),
      )
    ).filter((l) => l.status === 'active'),
  );
  const entries = await read('finPurchaseReturns');
  const history = groupBy(entries, 'returnId');
  const applied = groupBy(entries, 'payableId');
  const payables = netPayables(
    (
      await read('finPayables', {
        sourceType: 'purchase_order',
        direction: 'payable',
      })
    ).filter(active),
    entries,
  );
  const orders = byId(
    await linked('purchaseOrders', 'id', [
      ...docs.map((d) => d.purchaseOrderId),
      ...payables.map((p) => p.sourceId),
    ]),
  );
  const byOrder = groupBy(payables, 'sourceId');
  const aps = byId(payables);
  const cumulative = new Map<string, bigint>();
  const validOrder = (o?: Row) =>
    o &&
    text(o.partnerId) &&
    o.currency === 'CNY' &&
    [
      'approved',
      'inExecution',
      'partiallyFulfilled',
      'fulfilled',
      'completed',
      'closed',
    ].includes(text(o.status));
  const targets = payables.filter((p) => {
    const o = orders.get(text(p.sourceId));
    return (
      validOrder(o) &&
      byOrder.get(text(p.sourceId))?.length === 1 &&
      balance(p) > 0n
    );
  });
  return docs
    .filter((d) => posted.has(text(d.id)))
    .sort(
      (a, b) =>
        posted.get(text(a.id))! - posted.get(text(b.id))! ||
        text(a.id).localeCompare(text(b.id)),
    )
    .map((d) => {
      const id = text(d.id),
        orderId = text(d.purchaseOrderId),
        receiptId = text(d.originalDocumentId);
      const receipt = receipts.get(receiptId),
        order = orders.get(orderId);
      const candidates = byOrder.get(orderId) ?? [];
      const p = candidates.length === 1 ? candidates[0] : undefined;
      const parts = docLines.get(id) ?? [];
      let issue =
        !receipt ||
        !posted.has(receiptId) ||
        receipt.purchaseOrderId !== orderId ||
        !validOrder(order) ||
        !parts.length ||
        text(receipt.occurredOn) > text(d.occurredOn)
          ? 'source'
          : !p
            ? 'payable'
            : '';
      let total = 0n;
      let replacement = false;
      for (const line of parts) {
        const prior = stockLines.get(text(line.originalLineId));
        const key = text(line.purchaseOrderLineId),
          po = poLines.get(key);
        const terms = prior?.commercialSnapshot as Row | undefined;
        const source = prior?.sourceSnapshot as Row | undefined;
        const base = parseScaled(source?.baseQuantity, 6),
          quantity = parseScaled(source?.quantity, 6);
        const price = parseScaled(terms?.unitPrice, 6),
          qty = parseScaled(line.baseQuantity, 6);
        if (
          !prior ||
          prior.documentId !== receiptId ||
          line.originalDocumentId !== receiptId ||
          prior.purchaseOrderId !== orderId ||
          line.purchaseOrderId !== orderId ||
          !po ||
          po.orderId !== orderId ||
          prior.purchaseOrderLineId !== key ||
          prior.skuId !== line.skuId ||
          po.skuId !== line.skuId ||
          prior.baseUnitId !== line.baseUnitId ||
          source?.id !== orderId ||
          source?.lineId !== key ||
          terms?.currency !== 'CNY' ||
          !terms?.orderVersionId ||
          terms.orderVersionId !== order?.approvedVersionId ||
          price !== parseScaled(po.unitPrice, 6) ||
          base !== parseScaled(po.baseQuantity, 6) ||
          base <= 0n ||
          quantity <= 0n ||
          price <= 0n ||
          qty <= 0n ||
          qty > parseScaled(prior.baseQuantity, 6) ||
          qty > parseScaled(prior.returnedQuantity, 6) ||
          po.conversionModeSnapshot === 'reference'
        ) {
          issue = 'source';
          continue;
        }
        if (line.replenishmentRequested) {
          replacement = true;
          continue;
        }
        const before = cumulative.get(key) ?? 0n,
          after = before + qty;
        if (after > base || after > parseScaled(po.fulfilledQuantity, 6))
          issue = 'source';
        cumulative.set(key, after);
        total +=
          returnValue(quantity, base, price, after) -
          returnValue(quantity, base, price, before);
      }
      const records = (history.get(id) ?? []).sort(
        (a, b) =>
          Date.parse(String(a.createdAt)) - Date.parse(String(b.createdAt)),
      );
      const handled = sum(records),
        due = total - handled;
      const payableId = text(p?.id);
      const remaining = p ? balance(p) : 0n;
      const unclaimed = p
        ? toCents(p.grossAmount ?? p.amount) - sum(applied.get(payableId) ?? [])
        : 0n;
      if (!issue && replacement && !total) issue = 'replacement';
      if (
        !issue &&
        (!total ||
          due < 0n ||
          remaining < 0n ||
          due > unclaimed ||
          records.some((r) => r.payableId !== payableId))
      )
        issue = 'amount';
      const options =
        !issue && due > 0n && remaining === 0n
          ? targets
              .filter(
                (t) =>
                  t.id !== payableId &&
                  orders.get(text(t.sourceId))?.partnerId === order?.partnerId,
              )
              .map((t) => ({
                id: text(t.id),
                no: text(t.payableNo),
                date: text(t.businessDate),
                balance: formatMoney(balance(t)),
              }))
          : [];
      return {
        id,
        code: text(d.code),
        date: text(d.occurredOn),
        receiptNo: text(receipt?.code),
        orderId,
        orderNo: text(order?.code),
        payableId,
        payableNo: text(p?.payableNo),
        originalAmount: text(p?.grossAmount ?? p?.amount),
        paidAmount: text(p?.paidAmount),
        outstanding: formatMoney(remaining),
        supplier: text(p?.counterpartyName),
        total: formatMoney(total),
        handled: formatMoney(handled),
        due: formatMoney(due),
        reduce: formatMoney(minMoney(due, remaining)),
        replacement,
        issue,
        options,
        voucherStatus: 'pending_review',
        history: records.map((e) => ({
          id: text(e.id),
          method: text(e.method),
          amount: text(e.amount),
          date: text(e.businessDate),
          evidence: text(e.evidence),
          targetNo: text(aps.get(text(e.targetId))?.payableNo),
        })),
      };
    })
    .reverse();
}

export async function settlePurchaseReturn(
  db: DatabaseManager,
  input: z.infer<typeof purchaseReturnBody>,
  actorId: string,
  today: string,
) {
  const { subjectId, returnId, payableId, method, businessDate, evidence } =
    input;
  const evidenceKey = createHash('sha256')
    .update(evidence.normalize('NFKC').replace(/\s+/gu, '').toUpperCase())
    .digest('hex');
  const delta = toCents(input.amount),
    amount = formatMoney(delta);
  const targetId = method === 'reduce' ? payableId : (input.targetId ?? null);
  return db.transaction(async (tx) => {
    await lockPurchasePayables(tx, subjectId);
    const ledger = tx.repository('finPurchaseReturns');
    const previous = await ledger.findOne({
      filter: { subjectId, evidenceKey },
    });
    if (previous) {
      if (
        previous.returnId === returnId &&
        previous.payableId === payableId &&
        previous.targetId === targetId &&
        previous.method === method &&
        previous.amount === amount &&
        previous.businessDate === businessDate
      )
        return { id: previous.id, replayed: true };
      conflict('RETURN_EVIDENCE_USED', 'This evidence is already in use.');
    }
    await lockSlagPeriod(tx, subjectId, businessDate);
    const stock = tx.repository('stockDocuments');
    const filter = {
      subjectId,
      id: returnId,
      status: 'posted',
      kind: 'purchaseReturn',
    };
    if (!(await stock.exists({ filter })))
      conflict('RETURN_SOURCE_INVALID', 'Posted return required.');
    await stock.updateOne({ filter, values: { nonce: randomUUID() } });
    const item = (await purchaseReturns(tx, subjectId)).find(
      (r) => r.id === returnId,
    );
    if (!item || item.issue || item.payableId !== payableId)
      conflict(
        'RETURN_SOURCE_INVALID',
        'The return or linked payable is unavailable.',
      );
    const target = item.options.find((o) => o.id === targetId);
    if (
      businessDate < item.date ||
      businessDate > today ||
      (target && businessDate < target.date)
    )
      conflict('RETURN_DATE_INVALID', 'Invalid settlement date.');
    const reduce = toCents(item.reduce);
    if (
      reduce > 0n !== (method === 'reduce') ||
      delta > toCents(item.due) ||
      (method === 'reduce' && delta > reduce) ||
      (method === 'offset' && (!target || delta > toCents(target.balance)))
    )
      conflict(
        'RETURN_LIMIT_EXCEEDED',
        'The return or target balance changed.',
      );
    const id = randomUUID();
    const entry = {
      id,
      subjectId,
      returnId,
      payableId,
      orderId: item.orderId,
      targetId,
      method,
      amount,
      businessDate,
      evidence,
      evidenceKey,
      createdBy: actorId,
      createdAt: new Date().toISOString(),
    };
    await ledger.createOne({ values: entry });
    await recordFinanceAudit(
      tx,
      {
        subjectId,
        entityType: 'payable',
        entityId: payableId,
        entityNo: item.payableNo,
        actorId,
        action: 'purchase_return',
        reason: evidence,
        before: { returnNo: item.code, due: item.due },
        after: { ...entry, due: formatMoney(toCents(item.due) - delta) },
      },
      true,
    );
    return { id, replayed: false };
  });
}
