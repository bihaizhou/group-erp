import { createRequire } from 'node:module';
import path from 'node:path';
import { describeMigration } from '@nocobase/app-testing/server';
import { expect } from 'vitest';
const require = createRequire(import.meta.url);
describeMigration('202612160002_purchase_return_settlements', {
  sources: [
    {
      packageName: '@nocobase/app-plugin-authorization',
      directory: path.join(
        path.dirname(
          require.resolve('@nocobase/app-plugin-authorization/package.json'),
        ),
        'dist/database/migrations',
      ),
    },
    {
      packageName: 'purchase-return-test',
      directory: path.resolve(
        import.meta.dirname,
        '../../database/main/migrations',
      ),
    },
  ],
  up: async ({ connection, expectCollection }) => {
    const ledger = await expectCollection('finPurchaseReturns').toExist();
    expect(ledger.primaryKey).toEqual(['id']);
    const record = {
      id: 'one',
      subjectId: 'A',
      returnId: 'ret',
      orderId: 'po',
      payableId: 'ap',
      targetId: null,
      method: 'refund',
      amount: '1200.00',
      businessDate: '2026-12-15',
      evidence: 'test',
      evidenceKey: 'k',
      createdAt: new Date(),
      createdBy: 'tester',
    };
    const insert = (id: string, subjectId: string) =>
      connection.query
        .insertInto('finPurchaseReturns')
        .values({ ...record, id, subjectId })
        .execute();
    await insert('one', 'A');
    await insert('two', 'B');
    await expect(insert('three', 'A')).rejects.toThrow();
  },
  down: async ({ expectCollection }) => {
    await expectCollection('finPurchaseReturns').not.toExist();
  },
});
