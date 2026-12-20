// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { createStandaloneServer } from '../../server/standalone.js';
import {
  approvalUserNames,
  matchApprovalFlowRule,
} from '../../server/providers/approval-orchestrator.js';
import { send, fixture } from '../helpers/purchase-requests.js';

vi.setConfig({ testTimeout: 100_000 });
const test = createAppTest({
  createServer: createStandaloneServer,
  config: {
    app: { publicOrigin: 'http://localhost' },
    secrets: { keys: [{ version: 1, key: randomBytes(32).toString('hex') }] },
    jobs: { default: 'memory' },
    queue: { default: 'memory' },
    logging: { console: { enabled: false }, file: { enabled: false } },
  },
});

test('edits preserve rule identity and company-specific amount bands override group rules', async ({
  testApp,
  database,
}) => {
  const f = await fixture(testApp, database);
  const one = await f.person('Approval user one');
  const two = await f.person('Approval user two');
  const first = String(one.user.id),
    second = String(two.user.id);
  const names = await approvalUserNames(database, [first, second, first]);
  expect(names.size).toBe(2);
  expect(names.get(first)).toBe('Approval user one');
  const base = '/approvals/rules';
  const make = (name: string, subjectId: string | null) => ({
    name,
    subjectId,
    domain: 'po',
    priority: subjectId ? 20 : 1,
    stages: [{ name, mode: 'any', approverUserIds: [] }],
  });
  const group = await f.create(base, make('Group', null));
  const a = make('A', String(f.a.id)),
    b = make('B', String(f.b.id));
  const original = await f.create(base, a);
  const other = await f.create(base, b);
  const update = {
    ...a,
    minAmount: '24000',
    maxAmount: '24000',
    expectedUpdatedAt: original.updatedAt,
  };
  const path = base + '/' + original.id;
  expect((await send(one.session, path, update, 'PATCH')).status).toBe(403);
  const response = await send(f.admin, path, update, 'PATCH');
  expect(response.status).toBe(200);
  expect((await response.json()).data.id).toBe(original.id);
  expect((await send(f.admin, path, update, 'PATCH')).status).toBe(409);
  const match = async (subjectId: string, amount: number) =>
    (await matchApprovalFlowRule(database, { domain: 'po', subjectId, amount }))
      ?.ruleId;
  expect(await match(a.subjectId!, 23999.99)).toBe(group.id);
  expect(await match(a.subjectId!, 24000)).toBe(original.id);
  expect(await match(a.subjectId!, 24000.01)).toBe(group.id);
  expect(await match(b.subjectId!, 24000)).toBe(other.id);
  expect(await match(randomUUID(), 24000)).toBe(group.id);
});
