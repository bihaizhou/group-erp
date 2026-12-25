export const symbols = [
  'CU0',
  'AL0',
  'ZN0',
  'PB0',
  'NI0',
  'SN0',
  'RB0',
  'HC0',
  'SS0',
  'I0',
] as const;
type Quotes = {
  daily: Record<string, number>;
  monthly: Record<string, number>;
  lastDate: string;
};

export function monthlyCloses(body: string): Quotes {
  const rows: unknown = JSON.parse(
    body.slice(body.indexOf('['), body.lastIndexOf(']') + 1),
  );
  if (!Array.isArray(rows)) throw new Error('Invalid daily quotes');
  const days = new Map<string, number>();
  for (const row of rows as unknown[]) {
    if (!row || typeof row !== 'object' || !('d' in row) || !('c' in row))
      continue;
    if (typeof row.c !== 'string' && typeof row.c !== 'number') continue;
    const close = Number(row.c);
    if (
      typeof row.d === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(row.d) &&
      Number.isFinite(close) &&
      close > 0
    )
      days.set(row.d, close);
  }
  const totals = new Map<string, { sum: number; count: number }>();
  let lastDate = '';
  for (const [date, close] of days) {
    if (date > lastDate) lastDate = date;
    const month = date.slice(0, 7);
    const total = totals.get(month) ?? { sum: 0, count: 0 };
    total.sum += close;
    total.count++;
    totals.set(month, total);
  }
  if (!lastDate) throw new Error('Missing daily quotes');
  const monthly: Record<string, number> = {};
  for (const [month, { sum, count }] of totals)
    monthly[month] = Number((sum / count).toFixed(2));
  return {
    monthly,
    lastDate,
    daily: Object.fromEntries(
      [...days].sort(([a], [b]) => a.localeCompare(b)).slice(-800),
    ),
  };
}

const cache = new Map<
  string,
  { expires: number; result: Promise<Quotes | null> }
>();
export function futuresQuotes(symbol: (typeof symbols)[number]) {
  const hit = cache.get(symbol);
  if (hit && hit.expires > Date.now()) return hit.result;
  const result = fetch(
    `https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_=/InnerFuturesNewService.getDailyKLine?symbol=${symbol}`,
    { signal: AbortSignal.timeout(6000), redirect: 'error' },
  )
    .then(async (response) => {
      if (!response.ok) throw new Error('Quotes unavailable');
      return monthlyCloses(await response.text());
    })
    .catch(() => {
      cache.delete(symbol);
      return null;
    });
  cache.set(symbol, { expires: Date.now() + 900000, result });
  return result;
}
