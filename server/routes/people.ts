import {
  authenticationToken,
  type AuthEnv,
} from '@nocobase/app-plugin-authentication';
import {
  authorizationToken,
  type AuthorizationEnv,
  type AuthorizationContext,
} from '@nocobase/app-plugin-authorization/server';
import type { Application } from '@nocobase/app-server/application';
import {
  ApiError,
  apiErrorHandler,
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  resolver,
  listResponse,
  defineApiRoutes,
  describeRoute,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import {
  LifecycleError,
  ParameterConfigurationError,
  lifecycleErrorFields,
} from '@nocobase/lifecycle';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { approvalStageSchema } from '../providers/people-approval.js';
import { peopleServiceToken } from '../providers/people.js';
import { databaseManagerToken } from '@nocobase/db';
import { inAppNotificationStoreToken } from '@nocobase/app-plugin-notification-in-app/server';
import { deliverInAppSafe } from '../providers/approval-orchestrator.js';
import {
  assertFieldsWritable,
  redactRecord,
  redactRows,
} from '../providers/field-access.js';
import {
  pageFieldPoliciesFor,
  pageKeyForRequest,
} from '../providers/page-field-visibility.js';
import {
  peopleKinds,
  peopleTables,
  peopleQuery,
  peopleDataSchemas,
  peopleInputBase,
  PeopleError,
  workflowKinds,
  type PeopleKind,
  type PeopleActor,
} from '../providers/people-model.js';
import type { PeoplePolicies } from '../providers/people-service.js';

import { insights, saveTalent } from '../providers/talent-board.js';
import { talentAccess } from '../providers/talent-facts.js';
import { month, saveInsights } from '../../shared/talent.js';

const idParam = z.object({ id: z.string().uuid() });
const version = z.number().int().positive();
const reason = z.string().trim().min(1).max(1000);
const output = z.record(z.string(), z.json());
const responses = {
  ...apiErrorResponses,
  '400': apiErrorResponse(400),
  '404': apiErrorResponse(404),
  '409': apiErrorResponse(409),
};
type PeopleEnv = AuthEnv &
  AuthorizationEnv & { Variables: { peoplePolicies: PeoplePolicies } };
async function authorize(
  ctx: AuthorizationContext,
  kind: PeopleKind | 'history',
  action: string,
) {
  const decision = await ctx.authorize({
    resource: { type: 'composite', id: `people.${kind}` },
    action,
  });
  const policies = decision.conditions?.database;
  if (
    decision.effect === 'deny' ||
    !policies ||
    !policies[kind === 'history' ? 'peopleAudit' : peopleTables[kind]]
  )
    throw new ApiError({
      status: 'PERMISSION_DENIED',
      reason: 'PEOPLE_FORBIDDEN',
      domain: 'people',
      message: 'Not permitted.',
    });
  return policies as PeoplePolicies;
}
async function optionalAuthorize(
  ctx: AuthorizationContext,
  kind: PeopleKind | 'history',
  action: string,
) {
  const allowed = await ctx.can({
    resource: { type: 'composite', id: `people.${kind}` },
    action,
  });
  return allowed ? authorize(ctx, kind, action) : null;
}
export const peopleRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const authentication = app.container.resolve(authenticationToken);
    const authz = app.container.resolve(authorizationToken);
    const service = app.container.resolve(peopleServiceToken);
    const database = app.container.resolve(databaseManagerToken);
    const router = new Hono<PeopleEnv>();
    // Contributions share a router: every middleware is scoped to this feature's paths.
    router.use(
      '/people/*',
      authentication.required(),
      authz.middleware(),
      bodyLimit({
        maxSize: 262144,
        onError: () => {
          throw new ApiError({
            status: 'INVALID_ARGUMENT',
            httpStatus: 413,
            reason: 'BODY_TOO_LARGE',
            domain: 'people',
            message: 'Payload too large.',
          });
        },
      }),
    );
    const actor = (c: {
      get: (key: 'auth') => AuthEnv['Variables']['auth'];
    }): PeopleActor => {
      const { user } = c.get('auth')!;
      return { id: user.id, name: user.name || user.email };
    };
    router.onError((error, c) => {
      if (error instanceof PeopleError)
        return apiErrorHandler(
          new ApiError({
            status:
              error.reason === 'PEOPLE_NOT_FOUND'
                ? 'NOT_FOUND'
                : error.reason === 'PEOPLE_FORBIDDEN' ||
                    error.reason === 'PEOPLE_ACTION_DENIED'
                  ? 'PERMISSION_DENIED'
                  : error.reason === 'PEOPLE_VERSION_CONFLICT'
                    ? 'ABORTED'
                    : error.reason.endsWith('_EXISTS')
                      ? 'ALREADY_EXISTS'
                      : error.field
                        ? 'INVALID_ARGUMENT'
                        : 'FAILED_PRECONDITION',
            reason: error.reason,
            domain: 'people',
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
      if (error instanceof ParameterConfigurationError)
        return apiErrorHandler(
          new ApiError({
            status:
              error.code === 'CONFIGURATION_CONFLICT' ||
              error.code === 'CONFIGURATION_REQUEST_REUSED'
                ? 'ABORTED'
                : 'INVALID_ARGUMENT',
            reason: `PEOPLE_${error.code}`,
            domain: 'people',
            message: error.message,
          }),
          c,
        );
      if (error instanceof z.ZodError)
        return apiErrorHandler(
          new ApiError({
            status: 'INVALID_ARGUMENT',
            reason: 'PEOPLE_INVALID_INPUT',
            domain: 'people',
            message: 'Invalid input.',
            fieldViolations: error.issues.map((i) => ({
              field: i.path.join('.'),
              description: 'Invalid value.',
            })),
          }),
          c,
        );
      if (error instanceof LifecycleError) {
        const fields = lifecycleErrorFields(error);
        if (fields)
          return apiErrorHandler(
            new ApiError({ ...fields, domain: 'people' }),
            c,
          );
      }
      return apiErrorHandler(error, c);
    });
    router.get(
      '/people/options',
      describeRoute({
        tags: ['People'],
        operationId: 'peopleOptions',
        summary: 'Read scoped people and organization options',
        responses: {
          '200': {
            description: 'Scoped options and group business date',
            content: {
              'application/json': {
                schema: resolver(
                  z.strictObject({
                    data: output,
                    meta: z.strictObject({
                      businessDate: z.string(),
                      timeZone: z.string(),
                    }),
                  }),
                ),
              },
            },
          },
          ...responses,
        },
      }),
      apiValidator('query', z.object({ kind: z.enum(peopleKinds) })),
      async (c) => {
        const kind = c.req.valid('query').kind;
        const policies = await authorize(c.get('authz'), kind, 'read');
        return c.json({
          meta: {
            businessDate: service.businessDate(),
            timeZone: service.timeZone,
          },
          data: await service.options(
            kind,
            policies,
            kind === 'employees' &&
              (await c.get('authz').can({
                resource: {
                  type: 'settings',
                  id: 'personnel.accountBinding',
                },
                action: 'read',
              })),
          ),
        });
      },
    );
    const talentScope = async (ctx: AuthorizationContext, userId: string) => {
      if (
        !(await ctx.can({
          resource: { type: 'page', id: 'people-overview' },
          action: 'access',
        }))
      )
        throw new PeopleError('PEOPLE_FORBIDDEN');
      const read = await authorize(ctx, 'profiles', 'read');
      const edit = await optionalAuthorize(ctx, 'profiles', 'update');
      const access = await talentAccess(
        database,
        ctx,
        userId,
        app.config.get<string>('people.timeZone') ?? 'Asia/Shanghai',
      );
      return { read, edit, access };
    };
    router.get(
      '/people/insights',
      describeRoute({
        tags: ['People'],
        operationId: 'peopleInsights',
        summary: 'Scoped talent, staffing, development and workforce trends',
        responses: { '200': dataResponse(output), ...responses },
      }),
      apiValidator('query', z.object({ month: month.optional() })),
      async (c) => {
        const scope = await talentScope(c.get('authz'), actor(c).id);
        const today = service.businessDate();
        return c.json({
          data: await insights(
            database,
            scope,
            scope.access,
            today,
            c.req.valid('query').month ?? today.slice(0, 7),
          ),
        });
      },
    );
    router.put(
      '/people/insights',
      describeRoute({
        tags: ['People'],
        operationId: 'peopleInsightsSave',
        summary:
          'Versioned project staffing, succession and talent configuration',
        responses: { '200': dataResponse(output), ...responses },
      }),
      apiValidator('json', saveInsights),
      async (c) => {
        const who = actor(c),
          scope = await talentScope(c.get('authz'), who.id);
        return c.json({
          data: await saveTalent(
            database,
            scope,
            who,
            service.businessDate(),
            c.req.valid('json'),
          ),
        });
      },
    );
    router.get(
      '/people/overview',
      describeRoute({
        tags: ['People'],
        operationId: 'peopleOverview',
        summary: 'Read authorized group talent overview',
        responses: { '200': dataResponse(output), ...responses },
      }),
      async (c) => {
        const policies = await authorize(c.get('authz'), 'profiles', 'read');
        return c.json({ data: await service.overview(policies) });
      },
    );
    router.get(
      '/people/talent/:id',
      describeRoute({
        tags: ['People'],
        operationId: 'peopleTalent',
        summary: 'Read employee talent card',
        responses: { '200': dataResponse(output), ...responses },
      }),
      apiValidator('param', idParam),
      async (c) => {
        const who = actor(c);
        const policies = await authorize(c.get('authz'), 'profiles', 'read');
        const result = await service.talent(
          c.req.valid('param').id,
          policies,
          who,
        );
        // The talent aggregation mixes several kinds, so redact the rows the
        // same way the employees/profiles list and get routes do: profile
        // rows appear both under `profiles` and inside `options.profiles`.
        const fields = await pageFieldPoliciesFor(
          database,
          {
            type: 'user',
            id: who.id,
          },
          pageKeyForRequest(
            c,
            'people-employees-detail',
            'people-profiles-detail',
          ),
        );
        const aggregated = result as unknown as {
          person: Record<string, unknown>;
          profiles: { rows: Record<string, unknown>[] };
          options: { profiles?: { rows: Record<string, unknown>[] } };
        };
        const profileRows = aggregated.profiles.rows;
        const options = aggregated.options;
        return c.json({
          data: {
            ...result,
            person: redactRecord(
              aggregated.person,
              fields,
              'people.employee.grade',
            ),
            profiles: {
              ...(aggregated.profiles as object),
              rows: redactRows(profileRows, fields, 'people.employee.grade'),
            },
            options: {
              ...(options as object),
              ...(options.profiles
                ? {
                    profiles: {
                      ...options.profiles,
                      rows: redactRows(
                        options.profiles.rows,
                        fields,
                        'people.employee.grade',
                      ),
                    },
                  }
                : {}),
            },
            photoUrl: result.photo
              ? `${app.publicBasePath}/uploads/peoplePhotos/${result.photo.id}${result.photo.ext ? '.' + result.photo.ext : ''}`
              : null,
          },
        });
      },
    );
    router.get(
      '/people/employees/:id/career',
      describeRoute({
        tags: ['People'],
        operationId: 'peopleCareer',
        summary: 'Read employee personnel and talent history',
        responses: { '200': dataResponse(output), ...responses },
      }),
      apiValidator('param', idParam),
      async (c) => {
        const authorization = c.get('authz');
        const policies: PeoplePolicies = {
          ...(await authorize(authorization, 'employees', 'read')),
        };
        for (const kind of [
          'employments',
          'assignments',
          'changes',
          'history',
        ] as const) {
          const extra = await optionalAuthorize(authorization, kind, 'read');
          if (!extra) continue;
          for (const [table, policy] of Object.entries(extra))
            if (!(table in policies)) policies[table] = policy;
        }
        return c.json({
          data: await service.career(c.req.valid('param').id, policies),
        });
      },
    );
    router.get(
      '/people/history',
      describeRoute({
        tags: ['People'],
        operationId: 'peopleHistory',
        summary: 'Read scoped personnel and talent audit',
        responses: { '200': listResponse(output), ...responses },
      }),
      apiValidator('query', peopleQuery),
      async (c) =>
        c.json(
          await service.history(
            c.req.valid('query'),
            await authorize(c.get('authz'), 'history', 'read'),
            c.req.valid('query').q
              ? await optionalAuthorize(c.get('authz'), 'employees', 'read')
              : null,
          ),
        ),
    );
    router.get(
      '/people/access',
      describeRoute({
        tags: ['People'],
        operationId: 'peopleAccess',
        summary: 'Read feature action eligibility',
        responses: { '200': dataResponse(output), ...responses },
      }),
      async (c) => {
        const actions: Record<string, Record<string, boolean>> = {};
        for (const kind of peopleKinds) {
          actions[kind] = {};
          for (const action of [
            ...['read', 'update', 'review'],
            ...(kind === 'workforcePlans' ? ['companyConfirm'] : []),
          ])
            actions[kind][action] = await c.get('authz').can({
              resource: { type: 'composite', id: `people.${kind}` },
              action,
            });
        }
        return c.json({ data: actions });
      },
    );
    router.get(
      '/people/approvals/todo',
      describeRoute({
        tags: ['People'],
        operationId: 'peopleApprovalTodo',
        summary: 'Read personnel changes waiting on the viewer',
        responses: { '200': listResponse(output), ...responses },
      }),
      async (c) => {
        const review = await c.get('authz').can({
          resource: { type: 'composite', id: 'people.changes' },
          action: 'review',
        });
        return c.json(
          await service.approvalTodo(
            { ...actor(c), review },
            await authorize(c.get('authz'), 'changes', 'read'),
          ),
        );
      },
    );
    router.get(
      '/people/approval-settings',
      describeRoute({
        tags: ['People'],
        operationId: 'peopleApprovalSettings',
        summary: 'Read the personnel approval chains',
        responses: { '200': dataResponse(output), ...responses },
      }),
      async (c) => {
        await authorize(c.get('authz'), 'changes', 'read');
        return c.json({ data: await service.approvalSettings() });
      },
    );
    router.post(
      '/people/approval-settings/candidates',
      describeRoute({
        tags: ['People'],
        operationId: 'peopleApprovalCandidates',
        summary: 'Preview active reviewers before saving a stage',
        responses: { '200': dataResponse(output), ...responses },
      }),
      apiValidator('json', approvalStageSchema),
      async (c) => {
        if (
          !(await c
            .get('authz')
            .can({
              resource: { type: 'page', id: 'people-approval-settings' },
              action: 'access',
            }))
        )
          throw new PeopleError('PEOPLE_FORBIDDEN');
        await authorize(c.get('authz'), 'changes', 'update');
        return c.json({
          data: await service.stageCandidates(c.req.valid('json')),
        });
      },
    );
    router.put(
      '/people/approval-settings',
      describeRoute({
        tags: ['People'],
        operationId: 'peopleSaveApprovalSettings',
        summary: 'Replace the personnel approval chains',
        responses: { '200': dataResponse(output), ...responses },
      }),
      apiValidator(
        'json',
        z.strictObject({
          values: z.record(z.string(), z.json()),
          // A fresh installation starts at revision 0.
          version: z.number().int().nonnegative(),
          requestId: z.string().min(1).max(200),
        }),
      ),
      async (c) => {
        await authorize(c.get('authz'), 'changes', 'update');
        return c.json({
          data: await service.saveApprovalSettings(
            c.req.valid('json'),
            actor(c),
          ),
        });
      },
    );
    router.get(
      '/people/changes/approval-preview',
      describeRoute({
        tags: ['People'],
        operationId: 'peopleApprovalPreview',
        summary: 'Read the approval stages a new change will enter',
        responses: { '200': dataResponse(output), ...responses },
      }),
      apiValidator(
        'query',
        z.object({
          type: z.string().min(1),
          subjectId: z.string().optional(),
        }),
      ),
      async (c) => {
        const query = c.req.valid('query');
        return c.json({
          data: await service.approvalPreview(
            query.type,
            query.subjectId ?? '',
            await authorize(c.get('authz'), 'changes', 'read'),
          ),
        });
      },
    );
    for (const kind of peopleKinds) {
      const access =
        (action: string) =>
        async (
          c: import('hono').Context<PeopleEnv>,
          next: () => Promise<void>,
        ) => {
          c.set(
            'peoplePolicies',
            await authorize(c.get('authz'), kind, action),
          );
          await next();
        };
      // Personnel changes derive their code and name from the transaction;
      // other records still require both.
      const schema = z.strictObject({
        ...peopleInputBase,
        code: peopleInputBase.code.optional(),
        name: peopleInputBase.name.optional(),
        data: peopleDataSchemas[kind],
      });
      router.get(
        `/people/${kind}`,
        access('read'),
        describeRoute({
          tags: ['People'],
          operationId: `peopleList${kind}`,
          summary: `List ${kind}`,
          responses: { '200': listResponse(output), ...responses },
        }),
        apiValidator('query', peopleQuery),
        async (c) => {
          const result = await service.list(
            kind,
            c.req.valid('query'),
            c.get('peoplePolicies'),
            kind === 'employees' &&
              ['working', 'waiting'].includes(c.req.valid('query').period ?? '')
              ? await authorize(c.get('authz'), 'employments', 'read')
              : undefined,
          );
          if (kind !== 'employees' && kind !== 'profiles')
            return c.json(result);
          const policies = await pageFieldPoliciesFor(
            database,
            {
              type: 'user',
              id: actor(c).id,
            },
            `people-${kind}`,
          );
          return c.json({
            ...result,
            data: redactRows(
              result.data as Record<string, unknown>[],
              policies,
              'people.employee.grade',
            ),
          });
        },
      );
      router.get(
        `/people/${kind}/:id`,
        access('read'),
        describeRoute({
          tags: ['People'],
          operationId: `peopleGet${kind}`,
          summary: `Read ${kind}`,
          responses: { '200': dataResponse(output), ...responses },
        }),
        apiValidator('param', idParam),
        async (c) => {
          const who = actor(c);
          who.companyReview =
            kind === 'workforcePlans' &&
            (await c.get('authz').can({
              resource: { type: 'composite', id: 'people.workforcePlans' },
              action: 'companyConfirm',
            }));
          who.review = await c.get('authz').can({
            resource: { type: 'composite', id: `people.${kind}` },
            action: 'review',
          });
          const data = await service.get(
            kind,
            c.req.valid('param').id,
            c.get('peoplePolicies'),
            who,
          );
          if (kind !== 'employees' && kind !== 'profiles')
            return c.json({ data });
          const policies = await pageFieldPoliciesFor(
            database,
            {
              type: 'user',
              id: actor(c).id,
            },
            `people-${kind}-detail`,
          );
          return c.json({
            data: redactRecord(
              data as Record<string, unknown>,
              policies,
              'people.employee.grade',
            ),
          });
        },
      );
      if (!['employments', 'assignments'].includes(kind)) {
        router.post(
          `/people/${kind}`,
          access('update'),
          describeRoute({
            tags: ['People'],
            operationId: `peopleCreate${kind}`,
            summary: `Create ${kind}`,
            responses: { '201': dataResponse(output), ...responses },
          }),
          apiValidator('json', schema),
          async (c) =>
            c.json(
              {
                data: await service.save(
                  kind,
                  c.req.valid('json'),
                  {
                    ...actor(c),
                    bindAccounts: await c.get('authz').can({
                      resource: {
                        type: 'settings',
                        id: 'personnel.accountBinding',
                      },
                      action: 'update',
                    }),
                  },
                  c.get('peoplePolicies'),
                ),
              },
              201,
            ),
        );
        router.patch(
          `/people/${kind}/:id`,
          access('update'),
          describeRoute({
            tags: ['People'],
            operationId: `peopleUpdate${kind}`,
            summary: `Edit draft ${kind}`,
            responses: { '200': dataResponse(output), ...responses },
          }),
          apiValidator('param', idParam),
          apiValidator(
            'json',
            z.strictObject({
              code: peopleInputBase.code.optional(),
              name: peopleInputBase.name.optional(),
              subjectId: z.string().uuid().nullable().optional(),
              personId: z.string().uuid().nullable().optional(),
              positionId: z.string().uuid().nullable().optional(),
              data: peopleDataSchemas[kind].optional(),
              version,
              reason,
            }),
          ),
          async (c) =>
            c.json({
              data: await service.save(
                kind,
                c.req.valid('json'),
                {
                  ...actor(c),
                  bindAccounts: await c.get('authz').can({
                    resource: {
                      type: 'settings',
                      id: 'personnel.accountBinding',
                    },
                    action: 'update',
                  }),
                },
                c.get('peoplePolicies'),
                c.req.valid('param').id,
              ),
            }),
        );
      }
      if (workflowKinds.includes(kind))
        router.post(
          `/people/${kind}/:id/fire`,
          async (c, next) => {
            // Decide authorization from the action before validating the business payload.
            const raw = await c.req.json<unknown>().catch(() => null);
            const body =
              raw && typeof raw === 'object'
                ? (raw as Record<string, unknown>)
                : {};
            const transition =
              typeof body.transition === 'string' ? body.transition : '';
            const proxy =
              kind === 'evaluations' &&
              ['selfAssess', 'managerAssess'].includes(transition) &&
              (await c.get('authz').can({
                resource: { type: 'composite', id: 'people.evaluations' },
                action: 'review',
              }));
            const action = proxy
              ? 'review'
              : kind === 'changes' &&
                  ['approve', 'return', 'withdraw'].includes(transition)
                ? 'read'
                : transition === 'companyConfirm'
                  ? 'companyConfirm'
                  : ['approve', 'confirm', 'return', 'companyConfirm'].includes(
                        transition,
                      )
                    ? 'review'
                    : 'update';
            c.set(
              'peoplePolicies',
              await authorize(c.get('authz'), kind, action),
            );
            await next();
          },
          describeRoute({
            tags: ['People'],
            operationId: `peopleFire${kind}`,
            summary: `Advance ${kind} workflow`,
            responses: { '200': dataResponse(output), ...responses },
          }),
          apiValidator('param', idParam),
          apiValidator(
            'json',
            z.strictObject({
              transition: z.string().min(1).max(64),
              version,
              requestId: z.string().min(1).max(200),
              reason,
              input: z.record(z.string(), z.json()).optional(),
            }),
          ),
          async (c): Promise<Response> => {
            const who = actor(c);
            who.companyReview =
              kind === 'workforcePlans' &&
              (await c.get('authz').can({
                resource: { type: 'composite', id: 'people.workforcePlans' },
                action: 'companyConfirm',
              }));
            who.review = await c.get('authz').can({
              resource: { type: 'composite', id: `people.${kind}` },
              action: 'review',
            });
            const body = c.req.valid('json');
            const recordId = c.req.valid('param').id;
            const result =
              kind === 'changes' && body.transition === 'approve'
                ? await service.decide(
                    kind,
                    recordId,
                    body,
                    who,
                    c.get('peoplePolicies'),
                  )
                : await service.fire(
                    kind,
                    recordId,
                    body,
                    who,
                    c.get('peoplePolicies'),
                  );
            if (
              kind === 'changes' &&
              ['submit', 'approve', 'return'].includes(body.transition) &&
              app.container.has(inAppNotificationStoreToken)
            ) {
              const inAppStore = app.container.resolve(
                inAppNotificationStoreToken,
              );
              const rec = (result ?? {}) as Record<string, unknown>;
              const changeTitle =
                (typeof rec.name === 'string' && rec.name) ||
                (typeof rec.code === 'string' && rec.code) ||
                recordId.slice(0, 8);
              const pendingTasks = (await database
                .repository('peopleApprovalTasks')
                .findMany({
                  filter: { changeId: recordId, status: 'pending' },
                  limit: 10,
                })
                .catch(() => [])) as Array<Record<string, unknown>>;
              const nextAssigneeIds = [
                ...new Set(
                  pendingTasks.flatMap((t) =>
                    Array.isArray(t.candidates)
                      ? (t.candidates as Array<{ id?: unknown }>)
                          .map((cand) =>
                            typeof cand?.id === 'string' ? cand.id : '',
                          )
                          .filter((id) => id && id !== who.id)
                      : [],
                  ),
                ),
              ];
              if (nextAssigneeIds.length > 0) {
                const stageTitle =
                  typeof pendingTasks[0]?.title === 'string'
                    ? pendingTasks[0].title
                    : '审批';
                await deliverInAppSafe(
                  inAppStore,
                  nextAssigneeIds,
                  `待审批人事异动：${changeTitle}`,
                  `${who.name} 提交/推进了人事异动（当前节点：${stageTitle}），请前往审批中心处理。`,
                  `people-change-todo:${recordId}`,
                );
              }
              const createdBy =
                typeof rec.createdBy === 'string' ? rec.createdBy : '';
              if (
                createdBy &&
                createdBy !== who.id &&
                (body.transition === 'approve' || body.transition === 'return')
              ) {
                const statusLabel =
                  body.transition === 'return'
                    ? '已退回修改'
                    : nextAssigneeIds.length > 0
                      ? '当前节点已同意并流转下一级'
                      : '已审批通过';
                await deliverInAppSafe(
                  inAppStore,
                  [createdBy],
                  `人事异动${statusLabel}：${changeTitle}`,
                  `处理人：${who.name}${body.reason ? ` · 说明：${body.reason}` : ''}`,
                  `people-change-result:${recordId}`,
                );
              }
            }
            return c.json({ data: result });
          },
        );
    }
    router.post(
      '/people/changes/:id/checklist/:itemId',
      async (c, next) => {
        c.set(
          'peoplePolicies',
          await authorize(c.get('authz'), 'changes', 'update'),
        );
        await next();
      },
      describeRoute({
        tags: ['People'],
        operationId: 'peopleUpdateChecklist',
        summary: 'Update a change checklist item',
        responses: { '200': dataResponse(output), ...responses },
      }),
      apiValidator(
        'param',
        z.object({ id: z.string().uuid(), itemId: z.string().uuid() }),
      ),
      apiValidator(
        'json',
        z.strictObject({
          done: z.boolean(),
          note: z.string().trim().max(2000).optional(),
        }),
      ),
      async (c) =>
        c.json({
          data: await service.updateChecklistItem(
            c.req.valid('param').id,
            c.req.valid('param').itemId,
            c.req.valid('json'),
            actor(c),
            c.get('peoplePolicies'),
          ),
        }),
    );
    router.get(
      '/people/employees/:id/contacts',
      async (c, next) => {
        await c.get('authz').require({
          resource: { type: 'settings', id: 'personnel.sensitive' },
          action: 'read',
        });
        c.set(
          'peoplePolicies',
          await authorize(c.get('authz'), 'employees', 'read'),
        );
        await next();
      },
      describeRoute({
        tags: ['People'],
        operationId: 'peopleGetContacts',
        summary: 'Read separately authorized contact details',
        responses: { '200': dataResponse(output), ...responses },
      }),
      apiValidator('param', idParam),
      async (c) => {
        const data = await service.contacts(
          c.req.valid('param').id,
          c.get('peoplePolicies'),
        );
        const policies = await pageFieldPoliciesFor(
          database,
          {
            type: 'user',
            id: actor(c).id,
          },
          'people-employees-detail',
        );
        return c.json({
          data: redactRecord(
            data as Record<string, unknown>,
            policies,
            'people.employee.contact',
          ),
        });
      },
    );
    router.put(
      '/people/employees/:id/contacts',
      async (c, next) => {
        await c.get('authz').require({
          resource: { type: 'settings', id: 'personnel.sensitive' },
          action: 'update',
        });
        c.set(
          'peoplePolicies',
          await authorize(c.get('authz'), 'employees', 'update'),
        );
        await next();
      },
      describeRoute({
        tags: ['People'],
        operationId: 'peopleSaveContacts',
        summary: 'Update separately authorized contact details',
        responses: { '200': dataResponse(output), ...responses },
      }),
      apiValidator('param', idParam),
      apiValidator(
        'json',
        z.strictObject({
          phone: z.string().trim().max(100),
          email: z.union([z.literal(''), z.email().max(200)]),
        }),
      ),
      async (c) => {
        const id = c.req.valid('param').id,
          input = c.req.valid('json'),
          policies = await pageFieldPoliciesFor(
            database,
            {
              type: 'user',
              id: actor(c).id,
            },
            'people-employees-detail',
          ),
          previous = (await service.contacts(id, c.get('peoplePolicies'))) as {
            phone?: string;
            email?: string;
          };
        const changed = (['phone', 'email'] as const).filter(
          (field) => (previous[field] ?? '') !== (input[field] ?? ''),
        );
        assertFieldsWritable(policies, 'people.employee.contact', changed);
        return c.json({
          data: await service.contacts(
            id,
            c.get('peoplePolicies'),
            input,
            actor(c),
          ),
        });
      },
    );
    router.get(
      '/people/contract-expiries',
      async (c, next) => {
        c.set(
          'peoplePolicies',
          await authorize(c.get('authz'), 'employments', 'read'),
        );
        await next();
      },
      describeRoute({
        tags: ['People'],
        operationId: 'peopleContractExpiries',
        summary: 'Read labour contracts nearing their end date',
        responses: { '200': listResponse(output), ...responses },
      }),
      apiValidator(
        'query',
        z.object({
          days: z.coerce.number().int().min(1).max(365).default(90),
          subjectId: z.string().uuid().optional(),
          page: z.coerce.number().int().min(1).max(100000).optional(),
          pageSize: z.coerce.number().int().min(1).max(100).optional(),
        }),
      ),
      async (c) => {
        const result = await service.contractExpiries(
          c.req.valid('query').days,
          c.get('peoplePolicies'),
          c.req.valid('query').subjectId,
        );
        return c.json({
          data: result.items,
          meta: {
            total: result.total,
            businessDate: result.businessDate,
            days: result.days,
          },
        });
      },
    );
    router.post(
      '/people/employments/:id/contract-end',
      async (c, next) => {
        c.set(
          'peoplePolicies',
          await authorize(c.get('authz'), 'employments', 'update'),
        );
        await next();
      },
      describeRoute({
        tags: ['People'],
        operationId: 'peopleSetContractEnd',
        summary: 'Record a labour contract end date',
        responses: { '200': dataResponse(output), ...responses },
      }),
      apiValidator('param', idParam),
      apiValidator(
        'json',
        z.strictObject({
          contractEnd: z.union([z.literal(''), z.iso.date()]).nullable(),
          reason,
          version: z.number().int().positive(),
        }),
      ),
      async (c) =>
        c.json({
          data: await service.setContractEnd(
            c.req.valid('param').id,
            c.req.valid('json'),
            actor(c),
            c.get('peoplePolicies'),
          ),
        }),
    );
    const root = new Hono();
    root.route('/', router);
    return root;
  });
