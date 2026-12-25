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
import { recordSystemAudit } from '../providers/finance-governance.js';
import {
  accessFor,
  assertFieldsWritable,
  redactRecord,
  redactRows,
} from '../providers/field-access.js';
import { businessDate } from '../providers/business-date.js';
import { productFutures } from '../providers/material-futures.js';
import {
  boardLayouts,
  catalog as boardCatalog,
} from '../providers/product-board.js';
import {
  loadProjectInputs,
  salesProjectCards,
} from '../providers/sales-project-cards.js';
import {
  dealQuery,
  salesDeals,
  predictSales,
} from '../providers/sales-deals.js';
import { symbols, futuresQuotes } from '../providers/sales-futures.js';
import {
  marketBoard,
  projectInventory,
  marketQuery,
  marketPublish,
  marketDecision,
  invitationInput,
  salesInvitation,
  optionsInput,
  uploadQuery,
  optionChange,
  limitInput,
  preparePublish,
  refreshOne,
  saveLimit,
  syncMarket,
  decideSale,
  uploadMarketFile,
  publicationOptions,
  changePublicationOptions,
} from '../providers/sales-market.js';
import {
  executionCompany,
  executionRepo,
} from '../providers/execution-access.js';
import { pageFieldPoliciesFor } from '../providers/page-field-visibility.js';
import { resourceFieldNames } from '../providers/field-catalog.js';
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
 * payment registration. Receivable writes require Finance management and
 * company scope. Read access alone never authorizes a collection.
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
      principal = (c: Context<Env>) => ({
        type: 'user',
        id: c.get('auth')!.user.id,
      }),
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
    for (const base of [
      '/sales/price-lists',
      '/sales/market',
      '/sales/receivables',
      '/sales/analytics',
      '/sales/futures',
    ]) {
      router.use(base, auth.required(), authz.middleware());
      router.use(`${base}/*`, auth.required(), authz.middleware());
    }

    const salesAccess = async (
      c: Context<Env>,
      subjectId: string,
      write = false,
    ) => {
      await executionCompany(database.connection(), subjectId, policies(c));
      const fp = await pageFieldPoliciesFor(
        database,
        principal(c),
        'sales-orders',
      );
      const price = accessFor(fp, 'execution.document.line', 'unitPrice');
      const visible =
        price !== 'hidden' &&
        accessFor(fp, 'execution.document', 'totalAmount') !== 'hidden';
      if (write && (!visible || price !== 'write'))
        return fail('STOCK_FORBIDDEN');
      return visible;
    };
    const receiptHeader = apiValidator(
      'header',
      z.object({ 'idempotency-key': z.string().min(1) }),
    );
    router.get(
      '/sales/market',
      allowed('read'),
      describe(
        'salesMarketView',
        'Product balances, warehouse pressure and authorized quote results',
        dataResponse(executionProjection),
      ),
      apiValidator('query', marketQuery),
      async (c) => {
        const { subjectId } = c.req.valid('query');
        const visible = await salesAccess(c, subjectId);
        const data = await marketBoard(
          database.connection(),
          subjectId,
          actor(c).id,
          policies(c),
          visible,
        );
        return c.json({ data: { ...data, visible } });
      },
    );
    router.get(
      '/sales/market/inventory',
      allowed('read'),
      describe(
        'salesProjectInventory',
        'Product stock and capacity for authorized sales projects',
        dataResponse(executionProjection),
      ),
      async (c) => {
        const [fp, orgFp] = await Promise.all([
          pageFieldPoliciesFor(database, principal(c), 'sales-orders'),
          pageFieldPoliciesFor(database, principal(c), 'organization-subjects'),
        ]);
        if (accessFor(fp, 'execution.document.line', 'quantity') === 'hidden')
          return fail('STOCK_FORBIDDEN');
        const showShortName =
          accessFor(orgFp, 'organization.subject', 'shortName') !== 'hidden';
        return c.json({
          data: await projectInventory(
            database.connection(),
            policies(c),
            showShortName,
          ),
        });
      },
    );
    const deals = async (c: Context<Env>, q: z.infer<typeof dealQuery>) => {
      if (!(await salesAccess(c, q.subjectId))) return fail('STOCK_FORBIDDEN');
      const [sales, finance] = await Promise.all(
        ['sales-orders', 'sales-receivables'].map((page) =>
          pageFieldPoliciesFor(database, principal(c), page),
        ),
      );
      if (accessFor(sales, 'execution.document.line', 'quantity') === 'hidden')
        return fail('STOCK_FORBIDDEN');
      const visible = (key: string) =>
        accessFor(finance, 'sales.receivable', key) !== 'hidden';
      return salesDeals(
        database.connection(),
        q,
        policies(c),
        {
          cash: ['amount', 'paid', 'outstanding', 'status', 'orderId'].every(
            visible,
          ),
          invoice: ['orderId', 'invoiceReference'].every(visible),
        },
        timeZone,
      );
    };
    router.get(
      '/sales/market/deals',
      allowed('read'),
      describe(
        'salesDealBoard',
        'Approved sales, posted movements and financial progress for one product',
        dataResponse(executionProjection),
      ),
      apiValidator('query', dealQuery),
      async (c) =>
        c.json({ data: (await deals(c, c.req.valid('query'))).board }),
    );
    router.post(
      '/sales/market/forecast',
      allowed('update'),
      describe(
        'salesDealForecast',
        'On-demand estimate using historical deals and futures closes',
        dataResponse(executionProjection),
      ),
      limit,
      apiValidator('json', dealQuery),
      async (c) => {
        const input = c.req.valid('json');
        await salesAccess(c, input.subjectId, true);
        const history = await deals(c, input);
        return c.json({
          data: {
            price: await predictSales(history),
            date: history.today,
            latest: history.board.latest,
          },
        });
      },
    );
    router.post(
      '/sales/market/capacity',
      allowed('read'),
      describe(
        'salesMarketCapacity',
        'Set warehouse capacity and upper warning threshold',
        dataResponse(z.object({ version: z.number() })),
      ),
      limit,
      receiptHeader,
      apiValidator('json', limitInput),
      async (c) => {
        const input = c.req.valid('json'),
          user = actor(c).id;
        const authorize = async () => {
          const permission = await c.get('authz').authorize({
            resource: { type: 'composite', id: 'warehouse.settings' },
            action: 'update',
          });
          if (permission.effect === 'deny' || !permission.conditions?.database)
            return fail('STOCK_FORBIDDEN');
          await executionCompany(
            database.connection(),
            input.subjectId,
            permission.conditions.database,
          );
          if (
            !(await executionRepo(
              database.connection(),
              'warehouses',
              permission.conditions.database,
            ).exists({
              filter: { id: input.warehouseId, subjectId: input.subjectId },
            }))
          )
            return fail('STOCK_FORBIDDEN');
          await salesAccess(c, input.subjectId);
        };
        const result = await executeIdempotentMutation({
          connection: database.connection(),
          key: c.req.valid('header')['idempotency-key'],
          principal: user,
          operation: 'sales/market/capacity/' + input.warehouseId,
          input,
          authorize,
          authorizeReplay: authorize,
          execute: (tx) => saveLimit(tx, input, user, policies(c)),
        });
        return c.json({ data: result.data });
      },
    );
    router.post(
      '/sales/market/upload',
      allowed('update'),
      describe(
        'salesMarketUpload',
        'Upload one product photo, video or attachment',
        dataResponse(executionProjection),
      ),
      apiValidator('query', uploadQuery),
      bodyLimit({ maxSize: 51 * 1024 * 1024 }),
      async (c) => {
        const input = c.req.valid('query');
        await salesAccess(c, input.subjectId, true);
        const form = await c.req.formData(),
          file = form.get('file');
        if (
          !file ||
          typeof file === 'string' ||
          form.getAll('file').length !== 1
        )
          return fail('MARKET_UPLOAD_FAILED');
        return c.json({
          data: await uploadMarketFile(input, actor(c).id, file),
        });
      },
    );
    router.get(
      '/sales/market/options',
      allowed('update'),
      describe(
        'salesMarketOptions',
        'Read active sales roles, addresses, labels and publication history',
        dataResponse(executionProjection),
      ),
      apiValidator('query', optionsInput),
      async (c) => {
        const input = c.req.valid('query');
        await salesAccess(c, input.subjectId, true);
        c.header('Cache-Control', 'no-store');
        return c.json({
          data: await publicationOptions(
            database.connection(),
            input,
            actor(c).id,
            policies(c),
          ),
        });
      },
    );
    router.post(
      '/sales/market/options',
      allowed('update'),
      limit,
      describe(
        'salesMarketChangeOptions',
        'Manage company addresses and historical sales labels',
        dataResponse(executionProjection),
      ),
      apiValidator('json', optionChange),
      async (c) => {
        const input = c.req.valid('json');
        await salesAccess(c, input.subjectId, true);
        return c.json({
          data: await changePublicationOptions(input, actor(c).id),
        });
      },
    );
    router.post(
      '/sales/market/publish',
      allowed('update'),
      describe(
        'salesMarketPublish',
        'Submit a metal lot for publication',
        dataResponse(z.object({ id: z.string() })),
      ),
      limit,
      receiptHeader,
      apiValidator('json', marketPublish),
      async (c) => {
        const input = c.req.valid('json'),
          user = actor(c).id;
        const authorize = async () => {
          await salesAccess(c, input.subjectId, true);
        };
        const result = await executeIdempotentMutation({
          connection: database.connection(),
          key: c.req.valid('header')['idempotency-key'],
          principal: user,
          operation: 'sales/market/publish/' + input.subjectId,
          input,
          authorize,
          authorizeReplay: authorize,
          execute: (tx) => preparePublish(tx, input, user, policies(c)),
        });
        await refreshOne(database, input.requestKey, input.subjectId);
        return c.json({ data: result.data });
      },
    );
    router.post(
      '/sales/market/sync',
      allowed('read'),
      describe(
        'salesMarketSync',
        'Synchronize active quote results for this company',
        dataResponse(z.object({ synced: z.boolean() })),
      ),
      limit,
      apiValidator('json', marketQuery),
      async (c) => {
        const { subjectId } = c.req.valid('json');
        if (!(await salesAccess(c, subjectId))) return fail('STOCK_FORBIDDEN');
        await syncMarket(database, subjectId);
        return c.json({ data: { synced: true } });
      },
    );
    router.post(
      '/sales/market/invitation',
      allowed('update'),
      describe(
        'salesMarketInvitation',
        'Get share materials for an open sales lot',
        dataResponse(executionProjection),
      ),
      limit,
      apiValidator('json', invitationInput),
      async (c) => {
        const input = c.req.valid('json');
        await salesAccess(c, input.subjectId, true);
        c.header('Cache-Control', 'no-store');
        return c.json({
          data: await salesInvitation(
            database.connection(),
            input,
            actor(c).id,
            policies(c),
          ),
        });
      },
    );
    router.post(
      '/sales/market/decision',
      allowed('update'),
      describe(
        'salesMarketDecision',
        'Accept or decline the current inquiry offer',
        dataResponse(
          z.object({ id: z.string(), decision: z.string().nullable() }),
        ),
      ),
      limit,
      apiValidator('json', marketDecision),
      async (c) => {
        const input = c.req.valid('json'),
          user = actor(c).id;
        await salesAccess(c, input.subjectId, true);
        const data = await decideSale(database, input, user, policies(c));
        await recordSystemAudit(database, {
          subjectId: input.subjectId,
          module: 'sales',
          entityType: 'salesMarketLot',
          entityId: input.id,
          action: 'update',
          actorId: user,
          summary: input.accept ? '询价申请出售' : '询价申请不成交',
          after: data,
        });
        return c.json({ data });
      },
    );
    router.get(
      '/sales/futures',
      allowed('read'),
      describe(
        'salesFuturesList',
        'Shared material futures benchmarks',
        dataResponse(executionProjection),
      ),
      apiValidator('query', z.object({ subjectId: z.string().uuid() })),
      async (c) => {
        const { subjectId } = c.req.valid('query');
        const conn = database.connection();
        await executionCompany(conn, subjectId, policies(c));
        const mappings = [...(await productFutures(conn)).values()]
          .filter((item) => item.symbol)
          .map(({ skuId, symbol }) => ({ skuId, symbol }));
        return c.json({ data: { symbols, mappings } });
      },
    );
    router.get(
      '/sales/futures/quotes',
      allowed('read'),
      describe(
        'salesFuturesQuotes',
        'Monthly futures closing price averages',
        dataResponse(executionProjection),
      ),
      apiValidator('query', z.object({ symbol: z.enum(symbols) })),
      async (c) =>
        c.json({
          data: { quotes: await futuresQuotes(c.req.valid('query').symbol) },
        }),
    );

    router.get(
      '/sales/analytics',
      allowedReceivable('read'),
      describe(
        'salesPriceQuantityAnalytics',
        'Longitudinal historical sales price/quantity trend and cross-company horizontal benchmark',
        dataResponse(executionProjection),
      ),
      apiValidator(
        'query',
        z.object({
          subjectId: z.string().uuid().optional(),
          scope: z.enum(['company', 'group']).optional(),
          boardDate: z.iso.date().optional(),
          months: z.coerce.number().int().min(3).max(24).default(6),
          skuId: z.string().uuid().optional(),
          customerId: z.string().uuid().optional(),
          metricMode: z.enum(['ordered', 'shipped']).default('ordered'),
        }),
      ),
      async (c): Promise<Response> => {
        const query = c.req.valid('query');
        const userPrincipal = principal(c);
        const fp = await pageFieldPoliciesFor(
          database,
          userPrincipal,
          'sales-orders',
        );
        const priceMasked =
          accessFor(fp, 'execution.document.line', 'unitPrice') === 'hidden' ||
          accessFor(fp, 'execution.document', 'totalAmount') === 'hidden';

        const [superAdmin, opsReadAll, finReadAll] = await Promise.all([
          isSuperAdmin(database, userPrincipal),
          c.get('authz').can({
            resource: { type: 'settings', id: 'operations' },
            action: 'readAll',
          }),
          c.get('authz').can({
            resource: { type: 'settings', id: 'finance' },
            action: 'readAll',
          }),
        ]);

        const conn = database.connection();
        const readAll = superAdmin || opsReadAll || finReadAll;
        const analyticsRepo = (collection: string) =>
          readAll
            ? conn.repository(collection)
            : executionRepo(conn, collection, policies(c));
        // Every benchmark, filter and total must start with the same authorized
        // rows. A grant for several companies still restricts the comparison.
        const findAll = async (
          collection: string,
          filter?: Record<string, unknown>,
          restrictToSales = false,
        ): Promise<Record<string, unknown>[]> => {
          const repo = restrictToSales
            ? executionRepo(conn, collection, policies(c))
            : analyticsRepo(collection);
          const rows: Record<string, unknown>[] = [];
          const chunk = 500;
          for (let offset = 0; offset < 20_000; offset += chunk) {
            const batch = await repo.findMany({
              ...(filter ? { filter: filter as never } : {}),
              limit: chunk,
              offset,
            });
            rows.push(...batch);
            if (batch.length < chunk) break;
          }
          return rows;
        };
        const [scopedCompanies, orgSubjectFp] = await Promise.all([
          findAll('orgSubjects', { status: 'active' }),
          pageFieldPoliciesFor(
            database,
            userPrincipal,
            'organization-subjects',
          ),
        ]);
        const canShowShortName =
          accessFor(orgSubjectFp, 'organization.subject', 'shortName') !==
          'hidden';
        const textOf = (v: unknown) => (typeof v === 'string' ? v : '');
        const companyNameById = new Map<string, string>();
        const companyShortNameById = new Map<string, string>();
        for (const co of scopedCompanies) {
          const cid = textOf(co.id);
          if (!cid) continue;
          companyNameById.set(
            cid,
            textOf(co.name) || textOf(co.code) || cid.slice(0, 8),
          );
          const shortName = canShowShortName ? textOf(co.shortName).trim() : '';
          if (shortName) companyShortNameById.set(cid, shortName);
        }

        const accessibleCompanyIds = new Set(companyNameById.keys());
        if (
          !accessibleCompanyIds.size ||
          (query.subjectId && !accessibleCompanyIds.has(query.subjectId))
        ) {
          return fail('STOCK_FORBIDDEN');
        }
        const ownCompany = await currentCompanyForUser(
          database,
          timeZone,
          userPrincipal,
        );
        // Employment can choose a default among existing grants only.
        const canCompareAllCompanies = readAll || accessibleCompanyIds.size > 1;
        const requestedSubjectId =
          query.subjectId ??
          (ownCompany && accessibleCompanyIds.has(ownCompany)
            ? ownCompany
            : accessibleCompanyIds.size === 1
              ? textOf(scopedCompanies[0].id)
              : null);
        const effectiveScope: 'company' | 'group' =
          query.scope === 'group' && canCompareAllCompanies
            ? 'group'
            : requestedSubjectId
              ? 'company'
              : canCompareAllCompanies
                ? 'group'
                : 'company';
        const effectiveSubjectId =
          effectiveScope === 'company' ? requestedSubjectId : null;

        // Build current & previous month buckets in business timezone (Asia/Shanghai)
        const todayBiz = query.boardDate ?? businessDate(timeZone);
        const [todayYear, todayMonth] = todayBiz.split('-').map(Number);
        const buildMonths = (
          endOffsetBack: number,
          count: number,
        ): string[] => {
          const out: string[] = [];
          for (let i = count - 1; i >= 0; i--) {
            const d = new Date(
              Date.UTC(todayYear, todayMonth - 1 - endOffsetBack - i, 1),
            );
            out.push(
              `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
            );
          }
          return out;
        };
        const monthKeys = buildMonths(0, query.months);
        const prevMonthKeys = buildMonths(query.months, query.months);
        const currentMonthSet = new Set(monthKeys);
        const prevMonthSet = new Set(prevMonthKeys);
        const earliestMonth = prevMonthKeys[0] ?? monthKeys[0] ?? '2026-01';
        const midpointMonth =
          monthKeys[Math.floor(monthKeys.length / 2)] ?? monthKeys[0] ?? '';

        const [allOrders, allLines, allPartners] = await Promise.all([
          findAll('salesOrders'),
          findAll('salesOrderLines'),
          findAll('businessPartners'),
        ]);

        const partnerNameById = new Map<string, string>();
        for (const p of allPartners) {
          const pid = textOf(p.id);
          if (pid) partnerNameById.set(pid, textOf(p.name) || textOf(p.code));
        }

        type OrderInfo = {
          id: string;
          subjectId: string;
          partnerId: string;
          partnerName: string;
          occurredOn: string;
          month: string;
        };
        const orderById = new Map<string, OrderInfo>();
        for (const o of allOrders) {
          const status = textOf(o.status);
          if (status === 'cancelled' || status === 'draft') continue;
          const occurredOn = textOf(o.occurredOn).slice(0, 10);
          if (query.boardDate && occurredOn > todayBiz) continue;
          const month = occurredOn.slice(0, 7);
          if (!month || month < earliestMonth) continue;
          const oid = textOf(o.id);
          const sid = textOf(o.subjectId);
          if (!accessibleCompanyIds.has(sid)) continue;
          const pid = textOf(o.partnerId);
          let snapName = '';
          if (o.partnerSnapshot && typeof o.partnerSnapshot === 'object') {
            snapName = textOf(
              (o.partnerSnapshot as Record<string, unknown>).name,
            );
          }
          orderById.set(oid, {
            id: oid,
            subjectId: sid,
            partnerId: pid,
            partnerName:
              partnerNameById.get(pid) || snapName || pid.slice(0, 8),
            occurredOn,
            month,
          });
        }

        const parseSnapshot = (raw: unknown): Record<string, unknown> => {
          if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
            return raw as Record<string, unknown>;
          }
          if (typeof raw === 'string') {
            try {
              const parsed: unknown = JSON.parse(raw);
              if (
                parsed &&
                typeof parsed === 'object' &&
                !Array.isArray(parsed)
              ) {
                return parsed as Record<string, unknown>;
              }
            } catch {
              return {};
            }
          }
          return {};
        };

        type NormLine = {
          orderId: string;
          subjectId: string;
          partnerId: string;
          partnerName: string;
          occurredOn: string;
          month: string;
          skuId: string;
          skuCode: string;
          skuName: string;
          specification: string;
          unitName: string;
          qty: number;
          unitPrice: number | null; // normalized per base unit
          amount: number | null;
        };

        const normLines: NormLine[] = [];
        for (const l of allLines) {
          if (textOf(l.status) === 'cancelled') continue;
          const order = orderById.get(textOf(l.orderId));
          if (!order || textOf(l.subjectId) !== order.subjectId) continue;
          const rawQty = Number(l.quantity) || 0;
          const baseQty = Number(l.baseQuantity) || rawQty;
          const shippedBase = Math.max(
            0,
            (Number(l.fulfilledQuantity) || 0) -
              (Number(l.returnedQuantity) || 0),
          );
          const qty = query.metricMode === 'shipped' ? shippedBase : baseQty;
          if (qty <= 0) continue;

          const rawUnitPrice =
            (typeof l.unitPrice === 'string' && l.unitPrice.trim() !== '') ||
            typeof l.unitPrice === 'number'
              ? Number(l.unitPrice)
              : null;
          const validRawPrice =
            rawUnitPrice !== null &&
            Number.isFinite(rawUnitPrice) &&
            rawUnitPrice >= 0
              ? rawUnitPrice
              : null;
          const lineOrderedAmount =
            validRawPrice !== null && rawQty > 0
              ? rawQty * validRawPrice
              : null;
          const normUnitPrice =
            lineOrderedAmount !== null && baseQty > 0
              ? lineOrderedAmount / baseQty
              : validRawPrice;
          const amount = normUnitPrice !== null ? qty * normUnitPrice : null;

          const snap = parseSnapshot(l.materialSnapshot);
          const skuId = textOf(l.skuId);
          const skuCode = textOf(snap.code);
          const skuName =
            textOf(snap.name) ||
            textOf(snap.standardName) ||
            skuCode ||
            skuId.slice(0, 8);
          const specification = textOf(snap.specification);
          const unitName =
            textOf(snap.baseUnitName) || textOf(snap.unitName) || '';

          normLines.push({
            orderId: order.id,
            subjectId: order.subjectId,
            partnerId: order.partnerId,
            partnerName: order.partnerName,
            occurredOn: order.occurredOn,
            month: order.month,
            skuId,
            skuCode,
            skuName,
            specification,
            unitName,
            qty,
            unitPrice: normUnitPrice,
            amount,
          });
        }

        const inScope = (line: NormLine) =>
          effectiveScope === 'group'
            ? accessibleCompanyIds.has(line.subjectId)
            : line.subjectId === effectiveSubjectId;

        // Collect SKU & Customer filter options from current window
        const skuOptMap = new Map<
          string,
          {
            id: string;
            code: string;
            name: string;
            specification: string;
            unitName: string;
            totalQty: number;
            orderIds: Set<string>;
          }
        >();
        const customerOptMap = new Map<
          string,
          { id: string; name: string; orderIds: Set<string> }
        >();

        for (const line of normLines) {
          if (!currentMonthSet.has(line.month)) continue;
          if (line.skuId) {
            const cur = skuOptMap.get(line.skuId) ?? {
              id: line.skuId,
              code: line.skuCode,
              name: line.skuName,
              specification: line.specification,
              unitName: line.unitName,
              totalQty: 0,
              orderIds: new Set<string>(),
            };
            cur.totalQty += line.qty;
            cur.orderIds.add(line.orderId);
            skuOptMap.set(line.skuId, cur);
          }
          if (inScope(line) && line.partnerId) {
            const cur = customerOptMap.get(line.partnerId) ?? {
              id: line.partnerId,
              name: line.partnerName,
              orderIds: new Set<string>(),
            };
            cur.orderIds.add(line.orderId);
            customerOptMap.set(line.partnerId, cur);
          }
        }

        const skuOptions = [...skuOptMap.values()]
          .sort((a, b) => b.totalQty - a.totalQty)
          .map((s) => ({
            id: s.id,
            code: s.code,
            name: s.name,
            specification: s.specification,
            unitName: s.unitName,
            totalQty: Number(s.totalQty.toFixed(2)),
            orderCount: s.orderIds.size,
          }));

        const customerOptions = [...customerOptMap.values()]
          .sort((a, b) => b.orderIds.size - a.orderIds.size)
          .map((cu) => ({
            id: cu.id,
            name: cu.name,
            orderCount: cu.orderIds.size,
          }));

        const selectedSkuOpt = query.skuId
          ? (skuOptions.find((s) => s.id === query.skuId) ?? null)
          : null;

        // 1. Group-wide monthly benchmark & current-window company comparison (filtered by skuId only)
        // Equal base units do not make different products comparable.
        const groupProducts = new Set<string>();
        const scopeProducts = new Set<string>();
        const groupMonthAgg = new Map<
          string,
          { pricedQty: number; amount: number }
        >();
        for (const mk of monthKeys) {
          groupMonthAgg.set(mk, { pricedQty: 0, amount: 0 });
        }

        type CompBucket = {
          subjectId: string;
          companyName: string;
          orderIds: Set<string>;
          qty: number;
          pricedQty: number;
          amount: number;
          minPrice: number | null;
          maxPrice: number | null;
        };
        const compMap = new Map<string, CompBucket>();
        let groupTotalQty = 0;
        let groupPricedQty = 0;
        let groupTotalAmount = 0;

        // Group SKU average price map (for SKU breakdown comparison)
        const groupSkuPriceMap = new Map<
          string,
          { pricedQty: number; amount: number }
        >();

        for (const line of normLines) {
          if (!currentMonthSet.has(line.month)) continue;
          if (line.skuId && line.amount !== null) {
            const gs = groupSkuPriceMap.get(line.skuId) ?? {
              pricedQty: 0,
              amount: 0,
            };
            gs.pricedQty += line.qty;
            gs.amount += line.amount;
            groupSkuPriceMap.set(line.skuId, gs);
          }
          if (query.skuId && line.skuId !== query.skuId) continue;

          groupProducts.add(line.skuId);
          groupTotalQty += line.qty;
          if (line.amount !== null && line.unitPrice !== null) {
            groupPricedQty += line.qty;
            groupTotalAmount += line.amount;
            const gm = groupMonthAgg.get(line.month);
            if (gm) {
              gm.pricedQty += line.qty;
              gm.amount += line.amount;
            }
          }

          const cb = compMap.get(line.subjectId) ?? {
            subjectId: line.subjectId,
            companyName:
              companyNameById.get(line.subjectId) || line.subjectId.slice(0, 8),
            orderIds: new Set<string>(),
            qty: 0,
            pricedQty: 0,
            amount: 0,
            minPrice: null,
            maxPrice: null,
          };
          cb.orderIds.add(line.orderId);
          cb.qty += line.qty;
          if (line.amount !== null && line.unitPrice !== null) {
            cb.pricedQty += line.qty;
            cb.amount += line.amount;
            cb.minPrice =
              cb.minPrice === null
                ? line.unitPrice
                : Math.min(cb.minPrice, line.unitPrice);
            cb.maxPrice =
              cb.maxPrice === null
                ? line.unitPrice
                : Math.max(cb.maxPrice, line.unitPrice);
          }
          compMap.set(line.subjectId, cb);
        }

        const singleGroupProduct =
          groupProducts.size === 1 && !groupProducts.has('');
        const groupAvgPrice =
          singleGroupProduct && groupPricedQty > 0
            ? groupTotalAmount / groupPricedQty
            : null;

        const round2 = (n: number) => Number(n.toFixed(2));
        const round1 = (n: number) => Number(n.toFixed(1));

        const companyComparison = [...compMap.values()]
          .sort((a, b) => b.qty - a.qty)
          .map((cb) => {
            const avg =
              singleGroupProduct && cb.pricedQty > 0
                ? cb.amount / cb.pricedQty
                : null;
            const diff =
              avg !== null && groupAvgPrice !== null
                ? avg - groupAvgPrice
                : null;
            const pct =
              diff !== null && groupAvgPrice !== null && groupAvgPrice > 0
                ? (diff / groupAvgPrice) * 100
                : null;
            const shortName = companyShortNameById.get(cb.subjectId);
            return {
              subjectId: cb.subjectId,
              companyName: shortName || cb.companyName,
              ...(shortName
                ? { shortName, fullCompanyName: cb.companyName }
                : {}),
              isCurrentCompany:
                Boolean(effectiveSubjectId) &&
                cb.subjectId === effectiveSubjectId,
              canDrillDown: accessibleCompanyIds.has(cb.subjectId),
              orderCount: cb.orderIds.size,
              quantity: round2(cb.qty),
              amount: priceMasked ? null : round2(cb.amount),
              avgUnitPrice: priceMasked || avg === null ? null : round2(avg),
              minUnitPrice:
                priceMasked || !singleGroupProduct || cb.minPrice === null
                  ? null
                  : round2(cb.minPrice),
              maxUnitPrice:
                priceMasked || !singleGroupProduct || cb.maxPrice === null
                  ? null
                  : round2(cb.maxPrice),
              vsGroupPriceDiff:
                priceMasked || diff === null ? null : round2(diff),
              vsGroupPricePct: priceMasked || pct === null ? null : round1(pct),
              shareOfGroupQtyPct:
                groupTotalQty > 0 ? round1((cb.qty / groupTotalQty) * 100) : 0,
            };
          });

        // 2. Scoped longitudinal trend (current + previous period for PoP delta)
        type MonthBucket = {
          month: string;
          qty: number;
          pricedQty: number;
          amount: number;
          minPrice: number | null;
          maxPrice: number | null;
          orderIds: Set<string>;
        };
        const monthBuckets = new Map<string, MonthBucket>();
        for (const mk of monthKeys) {
          monthBuckets.set(mk, {
            month: mk,
            qty: 0,
            pricedQty: 0,
            amount: 0,
            minPrice: null,
            maxPrice: null,
            orderIds: new Set<string>(),
          });
        }

        let currQty = 0;
        let currPricedQty = 0;
        let currAmount = 0;
        let currMinPrice: number | null = null;
        let currMaxPrice: number | null = null;
        const currOrderIds = new Set<string>();

        let prevQty = 0;
        let prevPricedQty = 0;
        let prevAmount = 0;

        // SKU breakdown within selected scope (ignoring query.skuId so user can switch SKUs from the table)
        type SkuRollup = {
          skuId: string;
          skuCode: string;
          skuName: string;
          unitName: string;
          qty: number;
          pricedQty: number;
          amount: number;
          orderIds: Set<string>;
          latestDate: string;
          latestPrice: number | null;
          earlyPricedQty: number;
          earlyAmount: number;
          latePricedQty: number;
          lateAmount: number;
        };
        const skuRollupMap = new Map<string, SkuRollup>();
        const unitCountMap = new Map<string, number>();

        for (const line of normLines) {
          if (!inScope(line)) continue;
          if (query.customerId && line.partnerId !== query.customerId) continue;

          if (currentMonthSet.has(line.month) && line.skuId) {
            const sr = skuRollupMap.get(line.skuId) ?? {
              skuId: line.skuId,
              skuCode: line.skuCode,
              skuName: line.skuName,
              unitName: line.unitName,
              qty: 0,
              pricedQty: 0,
              amount: 0,
              orderIds: new Set<string>(),
              latestDate: '',
              latestPrice: null,
              earlyPricedQty: 0,
              earlyAmount: 0,
              latePricedQty: 0,
              lateAmount: 0,
            };
            sr.qty += line.qty;
            sr.orderIds.add(line.orderId);
            if (line.amount !== null && line.unitPrice !== null) {
              sr.pricedQty += line.qty;
              sr.amount += line.amount;
              if (line.occurredOn >= sr.latestDate) {
                sr.latestDate = line.occurredOn;
                sr.latestPrice = line.unitPrice;
              }
              if (line.month < midpointMonth) {
                sr.earlyPricedQty += line.qty;
                sr.earlyAmount += line.amount;
              } else {
                sr.latePricedQty += line.qty;
                sr.lateAmount += line.amount;
              }
            }
            skuRollupMap.set(line.skuId, sr);
          }

          if (query.skuId && line.skuId !== query.skuId) continue;

          scopeProducts.add(line.skuId);
          if (currentMonthSet.has(line.month)) {
            currQty += line.qty;
            currOrderIds.add(line.orderId);
            if (line.unitName) {
              unitCountMap.set(
                line.unitName,
                (unitCountMap.get(line.unitName) ?? 0) + 1,
              );
            }
            const mb = monthBuckets.get(line.month);
            if (mb) {
              mb.qty += line.qty;
              mb.orderIds.add(line.orderId);
            }
            if (line.amount !== null && line.unitPrice !== null) {
              currPricedQty += line.qty;
              currAmount += line.amount;
              currMinPrice =
                currMinPrice === null
                  ? line.unitPrice
                  : Math.min(currMinPrice, line.unitPrice);
              currMaxPrice =
                currMaxPrice === null
                  ? line.unitPrice
                  : Math.max(currMaxPrice, line.unitPrice);
              if (mb) {
                mb.pricedQty += line.qty;
                mb.amount += line.amount;
                mb.minPrice =
                  mb.minPrice === null
                    ? line.unitPrice
                    : Math.min(mb.minPrice, line.unitPrice);
                mb.maxPrice =
                  mb.maxPrice === null
                    ? line.unitPrice
                    : Math.max(mb.maxPrice, line.unitPrice);
              }
            }
          } else if (prevMonthSet.has(line.month)) {
            prevQty += line.qty;
            if (line.amount !== null) {
              prevPricedQty += line.qty;
              prevAmount += line.amount;
            }
          }
        }

        const pctDelta = (curr: number, prev: number): number | null => {
          if (prev <= 0) return null;
          return round1(((curr - prev) / prev) * 100);
        };

        const singleScopeProduct =
          scopeProducts.size === 1 && !scopeProducts.has('');
        const currAvgPrice =
          singleScopeProduct && currPricedQty > 0
            ? currAmount / currPricedQty
            : null;
        const prevAvgPrice =
          singleScopeProduct && prevPricedQty > 0
            ? prevAmount / prevPricedQty
            : null;

        const dominantUnit =
          selectedSkuOpt?.unitName ||
          [...unitCountMap.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ||
          '';

        const monthlyTrend = monthKeys.map((mk) => {
          const mb = monthBuckets.get(mk)!;
          const gm = groupMonthAgg.get(mk);
          const avg =
            singleScopeProduct && mb.pricedQty > 0
              ? mb.amount / mb.pricedQty
              : null;
          const gAvg =
            singleGroupProduct && gm && gm.pricedQty > 0
              ? gm.amount / gm.pricedQty
              : null;
          return {
            month: mk,
            quantity: round2(mb.qty),
            amount: priceMasked ? null : round2(mb.amount),
            avgUnitPrice: priceMasked || avg === null ? null : round2(avg),
            minUnitPrice:
              priceMasked || !singleScopeProduct || mb.minPrice === null
                ? null
                : round2(mb.minPrice),
            maxUnitPrice:
              priceMasked || !singleScopeProduct || mb.maxPrice === null
                ? null
                : round2(mb.maxPrice),
            orderCount: mb.orderIds.size,
            groupAvgUnitPrice:
              priceMasked || gAvg === null ? null : round2(gAvg),
          };
        });

        const skuBreakdown = [...skuRollupMap.values()]
          .sort((a, b) => b.qty - a.qty)
          .slice(0, 30)
          .map((sr) => {
            const avg = sr.pricedQty > 0 ? sr.amount / sr.pricedQty : null;
            const gs = groupSkuPriceMap.get(sr.skuId);
            const gAvg =
              gs && gs.pricedQty > 0 ? gs.amount / gs.pricedQty : null;
            const vsGrp =
              avg !== null && gAvg !== null && gAvg > 0
                ? round1(((avg - gAvg) / gAvg) * 100)
                : null;
            const earlyAvg =
              sr.earlyPricedQty > 0 ? sr.earlyAmount / sr.earlyPricedQty : null;
            const lateAvg =
              sr.latePricedQty > 0 ? sr.lateAmount / sr.latePricedQty : null;
            const priceTrendPct =
              earlyAvg !== null && lateAvg !== null && earlyAvg > 0
                ? round1(((lateAvg - earlyAvg) / earlyAvg) * 100)
                : null;
            return {
              skuId: sr.skuId,
              skuCode: sr.skuCode,
              skuName: sr.skuName,
              unitName: sr.unitName,
              quantity: round2(sr.qty),
              amount: priceMasked ? null : round2(sr.amount),
              avgUnitPrice: priceMasked || avg === null ? null : round2(avg),
              groupAvgUnitPrice:
                priceMasked || gAvg === null ? null : round2(gAvg),
              vsGroupPricePct: priceMasked ? null : vsGrp,
              orderCount: sr.orderIds.size,
              latestUnitPrice:
                priceMasked || sr.latestPrice === null
                  ? null
                  : round2(sr.latestPrice),
              priceTrendPct: priceMasked ? null : priceTrendPct,
            };
          });

        // Cards lead to order pages. Broader financial/operational benchmark
        // permissions must not turn into additional sales company choices.
        const showCards =
          query.scope !== 'group' &&
          !query.skuId &&
          !query.customerId &&
          query.metricMode === 'ordered';
        const showShortName = showCards && canShowShortName;
        const projects = showCards
          ? (readAll
              ? await findAll('orgSubjects', { status: 'active' }, true)
              : scopedCompanies
            )
              .filter(
                (co) =>
                  co.type === 'company' &&
                  accessibleCompanyIds.has(textOf(co.id)),
              )
              .map((co) => {
                const sn = showShortName ? textOf(co.shortName).trim() : '';
                return {
                  id: textOf(co.id),
                  name: textOf(co.name),
                  code: textOf(co.code),
                  ...(sn ? { shortName: sn } : {}),
                };
              })
          : [];

        const projectIds = projects.map((project) => project.id);
        let productionIds: string[] = [];
        if (projectIds.length && !priceMasked) {
          const [
            prodAll,
            prodRead,
            opsRead,
            prodFields,
            shiftFields,
            opsFields,
          ] = await Promise.all([
            c.get('authz').can({
              resource: { type: 'settings', id: 'production' },
              action: 'readAll',
            }),
            c.get('authz').can({
              resource: { type: 'settings', id: 'production' },
              action: 'read',
            }),
            c.get('authz').can({
              resource: { type: 'settings', id: 'operations' },
              action: 'read',
            }),
            pageFieldPoliciesFor(database, userPrincipal, 'production-report'),
            pageFieldPoliciesFor(
              database,
              userPrincipal,
              'production-shift-reports',
            ),
            pageFieldPoliciesFor(
              database,
              userPrincipal,
              'operations-overview',
            ),
          ]);
          const quantitiesVisible =
            accessFor(prodFields, 'production.report.material', 'quantity') !==
              'hidden' &&
            accessFor(
              shiftFields,
              'production.shiftReport',
              'processedQuantity',
            ) !== 'hidden' &&
            ['processed', 'metal', 'sand'].every(
              (key) =>
                accessFor(opsFields, 'operations.overview', key) !== 'hidden',
            );
          if (quantitiesVisible && (superAdmin || prodRead || opsRead)) {
            productionIds = projectIds.filter(
              (id) => superAdmin || prodAll || opsReadAll || id === ownCompany,
            );
          }
        }
        const boards =
          query.boardDate && !priceMasked
            ? await boardLayouts(conn, projectIds)
            : null;
        const boardItems = boards
          ? await boardCatalog(conn, [
              ...new Set(
                [...boards.values()].flatMap(
                  (board) =>
                    board.layout?.products
                      .filter((p) => p.visible)
                      .map((p) => p.id) ?? [],
                ),
              ),
            ])
          : [];
        const inputs = await loadProjectInputs(
          conn,
          priceMasked ? [] : projectIds,
          query.boardDate ? [] : productionIds,
          monthKeys[0] + '-01',
          todayBiz,
        );
        return c.json({
          data: {
            ...(boards
              ? {
                  boards: Object.fromEntries(boards),
                  boardItems,
                  boardLinks: Object.fromEntries(inputs.links),
                  boardTypes: Object.fromEntries(inputs.productTypes),
                }
              : {}),
            projectCards: showCards
              ? salesProjectCards(
                  projects,
                  monthKeys,
                  normLines,
                  priceMasked,
                  inputs,
                )
              : [],
            months: query.months,
            scope: effectiveScope,
            subjectId: effectiveSubjectId,
            metricMode: query.metricMode,
            priceMasked,
            canCompareAllCompanies,
            selectedSku: selectedSkuOpt
              ? {
                  id: selectedSkuOpt.id,
                  code: selectedSkuOpt.code,
                  name: selectedSkuOpt.name,
                  unitName: selectedSkuOpt.unitName,
                }
              : null,
            skuOptions,
            customerOptions,
            summary: {
              totalQty: round2(currQty),
              prevPeriodQty: round2(prevQty),
              qtyChangePct: pctDelta(currQty, prevQty),
              totalAmount: priceMasked ? null : round2(currAmount),
              prevPeriodAmount: priceMasked ? null : round2(prevAmount),
              amountChangePct: priceMasked
                ? null
                : pctDelta(currAmount, prevAmount),
              avgUnitPrice:
                priceMasked || currAvgPrice === null
                  ? null
                  : round2(currAvgPrice),
              prevAvgUnitPrice:
                priceMasked || prevAvgPrice === null
                  ? null
                  : round2(prevAvgPrice),
              priceChangePct:
                priceMasked || currAvgPrice === null || prevAvgPrice === null
                  ? null
                  : pctDelta(currAvgPrice, prevAvgPrice),
              minUnitPrice:
                priceMasked || !singleScopeProduct || currMinPrice === null
                  ? null
                  : round2(currMinPrice),
              maxUnitPrice:
                priceMasked || !singleScopeProduct || currMaxPrice === null
                  ? null
                  : round2(currMaxPrice),
              orderCount: currOrderIds.size,
              groupAvgUnitPrice:
                priceMasked || groupAvgPrice === null
                  ? null
                  : round2(groupAvgPrice),
              vsGroupPricePct:
                priceMasked ||
                currAvgPrice === null ||
                groupAvgPrice === null ||
                groupAvgPrice <= 0
                  ? null
                  : round1(
                      ((currAvgPrice - groupAvgPrice) / groupAvgPrice) * 100,
                    ),
              unitName: dominantUnit,
            },
            monthlyTrend,
            companyComparison,
            skuBreakdown,
          },
        });
      },
    );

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
        const fp = await pageFieldPoliciesFor(
          database,
          principal(c),
          'sales-price-lists',
        );
        return c.json({
          data: redactRows(data, fp, 'sales.priceList'),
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
      async (c) => {
        const payload = c.req.valid('json');
        const fp = await pageFieldPoliciesFor(
          database,
          principal(c),
          'sales-price-lists',
        );
        const catalogFields = await resourceFieldNames(
          database,
          'sales.priceList',
        );
        assertFieldsWritable(
          fp,
          'sales.priceList',
          catalogFields.filter(
            (f) => (payload as Record<string, unknown>)[f] !== undefined,
          ),
        );
        const user = actor(c);
        const created = await service.createPriceList(
          payload,
          policies(c),
          user,
        );
        await recordSystemAudit(database, {
          subjectId: payload.subjectId,
          module: 'sales',
          entityType: 'salesPriceList',
          entityId: typeof created.id === 'string' ? created.id : null,
          action: 'create',
          actorId: user.id,
          summary: `新增客户价格表（单价 ${payload.unitPrice}）`,
          after: created,
        });
        return c.json(
          {
            data: redactRecord(created, fp, 'sales.priceList'),
          },
          201,
        );
      },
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
      async (c) => {
        const id = c.req.valid('param').id;
        const payload = c.req.valid('json');
        const fp = await pageFieldPoliciesFor(
          database,
          principal(c),
          'sales-price-lists',
        );
        const catalogFields = await resourceFieldNames(
          database,
          'sales.priceList',
        );
        assertFieldsWritable(
          fp,
          'sales.priceList',
          catalogFields.filter(
            (f) => (payload as Record<string, unknown>)[f] !== undefined,
          ),
        );
        const user = actor(c);
        const updated = await service.updatePriceList(
          id,
          payload,
          policies(c),
          user,
        );
        await recordSystemAudit(database, {
          subjectId:
            typeof updated.subjectId === 'string' ? updated.subjectId : null,
          module: 'sales',
          entityType: 'salesPriceList',
          entityId: id,
          action: 'update',
          actorId: user.id,
          summary: `调整客户价格表 ${id}`,
          after: updated,
        });
        return c.json({
          data: redactRecord(updated, fp, 'sales.priceList'),
        });
      },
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
      async (c) => {
        const id = c.req.valid('param').id;
        const user = actor(c);
        const disabled = await service.disablePriceList(
          id,
          c.req.valid('json'),
          policies(c),
          user,
        );
        await recordSystemAudit(database, {
          subjectId:
            typeof disabled.subjectId === 'string' ? disabled.subjectId : null,
          module: 'sales',
          entityType: 'salesPriceList',
          entityId: id,
          action: 'disable',
          actorId: user.id,
          summary: `停用客户价格表 ${id}`,
          after: disabled,
        });
        return c.json({ data: disabled });
      },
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
        const [rows, orgFp] = await Promise.all([
          database.repository('orgSubjects').withPolicy(policy).findMany({
            filter: { status: 'active' },
            limit: 500,
          }),
          pageFieldPoliciesFor(database, principal(c), 'organization-subjects'),
        ]);
        const showShortName =
          accessFor(orgFp, 'organization.subject', 'shortName') !== 'hidden';
        const str = (v: unknown) => (typeof v === 'string' ? v : '');
        const items = rows
          .filter((row) => str(row.type) === 'company')
          .map((row) => {
            const shortName = showShortName ? str(row.shortName).trim() : '';
            return {
              id: str(row.id),
              code: str(row.code),
              name: str(row.name),
              ...(shortName ? { shortName } : {}),
            };
          });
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
        if (!orgPolicy || orgPolicy.read === false)
          return fail('STOCK_FORBIDDEN');
        const company = await database
          .repository('orgSubjects')
          .withPolicy(orgPolicy)
          .findOne({ filter: { id: query.subjectId, status: 'active' } });
        if (!company) return fail('STOCK_FORBIDDEN');
        const [partners, rolePolicies, companyScopes] = await Promise.all([
          database
            .repository('businessPartners')
            .findMany({ filter: { status: 'active' }, limit: 500 }),
          database.repository('partnerRolePolicies').findMany({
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
        const fp = await pageFieldPoliciesFor(
          database,
          principal(c),
          'sales-receivables',
        );
        return c.json({
          data: redactRows(data, fp, 'sales.receivable').map((row) => {
            if (
              fp.some(
                (p) =>
                  p.resource === 'sales.receivable' &&
                  p.access === 'hidden' &&
                  [
                    'customerId',
                    'customer',
                    'documentId',
                    'document',
                    'currency',
                    'amount',
                    'paid',
                    'paidAmount',
                    'outstanding',
                  ].includes(p.field),
              )
            ) {
              delete row.shipmentOutstanding;
            }
            return row;
          }),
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
      async (c) => {
        const fp = await pageFieldPoliciesFor(
          database,
          principal(c),
          'sales-receivables',
        );
        const data = redactRecord(
          await service.receivable(c.req.valid('param').id, policies(c)),
          fp,
          'sales.receivable',
        );
        if (
          fp.some(
            (p) =>
              p.resource === 'sales.receivable' &&
              p.access === 'hidden' &&
              [
                'customerId',
                'customer',
                'documentId',
                'document',
                'currency',
                'amount',
                'paid',
                'paidAmount',
                'outstanding',
              ].includes(p.field),
          )
        ) {
          delete data.shipmentOutstanding;
        }
        return c.json({ data });
      },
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
      async (c) => {
        const id = c.req.valid('param').id;
        const payload = c.req.valid('json');
        const fp = await pageFieldPoliciesFor(
          database,
          principal(c),
          'sales-receivables',
        );
        const catalogFields = await resourceFieldNames(
          database,
          'sales.receivable',
        );
        assertFieldsWritable(
          fp,
          'sales.receivable',
          catalogFields.filter(
            (f) => (payload as Record<string, unknown>)[f] !== undefined,
          ),
        );
        const user = actor(c);
        const updated = await service.updateReceivable(
          id,
          payload,
          policies(c),
          user,
        );
        await recordSystemAudit(database, {
          subjectId:
            typeof updated.subjectId === 'string' ? updated.subjectId : null,
          module: 'sales',
          entityType: 'salesReceivable',
          entityId: id,
          action: 'update',
          actorId: user.id,
          summary: `更新销售应收账款 ${id}`,
          after: updated,
        });
        return c.json({
          data: redactRecord(updated, fp, 'sales.receivable'),
        });
      },
    );
    router.post(
      '/sales/receivables/:id/payments',
      allowedReceivable('update'),
      limit,
      describe(
        'salesReceivablePaymentCreate',
        'Register a collection or recover its original receipt (replayed) by request key or line and receipt reference',
        dataResponse(executionProjection),
        true,
      ),
      apiValidator('param', executionParams),
      apiValidator('json', paymentCreate),
      async (c) => {
        const { id } = c.req.valid('param');
        const payload = c.req.valid('json');
        const user = actor(c);
        const result = await service.registerPayment(
          id,
          payload,
          policies(c),
          user,
        );
        const fp = await pageFieldPoliciesFor(
          database,
          principal(c),
          'sales-receivables',
        );
        return c.json(
          { data: redactRecord(result, fp, 'sales.receivable') },
          201,
        );
      },
    );

    const root = new Hono();
    root.route('/', router);
    return root;
  });
