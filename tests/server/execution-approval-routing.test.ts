// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { createStandaloneServer } from '../../server/standalone.js';
import { stockDirection } from '../../server/providers/execution-approval.js';
import { executionFixture } from '../helpers/execution.js';
import { send, mutation } from '../helpers/purchase-requests.js';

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

test('execution inbox and timeline follow the frozen review task before and after a position handover', async ({
  testApp,
  database,
}) => {
  const f = await executionFixture(testApp, database);
  const base = '/procurement/orders';
  const positions = database.repository('personnelAssignments');
  const assign = async (employeeId: string, active: boolean) => {
    const record = await positions.findOne({
      filter: { personId: employeeId },
    });
    await positions.updateOne({
      filter: { id: String(record!.id) },
      values: { status: active ? 'active' : 'inactive' },
    });
  };
  for (const person of [f.reviewer, f.agent])
    await f.grant(person.user.id, 'procurement.orders', ['read', 'review']);
  await f.grant(f.applicant.user.id, 'procurement.orders', [
    'read',
    'create',
    'submit',
  ]);
  await assign(f.agent.employee.id, false);
  const rules = await send(
    f.admin,
    '/warehouse/settings',
    {
      subjectId: f.a.id,
      kind: 'purchaseOrders',
      version: 0,
      requestKey: randomUUID(),
      values: {
        reviewerSelections: [
          { group: 1, type: 'position', referenceId: f.position.id },
        ],
      },
    },
    'PUT',
  );
  expect(rules.status).toBe(200);
  const created = await send(f.applicant.session, base, {
    content: f.orderContent(),
    requestKey: randomUUID(),
  });
  expect(created.status).toBe(201);
  const order = (await created.json()).data;
  const submitted = await f.orderFire(base, order, 'submit');
  const instance = async () =>
    database.repository('erpApprovalInstances').findOne({
      filter: { domain: 'po', entityId: order.id },
    });
  const pending = async (user: typeof f.agent) => {
    const list = await user.session.fetch('/approvals/pending');
    expect(list.status).toBe(200);
    return list
      .json()
      .then((result) =>
        result.data.items.some((item: { id: string }) => item.id === order.id),
      );
  };
  const first = await instance();
  expect(first).toMatchObject({
    subjectId: f.a.id,
    code: order.code,
    currentApproverIdsJson: JSON.stringify([f.reviewer.user.id]),
  });
  expect(await pending(f.reviewer)).toBe(true);
  expect(await pending(f.agent)).toBe(false);
  expect(
    (
      await send(
        f.agent.session,
        base + '/' + order.id + '/approve',
        mutation(submitted),
      )
    ).status,
  ).toBe(403);
  await assign(f.reviewer.employee.id, false);
  await assign(f.agent.employee.id, true);
  const handed = await f.orderFire(base, submitted, 'reassign', f.admin);
  expect(handed.status).toBe('pending');
  const after = await instance();
  expect(after).toMatchObject({
    id: first!.id,
    currentApproverIdsJson: JSON.stringify([f.agent.user.id]),
  });
  expect(
    JSON.parse(String(after!.stagesSnapshotJson))[0].approverUserIds,
  ).toEqual([f.agent.user.id]);
  expect(await pending(f.reviewer)).toBe(false);
  expect(await pending(f.agent)).toBe(true);
  const approved = await f.orderFire(base, handed, 'approve', f.agent.session);
  expect(approved.status).toBe('approved');
  expect(await pending(f.agent)).toBe(false);
  expect((await instance())?.status).toBe('approved');
});

test('approval links classify controlled stock documents by their business kind', async () => {
  expect(stockDirection('productionReceipt')).toBe('inbound');
  for (const kind of ['productionIssue', 'loss', 'transferDiscrepancy'])
    expect(stockDirection(kind)).toBe('outbound');
});
