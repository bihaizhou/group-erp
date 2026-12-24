import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Application } from '@nocobase/app-server/application';
import {
  authenticationToken,
  type AuthEnv,
} from '@nocobase/app-plugin-authentication';
import {
  authorizationToken,
  type AuthorizationEnv,
} from '@nocobase/app-plugin-authorization/server';
import { databaseManagerToken } from '@nocobase/db';
import {
  ApiError,
  apiValidator,
  dataResponse,
  defineApiRoutes,
  describeRoute,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import { Hono, type Context } from 'hono';
import {
  canonicalPageKey,
  effectivePageFieldVisibility,
  pageFieldVisibilityConfig,
  pageKeyVariants,
  rebuildFieldPoliciesFromPages,
} from '../providers/page-field-visibility.js';
import { recordSystemAudit } from '../providers/finance-governance.js';

type Env = AuthEnv & AuthorizationEnv;

const field = z.object({
  resource: z.string().min(1).max(160),
  field: z.string().min(1).max(160),
  visible: z.boolean(),
  writable: z.boolean().optional(),
});

const query = z.object({
  permissionSetKey: z.string().min(1).max(120),
  pageKey: z.string().min(1).max(200),
  fallbackPageKey: z.string().min(1).max(200).optional(),
});

const effectiveQuery = z.object({
  pageKey: z.string().min(1).max(200),
  fallbackPageKey: z.string().min(1).max(200).optional(),
});

const pagesQuery = z.object({
  permissionSetKey: z.string().min(1).max(120),
});

const pagesResponse = z.object({
  pages: z.array(
    z.object({ pageKey: z.string().min(1).max(200), configured: z.boolean() }),
  ),
});

const saveBody = z.object({
  permissionSetKey: z.string().min(1).max(120),
  pageKey: z.string().min(1).max(200),
  fallbackPageKey: z.string().min(1).max(200).optional(),
  mode: z.enum(['inherit', 'override']).optional(),
  fields: z.array(field).max(500),
});

const response = z.object({
  mode: z.enum(['independent', 'inherit', 'override']),
  configured: z.boolean(),
  inheritedFrom: z.string().optional(),
  fields: z.array(field.extend({ writable: z.boolean() })),
});

const effectiveResponse = z.object({
  configured: z.boolean(),
  visible: z.array(z.string()),
  writable: z.array(z.string()),
  fields: z.array(field.extend({ writable: z.boolean() })),
});

const denied = () =>
  new ApiError({
    status: 'PERMISSION_DENIED',
    domain: 'authorization',
    reason: 'PERMISSION_DENIED',
    message: 'Permission set access denied',
  });

export const pageFieldVisibilityRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const auth = app.container.resolve(authenticationToken);
    const authz = app.container.resolve(authorizationToken);
    const db = app.container.resolve(databaseManagerToken);
    const router = new Hono<Env>();
    router.use('*', auth.required(), authz.middleware());

    const check = async (c: Context<Env>, action: 'read' | 'update') => {
      const decision = await c.get('authz').authorize({
        resource: { type: 'settings', id: 'authorization.permission-sets' },
        action,
      });
      if (decision.effect !== 'permit') throw denied();
    };

    router.get(
      '/effective',
      describeRoute({
        tags: ['Authorization'],
        summary: 'Read page field visibility for the signed-in account',
        operationId: 'getEffectivePageFieldVisibility',
        responses: { '200': dataResponse(effectiveResponse) },
      }),
      apiValidator('query', effectiveQuery),
      async (c) => {
        const user = c.get('auth')!.user;
        const { pageKey, fallbackPageKey } = c.req.valid('query');
        return c.json({
          data: await effectivePageFieldVisibility(
            db,
            { type: 'user', id: user.id },
            pageKey,
            fallbackPageKey ? canonicalPageKey(fallbackPageKey) : undefined,
          ),
        });
      },
    );

    router.get(
      '/pages',
      describeRoute({
        tags: ['Authorization'],
        summary: 'List which pages of one permission set have field settings',
        operationId: 'listPageFieldVisibilityPages',
        responses: { '200': dataResponse(pagesResponse) },
      }),
      apiValidator('query', pagesQuery),
      async (c) => {
        await check(c, 'read');
        const { permissionSetKey } = c.req.valid('query');
        const rows = await db.repository('appPageFieldVisibilities').findMany({
          filter: (filter) =>
            filter.string('permissionSetKey').eq(permissionSetKey),
          limit: 5000,
        });
        return c.json({
          data: {
            pages: [
              ...new Set(
                rows.map((row) => canonicalPageKey(row.pageKey as string)),
              ),
            ].map((pageKey) => ({ pageKey, configured: true })),
          },
        });
      },
    );

    router.get(
      '/',
      describeRoute({
        tags: ['Authorization'],
        summary: 'Read page field visibility of one permission set',
        operationId: 'getPageFieldVisibility',
        responses: { '200': dataResponse(response) },
      }),
      apiValidator('query', query),
      async (c) => {
        await check(c, 'read');
        const { permissionSetKey, pageKey, fallbackPageKey } =
          c.req.valid('query');
        return c.json({
          data: await pageFieldVisibilityConfig(
            db,
            permissionSetKey,
            canonicalPageKey(pageKey),
            fallbackPageKey ? canonicalPageKey(fallbackPageKey) : undefined,
          ),
        });
      },
    );

    router.put(
      '/',
      describeRoute({
        tags: ['Authorization'],
        summary: 'Replace page field visibility of one permission set',
        operationId: 'savePageFieldVisibility',
        responses: { '200': dataResponse(response) },
      }),
      apiValidator('json', saveBody),
      async (c) => {
        await check(c, 'update');
        const {
          permissionSetKey,
          pageKey: rawPageKey,
          fallbackPageKey,
          mode,
          fields,
        } = c.req.valid('json');
        const pageKey = canonicalPageKey(rawPageKey);
        const set = await db
          .repository('authorizationPermissionSets')
          .findOne({ filter: { key: permissionSetKey } });
        if (!set) throw denied();
        const userId = c.get('auth')!.user.id;
        // Deduplicate (resource, field) entries and normalize writable=false when hidden.
        const deduped = new Map<
          string,
          {
            resource: string;
            field: string;
            visible: boolean;
            writable: boolean;
          }
        >();
        for (const item of fields) {
          if (item.resource === '$default') continue;
          const visible = item.visible;
          deduped.set(`${item.resource}.${item.field}`, {
            resource: item.resource,
            field: item.field,
            visible,
            writable: visible && (item.writable ?? true),
          });
        }
        await db.transaction(async (connection) => {
          for (const variant of pageKeyVariants(pageKey)) {
            await connection.repository('appPageFieldVisibilities').deleteMany({
              filter: { permissionSetKey, pageKey: variant },
            });
          }
          if (mode !== 'inherit') {
            const now = new Date();
            for (const item of deduped.values()) {
              await connection
                .repository('appPageFieldVisibilities')
                .createOne({
                  values: {
                    id: randomUUID(),
                    permissionSetKey,
                    pageKey,
                    resource: item.resource,
                    field: item.field,
                    visible: item.visible,
                    writable: item.writable,
                    version: 1,
                    createdBy: userId,
                    updatedBy: userId,
                    createdAt: now,
                    updatedAt: now,
                  },
                });
            }
          }
          await rebuildFieldPoliciesFromPages(
            connection,
            permissionSetKey,
            userId,
          );
        });
        const actor = c.get('auth')!.user;
        await recordSystemAudit(db, {
          module: 'permissions',
          entityType: 'pageFieldVisibility',
          entityId: `${permissionSetKey}:${pageKey}`,
          action: 'update',
          actorId: String(actor.id),
          actorName:
            (typeof actor.name === 'string' && actor.name) ||
            (typeof actor.email === 'string' ? actor.email : null),
          summary: `更新权限集 ${permissionSetKey} 在页面 ${pageKey} 的字段可见性（模式：${mode ?? 'override'}，配置项 ${deduped.size} 个）`,
        });
        return c.json({
          data: await pageFieldVisibilityConfig(
            db,
            permissionSetKey,
            pageKey,
            fallbackPageKey ? canonicalPageKey(fallbackPageKey) : undefined,
          ),
        });
      },
    );

    const root = new Hono();
    root.route('/page-field-visibility', router);
    return root;
  });
