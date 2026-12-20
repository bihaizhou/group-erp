// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { createStandaloneServer } from '../../server/standalone.js';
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

test('weighbridge retries preserve one priced intake, audit and operator handoff', async ({
  testApp,
  database,
  request,
}) => {
  const f = await fixture(testApp, database);
  const token = randomUUID();
  const sector = await f.create('/organization/sectors', {
    name: 'Isolated disposal',
    code: randomUUID(),
  });
  const region = await f.create('/organization/regions', {
    name: 'Isolated region',
    code: randomUUID(),
  });
  const company = await f.create('/organization/subjects', {
    code: randomUUID(),
    name: 'Weighbridge company',
    type: 'company',
    parentId: f.a.id,
    sectorId: sector.id,
    regionId: region.id,
  });
  const subjectId = company.id;
  const deviceId = 'LOCAL-01';
  const path = '/slag/weighbills/device-push';
  const input = {
    subjectId,
    deviceId,
    businessDate: '2026-12-16',
    idempotencyKey: randomUUID(),
    sourceName: 'Facility A',
    plateNo: 'TEST-01',
    grossTons: 42.19,
    tareTons: 12.12,
    moisturePct: 15,
    unitPrice: 45,
  };
  const push = (patch = {}, key = token) =>
    request(path, {
      method: 'POST',
      headers: {
        origin: 'http://localhost',
        'content-type': 'application/json',
        'x-weighbridge-token': key,
      },
      body: JSON.stringify({ ...input, ...patch }),
    });
  try {
    vi.stubEnv('WEIGHBRIDGE_DEVICE_TOKEN', token);
    vi.stubEnv('WEIGHBRIDGE_DEVICE_BINDINGS', '{');
    expect((await push()).status).toBe(403);
    vi.stubEnv(
      'WEIGHBRIDGE_DEVICE_BINDINGS',
      JSON.stringify({ [deviceId]: subjectId }),
    );
    expect((await push({}, 'invalid')).status).toBe(401);
    expect((await push({ subjectId: f.b.id })).status).toBe(403);
    expect((await push({ grossTons: input.tareTons })).status).toBe(400);
    const responses = await Promise.all([push(), push(), push()]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    const body = await Promise.all(responses.map((r) => r.json()));
    const id = body[0].data.id;
    for (const result of body) {
      expect(result.data).toMatchObject({
        id,
        netTons: '30.070',
        dryTons: '25.560',
        amount: '1353.15',
        stockDocumentId: null,
        sourceChannel: 'device',
      });
    }
    expect((await push({ grossTons: 50 })).status).toBe(409);
    expect((await push({ autoSettlement: false })).status).toBe(409);
    expect(
      await database.repository('finAuditLogs').count({
        filter: { entityId: id, action: 'create' },
      }),
    ).toBe(1);
    const payables = await database.repository('finPayables').findMany({
      filter: { subjectId, sourceId: id },
    });
    expect(payables).toHaveLength(1);
    const settlement = '/finance/payables/' + payables[0].id + '/settle';
    const payment = {
      amount: 100,
      expectedPaidAmount: '0.00',
      settledAt: input.businessDate,
      notes: 'SIM-BANK-01',
    };
    expect((await send(f.admin, settlement, payment)).status).toBe(200);
    const duplicate = await send(f.admin, settlement, payment);
    expect(duplicate.status).toBe(409);
    expect((await duplicate.json()).error.reason).toBe('PAYABLE_CHANGED');
    expect(
      await database.repository('finPayables').findOne({
        filter: { id: payables[0].id },
      }),
    ).toMatchObject({ paidAmount: '100.00', status: 'partial' });

    // A legacy client may omit the balance and the note. Two concurrent
    // partial receipts together still fit the total, so an overpayment
    // check alone would allow both.
    const makeBill = async (mode: 'disposal_fee' | 'purchase_cost') => {
      const response = await push({
        idempotencyKey: randomUUID(),
        settlementMode: mode,
      });
      expect(response.status).toBe(201);
      const sourceId = (await response.json()).data.id;
      const entry = await database.repository('finPayables').findOne({
        filter: { subjectId, sourceId },
      });
      expect(entry).toBeTruthy();
      return '/finance/payables/' + entry!.id + '/settle';
    };
    const collect = await makeBill('disposal_fee');
    const legacy = { amount: 100, settledAt: input.businessDate };
    const race = await Promise.all([
      send(f.admin, collect, legacy),
      send(f.admin, collect, legacy),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    const blocked = race.find((r) => r.status === 409)!;
    expect((await blocked.json()).error.reason).toBe('PAYABLE_CHANGED');
    const accepted = (await race.find((r) => r.status === 200)!.json()).data;
    expect(accepted.paidAmount).toBe('100.00');
    expect((await send(f.admin, collect, legacy)).status).toBe(409);
    expect(
      await database.repository('finAuditLogs').count({
        filter: { entityId: accepted.id, action: 'settle' },
      }),
    ).toBe(1);
    expect(
      await database.repository('finPayables').findOne({
        filter: { id: accepted.id },
      }),
    ).toMatchObject({ paidAmount: '100.00', status: 'partial' });

    // A refreshed balance authorizes a new instalment, even when two
    // legitimate collections have the same free-text description.
    const next = await send(f.admin, settlement, {
      ...payment,
      expectedPaidAmount: '100.00',
    });
    expect(next.status).toBe(200);
    expect((await next.json()).data.paidAmount).toBe('200.00');
    const finish = await send(f.admin, collect, {
      ...legacy,
      expectedPaidAmount: '100.00',
      amount: 1253.15,
    });
    expect(finish.status).toBe(200);
    expect((await finish.json()).data.status).toBe('paid');
    const closed = await send(f.admin, collect, legacy);
    expect(closed.status).toBe(400);
    expect((await closed.json()).error.reason).toBe('PAYABLE_ALREADY_CLOSED');

    // Slag purchase payments retain the existing legacy contract.
    const purchase = await makeBill('purchase_cost');
    expect((await send(f.admin, purchase, legacy)).status).toBe(200);
    const second = await send(f.admin, purchase, { ...legacy, amount: 120 });
    expect(second.status).toBe(200);
    expect((await second.json()).data.paidAmount).toBe('220.00');
  } finally {
    vi.unstubAllEnvs();
  }
});
