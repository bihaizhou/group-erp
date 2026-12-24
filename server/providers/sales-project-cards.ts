import type { DatabaseConnection } from '@nocobase/db';
import { executionText as text } from './execution-access.js';

type ProductionMonth = { tons: number; output: Map<string, number> };
type Production = Map<string, Map<string, ProductionMonth>>;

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
  for (let i = 0; i < projectIds.length; i += 80) {
    const ids = projectIds.slice(i, i + 80);
    for (let offset = 0; ; offset += 500) {
      const rows = await conn.repository('salesFutures').findMany({
        filter: (f) => f.or(ids.map((id) => f.string('subjectId').eq(id))),
        limit: 500,
        offset,
        sort: (s) => [s.field('id').asc()],
      });
      for (const row of rows)
        if (row.symbol)
          links.set(
            text(row.subjectId) + '/' + text(row.skuId),
            text(row.symbol),
          );
      if (rows.length < 500) break;
    }
  }
  for (let i = 0; i < productionIds.length; i += 80) {
    const ids = productionIds.slice(i, i + 80);
    for (let offset = 0; ; offset += 80) {
      const reports = await conn.repository('prdShiftReports').findMany({
        filter: (f) =>
          f.and([
            f.or(ids.map((id) => f.string('subjectId').eq(id))),
            f.string('status').eq('confirmed'),
            f.date('reportDate').notBefore(from),
            f.date('reportDate').notAfter(to),
          ]),
        limit: 80,
        offset,
        sort: (s) => [s.field('id').asc()],
      });
      if (!reports.length) break;
      const byId = new Map<
        string,
        { subjectId: string; month: ProductionMonth; onDay: boolean }
      >();
      for (const r of reports) {
        const subjectId = text(r.subjectId);
        const months =
          production.get(subjectId) ?? new Map<string, ProductionMonth>();
        const key = text(r.reportDate).slice(0, 7);
        const month = months.get(key) ?? {
          tons: 0,
          output: new Map<string, number>(),
        };
        month.tons += Number(r.processedQuantity) || 0;
        months.set(key, month);
        production.set(subjectId, months);
        byId.set(text(r.id), {
          subjectId,
          month,
          onDay: !!day && text(r.reportDate).slice(0, 10) === day,
        });
      }
      for (let skip = 0; ; skip += 500) {
        const mats = await conn.repository('prdShiftReportMaterials').findMany({
          filter: (f) =>
            f.or([...byId.keys()].map((id) => f.string('reportId').eq(id))),
          limit: 500,
          offset: skip,
          sort: (s) => [s.field('id').asc()],
        });
        for (const row of mats) {
          const r = byId.get(text(row.reportId));
          if (
            !r ||
            r.subjectId !== row.subjectId ||
            !['product', 'byproduct'].includes(text(row.role))
          )
            continue;
          const id = text(row.skuId);
          if (r.onDay) {
            const totals = daily.get(r.subjectId) ?? new Map<string, number>();
            totals.set(id, (totals.get(id) ?? 0) + (Number(row.quantity) || 0));
            daily.set(r.subjectId, totals);
          }
          r.month.output.set(
            id,
            (r.month.output.get(id) ?? 0) + (Number(row.quantity) || 0),
          );
        }
        if (mats.length < 500) break;
      }
      if (reports.length < 80) break;
    }
  }
  return { links, production, daily };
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
  projects: { id: string; name: string; code: string }[],
  months: string[],
  lines: SalesLine[],
  priceMasked: boolean,
  inputs: { production: Production; links: Map<string, string> },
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
  function summary(b: ReturnType<typeof bucket>) {
    return {
      orderCount: b.orders.size,
      amount: b.priced ? Number(b.amount.toFixed(2)) : null,
      avgUnitPrice:
        b.pricedQty && b.units.size === 1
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
        ...summary(total),
        products: Array.from(products.values(), ({ prices, ...product }) => ({
          ...product,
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
        })),
        monthly: Array.from(monthly, ([month, values]) => ({
          month,
          ...summary(values),
        })),
      };
    },
  ).sort((a, b) => b.orderCount - a.orderCount || a.code.localeCompare(b.code));
}
