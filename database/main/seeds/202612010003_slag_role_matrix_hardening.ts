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

function addPages(grants: Grant[], pages: readonly string[]): boolean {
  const existing = new Set(
    grants
      .filter((g) => g.resource?.type === 'page' && g.resource.id)
      .map((g) => g.resource!.id!),
  );
  let changed = false;
  for (const id of pages) {
    if (existing.has(id)) continue;
    grants.push({
      resource: { type: 'page', id },
      actions: [{ action: 'access' }],
    });
    existing.add(id);
    changed = true;
  }
  return changed;
}

function addSettingsActions(
  grants: Grant[],
  settingsId: string,
  actions: readonly string[],
): boolean {
  let target = grants.find(
    (g) => g.resource?.type === 'settings' && g.resource.id === settingsId,
  );
  let changed = false;
  if (!target) {
    target = {
      resource: { type: 'settings', id: settingsId },
      actions: [],
    };
    grants.push(target);
    changed = true;
  }
  const existing = new Set((target.actions ?? []).map((a) => a.action));
  target.actions = target.actions ?? [];
  for (const action of actions) {
    if (existing.has(action)) continue;
    target.actions.push({ action });
    existing.add(action);
    changed = true;
  }
  return changed;
}

/**
 * Hardens role & permission coverage for real-world slag disposal ERP scenarios:
 * - Restores 4 missing HSE pages to HSE roles + adds lightweight `hse-reporter`.
 * - Exposes `sales-price-lists` and `sales-receivables` to sales roles.
 * - Grants `position-permissions` + `settings:authorization.permission-sets:assign`
 *   to `system-administrator` so non-root IT admins can manage position templates.
 * - Introduces dedicated `production-weighbills` page grants + `production-weighbill-operator`.
 * - Adds `operations-project-manager` (own-company issue management).
 * - Adds formal Finance permission sets (`finance-project-accountant`,
 *   `finance-project-viewer`, `finance-group-viewer`) with SoD sales receivables access.
 */
export default defineSeed({
  name: '202612010003_slag_role_matrix_hardening',
  transaction: true,
  async run({ repository }: Pick<SeedContext, 'repository'>) {
    const sets = repository('authorizationPermissionSets');

    const patchSet = async (
      key: string,
      mutate: (grants: Grant[]) => boolean,
    ) => {
      const row = await sets.findOne({ filter: { key } });
      if (!row) return;
      const grants = decodeGrants(row.grants);
      if (!mutate(grants)) return;
      await sets.updateOne({
        filter: { key },
        values: {
          grants: encodeGrants(row.grants, grants),
          updatedAt: new Date(),
        },
      });
    };

    const ensureSet = async (definition: {
      key: string;
      title: string;
      pages: readonly string[];
      settings: readonly [string, readonly string[]][];
    }) => {
      if (await sets.exists({ filter: { key: definition.key } })) return;
      const grants: Grant[] = [
        ...definition.pages.map((id) => ({
          resource: { type: 'page', id },
          actions: [{ action: 'access' }],
        })),
        ...definition.settings.map(([id, actions]) => ({
          resource: { type: 'settings', id },
          actions: actions.map((action) => ({ action })),
        })),
      ];
      await sets.createOne({
        values: {
          id: definition.key,
          key: definition.key,
          title: encodeAuthorizationTitle(definition.title),
          grants,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
    };

    // 1. Restore missing 4 HSE operational pages to all HSE roles
    const missingHsePages = [
      'hse-inspections',
      'hse-work-permits',
      'hse-training-records',
      'hse-actions',
    ] as const;
    for (const key of [
      'hse-project-manager',
      'hse-project-approver',
      'hse-group-viewer',
      'hse-system-admin',
    ]) {
      await patchSet(key, (grants) => addPages(grants, missingHsePages));
    }

    // 2. Expose sales price lists & sales receivables to sales roles
    for (const key of ['sales-order-operator', 'sales-order-reviewer']) {
      await patchSet(key, (grants) =>
        addPages(grants, ['sales-price-lists', 'sales-receivables']),
      );
    }

    // 3. Complete system-administrator (non-root IT admin) with position-permissions
    await patchSet('system-administrator', (grants) => {
      const p = addPages(grants, ['position-permissions']);
      const a = addSettingsActions(grants, 'authorization.permission-sets', [
        'assign',
      ]);
      return p || a;
    });

    // 4. Grant dedicated `production-weighbills` page to production & controlled-warehouse roles
    for (const key of [
      'production-manager',
      'production-lead',
      'production-group-viewer',
      'production-system-admin',
      'warehouse-controlled-operator',
    ]) {
      await patchSet(key, (grants) => addPages(grants, ['production-weighbills']));
    }

    // 5. Add procurement-overview to group purchaser
    await patchSet('procurement-group-purchaser', (grants) =>
      addPages(grants, ['procurement-overview']),
    );

    // 6. Keep business administrator aligned with new page & finance settings
    await patchSet('administrator', (grants) => {
      const p = addPages(grants, ['production-weighbills']);
      const s1 = addSettingsActions(grants, 'production', ['report']);
      const s2 = addSettingsActions(grants, 'finance', [
        'read',
        'manage',
        'readAll',
      ]);
      return p || s1 || s2;
    });

    // 7. Create dedicated business roles needed by real slag disposal operations
    await ensureSet({
      key: 'production-weighbill-operator',
      title: '原渣过磅司磅员',
      pages: ['production-overview', 'production-weighbills'],
      settings: [['production', ['read', 'report']]],
    });

    await ensureSet({
      key: 'hse-reporter',
      title: '安环隐患与事件上报',
      pages: ['hse-overview', 'hse-hazards', 'hse-incidents'],
      settings: [['hse', ['read', 'report']]],
    });

    await ensureSet({
      key: 'operations-project-manager',
      title: '运营项目维护',
      pages: ['operations-overview', 'operations-issues', 'operations-targets'],
      settings: [['operations', ['read', 'manage']]],
    });

    await ensureSet({
      key: 'finance-project-accountant',
      title: '本公司财务会计',
      pages: ['finance-overview', 'sales-receivables', 'production-weighbills'],
      settings: [['finance', ['read', 'manage']]],
    });

    await ensureSet({
      key: 'finance-project-viewer',
      title: '本公司财务查看',
      pages: ['finance-overview', 'sales-receivables'],
      settings: [['finance', ['read']]],
    });

    await ensureSet({
      key: 'finance-group-viewer',
      title: '集团财务查看',
      pages: ['finance-overview', 'sales-receivables'],
      settings: [['finance', ['read', 'readAll']]],
    });
  },
});
