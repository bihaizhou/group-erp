// @vitest-environment node
import { randomBytes } from 'node:crypto';
import { expect } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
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
  const stage2Director = await f.person('Stage 2 Plant Director');
  const stage1UserId = String(stage1Reviewer.user.id);
  const stage2UserId = String(stage2Director.user.id);

  // Grant Stage 1 & Stage 2 distinct users settings:finance:approve so we can test
  // multi-stage progression and 4-eyes separation.
  const role = await f.authz.permissionSets.create({
    key: 'test-finance-approver',
    title: 'Test Finance Approver',
    grants: [
      {
        resource: { type: 'settings', id: 'finance' },
        actions: [{ action: 'read' }, { action: 'approve' }, { action: 'readAll' }],
      },
    ],
  });
  for (const uid of [stage1UserId, stage2UserId]) {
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
        mode: 'any',
        approverUserIds: [stage1UserId],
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

  // Stage 1 reviewer sees it in unified Inbox; Stage 2 director does NOT see it prematurely
  const stage1InboxRes = await stage1Reviewer.session.fetch('/approvals/pending');
  expect(stage1InboxRes.status).toBe(200);
  const stage1Items = ((await stage1InboxRes.json()).data?.items ?? []) as Array<{
    id: string;
    domain: string;
    approveBodyKind: string;
  }>;
  expect(
    stage1Items.some(
      (it) =>
        it.domain === 'period_reopen' &&
        it.id === closedPeriod.id &&
        it.approveBodyKind === 'period_reopen',
    ),
  ).toBe(true);

  const stage2InboxBeforeRes = await stage2Director.session.fetch(
    '/approvals/pending',
  );
  expect(stage2InboxBeforeRes.status).toBe(200);
  const stage2ItemsBefore = ((await stage2InboxBeforeRes.json()).data?.items ??
    []) as Array<{ id: string; domain: string }>;
  expect(
    stage2ItemsBefore.some(
      (it) => it.domain === 'period_reopen' && it.id === closedPeriod.id,
    ),
  ).toBe(false);

  // Initiator self-approval must be blocked (4-eyes principle) unless root
  // Here admin initiated; let Stage 1 reviewer approve Stage 1
  const s1DecisionRes = await send(
    stage1Reviewer.session,
    `/finance/periods/${closedPeriod.id}/reopen-decision`,
    { decision: 'approve', reason: '财务核对凭证缺口属实' },
  );
  expect(s1DecisionRes.status).toBe(200);
  const s1Data = (await s1DecisionRes.json()).data;
  expect(s1Data.stageAdvanced).toBe(true);
  expect(s1Data.status).toBe('reopen_pending');

  // Still locked after Stage 1 until Stage 2 approves!
  await expect(assertPeriodOpen(database, f.a.id, bizDate)).rejects.toThrow();

  // Stage 2 director now sees it in Inbox
  const stage2InboxAfterRes = await stage2Director.session.fetch(
    '/approvals/pending',
  );
  expect(stage2InboxAfterRes.status).toBe(200);
  const stage2ItemsAfter = ((await stage2InboxAfterRes.json()).data?.items ??
    []) as Array<{ id: string; domain: string }>;
  expect(
    stage2ItemsAfter.some(
      (it) => it.domain === 'period_reopen' && it.id === closedPeriod.id,
    ),
  ).toBe(true);

  // Stage 2 final approve unlocks the accounting period
  const s2DecisionRes = await send(
    stage2Director.session,
    `/finance/periods/${closedPeriod.id}/reopen-decision`,
    { decision: 'approve', reason: '同意反结账补录' },
  );
  expect(s2DecisionRes.status).toBe(200);
  const s2Data = (await s2DecisionRes.json()).data;
  expect(s2Data.stageAdvanced).toBe(false);
  expect(s2Data.status).toBe('open');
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
  await expect(assertPeriodOpen(database, f.a.id, bizDate)).rejects.toThrow();
});
