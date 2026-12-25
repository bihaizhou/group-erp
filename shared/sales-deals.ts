export type Deal = {
  id: string;
  orderId: string;
  code: string;
  date: string;
  price: number | null;
  sold: number;
  shipped: number;
  pending: number;
  returned: number;
  closed: number;
  stock: number | null;
  due: number | null;
  paid: number | null;
  billed: number | null;
  bills: number;
  complete: boolean;
  receiptId?: string;
};
export type Benchmark = { date: string; price: number };
export type DealBoard = {
  rows: Deal[];
  symbol: string | null;
  latest: Benchmark | null;
  futures: Record<string, Benchmark | null>;
  forecast: 'ready' | 'unconfigured' | 'staleQuote' | 'shortHistory';
};
export function recentClose(
  daily: Record<string, number>,
  date: string,
): Benchmark | null {
  const instant = Date.parse(date);
  if (!Number.isFinite(instant)) return null;
  for (let i = 0; i <= 5; i++) {
    const day = new Date(instant - i * 86400000).toISOString().slice(0, 10);
    if (daily[day] > 0) return { date: day, price: daily[day] };
  }
  return null;
}
export function forecastData(
  rows: Deal[],
  daily: Record<string, number>,
  today: string,
) {
  const latest = recentClose(daily, today);
  const futures: DealBoard['futures'] = {};
  const history = rows.flatMap((r) => {
    const benchmark = recentClose(daily, r.date);
    futures[r.date] = benchmark;
    return r.date <= today && r.price && benchmark
      ? [
          {
            date: r.date,
            sale: r.price,
            futures: benchmark.price,
            tradingDate: benchmark.date,
          },
        ]
      : [];
  });
  return { latest, futures, history: history.slice(-60) };
}
