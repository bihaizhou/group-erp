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
  executeIdempotentMutation,
  describeRoute,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import { databaseManagerToken } from '@nocobase/db';
import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import {
  operationsCompanyQuery,
  operationsIssueInput,
  operationsIssueQuery,
  operationsIssueUpdate,
  operationsOverviewQuery,
  operationsTargetInput,
  operationsTargetQuery,
} from '../providers/operations-model.js';
import { operationsPerformance } from '../providers/operations-performance.js';
import { executionRepo } from '../providers/execution-access.js';
import type { MaterialPolicies } from '../providers/material-service.js';
import { peopleTables } from '../providers/people-model.js';
import {
  OperationsError,
  type OperationsScope,
  operationsServiceToken,
} from '../providers/operations-service.js';
import {
  assertFieldsWritable,
  accessFor,
  redactRecord,
  redactRows,
  type FieldPolicyView,
} from '../providers/field-access.js';
import { resourceFieldNames } from '../providers/field-catalog.js';
import { pageFieldPoliciesFor } from '../providers/page-field-visibility.js';

import {
  catalog,
  productBoard,
  saveBoardInput,
  saveBoard,
} from '../providers/product-board.js';

type Env = AuthEnv & AuthorizationEnv;
/** Field-policy resources covering the operations catalog fields. */
const ISSUE_RESOURCE = 'operations.issue';
const TARGET_RESOURCE = 'operations.target';
/** Stored calendar-date columns; compare them by day, not by timestamp. */
const DATE_FIELDS = new Set(['dueAt']);
/** Null and the empty string both mean "not provided". */
const isProvided = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== '';
const asComparable = (field: string, value: unknown): string | null => {
  if (!isProvided(value)) return null;
  if (typeof value === 'boolean') return value ? '1' : '0';
  const text = String(value);
  return DATE_FIELDS.has(field) && text.length >= 10 ? text.slice(0, 10) : text;
};
/**
 * The raw JSON body of a request whose validator strips unknown keys.
 * Hono caches the parsed body, so this returns the same object the validator
 * read instead of consuming the request again.
 */
const requestBody = async (
  c: Context<Env>,
): Promise<Record<string, unknown>> => {
  try {
    const body: unknown = await c.req.json();
    return body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};
const object = z.record(z.string(), z.unknown());
const issueIdParams = z.object({ id: z.string().length(36) });
const errors = {
  ...apiErrorResponses,
  '400': apiErrorResponse(400),
  '403': apiErrorResponse(403),
};

function toApiError(error: OperationsError) {
  return new ApiError({
    status:
      error.code === 'OPERATIONS_FORBIDDEN'
        ? 'PERMISSION_DENIED'
        : 'INVALID_ARGUMENT',
    domain: 'operations',
    reason: error.code,
    message: error.message,
  });
}

type CompositeSource = 'warehouse' | 'sales' | 'procurement' | 'people';

/** A database read policy that permits every record (no record-level scope). */
function unrestrictedReadPolicy(read: unknown): boolean {
  if (read === true) return true;
  if (read && typeof read === 'object') {
    return (read as { scope?: unknown }).scope === true;
  }
  return false;
}

/**
 * Whether a composite source module is granted for the operations overview.
 *
 * Mirrors the guards the source modules apply to their own endpoints
 * (`server/routes/inventory.ts` `allowed()`, `server/routes/trade-orders.ts`
 * `allowed()`, `server/routes/people.ts` `authorize()`): a denied decision,
 * or one without database conditions, is never granted, and people
 * additionally requires a policy for `personnelEmployees`
 * (`peopleTables.employees`).
 *
 * The overview aggregates the source tables directly and cannot apply
 * record-level conditions, so this goes one step further than the literal
 * guards: every underlying read policy must be unrestricted (permit every
 * record). A record-limited grant (conditional scopes) or a bare grant (all
 * reads false) therefore masks the block instead of leaking whole-module
 * aggregates — composed database conditions are always present and truthy
 * for non-denied composite decisions, so presence alone cannot tell the
 * two apart.
 */
export function compositeSourceGranted(
  source: CompositeSource,
  decision: {
    effect: string;
    conditions?: { database?: unknown };
  },
  allowCompanyScoped = false,
): boolean {
  if (decision.effect === 'deny') return false;
  const database = decision.conditions?.database as
    Record<string, { read?: unknown }> | undefined;
  if (!database) return false;
  if (source === 'people' && !database[peopleTables.employees]) return false;
  const policies = Object.values(database);
  if (policies.length === 0) return false;
  if (allowCompanyScoped) {
    return policies.every(
      (policy) => policy.read !== false && policy.read != null,
    );
  }
  return policies.every((policy) => unrestrictedReadPolicy(policy.read));
}

export const operationsRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const service = app.container.resolve(operationsServiceToken);
    const db = app.container.resolve(databaseManagerToken);
    const auth = app.container.resolve(authenticationToken);
    const authz = app.container.resolve(authorizationToken);
    const router = new Hono<Env>();
    for (const path of [
      '/performance',
      '/product-board',
      '/product-board/catalog',
      '/overview',
      '/company-overview',
      '/companies',
      '/projects',
      '/options',
      '/issues',
      '/issues/:id',
      '/targets',
    ])
      router.use(path, auth.required(), authz.middleware());
    const actor = (c: Context<Env>) => ({
      type: 'user',
      id: c.get('auth')!.user.id,
    });
    const scoped = async (c: Context<Env>): Promise<OperationsScope> => {
      const context = c.get('authz');
      const readAll =
        (
          await context.authorize({
            resource: { type: 'settings', id: 'operations' },
            action: 'readAll',
          })
        ).effect === 'permit';
      const granted = async (
        resource: { type: string; id: string },
        action: string,
      ) => (await context.authorize({ resource, action })).effect === 'permit';
      const grantedComposite = async (
        source: CompositeSource,
        resource: { type: 'composite'; id: string },
        action: string,
      ) =>
        compositeSourceGranted(
          source,
          await context.authorize({ resource, action }),
          !readAll,
        );
      return {
        readAll,
        manage: await granted({ type: 'settings', id: 'operations' }, 'manage'),
        sources: {
          hse: await granted({ type: 'settings', id: 'hse' }, 'read'),
          production: await granted(
            { type: 'settings', id: 'production' },
            'read',
          ),
          warehouse: await grantedComposite(
            'warehouse',
            { type: 'composite', id: 'warehouse.inventory' },
            'read',
          ),
          sales: await grantedComposite(
            'sales',
            { type: 'composite', id: 'sales.orders' },
            'read',
          ),
          procurement: await grantedComposite(
            'procurement',
            { type: 'composite', id: 'procurement.orders' },
            'read',
          ),
          people: await grantedComposite(
            'people',
            { type: 'composite', id: 'people.employees' },
            'read',
          ),
        },
      };
    };
    const allowed = createMiddleware<Env>(async (c, next) => {
      const result = await c.get('authz').authorize({
        resource: { type: 'settings', id: 'operations' },
        action: 'read',
      });
      if (result.effect !== 'permit')
        throw new OperationsError('OPERATIONS_FORBIDDEN', 'PERMISSION_DENIED');
      await next();
    });
    const canManage = createMiddleware<Env>(async (c, next) => {
      const result = await c.get('authz').authorize({
        resource: { type: 'settings', id: 'operations' },
        action: 'manage',
      });
      if (result.effect !== 'permit')
        throw new OperationsError('OPERATIONS_FORBIDDEN', 'PERMISSION_DENIED');
      await next();
    });
    const describe = (operationId: string, summary: string) =>
      describeRoute({
        operationId,
        summary,
        tags: ['Operations'],
        responses: { '200': dataResponse(object), ...errors },
      });
    /**
     * Field-policy write guard for the catalog fields present in a payload.
     * Runs only for accounts that actually have field policies, so the
     * no-policy path adds no catalog/previous reads and keeps its error order.
     */
    const rejectHiddenWrites = async (
      policies: FieldPolicyView[],
      resource: string,
      input: Record<string, unknown>,
      previous?: Record<string, unknown> | null,
    ) => {
      if (!policies.length) return;
      assertFieldsWritable(
        policies,
        resource,
        (await resourceFieldNames(db, resource)).filter((field) => {
          if (!(field in input) || !isProvided(input[field])) return false;
          return (
            !previous ||
            asComparable(field, input[field]) !==
              asComparable(field, previous[field])
          );
        }),
      );
    };
    router.onError((error, c) => {
      if (error instanceof OperationsError)
        return apiErrorHandler(toApiError(error), c);
      return apiErrorHandler(error, c);
    });

    const boardAccess = async (c: Context<Env>) => {
      const user = actor(c);
      const ctx = c.get('authz');
      const [
        scope,
        warehouseDecision,
        ops,
        report,
        shift,
        stock,
        orders,
        canSell,
        canView,
      ] = await Promise.all([
        scoped(c),
        ctx.authorize({
          resource: { type: 'composite', id: 'warehouse.inventory' },
          action: 'read',
        }),
        pageFieldPoliciesFor(db, user, 'operations-overview'),
        pageFieldPoliciesFor(db, user, 'production-report'),
        pageFieldPoliciesFor(db, user, 'production-shift-reports'),
        pageFieldPoliciesFor(db, user, 'warehouse-inventory'),
        pageFieldPoliciesFor(db, user, 'sales-orders'),
        ctx.can({
          resource: { type: 'page', id: 'sales-overview' },
          action: 'access',
        }),
        ctx.can({
          resource: { type: 'page', id: 'operations-overview' },
          action: 'access',
        }),
      ]);
      if (!canView) throw new OperationsError('OPERATIONS_FORBIDDEN');
      const visible = (fields: string[]) =>
        fields.every(
          (k) => accessFor(ops, 'operations.overview', k) !== 'hidden',
        );
      const pricesVisible =
        accessFor(orders, 'execution.document.line', 'unitPrice') !==
          'hidden' &&
        accessFor(orders, 'execution.document', 'totalAmount') !== 'hidden';
      const stockFieldsVisible =
        visible(['stockMetal', 'stockSand']) &&
        accessFor(stock, 'warehouse.inventory.balance', 'quantity') !== 'hidden';
      return {
        scope,
        warehouseDecision,
        stockFieldsVisible,
        pricesVisible,
        shift,
        report,
        access: {
          manage: !!scope.manage,
          production:
            !!scope.sources?.production &&
            visible(['metal', 'sand', 'metalRate', 'processed']) &&
            accessFor(report, 'production.report.material', 'quantity') !==
              'hidden' &&
            accessFor(shift, 'production.shiftReport', 'processedQuantity') !==
              'hidden',
          stock: !!scope.sources?.warehouse && stockFieldsVisible,
          sales:
            canSell &&
            visible(['salesOpen']) &&
            (await ctx.can({
              resource: { type: 'composite', id: 'sales.orders' },
              action: 'read',
            })) &&
            pricesVisible,
        },
      };
    };
    router.get(
      '/performance',
      allowed,
      describe(
        'operationsPerformance',
        'Read project production and unit economics through a business date',
      ),
      apiValidator(
        'query',
        z.object({
          date: z.iso.date(),
          horizon: z.enum(['day', 'month', 'year']).default('month'),
          subjectId: z.string().length(36).optional(),
        }),
      ),
      async (c) => {
        const { date, horizon, subjectId } = c.req.valid('query');
        const {
          scope,
          warehouseDecision,
          stockFieldsVisible,
          access,
          shift,
          report,
          pricesVisible,
        } = await boardAccess(c);
        const ctx = c.get('authz');
        const page = (id: string) =>
          ctx.can({ resource: { type: 'page', id }, action: 'access' });
        const allowedShift = (fields: string[]) =>
          fields.every(
            (key) =>
              accessFor(shift, 'production.shiftReport', key) !== 'hidden',
          );
        const production =
          access.production &&
          allowedShift([
            'status',
            'reportDate',
            'metalQuantity',
            'sandQuantity',
          ]);
        const finance = (action: 'read' | 'readAll') =>
          ctx.can({ resource: { type: 'settings', id: 'finance' }, action });
        const [
          companies,
          targets,
          canTarget,
          canShift,
          canFinance,
          financeRead,
          financeScope,
        ] = await Promise.all([
          service.boardCompanies(actor(c), scope),
          pageFieldPoliciesFor(db, actor(c), 'operations-targets'),
          page('operations-targets'),
          page('production-shift-reports'),
          page('finance-overview'),
          finance('read'),
          scope.readAll ? finance('readAll') : true,
        ]);
        const selected = companies.filter(
          (p) => !subjectId || p.id === subjectId,
        );
        if (subjectId && !selected.length)
          throw new OperationsError('OPERATIONS_FORBIDDEN');
        // Resolve feedstock inventory visibility per company: unrestricted
        // warehouse grants cover every selected company; a `readAll` ops role
        // with company-scoped warehouse read still sees `slagStock` for its
        // authorized companies without leaking other companies' balances.
        let stockScope: boolean | ReadonlySet<string> = access.stock;
        if (
          !stockScope &&
          scope.readAll &&
          stockFieldsVisible &&
          compositeSourceGranted('warehouse', warehouseDecision, true) &&
          warehouseDecision.conditions?.database
        ) {
          const whPolicies = warehouseDecision.conditions
            .database as MaterialPolicies;
          if (whPolicies.orgSubjects && whPolicies.orgSubjects.read !== false) {
            const whSubjects = await executionRepo(
              db.connection(),
              'orgSubjects',
              whPolicies,
            ).findMany({ filter: { status: 'active' }, limit: 1000 });
            const allowedIds = new Set(
              whSubjects
                .map((row) => (typeof row.id === 'string' ? row.id : ''))
                .filter(Boolean),
            );
            if (allowedIds.size > 0) stockScope = allowedIds;
          }
        }
        const canReadTargets = [
          'metric',
          'period',
          'targetValue',
          'actualValue',
          'achievementPct',
          'varianceValue',
        ].every(
          (field) => accessFor(targets, TARGET_RESOURCE, field) !== 'hidden',
        );
        const timeFields = ['runtimeMinutes', 'downtimeMinutes'];
        // A finance reader can see the authorized ledger without a sales
        // order grant. This never grants access to SKU prices or stock.
        return c.json({
          data: await operationsPerformance(
            db,
            selected,
            date,
            horizon,
            {
              production,
              targets: production && canTarget && canReadTargets,
              shifts:
                production &&
                canShift &&
                allowedShift(['shift', ...timeFields]) &&
                timeFields.every(
                  (key) =>
                    accessFor(report, 'production.report.shift', key) !==
                    'hidden',
                ),
              ledger:
                production &&
                canFinance &&
                pricesVisible &&
                financeRead &&
                financeScope,
            },
            stockScope,
          ),
        });
      },
    );
    router.get(
      '/product-board',
      allowed,
      describe('operationsProducts', 'Read product performance by project'),
      apiValidator(
        'query',
        z.object({
          date: z.iso.date(),
          months: z.coerce.number().int().min(1).max(12).default(1),
        }),
      ),
      async (c) => {
        const { scope, access } = await boardAccess(c);
        const companies =
          access.production || access.sales || access.stock || access.manage
            ? await service.boardCompanies(actor(c), scope)
            : [];
        const { date, months } = c.req.valid('query');
        return c.json({
          data: await productBoard(
            db.connection(),
            companies,
            date,
            months,
            access,
          ),
        });
      },
    );
    router.get(
      '/product-board/catalog',
      allowed,
      canManage,
      describe('operationsProductsCatalog', 'Choose active material SKUs'),
      apiValidator('query', z.object({ subjectId: z.string().uuid() })),
      async (c) => {
        const { scope } = await boardAccess(c);
        await service.boardCompanies(
          actor(c),
          scope,
          c.req.valid('query').subjectId,
        );
        return c.json({ data: { items: await catalog(db.connection()) } });
      },
    );
    router.put(
      '/product-board',
      allowed,
      canManage,
      describe('operationsProductsSave', 'Save the project product board'),
      apiValidator('header', z.object({ 'idempotency-key': z.string() })),
      apiValidator('json', saveBoardInput),
      async (c) => {
        const input = c.req.valid('json');
        const principal = actor(c);
        const authorize = async () => {
          const { scope } = await boardAccess(c);
          await service.boardCompanies(principal, scope, input.subjectId);
        };
        const result = await executeIdempotentMutation({
          connection: db.connection(),
          key: c.req.valid('header')['idempotency-key'],
          principal: principal.id,
          operation: 'operations/product-board/' + input.subjectId,
          input,
          authorize,
          authorizeReplay: authorize,
          execute: (tx) => saveBoard(tx, principal.id, input),
        });
        c.header('Idempotency-Replayed', String(result.replayed));
        return c.json({ data: result.data });
      },
    );

    router.get(
      '/options',
      allowed,
      describe('operationsOptions', 'Read companies in the operations scope'),
      async (c) =>
        c.json({ data: await service.options(actor(c), await scoped(c)) }),
    );

    // Only expose the optional display name through authorized directories.
    const canShowShortName = async (c: Context<Env>) =>
      accessFor(
        await pageFieldPoliciesFor(db, actor(c), 'organization-subjects'),
        'organization.subject',
        'shortName',
      ) !== 'hidden';
    router.get(
      '/projects',
      allowed,
      describe(
        'operationsProjects',
        'List the authorized operating projects for the overview',
      ),
      async (c) => {
        const projects = await service.boardCompanies(
          actor(c),
          await scoped(c),
          undefined,
          await canShowShortName(c),
        );
        return c.json({ data: projects, meta: { total: projects.length } });
      },
    );

    router.get(
      '/companies',
      allowed,
      describe('operationsCompanies', 'List companies in the operations scope'),
      apiValidator('query', operationsCompanyQuery),
      async (c) =>
        c.json(
          await service.companies(
            actor(c),
            c.req.valid('query'),
            await scoped(c),
            await canShowShortName(c),
          ),
        ),
    );

    router.get(
      '/overview',
      allowed,
      describe(
        'operationsOverview',
        'Read daily production, inventory and HSE overview',
      ),
      apiValidator('query', operationsOverviewQuery),
      async (c) =>
        c.json({
          data: await service.overview(
            actor(c),
            c.req.valid('query'),
            await scoped(c),
          ),
        }),
    );

    router.get(
      '/company-overview',
      allowed,
      describe(
        'operationsCompanyOverview',
        'Read one daily overview per authorized company',
      ),
      apiValidator('query', operationsOverviewQuery),
      async (c) =>
        c.json({
          data: await service.companyOverview(
            actor(c),
            c.req.valid('query'),
            await scoped(c),
          ),
        }),
    );

    router.get(
      '/issues',
      allowed,
      describe('operationsIssueList', 'List operations issues'),
      apiValidator('query', operationsIssueQuery),
      async (c) => {
        const principal = actor(c);
        const policies = await pageFieldPoliciesFor(
          db,
          principal,
          'operations-issues',
        );
        const result = await service.listIssues(
          principal,
          c.req.valid('query'),
          await scoped(c),
        );
        return c.json({
          data: {
            ...result,
            items: redactRows(result.items, policies, ISSUE_RESOURCE),
          },
        });
      },
    );

    router.get(
      '/targets',
      allowed,
      describe('operationsTargetList', 'List monthly KPI targets'),
      apiValidator('query', operationsTargetQuery),
      async (c) => {
        const principal = actor(c);
        const policies = await pageFieldPoliciesFor(
          db,
          principal,
          'operations-targets',
        );
        const result = await service.listTargets(
          principal,
          c.req.valid('query'),
          await scoped(c),
        );
        return c.json({
          data: {
            ...result,
            items: redactRows(result.items, policies, TARGET_RESOURCE),
          },
        });
      },
    );

    router.put(
      '/targets',
      canManage,
      describe('operationsTargetSave', 'Save a monthly KPI target'),
      apiValidator('json', operationsTargetInput),
      async (c) => {
        const principal = actor(c);
        const input = c.req.valid('json');
        const policies = await pageFieldPoliciesFor(
          db,
          principal,
          'operations-targets',
        );
        if (policies.length) {
          // Targets are an upsert: diff an existing row so an unchanged
          // read-only value can still be resubmitted, but treat a new row as
          // a create where every submitted field must be writable.
          const previous = (await db.repository('opsKpiTargets').findOne({
            filter: {
              subjectId: input.subjectId,
              period: input.period,
              metric: input.metric,
            },
          })) as Record<string, unknown> | null;
          await rejectHiddenWrites(policies, TARGET_RESOURCE, input, previous);
        }
        const saved = await service.saveTarget(
          principal,
          input,
          await scoped(c),
        );
        return c.json({
          data: redactRecord(saved, policies, TARGET_RESOURCE),
        });
      },
    );

    router.post(
      '/issues',
      canManage,
      describe('operationsIssueCreate', 'Create an operations issue'),
      apiValidator('json', operationsIssueInput),
      async (c) => {
        const principal = actor(c);
        const input = c.req.valid('json');
        const policies = await pageFieldPoliciesFor(
          db,
          principal,
          'operations-issues',
        );
        await rejectHiddenWrites(policies, ISSUE_RESOURCE, input);
        const created = await service.createIssue(
          principal,
          input,
          await scoped(c),
        );
        return c.json(
          { data: redactRecord(created, policies, ISSUE_RESOURCE) },
          201,
        );
      },
    );

    router.patch(
      '/issues/:id',
      canManage,
      describe('operationsIssueUpdate', 'Update an operations issue'),
      apiValidator('param', issueIdParams),
      apiValidator('json', operationsIssueUpdate),
      async (c) => {
        const principal = actor(c);
        const id = c.req.valid('param').id;
        const input = c.req.valid('json');
        const policies = await pageFieldPoliciesFor(
          db,
          principal,
          'operations-issues',
        );
        if (policies.length) {
          const raw = await requestBody(c);
          const previous = (await db
            .repository('opsIssues')
            .findOne({ filter: { id } })) as Record<string, unknown> | null;
          if (previous) {
            await rejectHiddenWrites(policies, ISSUE_RESOURCE, raw, previous);
          }
        }
        const updated = await service.updateIssue(
          principal,
          id,
          input,
          await scoped(c),
        );
        return c.json({
          data: redactRecord(updated, policies, ISSUE_RESOURCE),
        });
      },
    );

    const root = new Hono();
    root.route('/operations', router);
    return root;
  });
