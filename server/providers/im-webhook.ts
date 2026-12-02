import { createHmac } from 'node:crypto';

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
  companyName?: string;
  actorName?: string;
  summary: string;
  details?: Record<string, string | number | null | undefined>;
}

export interface ImWebhookConfig {
  provider: ImWebhookProvider;
  url: string;
  secret?: string;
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
  const rawProvider = (process.env.IM_WEBHOOK_PROVIDER ?? '').trim().toLowerCase();
  const provider: ImWebhookProvider =
    rawProvider === 'dingtalk' || url.includes('oapi.dingtalk.com')
      ? 'dingtalk'
      : 'wecom';
  const secret = process.env.IM_WEBHOOK_SECRET?.trim() || undefined;
  return { provider, url, secret };
}

/**
 * Sends a WeCom/DingTalk notification asynchronously with timeout & 1 retry.
 * Never throws into business transactions when no webhook is configured or
 * external IM network is unreachable.
 */
export async function dispatchImNotification(
  event: ImAlertEvent,
  overrideConfig?: ImWebhookConfig | null,
): Promise<{ sent: boolean; skipped?: boolean; error?: string }> {
  const cfg =
    overrideConfig !== undefined ? overrideConfig : resolveImWebhookConfig();
  if (!cfg) return { sent: false, skipped: true };

  const targetUrl =
    cfg.provider === 'dingtalk' && cfg.secret
      ? signDingTalkUrl(cfg.url, cfg.secret)
      : cfg.url;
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
        if (res.ok) return { sent: true };
        if (attempt === 1) {
          return { sent: false, error: `HTTP ${res.status}` };
        }
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      if (attempt === 1) {
        return {
          sent: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  }
  return { sent: false, error: 'Unknown delivery error' };
}
