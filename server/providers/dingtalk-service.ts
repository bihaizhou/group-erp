import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import type { DatabaseManager } from '@nocobase/db';
import {
  dispatchImNotification,
  validateSafeWebhookUrl,
  type ImWebhookProvider,
} from './im-webhook.js';
import { recordSystemAudit } from './finance-governance.js';

type Row = Record<string, unknown>;

const text = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : typeof v === 'number' || typeof v === 'boolean'
      ? String(v)
      : '';

export interface DingtalkEffectiveConfig {
  enabled: boolean;
  corpId: string;
  agentId: string;
  appKey: string;
  appSecret: string;
  webhookProvider: ImWebhookProvider;
  webhookUrl: string;
  webhookSecret: string;
  enableSso: boolean;
  enableTodoPush: boolean;
  enableWorkNotice: boolean;
  enableWebhookAlerts: boolean;
  appBaseUrl: string;
  source: 'database' | 'env' | 'unconfigured';
}

export interface DingtalkPublicConfig {
  enabled: boolean;
  enableSso: boolean;
  corpId: string;
  appKey: string;
  oauthReady: boolean;
  jsapiReady: boolean;
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();
const jsapiTicketCache = new Map<
  string,
  { ticket: string; expiresAt: number }
>();

/**
 * Resolves effective DingTalk / IM integration config from DB (`orgDingtalkConfigs`),
 * seamlessly falling back to environment variables (`DINGTALK_*`, `IM_WEBHOOK_*`).
 */
export async function resolveDingtalkConfig(
  database: DatabaseManager,
): Promise<DingtalkEffectiveConfig> {
  let dbRow: Row | null;
  try {
    dbRow = (await database
      .repository('orgDingtalkConfigs')
      .findOne({ filter: { scopeKey: 'global' } })) as Row | null;
  } catch {
    dbRow = null;
  }

  const envCorpId = (process.env.DINGTALK_CORP_ID ?? '').trim();
  const envAgentId = (process.env.DINGTALK_AGENT_ID ?? '').trim();
  const envAppKey = (process.env.DINGTALK_APP_KEY ?? '').trim();
  const envAppSecret = (process.env.DINGTALK_APP_SECRET ?? '').trim();
  const envWebhookUrl = (process.env.IM_WEBHOOK_URL ?? '').trim();
  const envWebhookSecret = (process.env.IM_WEBHOOK_SECRET ?? '').trim();
  const envBaseUrl = (
    process.env.APP_PUBLIC_ORIGIN ??
    process.env.APP_BASE_URL ??
    ''
  ).trim();

  if (dbRow) {
    const webhookUrl = text(dbRow.webhookUrl).trim() || envWebhookUrl;
    const provider: ImWebhookProvider =
      text(dbRow.webhookProvider) === 'wecom' ? 'wecom' : 'dingtalk';
    return {
      enabled: dbRow.enabled === true,
      corpId: text(dbRow.corpId).trim() || envCorpId,
      agentId: text(dbRow.agentId).trim() || envAgentId,
      appKey: text(dbRow.appKey).trim() || envAppKey,
      appSecret: text(dbRow.appSecret).trim() || envAppSecret,
      webhookProvider: provider,
      webhookUrl,
      webhookSecret: text(dbRow.webhookSecret).trim() || envWebhookSecret,
      enableSso: dbRow.enableSso === true,
      enableTodoPush: dbRow.enableTodoPush === true,
      enableWorkNotice: dbRow.enableWorkNotice === true,
      enableWebhookAlerts: dbRow.enableWebhookAlerts !== false,
      appBaseUrl: text(dbRow.appBaseUrl).trim() || envBaseUrl,
      source: 'database',
    };
  }

  const hasEnv = Boolean(envAppKey || envWebhookUrl);
  return {
    enabled: hasEnv,
    corpId: envCorpId,
    agentId: envAgentId,
    appKey: envAppKey,
    appSecret: envAppSecret,
    webhookProvider:
      (process.env.IM_WEBHOOK_PROVIDER ?? '').toLowerCase() === 'wecom'
        ? 'wecom'
        : 'dingtalk',
    webhookUrl: envWebhookUrl,
    webhookSecret: envWebhookSecret,
    enableSso: Boolean(envAppKey && envAppSecret),
    enableTodoPush: Boolean(envAppKey && envAppSecret),
    enableWorkNotice: Boolean(envAppKey && envAppSecret && envAgentId),
    enableWebhookAlerts: Boolean(envWebhookUrl),
    appBaseUrl: envBaseUrl,
    source: hasEnv ? 'env' : 'unconfigured',
  };
}

export function maskSecret(value: string): string {
  if (!value) return '';
  if (value.length <= 6) return '******';
  return `${value.slice(0, 3)}******${value.slice(-3)}`;
}

export async function recordImLog(
  database: DatabaseManager,
  entry: {
    subjectId?: string | null;
    channel: string;
    category: string;
    title: string;
    recipientUserId?: string | null;
    recipientExternalId?: string | null;
    targetUrl?: string | null;
    status: 'sent' | 'failed' | 'skipped';
    errorMessage?: string | null;
    payloadSummary?: string | null;
  },
): Promise<void> {
  try {
    await database.repository('imNotificationLogs').createOne({
      values: {
        id: randomUUID(),
        subjectId: entry.subjectId ?? null,
        channel: entry.channel,
        category: entry.category,
        title: entry.title.slice(0, 255),
        recipientUserId: entry.recipientUserId ?? null,
        recipientExternalId: entry.recipientExternalId ?? null,
        targetUrl: entry.targetUrl ?? null,
        status: entry.status,
        errorMessage: entry.errorMessage ?? null,
        payloadSummary: entry.payloadSummary?.slice(0, 1000) ?? null,
        createdAt: new Date().toISOString(),
      } as never,
    });
  } catch {
    // Graceful skip when table is absent
  }
}

/**
 * Fetches and caches a DingTalk enterprise internal app access token.
 */
export async function getDingtalkAccessToken(
  cfg: Pick<DingtalkEffectiveConfig, 'appKey' | 'appSecret'>,
): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  if (!cfg.appKey || !cfg.appSecret) {
    return {
      ok: false,
      error: '未配置钉钉 AppKey 或 AppSecret，请在系统设置 → 钉钉集成中填写。',
    };
  }
  const cacheKey = `${cfg.appKey}:${createHmac('sha256', 'dt').update(cfg.appSecret).digest('hex').slice(0, 8)}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return { ok: true, token: cached.token };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(
        'https://api.dingtalk.com/v1.0/oauth2/accessToken',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            appKey: cfg.appKey,
            appSecret: cfg.appSecret,
          }),
          signal: controller.signal,
        },
      );
      const body = (await res.json()) as {
        accessToken?: string;
        expireIn?: number;
        message?: string;
      };
      if (!res.ok || !body.accessToken) {
        return {
          ok: false,
          error:
            body.message || `获取钉钉 AccessToken 失败 (HTTP ${res.status})`,
        };
      }
      const ttlMs = Math.max(300, (body.expireIn ?? 7200) - 300) * 1000;
      tokenCache.set(cacheKey, {
        token: body.accessToken,
        expiresAt: Date.now() + ttlMs,
      });
      return { ok: true, token: body.accessToken };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      ok: false,
      error: `连接钉钉开放平台失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Exchanges a DingTalk JSAPI `requestAuthCode` temporary authCode for the user's
 * DingTalk `userid` & profile info.
 */
export async function exchangeDingtalkJsapiAuthCode(
  cfg: DingtalkEffectiveConfig,
  authCode: string,
): Promise<
  | {
      ok: true;
      dingtalkUserId: string;
      name?: string;
      unionId?: string;
      mobile?: string;
    }
  | { ok: false; error: string }
> {
  const tokenRes = await getDingtalkAccessToken(cfg);
  if (!tokenRes.ok) return tokenRes;
  try {
    const res = await fetch(
      `https://oapi.dingtalk.com/topapi/v2/user/getuserinfo?access_token=${encodeURIComponent(tokenRes.token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: authCode }),
      },
    );
    const data = (await res.json()) as {
      errcode?: number;
      errmsg?: string;
      result?: { userid?: string; name?: string; unionid?: string };
    };
    if (data.errcode !== 0 || !data.result?.userid) {
      return {
        ok: false,
        error: data.errmsg || '钉钉免登授权码校验失败。',
      };
    }
    return {
      ok: true,
      dingtalkUserId: data.result.userid,
      name: data.result.name,
      unionId: data.result.unionid,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Exchanges a DingTalk OAuth2 web scan/SSO `authCode` for the user's `unionId` & `mobile`.
 */
export async function exchangeDingtalkOAuthCode(
  cfg: DingtalkEffectiveConfig,
  authCode: string,
): Promise<
  | {
      ok: true;
      unionId: string;
      nick?: string;
      mobile?: string;
      email?: string;
    }
  | { ok: false; error: string }
> {
  if (!cfg.appKey || !cfg.appSecret) {
    return { ok: false, error: '未配置钉钉 OAuth2 AppKey/AppSecret。' };
  }
  try {
    const tokenRes = await fetch(
      'https://api.dingtalk.com/v1.0/oauth2/userAccessToken',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: cfg.appKey,
          clientSecret: cfg.appSecret,
          code: authCode,
          grantType: 'authorization_code',
        }),
      },
    );
    const tokenBody = (await tokenRes.json()) as {
      accessToken?: string;
      message?: string;
    };
    if (!tokenRes.ok || !tokenBody.accessToken) {
      return {
        ok: false,
        error: tokenBody.message || '钉钉 OAuth2 换取令牌失败。',
      };
    }
    const meRes = await fetch(
      'https://api.dingtalk.com/v1.0/contact/users/me',
      {
        headers: { 'x-acs-dingtalk-access-token': tokenBody.accessToken },
      },
    );
    const me = (await meRes.json()) as {
      unionId?: string;
      nick?: string;
      mobile?: string;
      email?: string;
      message?: string;
    };
    if (!meRes.ok || !me.unionId) {
      return {
        ok: false,
        error: me.message || '读取钉钉用户信息失败。',
      };
    }
    return {
      ok: true,
      unionId: me.unionId,
      nick: me.nick,
      mobile: me.mobile,
      email: me.email,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Builds the DingTalk OAuth2 web login authorization URL.
 */
export function buildDingtalkOAuthUrl(params: {
  appKey: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL('https://login.dingtalk.com/oauth2/auth');
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', params.appKey);
  url.searchParams.set('scope', 'openid');
  url.searchParams.set('state', params.state);
  url.searchParams.set('prompt', 'consent');
  return url.toString();
}

/**
 * Sends a DingTalk personal Work Notice (ActionCard with clickable ERP link)
 * to one or more ERP users via their `userDingtalkBindings` mapping.
 */
export async function sendDingtalkWorkNotice(
  database: DatabaseManager,
  params: {
    recipientUserIds: readonly string[];
    title: string;
    markdown: string;
    actionPath: string;
    category: string;
    subjectId?: string | null;
  },
): Promise<{ sent: number; failed: number; skipped: number; error?: string }> {
  const cfg = await resolveDingtalkConfig(database);
  if (!cfg.enabled || !cfg.enableWorkNotice || !cfg.agentId) {
    return {
      sent: 0,
      failed: 0,
      skipped: params.recipientUserIds.length,
      error: '钉钉工作通知未启用或缺少 AgentId。',
    };
  }
  const tokenRes = await getDingtalkAccessToken(cfg);
  if (!tokenRes.ok) {
    await recordImLog(database, {
      subjectId: params.subjectId,
      channel: 'dingtalk_work_notice',
      category: params.category,
      title: params.title,
      status: 'failed',
      errorMessage: tokenRes.error,
      payloadSummary: params.markdown,
    });
    return {
      sent: 0,
      failed: params.recipientUserIds.length,
      skipped: 0,
      error: tokenRes.error,
    };
  }

  const recipientSet = new Set(params.recipientUserIds.map(String));
  const bindings = (
    (await database
      .repository('userDingtalkBindings')
      .findMany({
        filter: (f) =>
          f.or(
            params.recipientUserIds.map((uid) => f.string('userId').eq(uid)),
          ),
        limit: Math.max(params.recipientUserIds.length, 1),
      })
      .catch(() => [])) as unknown as Row[]
  ).filter((b) => recipientSet.has(text(b.userId)));

  const dtIds = bindings
    .map((b) => text(b.dingtalkUserId).trim())
    .filter(Boolean);
  if (dtIds.length === 0) {
    await recordImLog(database, {
      subjectId: params.subjectId,
      channel: 'dingtalk_work_notice',
      category: params.category,
      title: params.title,
      recipientUserId: params.recipientUserIds[0] ?? null,
      status: 'skipped',
      errorMessage: '目标审批人尚未绑定钉钉 UserID',
      payloadSummary: params.markdown,
    });
    return {
      sent: 0,
      failed: 0,
      skipped: params.recipientUserIds.length,
      error: '目标用户尚未绑定钉钉 UserID。',
    };
  }

  const baseUrl = cfg.appBaseUrl.replace(/\/+$/u, '');
  const resolveUrl = (path: string) =>
    baseUrl ? `${baseUrl}${path.startsWith('/') ? '' : '/'}${path}` : path;
  const singleUrl = resolveUrl(params.actionPath);
  const workbenchUrl = resolveUrl('/inbox?tab=approvals');

  try {
    const res = await fetch(
      `https://oapi.dingtalk.com/topapi/message/corpconversation/asyncsend_v2?access_token=${encodeURIComponent(tokenRes.token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agent_id: Number(cfg.agentId) || cfg.agentId,
          userid_list: dtIds.join(','),
          msg: {
            msgtype: 'action_card',
            action_card: {
              title: params.title,
              markdown: params.markdown,
              btn_orientation: '1',
              btn_json_list: [
                { title: '前往立即审批', action_url: singleUrl },
                { title: '打开待办中心', action_url: workbenchUrl },
              ],
            },
          },
        }),
      },
    );
    const body = (await res.json()) as { errcode?: number; errmsg?: string };
    if (res.ok && body.errcode === 0) {
      await recordImLog(database, {
        subjectId: params.subjectId,
        channel: 'dingtalk_work_notice',
        category: params.category,
        title: params.title,
        recipientUserId: params.recipientUserIds[0] ?? null,
        recipientExternalId: dtIds.join(','),
        targetUrl: singleUrl,
        status: 'sent',
        payloadSummary: params.markdown,
      });
      return {
        sent: dtIds.length,
        failed: 0,
        skipped: Math.max(0, params.recipientUserIds.length - dtIds.length),
      };
    }
    const errMsg = body.errmsg || `钉钉接口返回异常 (HTTP ${res.status})`;
    await recordImLog(database, {
      subjectId: params.subjectId,
      channel: 'dingtalk_work_notice',
      category: params.category,
      title: params.title,
      recipientExternalId: dtIds.join(','),
      status: 'failed',
      errorMessage: errMsg,
      payloadSummary: params.markdown,
    });
    return { sent: 0, failed: dtIds.length, skipped: 0, error: errMsg };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await recordImLog(database, {
      subjectId: params.subjectId,
      channel: 'dingtalk_work_notice',
      category: params.category,
      title: params.title,
      recipientExternalId: dtIds.join(','),
      status: 'failed',
      errorMessage: errMsg,
      payloadSummary: params.markdown,
    });
    return { sent: 0, failed: dtIds.length, skipped: 0, error: errMsg };
  }
}

/**
 * High-level approval reminder dispatcher: sends personal DingTalk Work Notice
 * if enabled & bound, and optionally posts to the group webhook when requested.
 */
export async function pushApprovalReminderToDingtalk(
  database: DatabaseManager,
  params: {
    recipientUserIds: readonly string[];
    title: string;
    summary: string;
    actionPath: string;
    subjectId?: string | null;
    companyName?: string;
    fallbackWebhook?: boolean;
  },
): Promise<{
  workNotice: { sent: number; failed: number; skipped: number; error?: string };
  webhook?: { sent: boolean; skipped?: boolean; error?: string };
}> {
  const cfg = await resolveDingtalkConfig(database);
  const workNotice = await sendDingtalkWorkNotice(database, {
    recipientUserIds: params.recipientUserIds,
    title: params.title,
    markdown: `### ${params.title}\n\n${params.summary}`,
    actionPath: params.actionPath,
    category: 'approval',
    subjectId: params.subjectId,
  });

  let webhook: { sent: boolean; skipped?: boolean; error?: string } | undefined;
  if (params.fallbackWebhook && workNotice.sent === 0 && cfg.webhookUrl) {
    const safe = validateSafeWebhookUrl(cfg.webhookUrl, cfg.webhookProvider);
    if (safe.ok) {
      const baseUrl = cfg.appBaseUrl.replace(/\/+$/u, '');
      const fullUrl = baseUrl
        ? `${baseUrl}${params.actionPath.startsWith('/') ? '' : '/'}${params.actionPath}`
        : undefined;
      webhook = await dispatchImNotification(
        {
          subjectId: params.subjectId,
          title: params.title,
          severity: 'info',
          category: 'approval',
          companyName: params.companyName,
          summary: params.summary,
          actionUrl: fullUrl,
        },
        {
          provider: cfg.webhookProvider,
          url: safe.url,
          secret: cfg.webhookSecret || undefined,
        },
        database,
      );
    }
  }
  return { workNotice, webhook };
}

/**
 * Resolves a DingTalk user's full profile (`userid`, `unionid`, `name`, `mobile`)
 * via DingTalk Contact v2 API.
 */
export async function fetchDingtalkUserDetail(
  cfg: Pick<DingtalkEffectiveConfig, 'appKey' | 'appSecret'>,
  dingtalkUserId: string,
): Promise<
  | { ok: true; userId: string; unionId: string; name: string; mobile: string }
  | { ok: false; error: string }
> {
  const tokenRes = await getDingtalkAccessToken(cfg);
  if (!tokenRes.ok) return tokenRes;
  try {
    const res = await fetch(
      `https://oapi.dingtalk.com/topapi/v2/user/get?access_token=${encodeURIComponent(tokenRes.token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userid: dingtalkUserId }),
      },
    );
    const body = (await res.json()) as {
      errcode?: number;
      errmsg?: string;
      result?: {
        userid?: string;
        unionid?: string;
        name?: string;
        mobile?: string;
      };
    };
    if (body.errcode !== 0 || !body.result?.userid) {
      return {
        ok: false,
        error: body.errmsg || '查询钉钉用户详情失败。',
      };
    }
    return {
      ok: true,
      userId: body.result.userid,
      unionId: body.result.unionid ?? '',
      name: body.result.name ?? '',
      mobile: body.result.mobile ?? '',
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Looks up a DingTalk `userid` by employee mobile number (`topapi/v2/user/getbymobile`).
 */
export async function fetchDingtalkUserByMobile(
  cfg: Pick<DingtalkEffectiveConfig, 'appKey' | 'appSecret'>,
  mobile: string,
): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  const clean = mobile.replace(/[\s-]/gu, '').trim();
  if (!clean) return { ok: false, error: '手机号为空' };
  const tokenRes = await getDingtalkAccessToken(cfg);
  if (!tokenRes.ok) return tokenRes;
  try {
    const res = await fetch(
      `https://oapi.dingtalk.com/topapi/v2/user/getbymobile?access_token=${encodeURIComponent(tokenRes.token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mobile: clean }),
      },
    );
    const body = (await res.json()) as {
      errcode?: number;
      errmsg?: string;
      result?: { userid?: string };
    };
    if (body.errcode !== 0 || !body.result?.userid) {
      return {
        ok: false,
        error: body.errmsg || '钉钉通讯录未找到该手机号对应员工。',
      };
    }
    return { ok: true, userId: body.result.userid };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Auto-syncs ERP active employee accounts with DingTalk corporate directory
 * by matching mobile phone numbers and populating both `dingtalkUserId` and `dingtalkUnionId`.
 */
export async function syncContactsFromDingtalk(
  database: DatabaseManager,
  actorId: string,
  actorName: string,
): Promise<{
  totalEmployees: number;
  matched: number;
  skipped: number;
  failed: number;
  errors: string[];
}> {
  const cfg = await resolveDingtalkConfig(database);
  if (!cfg.appKey || !cfg.appSecret) {
    return {
      totalEmployees: 0,
      matched: 0,
      skipped: 0,
      failed: 0,
      errors: ['未配置钉钉 AppKey / AppSecret，无法同步通讯录。'],
    };
  }

  const [employees, existingBindings] = await Promise.all([
    database
      .repository('personnelEmployees')
      .findMany({ filter: { status: 'active' }, limit: 1000 })
      .catch(() => [] as Row[]),
    database
      .repository('userDingtalkBindings')
      .findMany({ limit: 1000 })
      .catch(() => [] as Row[]),
  ]);

  const bindByUser = new Map<string, Row>();
  for (const row of existingBindings) {
    bindByUser.set(text(row.userId), row);
  }

  let matched = 0;
  let skipped = 0;
  let failed = 0;
  const errors: string[] = [];
  const now = new Date().toISOString();

  for (const emp of employees) {
    const accountId = text(emp.accountId);
    const empData =
      emp.data && typeof emp.data === 'object'
        ? (emp.data as Record<string, unknown>)
        : {};
    const phone = text(emp.phone) || text(empData.phone);
    if (!accountId || !phone) {
      skipped += 1;
      continue;
    }
    const existing = bindByUser.get(accountId);
    if (
      existing &&
      text(existing.dingtalkUserId) &&
      text(existing.dingtalkUnionId)
    ) {
      skipped += 1;
      continue;
    }

    let dtUserId = existing ? text(existing.dingtalkUserId) : '';
    if (!dtUserId) {
      const lookup = await fetchDingtalkUserByMobile(cfg, phone);
      if (!lookup.ok) {
        failed += 1;
        if (errors.length < 20) {
          errors.push(`${text(emp.name) || accountId}: ${lookup.error}`);
        }
        continue;
      }
      dtUserId = lookup.userId;
    }

    const detail = await fetchDingtalkUserDetail(cfg, dtUserId);
    const unionId = detail.ok
      ? detail.unionId
      : existing
        ? text(existing.dingtalkUnionId)
        : '';
    const dtName = detail.ok
      ? detail.name
      : existing
        ? text(existing.dingtalkName)
        : text(emp.name);

    const values = {
      userId: accountId,
      dingtalkUserId: dtUserId,
      dingtalkUnionId: unionId || null,
      dingtalkName: dtName || null,
      mobile: phone,
      boundBy: actorId,
      updatedAt: now,
    };

    if (existing) {
      await database.repository('userDingtalkBindings').updateOne({
        filter: { id: text(existing.id) },
        values: values as never,
      });
    } else {
      await database.repository('userDingtalkBindings').createOne({
        values: {
          id: randomUUID(),
          ...values,
          createdAt: now,
        } as never,
      });
    }
    matched += 1;
  }

  await recordSystemAudit(database, {
    module: 'dingtalk',
    entityType: 'userDingtalkBinding',
    entityId: 'contact_sync',
    action: 'sync',
    actorId,
    actorName,
    summary: `钉钉通讯录同步完成：匹配更新 ${matched} 人，跳过 ${skipped} 人，未匹配 ${failed} 人`,
  });

  return {
    totalEmployees: employees.length,
    matched,
    skipped,
    failed,
    errors,
  };
}

/**
 * Generates DingTalk JSAPI `dd.config(...)` signature using cached `jsapi_ticket`.
 */
export async function getDingtalkJsapiSignature(
  database: DatabaseManager,
  rawUrl: string,
): Promise<
  | {
      ok: true;
      corpId: string;
      agentId: string;
      timeStamp: number;
      nonceStr: string;
      signature: string;
    }
  | { ok: false; error: string }
> {
  const cfg = await resolveDingtalkConfig(database);
  if (!cfg.enabled || !cfg.corpId || !cfg.agentId) {
    return {
      ok: false,
      error: '钉钉集成未启用或缺少 CorpId / AgentId。',
    };
  }
  const tokenRes = await getDingtalkAccessToken(cfg);
  if (!tokenRes.ok) return tokenRes;

  const cacheKey = `${cfg.appKey}:${cfg.agentId}`;
  let ticket = jsapiTicketCache.get(cacheKey);
  if (!ticket || ticket.expiresAt <= Date.now() + 60_000) {
    try {
      const res = await fetch(
        'https://api.dingtalk.com/v1.0/oauth2/jsapiTickets',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-acs-dingtalk-access-token': tokenRes.token,
          },
          body: '{}',
        },
      );
      const body = (await res.json()) as {
        jsapiTicket?: string;
        expireIn?: number;
        message?: string;
      };
      if (!res.ok || !body.jsapiTicket) {
        return {
          ok: false,
          error: body.message || '获取钉钉 JSAPI Ticket 失败。',
        };
      }
      ticket = {
        ticket: body.jsapiTicket,
        expiresAt:
          Date.now() + Math.max(300, (body.expireIn ?? 7200) - 300) * 1000,
      };
      jsapiTicketCache.set(cacheKey, ticket);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  const cleanUrl = rawUrl.split('#')[0] ?? rawUrl;
  const nonceStr = randomBytes(8).toString('hex');
  const timeStamp = Math.floor(Date.now() / 1000);
  const plain = `jsapi_ticket=${ticket.ticket}&noncestr=${nonceStr}&timestamp=${timeStamp}&url=${cleanUrl}`;
  const signature = createHash('sha1').update(plain).digest('hex');

  return {
    ok: true,
    corpId: cfg.corpId,
    agentId: cfg.agentId,
    timeStamp,
    nonceStr,
    signature,
  };
}

/**
 * Creates official DingTalk Todo Center tasks (`v1.0/todo/users/{unionId}/tasks`)
 * for every approver so pending ERP approvals show up in DingTalk's native Todo red badge.
 */
export async function createDingtalkTodoTasks(
  database: DatabaseManager,
  params: {
    domain: string;
    entityId: string;
    recipientUserIds: readonly string[];
    subject: string;
    description: string;
    actionPath: string;
    dueTimeMs?: number;
    subjectId?: string | null;
  },
): Promise<{ created: number; failed: number; skipped: number }> {
  const cfg = await resolveDingtalkConfig(database);
  if (
    !cfg.enabled ||
    !cfg.enableTodoPush ||
    params.recipientUserIds.length === 0
  ) {
    return { created: 0, failed: 0, skipped: params.recipientUserIds.length };
  }
  const tokenRes = await getDingtalkAccessToken(cfg);
  if (!tokenRes.ok) {
    await recordImLog(database, {
      subjectId: params.subjectId,
      channel: 'dingtalk_todo',
      category: 'approval_todo_create',
      title: params.subject,
      status: 'failed',
      errorMessage: tokenRes.error,
    });
    return { created: 0, failed: params.recipientUserIds.length, skipped: 0 };
  }

  const bindings = (await database
    .repository('userDingtalkBindings')
    .findMany({
      filter: (f) =>
        f.or(params.recipientUserIds.map((uid) => f.string('userId').eq(uid))),
      limit: Math.max(params.recipientUserIds.length, 1),
    })
    .catch(() => [] as Row[])) as Row[];
  const byUser = new Map(bindings.map((b) => [text(b.userId), b]));

  const baseUrl = cfg.appBaseUrl.replace(/\/+$/u, '');
  const fullUrl = baseUrl
    ? `${baseUrl}${params.actionPath.startsWith('/') ? '' : '/'}${params.actionPath}`
    : params.actionPath;
  const now = new Date().toISOString();

  let created = 0;
  let failed = 0;
  let skipped = 0;

  for (const uid of params.recipientUserIds) {
    const binding = byUser.get(uid);
    if (!binding) {
      skipped += 1;
      continue;
    }
    let unionId = text(binding.dingtalkUnionId).trim();
    // Auto-enrich unionId from dingtalkUserId when missing so Todo API works seamlessly
    if (!unionId && text(binding.dingtalkUserId).trim()) {
      const detail = await fetchDingtalkUserDetail(
        cfg,
        text(binding.dingtalkUserId).trim(),
      );
      if (detail.ok && detail.unionId) {
        unionId = detail.unionId;
        await database
          .repository('userDingtalkBindings')
          .updateOne({
            filter: { id: text(binding.id) },
            values: { dingtalkUnionId: unionId, updatedAt: now } as never,
          })
          .catch(() => undefined);
      }
    }
    if (!unionId) {
      skipped += 1;
      continue;
    }

    const sourceId = `erp:${params.domain}:${params.entityId}:${uid}:${Date.now()}`;
    try {
      const res = await fetch(
        `https://api.dingtalk.com/v1.0/todo/users/${encodeURIComponent(unionId)}/tasks?operatorId=${encodeURIComponent(unionId)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-acs-dingtalk-access-token': tokenRes.token,
          },
          body: JSON.stringify({
            sourceId,
            subject: params.subject.slice(0, 128),
            description: params.description.slice(0, 500),
            ...(params.dueTimeMs ? { dueTime: params.dueTimeMs } : {}),
            executorIds: [unionId],
            isOnlyShowExecutor: true,
            detailUrl: {
              appUrl: fullUrl,
              pcUrl: fullUrl,
            },
          }),
        },
      );
      const body = (await res.json()) as { id?: string; message?: string };
      if (res.ok && body.id) {
        await database
          .repository('dingtalkTodoTasks')
          .createOne({
            values: {
              id: randomUUID(),
              domain: params.domain,
              entityId: params.entityId,
              userId: uid,
              dingtalkUnionId: unionId,
              dingtalkTaskId: body.id,
              sourceId,
              status: 'open',
              errorMessage: null,
              createdAt: now,
              updatedAt: now,
            } as never,
          })
          .catch(() => undefined);
        await recordImLog(database, {
          subjectId: params.subjectId,
          channel: 'dingtalk_todo',
          category: 'approval_todo_create',
          title: params.subject,
          recipientUserId: uid,
          recipientExternalId: unionId,
          targetUrl: fullUrl,
          status: 'sent',
          payloadSummary: `taskId=${body.id}`,
        });
        created += 1;
      } else {
        const errMsg = body.message || `创建钉钉待办失败 (HTTP ${res.status})`;
        await recordImLog(database, {
          subjectId: params.subjectId,
          channel: 'dingtalk_todo',
          category: 'approval_todo_create',
          title: params.subject,
          recipientUserId: uid,
          recipientExternalId: unionId,
          status: 'failed',
          errorMessage: errMsg,
        });
        failed += 1;
      }
    } catch (err) {
      await recordImLog(database, {
        subjectId: params.subjectId,
        channel: 'dingtalk_todo',
        category: 'approval_todo_create',
        title: params.subject,
        recipientUserId: uid,
        recipientExternalId: unionId,
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      failed += 1;
    }
  }

  return { created, failed, skipped };
}

/**
 * Marks open DingTalk Todo tasks for `(domain, entityId)` as done or deletes them
 * automatically when the document is approved, rejected, returned, or withdrawn.
 */
export async function completeDingtalkTodoTasks(
  database: DatabaseManager,
  params: {
    domain: string;
    entityId: string;
    status: 'done' | 'cancelled';
    subjectId?: string | null;
  },
): Promise<{ closed: number; failed: number }> {
  const openTasks = await database
    .repository('dingtalkTodoTasks')
    .findMany({
      filter: {
        domain: params.domain,
        entityId: params.entityId,
        status: 'open',
      } as never,
      limit: 100,
    })
    .catch(() => [] as Row[]);
  if (openTasks.length === 0) return { closed: 0, failed: 0 };

  const cfg = await resolveDingtalkConfig(database);
  const tokenRes =
    cfg.enabled && cfg.appKey && cfg.appSecret
      ? await getDingtalkAccessToken(cfg)
      : ({ ok: false, error: '钉钉未配置' } as const);

  const now = new Date().toISOString();
  let closed = 0;
  let failed = 0;

  for (const task of openTasks) {
    const unionId = text(task.dingtalkUnionId);
    const taskId = text(task.dingtalkTaskId);
    if (!tokenRes.ok || !unionId || !taskId) {
      await database
        .repository('dingtalkTodoTasks')
        .updateOne({
          filter: { id: text(task.id) },
          values: { status: params.status, updatedAt: now } as never,
        })
        .catch(() => undefined);
      closed += 1;
      continue;
    }

    try {
      const endpoint = `https://api.dingtalk.com/v1.0/todo/users/${encodeURIComponent(unionId)}/tasks/${encodeURIComponent(taskId)}?operatorId=${encodeURIComponent(unionId)}`;
      const res = await fetch(endpoint, {
        method: params.status === 'cancelled' ? 'DELETE' : 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-acs-dingtalk-access-token': tokenRes.token,
        },
        ...(params.status === 'done'
          ? { body: JSON.stringify({ done: true }) }
          : {}),
      });
      if (res.ok || res.status === 404) {
        await database
          .repository('dingtalkTodoTasks')
          .updateOne({
            filter: { id: text(task.id) },
            values: { status: params.status, updatedAt: now } as never,
          })
          .catch(() => undefined);
        await recordImLog(database, {
          subjectId: params.subjectId,
          channel: 'dingtalk_todo',
          category: `approval_todo_${params.status}`,
          title: `自动销办 ${params.domain}:${params.entityId}`,
          recipientUserId: text(task.userId),
          recipientExternalId: unionId,
          status: 'sent',
          payloadSummary: `taskId=${taskId}`,
        });
        closed += 1;
      } else {
        failed += 1;
      }
    } catch {
      failed += 1;
    }
  }

  return { closed, failed };
}

/**
 * Sends an approval decision receipt via DingTalk Work Notice back to the
 * document initiator when approved, rejected, or returned for revision.
 */
export async function notifyInitiatorDecisionToDingtalk(
  database: DatabaseManager,
  params: {
    initiatorUserId: string;
    domainLabel: string;
    code: string;
    title: string;
    action: 'approved' | 'rejected' | 'returned';
    actorName: string;
    reason?: string;
    actionPath: string;
    subjectId?: string | null;
  },
): Promise<void> {
  if (!params.initiatorUserId) return;
  const verb =
    params.action === 'approved'
      ? '已审批通过'
      : params.action === 'rejected'
        ? '已被驳回'
        : '已被退回修改';
  const lines = [
    `### [${params.domainLabel}] ${params.code} ${verb}`,
    '',
    `- **单据摘要**：${params.title}`,
    `- **审批人**：${params.actorName}`,
    ...(params.reason ? [`- **审批意见**：${params.reason}`] : []),
  ];
  await sendDingtalkWorkNotice(database, {
    recipientUserIds: [params.initiatorUserId],
    title: `${params.domainLabel} ${params.code} ${verb}`,
    markdown: lines.join('\n'),
    actionPath: params.actionPath,
    category: `approval_receipt_${params.action}`,
    subjectId: params.subjectId,
  }).catch(() => undefined);
}

/**
 * Verifies DingTalk Interactive Card / Event webhook HMAC-SHA256 signature
 * using constant-time comparison.
 */
export function verifyDingtalkCallbackSignature(params: {
  timestamp: string;
  signature: string;
  appSecret: string;
  body?: string;
}): boolean {
  if (!params.timestamp || !params.signature || !params.appSecret) return false;
  const ts = Number(params.timestamp);
  if (Number.isFinite(ts)) {
    const deltaMs = Math.abs(Date.now() - (ts < 1e12 ? ts * 1000 : ts));
    if (deltaMs > 10 * 60 * 1000) return false;
  }
  const stringToSign = params.body
    ? `${params.timestamp}\n${params.body}`
    : `${params.timestamp}\n${params.appSecret}`;
  const expected = createHmac('sha256', params.appSecret)
    .update(stringToSign)
    .digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(params.signature);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
