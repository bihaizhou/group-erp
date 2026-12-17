// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { databaseManagerToken } from '@nocobase/db';
import { createStandaloneServer } from '../../server/standalone.js';
import { executionFixture } from '../helpers/execution.js';
import { send } from '../helpers/purchase-requests.js';

vi.setConfig({ testTimeout: 120_000 });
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

test('independently reconciles a confirmed shift, keeping evidence and original stock quantities', async ({
  testApp,
}) => {
  const db = testApp.application.container.resolve(databaseManagerToken);
  const f = await executionFixture(testApp, db);
  const reviewers = await f.authz.permissionSets.create({
    key: randomUUID(),
    title: 'Shift balance reviewer',
    grants: [
      {
        resource: { type: 'settings', id: 'production' },
        actions: [{ action: 'approve' }, { action: 'read' }],
      },
    ],
  });
  await f.authz.permissionSets.assign({
    permissionSet: reviewers.key,
    subject: { type: 'user', id: f.reviewer.user.id },
  });
  const id = randomUUID();
  const now = new Date().toISOString();
  const amounts = {
    processedQuantity: '50',
    metalQuantity: '5.7',
    sandQuantity: '36',
  };
  const reports = db.repository('prdShiftReports');
  await reports.createOne({
    values: {
      id,
      subjectId: f.a.id,
      unitId: f.unit.id,
      reportDate: '2026-10-17',
      shift: 'day',
      status: 'draft',
      ...amounts,
      version: 1,
      createdBy: 'operator',
      updatedBy: 'operator',
      createdAt: now,
      updatedAt: now,
      notes: 'original shift',
    },
  });
  const path = '/production/shift-reports/' + id;
  const post = (body: unknown, session = f.admin) =>
    send(session, path + '/balance', body);
  const input = {
    action: 'submit',
    version: 1,
    feedWater: '7',
    outputWater: '0.7',
    wipChange: '1.5',
    other: '0.5',
    evidence: 'test moisture and stock records',
  };
  const approve = {
    action: 'approve',
    version: 2,
    comment: 'test evidence checked',
  };
  expect(
    (
      await testApp.fetch(
        new Request('http://localhost/main/api' + path + '/balance', {
          method: 'POST',
          headers: { origin: 'http://localhost' },
        }),
      )
    ).status,
  ).toBe(401);
  expect((await post(input, f.applicant.session)).status).toBe(403);
  expect((await post(input)).status).toBe(409);
  await reports.updateOne({
    filter: { id },
    values: {
      status: 'confirmed',
      confirmedBy: f.reviewer.user.id,
      confirmedAt: now,
    },
  });
  const count = await db.repository('stockDocuments').count();
  for (const patch of [
    { feedWater: '50.001' },
    { outputWater: '42' },
    { other: '-0.1' },
    { other: '0.0000001' },
    { evidence: '  ' },
    { unexplained: '0' },
  ])
    expect((await post({ ...input, ...patch })).status).toBe(400);
  const unbalanced = { ...input, other: '0.499999' };
  const sent = await post(unbalanced);
  const result = await sent.json();
  expect(sent.status, JSON.stringify(result)).toBe(200);
  expect(result.data.balance).toEqual({
    status: 'pending',
    unexplained: '0.000001',
  });
  expect((await post(unbalanced)).status).toBe(200);
  expect((await post(input)).status).toBe(409);
  expect((await post(approve)).status).toBe(403);
  const reviewer = f.reviewer.session;
  expect((await post(approve, reviewer)).status).toBe(400);
  expect(
    (
      await post(
        { ...approve, action: 'return', comment: 'check moisture' },
        reviewer,
      )
    ).status,
  ).toBe(200);
  expect((await post({ ...input, version: 3 })).status).toBe(200);
  const decision = { ...approve, version: 4 };
  expect((await post(decision, reviewer)).status).toBe(200);
  expect((await post(decision, reviewer)).status).toBe(200);
  expect((await post({ ...input, version: 5 })).status).toBe(409);
  const data = (await (await f.admin.fetch(path)).json()).data;
  expect(data).toMatchObject({
    ...amounts,
    status: 'confirmed',
    version: 5,
    notes: 'original shift',
    balance: { status: 'approved', unexplained: '0' },
  });
  expect(data.balanceHistory).toHaveLength(4);
  expect(data.balanceHistory[2]).toMatchObject({
    dryFeed: '43',
    dryOutput: '41',
    wetGap: '8.3',
    unexplained: '0',
  });
  expect(data.balanceHistory[3]).toMatchObject({
    actorId: f.reviewer.user.id,
    comment: approve.comment,
  });
  expect(await db.repository('stockDocuments').count()).toBe(count);

  // A confirmed report can have missing attendance. Completion is insert-only,
  // including when an older browser has retained a stale copy of the roster.
  const position = await f.create('/organization/positions', {
    code: 'PROD-' + randomUUID().slice(0, 6),
    name: 'Test shift lead',
    unitId: f.unit.id,
    productionRole: 'production',
  });
  const assignments = await db.repository('personnelAssignments').findMany({
    filter: { personId: f.applicant.employee.id },
  });
  const assignment = assignments.find(
    (row) => (row.data as { type: string })?.type === 'primary',
  );
  await db.repository('personnelAssignments').updateOne({
    filter: { id: String(assignment!.id) },
    values: {
      positionId: position.id,
      data: { type: 'primary', startDate: '2020-01-01' },
    },
  });
  const missing = {
    personId: f.applicant.employee.id,
    positionId: position.id,
    status: 'present',
  };
  const attendance = { records: [missing], evidence: 'Test shift register' };
  const fill = (body: unknown, session = f.admin) =>
    send(session, path + '/attendance', body);
  expect((await fill(attendance, reviewer)).status).toBe(403);
  expect((await fill({ ...attendance, evidence: '  ' })).status).toBe(400);
  expect(
    (await fill({ ...attendance, records: [{ ...missing, status: 'absent' }] }))
      .status,
  ).toBe(400);
  expect(
    (await fill({ ...attendance, records: [missing, missing] })).status,
  ).toBe(409);
  const periodId = randomUUID();
  await db.repository('finPeriods').createOne({
    values: {
      id: periodId,
      subjectId: f.a.id,
      period: '2026-10',
      status: 'closed',
      createdAt: now,
      updatedAt: now,
    },
  });
  const closed = await fill(attendance);
  expect(closed.status).toBe(409);
  expect(await closed.text()).toContain('PERIOD_CLOSED');
  expect(
    (await post({ ...decision, version: 5, action: 'return' }, reviewer))
      .status,
  ).toBe(409);
  await db
    .repository('finPeriods')
    .updateOne({ filter: { id: periodId }, values: { status: 'open' } });
  const filled = await fill(attendance);
  expect(filled.status, await filled.text()).toBe(200);
  expect(
    (await fill({ ...attendance, records: [{ ...missing, status: 'rest' }] }))
      .status,
  ).toBe(409);
  const reloaded = (
    await (
      await f.admin.fetch(
        '/production/report?unitId=' +
          f.unit.id +
          '&reportDate=2026-10-17&shift=day',
      )
    ).json()
  ).data;
  expect(reloaded.report).toMatchObject({
    ...amounts,
    version: 5,
    status: 'confirmed',
    balance: { status: 'approved' },
  });
  expect(reloaded.report.attendanceBackfills).toHaveLength(1);
  expect(reloaded.report.attendanceBackfills[0]).toMatchObject({
    evidence: attendance.evidence,
    personIds: [missing.personId],
  });
  expect(reloaded.attendance.rows).toContainEqual(
    expect.objectContaining({ status: 'present', personId: missing.personId }),
  );

  // If a verified reading is corrected, dry work in progress can decrease.
  expect(
    (await post({ ...decision, version: 5, action: 'return' }, reviewer))
      .status,
  ).toBe(200);
  const release = await post({
    ...input,
    version: 6,
    feedWater: '10',
    wipChange: '-1.5',
  });
  expect(release.status).toBe(200);
  expect((await release.json()).data.balance.unexplained).toBe('0');
  const voided = await send(f.admin, path + '/void', {
    version: 7,
    reason: 'Archive the local test revision',
  });
  const snapshot = (await voided.json()).data;
  expect(voided.status).toBe(200);
  expect(snapshot.correctionHistory[0].balanceHistory).toHaveLength(6);
  expect(snapshot.balance).toEqual({ status: 'open', unexplained: null });
});
