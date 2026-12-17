import { createHash } from 'node:crypto';

// The in-app plugin has a unique VARCHAR(36) deliveryId. Keep existing short
// keys and hash the entire long key so recipient and event remain distinct.
export function inAppDeliveryId(key: string): string {
  if (key.length <= 36) return key;
  return 'erp:' + createHash('sha256').update(key).digest('hex').slice(0, 32);
}
