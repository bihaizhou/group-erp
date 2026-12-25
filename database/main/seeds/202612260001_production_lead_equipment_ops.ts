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

function ensurePages(grants: Grant[], pages: readonly string[]): boolean {
  const existing = new Set(
    grants
      .filter((g) => g?.resource?.type === 'page' && g.resource.id)
      .map((g) => g.resource!.id!),
  );
  let changed = false;
  for (const id of pages) {
    if (!existing.has(id)) {
      grants.push({
        resource: { type: 'page', id },
        actions: [{ action: 'access' }],
      });
      existing.add(id);
      changed = true;
    }
  }
  return changed;
}

/**
 * Grants Shift Leads (`production-lead`) access to daily equipment repair and
 * maintenance plan execution pages (`production-equipment` and
 * `production-maintenance-plans`), matching slag plant practice where shift
 * leads record mechanic repairs and maintenance in ERP without issuing a
 * separate mechanic login or over-privileged manager role.
 */
export default defineSeed({
  name: '202612260001_production_lead_equipment_ops',
  transaction: true,
  async run({ repository }: Pick<SeedContext, 'repository'>) {
    const sets = repository('authorizationPermissionSets');
    const lead = await sets.findOne({
      filter: { key: 'production-lead' },
    });
    if (!lead) return;
    const grants = decodeGrants(lead.grants);
    if (
      ensurePages(grants, [
        'production-equipment',
        'production-maintenance-plans',
      ])
    ) {
      await sets.updateOne({
        filter: { key: 'production-lead' },
        values: {
          grants: encodeGrants(lead.grants, grants),
          updatedAt: new Date(),
        },
      });
    }
  },
});
