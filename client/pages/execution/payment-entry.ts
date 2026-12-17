function cents(value: string) {
  if (!/^(?:0|[1-9]\d{0,17})(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

export function paymentIssue(amount: string, outstanding: string) {
  const value = cents(amount.trim());
  const balance = cents(outstanding);
  if (value === null || value <= 0n || balance === null)
    return 'invalidPayment';
  return value > balance ? 'excessPayment' : null;
}

// Mirror the server's receipt comparison for immediate feedback. The server
// still decides whether a payment was posted, even after a reload or device change.
export const receiptReference = (value: string | null) =>
  (value ?? '')
    .normalize('NFKC')
    .replace(/[\s\p{Cf}]/gu, '')
    .toUpperCase();

type Collection = {
  amount: string;
  paidAt: string;
  method: string;
  reference: string | null;
  note: string | null;
};

export function matchesReceipt(payment: Collection, input: Collection) {
  const reference = receiptReference(input.reference);
  const value = cents(input.amount);
  return (
    Boolean(reference) &&
    receiptReference(payment.reference) === reference &&
    value !== null &&
    cents(payment.amount) === value &&
    payment.paidAt === input.paidAt &&
    payment.method === input.method
  );
}

// An interrupted response can arrive after the server has committed. Keep the
// key on retry, including when a user retypes 100.00 as 100.
export function paymentIdentity(id: string, input: Collection) {
  return { id, ...input, amount: cents(input.amount)?.toString() };
}
