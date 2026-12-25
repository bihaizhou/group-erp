import type { DatabaseConnection, RepositoryRecord as Row } from '@nocobase/db';
import { z } from 'zod';
import { businessDate } from './business-date.js';
import { executionRepo } from './execution-access.js';
import {
  inventoryError as fail,
  stockMicros,
  stockDeltaMicros,
  stockQuantity,
} from './inventory-quantity.js';
import type { MaterialPolicies } from './material-service.js';
import { amountCents } from './order-amount.js';
import { sumPayments } from './sales-ledger-service.js';
import { readStock } from './sales-market.js';
import { productFutures } from './material-futures.js';
import { futuresQuotes, symbols } from './sales-futures.js';
import {
  forecastData,
  type Deal,
  type DealBoard,
} from '../../shared/sales-deals.js';

export const dealQuery = z.strictObject({
  subjectId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  skuId: z.string().uuid(),
});
type Query = z.infer<typeof dealQuery>;
type Scope = { cash: boolean; invoice: boolean };
const asText = (value: unknown) =>
  value instanceof Date
    ? value.toISOString()
    : typeof value === 'string' || typeof value === 'number'
      ? String(value)
      : '';
const qty = (value: unknown) => stockMicros(asText(value ?? '0'));
const num = (n: bigint) => Number(stockQuantity(n));

export function settlement(
  line: Row,
  receipts: Row[],
  payments: Map<string, bigint>,
  scope: Scope,
) {
  const sold = qty(line.baseQuantity),
    shipped = qty(line.fulfilledQuantity),
    returned = qty(line.returnedQuantity),
    closed = qty(line.closedQuantity);
  const remaining = sold + qty(line.replacementQuantity) - shipped - closed;
  let due = 0n,
    paid = 0n,
    billed = 0;
  let full = receipts.length > 0;
  let receiptId: string | undefined;
  for (const r of receipts) {
    const charge = amountCents(asText(r.amount)),
      collected = payments.get(asText(r.id)) ?? 0n;
    due += charge;
    paid += collected;
    if (r.invoiceReference && charge > 0n) billed++;
    if (charge <= 0n || collected < charge || !r.invoiceReference) {
      full = false;
      receiptId ??= asText(r.id);
    }
  }
  return {
    sold: num(sold),
    shipped: num(shipped),
    returned: num(returned),
    closed: num(closed),
    pending: num(remaining > 0n ? remaining : 0n),
    due: scope.cash ? Number(due) / 100 : null,
    paid: scope.cash ? Number(paid) / 100 : null,
    bills: receipts.length,
    billed: scope.invoice ? billed : null,
    complete:
      scope.cash &&
      scope.invoice &&
      shipped > returned &&
      remaining === 0n &&
      full,
    receiptId:
      scope.cash && scope.invoice
        ? (receiptId ?? (receipts[0] ? asText(receipts[0].id) : undefined))
        : undefined,
  };
}

// Rewind posted deltas only. The current business day is a live balance.
export function balances(
  dates: string[],
  current: string,
  movements: Row[],
  zone: string,
) {
  const daily = new Map<string, bigint>();
  for (const m of movements) {
    const date = businessDate(zone, new Date(asText(m.createdAt)));
    daily.set(
      date,
      (daily.get(date) ?? 0n) + stockDeltaMicros(asText(m.deltaQuantity)),
    );
  }
  const days = [...daily.keys()].sort().reverse(),
    result = new Map<string, number | null>();
  let balance = qty(current),
    i = 0;
  for (const date of [...new Set(dates)].sort().reverse()) {
    while (i < days.length && days[i] > date) balance -= daily.get(days[i++])!;
    result.set(date, balance >= 0n ? num(balance) : null);
  }
  return result;
}
const settings = () => {
  const url = process.env.SALES_FORECAST_URL,
    model = process.env.SALES_FORECAST_MODEL,
    token = process.env.SALES_FORECAST_TOKEN;
  return url?.startsWith('https://') && model && token
    ? { url, model, token }
    : null;
};
export async function salesDeals(
  c: DatabaseConnection,
  q: Query,
  p: MaterialPolicies,
  scope: Scope,
  zone: string,
) {
  const { subjectId, warehouseId, skuId } = q;
  const stock = await readStock(c, subjectId, p);
  const product = stock.warehouses
    .find((w) => w.id === warehouseId)
    ?.products.find((v) => v.id === skuId);
  if (!product) return fail('STOCK_FORBIDDEN');
  const today = businessDate(zone);
  const [orders, lines, movements, mapping] = await Promise.all([
    executionRepo(c, 'salesOrders', p).findMany({
      filter: { subjectId, warehouseId, status: 'approved' },
      limit: 20001,
    }),
    executionRepo(c, 'salesOrderLines', p).findMany({
      filter: { subjectId, skuId, status: 'active' },
      limit: 20001,
    }),
    c.repository('stockMovements').findMany({
      filter: q,
      select: (s) => s.fields('createdAt', 'deltaQuantity'),
      limit: 20001,
    }),
    productFutures(c),
  ]);
  if (orders.length > 20000 || lines.length > 20000)
    return fail('STOCK_QUERY_TOO_BROAD');
  const byId = new Map(
    orders
      .filter(
        (o) =>
          o.currency === 'CNY' && asText(o.occurredOn).slice(0, 10) <= today,
      )
      .map((o) => [o.id, o]),
  );
  const matched = lines
    .flatMap((l) => {
      const o = byId.get(l.orderId);
      return o && (!product.baseUnitId || product.baseUnitId === l.baseUnitId)
        ? [{ o, l, date: asText(o.occurredOn).slice(0, 10) }]
        : [];
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        asText(a.o.createdAt).localeCompare(asText(b.o.createdAt)) ||
        asText(a.l.id).localeCompare(asText(b.l.id)),
    );
  const byLine = new Map<string, Row[]>(),
    payments = new Map<string, bigint>();
  if (scope.cash || scope.invoice) {
    for (let i = 0; i < matched.length; i += 200) {
      const ids = matched.slice(i, i + 200).map(({ l }) => asText(l.id));
      const rows = await c.repository('salesReceivables').findMany({
        filter: (f) =>
          f.and([
            f.string('subjectId').eq(subjectId),
            f.or(ids.map((id) => f.string('orderLineId').eq(id))),
            f.string('status').ne('void'),
          ]),
        limit: 20001,
      });
      if (rows.length > 20000) return fail('STOCK_QUERY_TOO_BROAD');
      for (const r of rows) {
        const key = asText(r.orderLineId);
        if (!byLine.has(key)) byLine.set(key, []);
        byLine.get(key)!.push(r);
      }
      if (scope.cash)
        for (const [id, n] of await sumPayments(
          c,
          rows.map((r) => asText(r.id)),
        ))
          payments.set(id, n);
    }
  }
  const history =
    movements.length > 20000
      ? new Map<string, number>()
      : balances(
          matched.map((m) => m.date),
          product.quantity,
          movements,
          zone,
        );
  const rows: Deal[] = matched.map(({ o, l, date }) => {
    // Keep prices per base unit. A reference conversion has no fixed exchange ratio.
    const price = Number(l.unitPrice);
    return {
      id: asText(l.id),
      orderId: asText(o.id),
      code: asText(o.code),
      date,
      stock: history.get(date) ?? null,
      price:
        price > 0
          ? l.unitId === l.baseUnitId
            ? price
            : l.conversionModeSnapshot === 'reference' ||
                !Number(l.baseQuantity)
              ? null
              : Number(
                  (
                    (price * Number(l.quantity)) /
                    Number(l.baseQuantity)
                  ).toFixed(2),
                )
          : null,
      ...settlement(l, byLine.get(asText(l.id)) ?? [], payments, scope),
    };
  });
  const map = mapping.get(skuId);
  const symbol =
    map && !map.conflict
      ? (symbols.find((s) => s === map.symbol) ?? null)
      : null;
  const quotes = symbol ? await futuresQuotes(symbol) : null;
  const {
    latest,
    futures,
    history: pairs,
  } = forecastData(rows, quotes?.daily ?? {}, today);
  const forecast = !latest
    ? 'staleQuote'
    : pairs.length < 3 || !/^(吨|公吨|t|ton|tonne)$/i.test(product.unit)
      ? 'shortHistory'
      : !settings()
        ? 'unconfigured'
        : 'ready';
  const board: DealBoard = { rows, symbol, latest, futures, forecast };
  return { board, pairs, today };
}
export async function predictSales({
  board,
  pairs,
  today,
}: Awaited<ReturnType<typeof salesDeals>>) {
  const cfg = settings();
  if (!cfg || board.forecast !== 'ready') return null;
  try {
    const result = await fetch(cfg.url, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + cfg.token,
      },
      body: JSON.stringify({
        model: cfg.model,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'Estimate today’s sale price in CNY per tonne based on the supplied paired transactions and futures closes. Output only JSON {"price": number}.',
          },
          {
            role: 'user',
            content: JSON.stringify({
              today,
              symbol: board.symbol,
              latest: board.latest,
              history: pairs,
            }),
          },
        ],
      }),
    });
    if (!result.ok) return null;
    const response = z
      .object({
        choices: z
          .array(z.object({ message: z.object({ content: z.string() }) }))
          .min(1),
      })
      .parse(await result.json());
    return z
      .object({ price: z.number().positive().max(1e8) })
      .parse(JSON.parse(response.choices[0].message.content)).price;
  } catch {
    return null;
  }
}
