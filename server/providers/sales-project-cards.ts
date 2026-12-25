import { productFutures } from './material-futures.js';
import type { DatabaseConnection } from '@nocobase/db';
import {
  extractSqlRows,
  numericCastExpr,
  resolveSqlTable,
  type RawSqlClient,
} from './sql-helpers.js';
import { executionText as text } from './execution-access.js';

type ProductionMonth = { tons: number; output: Map<string, number> };
type Production = Map<string, Map<string, ProductionMonth>>;

const METAL_PRODUCT_RE =
  /铜|铝|铁|金属|锌|铅|不锈钢|copper|alumini?um|iron|metal|(?:^|[^a-z])(?:cu|al|fe)(?:[^a-z]|$)/i;
const SAND_PRODUCT_RE = /砂|沙|石|尾渣|sand/i;

/**
 * Classifies a slag disposal product by name/code when `prdUnitMaterials`
 * has no explicit `outputType`. Metal keywords are checked BEFORE sand
 * keywords so products like `铜砂` classify as `metal`.
 */
export function inferProductOutputType(
  name?: string | null,
  code?: string | null,
): 'metal' | 'sand' | '' {
  const combined = `${name ?? ''} ${code ?? ''}`.trim();
  if (!combined) return '';
  if (METAL_PRODUCT_RE.test(combined)) return 'metal';
  if (SAND_PRODUCT_RE.test(combined)) return 'sand';
  return '';
}

export async function loadProjectInputs(
  conn: DatabaseConnection,
  projectIds: string[],
  productionIds: string[],
  from: string,
  to: string,
  day?: string,
) {
  const production: Production = new Map();
  const daily = new Map<string, Map<string, number>>();
  const links = new Map<string, string>();
  const productTypes = new Map<string, 'metal' | 'sand'>();
  if (projectIds.length) {
    const [products, unitMaterials] = await Promise.all([
      productFutures(conn),
      (async () => {
        const rows: Record<string, unknown>[] = [];
        for (let i = 0; i < projectIds.length; i += 80) {
          const part = projectIds.slice(i, i + 80);
          for (let offset = 0; ; offset += 500) {
            const batch = await conn.repository('prdUnitMaterials').findMany({
              filter: (f) =>
                f.and([
                  f.string('status').eq('active'),
                  f.or(part.map((id) => f.string('subjectId').eq(id))),
                ]),
              limit: 500,
              offset,
            });
            rows.push(...batch);
            if (batch.length < 500) break;
          }
        }
        return rows;
      })(),
    ]);
    for (const { skuId, symbol } of products.values()) {
      if (!symbol) continue;
      for (const id of projectIds) links.set(id + '/' + skuId, symbol);
    }
    for (const row of unitMaterials) {
      const role = text(row.role);
      if (role !== 'product' && role !== 'byproduct') continue;
      const pid = text(row.subjectId);
      const skuId = text(row.skuId);
      if (!pid || !skuId) continue;
      const rawType = text(row.outputType);
      const resolved: 'metal' | 'sand' =
        rawType === 'metal' || rawType === 'sand'
          ? rawType
          : role === 'product'
            ? 'metal'
            : 'sand';
      productTypes.set(pid + '/' + skuId, resolved);
    }
  }
  if (!productionIds.length)
    return { links, productTypes, production, daily };

  // Read confirmed reports once. Aggregate throughput independently so a report
  // with several outputs (or no output) contributes its tonnage exactly once.
  const client = await conn.client<RawSqlClient>();
  const report = resolveSqlTable(conn, 'prdShiftReports', [
    'id',
    'subjectId',
    'reportDate',
    'status',
    'processedQuantity',
  ]);
  const material = resolveSqlTable(conn, 'prdShiftReportMaterials', [
    'reportId',
    'subjectId',
    'role',
    'skuId',
    'quantity',
  ]);
  const r = report.cols,
    m = material.cols;
  for (let i = 0; i < productionIds.length; i += 80) {
    const ids = productionIds.slice(i, i + 80);
    const sql = `
      WITH confirmed AS (
        SELECT ${r.id} AS report_id, ${r.subjectId} AS project,
               SUBSTR(CAST(${r.reportDate} AS TEXT), 1, 7) AS period,
               ${r.reportDate} AS work_date,
               ${numericCastExpr(conn.dialect, r.processedQuantity)} AS tons
          FROM ${report.tableSql}
         WHERE ${r.subjectId} IN (${ids.map(() => '?').join(',')})
           AND ${r.status} = 'confirmed' AND ${r.reportDate} BETWEEN ? AND ?
      )
      SELECT project, period, NULL AS sku, SUM(tons) AS total, NULL AS on_day
        FROM confirmed GROUP BY project, period
      UNION ALL
      SELECT c.project, c.period, m.${m.skuId} AS sku,
             SUM(${numericCastExpr(conn.dialect, 'm.' + m.quantity)}) AS total,
             SUM(CASE WHEN c.work_date = ? THEN ${numericCastExpr(conn.dialect, 'm.' + m.quantity)} END) AS on_day
        FROM confirmed c
        JOIN ${material.tableSql} m ON m.${m.reportId} = c.report_id
                                AND m.${m.subjectId} = c.project
       WHERE m.${m.role} IN ('product','byproduct')
       GROUP BY c.project, c.period, m.${m.skuId}`;
    const rows = extractSqlRows(
      await client.raw(sql, [...ids, from, to, day ?? to]),
    );
    for (const row of rows) {
      const id = text(row.project),
        period = text(row.period);
      const months = production.get(id) ?? new Map<string, ProductionMonth>();
      const month = months.get(period) ?? {
        tons: 0,
        output: new Map<string, number>(),
      };
      production.set(id, months);
      months.set(period, month);
      if (row.sku == null) {
        month.tons = Number(row.total);
        continue;
      }
      month.output.set(text(row.sku), Number(row.total));
      if (day && row.on_day != null) {
        const totals = daily.get(id) ?? new Map<string, number>();
        totals.set(text(row.sku), Number(row.on_day));
        daily.set(id, totals);
      }
    }
  }
  return { links, productTypes, production, daily };
}

interface SalesLine {
  subjectId: string;
  orderId: string;
  skuId: string;
  skuName: string;
  skuCode: string;
  month: string;
  qty: number;
  unitName: string;
  amount: number | null;
}

function bucket() {
  return {
    orders: new Set<string>(),
    units: new Map<string, number>(),
    amount: 0,
    priced: 0,
    pricedQty: 0,
  };
}

// Each card has a period total and one bucket per month. Include authorized
// projects without orders and never sum quantities across different units.
export function salesProjectCards(
  projects: { id: string; name: string; code: string; shortName?: string }[],
  months: string[],
  lines: SalesLine[],
  priceMasked: boolean,
  inputs: {
    production: Production;
    links: Map<string, string>;
    productTypes?: Map<string, string>;
  },
) {
  const byCompany = new Map(
    projects.map((project) => [
      project.id,
      {
        project,
        total: bucket(),
        products: new Map<
          string,
          {
            id: string;
            name: string;
            code: string;
            unit: string;
            prices: Map<string, { amount: number; qty: number; sold: number }>;
          }
        >(),
        monthly: new Map(months.map((month) => [month, bucket()])),
      },
    ]),
  );
  for (const line of lines) {
    const card = byCompany.get(line.subjectId);
    const month = card?.monthly.get(line.month);
    if (!card || !month) continue;
    if (!priceMasked && line.skuId) {
      const product = card.products.get(line.skuId) ?? {
        id: line.skuId,
        name: line.skuName,
        code: line.skuCode,
        unit: line.unitName,
        prices: new Map<
          string,
          { amount: number; qty: number; sold: number }
        >(),
      };
      const price = product.prices.get(line.month) ?? {
        amount: 0,
        qty: 0,
        sold: 0,
      };
      price.sold += line.qty;
      if (line.amount !== null) {
        price.amount += line.amount;
        price.qty += line.qty;
      }
      product.prices.set(line.month, price);
      card.products.set(line.skuId, product);
    }
    for (const b of [card.total, month]) {
      b.orders.add(line.orderId);
      b.units.set(line.unitName, (b.units.get(line.unitName) ?? 0) + line.qty);
      if (!priceMasked && line.amount !== null) {
        b.amount += line.amount;
        b.pricedQty += line.qty;
        b.priced++;
      }
    }
  }
  function summary(b: ReturnType<typeof bucket>, singleProduct: boolean) {
    return {
      orderCount: b.orders.size,
      amount: b.priced ? Number(b.amount.toFixed(2)) : null,
      avgUnitPrice:
        singleProduct && b.pricedQty && b.units.size === 1
          ? Number((b.amount / b.pricedQty).toFixed(2))
          : null,
      quantities: Array.from(b.units, ([unit, value]) => ({
        unit,
        value: Number(value.toFixed(2)),
      })),
    };
  }
  const totals = new Map<string, { amount: number; qty: number }>();
  for (const { products } of byCompany.values()) {
    for (const product of products.values()) {
      for (const [month, p] of product.prices) {
        const key = product.id + '/' + month;
        const aggregate = totals.get(key) ?? { amount: 0, qty: 0 };
        aggregate.amount += p.amount;
        aggregate.qty += p.qty;
        totals.set(key, aggregate);
      }
    }
  }
  return Array.from(
    byCompany.values(),
    ({ project, total, monthly, products }) => {
      const production = inputs.production.get(project.id);
      return {
        ...project,
        ...summary(total, products.size === 1),
        products: Array.from(products.values(), ({ prices, ...product }) => {
          const mappedType = inputs.productTypes?.get(
            project.id + '/' + product.id,
          );
          const outputType =
            mappedType === 'metal' || mappedType === 'sand'
              ? mappedType
              : inferProductOutputType(product.name, product.code);
          return {
            ...product,
            ...(outputType ? { outputType } : {}),
            symbol: inputs.links.get(project.id + '/' + product.id) ?? null,
            trend: months.map((month) => {
              const p = prices.get(month);
              const group = totals.get(product.id + '/' + month);
              const price = p?.qty ? p.amount / p.qty : null;
              const report = production?.get(month);
              const output = report?.output.get(product.id);
              return {
                month,
                price: price === null ? null : Number(price.toFixed(2)),
                amount: p?.qty ? Number(p.amount.toFixed(2)) : null,
                qty: p ? Number(p.sold.toFixed(4)) : null,
                pricedQty: p?.qty ?? null,
                avg: group?.qty
                  ? Number((group.amount / group.qty).toFixed(2))
                  : null,
                perTon:
                  price !== null &&
                  report &&
                  report.tons > 0 &&
                  output !== undefined
                    ? Number(((price * output) / report.tons).toFixed(2))
                    : null,
              };
            }),
          };
        }),
        monthly: Array.from(monthly, ([month, values]) => ({
          month,
          ...summary(values, products.size === 1),
        })),
      };
    },
  ).sort((a, b) => b.orderCount - a.orderCount || a.code.localeCompare(b.code));
}
