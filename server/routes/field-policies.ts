import { createHash, randomUUID } from 'node:crypto';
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
import { fieldPoliciesFor } from '../providers/field-access.js';
import { fieldCatalog } from '../providers/field-catalog.js';
import { recordSystemAudit } from '../providers/finance-governance.js';

type Env = AuthEnv & AuthorizationEnv;

const access = z.enum(['hidden', 'visible', 'write']);

const asText = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const response = z.object({
  policies: z.array(
    z.object({
      resource: z.string(),
      field: z.string(),
      access,
    }),
  ),
});

const listResponse = response.extend({ legacyDefault: z.boolean() });

const catalogResponse = z.object({
  resources: z.array(
    z.object({
      resource: z.string(),
      titleKey: z.string(),
      descriptionKey: z.string(),
      fields: z.array(
        z.object({
          field: z.string(),
          titleKey: z.string().optional(),
          label: z.string(),
          writable: z.boolean(),
        }),
      ),
    }),
  ),
});

const listQuery = z.object({ permissionSetKey: z.string().min(1).max(120) });

const saveBody = z.object({
  permissionSetKey: z.string().min(1).max(120),
  requestKey: z.string().min(1).max(98),
  policies: z
    .array(
      z.object({
        resource: z
          .string()
          .min(1)
          .max(120)
          .refine((value) => value !== '$default', 'Reserved resource name'),
        field: z.string().min(1).max(120),
        access,
      }),
    )
    .max(500),
});

const denied = () =>
  new ApiError({
    status: 'PERMISSION_DENIED',
    domain: 'authorization',
    reason: 'PERMISSION_DENIED',
    message: 'Permission set access denied',
  });

const keyReused = () =>
  new ApiError({
    status: 'ABORTED',
    domain: 'authorization',
    reason: 'FIELD_POLICY_REQUEST_KEY_REUSED',
    message:
      'Field policy request key was already used for a different payload.',
  });

/** Stable fingerprint of a policy list so one requestKey always means one payload. */
const fingerprintOf = (
  policies: { resource: string; field: string; access: string }[],
): string =>
  createHash('sha256')
    .update(
      JSON.stringify(
        policies
          .map((policy) => [policy.resource, policy.field, policy.access])
          .sort((a, b) =>
            a[0] !== b[0]
              ? a[0] < b[0]
                ? -1
                : 1
              : a[1] !== b[1]
                ? a[1] < b[1]
                  ? -1
                  : 1
                : a[2] < b[2]
                  ? -1
                  : a[2] > b[2]
                    ? 1
                    : 0,
          ),
      ),
    )
    .digest('hex');

/**
 * Field policies for the permission-set editor plus the signed-in account's
 * effective policies. Pages read the effective list to hide or lock a field;
 * the server applies the same rules when it reads or writes the record.
 */
export const fieldPolicyRoutes: AppApiRouteContribution<Application> =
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
      '/catalog',
      describeRoute({
        tags: ['Authorization'],
        summary: 'List resources and fields available for field policies',
        operationId: 'getFieldPolicyCatalog',
        responses: { '200': dataResponse(catalogResponse) },
      }),
      async (c) => {
        await check(c, 'read');
        return c.json({ data: { resources: await fieldCatalog(db) } });
      },
    );

    router.get(
      '/effective',
      describeRoute({
        tags: ['Authorization'],
        summary: 'Read the signed-in account field policies',
        operationId: 'getEffectiveFieldPolicies',
        responses: { '200': dataResponse(response) },
      }),
      async (c) => {
        const user = c.get('auth')!.user;
        const policies = await fieldPoliciesFor(db, {
          type: 'user',
          id: user.id,
        });
        return c.json({ data: { policies } });
      },
    );

    router.get(
      '/',
      describeRoute({
        tags: ['Authorization'],
        summary: 'Read the field policies of one permission set',
        operationId: 'getFieldPolicies',
        responses: { '200': dataResponse(listResponse) },
      }),
      apiValidator('query', listQuery),
      async (c) => {
        await check(c, 'read');
        const { permissionSetKey } = c.req.valid('query');
        const rows = await db.repository('appFieldPolicies').findMany({
          filter: { permissionSetKey },
          limit: 500,
          sort: (sort) => [
            sort.field('resource').asc(),
            sort.field('field').asc(),
          ],
        });
        const policies = rows
          .map((row) => ({
            resource: asText(row.resource),
            field: asText(row.field),
            access: row.access as 'hidden' | 'visible' | 'write',
          }))
          .filter((row) => row.resource && row.field);
        // A set is on the ladder model exactly when it carries the
        // `$default.model` marker; every other set (including a brand-new one
        // with no rows at all) keeps the legacy default where an absent policy
        // means the field stays available.
        const legacyDefault = !policies.some(
          (row) => row.resource === '$default' && row.field === 'model',
        );
        return c.json({
          data: {
            policies: policies.filter((row) => !(row.resource === '$default')),
            legacyDefault,
          },
        });
      },
    );

    router.put(
      '/',
      describeRoute({
        tags: ['Authorization'],
        summary: 'Replace the field policies of one permission set',
        operationId: 'saveFieldPolicies',
        responses: { '200': dataResponse(response) },
      }),
      apiValidator('json', saveBody),
      async (c) => {
        await check(c, 'update');
        const { permissionSetKey, policies, requestKey } = c.req.valid('json');
        const set = await db
          .repository('authorizationPermissionSets')
          .findOne({ filter: { key: permissionSetKey } });
        if (!set) throw denied();
        const userId = c.get('auth')!.user.id;
        const saved = await db.transaction(async (connection) => {
          const existing = await connection
            .repository('appFieldPolicies')
            .findMany({
              filter: { permissionSetKey },
              limit: 5000,
            });
          const fingerprint = fingerprintOf(policies);
          const keyMarker = `k:${requestKey}`;
          const fingerprintMarker = `f:${fingerprint}`;
          const previousKeyMarker = existing.find(
            (row) =>
              asText(row.resource) === '$default' &&
              asText(row.field).startsWith('k:'),
          );
          if (
            previousKeyMarker &&
            asText(previousKeyMarker.field) === keyMarker
          ) {
            const previousFingerprintMarker = existing.find(
              (row) =>
                asText(row.resource) === '$default' &&
                asText(row.field).startsWith('f:'),
            );
            if (
              previousFingerprintMarker &&
              asText(previousFingerprintMarker.field) === fingerprintMarker
            ) {
              return existing
                .map((row) => ({
                  resource: asText(row.resource),
                  field: asText(row.field),
                  access: row.access as 'hidden' | 'visible' | 'write',
                }))
                .filter((row) => row.resource && row.resource !== '$default');
            }
            throw keyReused();
          }
          const items = [
            ...policies,
            {
              resource: '$default',
              field: 'model',
              access: 'visible' as const,
            },
            {
              resource: '$default',
              field: keyMarker,
              access: 'visible' as const,
            },
            {
              resource: '$default',
              field: fingerprintMarker,
              access: 'visible' as const,
            },
          ];
          const nextKeys = new Set(
            items.map((item) => `${item.resource}.${item.field}`),
          );
          for (const row of existing) {
            const key = `${asText(row.resource)}.${asText(row.field)}`;
            if (!nextKeys.has(key)) {
              await connection
                .repository('appFieldPolicies')
                .deleteOne({ filter: { id: asText(row.id) } });
            }
          }
          for (const item of items) {
            const current = existing.find(
              (row) =>
                asText(row.resource) === item.resource &&
                asText(row.field) === item.field,
            );
            if (current && current.access === item.access) continue;
            if (current) {
              await connection.repository('appFieldPolicies').updateOne({
                filter: { id: asText(current.id) },
                values: {
                  access: item.access,
                  version: Number(current.version ?? 1) + 1,
                  updatedBy: userId,
                  updatedAt: new Date(),
                },
              });
            } else {
              await connection.repository('appFieldPolicies').createOne({
                values: {
                  id: randomUUID(),
                  permissionSetKey,
                  settingsId: null,
                  resource: item.resource,
                  field: item.field,
                  access: item.access,
                  version: 1,
                  createdBy: userId,
                  updatedBy: userId,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                },
              });
            }
          }
          return items.filter((item) => item.resource !== '$default');
        });
        const actor = c.get('auth')!.user;
        await recordSystemAudit(db, {
          module: 'permissions',
          entityType: 'fieldPolicy',
          entityId: permissionSetKey,
          action: 'update',
          actorId: String(actor.id),
          actorName: asText(actor.name) || asText(actor.email),
          summary: `更新权限集 ${permissionSetKey} 的字段级权限策略（共 ${saved.length} 条）`,
        });
        return c.json({
          data: {
            policies: saved,
          },
        });
      },
    );

    const root = new Hono();
    root.route('/field-policies', router);
    return root;
  });
