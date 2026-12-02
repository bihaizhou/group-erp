/**
 * Exact fixed-point decimal arithmetic backed by BigInt.
 * Eliminates IEEE-754 floating-point drift (e.g. 0.1 + 0.2 !== 0.3) in
 * financial amounts, tax calculations, and slag tonnage/dry-weight math.
 */

const POW10_CACHE = new Map<number, bigint>();

function pow10(scale: number): bigint {
  let cached = POW10_CACHE.get(scale);
  if (cached === undefined) {
    cached = 10n ** BigInt(scale);
    POW10_CACHE.set(scale, cached);
  }
  return cached;
}

/**
 * Half-away-from-zero integer division for exact accounting rounding.
 */
function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) return 0n;
  const negative = (numerator < 0n) !== (denominator < 0n);
  const absNum = numerator < 0n ? -numerator : numerator;
  const absDen = denominator < 0n ? -denominator : denominator;
  const quotient = absNum / absDen;
  const remainder = absNum % absDen;
  const rounded = remainder * 2n >= absDen ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

function normalizeDecimalString(value: unknown): string {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '0';
    // Avoid scientific notation for reasonable business values
    return value.toFixed(8).replace(/\.?0+$/, '') || '0';
  }
  if (typeof value !== 'string') return '0';
  const trimmed = value.trim().replaceAll(',', '');
  if (!trimmed) return '0';
  if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) return trimmed;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return '0';
  return parsed.toFixed(8).replace(/\.?0+$/, '') || '0';
}

/**
 * Parse a decimal value into a scaled BigInt with exact half-up rounding.
 */
export function parseScaled(value: unknown, scale: number): bigint {
  const raw = normalizeDecimalString(value);
  const negative = raw.startsWith('-');
  const unsigned = raw.replace(/^[+-]/, '');
  const [intPart = '0', fracPart = ''] = unsigned.split('.');
  const cleanInt = intPart.replace(/^0+(?=\d)/, '') || '0';

  if (fracPart.length <= scale) {
    const padded = fracPart.padEnd(scale, '0');
    const combined = BigInt(cleanInt + padded);
    return negative ? -combined : combined;
  }

  const kept = fracPart.slice(0, scale);
  const nextDigit = Number(fracPart[scale] ?? '0');
  let combined = BigInt(cleanInt + kept);
  if (nextDigit >= 5) {
    combined += 1n;
  }
  return negative ? -combined : combined;
}

/**
 * Format a scaled BigInt back to a canonical fixed-decimal string.
 */
export function formatScaled(
  scaled: bigint,
  scale: number,
  trimTrailingZeros = false,
): string {
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const factor = pow10(scale);
  const intPart = abs / factor;
  const fracPart = (abs % factor).toString().padStart(scale, '0');
  const sign = negative && abs !== 0n ? '-' : '';
  if (scale === 0) return `${sign}${intPart.toString()}`;
  const renderedFrac = trimTrailingZeros
    ? fracPart.replace(/0+$/, '')
    : fracPart;
  return renderedFrac
    ? `${sign}${intPart.toString()}.${renderedFrac}`
    : `${sign}${intPart.toString()}`;
}

export function scaledToNumber(scaled: bigint, scale: number): number {
  return Number(formatScaled(scaled, scale));
}

// ---------- Money helpers (scale = 2, i.e. cents / 分) ----------

export const MONEY_SCALE = 2;
export const TONS_SCALE = 3;
export const RATE_SCALE = 4;

export function toCents(value: unknown): bigint {
  return parseScaled(value, MONEY_SCALE);
}

export function formatMoney(cents: bigint): string {
  return formatScaled(cents, MONEY_SCALE, false);
}

export function moneyNumber(cents: bigint): number {
  return scaledToNumber(cents, MONEY_SCALE);
}

export function sumMoney(values: readonly unknown[]): bigint {
  let acc = 0n;
  for (const v of values) acc += toCents(v);
  return acc;
}

export function addMoney(a: unknown, b: unknown): bigint {
  return toCents(a) + toCents(b);
}

export function subMoney(a: unknown, b: unknown): bigint {
  return toCents(a) - toCents(b);
}

export function minMoney(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

export function maxMoney(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

/**
 * Exact multiplication of a quantity (scale 3) by a unit price (scale 4)
 * rounded half-up to cents (scale 2).
 */
export function multiplyQtyPriceToCents(
  quantity: unknown,
  unitPrice: unknown,
): bigint {
  const q = parseScaled(quantity, TONS_SCALE);
  const p = parseScaled(unitPrice, RATE_SCALE);
  // q * p has scale 7; convert to scale 2 -> divide by 10^5
  return divRoundHalfUp(q * p, pow10(TONS_SCALE + RATE_SCALE - MONEY_SCALE));
}

/**
 * Exact tax calculation: amount (cents) * taxRate (%) / (100 + taxRate) or exclusive.
 * Here taxRate is percentage (e.g. 13 for 13%), computed on tax-inclusive amount:
 * tax = amount - amount / (1 + rate/100) = amount * rate / (100 + rate)
 */
export function calcIncludedTaxCents(
  inclusiveAmount: unknown,
  taxRatePct: unknown,
): bigint {
  const amt = toCents(inclusiveAmount);
  const rate = parseScaled(taxRatePct, 2); // e.g. 13.00% -> 1300
  if (amt <= 0n || rate <= 0n) return 0n;
  return divRoundHalfUp(amt * rate, 10000n + rate);
}

/**
 * Exact unit ratio: totalMoneyCents / totalTonsMilli -> cents per ton.
 */
export function divideMoneyByTonsToCents(
  totalCents: bigint,
  totalMilliTons: bigint,
): bigint {
  if (totalMilliTons <= 0n) return 0n;
  return divRoundHalfUp(totalCents * pow10(TONS_SCALE), totalMilliTons);
}

// ---------- Tonnage helpers (scale = 3, i.e. kg / 毫吨) ----------

export function toMilliTons(value: unknown): bigint {
  return parseScaled(value, TONS_SCALE);
}

export function formatTons(milliTons: bigint): string {
  return formatScaled(milliTons, TONS_SCALE, false);
}

export function tonsNumber(milliTons: bigint): number {
  return scaledToNumber(milliTons, TONS_SCALE);
}

export function sumTons(values: readonly unknown[]): bigint {
  let acc = 0n;
  for (const v of values) acc += toMilliTons(v);
  return acc;
}

export function maxTons(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

/**
 * Exact dry tonnage: netTons * (100 - moisturePct) / 100, rounded half-up to 0.001t.
 */
export function calcDryTonsMilli(
  netTons: unknown,
  moisturePct: unknown,
): bigint {
  const net = toMilliTons(netTons);
  const pct = parseScaled(moisturePct, 2); // 0..8000 (representing 0.00..80.00%)
  const dryFactor = 10000n - pct;
  if (net <= 0n || dryFactor <= 0n) return 0n;
  return divRoundHalfUp(net * dryFactor, 10000n);
}
