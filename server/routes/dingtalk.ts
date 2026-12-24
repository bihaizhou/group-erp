import {
  authenticationToken,
  type AuthEnv,
} from '@nocobase/app-plugin-authentication';
import {
  authorizationToken,
  type AuthorizationEnv,
} from '@nocobase/app-plugin-authorization/server';
import type { Application } from '@nocobase/app-server/application';
import {
  ApiError,
  apiErrorHandler,
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  defineApiRoutes,
  describeRoute,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import { databaseManagerToken } from '@nocobase/db';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  buildDingtalkOAuthUrl,
  exchangeDingtalkJsapiAuthCode,
  exchangeDingtalkOAuthCode,
  getDingtalkJsapiSignature,
  maskSecret,
  pushApprovalReminderToDingtalk,
  resolveDingtalkConfig,
  syncContactsFromDingtalk,
  verifyDingtalkCallbackSignature,
} from '../providers/dingtalk-service.js';
import { recordSystemAudit } from '../providers/finance-governance.js';
import {
  dispatchImNotification,
  validateSafeWebhookUrl,
} from '../providers/im-webhook.js';
import { isSuperAdmin } from '../providers/super-admin.js';

type Env = AuthEnv & AuthorizationEnv;
type Row = Record<string, unknown>;

const errors = {
  ...apiErrorResponses,
  '400': apiErrorResponse(400),
  '403': apiErrorResponse(403),
  '404': apiErrorResponse(404),
};

const object = z.record(z.string(), z.unknown());

const text = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : typeof v === 'number' || typeof v === 'boolean'
      ? String(v)
      : '';

const configSaveBody = z.strictObject({
  enabled: z.boolean(),
  corpId: z.string().trim().max(128).default(''),
  agentId: z.string().trim().max(64).default(''),
  appKey: z.string().trim().max(128).default(''),
  appSecret: z.string().trim().max(256).optional(),
  webhookProvider: z.enum(['dingtalk', 'wecom']).default('dingtalk'),
  webhookUrl: z.string().trim().max(512).default(''),
  webhookSecret: z.string().trim().max(256).optional(),
  enableSso: z.boolean().default(false),
  enableTodoPush: z.boolean().default(false),
  enableWorkNotice: z.boolean().default(false),
  enableWebhookAlerts: z.boolean().default(true),
  appBaseUrl: z.string().trim().max(512).default(''),
});

const bindingSaveBody = z.strictObject({
  userId: z.string().trim().min(1).max(64),
  dingtalkUserId: z.string().trim().max(128).default(''),
  dingtalkUnionId: z.string().trim().max(128).default(''),
  dingtalkName: z.string().trim().max(128).default(''),
  mobile: z.string().trim().max(32).default(''),
});

const jsapiLoginBody = z.strictObject({
  authCode: z.string().trim().min(1).max(512),
});

const oauthCallbackQuery = z.object({
  authCode: z.string().trim().min(1).max(512).optional(),
  code: z.string().trim().min(1).max(512).optional(),
  state: z.string().trim().min(1).max(128).optional(),
});

const testWebhookBody = z.strictObject({
  message: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .default('秦望集团 ERP 钉钉告警通道连通性测试'),
});

const testWorkNoticeBody = z.strictObject({
  recipientUserId: z.string().trim().min(1).max(64).optional(),
  message: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .default('这是一条来自秦望集团 ERP 的钉钉工作通知连通性测试消息。'),
});

const pushApprovalBody = z.strictObject({
  recipientUserIds: z.array(z.string().trim().min(1).max(64)).min(1).max(20),
  title: z.string().trim().min(1).max(200),
  summary: z.string().trim().min(1).max(1000),
  actionPath: z.string().trim().min(1).max(300).default('/inbox?tab=approvals'),
  subjectId: z.string().uuid().nullable().optional(),
  companyName: z.string().trim().max(200).optional(),
});

const logsQuery = z.object({
  status: z.enum(['sent', 'failed', 'skipped']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

const userIdParam = z.object({ userId: z.string().trim().min(1).max(64) });
const jsapiSignatureQuery = z.object({
  url: z.string().trim().min(1).max(2000),
});

// Short-lived in-memory OAuth state tokens (10 min TTL)
const oauthStates = new Map<string, { expiresAt: number; returnTo: string }>();

function formatSignedSessionCookie(
  name: string,
  token: string,
  secret: string,
  attributes: {
    path?: string;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: string;
    maxAge?: number;
  },
): string {
  const sig = createHmac('sha256', secret).update(token).digest('base64');
  const encoded = encodeURIComponent(`${token}.${sig}`);
  const parts = [`${name}=${encoded}`];
  if (attributes.path) parts.push(`Path=${attributes.path}`);
  if (attributes.maxAge !== undefined)
    parts.push(`Max-Age=${attributes.maxAge}`);
  if (attributes.httpOnly !== false) parts.push('HttpOnly');
  if (attributes.secure) parts.push('Secure');
  const ss = attributes.sameSite ?? 'Lax';
  parts.push(
    `SameSite=${ss.charAt(0).toUpperCase()}${ss.slice(1).toLowerCase()}`,
  );
  return parts.join('; ');
}

export const dingtalkRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const database = app.container.resolve(databaseManagerToken);
    const auth = app.container.resolve(authenticationToken);
    const authz = app.container.resolve(authorizationToken);
    const basePath = (
      app.config.get<string>('app.publicBasePath') ?? ''
    ).replace(/\/+$/u, '');

    const canAdmin = async (
      c: Context<Env>,
      action: 'read' | 'assign',
    ): Promise<boolean> => {
      if (
        await isSuperAdmin(database, {
          type: 'user',
          id: String(c.get('auth')!.user.id),
        })
      ) {
        return true;
      }
      const decision = await c.get('authz').authorize({
        resource: { type: 'settings', id: 'authorization.permission-sets' },
        action,
      });
      return decision.effect === 'permit';
    };

    const resolveUserFromDingtalkIdentity = async (identity: {
      dingtalkUserId?: string;
      unionId?: string;
      mobile?: string;
      email?: string;
    }): Promise<Row | null> => {
      if (identity.dingtalkUserId) {
        const binding = (await database
          .repository('userDingtalkBindings')
          .findOne({ filter: { dingtalkUserId: identity.dingtalkUserId } })
          .catch(() => null)) as Row | null;
        if (binding?.userId) {
          const user = (await database
            .repository('user')
            .findOne({ filter: { id: text(binding.userId) } })
            .catch(() => null)) as Row | null;
          if (user && !user.banned) return user;
        }
      }
      if (identity.unionId) {
        const binding = (await database
          .repository('userDingtalkBindings')
          .findOne({ filter: { dingtalkUnionId: identity.unionId } })
          .catch(() => null)) as Row | null;
        if (binding?.userId) {
          const user = (await database
            .repository('user')
            .findOne({ filter: { id: text(binding.userId) } })
            .catch(() => null)) as Row | null;
          if (user && !user.banned) return user;
        }
      }
      if (identity.email) {
        const user = (await database
          .repository('user')
          .findOne({ filter: { email: identity.email.toLowerCase() } })
          .catch(() => null)) as Row | null;
        if (user && !user.banned) return user;
      }
      if (identity.mobile) {
        const binding = (await database
          .repository('userDingtalkBindings')
          .findOne({ filter: { mobile: identity.mobile } })
          .catch(() => null)) as Row | null;
        if (binding?.userId) {
          const user = (await database
            .repository('user')
            .findOne({ filter: { id: text(binding.userId) } })
            .catch(() => null)) as Row | null;
          if (user && !user.banned) return user;
        }
        const emp = (await database
          .repository('personnelEmployees')
          .findOne({ filter: { phone: identity.mobile } })
          .catch(() => null)) as Row | null;
        if (emp?.accountId) {
          const user = (await database
            .repository('user')
            .findOne({ filter: { id: text(emp.accountId) } })
            .catch(() => null)) as Row | null;
          if (user && !user.banned) return user;
        }
      }
      return null;
    };

    interface BetterAuthAdminContext {
      secret: string;
      sessionConfig: { expiresIn?: number };
      authCookies: {
        sessionToken: {
          name: string;
          attributes: {
            path?: string;
            httpOnly?: boolean;
            secure?: boolean;
            sameSite?: string | boolean;
          };
        };
      };
      internalAdapter: {
        createSession: (
          userId: string,
          dontRememberMe?: boolean,
          override?: { ipAddress?: string; userAgent?: string },
        ) => Promise<{ token: string }>;
      };
    }

    const issueBetterAuthSessionCookie = async (
      c: Context,
      userId: string,
    ): Promise<void> => {
      const baCtx =
        (await auth.administrationContext()) as unknown as BetterAuthAdminContext;
      const created = await baCtx.internalAdapter.createSession(userId, false, {
        ipAddress: c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? '',
        userAgent: c.req.header('user-agent') ?? 'DingTalk-SSO',
      });
      const cookieDef = baCtx.authCookies.sessionToken;
      const maxAge = baCtx.sessionConfig.expiresIn;
      const cookieHeader = formatSignedSessionCookie(
        cookieDef.name,
        created.token,
        baCtx.secret,
        {
          path: cookieDef.attributes.path || basePath || '/',
          httpOnly: cookieDef.attributes.httpOnly,
          secure: cookieDef.attributes.secure,
          sameSite: String(cookieDef.attributes.sameSite ?? 'Lax'),
          maxAge,
        },
      );
      c.header('Set-Cookie', cookieHeader, { append: true });
    };

    const router = new Hono<Env>();
    router.onError((error, c) => apiErrorHandler(error, c));

    // Public (guest-accessible) DingTalk capability discovery for Login & JSAPI免登
    router.get(
      '/public-config',
      describeRoute({
        operationId: 'getDingtalkPublicConfig',
        summary:
          'Read non-sensitive DingTalk SSO availability for sign-in page',
        tags: ['DingTalk'],
        responses: { '200': dataResponse(object) },
      }),
      async (c) => {
        const cfg = await resolveDingtalkConfig(database);
        return c.json({
          data: {
            enabled: cfg.enabled,
            enableSso: cfg.enabled && cfg.enableSso,
            corpId: cfg.enabled && cfg.enableSso ? cfg.corpId : '',
            oauthReady: Boolean(
              cfg.enabled && cfg.enableSso && cfg.appKey && cfg.appSecret,
            ),
            jsapiReady: Boolean(
              cfg.enabled &&
              cfg.enableSso &&
              cfg.corpId &&
              cfg.appKey &&
              cfg.appSecret,
            ),
          },
        });
      },
    );

    // Public: DingTalk OAuth2 web scan/SSO redirect entry
    router.get(
      '/oauth/authorize',
      describeRoute({
        operationId: 'startDingtalkOAuth',
        summary: 'Redirect browser to DingTalk OAuth2 login page',
        tags: ['DingTalk'],
        responses: {
          '302': { description: 'Redirect to DingTalk OAuth2' },
          ...errors,
        },
      }),
      async (c) => {
        const cfg = await resolveDingtalkConfig(database);
        if (!cfg.enabled || !cfg.enableSso || !cfg.appKey || !cfg.appSecret) {
          throw new ApiError({
            status: 'FAILED_PRECONDITION',
            domain: 'dingtalk',
            reason: 'DINGTALK_SSO_NOT_CONFIGURED',
            message: '钉钉单点登录尚未启用或未配置 AppKey/AppSecret。',
          });
        }
        const state = randomBytes(16).toString('hex');
        const returnTo = c.req.query('returnTo') || '/';
        const safeReturn =
          returnTo.startsWith('/') && !returnTo.startsWith('//')
            ? returnTo
            : '/';
        const nowMs = Date.now();
        for (const [k, v] of oauthStates) {
          if (v.expiresAt <= nowMs) oauthStates.delete(k);
        }
        if (oauthStates.size >= 1000) {
          const oldest = oauthStates.keys().next().value;
          if (oldest) oauthStates.delete(oldest);
        }
        oauthStates.set(state, {
          expiresAt: nowMs + 10 * 60_000,
          returnTo: safeReturn,
        });
        const origin =
          cfg.appBaseUrl.replace(/\/+$/u, '') || new URL(c.req.url).origin;
        const originWithBase =
          basePath && !origin.endsWith(basePath)
            ? `${origin}${basePath}`
            : origin;
        const redirectUri = `${originWithBase}/api/dingtalk/oauth/callback`;
        const target = buildDingtalkOAuthUrl({
          appKey: cfg.appKey,
          redirectUri,
          state,
        });
        return c.redirect(target, 302);
      },
    );

    // Public: DingTalk OAuth2 callback
    router.get(
      '/oauth/callback',
      describeRoute({
        operationId: 'completeDingtalkOAuth',
        summary: 'Complete DingTalk OAuth2 callback and issue ERP session',
        tags: ['DingTalk'],
        responses: {
          '302': { description: 'Redirect back to ERP' },
          ...errors,
        },
      }),
      apiValidator('query', oauthCallbackQuery),
      async (c) => {
        const { authCode, code, state } = c.req.valid('query');
        const effectiveCode = authCode || code;
        const loginUrl = `${basePath}/login`;
        if (!effectiveCode || !state) {
          return c.redirect(`${loginUrl}?dingtalkError=missing_code`, 302);
        }
        const saved = oauthStates.get(state);
        oauthStates.delete(state);
        if (!saved || saved.expiresAt < Date.now()) {
          return c.redirect(`${loginUrl}?dingtalkError=invalid_state`, 302);
        }
        const cfg = await resolveDingtalkConfig(database);
        const exchanged = await exchangeDingtalkOAuthCode(cfg, effectiveCode);
        if (!exchanged.ok) {
          return c.redirect(`${loginUrl}?dingtalkError=exchange_failed`, 302);
        }
        const user = await resolveUserFromDingtalkIdentity({
          unionId: exchanged.unionId,
          mobile: exchanged.mobile,
          email: exchanged.email,
        });
        if (!user) {
          return c.redirect(`${loginUrl}?dingtalkError=unbound_account`, 302);
        }
        // Auto-save/enrich unionId & mobile on successful OAuth sign-in
        try {
          const uid = text(user.id);
          const now = new Date().toISOString();
          const existing = (await database
            .repository('userDingtalkBindings')
            .findOne({ filter: { userId: uid } })
            .catch(() => null)) as Row | null;
          if (existing) {
            await database.repository('userDingtalkBindings').updateOne({
              filter: { id: text(existing.id) },
              values: {
                dingtalkUnionId:
                  exchanged.unionId || text(existing.dingtalkUnionId) || null,
                dingtalkName:
                  exchanged.nick || text(existing.dingtalkName) || null,
                mobile: exchanged.mobile || text(existing.mobile) || null,
                updatedAt: now,
              } as never,
            });
          } else {
            await database.repository('userDingtalkBindings').createOne({
              values: {
                id: randomUUID(),
                userId: uid,
                dingtalkUserId: null,
                dingtalkUnionId: exchanged.unionId || null,
                dingtalkName: exchanged.nick || text(user.name) || null,
                mobile: exchanged.mobile || null,
                boundBy: 'dingtalk_oauth',
                createdAt: now,
                updatedAt: now,
              } as never,
            });
          }
        } catch {
          // Non-blocking enrichment
        }
        await issueBetterAuthSessionCookie(c, text(user.id));
        return c.redirect(`${basePath}${saved.returnTo}`, 302);
      },
    );

    // Public: DingTalk Workbench JSAPI 免登 (requestAuthCode -> ERP session)
    router.post(
      '/jsapi-login',
      describeRoute({
        operationId: 'dingtalkJsapiLogin',
        summary:
          'Exchange DingTalk JSAPI authCode for an authenticated ERP session',
        tags: ['DingTalk'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', jsapiLoginBody),
      async (c) => {
        const cfg = await resolveDingtalkConfig(database);
        if (!cfg.enabled || !cfg.enableSso) {
          throw new ApiError({
            status: 'FAILED_PRECONDITION',
            domain: 'dingtalk',
            reason: 'DINGTALK_SSO_DISABLED',
            message: '钉钉免登尚未在系统设置中启用。',
          });
        }
        const { authCode } = c.req.valid('json');
        const exchanged = await exchangeDingtalkJsapiAuthCode(cfg, authCode);
        if (!exchanged.ok) {
          throw new ApiError({
            status: 'UNAUTHENTICATED',
            domain: 'dingtalk',
            reason: 'DINGTALK_AUTH_FAILED',
            message: exchanged.error,
          });
        }
        const user = await resolveUserFromDingtalkIdentity({
          dingtalkUserId: exchanged.dingtalkUserId,
          unionId: exchanged.unionId,
          mobile: exchanged.mobile,
        });
        if (!user) {
          throw new ApiError({
            status: 'NOT_FOUND',
            domain: 'dingtalk',
            reason: 'DINGTALK_USER_UNBOUND',
            message: `钉钉账号 (${exchanged.name || exchanged.dingtalkUserId}) 尚未绑定到 ERP 员工账号，请联系系统管理员在「钉钉集成」中完成绑定。`,
          });
        }
        // Auto-save/enrich dingtalkUserId & unionId on successful JSAPI login
        try {
          const uid = text(user.id);
          const now = new Date().toISOString();
          const existing = (await database
            .repository('userDingtalkBindings')
            .findOne({ filter: { userId: uid } })
            .catch(() => null)) as Row | null;
          if (existing) {
            await database.repository('userDingtalkBindings').updateOne({
              filter: { id: text(existing.id) },
              values: {
                dingtalkUserId:
                  exchanged.dingtalkUserId ||
                  text(existing.dingtalkUserId) ||
                  null,
                dingtalkUnionId:
                  exchanged.unionId || text(existing.dingtalkUnionId) || null,
                dingtalkName:
                  exchanged.name || text(existing.dingtalkName) || null,
                updatedAt: now,
              } as never,
            });
          } else {
            await database.repository('userDingtalkBindings').createOne({
              values: {
                id: randomUUID(),
                userId: uid,
                dingtalkUserId: exchanged.dingtalkUserId || null,
                dingtalkUnionId: exchanged.unionId || null,
                dingtalkName: exchanged.name || text(user.name) || null,
                mobile: exchanged.mobile || null,
                boundBy: 'dingtalk_jsapi',
                createdAt: now,
                updatedAt: now,
              } as never,
            });
          }
        } catch {
          // Non-blocking enrichment
        }
        await issueBetterAuthSessionCookie(c, text(user.id));
        return c.json({
          data: {
            userId: text(user.id),
            name: text(user.name),
            email: text(user.email),
          },
        });
      },
    );

    // Protected admin & integration endpoints
    for (const p of [
      '/config',
      '/bindings',
      '/bindings/*',
      '/sync-contacts',
      '/jsapi-signature',
      '/test-webhook',
      '/test-work-notice',
      '/push-approval',
      '/logs',
    ]) {
      router.use(p, auth.required(), authz.middleware());
    }

    // Signed webhook: DingTalk Interactive Card action callback (ready for chat-inline approve/reject)
    router.post(
      '/card-callback',
      describeRoute({
        operationId: 'dingtalkInteractiveCardCallback',
        summary:
          'Verify DingTalk signed interactive card callback for inline approval feedback',
        tags: ['DingTalk'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        const cfg = await resolveDingtalkConfig(database);
        const rawBody = await c.req.text();
        const timestamp =
          c.req.header('x-dingtalk-timestamp') ??
          c.req.header('timestamp') ??
          '';
        const signature =
          c.req.header('x-dingtalk-signature') ?? c.req.header('sign') ?? '';
        if (
          !cfg.enabled ||
          !cfg.appSecret ||
          !verifyDingtalkCallbackSignature({
            timestamp,
            signature,
            appSecret: cfg.appSecret,
            body: rawBody,
          })
        ) {
          throw new ApiError({
            status: 'UNAUTHENTICATED',
            domain: 'dingtalk',
            reason: 'INVALID_DINGTALK_SIGNATURE',
            message: '钉钉回调签名校验失败。',
          });
        }
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(rawBody) as Record<string, unknown>;
        } catch {
          parsed = {};
        }
        return c.json({
          data: {
            received: true,
            outTrackId: text(parsed.outTrackId),
          },
        });
      },
    );

    router.get(
      '/jsapi-signature',
      describeRoute({
        operationId: 'getDingtalkJsapiSignature',
        summary: 'Return SHA-1 signature payload for DingTalk dd.config()',
        tags: ['DingTalk'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', jsapiSignatureQuery),
      async (c) => {
        const { url } = c.req.valid('query');
        const sig = await getDingtalkJsapiSignature(database, url);
        if (!sig.ok) {
          throw new ApiError({
            status: 'FAILED_PRECONDITION',
            domain: 'dingtalk',
            reason: 'DINGTALK_JSAPI_UNAVAILABLE',
            message: sig.error,
          });
        }
        return c.json({ data: sig });
      },
    );

    router.post(
      '/sync-contacts',
      describeRoute({
        operationId: 'syncDingtalkContacts',
        summary:
          'Auto-match active ERP employees to DingTalk userId & unionId by mobile number',
        tags: ['DingTalk'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        if (!(await canAdmin(c, 'assign'))) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'dingtalk',
            reason: 'FORBIDDEN',
            message: '缺少同步钉钉通讯录的权限。',
          });
        }
        const actorUser = c.get('auth')!.user;
        const result = await syncContactsFromDingtalk(
          database,
          String(actorUser.id),
          text(actorUser.name) || text(actorUser.email),
        );
        return c.json({ data: result });
      },
    );

    router.get(
      '/config',
      describeRoute({
        operationId: 'getDingtalkConfig',
        summary: 'Read masked DingTalk & IM integration settings',
        tags: ['DingTalk'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        if (!(await canAdmin(c, 'read'))) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'dingtalk',
            reason: 'FORBIDDEN',
            message: '缺少钉钉集成配置查看权限。',
          });
        }
        const cfg = await resolveDingtalkConfig(database);
        return c.json({
          data: {
            enabled: cfg.enabled,
            corpId: cfg.corpId,
            agentId: cfg.agentId,
            appKey: cfg.appKey,
            hasAppSecret: Boolean(cfg.appSecret),
            appSecretMasked: maskSecret(cfg.appSecret),
            webhookProvider: cfg.webhookProvider,
            webhookUrl: cfg.webhookUrl,
            hasWebhookSecret: Boolean(cfg.webhookSecret),
            webhookSecretMasked: maskSecret(cfg.webhookSecret),
            enableSso: cfg.enableSso,
            enableTodoPush: cfg.enableTodoPush,
            enableWorkNotice: cfg.enableWorkNotice,
            enableWebhookAlerts: cfg.enableWebhookAlerts,
            appBaseUrl: cfg.appBaseUrl,
            source: cfg.source,
          },
        });
      },
    );

    router.put(
      '/config',
      describeRoute({
        operationId: 'saveDingtalkConfig',
        summary:
          'Save DingTalk SSO, Work Notice, Todo, and Webhook integration settings',
        tags: ['DingTalk'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', configSaveBody),
      async (c) => {
        if (!(await canAdmin(c, 'assign'))) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'dingtalk',
            reason: 'FORBIDDEN',
            message: '缺少钉钉集成配置保存权限。',
          });
        }
        const input = c.req.valid('json');
        if (input.webhookUrl) {
          const safe = validateSafeWebhookUrl(
            input.webhookUrl,
            input.webhookProvider,
          );
          if (!safe.ok) {
            throw new ApiError({
              status: 'INVALID_ARGUMENT',
              domain: 'dingtalk',
              reason: 'UNSAFE_WEBHOOK_URL',
              message: safe.error,
            });
          }
        }
        const user = c.get('auth')!.user;
        const now = new Date().toISOString();
        const existing = (await database
          .repository('orgDingtalkConfigs')
          .findOne({ filter: { scopeKey: 'global' } })
          .catch(() => null)) as Row | null;

        const nextAppSecret =
          input.appSecret !== undefined && input.appSecret !== ''
            ? input.appSecret
            : existing
              ? text(existing.appSecret)
              : '';
        const nextWebhookSecret =
          input.webhookSecret !== undefined && input.webhookSecret !== ''
            ? input.webhookSecret
            : existing
              ? text(existing.webhookSecret)
              : '';

        const values = {
          scopeKey: 'global',
          enabled: input.enabled,
          corpId: input.corpId || null,
          agentId: input.agentId || null,
          appKey: input.appKey || null,
          appSecret: nextAppSecret || null,
          webhookProvider: input.webhookProvider,
          webhookUrl: input.webhookUrl || null,
          webhookSecret: nextWebhookSecret || null,
          enableSso: input.enableSso,
          enableTodoPush: input.enableTodoPush,
          enableWorkNotice: input.enableWorkNotice,
          enableWebhookAlerts: input.enableWebhookAlerts,
          appBaseUrl: input.appBaseUrl || null,
          updatedBy: String(user.id),
          updatedAt: now,
        };

        if (existing) {
          await database.repository('orgDingtalkConfigs').updateOne({
            filter: { id: text(existing.id) },
            values: values as never,
          });
        } else {
          await database.repository('orgDingtalkConfigs').createOne({
            values: {
              id: randomUUID(),
              ...values,
              createdAt: now,
            } as never,
          });
        }

        await recordSystemAudit(database, {
          module: 'dingtalk',
          entityType: 'orgDingtalkConfig',
          entityId: 'global',
          action: 'update',
          actorId: String(user.id),
          actorName: text(user.name) || text(user.email),
          summary: `更新钉钉集成配置（总开关：${input.enabled ? '开' : '关'}，免登：${input.enableSso ? '开' : '关'}，工作通知：${input.enableWorkNotice ? '开' : '关'}）`,
        });

        const cfg = await resolveDingtalkConfig(database);
        return c.json({
          data: {
            enabled: cfg.enabled,
            corpId: cfg.corpId,
            agentId: cfg.agentId,
            appKey: cfg.appKey,
            hasAppSecret: Boolean(cfg.appSecret),
            appSecretMasked: maskSecret(cfg.appSecret),
            webhookProvider: cfg.webhookProvider,
            webhookUrl: cfg.webhookUrl,
            hasWebhookSecret: Boolean(cfg.webhookSecret),
            webhookSecretMasked: maskSecret(cfg.webhookSecret),
            enableSso: cfg.enableSso,
            enableTodoPush: cfg.enableTodoPush,
            enableWorkNotice: cfg.enableWorkNotice,
            enableWebhookAlerts: cfg.enableWebhookAlerts,
            appBaseUrl: cfg.appBaseUrl,
            source: cfg.source,
          },
        });
      },
    );

    router.get(
      '/bindings',
      describeRoute({
        operationId: 'listDingtalkBindings',
        summary: 'List ERP users and their DingTalk account bindings',
        tags: ['DingTalk'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      async (c) => {
        if (!(await canAdmin(c, 'read'))) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'dingtalk',
            reason: 'FORBIDDEN',
            message: '缺少查看钉钉账号映射的权限。',
          });
        }
        const [users, bindings, employees] = await Promise.all([
          database
            .repository('user')
            .findMany({ limit: 500 })
            .catch(() => []) as Promise<unknown> as Promise<Row[]>,
          database
            .repository('userDingtalkBindings')
            .findMany({ limit: 500 })
            .catch(() => []) as Promise<unknown> as Promise<Row[]>,
          database
            .repository('personnelEmployees')
            .findMany({ limit: 500 })
            .catch(() => []) as Promise<unknown> as Promise<Row[]>,
        ]);
        const bindMap = new Map(bindings.map((b) => [text(b.userId), b]));
        const empMap = new Map(
          employees
            .filter((e) => text(e.accountId))
            .map((e) => [text(e.accountId), e]),
        );

        const items = users
          .filter((u) => !u.banned)
          .map((u) => {
            const uid = text(u.id);
            const b = bindMap.get(uid);
            const emp = empMap.get(uid);
            return {
              userId: uid,
              name: text(u.name) || text(u.username) || text(u.email),
              email: text(u.email),
              employeeCode: emp ? text(emp.code) : '',
              employeePhone: emp ? text(emp.phone) : '',
              dingtalkUserId: b ? text(b.dingtalkUserId) : '',
              dingtalkUnionId: b ? text(b.dingtalkUnionId) : '',
              dingtalkName: b ? text(b.dingtalkName) : '',
              mobile: b ? text(b.mobile) : emp ? text(emp.phone) : '',
              bound: Boolean(b?.dingtalkUserId || b?.dingtalkUnionId),
            };
          });
        return c.json({ data: { items } });
      },
    );

    router.post(
      '/bindings',
      describeRoute({
        operationId: 'upsertDingtalkBinding',
        summary: 'Bind an ERP user to a DingTalk userId / unionId / mobile',
        tags: ['DingTalk'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', bindingSaveBody),
      async (c) => {
        if (!(await canAdmin(c, 'assign'))) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'dingtalk',
            reason: 'FORBIDDEN',
            message: '缺少维护钉钉账号绑定的权限。',
          });
        }
        const input = c.req.valid('json');
        const actorUser = c.get('auth')!.user;
        const now = new Date().toISOString();
        const existing = (await database
          .repository('userDingtalkBindings')
          .findOne({ filter: { userId: input.userId } })
          .catch(() => null)) as Row | null;

        const values = {
          userId: input.userId,
          dingtalkUserId: input.dingtalkUserId || null,
          dingtalkUnionId: input.dingtalkUnionId || null,
          dingtalkName: input.dingtalkName || null,
          mobile: input.mobile || null,
          boundBy: String(actorUser.id),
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
        await recordSystemAudit(database, {
          module: 'dingtalk',
          entityType: 'userDingtalkBinding',
          entityId: input.userId,
          action: existing ? 'update' : 'create',
          actorId: String(actorUser.id),
          actorName: text(actorUser.name) || text(actorUser.email),
          summary: `绑定用户 ${input.userId} 至钉钉 ${input.dingtalkUserId || input.mobile}`,
        });
        return c.json({ data: values });
      },
    );

    router.delete(
      '/bindings/:userId',
      describeRoute({
        operationId: 'deleteDingtalkBinding',
        summary: 'Unbind a DingTalk identity from an ERP user',
        tags: ['DingTalk'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('param', userIdParam),
      async (c) => {
        if (!(await canAdmin(c, 'assign'))) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'dingtalk',
            reason: 'FORBIDDEN',
            message: '缺少解除钉钉账号绑定的权限。',
          });
        }
        const { userId } = c.req.valid('param');
        const actorUser = c.get('auth')!.user;
        await database
          .repository('userDingtalkBindings')
          .deleteMany({ filter: { userId } as never });
        await recordSystemAudit(database, {
          module: 'dingtalk',
          entityType: 'userDingtalkBinding',
          entityId: userId,
          action: 'delete',
          actorId: String(actorUser.id),
          actorName: text(actorUser.name) || text(actorUser.email),
          summary: `解除用户 ${userId} 的钉钉绑定`,
        });
        return c.json({ data: { unbound: true } });
      },
    );

    router.post(
      '/test-webhook',
      describeRoute({
        operationId: 'testDingtalkWebhook',
        summary:
          'Send a safe test alert to the configured DingTalk/WeCom webhook',
        tags: ['DingTalk'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', testWebhookBody),
      async (c) => {
        if (!(await canAdmin(c, 'assign'))) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'dingtalk',
            reason: 'FORBIDDEN',
            message: '缺少测试告警通道的权限。',
          });
        }
        const { message } = c.req.valid('json');
        const user = c.get('auth')!.user;
        const result = await dispatchImNotification(
          {
            title: '钉钉 / 企微告警通道连通性测试',
            severity: 'info',
            category: 'system_test',
            actorName: text(user.name) || text(user.email),
            summary: message,
          },
          undefined,
          database,
        );
        return c.json({ data: result });
      },
    );

    router.post(
      '/test-work-notice',
      describeRoute({
        operationId: 'testDingtalkWorkNotice',
        summary: 'Send a test personal DingTalk Work Notice card',
        tags: ['DingTalk'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', testWorkNoticeBody),
      async (c) => {
        if (!(await canAdmin(c, 'assign'))) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'dingtalk',
            reason: 'FORBIDDEN',
            message: '缺少测试钉钉工作通知的权限。',
          });
        }
        const input = c.req.valid('json');
        const user = c.get('auth')!.user;
        const recipient = input.recipientUserId || String(user.id);
        const result = await pushApprovalReminderToDingtalk(database, {
          recipientUserIds: [recipient],
          title: '秦望 ERP 钉钉工作通知测试',
          summary: input.message,
          actionPath: '/inbox?tab=approvals',
          fallbackWebhook: false,
        });
        return c.json({ data: result });
      },
    );

    router.post(
      '/push-approval',
      describeRoute({
        operationId: 'pushApprovalToDingtalk',
        summary:
          'Send an approval reminder notification to approvers via DingTalk',
        tags: ['DingTalk'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('json', pushApprovalBody),
      async (c) => {
        if (!(await canAdmin(c, 'assign'))) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'dingtalk',
            reason: 'FORBIDDEN',
            message: '缺少手动推送钉钉审批提醒的权限。',
          });
        }
        const input = c.req.valid('json');
        const safeActionPath =
          input.actionPath.startsWith('/') && !input.actionPath.startsWith('//')
            ? input.actionPath
            : '/inbox?tab=approvals';
        const selfUserId = String(c.get('auth')!.user.id);
        const recipientUserIds = [
          ...new Set(
            input.recipientUserIds.map((uid) =>
              uid === 'self' ? selfUserId : uid,
            ),
          ),
        ];
        const result = await pushApprovalReminderToDingtalk(database, {
          ...input,
          actionPath: safeActionPath,
          recipientUserIds,
          fallbackWebhook: true,
        });
        return c.json({ data: result });
      },
    );

    router.get(
      '/logs',
      describeRoute({
        operationId: 'listImNotificationLogs',
        summary: 'List DingTalk / WeCom notification delivery history logs',
        tags: ['DingTalk'],
        responses: { '200': dataResponse(object), ...errors },
      }),
      apiValidator('query', logsQuery),
      async (c) => {
        if (!(await canAdmin(c, 'read'))) {
          throw new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'dingtalk',
            reason: 'FORBIDDEN',
            message: '缺少查看消息推送日志的权限。',
          });
        }
        const { status, page, pageSize } = c.req.valid('query');
        const filter: Record<string, unknown> = {};
        if (status) filter.status = status;
        const offset = (page - 1) * pageSize;
        const [items, total] = await Promise.all([
          database
            .repository('imNotificationLogs')
            .findMany({
              ...(Object.keys(filter).length > 0
                ? { filter: filter as never }
                : {}),
              sort: (s) => [s.field('createdAt').desc()],
              limit: pageSize,
              offset,
            })
            .catch(() => []) as Promise<unknown> as Promise<Row[]>,
          database
            .repository('imNotificationLogs')
            .count(
              Object.keys(filter).length > 0
                ? { filter: filter as never }
                : undefined,
            )
            .catch(() => 0),
        ]);
        return c.json({
          data: { items, total: Number(total ?? 0), page, pageSize },
        });
      },
    );

    const root = new Hono();
    root.route('/dingtalk', router as never);
    return root;
  });
