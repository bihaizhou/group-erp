import {
  authenticationToken,
  type AuthEnv,
} from '@nocobase/app-plugin-authentication';
import type { Application } from '@nocobase/app-server/application';
import {
  authorizationToken,
  type AuthorizationEnv,
} from '@nocobase/app-plugin-authorization/server';
import {
  ApiError,
  apiErrorHandler,
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  listResponse,
  defineApiRoutes,
  describeRoute,
  resolver,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { databaseManagerToken } from '@nocobase/db';
import { inAppNotificationStoreToken } from '@nocobase/app-plugin-notification-in-app/server';
import {
  enforceDirectApproveStageGate,
  onApprovalDecided,
  onApprovalSubmitted,
} from '../providers/approval-orchestrator.js';
import { organizationServiceToken } from '../providers/organization.js';
import {
  kinds,
  inputSchemas,
  orgResource,
  OrganizationError,
  type OrgKind,
} from '../providers/organization-model.js';

// A partial Zod schema still applies the create-time default for sortOrder.
// Only change the order when an edit explicitly supplies a value.
const editSortOrder = inputSchemas.subjects.shape.sortOrder.unwrap().optional();
const params = z.object({ id: z.string().uuid() });
const query = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(200).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  subjectId: z.string().uuid().optional(),
  unitId: z.string().uuid().optional(),
  sectorId: z.string().uuid().optional(),
  regionId: z.string().uuid().optional(),
  kind: z.enum(kinds).optional(),
  recordId: z.string().uuid().optional(),
  orderBy: z
    .enum(['updatedAt', '-updatedAt', 'createdAt', '-createdAt'])
    .optional(),
});
const record = z
  .object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    status: z.enum(['active', 'inactive']),
    version: z.number(),
    sortOrder: z.number(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .catchall(z.json());
const reason = z.string().trim().min(1).max(1000);
const version = z.number().int().positive();
const pendingRecord = z.object({
  id: z.string(),
  kind: z.enum(kinds),
  recordId: z.string(),
  operation: z.string(),
  payload: z.record(z.string(), z.json()),
  effectiveFrom: z.string(),
  status: z.enum([
    'awaiting_approval',
    'pending',
    'applied',
    'cancelled',
    'failed',
  ]),
  reason: z.string(),
  actorId: z.string(),
  actorName: z.string(),
  errorReason: z.string().nullable(),
  appliedAt: z.string().nullable(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
const pendingQuery = z.strictObject({
  kind: z.enum(kinds).optional(),
  recordId: z.string().uuid().optional(),
});
const scheduleInput = (kind: OrgKind) =>
  z.strictObject({
    version,
    reason,
    effectiveFrom: z.iso.date(),
    // `status` lives on setStatus rather than the create/update schema, but a
    // scheduled enable/disable is a normal pending change.
    changes: inputSchemas[kind].partial().extend({
      sortOrder: editSortOrder,
      status: z.enum(['active', 'inactive']).optional(),
    }),
  });
const errors = {
  ...apiErrorResponses,
  '400': apiErrorResponse(400),
  '404': apiErrorResponse(404),
  '409': apiErrorResponse(409),
};

export const organizationRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const auth = app.container.resolve(authenticationToken);
    const authz = app.container.resolve(authorizationToken);
    const service = app.container.resolve(organizationServiceToken);
    const db = app.container.resolve(databaseManagerToken);
    const inAppStore = app.container.has(inAppNotificationStoreToken)
      ? app.container.resolve(inAppNotificationStoreToken)
      : undefined;
    const router = new Hono<AuthEnv & AuthorizationEnv>();
    const access =
      (
        action: 'read' | 'update' | 'approve',
      ): MiddlewareHandler<AuthEnv & AuthorizationEnv> =>
      async (c, next) => {
        await c.get('authz').require({ resource: orgResource, action });
        await next();
      };
    router.use('*', auth.required(), authz.middleware());
    router.use(
      '*',
      bodyLimit({
        maxSize: 65536,
        onError: () => {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            httpStatus: 413,
            reason: 'BODY_TOO_LARGE',
            domain: 'organization',
            message: 'Organization payload is too large.',
          });
        },
      }),
    );
    router.onError((error, c) => {
      if (error instanceof OrganizationError) {
        const status =
          error.reason === 'ORG_NOT_FOUND'
            ? 'NOT_FOUND'
            : error.reason === 'ORG_PENDING_NOT_FOUND'
              ? 'NOT_FOUND'
              : error.reason === 'ORG_CODE_EXISTS'
                ? 'ALREADY_EXISTS'
                : error.reason === 'ORG_VERSION_CONFLICT' ||
                    error.reason === 'ORG_PENDING_STATE' ||
                    error.reason === 'ORG_SELF_APPROVAL'
                  ? 'ABORTED'
                  : error.reason === 'ORG_INVALID_EFFECTIVE_DATE'
                    ? 'INVALID_ARGUMENT'
                    : error.field
                      ? 'INVALID_ARGUMENT'
                      : 'FAILED_PRECONDITION';
        return apiErrorHandler(
          new ApiError({
            status,
            reason: error.reason,
            domain: 'organization',
            message: error.reason,
            ...(error.field
              ? {
                  fieldViolations: [
                    { field: error.field, description: error.reason },
                  ],
                }
              : {}),
          }),
          c,
        );
      }
      return apiErrorHandler(error, c);
    });
    for (const path of ['tree', 'options'] as const) {
      router.get(
        `/${path}`,
        access('read'),
        describeRoute({
          tags: ['Organization'],
          summary: `Read organization ${path}`,
          operationId: `getOrganization${path === 'tree' ? 'Tree' : 'Options'}`,
          responses: {
            '200': dataResponse(z.record(z.string(), z.json())),
            ...apiErrorResponses,
          },
        }),
        async (c) => c.json({ data: await service.options() }),
      );
    }
    router.get(
      '/history',
      access('read'),
      describeRoute({
        tags: ['Organization'],
        summary: 'Read organization changes',
        operationId: 'listOrganizationHistory',
        responses: {
          '200': listResponse(z.record(z.string(), z.json())),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', query),
      async (c) => c.json(await service.history(c.req.valid('query'))),
    );
    router.get(
      '/pending',
      access('read'),
      describeRoute({
        tags: ['Organization'],
        summary: 'List scheduled organization changes',
        operationId: 'listOrganizationPendingChanges',
        responses: {
          '200': {
            description: 'Scheduled and historical organization changes',
            content: {
              'application/json': {
                schema: resolver(
                  z.object({
                    rows: z.array(pendingRecord),
                    total: z.number(),
                  }),
                ),
              },
            },
          },
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', pendingQuery),
      async (c) => {
        const input = c.req.valid('query');
        return c.json(await service.listPending(input.kind, input.recordId));
      },
    );
    router.post(
      '/pending/:id/cancel',
      access('update'),
      describeRoute({
        tags: ['Organization'],
        summary: 'Cancel a scheduled organization change',
        operationId: 'cancelOrganizationPendingChange',
        responses: { '200': dataResponse(pendingRecord), ...errors },
      }),
      apiValidator('param', params),
      apiValidator('json', z.strictObject({ reason })),
      async (c) => {
        const { user } = c.get('auth')!;
        const id = c.req.valid('param').id;
        const body = c.req.valid('json');
        const data = await service.cancelPending(
          id,
          { id: user.id, name: user.name || user.email },
          body,
        );
        await onApprovalDecided(db, {
          domain: 'org_change',
          entityId: id,
          code: id.slice(0, 8),
          title: body.reason || '组织架构变更',
          action: 'cancel',
          actorUserId: String(user.id),
          actorName: user.name || user.email,
          comment: body.reason,
          detailUrl: '/organization',
          inAppStore,
        });
        return c.json({ data });
      },
    );
    router.post(
      '/pending/:id/approve',
      access('approve'),
      describeRoute({
        tags: ['Organization'],
        summary: 'Approve a scheduled organization change',
        operationId: 'approveOrganizationPendingChange',
        responses: { '200': dataResponse(pendingRecord), ...errors },
      }),
      apiValidator('param', params),
      apiValidator(
        'json',
        z
          .strictObject({
            reason: z.string().trim().max(1000).optional(),
            version: version.optional(),
          })
          .optional(),
      ),
      async (c): Promise<Response> => {
        const { user } = c.get('auth')!;
        const id = c.req.valid('param').id;
        const body = c.req.valid('json') ?? {};
        const gate = await enforceDirectApproveStageGate(db, {
          domain: 'org_change',
          entityId: id,
          actorUserId: String(user.id),
          actorName: user.name || user.email,
          comment: body.reason ?? null,
          inAppStore,
        });
        if (gate.intercepted) {
          if (gate.denied) {
            throw new ApiError({
              status: 'FAILED_PRECONDITION',
              domain: 'approvals',
              reason: 'STAGE_NOT_ASSIGNED',
              message: gate.message,
            });
          }
          return c.json({
            data: {
              id,
              status: 'pending',
              stageAdvanced: gate.stageAdvanced,
              nextStageName: gate.nextStageName,
            },
          });
        }
        const data = await service.approvePending(
          id,
          { id: user.id, name: user.name || user.email },
          body,
        );
        await onApprovalDecided(db, {
          domain: 'org_change',
          entityId: id,
          code: id.slice(0, 8),
          title: body.reason || '组织架构变更审批',
          action: 'approve',
          actorUserId: String(user.id),
          actorName: user.name || user.email,
          onBehalfOfUserId: gate.onBehalfOfUserId,
          onBehalfOfName: gate.onBehalfOfName,
          comment: body.reason ?? null,
          detailUrl:
            data &&
            typeof data === 'object' &&
            'kind' in data &&
            'recordId' in data
              ? `/organization/${String((data as { kind: unknown }).kind)}/${String((data as { recordId: unknown }).recordId)}`
              : '/organization',
          inAppStore,
        });
        return c.json({ data });
      },
    );
    for (const kind of kinds) {
      router.get(
        `/${kind}`,
        access('read'),
        describeRoute({
          tags: ['Organization'],
          summary: `List organization ${kind}`,
          operationId: `listOrganization${kind}`,
          responses: { '200': listResponse(record), ...apiErrorResponses },
        }),
        apiValidator('query', query),
        async (c) => c.json(await service.list(kind, c.req.valid('query'))),
      );
      router.get(
        `/${kind}/:id`,
        access('read'),
        describeRoute({
          tags: ['Organization'],
          summary: `Read organization ${kind}`,
          operationId: `getOrganization${kind}`,
          responses: {
            '200': dataResponse(record),
            ...apiErrorResponses,
            '404': apiErrorResponse(404),
          },
        }),
        apiValidator('param', params),
        async (c) =>
          c.json({ data: await service.get(kind, c.req.valid('param').id) }),
      );
      router.post(
        `/${kind}`,
        access('update'),
        describeRoute({
          tags: ['Organization'],
          summary: `Create organization ${kind}`,
          operationId: `createOrganization${kind}`,
          responses: { '201': dataResponse(record), ...errors },
        }),
        apiValidator('json', inputSchemas[kind]),
        async (c) => {
          const { user } = c.get('auth')!;
          return c.json(
            {
              data: await service.save(kind, c.req.valid('json'), {
                id: user.id,
                name: user.name || user.email,
              }),
            },
            201,
          );
        },
      );
      router.patch(
        `/${kind}/:id`,
        access('update'),
        describeRoute({
          tags: ['Organization'],
          summary: `Edit organization ${kind}`,
          operationId: `updateOrganization${kind}`,
          responses: { '200': dataResponse(record), ...errors },
        }),
        apiValidator('param', params),
        apiValidator(
          'json',
          inputSchemas[kind]
            .partial()
            .extend({ sortOrder: editSortOrder, version, reason }),
        ),
        async (c) => {
          const { user } = c.get('auth')!;
          return c.json({
            data: await service.save(
              kind,
              c.req.valid('json'),
              { id: user.id, name: user.name || user.email },
              c.req.valid('param').id,
            ),
          });
        },
      );
      router.post(
        `/${kind}/:id/schedule`,
        access('update'),
        describeRoute({
          tags: ['Organization'],
          summary: `Schedule a future change to organization ${kind}`,
          operationId: `scheduleOrganization${kind}Change`,
          responses: { '201': dataResponse(pendingRecord), ...errors },
        }),
        apiValidator('param', params),
        apiValidator('json', scheduleInput(kind)),
        async (c) => {
          const { user } = c.get('auth')!;
          const decision = await c.get('authz').authorize({
            resource: orgResource,
            action: 'approve',
          });
          const data = await service.scheduleChange(
            kind,
            c.req.valid('param').id,
            c.req.valid('json'),
            { id: user.id, name: user.name || user.email },
            { canApprove: decision.effect !== 'deny' },
          );
          const rec = data as unknown as Record<string, unknown>;
          if (
            typeof rec.id === 'string' &&
            rec.status === 'awaiting_approval'
          ) {
            await onApprovalSubmitted(db, {
              domain: 'org_change',
              entityId: rec.id,
              code: kind,
              title:
                (typeof rec.reason === 'string' && rec.reason) ||
                `组织变更 (${kind})`,
              initiatorUserId: String(user.id),
              initiatorName: user.name || user.email,
              detailUrl: `/organization/${kind}/${c.req.valid('param').id}`,
              inAppStore,
            });
          }
          return c.json({ data }, 201);
        },
      );
      router.post(
        `/${kind}/:id/setStatus`,
        access('update'),
        describeRoute({
          tags: ['Organization'],
          summary: `Enable or disable organization ${kind}`,
          operationId: `setOrganization${kind}Status`,
          responses: { '200': dataResponse(record), ...errors },
        }),
        apiValidator('param', params),
        apiValidator(
          'json',
          z.strictObject({
            version,
            reason,
            status: z.enum(['active', 'inactive']),
          }),
        ),
        async (c) => {
          const { user } = c.get('auth')!;
          return c.json({
            data: await service.save(
              kind,
              c.req.valid('json'),
              { id: user.id, name: user.name || user.email },
              c.req.valid('param').id,
            ),
          });
        },
      );
    }
    const root = new Hono();
    root.route('/organization', router);
    return root;
  });
