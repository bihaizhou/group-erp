// @vitest-environment node
import { randomBytes } from 'node:crypto';
import { expect } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { inAppNotificationStoreToken } from '@nocobase/app-plugin-notification-in-app/server';
import { createStandaloneServer } from '../../server/standalone.js';
import {
  APPROVAL_DOMAIN_LABELS,
  resolveDefaultApproversForDomain,
} from '../../server/providers/approval-orchestrator.js';
import { assertPeriodOpen } from '../../server/providers/finance-governance.js';
import { executionFixture } from '../helpers/execution.js';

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

test('period_reopen integrates with configurable multi-stage approval rules, inbox & period lock', async ({
  testApp,
  database,
}) => {
  expect(APPROVAL_DOMAIN_LABELS.period_reopen).toBe('财务反结账');

  const f = await executionFixture(testApp, database);
  const stage1Reviewer = await f.person('Stage 1 Finance Reviewer');
  const coSigner = await f.person('Stage 1 Finance Co-signer');
  const stage2Director = await f.person('Stage 2 Plant Director');
  const stage1UserId = String(stage1Reviewer.user.id);
  const stage2UserId = String(stage2Director.user.id);
  const inbox = testApp.application.container.resolve(
    inAppNotificationStoreToken,
  );
  const notices = async (userId: string) =>
    (await inbox.list({ userId })).filter((row) =>
      row.title?.includes('财务反结账'),
    );

  // Grant Stage 1 & Stage 2 distinct users settings:finance:approve so we can test
  // multi-stage progression and 4-eyes separation.
  const role = await f.authz.permissionSets.create({
    key: 'test-finance-approver',
    title: 'Test Finance Approver',
    grants: [
      {
        resource: { type: 'settings', id: 'finance' },
        actions: [
          { action: 'read' },
          { action: 'approve' },
          { action: 'readAll' },
        ],
      },
    ],
  });
  for (const uid of [stage1UserId, stage2UserId, String(coSigner.user.id)]) {
    await f.authz.permissionSets.assign({
      permissionSet: role.key,
      subject: { type: 'user', id: uid },
    });
  }

  const defaultApprovers = await resolveDefaultApproversForDomain(database, {
    domain: 'period_reopen',
  });
  expect(defaultApprovers).toContain(stage1UserId);
  expect(defaultApprovers).toContain(stage2UserId);

  const send = (
    client: typeof f.admin,
    path: string,
    body?: unknown,
    method = 'POST',
  ) =>
    client.fetch(path, {
      method,
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  // Configure a 2-stage flow rule for `period_reopen`
  const ruleRes = await send(f.admin, '/approvals/rules', {
    subjectId: f.a.id,
    domain: 'period_reopen',
    name: '月结反结账两级复核',
    stages: [
      {
        name: '财务主管初审',
        mode: 'all',
        approverUserIds: [stage1UserId, String(coSigner.user.id)],
      },
      {
        name: '项目厂长终审',
        mode: 'any',
        approverUserIds: [stage2UserId],
      },
    ],
    ccUserIds: [],
    slaHours: 24,
    escalateToUserIds: [],
    priority: 10,
    enabled: true,
  });
  expect([200, 201]).toContain(ruleRes.status);

  const period = '2026-10';
  const bizDate = `${period}-15`;
  for (const invalid of ['2026-00', '2026-13']) {
    const payload = { subjectId: f.a.id, period: invalid };
    for (const path of [
      '/finance/periods/close',
      '/finance/periods/reopen-request',
      '/finance/periods/reopen',
      '/finance/vouchers/generate',
      '/finance/vouchers/export',
    ]) {
      const body = path.includes('/periods/')
        ? { ...payload, reason: 'invalid month' }
        : payload;
      expect((await send(f.admin, path, body)).status, path).toBe(400);
    }
    for (const path of [
      '/finance/costing',
      '/finance/vouchers',
      '/finance/vouchers/export',
    ]) {
      const url = `${path}?subjectId=${f.a.id}&period=${invalid}`;
      expect((await f.admin.fetch(url)).status, path).toBe(400);
    }
  }

  // 1. Close period
  const closeRes = await send(f.admin, '/finance/periods/close', {
    subjectId: f.a.id,
    period,
    reason: '10月结账锁定',
  });
  expect(closeRes.status).toBe(200);
  const closedPeriod = (await closeRes.json()).data;
  expect(closedPeriod.status).toBe('closed');
  await expect(assertPeriodOpen(database, f.a.id, bizDate)).rejects.toThrow();
  const current = () =>
    database.repository('finPeriods').findOne({
      filter: { id: closedPeriod.id },
    });
  const instance = () =>
    database.repository('erpApprovalInstances').findOne({
      filter: { entityId: closedPeriod.id, domain: 'period_reopen' },
    });
  const blocked = await send(f.admin, '/finance/periods/reopen', {
    subjectId: f.a.id,
    period,
    reason: 'configured workflow',
  });
  expect(blocked.status).toBe(409);
  expect((await blocked.json()).error.reason).toBe('REOPEN_APPROVAL_REQUIRED');

  // A failed history write happens after the instance insert. Neither can
  // survive the failure, and the period must remain closed and retryable.
  const restoreHistory = database.connection().onRepositoryMutation(
    { id: 'unavailable-reopen-history', collections: ['erpApprovalHistory'] },
    {
      inTransaction: () => {
        throw new Error('Simulation: unavailable approval history');
      },
    },
  );
  try {
    const failed = await send(f.admin, '/finance/periods/reopen-request', {
      subjectId: f.a.id,
      period,
      reason: '模拟审批记录不可用',
    });
    expect(failed.status).toBe(409);
    expect((await failed.json()).error.reason).toBe('REOPEN_SUBMISSION_FAILED');
  } finally {
    restoreHistory();
  }
  expect((await current())?.status).toBe('closed');
  expect(await instance()).toBeFalsy();
  expect(await notices(stage1UserId)).toHaveLength(0);
  expect(
    await database.repository('finAuditLogs').count({
      filter: { entityId: closedPeriod.id, action: 'request_reopen' },
    }),
  ).toBe(0);

  // 2. Submit period reopen request
  const reqRes = await send(f.admin, '/finance/periods/reopen-request', {
    subjectId: f.a.id,
    period,
    reason: '补录供应商尾款发票',
  });
  expect(reqRes.status).toBe(200);
  const reqData = (await reqRes.json()).data;
  expect(reqData.status).toBe('reopen_pending');
  expect(reqData.instanceId).toBeTruthy();

  // Period must remain locked while approval is pending
  await expect(assertPeriodOpen(database, f.a.id, bizDate)).rejects.toThrow();

  // Duplicate reopen-request while pending must be rejected
  const dupRes = await send(f.admin, '/finance/periods/reopen-request', {
    subjectId: f.a.id,
    period,
    reason: '重复提交测试',
  });
  expect(dupRes.status).toBe(409);
  const submitted = await notices(stage1UserId);
  const coSigned = await notices(String(coSigner.user.id));
  expect(submitted).toHaveLength(1);
  expect(coSigned).toHaveLength(1);
  expect(submitted[0].deliveryId.length).toBeLessThanOrEqual(36);
  expect(coSigned[0].deliveryId).not.toBe(submitted[0].deliveryId);
  expect(await notices(stage2UserId)).toHaveLength(0);

  // Stage 1 reviewer sees it in unified Inbox; Stage 2 director does NOT see it prematurely
  const stage1InboxRes =
    await stage1Reviewer.session.fetch('/approvals/pending');
  expect(stage1InboxRes.status).toBe(200);
  const stage1Items = ((await stage1InboxRes.json()).data?.items ??
    []) as Array<{
    id: string;
    domain: string;
    approveBodyKind: string;
  }>;
  expect(stage1Items.find((it) => it.id === closedPeriod.id)).toMatchObject({
    workflow: { supportsPeriodStageCheck: true, currentStageIndex: 0 },
  });
  expect(
    stage1Items.some(
      (it) =>
        it.domain === 'period_reopen' &&
        it.id === closedPeriod.id &&
        it.approveBodyKind === 'period_reopen',
    ),
  ).toBe(true);

  const stage2InboxBeforeRes =
    await stage2Director.session.fetch('/approvals/pending');
  expect(stage2InboxBeforeRes.status).toBe(200);
  const stage2ItemsBefore = ((await stage2InboxBeforeRes.json()).data?.items ??
    []) as Array<{ id: string; domain: string }>;
  expect(
    stage2ItemsBefore.some(
      (it) => it.domain === 'period_reopen' && it.id === closedPeriod.id,
    ),
  ).toBe(false);

  const endpoint = `/finance/periods/${closedPeriod.id}/reopen-decision`;
  const historyCount = (action: string) =>
    database.repository('erpApprovalHistory').count({
      filter: { domain: 'period_reopen', entityId: closedPeriod.id, action },
    });
  const pendingFor = async (client: typeof f.admin) => {
    const res = await client.fetch('/approvals/pending');
    expect(res.status).toBe(200);
    return (await res.json()).data.items.find(
      (row: { id: string }) => row.id === closedPeriod.id,
    );
  };
  const firstTask = await pendingFor(coSigner.session);
  expect(firstTask.approveEndpoint).toBe(endpoint.slice(1));
  const taskRef = { domain: 'period_reopen', entityId: closedPeriod.id };
  const preflight = await send(
    coSigner.session,
    '/approvals/stage-advance',
    taskRef,
  );
  expect(preflight.status).toBe(200);
  expect((await preflight.json()).data.stageAdvanced).toBe(false);
  expect(await historyCount('approve')).toBe(0);
  const decision = { decision: 'approve', reason: '联签复核' };
  const votes = await Promise.all([
    send(coSigner.session, endpoint, decision),
    send(coSigner.session, endpoint, decision),
  ]);
  expect(votes.map((res) => res.status).sort()).toEqual([200, 409]);
  const success = votes.find((res) => res.ok)!;
  expect((await success.json()).data).toMatchObject({
    stageAdvanced: false,
    status: 'reopen_pending',
  });
  expect(await historyCount('approve')).toBe(1);
  expect(await pendingFor(coSigner.session)).toBeUndefined();
  expect(
    (await pendingFor(stage1Reviewer.session)).workflow.currentStageIndex,
  ).toBe(0);
  expect(await pendingFor(stage2Director.session)).toBeUndefined();
  expect((await current())?.status).toBe('reopen_pending');

  // First stage advances only when the second co-signer has also approved.
  const s1DecisionRes = await send(
    stage1Reviewer.session,
    `/finance/periods/${closedPeriod.id}/reopen-decision`,
    { decision: 'approve', reason: '财务核对凭证缺口属实' },
  );
  expect(s1DecisionRes.status).toBe(200);
  const s1Data = (await s1DecisionRes.json()).data;
  expect(s1Data.stageAdvanced).toBe(true);
  expect(s1Data.status).toBe('reopen_pending');
  expect(await historyCount('approve')).toBe(2);
  const stale = await send(stage2Director.session, endpoint, {
    ...decision,
    expectedStageIndex: 0,
  });
  expect(stale.status).toBe(409);
  expect((await stale.json()).error.reason).toBe('REOPEN_STAGE_CHANGED');
  expect(await historyCount('approve')).toBe(2);
  expect(
    (
      await send(
        stage1Reviewer.session,
        `/finance/periods/${closedPeriod.id}/reopen-decision`,
        { decision: 'approve', reason: '重复复核' },
      )
    ).status,
  ).toBe(403);

  // Still locked after Stage 1 until Stage 2 approves!
  await expect(assertPeriodOpen(database, f.a.id, bizDate)).rejects.toThrow();

  // Stage 2 director now sees it in Inbox
  const stage2InboxAfterRes =
    await stage2Director.session.fetch('/approvals/pending');
  expect(stage2InboxAfterRes.status).toBe(200);
  expect(await notices(stage2UserId)).toHaveLength(1);
  const stage2ItemsAfter = ((await stage2InboxAfterRes.json()).data?.items ??
    []) as Array<{ id: string; domain: string }>;
  expect(
    stage2ItemsAfter.some(
      (it) => it.domain === 'period_reopen' && it.id === closedPeriod.id,
    ),
  ).toBe(true);

  // Stage 2 final approve unlocks the accounting period
  const restoreAudit = database.connection().onRepositoryMutation(
    { id: 'unavailable-reopen-audit', collections: ['finAuditLogs'] },
    {
      inTransaction: () => {
        throw new Error('Simulation: unavailable period audit');
      },
    },
  );
  try {
    const failed = await send(
      stage2Director.session,
      `/finance/periods/${closedPeriod.id}/reopen-decision`,
      { decision: 'approve', reason: '模拟终审审计写入失败' },
    );
    expect(failed.status).toBe(500);
  } finally {
    restoreAudit();
  }
  expect((await current())?.status).toBe('reopen_pending');
  expect((await instance())?.status).toBe('pending');
  const s2DecisionRes = await send(
    stage2Director.session,
    `/finance/periods/${closedPeriod.id}/reopen-decision`,
    { decision: 'approve', reason: '同意反结账补录' },
  );
  expect(s2DecisionRes.status).toBe(200);
  const s2Data = (await s2DecisionRes.json()).data;
  expect(s2Data.stageAdvanced).toBe(false);
  expect(s2Data.status).toBe('open');
  expect((await instance())?.status).toBe('approved');
  expect(await historyCount('approve')).toBe(3);
  expect(await pendingFor(stage2Director.session)).toBeUndefined();
  expect((await send(stage2Director.session, endpoint, decision)).status).toBe(
    409,
  );
  expect(await historyCount('approve')).toBe(3);
  await assertPeriodOpen(database, f.a.id, bizDate);

  // 3. Re-close, re-submit, and reject -> restores status cleanly to 'closed'
  expect(
    (
      await send(f.admin, '/finance/periods/close', {
        subjectId: f.a.id,
        period,
        reason: '重新关账',
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await send(f.admin, '/finance/periods/reopen-request', {
        subjectId: f.a.id,
        period,
        reason: '测试驳回路径',
      })
    ).status,
  ).toBe(200);
  const rejectRes = await send(
    stage1Reviewer.session,
    `/finance/periods/${closedPeriod.id}/reopen-decision`,
    { decision: 'reject', reason: '请改在当月红冲，不建议反结账' },
  );
  expect(rejectRes.status).toBe(200);
  const rejectData = (await rejectRes.json()).data;
  expect(rejectData.status).toBe('closed');
  expect(rejectData.rejected).toBe(true);
  expect((await instance())?.status).toBe('rejected');
  expect(await historyCount('reject')).toBe(1);
  expect(await pendingFor(coSigner.session)).toBeUndefined();
  expect(await pendingFor(stage1Reviewer.session)).toBeUndefined();
  await expect(assertPeriodOpen(database, f.a.id, bizDate)).rejects.toThrow();

  // A delegate without native finance access uses the inbox proxy endpoint.
  // Replaying a vote through either endpoint must not count it a second time.
  const delegate = await f.person('Delegated approval reviewer');
  for (const reviewer of [coSigner, stage2Director]) {
    const delegation = await send(reviewer.session, '/approvals/delegations', {
      subjectId: f.a.id,
      delegateUserId: String(delegate.user.id),
      domains: ['period_reopen'],
      startDate: '2025-01-01',
      endDate: '2099-12-31',
    });
    expect(delegation.status).toBe(201);
  }
  const resubmit = () =>
    send(f.admin, '/finance/periods/reopen-request', {
      subjectId: f.a.id,
      period,
      reason: '复核代理审批',
    });
  expect((await resubmit()).status).toBe(200);
  expect((await pendingFor(delegate.session)).workflow.needsProxyDecision).toBe(
    true,
  );
  const proxy = (extra: Record<string, unknown>) =>
    send(delegate.session, '/approvals/proxy-decision', {
      ...taskRef,
      ...decision,
      ...extra,
    });
  const coSign = await proxy({ expectedStageIndex: 0 });
  expect(coSign.status).toBe(200);
  expect((await coSign.json()).data).toMatchObject({
    completed: false,
    stageAdvanced: false,
    status: 'reopen_pending',
  });
  expect(await pendingFor(delegate.session)).toBeUndefined();
  expect(await pendingFor(coSigner.session)).toBeUndefined();
  expect((await proxy({})).status).toBe(409);
  expect((await send(coSigner.session, endpoint, decision)).status).toBe(409);
  expect(await historyCount('approve')).toBe(4);
  expect((await send(stage1Reviewer.session, endpoint, decision)).status).toBe(
    200,
  );
  expect((await pendingFor(delegate.session)).workflow.currentStageIndex).toBe(
    1,
  );
  expect((await proxy({ expectedStageIndex: 0 })).status).toBe(409);
  expect((await current())?.status).toBe('reopen_pending');
  const final = await proxy({ expectedStageIndex: 1 });
  expect(final.status).toBe(200);
  expect((await final.json()).data).toMatchObject({
    completed: true,
    status: 'open',
  });
  expect(await historyCount('approve')).toBe(6);
  expect((await current())?.status).toBe('open');
  expect((await instance())?.status).toBe('approved');
  expect(
    await database.repository('finAuditLogs').count({
      filter: {
        entityId: closedPeriod.id,
        actorId: String(delegate.user.id),
        action: 'reopen_period',
      },
    }),
  ).toBe(1);
  expect(
    (
      await send(f.admin, '/finance/periods/close', {
        subjectId: f.a.id,
        period,
        reason: '复核代理驳回',
      })
    ).status,
  ).toBe(200);
  expect((await resubmit()).status).toBe(200);
  expect(
    (await proxy({ decision: 'reject', reason: '凭证已补齐' })).status,
  ).toBe(200);
  expect((await current())?.status).toBe('closed');
  expect((await instance())?.status).toBe('rejected');
  expect(await historyCount('reject')).toBe(2);

  // The second company has no configured rule. Use the default finance
  // reviewers, still keeping a real approval instance through completion.
  const fallback = { subjectId: f.b.id, period, reason: '默认财务复核' };
  const second = await send(f.admin, '/finance/periods/close', fallback);
  expect(second.status).toBe(200);
  const request = await send(
    f.admin,
    '/finance/periods/reopen-request',
    fallback,
  );
  expect(request.status).toBe(200);
  const pending = (await request.json()).data;
  expect(pending.instanceId).toBeTruthy();
  expect(pending.approverCount).toBeGreaterThan(0);
  const approved = await send(
    stage1Reviewer.session,
    `/finance/periods/${pending.id}/reopen-decision`,
    { decision: 'approve' },
  );
  expect(approved.status).toBe(200);
  expect((await approved.json()).data.status).toBe('open');
});
