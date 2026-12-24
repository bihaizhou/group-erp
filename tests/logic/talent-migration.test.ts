// @vitest-environment node
import path from 'node:path';
import { describeMigration } from '@nocobase/app-testing/server';
import { expect } from 'vitest';
describeMigration('202612240001_talent_boards', {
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
    const c = await expectCollection('hrTalentBoards').toExist();
    expect(c.primaryKey).toEqual(['id']);
    await expectCollection('hrTalentBoards').toHaveField('layout', {
      nullable: false,
    });
  },
  down: async ({ expectCollection }) => {
    await expectCollection('hrTalentBoards').not.toExist();
  },
});
