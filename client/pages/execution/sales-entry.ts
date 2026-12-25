import type { Draft, InputLine } from './model.js';
import type { Board } from './use-market.js';
export function salesQuote(board: Board | undefined, id: string) {
  const lot = board?.lots.find((l) => l.id === id);
  if (
    !board?.visible ||
    !lot ||
    lot.state !== 'closed' ||
    lot.snapshot?.status !== '2' ||
    !lot.snapshot.price ||
    lot.order ||
    !lot.goodsId
  )
    return;
  const warehouse = board.warehouses.find((w) => w.id === lot.warehouseId);
  const item = warehouse?.products.find((p) => p.id === lot.skuId);
  if (!item?.active || !item.baseUnitId || item.unit !== lot.unit) return;
  return {
    lot,
    warehouseName: warehouse?.name,
    unitId: item.baseUnitId,
    price: lot.snapshot.price,
  };
}
export const linkedSale = (source: string | undefined | null) =>
  !!source?.startsWith('erp-sale-');
export function salesPriceKey(draft: Draft) {
  if (
    !draft.subjectId ||
    !draft.partnerId ||
    !draft.occurredOn ||
    linkedSale(draft.sourceRef) ||
    !/^[A-Z]{3}$/i.test(draft.currency)
  )
    return '';
  return JSON.stringify([
    draft.subjectId,
    draft.partnerId,
    draft.occurredOn,
    draft.currency.toUpperCase(),
    draft.lines.map(({ id, selection: s }) => [
      id,
      s?.skuId,
      s?.unitId,
      s?.unitRuleId,
    ]),
  ]);
}
export function customerPrice(
  line: InputLine,
  currency: string,
  price: { currency: string; unitPrice: string | null } | null,
) {
  if (
    !line.selection?.unitId ||
    line.selection.unitRuleId ||
    !price ||
    currency.toUpperCase() !== price.currency.toUpperCase()
  )
    return null;
  return price.unitPrice;
}
export const changedSalesProduct = (
  old: InputLine | undefined,
  next: InputLine,
) =>
  old?.selection?.skuId !== next.selection?.skuId ||
  old?.selection?.unitId !== next.selection?.unitId ||
  old?.selection?.unitRuleId !== next.selection?.unitRuleId;

/** Round a quote line once in fen, including exact half-cent amounts. */
export function quoteAmount(quantity: string, price: string, locale?: string) {
  if (!/^\d+(?:\.\d+)?$/.test(quantity) || !/^\d+(?:\.\d+)?$/.test(price))
    return '—';
  const [q, qs = ''] = quantity.split('.'),
    [p, ps = ''] = price.split('.');
  const scale = 10n ** BigInt(qs.length + ps.length);
  const cents = (BigInt(q + qs) * BigInt(p + ps) * 100n + scale / 2n) / scale;
  const whole = (cents / 100n).toLocaleString(locale);
  const decimal =
    new Intl.NumberFormat(locale)
      .formatToParts(0.1)
      .find((v) => v.type === 'decimal')?.value ?? '.';
  return whole + decimal + (cents % 100n).toString().padStart(2, '0');
}

export function offerDescription(name: string, unit: string, quantity: string) {
  return [name, quantity && quantity + unit, '元/' + unit]
    .filter(Boolean)
    .join(' · ');
}
/** Platform history has no "auto-generated" flag. Only regenerate our exact format. */
export function isAutomaticOffer(text: string) {
  const parts = text.split(' · ');
  const price = parts.pop(),
    amount = parts.pop();
  if (!price?.startsWith('元/') || !amount || !parts.length) return false;
  const unit = price.slice(2);
  if (!unit || !amount.endsWith(unit)) return false;
  const quantity = amount.slice(0, -unit.length);
  return (
    /^\d+(?:\.\d+)?$/.test(quantity) &&
    text === offerDescription(parts.join(' · '), unit, quantity)
  );
}
