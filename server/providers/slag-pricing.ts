import type { DatabaseConnection, DatabaseManager } from '@nocobase/db';
import { ApiError } from '@nocobase/app-server/router';
import { randomUUID } from 'node:crypto';
import {
  calcIncludedTaxCents,
  formatMoney,
  formatScaled,
  multiplyQtyPriceToCents,
  parseScaled,
  toCents,
} from './decimal.js';
import { assertPeriodOpen, recordFinanceAudit } from './finance-governance.js';
import { type RawSqlClient } from './sql-helpers.js';

type Row = Record<string, unknown>;
type Store = DatabaseManager | DatabaseConnection;
const text = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';
function conflict(reason: string, message: string): never {
  throw new ApiError({ status: 'ABORTED', domain: 'finance', reason, message });
}

function normalizeTaxRate(value: unknown): string {
  const scaled = parseScaled(value ?? 0, 2);
  return formatScaled(scaled > 0n && scaled <= 5000n ? scaled : 0n, 2);
}

export function selectContractWithTax(
  rows: Row[],
  source: string,
  mode: string,
  date: string,
): { unitPrice: number; taxRate: string } | null {
  const name = source.trim().toLowerCase();
  const best = rows
    .filter(
      (r) =>
        r.status === 'active' &&
        text(r.sourceName).trim().toLowerCase() === name &&
        r.settlementMode === mode &&
        text(r.effectiveFrom) <= date &&
        (!r.effectiveTo || text(r.effectiveTo) >= date),
    )
    .sort(
      (a, b) =>
        text(b.effectiveFrom).localeCompare(text(a.effectiveFrom)) ||
        text(b.updatedAt).localeCompare(text(a.updatedAt)) ||
        text(b.id).localeCompare(text(a.id)),
    )[0];
  if (
    !best ||
    !text(best.unitPrice).trim() ||
    !Number.isFinite(Number(best.unitPrice)) ||
    Number(best.unitPrice) < 0
  )
    return null;
  return {
    unitPrice: Number(best.unitPrice),
    taxRate: normalizeTaxRate(best.taxRate),
  };
}

export function selectContract(
  rows: Row[],
  source: string,
  mode: string,
  date: string,
) {
  return selectContractWithTax(rows, source, mode, date)?.unitPrice ?? null;
}

export async function contractTerms(
  db: Store,
  subjectId: string,
  source: string,
  mode: string,
  date: string,
): Promise<{ unitPrice: number; taxRate: string } | null> {
  const rows: Row[] = [];
  for (;;) {
    const batch = await db.repository('prdSlagSourcePrices').findMany({
      filter: { subjectId, status: 'active', settlementMode: mode },
      limit: 500,
      offset: rows.length,
      sort: (s) => [s.field('id').asc()],
    });
    rows.push(...batch);
    if (batch.length < 500) break;
  }
  return selectContractWithTax(rows, source, mode, date);
}

export async function contractPrice(
  db: Store,
  subjectId: string,
  source: string,
  mode: string,
  date: string,
) {
  return (
    (await contractTerms(db, subjectId, source, mode, date))?.unitPrice ?? null
  );
}

// Serialize period decisions with weighbill writes, including first close when
// the period row may not exist. SQLite already serializes writers.
export async function lockSlagPeriod(
  tx: DatabaseConnection,
  subjectId: string,
  date: string,
) {
  if (tx.dialect === 'postgres') {
    const client = await tx.client<RawSqlClient>();
    await client.raw('SELECT pg_advisory_xact_lock(hashtext(?), hashtext(?))', [
      subjectId,
      date.slice(0, 7),
    ]);
  }
  await assertPeriodOpen(
    tx,
    subjectId,
    date.length === 7 ? date + '-01' : date,
  );
}

export async function ensurePriced(
  db: Store,
  subjectId: string,
  period: string,
) {
  const pending = await ('connection' in db ? db.connection() : db).query
    .selectFrom('prdSlagWeighbills')
    .select('id')
    .where('subjectId', '=', subjectId)
    .where('status', '=', 'recorded')
    .where('pricingState', '=', 'pending')
    .where('businessDate', '>=', period + '-01')
    .where('businessDate', '<=', period + '-31')
    .limit(1)
    .execute();
  if (pending.length)
    conflict(
      'WEIGHBILL_PRICE_PENDING',
      '本月仍有待定价磅单，请先在原渣过磅台账补齐合同价。',
    );
}

// A confirmed shift posts its inputs and outputs separately. Closing between
// the two would freeze an incomplete cost report. Ignore unlinked work drafts.
export async function ensureProductionPosted(
  tx: DatabaseConnection,
  subjectId: string,
  monthEnd: string,
) {
  const start = monthEnd.slice(0, 7) + '-01';
  for (let offset = 0; ; offset += 100) {
    const pending = await tx.repository('stockDocuments').findMany({
      filter: (f) =>
        f.and([
          f.string('subjectId').eq(subjectId),
          f.date('occurredOn').notBefore(start),
          f.date('occurredOn').notAfter(monthEnd),
          f.or(
            ['productionIssue', 'productionReceipt'].map((kind) =>
              f.string('kind').eq(kind),
            ),
          ),
          f.or(
            ['draft', 'pending', 'approved'].map((status) =>
              f.string('status').eq(status),
            ),
          ),
        ]),
      sort: (s) => [s.field('id').asc()],
      offset,
      limit: 100,
    });
    if (!pending.length) break;
    for (const table of [
      'prdShiftReportMaterials',
      'prdShiftReportOutputs',
    ] as const) {
      const linked = await tx.repository(table).exists({
        filter: (f) =>
          f.or(
            pending.map((doc) => f.string('stockDocumentId').eq(text(doc.id))),
          ),
      });
      if (linked)
        conflict(
          'PRODUCTION_POSTING_PENDING',
          '本月班报仍有关联仓单未过账。请仓库核对生产入库和消耗出库，再办理结账。',
        );
    }
    if (pending.length < 100) break;
  }
}

export async function createSlagSettlement(
  tx: DatabaseConnection,
  row: Row,
  actorId: string,
) {
  const amountCents = toCents(row.amount);
  if (amountCents <= 0n) return;
  const taxRateStr = normalizeTaxRate(row.taxRate);
  const taxAmountCents = calcIncludedTaxCents(
    formatMoney(amountCents),
    taxRateStr,
  );
  const id = randomUUID(),
    now = new Date().toISOString();
  await tx.repository('finPayables').createOne({
    values: {
      id,
      subjectId: row.subjectId,
      payableNo:
        'FIN-' +
        text(row.businessDate).replaceAll('-', '') +
        '-' +
        id.slice(0, 6).toUpperCase(),
      sourceType: 'slag_weighbill',
      sourceId: row.id,
      counterpartyName: row.sourceName,
      direction:
        row.settlementMode === 'disposal_fee' ? 'receivable' : 'payable',
      businessDate: row.businessDate,
      dueDate: null,
      amount: formatMoney(amountCents),
      paidAmount: '0.00',
      taxRate: taxRateStr,
      taxAmount: formatMoney(taxAmountCents),
      invoiceNo: null,
      status: 'open',
      notes:
        '原渣磅单 ' +
        text(row.weighbillNo) +
        '（' +
        text(row.plateNo) +
        '，净重 ' +
        text(row.netTons) +
        ' 吨，折干 ' +
        text(row.dryTons) +
        ' 吨）',
      createdBy: actorId,
      createdAt: now,
      updatedAt: now,
    } as never,
  });
}

export async function saveWeighbill(
  db: DatabaseManager,
  row: Row,
  explicitPrice: number,
  autoSettlement: boolean,
  deviceRequestDigest?: string,
) {
  const subjectId = text(row.subjectId),
    date = text(row.businessDate);
  return db.transaction(async (tx) => {
    const idempotencyKey = text(row.idempotencyKey);
    if (deviceRequestDigest && idempotencyKey) {
      // The existing company/key index is not unique. Serialize the lookup
      // and commit even if a retry changes the business month. SQLite
      // serializes writes on the same connection.
      if (tx.dialect === 'postgres') {
        const client = await tx.client<RawSqlClient>();
        await client.raw(
          'SELECT pg_advisory_xact_lock(hashtext(?),hashtext(?))',
          [subjectId, 'slag.device:' + idempotencyKey],
        );
      }
      const prior = await tx.repository('prdSlagWeighbills').findMany({
        filter: { subjectId, idempotencyKey },
        limit: 2,
      });
      if (prior.length) {
        const original: Row = prior[0];
        const audit = await tx.repository('finAuditLogs').findOne({
          filter: {
            subjectId,
            entityType: 'weighbill',
            entityId: text(original.id),
            action: 'create',
          },
        });
        const snapshot: unknown = audit?.afterSnapshot
          ? JSON.parse(text(audit.afterSnapshot))
          : null;
        const digest =
          snapshot && typeof snapshot === 'object'
            ? (snapshot as Row).deviceRequestDigest
            : undefined;
        // Older gateway records have no request digest. Never accept
        // changed readings or return another device's record for those keys.
        const same = digest
          ? digest === deviceRequestDigest
          : [
              'deviceId',
              'createdBy',
              'businessDate',
              'sourceName',
              'plateNo',
              'grossTons',
              'tareTons',
              'moisturePct',
              'settlementMode',
              'capturePhotoUrl',
              'rawPayload',
            ].every((field) => text(original[field]) === text(row[field]));
        if (prior.length > 1 || !same)
          throw new ApiError({
            status: 'ABORTED',
            domain: 'slag',
            reason: 'WEIGHBILL_KEY_CONFLICT',
            message: '该上报编号已用于其他过磅数据，请核对原始磅单。',
          });
        return original;
      }
    }
    await lockSlagPeriod(tx, subjectId, date);
    const terms = await contractTerms(
      tx,
      subjectId,
      text(row.sourceName),
      text(row.settlementMode),
      date,
    );
    const price =
      explicitPrice > 0 ? explicitPrice : (terms?.unitPrice ?? null);
    const taxRateStr =
      row.taxRate !== undefined &&
      row.taxRate !== null &&
      text(row.taxRate).trim() !== ''
        ? normalizeTaxRate(row.taxRate)
        : (terms?.taxRate ?? '0.00');
    const amountCents = multiplyQtyPriceToCents(text(row.netTons), price ?? 0);
    const taxAmountCents =
      price === null
        ? 0n
        : calcIncludedTaxCents(formatMoney(amountCents), taxRateStr);
    const saved = {
      ...row,
      pricingState: price === null ? 'pending' : 'priced',
      unitPrice: formatMoney(toCents(price ?? 0)),
      amount: formatMoney(amountCents),
      taxRate: taxRateStr,
      taxAmount: formatMoney(taxAmountCents),
    };
    await tx
      .repository('prdSlagWeighbills')
      .createOne({ values: saved as never });
    if (autoSettlement)
      await createSlagSettlement(tx, saved, text(row.createdBy));
    if (deviceRequestDigest) {
      await recordFinanceAudit(
        tx,
        {
          subjectId,
          entityType: 'weighbill',
          entityId: text(row.id),
          entityNo: text(row.weighbillNo),
          action: 'create',
          actorId: text(row.createdBy),
          reason: `地磅设备 ${text(row.deviceId)} 上报`,
          after: { ...saved, deviceRequestDigest },
        },
        true,
      );
    }
    return null;
  });
}

export async function repriceWeighbill(
  db: DatabaseManager,
  id: string,
  subjectId: string,
  date: string,
  actorId: string,
) {
  return db.transaction(async (tx) => {
    await lockSlagPeriod(tx, subjectId, date);
    const repo = tx.repository('prdSlagWeighbills');
    const row = await repo.findOne({
      filter: { id, subjectId, businessDate: date },
    });
    if (!row || row.status !== 'recorded' || row.pricingState !== 'pending')
      conflict('NOT_PENDING_PRICE', '磅单已处理或作废，请刷新台账。');
    const terms = await contractTerms(
      tx,
      subjectId,
      text(row.sourceName),
      text(row.settlementMode),
      date,
    );
    if (terms === null)
      conflict(
        'NO_ACTIVE_CONTRACT',
        '该业务日没有匹配的有效合同，请核对电厂、结算方向和生效日期后重试。',
      );
    const amountCents = multiplyQtyPriceToCents(
      text(row.netTons),
      terms.unitPrice,
    );
    const taxAmountCents = calcIncludedTaxCents(
      formatMoney(amountCents),
      terms.taxRate,
    );
    const values = {
      unitPrice: formatMoney(toCents(terms.unitPrice)),
      amount: formatMoney(amountCents),
      taxRate: terms.taxRate,
      taxAmount: formatMoney(taxAmountCents),
      pricingState: 'priced',
      updatedAt: new Date().toISOString(),
    };
    const existing = await tx.repository('finPayables').findOne({
      filter: { subjectId, sourceId: id, sourceType: 'slag_weighbill' },
    });
    if (existing)
      conflict('DUPLICATE_SETTLEMENT', '磅单已有结算记录，请先核对原单。');
    await repo.updateOne({
      filter: { id, subjectId, status: 'recorded', pricingState: 'pending' },
      values: values as never,
    });
    const updated = { ...row, ...values };
    await createSlagSettlement(tx, updated, actorId);
    await recordFinanceAudit(
      tx,
      {
        subjectId,
        entityType: 'weighbill',
        entityId: id,
        entityNo: text(row.weighbillNo),
        action: 'update_price',
        actorId,
        before: row,
        after: updated,
      },
      true,
    );
    return updated;
  });
}
