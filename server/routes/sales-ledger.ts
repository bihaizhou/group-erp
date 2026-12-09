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
  listResponse,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { bodyLimit } from 'hono/body-limit';
import { databaseManagerToken } from '@nocobase/db';
import { z } from 'zod';
import type { MaterialPolicies } from '../providers/material-service.js';
import { executionResourceIds } from '../providers/execution-resources.js';
import { currentCompanyForUser } from '../providers/company-identity.js';
import { isSuperAdmin } from '../providers/super-admin.js';
import { companyScopedExecutionPolicies } from '../providers/company-scoped-policies.js';
import {
  assertPeriodOpen,
  recordFinanceAudit,
} from '../providers/finance-governance.js';
import {
  executionMeta,
  executionParams,
  executionProjection,
} from '../providers/execution-model.js';
import { inventoryError as fail } from '../providers/inventory-quantity.js';
import { salesLedgerServiceToken } from '../providers/execution.js';
import {
  paymentCreate,
  priceListCreate,
  priceListDisable,
  priceListQuery,
  priceListResolveQuery,
  priceListUpdate,
  receivableQuery,
  receivableUpdate,
} from '../providers/sales-ledger-service.js';

type Env = AuthEnv &
  AuthorizationEnv & {
    Variables: { executionPolicies: MaterialPolicies };
  };

/**
 * Sales ledger endpoints: customer material prices, shipment receivables and
 * payment registration. The reads use the sales-order read grant (anyone who
 * may see orders may see the balance they produced); every write uses the
 * sales-order update grant together with the company scope carried in the
 * authorization decision.
 */
export const salesLedgerRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const router = new Hono<Env>(),
      database = app.container.resolve(databaseManagerToken),
      timeZone = app.config.get<string>('people.timeZone') ?? 'Asia/Shanghai',
      auth = app.container.resolve(authenticationToken),
      authz = app.container.resolve(authorizationToken),
      service = app.container.resolve(salesLedgerServiceToken),
      actor = (c: Context<Env>) => ({ id: c.get('auth')!.user.id }),
      policies = (c: Context<Env>) => c.get('executionPolicies'),
      errors = {
        ...apiErrorResponses,
        '400': apiErrorResponse(400),
        '404': apiErrorResponse(404),
        '409': apiErrorResponse(409),
        '413': apiErrorResponse(413),
      },
      limit = bodyLimit({
        maxSize: 262144,
        onError: () => {
          throw new ApiError({
            httpStatus: 413,
            status: 'INVALID_ARGUMENT',
            domain: 'sales',
            reason: 'BODY_TOO_LARGE',
            message: 'Payload too large.',
          });
        },
      }),
      allowed = (action: 'read' | 'update') =>
        createMiddleware<Env>(async (c, next) => {
          const decision = await c.get('authz').authorize({
            resource: {
              type: 'composite',
              id: executionResourceIds.salesOrders,
            },
            action,
          });
          if (decision.effect === 'deny' || !decision.conditions?.database)
            return fail('STOCK_FORBIDDEN');
          c.set('executionPolicies', decision.conditions.database);
          await next();
        }),
      allowedReceivable = (action: 'read' | 'update') =>
        createMiddleware<Env>(async (c, next) => {
          // Segregation of duties: sales roles may view receivables they generated,
          // while recording payments or adjusting due dates requires Finance management permission.
          if (action === 'read') {
            const salesDecision = await c.get('authz').authorize({
              resource: {
                type: 'composite',
                id: executionResourceIds.salesOrders,
              },
              action: 'read',
            });
            if (
              salesDecision.effect !== 'deny' &&
              salesDecision.conditions?.database
            ) {
              c.set('executionPolicies', salesDecision.conditions.database);
              await next();
              return;
            }
          }
          const finAction = action === 'read' ? 'read' : 'manage';
          const finDecision = await c.get('authz').authorize({
            resource: { type: 'settings', id: 'finance' },
            action: finAction,
          });
          if (finDecision.effect !== 'permit') return fail('STOCK_FORBIDDEN');
          const principal = { type: 'user', id: c.get('auth')!.user.id };
          const readAll =
            (
              await c.get('authz').authorize({
                resource: { type: 'settings', id: 'finance' },
                action: 'readAll',
              })
            ).effect === 'permit';
          const superAdmin = await isSuperAdmin(database, principal);
          if (action === 'read' && (readAll || superAdmin)) {
            c.set(
              'executionPolicies',
              await companyScopedExecutionPolicies(database, null, false),
            );
            await next();
            return;
          }
          if (action === 'update' && superAdmin) {
            c.set(
              'executionPolicies',
              await companyScopedExecutionPolicies(database, null, true),
            );
            await next();
            return;
          }
          const ownCompany = await currentCompanyForUser(
            database,
            timeZone,
            principal,
          );
          if (!ownCompany) return fail('STOCK_FORBIDDEN');
          c.set(
            'executionPolicies',
            await companyScopedExecutionPolicies(
              database,
              ownCompany,
              action === 'update',
            ),
          );
          await next();
        }),
      describe = (
        operationId: string,
        summary: string,
        response: ReturnType<typeof dataResponse>,
        create = false,
      ) =>
        describeRoute({
          operationId,
          summary,
          tags: ['Sales ledger'],
          responses: { [create ? '201' : '200']: response, ...errors },
        }),
      meta = (page: number, pageSize: number, total: number) => ({
        page,
        pageSize,
        total,
      });

    router.onError((error, c) => apiErrorHandler(error, c));
    for (const base of ['/sales/price-lists', '/sales/receivables']) {
      router.use(base, auth.required(), authz.middleware());
      router.use(`${base}/*`, auth.required(), authz.middleware());
    }

    router.get(
      '/sales/price-lists/resolve',
      allowed('read'),
      describe(
        'salesPriceListResolve',
        'Resolve the currently active unit price for a customer and SKU',
        dataResponse(executionProjection),
      ),
      apiValidator('query', priceListResolveQuery),
      async (c) =>
        c.json({
          data: await service.resolveActivePrice(
            c.req.valid('query'),
            policies(c),
          ),
        }),
    );
    router.get(
      '/sales/price-lists',
      allowed('read'),
      describe(
        'salesPriceLists',
        'List customer material price lists for a company',
        listResponse(executionProjection, executionMeta),
      ),
      apiValidator('query', priceListQuery),
      async (c) => {
        const query = c.req.valid('query'),
          [data, total] = await service.priceLists(query, policies(c));
        return c.json({
          data,
          meta: meta(query.page, query.pageSize, total),
        });
      },
    );
    router.post(
      '/sales/price-lists',
      allowed('update'),
      limit,
      describe(
        'salesPriceListCreate',
        'Create a customer material price list',
        dataResponse(executionProjection),
        true,
      ),
      apiValidator('json', priceListCreate),
      async (c) =>
        c.json(
          {
            data: await service.createPriceList(
              c.req.valid('json'),
              policies(c),
              actor(c),
            ),
          },
          201,
        ),
    );
    router.patch(
      '/sales/price-lists/:id',
      allowed('update'),
      limit,
      describe(
        'salesPriceListUpdate',
        'Update a customer material price list',
        dataResponse(executionProjection),
      ),
      apiValidator('param', executionParams),
      apiValidator('json', priceListUpdate),
      async (c) =>
        c.json({
          data: await service.updatePriceList(
            c.req.valid('param').id,
            c.req.valid('json'),
            policies(c),
            actor(c),
          ),
        }),
    );
    router.post(
      '/sales/price-lists/:id/disable',
      allowed('update'),
      limit,
      describe(
        'salesPriceListDisable',
        'Disable a customer material price list',
        dataResponse(executionProjection),
      ),
      apiValidator('param', executionParams),
      apiValidator('json', priceListDisable),
      async (c) =>
        c.json({
          data: await service.disablePriceList(
            c.req.valid('param').id,
            c.req.valid('json'),
            policies(c),
            actor(c),
          ),
        }),
    );

    router.get(
      '/sales/receivables/companies',
      allowedReceivable('read'),
      describe(
        'salesReceivableCompanies',
        'List companies accessible to sales receivables',
        listResponse(executionProjection, executionMeta),
      ),
      async (c) => {
        const policy = policies(c).orgSubjects;
        if (!policy || policy.read === false) return fail('STOCK_FORBIDDEN');
        const rows = await database
          .repository('orgSubjects')
          .withPolicy(policy)
          .findMany({
            filter: { status: 'active' },
            limit: 500,
          });
        const str = (v: unknown) => (typeof v === 'string' ? v : '');
        const items = rows
          .filter((row) => str(row.type) === 'company')
          .map((row) => ({
            id: str(row.id),
            code: str(row.code),
            name: str(row.name),
          }));
        return c.json({
          data: items,
          meta: meta(1, items.length || 1, items.length),
        });
      },
    );
    router.get(
      '/sales/receivables/partnerOptions',
      allowedReceivable('read'),
      describe(
        'salesReceivablePartnerOptions',
        'List customers accessible for filtering sales receivables',
        listResponse(executionProjection, executionMeta),
      ),
      apiValidator(
        'query',
        receivableQuery
          .pick({ subjectId: true, page: true, pageSize: true })
          .extend({ q: z.string().trim().max(200).optional() }),
      ),
      async (c) => {
        const str = (v: unknown) => (typeof v === 'string' ? v : '');
        const query = c.req.valid('query');
        const needle = (query.q ?? '').toLowerCase();
        const p = policies(c);
        const orgPolicy = p.orgSubjects;
        if (!orgPolicy || orgPolicy.read === false) return fail('STOCK_FORBIDDEN');
        const company = await database
          .repository('orgSubjects')
          .withPolicy(orgPolicy)
          .findOne({ filter: { id: query.subjectId, status: 'active' } });
        if (!company) return fail('STOCK_FORBIDDEN');
        const [partners, rolePolicies, companyScopes] = await Promise.all([
          database
            .repository('businessPartners')
            .findMany({ filter: { status: 'active' }, limit: 500 }),
          database
            .repository('partnerRolePolicies')
            .findMany({
              filter: { partnerRole: 'customer', status: 'active' },
              limit: 500,
            }),
          database
            .repository('partnerCompanyScopes')
            .findMany({ filter: { subjectId: query.subjectId }, limit: 500 }),
        ]);
        const scopedPolicyIds = new Set(
          companyScopes.map((s) => str(s.policyId)),
        );
        const allowedPartnerIds = new Set(
          rolePolicies
            .filter(
              (rp) =>
                str(rp.scopeMode) === 'all' || scopedPolicyIds.has(str(rp.id)),
            )
            .map((rp) => str(rp.partnerId)),
        );
        const items = partners
          .filter((bp) => allowedPartnerIds.has(str(bp.id)))
          .filter(
            (bp) =>
              !needle ||
              str(bp.code).toLowerCase().includes(needle) ||
              str(bp.name).toLowerCase().includes(needle),
          )
          .map((bp) => ({
            id: str(bp.id),
            code: str(bp.code),
            name: str(bp.name),
          }));
        const start = (query.page - 1) * query.pageSize;
        return c.json({
          data: items.slice(start, start + query.pageSize),
          meta: meta(query.page, query.pageSize, items.length),
        });
      },
    );
    router.get(
      '/sales/receivables',
      allowedReceivable('read'),
      describe(
        'salesReceivables',
        'List shipment receivables with paid and outstanding balances',
        listResponse(executionProjection, executionMeta),
      ),
      apiValidator('query', receivableQuery),
      async (c) => {
        const query = c.req.valid('query'),
          [data, total] = await service.receivables(query, policies(c));
        return c.json({
          data,
          meta: meta(query.page, query.pageSize, total),
        });
      },
    );
    router.get(
      '/sales/receivables/:id',
      allowedReceivable('read'),
      describe(
        'salesReceivableDetail',
        'Read a receivable and the payments registered against it',
        dataResponse(executionProjection),
      ),
      apiValidator('param', executionParams),
      async (c) =>
        c.json({
          data: await service.receivable(c.req.valid('param').id, policies(c)),
        }),
    );
    router.patch(
      '/sales/receivables/:id',
      allowedReceivable('update'),
      limit,
      describe(
        'salesReceivableUpdate',
        'Update deferred pricing, due date, or note on a receivable',
        dataResponse(executionProjection),
      ),
      apiValidator('param', executionParams),
      apiValidator('json', receivableUpdate),
      async (c) =>
        c.json({
          data: await service.updateReceivable(
            c.req.valid('param').id,
            c.req.valid('json'),
            policies(c),
            actor(c),
          ),
        }),
    );
    router.post(
      '/sales/receivables/:id/payments',
      allowedReceivable('update'),
      limit,
      describe(
        'salesReceivablePaymentCreate',
        'Register a collection against a receivable',
        dataResponse(executionProjection),
        true,
      ),
      apiValidator('param', executionParams),
      apiValidator('json', paymentCreate),
      async (c) => {
        const { id } = c.req.valid('param');
        const payload = c.req.valid('json');
        const recvRow = (await database
          .repository('salesReceivables')
          .findOne({ filter: { id } })) as Record<string, unknown> | null;
        if (recvRow && typeof recvRow.subjectId === 'string') {
          const checkDate = payload.paidAt || new Date().toISOString().slice(0, 10);
          await assertPeriodOpen(database, recvRow.subjectId, checkDate);
        }
        const user = actor(c);
        const result = await service.registerPayment(
          id,
          payload,
          policies(c),
          user,
        );
        if (recvRow && typeof recvRow.subjectId === 'string') {
          await recordFinanceAudit(database, {
            subjectId: recvRow.subjectId,
            entityType: 'sales_payment',
            entityId: id,
            entityNo:
              typeof recvRow.code === 'string' ? recvRow.code : undefined,
            action: 'settle',
            actorId: user.id,
            reason: payload.note ?? undefined,
            after: {
              amount: payload.amount,
              paidAt: payload.paidAt,
              method: payload.method,
              reference: payload.reference ?? null,
            },
          });
        }
        return c.json({ data: result }, 201);
      },
    );

    const root = new Hono();
    root.route('/', router);
    return root;
  });
