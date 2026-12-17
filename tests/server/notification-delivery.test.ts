// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { inAppNotificationStoreToken } from '@nocobase/app-plugin-notification-in-app/server';
import { createStandaloneServer } from '../../server/standalone.js';
import { ContractReminders } from '../../server/providers/people-contract-reminders.js';
import { deliverInAppSafe } from '../../server/providers/approval-orchestrator.js';
import { fixture, send } from '../helpers/purchase-requests.js';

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

test('persists distinct mentions, repeat reminders and a single concurrent contract notification', async ({
  testApp,
  database,
}) => {
  const f = await fixture(testApp, database);
  const store = testApp.application.container.resolve(
    inAppNotificationStoreToken,
  );
  const a = String(f.applicant.user.id);
  const b = String(f.reviewer.user.id);
  const items = async (userId: string, body: string) =>
    (await store.list({ userId })).filter((item) => item.body.includes(body));

  const mention = await send(f.admin, '/comments', {
    entityType: 'period_reopen',
    entityId: randomUUID(),
    content: '核对本期退货凭证',
    mentionedUserIds: [a, b, a],
  });
  expect(mention.status).toBe(201);
  const copyA = await items(a, '核对本期退货凭证');
  const copyB = await items(b, '核对本期退货凭证');
  expect(copyA).toHaveLength(1);
  expect(copyB).toHaveLength(1);
  expect(copyA[0].deliveryId).not.toBe(copyB[0].deliveryId);
  expect(copyA[0].deliveryId.length).toBeLessThanOrEqual(36);

  const event = 'approval-remind:period_reopen:' + randomUUID();
  for (let i = 0; i < 2; i++) {
    await deliverInAppSafe(store, [a, a], '审批催办', '请复核审批资料', event);
  }
  expect(await items(a, '请复核审批资料')).toHaveLength(2);

  // Use simulated due contracts with the actual database-backed plugin.
  const now = new Date('2026-11-20T02:00:00Z');
  const contractEnd = '2026-12-01';
  const contract = {
    id: randomUUID(),
    name: '模拟合同',
    personId: randomUUID(),
    data: { contractEnd },
  };
  const source = {
    connection: () => database.connection(),
    repository: (name: string) => {
      if (name === 'notificationInAppItems') return database.repository(name);
      return {
        findMany: async () => {
          if (name === 'personnelEmployments') return [contract];
          if (name === 'personnelEmployees')
            return [{ id: contract.personId, accountId: a }];
          return [];
        },
      };
    },
  };
  const run = () =>
    new ContractReminders(source as never, store, 'Asia/Shanghai').run(now);
  const results = await Promise.all([run(), run()]);
  expect(results.map((r) => r.delivered).sort()).toEqual([0, 1]);
  expect((await run()).delivered).toBe(0);
  expect(await items(a, contract.name)).toHaveLength(1);
  expect(await items(b, contract.name)).toHaveLength(0);
  contract.data.contractEnd = '2026-12-02';
  expect((await run()).delivered).toBe(1);
  expect(await items(a, contract.name)).toHaveLength(2);

  if (database.connection().dialect === 'sqlite') {
    contract.id = randomUUID();
    await store.deliver({
      deliveryId: `contract-expiry:${contract.id}:${contract.data.contractEnd}`,
      notificationId: randomUUID(),
      userId: a,
      createdAt: now.toISOString(),
      message: { to: a, title: '旧版提醒', body: contract.name },
    });
    expect((await run()).delivered).toBe(0);
    expect(await items(a, contract.name)).toHaveLength(3);
  }
});
