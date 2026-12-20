import { createHmac } from 'node:crypto';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  buildDingtalkOAuthUrl,
  maskSecret,
  verifyDingtalkCallbackSignature,
} from '../../server/providers/dingtalk-service.js';
import type { DatabaseManager } from '@nocobase/db';
import {
  evaluateStageAccess,
  expandApproversWithDelegations,
  matchesAmountTier,
} from '../../server/providers/approval-orchestrator.js';
import { validateSafeWebhookUrl } from '../../server/providers/im-webhook.js';
import { escapeHtml } from '../../client/lib/data-exchange.js';

describe('Enterprise UX & DingTalk integration utilities', () => {
  it('builds a valid DingTalk OAuth2 authorize URL with state and redirect_uri', () => {
    const url = buildDingtalkOAuthUrl({
      appKey: 'dingoa_test_123',
      redirectUri: 'https://erp.qinwang.cn/api/dingtalk/oauth/callback',
      state: 'state-xyz',
    });
    const parsed = new URL(url);
    expect(parsed.origin).toBe('https://login.dingtalk.com');
    expect(parsed.pathname).toBe('/oauth2/auth');
    expect(parsed.searchParams.get('client_id')).toBe('dingoa_test_123');
    expect(parsed.searchParams.get('redirect_uri')).toBe(
      'https://erp.qinwang.cn/api/dingtalk/oauth/callback',
    );
    expect(parsed.searchParams.get('state')).toBe('state-xyz');
    expect(parsed.searchParams.get('response_type')).toBe('code');
    expect(parsed.searchParams.get('scope')).toBe('openid');
  });

  it('masks secrets safely without leaking full tokens', () => {
    expect(maskSecret('')).toBe('');
    expect(maskSecret('short')).toBe('******');
    expect(maskSecret('SEC1234567890abcdef')).toBe('SEC******def');
  });

  it('blocks SSRF / private IP / non-HTTPS webhook URLs and allows official hosts', () => {
    expect(
      validateSafeWebhookUrl(
        'https://oapi.dingtalk.com/robot/send?access_token=abc',
        'dingtalk',
      ).ok,
    ).toBe(true);
    expect(
      validateSafeWebhookUrl(
        'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc',
        'wecom',
      ).ok,
    ).toBe(true);
    expect(
      validateSafeWebhookUrl('http://oapi.dingtalk.com/robot/send', 'dingtalk')
        .ok,
    ).toBe(false);
    expect(
      validateSafeWebhookUrl(
        'https://169.254.169.254/latest/meta-data',
        'dingtalk',
      ).ok,
    ).toBe(false);
    expect(
      validateSafeWebhookUrl('https://127.0.0.1:8080/hook', 'dingtalk').ok,
    ).toBe(false);
    expect(
      validateSafeWebhookUrl('https://evil.example.com/hook', 'dingtalk').ok,
    ).toBe(false);
  });

  it('escapes HTML entities safely for print vouchers', () => {
    expect(escapeHtml('<script>alert("x")</script> & \'test\'')).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;test&#39;',
    );
  });

  it('matches amount-tiered multi-stage approval flow rules across boundaries', () => {
    // Open tier (no bounds)
    expect(matchesAmountTier(null, null, null)).toBe(true);
    expect(matchesAmountTier(12000, '', '')).toBe(true);
    // <= 50,000 tier
    expect(matchesAmountTier(0, null, '50000')).toBe(true);
    expect(matchesAmountTier(50000, null, '50000')).toBe(true);
    expect(matchesAmountTier(50000.01, null, '50000')).toBe(false);
    // 50,000 - 200,000 tier
    expect(matchesAmountTier(49999.99, '50000', '200000')).toBe(false);
    expect(matchesAmountTier(50000, '50000', '200000')).toBe(true);
    expect(matchesAmountTier(128000, '50000', '200000')).toBe(true);
    expect(matchesAmountTier(200000, '50000', '200000')).toBe(true);
    expect(matchesAmountTier(200001, '50000', '200000')).toBe(false);
    // > 200,000 tier
    expect(matchesAmountTier(null, '200000', null)).toBe(false);
    expect(matchesAmountTier(199999, '200000', null)).toBe(false);
    expect(matchesAmountTier(200000, '200000', null)).toBe(true);
    expect(matchesAmountTier(950000, '200000', null)).toBe(true);
  });

  it('verifies DingTalk interactive card HMAC-SHA256 signatures and rejects tampered/expired payloads', () => {
    const secret = 'test_dingtalk_app_secret_987654';
    const body = JSON.stringify({ outTrackId: 'po:123', action: 'approve' });
    const nowTs = String(Date.now());
    const validSig = createHmac('sha256', secret)
      .update(`${nowTs}\n${body}`)
      .digest('base64');

    expect(
      verifyDingtalkCallbackSignature({
        timestamp: nowTs,
        signature: validSig,
        appSecret: secret,
        body,
      }),
    ).toBe(true);

    // Tampered body must be rejected
    expect(
      verifyDingtalkCallbackSignature({
        timestamp: nowTs,
        signature: validSig,
        appSecret: secret,
        body: body.replace('approve', 'reject'),
      }),
    ).toBe(false);

    // Wrong secret must be rejected
    expect(
      verifyDingtalkCallbackSignature({
        timestamp: nowTs,
        signature: validSig,
        appSecret: 'wrong_secret',
        body,
      }),
    ).toBe(false);

    // Stale timestamp (>10 min old) must be rejected
    const expiredTs = String(Date.now() - 15 * 60 * 1000);
    const expiredSig = createHmac('sha256', secret)
      .update(`${expiredTs}\n${body}`)
      .digest('base64');
    expect(
      verifyDingtalkCallbackSignature({
        timestamp: expiredTs,
        signature: expiredSig,
        appSecret: secret,
        body,
      }),
    ).toBe(false);
  });

  it('enforces multi-stage approver assignment, delegation, and countersign rules', () => {
    const twoStage = [
      {
        stageIndex: 0,
        name: '厂长初审',
        mode: 'any' as const,
        approverUserIds: ['mgr-1'],
        status: 'pending' as const,
        decisions: [],
      },
      {
        stageIndex: 1,
        name: '财务总监复核',
        mode: 'all' as const,
        approverUserIds: ['fin-1', 'fin-2'],
        status: 'waiting' as const,
        decisions: [],
      },
    ];

    // Stage 2 approver cannot approve prematurely during Stage 1
    const stage2Premature = evaluateStageAccess({
      stages: twoStage,
      currentIdx: 0,
      currentApproverIds: ['mgr-1'],
      actorUserId: 'fin-1',
      activeDelegatorIds: new Set(),
      isSuperAdmin: false,
    });
    expect(stage2Premature.enforceStageAssignment).toBe(true);
    expect(stage2Premature.isAssigned).toBe(false);

    // Active delegate of Stage 1 approver is authorized & triggers intermediate advance (not final)
    const delegateStage1 = evaluateStageAccess({
      stages: twoStage,
      currentIdx: 0,
      currentApproverIds: ['mgr-1'],
      actorUserId: 'deputy-1',
      activeDelegatorIds: new Set(['mgr-1']),
      isSuperAdmin: false,
    });
    expect(delegateStage1.isAssigned).toBe(true);
    expect(delegateStage1.matchedDelegatorId).toBe('mgr-1');
    expect(delegateStage1.needsIntermediateAdvance).toBe(true);

    // Stage 2 countersign (mode: 'all'): first signer waits for second signer
    const firstCountersign = evaluateStageAccess({
      stages: twoStage,
      currentIdx: 1,
      currentApproverIds: ['fin-1', 'fin-2'],
      actorUserId: 'fin-1',
      activeDelegatorIds: new Set(),
      isSuperAdmin: false,
    });
    expect(firstCountersign.isAssigned).toBe(true);
    expect(firstCountersign.needsIntermediateAdvance).toBe(true);

    // Stage 2 countersign: once fin-1 signed, fin-2 triggers final completion
    const secondCountersign = evaluateStageAccess({
      stages: [
        twoStage[0],
        {
          ...twoStage[1],
          decisions: [
            {
              userId: 'fin-1',
              userName: '财务A',
              action: 'approve',
              at: new Date().toISOString(),
            },
          ],
        },
      ],
      currentIdx: 1,
      currentApproverIds: ['fin-1', 'fin-2'],
      actorUserId: 'fin-2',
      activeDelegatorIds: new Set(),
      isSuperAdmin: false,
    });
    expect(secondCountersign.isAssigned).toBe(true);
    expect(secondCountersign.needsIntermediateAdvance).toBe(false);
  });

  it('prevents transitive delegation chaining and empty-approver delegation fallback', async () => {
    // It is already the next business day in Shanghai, even on a UTC runner.
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(new Date('2026-12-20T16:05:00Z'));
    const today = '2026-12-21';
    const grants = [
      {
        id: 'd1',
        delegatorUserId: 'mgr-a',
        delegateUserId: 'mgr-b',
        domains: JSON.stringify(['period_reopen']),
        startDate: today,
        endDate: today,
        status: 'active',
      },
      {
        id: 'd2',
        delegatorUserId: 'mgr-b',
        delegateUserId: 'mgr-c',
        domains: JSON.stringify(['period_reopen']),
        startDate: today,
        endDate: today,
        status: 'active',
      },
    ];
    const users = [
      { id: 'mgr-a', name: 'A' },
      { id: 'mgr-b', name: 'B' },
      { id: 'mgr-c', name: 'C' },
    ];
    const db = {
      repository(name: string) {
        return {
          findMany: async () =>
            name === 'erpApprovalDelegations'
              ? grants
              : name === 'user'
                ? users
                : [],
        };
      },
    } as unknown as DatabaseManager;

    const expanded = await expandApproversWithDelegations(db, 'period_reopen', [
      'mgr-a',
    ]);
    expect(expanded.recipientIds).toEqual(['mgr-a', 'mgr-b']);
    expect(expanded.delegateToDelegator.get('mgr-b')?.userId).toBe('mgr-a');
    expect(expanded.delegateToDelegator.has('mgr-c')).toBe(false);

    const empty = await expandApproversWithDelegations(db, 'period_reopen', []);
    expect(empty.recipientIds).toEqual([]);
    expect(empty.delegateToDelegator.size).toBe(0);
  });
});
