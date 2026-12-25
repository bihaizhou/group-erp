import type { AccessCheck } from '../modules/catalog.js';

const pageCheck = (id: string): AccessCheck => ({
  type: 'page',
  id,
  action: 'access',
});
const compositeCheck = (id: string, action: string): AccessCheck => ({
  type: 'composite',
  id,
  action,
});
const settingsCheck = (id: string, action: string): AccessCheck => ({
  type: 'settings',
  id,
  action,
});

export const reviewChecks: readonly AccessCheck[] = [
  pageCheck('people-approvals'),
  settingsCheck('hse', 'approve'),
  settingsCheck('assets', 'approve'),
  settingsCheck('production', 'approve'),
  settingsCheck('organization', 'approve'),
  compositeCheck('procurement.requests', 'review'),
  compositeCheck('procurement.orders', 'review'),
  compositeCheck('requisitions.requests', 'review'),
  compositeCheck('sales.orders', 'review'),
  compositeCheck('warehouse.documents', 'review'),
  compositeCheck('warehouse.transfers', 'review'),
  compositeCheck('warehouse.counts', 'review'),
];
