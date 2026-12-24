import { createHmac, randomUUID } from 'node:crypto';
import type { DatabaseManager } from '@nocobase/db';

export type ImWebhookProvider = 'wecom' | 'dingtalk';

export interface ImAlertEvent {
  title: string;
  severity: 'info' | 'warning' | 'critical';
  category:
    | 'approval'
    | 'period_lock'
    | 'finance_reversal'
    | 'weighbill_void'
    | 'hse_alert'
    | 'system_test';
  subjectId?: string | null;
  companyName?: string;
  actorName?: string;
  summary: string;
  actionUrl?: string;
  details?: Record<string, string | number | null | undefined>;
}

export interface ImWebhookConfig {
  provider: ImWebhookProvider;
  url: string;
  secret?: string;
}

const ALLOWED_WEBHOOK_HOSTS: Readonly<
  Record<ImWebhookProvider, readonly string[]>
> = {
  dingtalk: ['oapi.dingtalk.com'],
  wecom: ['qyapi.weixin.qq.com'],
};

const ALL_ALLOWED_WEBHOOK_HOSTS = new Set<string>([
  ...ALLOWED_WEBHOOK_HOSTS.dingtalk,
  ...ALLOWED_WEBHOOK_HOSTS.wecom,
]);

/**
 * Validates that a webhook URL targets an official HTTPS DingTalk or WeCom
 * endpoint only, preventing SSRF against internal network/metadata hosts.
 */
export function validateSafeWebhookUrl(
  rawUrl: string,
  provider?: ImWebhookProvider,
): { ok: true; url: string; host: string } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'Webhook URL 格式无效。' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: '安全拦截：Webhook 仅允许 HTTPS 协议。' };
  }
  const host = parsed.hostname.toLowerCase();
  const allowed = provider
    ? ALLOWED_WEBHOOK_HOSTS[provider].includes(host)
    : ALL_ALLOWED_WEBHOOK_HOSTS.has(host);
  if (!allowed) {
    return {
      ok: false,
      error: `安全拦截：不允许的 Webhook 域名 (${host})，仅支持钉钉 (oapi.dingtalk.com) 或企业微信 (qyapi.weixin.qq.com) 官方地址。`,
    };
  }
  return { ok: true, url: parsed.toString(), host };
}

const SEVERITY_BADGE: Record<ImAlertEvent['severity'], string> = {
  info: '通知',
  warning: '预警',
  critical: '高危告警',
};

/**
 * Signs a DingTalk webhook URL with HMAC-SHA256 timestamp signature when a
 * robot signing secret is configured.
 */
export function signDingTalkUrl(
  baseUrl: string,
  secret: string,
  timestampMs = Date.now(),
): string {
  const stringToSign = `${timestampMs}\n${secret}`;
  const sign = encodeURIComponent(
    createHmac('sha256', secret).update(stringToSign).digest('base64'),
  );
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}timestamp=${timestampMs}&sign=${sign}`;
}

/**
 * Builds structured Markdown payload for Enterprise WeChat (企业微信) or
 * DingTalk (钉钉) group bots.
 */
export function buildImWebhookPayload(
  provider: ImWebhookProvider,
  event: ImAlertEvent,
): Record<string, unknown> {
  const badge = SEVERITY_BADGE[event.severity];
  const lines: string[] = [
    `### [秦望ERP·${badge}] ${event.title}`,
    event.companyName ? `- **项目公司**：${event.companyName}` : '',
    event.actorName ? `- **操作人**：${event.actorName}` : '',
    `- **摘要**：${event.summary}`,
  ].filter(Boolean);

  if (event.details) {
    for (const [k, v] of Object.entries(event.details)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        lines.push(`- **${k}**：${String(v)}`);
      }
    }
  }
  if (event.actionUrl) {
    lines.push('', `[点击前往 ERP 处理](${event.actionUrl})`);
  }
  const markdownText = lines.join('\n');

  if (provider === 'dingtalk') {
    return {
      msgtype: 'markdown',
      markdown: {
        title: `[秦望ERP·${badge}] ${event.title}`,
        text: markdownText,
      },
    };
  }

  return {
    msgtype: 'markdown',
    markdown: {
      content: markdownText,
    },
  };
}

export function resolveImWebhookConfig(): ImWebhookConfig | null {
  const url = process.env.IM_WEBHOOK_URL?.trim();
  if (!url) return null;
  const rawProvider = (process.env.IM_WEBHOOK_PROVIDER ?? '')
    .trim()
    .toLowerCase();
  const provider: ImWebhookProvider =
    rawProvider === 'dingtalk' || url.includes('oapi.dingtalk.com')
      ? 'dingtalk'
      : 'wecom';
  const secret = process.env.IM_WEBHOOK_SECRET?.trim() || undefined;
  return { provider, url, secret };
}

async function logImDelivery(
  database: DatabaseManager | undefined,
  entry: {
    subjectId?: string | null;
    channel: string;
    category: string;
    title: string;
    targetUrl?: string | null;
    status: 'sent' | 'failed' | 'skipped';
    errorMessage?: string | null;
    payloadSummary?: string | null;
  },
): Promise<void> {
  if (!database) return;
  try {
    await database.repository('imNotificationLogs').createOne({
      values: {
        id: randomUUID(),
        subjectId: entry.subjectId ?? null,
        channel: entry.channel,
        category: entry.category,
        title: entry.title.slice(0, 255),
        recipientUserId: null,
        recipientExternalId: null,
        targetUrl: entry.targetUrl ? entry.targetUrl.split('?')[0] : null,
        status: entry.status,
        errorMessage: entry.errorMessage ?? null,
        payloadSummary: entry.payloadSummary?.slice(0, 1000) ?? null,
        createdAt: new Date().toISOString(),
      } as never,
    });
  } catch {
    // Graceful skip when table is absent in minimal test harnesses
  }
}

/**
 * Resolves the effective webhook config from DB (`orgDingtalkConfigs`) first,
 * then falls back to process environment variables.
 */
export async function resolveEffectiveWebhookConfig(
  database?: DatabaseManager,
): Promise<ImWebhookConfig | null> {
  if (database) {
    try {
      const cfg = (await database
        .repository('orgDingtalkConfigs')
        .findOne({ filter: { scopeKey: 'global' } })) as Record<
        string,
        unknown
      > | null;
      if (
        cfg &&
        cfg.enabled !== false &&
        cfg.enableWebhookAlerts !== false &&
        typeof cfg.webhookUrl === 'string' &&
        cfg.webhookUrl.trim()
      ) {
        const provider: ImWebhookProvider =
          cfg.webhookProvider === 'wecom' ? 'wecom' : 'dingtalk';
        return {
          provider,
          url: cfg.webhookUrl.trim(),
          secret:
            typeof cfg.webhookSecret === 'string' && cfg.webhookSecret.trim()
              ? cfg.webhookSecret.trim()
              : undefined,
        };
      }
    } catch {
      // Fallback to env vars when table not yet migrated
    }
  }
  return resolveImWebhookConfig();
}

/**
 * Sends a WeCom/DingTalk notification asynchronously with SSRF validation,
 * timeout & 1 retry. Never throws into business transactions when no webhook
 * is configured or external IM network is unreachable.
 */
export async function dispatchImNotification(
  event: ImAlertEvent,
  overrideConfig?: ImWebhookConfig | null,
  database?: DatabaseManager,
): Promise<{ sent: boolean; skipped?: boolean; error?: string }> {
  const cfg =
    overrideConfig !== undefined
      ? overrideConfig
      : await resolveEffectiveWebhookConfig(database);
  if (!cfg) return { sent: false, skipped: true };

  const safeCheck = validateSafeWebhookUrl(cfg.url, cfg.provider);
  if (!safeCheck.ok) {
    await logImDelivery(database, {
      subjectId: event.subjectId,
      channel: `${cfg.provider}_webhook`,
      category: event.category,
      title: event.title,
      targetUrl: cfg.url,
      status: 'failed',
      errorMessage: safeCheck.error,
      payloadSummary: event.summary,
    });
    return { sent: false, error: safeCheck.error };
  }

  const targetUrl =
    cfg.provider === 'dingtalk' && cfg.secret
      ? signDingTalkUrl(safeCheck.url, cfg.secret)
      : safeCheck.url;
  const payload = buildImWebhookPayload(cfg.provider, event);

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(targetUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (res.ok) {
          await logImDelivery(database, {
            subjectId: event.subjectId,
            channel: `${cfg.provider}_webhook`,
            category: event.category,
            title: event.title,
            targetUrl: safeCheck.url,
            status: 'sent',
            payloadSummary: event.summary,
          });
          return { sent: true };
        }
        if (attempt === 1) {
          const error = `HTTP ${res.status}`;
          await logImDelivery(database, {
            subjectId: event.subjectId,
            channel: `${cfg.provider}_webhook`,
            category: event.category,
            title: event.title,
            targetUrl: safeCheck.url,
            status: 'failed',
            errorMessage: error,
            payloadSummary: event.summary,
          });
          return { sent: false, error };
        }
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      if (attempt === 1) {
        const error = err instanceof Error ? err.message : String(err);
        await logImDelivery(database, {
          subjectId: event.subjectId,
          channel: `${cfg.provider}_webhook`,
          category: event.category,
          title: event.title,
          targetUrl: safeCheck.url,
          status: 'failed',
          errorMessage: error,
          payloadSummary: event.summary,
        });
        return { sent: false, error };
      }
    }
  }
  return { sent: false, error: 'Unknown delivery error' };
}
