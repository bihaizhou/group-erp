import { defineSeed, type SeedContext } from '@nocobase/db';
import { encodeAuthorizationTitle } from '@nocobase/authorization/core';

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

function removePages(grants: Grant[], pages: readonly string[]): boolean {
  const drop = new Set(pages);
  const before = grants.length;
  for (let i = grants.length - 1; i >= 0; i -= 1) {
    const g = grants[i];
    if (g?.resource?.type === 'page' && g.resource.id && drop.has(g.resource.id)) {
      grants.splice(i, 1);
    }
  }
  return grants.length !== before;
}

/**
 * Cleanly separates read-only production oversight from workshop shift entry:
 * 1. Removes `production-report` (the workshop shift-entry form that requires
 *    `orgPositions.productionRole === 'production'`) from `production-group-viewer`
 *    so HQ viewers never see a dead menu item.
 * 2. Adds `production-project-viewer` (company-scoped read-only production
 *    oversight for Project GMs / approvers) with dashboards, shift reports,
 *    weighbills, schedules, equipment, maintenance plans, downtime and overtime,
 *    explicitly excluding `production-report` and `production-setup`.
 */
export default defineSeed({
  name: '202612070001_production_role_boundary_cleanup',
  transaction: true,
  async run({ repository }: Pick<SeedContext, 'repository'>) {
    const sets = repository('authorizationPermissionSets');

    // 1. Remove workshop entry page `production-report` from HQ read-only viewer
    const groupViewer = await sets.findOne({
      filter: { key: 'production-group-viewer' },
    });
    if (groupViewer) {
      const grants = decodeGrants(groupViewer.grants);
      if (removePages(grants, ['production-report'])) {
        await sets.updateOne({
          filter: { key: 'production-group-viewer' },
          values: {
            grants: encodeGrants(groupViewer.grants, grants),
            updatedAt: new Date(),
          },
        });
      }
    }

    // 2. Ensure dedicated company-scoped read-only `production-project-viewer`
    const key = 'production-project-viewer';
    const pages = [
      'production-overview',
      'production-shift-reports',
      'production-weighbills',
      'production-schedules',
      'production-equipment',
      'production-maintenance-plans',
      'production-downtime',
      'production-overtime',
    ] as const;
    const grants: Grant[] = [
      ...pages.map((id) => ({
        resource: { type: 'page', id },
        actions: [{ action: 'access' }],
      })),
      {
        resource: { type: 'settings', id: 'production' },
        actions: [{ action: 'read' }],
      },
    ];
    if (!(await sets.exists({ filter: { key } }))) {
      await sets.createOne({
        values: {
          id: key,
          key,
          title: encodeAuthorizationTitle('本公司生产查看'),
          grants,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
    }
  },
});
