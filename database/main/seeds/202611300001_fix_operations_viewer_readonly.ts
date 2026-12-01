import { defineSeed, type SeedContext } from '@nocobase/db';

type Grant = {
  resource?: { type?: string; id?: string };
  actions?: { action: string }[];
};

/**
 * Ensures the read-only `operations-project-viewer` permission set no longer
 * carries `manage` on `settings/operations` on existing installations.
 */
export default defineSeed({
  name: '202611300001_fix_operations_viewer_readonly',
  transaction: true,
  async run({ repository }: Pick<SeedContext, 'repository'>) {
    const sets = repository('authorizationPermissionSets');
    const row = await sets.findOne({
      filter: { key: 'operations-project-viewer' },
    });
    if (!row) return;
    const grants = (
      typeof row.grants === 'string'
        ? JSON.parse(row.grants)
        : structuredClone(row.grants)
    ) as Grant[];
    let changed = false;
    const next = grants.map((grant) => {
      if (
        grant.resource?.type === 'settings' &&
        grant.resource?.id === 'operations' &&
        Array.isArray(grant.actions)
      ) {
        const filtered = grant.actions.filter(
          (item) => item.action !== 'manage',
        );
        if (filtered.length !== grant.actions.length) {
          changed = true;
          return { ...grant, actions: filtered };
        }
      }
      return grant;
    });
    if (changed) {
      await sets.updateOne({
        filter: { key: 'operations-project-viewer' },
        values: {
          grants: typeof row.grants === 'string' ? JSON.stringify(next) : next,
          updatedAt: new Date(),
        },
      });
    }

    // Disambiguate custom `system-administrator` from built-in `root` ("系统管理员").
    const sysAdmin = await sets.findOne({
      filter: { key: 'system-administrator' },
    });
    if (sysAdmin) {
      const title =
        typeof sysAdmin.title === 'string'
          ? sysAdmin.title
          : JSON.stringify(sysAdmin.title ?? '');
      if (title === JSON.stringify('系统管理员') || title === '系统管理员') {
        await sets.updateOne({
          filter: { key: 'system-administrator' },
          values: {
            title:
              typeof sysAdmin.title === 'string'
                ? JSON.stringify('权限与用户管理员')
                : '权限与用户管理员',
            updatedAt: new Date(),
          },
        });
      }
    }
  },
});
