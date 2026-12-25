import type { DatabaseConnection } from '@nocobase/db';
import { z } from 'zod';
import { OperationsError } from './operations-service.js';
import {
  inferProductOutputType,
  loadProjectInputs,
} from './sales-project-cards.js';
import {
  extractSqlRows,
  numericCastExpr,
  resolveSqlTable,
  type RawSqlClient,
} from './sql-helpers.js';

const name = z.string().trim().min(1).max(48);
const source = z.enum([
  'day',
  'output',
  'processed',
  'rate',
  'stock',
  'price',
  'qty',
  'amount',
  'futures',
  'perTon',
]);
const metric = z
  .object({
    name,
    left: source,
    op: z.enum(['value', '+', '-', '*', '/']),
    right: source,
    unit: z.string().trim().max(16),
    factor: z.number().finite().min(-1000000).max(1000000),
    digits: z.number().int().min(0).max(6),
    visible: z.boolean(),
  })
  .strict();
const distinct = (keys: string[]) => new Set(keys).size === keys.length;
export const boardLayout = z
  .object({
    categories: z.array(name).min(1).max(80),
    products: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            category: name,
            visible: z.boolean(),
          })
          .strict(),
      )
      .min(1)
      .max(500),
    metrics: z.array(metric).min(1).max(40),
  })
  .strict()
  .refine(
    (l) =>
      distinct(l.categories) &&
      distinct(l.products.map((p) => p.id)) &&
      distinct(l.metrics.map((m) => m.name)) &&
      l.products.every((p) => l.categories.includes(p.category)) &&
      l.metrics.some((m) => m.visible) &&
      l.products.some((p) => p.visible),
  );
export const saveBoardInput = z
  .object({
    subjectId: z.string().uuid(),
    version: z.number().int().nonnegative(),
    layout: boardLayout.nullable(),
  })
  .strict();
const str = (v: unknown) => (typeof v === 'string' ? v : '');
type Row = Record<string, unknown>;

async function scan(
  conn: DatabaseConnection,
  collection: string,
  where: Record<string, string>,
  ids?: string[],
  key = 'subjectId',
) {
  const rows: Row[] = [];
  for (let i = 0; i < (ids?.length ?? 1); i += 80) {
    const part = ids?.slice(i, i + 80);
    for (let offset = 0; ; offset += 500) {
      const page = await conn.repository(collection).findMany({
        filter:
          part || Object.keys(where).length
            ? (f) =>
                f.and([
                  ...Object.entries(where).map(([k, v]) => f.string(k).eq(v)),
                  ...(part
                    ? [f.or(part.map((id) => f.string(key).eq(id)))]
                    : []),
                ])
            : undefined,
        sort: (s) => [
          s.field(collection === 'opsProductBoards' ? 'subjectId' : 'id').asc(),
        ],
        limit: 500,
        offset,
      });
      rows.push(...page);
      if (page.length < 500) break;
    }
  }
  return rows;
}

export async function boardLayouts(conn: DatabaseConnection, ids: string[]) {
  const rows = await scan(conn, 'opsProductBoards', {}, ids);
  return new Map(
    rows.map((r) => [
      str(r.subjectId),
      {
        version: Number(r.version),
        layout: r.layout == null ? null : boardLayout.parse(r.layout),
      },
    ]),
  );
}

export async function saveBoard(
  conn: DatabaseConnection,
  userId: string,
  input: z.infer<typeof saveBoardInput>,
) {
  const { subjectId, version, layout } = input;
  const repo = conn.repository('opsProductBoards');
  const old = await repo.findOne({ filter: { subjectId } });
  if (Number(old?.version ?? 0) !== version)
    throw new OperationsError('OPERATIONS_CONFLICT');
  if (layout) {
    const ids = layout.products.map((p) => p.id);
    const rows = await scan(
      conn,
      'materialSkus',
      { status: 'active' },
      ids,
      'id',
    );
    if (rows.length !== ids.length)
      throw new OperationsError('OPERATIONS_INVALID', 'INVALID_SKU');
  }
  const values = {
    version: version + 1,
    updatedAt: new Date(),
    updatedBy: userId,
    layout,
  };
  if (old) {
    const result = await repo.updateOne({
      filter: { subjectId, version },
      values,
    });
    if (!result.record) throw new OperationsError('OPERATIONS_CONFLICT');
  } else {
    try {
      await repo.createOne({ values: { subjectId, ...values } });
    } catch (error) {
      if (/unique|duplicate/i.test(String(error)))
        throw new OperationsError('OPERATIONS_CONFLICT');
      throw error;
    }
  }
  return { subjectId, version: version + 1 };
}

export async function catalog(conn: DatabaseConnection, ids?: string[]) {
  const skus = await scan(
    conn,
    'materialSkus',
    ids ? {} : { status: 'active' },
    ids,
    'id',
  );
  const units = await scan(
    conn,
    'measureUnits',
    {},
    [...new Set(skus.map((r) => str(r.baseUnitId)))],
    'id',
  );
  const names = new Map(units.map((r) => [str(r.id), str(r.name)]));
  return skus
    .map((r) => ({
      id: str(r.id),
      code: str(r.code),
      name: str(r.name),
      unit: names.get(str(r.baseUnitId)) ?? '',
      active: r.status === 'active',
    }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

async function loadMonthlyReceipts(
  conn: DatabaseConnection,
  ids: string[],
  from: string,
  to: string,
) {
  const receipts = new Map<string, Map<string, Map<string, number>>>();
  if (!ids.length) return receipts;
  const client = await conn.client<RawSqlClient>();
  const doc = resolveSqlTable(conn, 'stockDocuments', [
    'id',
    'subjectId',
    'kind',
    'status',
    'occurredOn',
  ]);
  const line = resolveSqlTable(conn, 'stockDocumentLines', [
    'documentId',
    'subjectId',
    'status',
    'skuId',
    'baseQuantity',
  ]);
  const posting = resolveSqlTable(conn, 'stockPostings', [
    'id',
    'documentId',
    'reversesPostingId',
  ]);
  const weighbill = resolveSqlTable(conn, 'prdSlagWeighbills', [
    'subjectId',
    'stockDocumentId',
    'status',
  ]);
  const d = doc.cols,
    l = line.cols,
    p = posting.cols,
    w = weighbill.cols;
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    const placeholders = part.map(() => '?').join(',');
    const sql = `
      SELECT d.${d.subjectId} AS project,
             SUBSTR(CAST(d.${d.occurredOn} AS TEXT), 1, 7) AS period,
             l.${l.skuId} AS sku,
             SUM(${numericCastExpr(conn.dialect, 'l.' + l.baseQuantity)}) AS total
        FROM ${doc.tableSql} d
        JOIN ${line.tableSql} l
          ON l.${l.documentId} = d.${d.id}
         AND l.${l.subjectId} = d.${d.subjectId}
         AND l.${l.status} = 'active'
       WHERE d.${d.subjectId} IN (${placeholders})
         AND d.${d.kind} = 'productionReceipt'
         AND d.${d.status} = 'posted'
         AND SUBSTR(CAST(d.${d.occurredOn} AS TEXT), 1, 10) BETWEEN ? AND ?
         AND NOT EXISTS (
           SELECT 1 FROM ${weighbill.tableSql} w
            WHERE w.${w.subjectId} = d.${d.subjectId}
              AND w.${w.stockDocumentId} = d.${d.id}
              AND w.${w.status} <> 'void'
         )
         AND NOT EXISTS (
           SELECT 1 FROM ${posting.tableSql} p1
           JOIN ${posting.tableSql} p2
             ON p2.${p.reversesPostingId} = p1.${p.id}
            WHERE p1.${p.documentId} = d.${d.id}
         )
       GROUP BY d.${d.subjectId}, SUBSTR(CAST(d.${d.occurredOn} AS TEXT), 1, 7), l.${l.skuId}`;
    const rows = extractSqlRows(await client.raw(sql, [...part, from, to]));
    for (const row of rows) {
      const pid = str(row.project),
        period = str(row.period),
        sku = str(row.sku);
      if (!pid || !period || !sku) continue;
      const byPeriod =
        receipts.get(pid) ?? new Map<string, Map<string, number>>();
      const bySku = byPeriod.get(period) ?? new Map<string, number>();
      bySku.set(sku, Number(row.total) || 0);
      byPeriod.set(period, bySku);
      receipts.set(pid, byPeriod);
    }
  }
  return receipts;
}

export async function productBoard(
  conn: DatabaseConnection,
  companies: { id: string; name: string; code: string }[],
  date: string,
  months: number,
  access: {
    manage: boolean;
    production: boolean;
    stock: boolean;
    sales: boolean;
  },
) {
  const ids = companies.map((c) => c.id);
  const [year, month] = date.split('-').map(Number);
  const periods = Array.from({ length: months }, (_, i) =>
    new Date(Date.UTC(year, month - months + i, 1)).toISOString().slice(0, 7),
  );
  const [layouts, mappings, balances, inputs, monthlyReceipts] =
    await Promise.all([
      boardLayouts(conn, ids),
      ids.length
        ? scan(conn, 'prdUnitMaterials', { status: 'active' }, ids)
        : [],
      access.stock ? scan(conn, 'stockBalances', {}, ids) : [],
      loadProjectInputs(
        conn,
        [],
        access.production ? ids : [],
        periods[0] + '-01',
        date,
        date,
      ),
      access.stock
        ? loadMonthlyReceipts(conn, ids, periods[0] + '-01', date)
        : Promise.resolve(new Map<string, Map<string, Map<string, number>>>()),
    ]);
  const skuIds = new Set<string>();
  const draftRows = companies.map((co) => {
    const saved = layouts.get(co.id);
    const production = inputs.production.get(co.id);
    const types = new Map<string, string>();
    for (const r of mappings) {
      if (
        r.subjectId !== co.id ||
        !['product', 'byproduct'].includes(str(r.role))
      )
        continue;
      types.set(
        str(r.skuId),
        str(r.outputType) || (r.role === 'product' ? 'metal' : 'sand'),
      );
    }
    for (const m of production?.values() ?? [])
      for (const id of m.output.keys()) if (!types.has(id)) types.set(id, '');
    const stock = new Map<string, number>();
    for (const b of balances)
      if (b.subjectId === co.id) {
        const id = str(b.skuId);
        stock.set(id, (stock.get(id) ?? 0) + Number(b.quantity));
      }
    const selected =
      saved?.layout?.products.map((p) => p.id) ??
      (access.production || access.stock || access.manage
        ? [...types.keys()]
        : []);
    for (const id of selected) skuIds.add(id);
    return { co, saved, production, types, stock, selected };
  });
  const catalogItems = await catalog(conn, [...skuIds]);
  const catalogById = new Map(catalogItems.map((item) => [item.id, item]));
  const rows = draftRows.map(
    ({ co, saved, production, types, stock, selected }) => ({
      ...co,
      version: saved?.version ?? 0,
      layout: saved?.layout ?? null,
      products: selected.map((id) => {
        const item = catalogById.get(id);
        const rawType = types.get(id) ?? '';
        const type =
          rawType === 'metal' || rawType === 'sand'
            ? rawType
            : inferProductOutputType(item?.name, item?.code);
        return {
          id,
          type,
          symbol: null,
          stock: access.stock ? (stock.get(id) ?? 0) : null,
          day: inputs.daily.get(co.id)?.get(id) ?? null,
          series: periods.map((period) => {
            const m = production?.get(period);
            const inbound = access.stock
              ? (monthlyReceipts.get(co.id)?.get(period)?.get(id) ?? 0)
              : null;
            return {
              month: period,
              output: m?.output.get(id) ?? null,
              inbound,
              processed: m?.tons ?? null,
            };
          }),
        };
      }),
    }),
  );
  return {
    date,
    access,
    periods,
    companies: rows,
    catalog: catalogItems,
  };
}
