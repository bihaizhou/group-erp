// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { createStandaloneServer } from '../../server/standalone.js';
import { fixture, send } from '../helpers/purchase-requests.js';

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

test('separates employee overtime receipts from production ledger access', async ({
  testApp,
  request,
  database,
}) => {
  expect((await request('/approvals/initiated')).status).toBe(401);
  const f = await fixture(testApp, database);
  const employee = await f.person('Night shift');
  const manager = await f.person('Line manager');
  await f.authz.permissionSets.assign({
    permissionSet: 'production-manager',
    subject: { type: 'user', id: manager.user.id },
  });
  const url = '/account/ess/overtime';
  const input = {
    hours: 2.5,
    businessDate: '2026-12-20',
    type: 'weekend',
    compensation: 'comp_off',
    reason: 'Inspection handoff',
  };
  for (const invalid of [{ hours: 1.2 }, { businessDate: '2026-02-30' }]) {
    expect(
      (await send(employee.session, url, { ...input, ...invalid })).status,
    ).toBe(400);
  }
  const result = await send(employee.session, url, input);
  expect(result.status).toBe(201);
  const { id } = (await result.json()).data;
  const initiated = await employee.session.fetch('/approvals/initiated');
  const items = (await initiated.json()).data.items;
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    entityId: id,
    canOpenDetail: false,
    overtime: {
      type: 'weekend',
      compensation: 'comp_off',
      businessDate: input.businessDate,
    },
  });
  expect(Number(items[0].overtime.hours)).toBe(2.5);
  expect((await employee.session.fetch('/production/overtime')).status).toBe(
    403,
  );
  expect(
    (await (await manager.session.fetch('/approvals/initiated')).json()).data
      .items,
  ).toHaveLength(0);
  const queue = await manager.session.fetch('/approvals/pending');
  const item = (await queue.json()).data.items.find(
    (row: { id: string }) => row.id === id,
  );
  expect(item).toMatchObject({
    canOpenDetail: true,
    overtime: items[0].overtime,
  });
  const link = new URL(item.detailUrl, 'http://localhost');
  expect(link.searchParams.get('unitId')).toBe(f.unit.id);
  expect(link.searchParams.get('businessDate')).toBe(input.businessDate);
  expect(link.searchParams.get('subjectId')).toBe(f.a.id);
});

test('retries employee writes after a lost response without duplicating approvals or audit entries', async ({
  testApp,
  database,
}) => {
  const f = await fixture(testApp, database);
  const worker = await f.person('Operator');
  const manager = await f.person('Supervisor');
  await f.authz.permissionSets.assign({
    permissionSet: 'production-manager',
    subject: { type: 'user', id: manager.user.id },
  });
  const key = () => `${Date.now()}.${randomUUID()}`;
  const sendOnce = (path: string, body: unknown, token: string) =>
    worker.session.fetch('/account/ess/' + path, {
      method: 'POST',
      headers: {
        origin: 'http://localhost',
        'content-type': 'application/json',
        'Idempotency-Key': token,
      },
      body: JSON.stringify(body),
    });
  const hours = {
    hours: 2.5,
    type: 'weekday',
    businessDate: '2026-11-10',
    reason: 'Shift handover',
  };
  const hazard = { location: 'Transfer belt', description: 'Faulty guard' };
  const token = key();
  for (const [path, body] of [
    ['overtime', hours],
    ['hazard', hazard],
  ] as const) {
    const first = await sendOnce(path, body, token);
    expect(first.status).toBe(201);
    const original = (await first.json()).data;
    const second = await sendOnce(path, body, token);
    expect(second.status).toBe(201);
    expect(second.headers.get('Idempotency-Replayed')).toBe('true');
    expect((await second.json()).data).toEqual(original);
    const table =
      path === 'overtime' ? 'erpApprovalInstances' : 'erpSystemAuditLogs';
    expect(
      await database.repository(table).findMany({
        filter: { entityId: original.id },
      }),
    ).toHaveLength(1);
  }
  const conflict = await sendOnce('overtime', { ...hours, hours: 3 }, token);
  expect(conflict.status).toBe(409);
  const distinctKey = key();
  const attempts = await Promise.all(
    Array.from({ length: 4 }, () => sendOnce('hazard', hazard, distinctKey)),
  );
  expect(attempts.map((r) => r.status)).toEqual([201, 201, 201, 201]);
  const receipts = await Promise.all(attempts.map((r) => r.json()));
  expect(new Set(receipts.map((r) => r.data.id)).size).toBe(1);
  expect(
    attempts.filter((r) => r.headers.get('Idempotency-Replayed') === 'true'),
  ).toHaveLength(3);
  expect(
    await database.repository('hseHazards').findMany({
      filter: { createdBy: worker.user.id },
    }),
  ).toHaveLength(2);
});
