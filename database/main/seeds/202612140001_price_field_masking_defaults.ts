import { randomUUID } from 'node:crypto';
import { defineSeed, type SeedContext } from '@nocobase/db';

/**
 * Default commercial-price masking baseline (Big-Tech ERP privacy standard):
 * Warehouse operators/readers and frontline production roles work with physical
 * quantities (receiving, issuing, counting, weighing) and should not see
 * commercial unit prices or monetary totals by default.
 *
 * Because field policies merge most-permissive-wins, accounts that also carry a
 * procurement, sales, or finance permission set retain full price visibility,
 * and administrators can override any row in Settings → Roles.
 */
const MASKED_PRICE_SETS = [
  'warehouse-stock-reader',
  'warehouse-stock-operator',
  'warehouse-controlled-operator',
  'warehouse-transfer-operator',
  'warehouse-count-operator',
  'production-lead',
  'production-weighbill-operator',
] as const;

const MASKED_FIELDS = ['unitPrice', 'amount'] as const;

export default defineSeed({
  name: '202612140001_price_field_masking_defaults',
  transaction: true,
  async run({ repository }: Pick<SeedContext, 'repository'>) {
    const now = new Date();
    for (const permissionSetKey of MASKED_PRICE_SETS) {
      for (const field of MASKED_FIELDS) {
        const existing = await repository('appFieldPolicies').findOne({
          filter: {
            permissionSetKey,
            resource: 'execution.document.line',
            field,
          },
        });
        if (existing) continue;
        await repository('appFieldPolicies').createOne({
          values: {
            id: randomUUID(),
            permissionSetKey,
            settingsId: null,
            resource: 'execution.document.line',
            field,
            access: 'hidden',
            version: 1,
            createdBy: 'system',
            updatedBy: 'system',
            createdAt: now,
            updatedAt: now,
          },
        });
      }
    }
  },
});
