import { randomUUID } from 'node:crypto';
import { defineSeed, type SeedContext } from '@nocobase/db';

type GrantAction = { action: string; policy?: unknown };
type Grant = {
  resource?: { type?: string; id?: string };
  actions?: GrantAction[];
};

function decodeGrants(raw: unknown): Grant[] {
  let cur = raw;
  for (let i = 0; i < 3; i += 1) {
    if (typeof cur === 'string') {
      try {
        cur = JSON.parse(cur);
      } catch {
        return [];
      }
    } else {
      break;
    }
  }
  return Array.isArray(cur) ? structuredClone(cur as Grant[]) : [];
}

function encodeGrants(original: unknown, grants: Grant[]): string | Grant[] {
  return typeof original === 'string' ? JSON.stringify(grants) : grants;
}

/**
 * 2026-12-14 enterprise governance hardening:
 * 1. Grant `settings:finance:approve` to `finance-project-viewer` (Project GM U01)
 *    so Project GMs can act as the second-eye approver to reopen closed monthly
 *    accounting periods (`反结账`) while keeping regular financial ledgers read-only.
 * 2. Complete commercial-price masking coverage on `warehouse-stock-reverser`
 *    so warehouse keepers holding reversal permission remain price-masked.
 * 3. Grant `procurement.requests:read` (company-scoped) to `procurement-order-operator`
 *    so Project Buyers (U06) can see approved company purchase requests on the
 *    procurement dashboard and PR list instead of guessing SKUs blindly.
 */
export default defineSeed({
  name: '202612140002_finance_gm_reopen_and_price_masking',
  transaction: true,
  async run({ repository }: Pick<SeedContext, 'repository'>) {
    const now = new Date();
    const sets = repository('authorizationPermissionSets');

    // 1. Project GM (`finance-project-viewer`): add `settings:finance:approve`
    const viewer = await sets.findOne({
      filter: { key: 'finance-project-viewer' },
    });
    if (viewer) {
      const grants = decodeGrants(viewer.grants);
      let finGrant = grants.find(
        (g) => g.resource?.type === 'settings' && g.resource.id === 'finance',
      );
      let changed = false;
      if (!finGrant) {
        finGrant = { resource: { type: 'settings', id: 'finance' }, actions: [] };
        grants.push(finGrant);
        changed = true;
      }
      finGrant.actions = finGrant.actions ?? [];
      if (!finGrant.actions.some((a) => a.action === 'approve')) {
        finGrant.actions.push({ action: 'approve' });
        changed = true;
      }
      if (changed) {
        await sets.updateOne({
          filter: { key: 'finance-project-viewer' },
          values: {
            grants: encodeGrants(viewer.grants, grants),
            updatedAt: now,
          },
        });
      }
    }

    // 2. Complete price masking on `warehouse-stock-reverser`
    for (const field of ['unitPrice', 'amount'] as const) {
      const existing = await repository('appFieldPolicies').findOne({
        filter: {
          permissionSetKey: 'warehouse-stock-reverser',
          resource: 'execution.document.line',
          field,
        },
      });
      if (existing) continue;
      await repository('appFieldPolicies').createOne({
        values: {
          id: randomUUID(),
          permissionSetKey: 'warehouse-stock-reverser',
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

    // 3. Project Buyer (`procurement-order-operator`): read own-company PRs
    const buyerSet = await sets.findOne({
      filter: { key: 'procurement-order-operator' },
    });
    const reviewerSet = await sets.findOne({
      filter: { key: 'procurement-request-reviewer' },
    });
    if (buyerSet && reviewerSet) {
      const buyerGrants = decodeGrants(buyerSet.grants);
      const revGrants = decodeGrants(reviewerSet.grants);
      const revPrGrant = revGrants.find(
        (g) =>
          g.resource?.type === 'composite' &&
          g.resource.id === 'procurement.requests',
      );
      const revReadAction = revPrGrant?.actions?.find(
        (a) => a.action === 'read',
      );
      let changed = false;
      if (revReadAction) {
        let buyerPrGrant = buyerGrants.find(
          (g) =>
            g.resource?.type === 'composite' &&
            g.resource.id === 'procurement.requests',
        );
        if (!buyerPrGrant) {
          buyerPrGrant = {
            resource: { type: 'composite', id: 'procurement.requests' },
            actions: [structuredClone(revReadAction)],
          };
          buyerGrants.push(buyerPrGrant);
          changed = true;
        } else if (
          !(buyerPrGrant.actions ?? []).some((a) => a.action === 'read')
        ) {
          buyerPrGrant.actions = [
            ...(buyerPrGrant.actions ?? []),
            structuredClone(revReadAction),
          ];
          changed = true;
        }
      }
      if (
        !buyerGrants.some(
          (g) =>
            g.resource?.type === 'page' &&
            g.resource.id === 'procurement-requests',
        )
      ) {
        buyerGrants.push({
          resource: { type: 'page', id: 'procurement-requests' },
          actions: [{ action: 'access' }],
        });
        changed = true;
      }
      if (changed) {
        await sets.updateOne({
          filter: { key: 'procurement-order-operator' },
          values: {
            grants: encodeGrants(buyerSet.grants, buyerGrants),
            updatedAt: now,
          },
        });
      }
    }
  },
});
