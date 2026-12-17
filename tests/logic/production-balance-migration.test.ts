// @vitest-environment node
import path from 'node:path';
import { expect } from 'vitest';
import { describeMigration } from '@nocobase/app-testing/server';

describeMigration('202612160003_production_balance_history', {
  sources: [
    {
      packageName: 'group-erp',
      directory: path.resolve(
        import.meta.dirname,
        '../../database/main/migrations',
      ),
    },
    {
      packageName: '@nocobase/app-plugin-authorization',
      directory: path.resolve(
        import.meta.dirname,
        '../../node_modules/@nocobase/app-plugin-authorization/dist/database/migrations',
      ),
    },
  ],
  up: async ({ expectCollection }) => {
    await expectCollection('prdShiftReports').toHaveField('balanceHistory', {
      nullable: true,
    });
  },
  down: async ({ connection }) => {
    await expect(
      connection.query
        .selectFrom('prdShiftReports')
        .select('balanceHistory')
        .limit(1)
        .execute(),
    ).rejects.toThrow();
    await expect(
      connection.query
        .selectFrom('prdShiftReports')
        .select('processedQuantity')
        .limit(1)
        .execute(),
    ).resolves.toBeInstanceOf(Array);
  },
});
