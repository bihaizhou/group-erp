import { expect } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { createStandaloneServer } from '../../server/standalone.js';

const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: { secret: 'test-auth-secret-at-least-32-characters' },
  },
});

test('registered primary key generation agrees with physical inspection for authorization', async ({
  connection,
  app,
}) => {
  const entries = app.container
    .resolve(authorizationToken)
    .database.collections.list();
  let compared = 0;
  const mismatches: string[] = [];
  for (const { name } of entries) {
    if (name.includes('.')) continue;
    const definition = await connection.collections.get(name);
    const primary = definition?.constraints?.find((c) => c.type === 'primary');
    const key = primary?.fields[0];
    const field = definition?.fields?.find((f) => f.name === key);
    // Only resolved scalar keys take the fast path. Views and unrecognized
    // metadata retain the original physical lookup.
    if (!field || !('db' in field) || !field.db?.physicalDataType) continue;
    const physical = await connection.collections.getPhysical(name);
    const first = physical?.primaryKey?.columns[0];
    const column = physical?.columns.find(
      (c) => c.columnName === (first ?? key),
    );
    if (!column) throw new Error('Missing primary column for ' + name);
    const actual = Boolean(
      ('autoIncrement' in field && field.autoIncrement) ||
      ('defaultValue' in field && field.defaultValue !== undefined) ||
      field.db.defaultExpression !== undefined ||
      field.db.generated !== undefined,
    );
    const expected = Boolean(
      column.autoIncrement ||
      column.default !== undefined ||
      column.generated !== undefined,
    );
    if (actual !== expected) mismatches.push(name);
    compared++;
  }
  expect(compared).toBeGreaterThan(0);
  expect(mismatches).toEqual([]);
});
