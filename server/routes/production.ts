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
import { inAppNotificationStoreToken } from '@nocobase/app-plugin-notification-in-app/server';
import {
  enforceDirectApproveStageGate,
  onApprovalDecided,
  onApprovalSubmitted,
} from '../providers/approval-orchestrator.js';
import { databaseManagerToken } from '@nocobase/db';
import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { accessFor } from '../providers/field-access.js';
import { pageFieldPoliciesFor } from '../providers/page-field-visibility.js';
import { resourceFieldNames } from '../providers/field-catalog.js';
import { warehouseServiceToken } from '../providers/execution.js';
import type { WarehouseAccess } from '../providers/warehouse-service.js';
import {
  cancelShiftReportStockDocuments,
  syncShiftReportConsumeOutbounds,
  syncShiftReportInbounds,
} from '../providers/production-stock-sync.js';
import {
  assertPeriodOpen,
  recordFinanceAudit,
} from '../providers/finance-governance.js';
import {
  attendanceQuery,
  attendanceSave,
  attendanceSummaryQuery,
  downtimeCancel,
  downtimeClose,
  downtimeInput,
  downtimeParams,
  downtimeQuery,
  equipmentInput,
  equipmentParams,
  equipmentQuery,
  equipmentUpdate,
  maintenanceInput,
  maintenanceParams,
  maintenancePlanInput,
  maintenancePlanParams,
  maintenancePlanQuery,
  maintenancePlanUpdate,
  maintenanceQuery,
  maintenanceUpdate,
  overtimeCandidatesQuery,
  overtimeDecision,
  overtimeInput,
  overtimeParams,
  overtimeQuery,
  productionReportQuery,
  productionReportSave,
  productionScheduleId,
  productionScheduleParams,
  productionScheduleSave,
  shiftBalanceInput,
  shiftAttendanceBackfill,
  shiftReportInput,
  shiftReportInputCreate,
  shiftReportInputDelete,
  shiftReportInputParams,
  shiftReportInputUpdate,
  shiftReportMutation,
  shiftReportParams,
  shiftReportQuery,
  shiftReportUpdate,
  shiftReportVoid,
  unitSetupInput,
  unitSetupParams,
} from '../providers/production-model.js';
import {
  ProductionError,
  type ProductionScope,
  productionServiceToken,
} from '../providers/production-service.js';

type Env = AuthEnv & AuthorizationEnv;
const errors = {
  ...apiErrorResponses,
  '400': apiErrorResponse(400),
  '403': apiErrorResponse(403),
  '404': apiErrorResponse(404),
  '409': apiErrorResponse(409),
};
const object = z.record(z.string(), z.unknown());

function toApiError(error: ProductionError) {
  const status =
    error.code === 'PRODUCTION_FORBIDDEN'
      ? 'PERMISSION_DENIED'
      : error.code === 'PRODUCTION_NOT_FOUND'
        ? 'NOT_FOUND'
        : error.code === 'PRODUCTION_CONFLICT'
          ? 'ABORTED'
          : 'INVALID_ARGUMENT';
  return new ApiError({
    status,
    domain: 'production',
    reason: error.code,
    message: error.message,
  });
}

const materialResource = 'production.report.material';

export const productionRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const service = app.container.resolve(productionServiceToken);
    const database = app.container.resolve(databaseManagerToken);
    // Apply the same policy to the live stock lookup and the saved snapshot.
    const visibleReport = async (
      data: Awaited<ReturnType<typeof service.getReport>>,
      policies: Awaited<ReturnType<typeof pageFieldPoliciesFor>>,
    ) => {
      const hiddenFields = new Set(
        (await resourceFieldNames(database, materialResource)).filter(
          (field) => accessFor(policies, materialResource, field) === 'hidden',
        ),
      );
      for (const line of [
        ...data.materials,
        ...(data.report?.materials ?? []),
      ]) {
        for (const field of hiddenFields) {
          const row = line as unknown as Record<string, unknown>;
          if (!(field in row)) continue;
          row[field] = field === 'quantity' ? '0' : null;
        }
      }
      if (
        data.report &&
        (hiddenFields.has('quantity') ||
          accessFor(policies, 'production.report.shift', 'notes') === 'hidden')
      ) {
        data.report.balanceHistory = [];
        data.report.balance.unexplained = null;
      }
      if (
        data.report &&
        ['status', 'absenceReason'].some(
          (key) =>
            accessFor(policies, 'production.report.attendance', key) ===
            'hidden',
        )
      )
        data.report.attendanceBackfills = [];

      return {
        ...data,
        canReadBookQuantity: !hiddenFields.has('bookQuantity'),
      };
    };
    const inAppStore = app.container.has(inAppNotificationStoreToken)
      ? app.container.resolve(inAppNotificationStoreToken)
      : undefined;
    const warehouse = app.container.resolve(warehouseServiceToken);
    const auth = app.container.resolve(authenticationToken);
    const authz = app.container.resolve(authorizationToken);
    const router = new Hono<Env>();
    for (const path of [
      '/options',
      '/companies',
      '/report-context',
      '/report',
      '/attendance',
      '/attendance-summary',
      '/setup',
      '/setup/:unitId',
      '/schedules',
      '/schedules/:id/publish',
      '/equipment',
      '/equipment/:id',
      '/maintenance-orders',
      '/maintenance-orders/:id',
      '/maintenance-plans',
      '/maintenance-plans/:id',
      '/maintenance-plans/:id/generate',
      '/overtime',
      '/overtime/candidates',
      '/overtime/:id/decision',
      '/downtime-events',
      '/downtime-events/:id/close',
      '/downtime-events/:id/cancel',
      '/shift-reports',
      '/shift-reports/:id',
      '/shift-reports/:id/confirm',
      '/shift-reports/:id/balance',
      '/shift-reports/:id/attendance',
      '/shift-reports/:id/void',
      '/shift-reports/:id/reopen',
      '/shift-reports/:id/inbound',
      '/shift-reports/:id/input-options',
      '/shift-reports/:id/inputs',
      '/shift-reports/:id/inputs/:inputId',
    ])
      router.use(path, auth.required(), authz.middleware());
    const actor = (c: Context<Env>) => ({
      type: 'user',
      id: c.get('auth')!.user.id,
    });
    const scoped = async (c: Context<Env>): Promise<ProductionScope> => {
      const context = c.get('authz');
      const result = async (action: string) =>
        (
          await context.authorize({
            resource: { type: 'settings', id: 'production' },
            action,
          })
        ).effect === 'permit';
      return {
        readAll: await result('readAll'),
        manage: await result('manage'),
        approve: await result('approve'),
      };
    };
    const allowed = (action: 'read' | 'manage' | 'approve') =>
      createMiddleware<Env>(async (c, next) => {
        const result = await c.get('authz').authorize({
          resource: { type: 'settings', id: 'production' },
          action,
        });
        if (result.effect !== 'permit')
          throw new ProductionError(
            'PRODUCTION_FORBIDDEN',
            'PERMISSION_DENIED',
          );
        await next();
      });
    const shiftReportPolicyAccess = async (c: Context<Env>) => {
      const policies = await pageFieldPoliciesFor(
        database,
        actor(c),
        'production-shift-reports',
      );
      const hideNotes =
        accessFor(policies, 'production.shiftReport', 'notes') === 'hidden';
      const canViewBalance =
        !hideNotes &&
        ['processedQuantity', 'metalQuantity', 'sandQuantity'].every(
          (key) =>
            accessFor(policies, 'production.shiftReport', key) !== 'hidden',
        );
      return { canViewBalance, hideNotes };
    };
    const canViewShiftBalance = async (c: Context<Env>) =>
      (await shiftReportPolicyAccess(c)).canViewBalance;
    const describe = (
      operationId: string,
      summary: string,
      response: ReturnType<typeof dataResponse>,
    ) =>
      describeRoute({
        operationId,
        summary,
        tags: ['Production'],
        responses: { '200': response, ...errors },
      });
    router.onError((error, c) => {
      if (error instanceof ProductionError)
        return apiErrorHandler(toApiError(error), c);
      return apiErrorHandler(error, c);
    });

    router.get(
      '/options',
      allowed('read'),
      describe(
        'productionOptions',
        'Read production units and companies',
        dataResponse(object),
      ),
      async (c) =>
        c.json({ data: await service.options(actor(c), await scoped(c)) }),
    );

    router.get(
      '/report-context',
      allowed('read'),
      describe(
        'productionReportContext',
        'Read the reporting identity and the shift in progress',
        dataResponse(object),
      ),
      async (c) =>
        c.json({
          data: await service.reportContext(actor(c), await scoped(c)),
        }),
    );

    router.get(
      '/report',
      allowed('read'),
      describe(
        'productionReport',
        'Read one unit shift with attendance, downtime and overtime',
        dataResponse(object),
      ),
      apiValidator('query', productionReportQuery),
      async (c) => {
        const data = await service.getReport(
          actor(c),
          c.req.valid('query'),
          await scoped(c),
        );
        const policies = await pageFieldPoliciesFor(
          database,
          {
            type: 'user',
            id: c.get('auth')!.user.id,
          },
          'production-report',
        );
        return c.json({ data: await visibleReport(data, policies) });
      },
    );

    router.put(
      '/report',
      allowed('manage'),
      describe(
        'productionReportSave',
        'Submit a unit shift with its report, attendance, downtime and overtime',
        dataResponse(object),
      ),
      apiValidator('json', productionReportSave),
      async (c) => {
        const input = c.req.valid('json');
        const policies = await pageFieldPoliciesFor(
          database,
          {
            type: 'user',
            id: c.get('auth')!.user.id,
          },
          'production-report',
        );
        const quantityWritable =
          accessFor(policies, materialResource, 'quantity') === 'write';
        const stockWritable =
          accessFor(policies, materialResource, 'stockQuantity') === 'write';
        for (const line of input.report?.materials ?? []) {
          if (!quantityWritable && line.quantity !== undefined) {
            throw new ApiError({
              status: 'PERMISSION_DENIED',
              domain: 'production',
              reason: 'FIELD_NOT_WRITABLE',
              message: 'quantity is not writable for this account',
            });
          }
          if (!stockWritable && line.stockQuantity !== undefined) {
            throw new ApiError({
              status: 'PERMISSION_DENIED',
              domain: 'production',
              reason: 'FIELD_NOT_WRITABLE',
              message: 'stockQuantity is not writable for this account',
            });
          }
        }
        return c.json({
          data: await visibleReport(
            await service.submitReport(actor(c), input, await scoped(c)),
            policies,
          ),
        });
      },
    );

    router.get(
      '/companies',
      allowed('read'),
      describe(
        'productionCompanies',
        'List companies available to production',
        dataResponse(object),
      ),
      async (c) => {
        const options = await service.options(actor(c), await scoped(c));
        const companySubjects = options.subjects.filter(
          (subject) => subject.type === 'company',
        );
        const subjectIds = companySubjects.map((subject) => subject.id);
        const shortNames = new Map<string, string | null>();
        if (subjectIds.length) {
          const rows = await database.repository('orgSubjects').findMany({
            filter: (f) => f.or(subjectIds.map((id) => f.string('id').eq(id))),
            limit: subjectIds.length,
          });
          for (const row of rows) {
            const id = typeof row.id === 'string' ? row.id : '';
            if (!id) continue;
            const raw =
              typeof row.shortName === 'string' ? row.shortName.trim() : '';
            shortNames.set(id, raw || null);
          }
        }
        const items = companySubjects.map((subject) => ({
          id: subject.id,
          code: subject.code,
          name: subject.name,
          shortName: shortNames.get(subject.id) ?? null,
        }));
        return c.json({
          data: items,
          meta: { total: items.length, page: 1, pageSize: items.length },
        });
      },
    );

    router.get(
      '/attendance',
      allowed('read'),
      describe(
        'productionAttendance',
        'Read attendance roster for a production unit and shift',
        dataResponse(object),
      ),
      apiValidator('query', attendanceQuery),
      async (c) =>
        c.json({
          data: await service.roster(
            actor(c),
            c.req.valid('query'),
            await scoped(c),
          ),
        }),
    );

    router.get(
      '/setup',
      allowed('read'),
      describe(
        'productionSetup',
        'Read production unit profiles and output mappings',
        dataResponse(object),
      ),
      async (c) =>
        c.json({ data: await service.setup(actor(c), await scoped(c)) }),
    );

    router.put(
      '/setup/:unitId',
      allowed('approve'),
      describe(
        'productionSetupSave',
        'Save a production unit profile and output SKU mappings',
        dataResponse(object),
      ),
      apiValidator('param', unitSetupParams),
      apiValidator('json', unitSetupInput),
      async (c) =>
        c.json({
          data: await service.saveUnitSetup(
            actor(c),
            c.req.valid('param').unitId,
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.put(
      '/attendance',
      allowed('manage'),
      describe(
        'productionAttendanceSave',
        'Save attendance and overtime for a production unit and shift',
        dataResponse(object),
      ),
      apiValidator('json', attendanceSave),
      async (c) =>
        c.json({
          data: await service.save(
            actor(c),
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.get(
      '/schedules',
      allowed('read'),
      describe(
        'productionSchedule',
        'Read a production shift schedule and its candidates',
        dataResponse(object),
      ),
      apiValidator('query', productionScheduleParams),
      async (c) =>
        c.json({
          data: await service.getSchedule(
            actor(c),
            c.req.valid('query'),
            await scoped(c),
          ),
        }),
    );

    router.put(
      '/schedules',
      allowed('approve'),
      describe(
        'productionScheduleSave',
        'Save a draft production shift schedule',
        dataResponse(object),
      ),
      apiValidator('json', productionScheduleSave),
      async (c) =>
        c.json({
          data: await service.saveSchedule(
            actor(c),
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.post(
      '/schedules/:id/publish',
      allowed('approve'),
      describe(
        'productionSchedulePublish',
        'Publish a production shift schedule',
        dataResponse(object),
      ),
      apiValidator('param', productionScheduleId),
      async (c) =>
        c.json({
          data: await service.publishSchedule(
            actor(c),
            c.req.valid('param').id,
            await scoped(c),
          ),
        }),
    );

    router.get(
      '/downtime-events',
      allowed('read'),
      describe(
        'productionDowntimeEvents',
        'List production downtime events',
        dataResponse(object),
      ),
      apiValidator('query', downtimeQuery),
      async (c) =>
        c.json({
          data: await service.listDowntimeEvents(
            actor(c),
            c.req.valid('query'),
            await scoped(c),
          ),
        }),
    );

    router.post(
      '/downtime-events',
      allowed('manage'),
      describe(
        'productionCreateDowntimeEvent',
        'Report a production downtime event',
        dataResponse(object),
      ),
      apiValidator('json', downtimeInput),
      async (c) =>
        c.json(
          {
            data: await service.createDowntimeEvent(
              actor(c),
              c.req.valid('json'),
              await scoped(c),
            ),
          },
          201,
        ),
    );

    router.post(
      '/downtime-events/:id/close',
      allowed('manage'),
      describe(
        'productionCloseDowntimeEvent',
        'Close a production downtime event',
        dataResponse(object),
      ),
      apiValidator('param', downtimeParams),
      apiValidator('json', downtimeClose),
      async (c) =>
        c.json({
          data: await service.closeDowntimeEvent(
            actor(c),
            c.req.valid('param').id,
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.post(
      '/downtime-events/:id/cancel',
      allowed('manage'),
      describe(
        'productionCancelDowntimeEvent',
        'Cancel a production downtime event',
        dataResponse(object),
      ),
      apiValidator('param', downtimeParams),
      apiValidator('json', downtimeCancel),
      async (c) =>
        c.json({
          data: await service.cancelDowntimeEvent(
            actor(c),
            c.req.valid('param').id,
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.get(
      '/shift-reports',
      allowed('read'),
      describe(
        'productionShiftReports',
        'List production shift reports for a unit',
        dataResponse(object),
      ),
      apiValidator('query', shiftReportQuery),
      async (c) => {
        const data = await service.listShiftReports(
          actor(c),
          c.req.valid('query'),
          await scoped(c),
        );
        const { canViewBalance, hideNotes } = await shiftReportPolicyAccess(c);
        if (!canViewBalance || hideNotes) {
          for (const row of data.data) {
            if (!canViewBalance) row.balance.unexplained = null;
            if (hideNotes) row.notes = null;
          }
        }
        return c.json({ data });
      },
    );

    router.get(
      '/shift-reports/:id',
      allowed('read'),
      describe(
        'productionShiftReport',
        'Read a production shift report with output snapshots',
        dataResponse(object),
      ),
      apiValidator('param', shiftReportParams),
      async (c) => {
        const scope = await scoped(c);
        const { canViewBalance, hideNotes } = await shiftReportPolicyAccess(c);
        const data = await service.getShiftReport(
          actor(c),
          c.req.valid('param').id,
          scope,
          canViewBalance,
        );
        if (hideNotes) data.notes = null;
        return c.json({ data });
      },
    );

    router.post(
      '/shift-reports/:id/attendance',
      allowed('manage'),
      describe(
        'productionShiftAttendanceBackfill',
        'Add missing attendance to a confirmed shift without replacing existing entries',
        dataResponse(object),
      ),
      apiValidator('param', shiftReportParams),
      apiValidator('json', shiftAttendanceBackfill),
      async (c) => {
        const user = actor(c);
        const policies = await pageFieldPoliciesFor(
          database,
          user,
          'production-report',
        );
        if (
          ['status', 'absenceReason'].some(
            (key) =>
              accessFor(policies, 'production.report.attendance', key) !==
              'write',
          )
        )
          throw new ProductionError(
            'PRODUCTION_FORBIDDEN',
            'PERMISSION_DENIED',
          );
        const data = await service.backfillAttendance(
          user,
          c.get('auth')!.user.name || user.id,
          c.req.valid('param').id,
          c.req.valid('json'),
          await scoped(c),
        );
        return c.json({ data });
      },
    );

    router.post(
      '/shift-reports/:id/balance',
      allowed('read'),
      describe(
        'productionShiftBalance',
        'Record or review the dry mass reconciliation of a confirmed shift',
        dataResponse(object),
      ),
      apiValidator('param', shiftReportParams),
      apiValidator('json', shiftBalanceInput),
      async (c) => {
        const input = c.req.valid('json');
        const scope = await scoped(c);
        const user = actor(c);
        if (input.action === 'submit') {
          const policies = await pageFieldPoliciesFor(
            database,
            user,
            'production-report',
          );
          if (
            !scope.manage ||
            accessFor(policies, materialResource, 'quantity') !== 'write' ||
            accessFor(policies, 'production.report.shift', 'notes') !== 'write'
          )
            throw new ProductionError(
              'PRODUCTION_FORBIDDEN',
              'PERMISSION_DENIED',
            );
        } else if (!scope.approve || !(await canViewShiftBalance(c))) {
          throw new ProductionError(
            'PRODUCTION_FORBIDDEN',
            'PERMISSION_DENIED',
          );
        }
        const data = await service.recordBalance(
          user,
          c.get('auth')!.user.name || user.id,
          c.req.valid('param').id,
          input,
          scope,
        );
        return c.json({ data });
      },
    );

    router.get(
      '/shift-reports/:id/input-options',
      allowed('read'),
      describe(
        'productionShiftReportInputOptions',
        'List materials and posted issue documents available as shift report inputs',
        dataResponse(object),
      ),
      apiValidator('param', shiftReportParams),
      async (c) =>
        c.json({
          data: await service.shiftReportInputOptions(
            actor(c),
            c.req.valid('param').id,
            await scoped(c),
          ),
        }),
    );

    router.post(
      '/shift-reports/:id/inputs',
      allowed('manage'),
      describe(
        'productionShiftReportInputCreate',
        'Add a manual or issue-linked material input to a draft shift report',
        dataResponse(object),
      ),
      apiValidator('param', shiftReportParams),
      apiValidator('json', shiftReportInputCreate),
      async (c) =>
        c.json({
          data: await service.addShiftReportInput(
            actor(c),
            c.req.valid('param').id,
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.patch(
      '/shift-reports/:id/inputs/:inputId',
      allowed('manage'),
      describe(
        'productionShiftReportInputUpdate',
        'Correct a manual material input on a draft shift report',
        dataResponse(object),
      ),
      apiValidator('param', shiftReportInputParams),
      apiValidator('json', shiftReportInputUpdate),
      async (c) =>
        c.json({
          data: await service.updateShiftReportInput(
            actor(c),
            c.req.valid('param').id,
            c.req.valid('param').inputId,
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.delete(
      '/shift-reports/:id/inputs/:inputId',
      allowed('manage'),
      describe(
        'productionShiftReportInputDelete',
        'Remove an unlinked input from a draft shift report',
        dataResponse(object),
      ),
      apiValidator('param', shiftReportInputParams),
      apiValidator('json', shiftReportInputDelete),
      async (c) =>
        c.json({
          data: await service.removeShiftReportInput(
            actor(c),
            c.req.valid('param').id,
            c.req.valid('param').inputId,
            c.req.valid('json').version,
            await scoped(c),
          ),
        }),
    );

    router.post(
      '/shift-reports',
      allowed('manage'),
      describe(
        'productionShiftReportCreate',
        'Create a draft production shift report',
        dataResponse(object),
      ),
      apiValidator('json', shiftReportInput),
      async (c) =>
        c.json({
          data: await service.createShiftReport(
            actor(c),
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.put(
      '/shift-reports/:id',
      allowed('manage'),
      describe(
        'productionShiftReportUpdate',
        'Update a draft production shift report',
        dataResponse(object),
      ),
      apiValidator('param', shiftReportParams),
      apiValidator('json', shiftReportUpdate),
      async (c) =>
        c.json({
          data: await service.updateShiftReport(
            actor(c),
            c.req.valid('param').id,
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.post(
      '/shift-reports/:id/confirm',
      allowed('approve'),
      describe(
        'productionShiftReportConfirm',
        'Confirm a shift report and snapshot its material outputs',
        dataResponse(object),
      ),
      apiValidator('param', shiftReportParams),
      apiValidator('json', shiftReportMutation),
      async (c): Promise<Response> => {
        const { id } = c.req.valid('param');
        const reportRow = (await database
          .repository('prdShiftReports')
          .findOne({ filter: { id } })) as Record<string, unknown> | null;
        if (
          reportRow &&
          typeof reportRow.subjectId === 'string' &&
          typeof reportRow.reportDate === 'string'
        ) {
          await assertPeriodOpen(
            database,
            reportRow.subjectId,
            reportRow.reportDate,
          );
        }
        const user = actor(c);
        const scope = await scoped(c);
        const authUser = c.get('auth')!.user;
        const actorName =
          (typeof authUser.name === 'string' && authUser.name) ||
          (typeof authUser.email === 'string' ? authUser.email : '');
        const gate = await enforceDirectApproveStageGate(database, {
          domain: 'shift_report',
          entityId: id,
          actorUserId: String(authUser.id),
          actorName,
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
              status: 'submitted',
              stageAdvanced: gate.stageAdvanced,
              nextStageName: gate.nextStageName,
            },
          });
        }
        await service.confirmShiftReport(
          user,
          id,
          c.req.valid('json').version,
          scope,
        );
        // Auto-generate multi-warehouse production receipt(s) and feedstock /
        // auxiliary consumption outbound(s) sequentially on confirmation (avoid
        // parallel warehouse masterLock contention on SQLite single-conn pool).
        const inboundResult = await syncShiftReportInbounds({
          database,
          service,
          warehouse,
          actor: user,
          reportId: id,
          scope,
        });
        const outboundResult = await syncShiftReportConsumeOutbounds({
          database,
          warehouse,
          actor: user,
          reportId: id,
          allowEmpty: true,
        });
        const data = await service.getShiftReport(user, id, scope);
        if (reportRow && typeof reportRow.subjectId === 'string') {
          await recordFinanceAudit(database, {
            subjectId: reportRow.subjectId,
            entityType: 'shift_report',
            entityId: id,
            action: 'create',
            actorId: user.id,
            after: {
              status: 'confirmed',
              reportDate: reportRow.reportDate,
              inboundDocumentIds: inboundResult.documentIds,
              outboundDocumentIds: outboundResult.documentIds,
            },
          });
        }
        const reportSid =
          reportRow && typeof reportRow.subjectId === 'string'
            ? reportRow.subjectId
            : null;
        await onApprovalDecided(database, {
          domain: 'shift_report',
          entityId: id,
          subjectId: reportSid,
          code:
            reportRow && typeof reportRow.reportDate === 'string'
              ? `${reportRow.reportDate}-${typeof reportRow.shift === 'string' ? reportRow.shift : ''}`
              : id.slice(0, 8),
          title:
            (reportRow &&
              typeof reportRow.notes === 'string' &&
              reportRow.notes) ||
            '生产班报确认',
          action: 'approve',
          actorUserId: String(authUser.id),
          actorName,
          onBehalfOfUserId: gate.onBehalfOfUserId,
          onBehalfOfName: gate.onBehalfOfName,
          detailUrl: `/functions/production/shift-reports${reportSid ? `?subjectId=${encodeURIComponent(reportSid)}` : ''}`,
          initiatorUserId:
            reportRow && typeof reportRow.enteredBy === 'string'
              ? reportRow.enteredBy
              : null,
          inAppStore,
        });
        return c.json({ data });
      },
    );

    router.post(
      '/shift-reports/:id/void',
      allowed('approve'),
      describe(
        'productionShiftReportVoid',
        'Void a confirmed shift report before its inbound receipt is posted',
        dataResponse(object),
      ),
      apiValidator('param', shiftReportParams),
      apiValidator('json', shiftReportVoid),
      async (c) => {
        const { id } = c.req.valid('param');
        const reportRow = (await database
          .repository('prdShiftReports')
          .findOne({ filter: { id } })) as Record<string, unknown> | null;
        if (
          reportRow &&
          typeof reportRow.subjectId === 'string' &&
          typeof reportRow.reportDate === 'string'
        ) {
          await assertPeriodOpen(
            database,
            reportRow.subjectId,
            reportRow.reportDate,
          );
        }
        const user = actor(c);
        const payload = c.req.valid('json');
        const scope = await scoped(c);
        // Validate void preconditions and collect linked unposted stock
        // documents before mutating anything; posted documents still block void.
        const prepared = await service.prepareShiftReportVoid(
          user,
          id,
          payload,
          scope,
        );
        await cancelShiftReportStockDocuments({
          database,
          warehouse,
          actor: user,
          subjectId: prepared.subjectId,
          reportId: id,
          reportVersion: payload.version,
          reason: payload.reason,
          documents: prepared.cancellableDocuments,
        });
        const data = await service.voidShiftReport(user, id, payload, scope);
        if (reportRow && typeof reportRow.subjectId === 'string') {
          await recordFinanceAudit(database, {
            subjectId: reportRow.subjectId,
            entityType: 'shift_report',
            entityId: id,
            action: 'void',
            actorId: user.id,
            reason:
              typeof payload.reason === 'string' ? payload.reason : undefined,
            after: {
              status: 'void',
              reportDate: reportRow.reportDate,
              cancelledStockDocumentIds: prepared.cancellableDocuments.map(
                (doc) => doc.id,
              ),
            },
          });
        }
        const authUser = c.get('auth')!.user;
        const actorName =
          (typeof authUser.name === 'string' && authUser.name) ||
          (typeof authUser.email === 'string' ? authUser.email : '');
        const reportSid =
          reportRow && typeof reportRow.subjectId === 'string'
            ? reportRow.subjectId
            : null;
        await onApprovalDecided(database, {
          domain: 'shift_report',
          entityId: id,
          subjectId: reportSid,
          code:
            reportRow && typeof reportRow.reportDate === 'string'
              ? `${reportRow.reportDate}-${typeof reportRow.shift === 'string' ? reportRow.shift : ''}`
              : id.slice(0, 8),
          title:
            (reportRow &&
              typeof reportRow.notes === 'string' &&
              reportRow.notes) ||
            '生产班报作废',
          action: 'cancel',
          actorUserId: String(authUser.id),
          actorName,
          comment: typeof payload.reason === 'string' ? payload.reason : null,
          detailUrl: `/functions/production/shift-reports${reportSid ? `?subjectId=${encodeURIComponent(reportSid)}` : ''}`,
          initiatorUserId:
            reportRow && typeof reportRow.enteredBy === 'string'
              ? reportRow.enteredBy
              : null,
          inAppStore,
        });
        return c.json({ data });
      },
    );

    router.post(
      '/shift-reports/:id/reopen',
      allowed('approve'),
      describe(
        'productionShiftReportReopen',
        'Reopen a voided shift report as a draft for correction',
        dataResponse(object),
      ),
      apiValidator('param', shiftReportParams),
      apiValidator('json', shiftReportMutation),
      async (c): Promise<Response> => {
        const { id } = c.req.valid('param');
        const reportRow = (await database
          .repository('prdShiftReports')
          .findOne({ filter: { id } })) as Record<string, unknown> | null;
        if (
          reportRow &&
          typeof reportRow.subjectId === 'string' &&
          typeof reportRow.reportDate === 'string'
        ) {
          await assertPeriodOpen(
            database,
            reportRow.subjectId,
            reportRow.reportDate,
          );
        }
        return c.json({
          data: await service.reopenShiftReport(
            actor(c),
            id,
            c.req.valid('json').version,
            await scoped(c),
          ),
        });
      },
    );

    router.post(
      '/shift-reports/:id/inbound',
      allowed('manage'),
      describe(
        'productionShiftReportInbound',
        'Create a warehouse production-receipt draft from a confirmed shift report',
        dataResponse(object),
      ),
      apiValidator('param', shiftReportParams),
      async (c) => {
        const reportId = c.req.valid('param').id;
        const reportRow = (await database
          .repository('prdShiftReports')
          .findOne({ filter: { id: reportId } })) as Record<
          string,
          unknown
        > | null;
        if (
          reportRow &&
          typeof reportRow.subjectId === 'string' &&
          typeof reportRow.reportDate === 'string'
        ) {
          await assertPeriodOpen(
            database,
            reportRow.subjectId,
            reportRow.reportDate,
          );
        }
        const [create, receipt] = await Promise.all([
          c.get('authz').authorize({
            resource: { type: 'composite', id: 'warehouse.documents' },
            action: 'create',
          }),
          c.get('authz').authorize({
            resource: { type: 'composite', id: 'warehouse.documents' },
            action: 'productionReceipt',
          }),
        ]);
        const scope = await scoped(c);
        const hasExplicitWarehouse =
          create.effect !== 'deny' &&
          receipt.effect !== 'deny' &&
          Boolean(create.conditions?.database) &&
          Boolean(receipt.conditions?.database);
        const explicitAccess: WarehouseAccess | null = hasExplicitWarehouse
          ? {
              policies: create.conditions!.database!,
              types: { productionReceipt: receipt.conditions!.database! },
            }
          : null;
        await syncShiftReportInbounds({
          database,
          service,
          warehouse,
          actor: actor(c),
          reportId,
          scope,
          explicitAccess,
        });
        return c.json({
          data: await service.getShiftReport(actor(c), reportId, scope),
        });
      },
    );

    router.get(
      '/equipment',
      allowed('read'),
      describe(
        'productionEquipment',
        'List production equipment for a company or unit',
        dataResponse(object),
      ),
      apiValidator('query', equipmentQuery),
      async (c) =>
        c.json({
          data: await service.listEquipment(
            actor(c),
            c.req.valid('query'),
            await scoped(c),
          ),
        }),
    );

    router.post(
      '/equipment',
      allowed('manage'),
      describe(
        'productionEquipmentCreate',
        'Create a production equipment record',
        dataResponse(object),
      ),
      apiValidator('json', equipmentInput),
      async (c) =>
        c.json({
          data: await service.createEquipment(
            actor(c),
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.patch(
      '/equipment/:id',
      allowed('manage'),
      describe(
        'productionEquipmentUpdate',
        'Update a production equipment record',
        dataResponse(object),
      ),
      apiValidator('param', equipmentParams),
      apiValidator('json', equipmentUpdate),
      async (c) =>
        c.json({
          data: await service.updateEquipment(
            actor(c),
            c.req.valid('param').id,
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.get(
      '/maintenance-plans',
      allowed('read'),
      describe(
        'productionMaintenancePlans',
        'List preventive maintenance and inspection plans',
        dataResponse(object),
      ),
      apiValidator('query', maintenancePlanQuery),
      async (c) =>
        c.json({
          data: await service.listMaintenancePlans(
            actor(c),
            c.req.valid('query'),
            await scoped(c),
          ),
        }),
    );

    router.post(
      '/maintenance-plans',
      allowed('manage'),
      describe(
        'productionMaintenancePlanCreate',
        'Create a preventive maintenance or inspection plan',
        dataResponse(object),
      ),
      apiValidator('json', maintenancePlanInput),
      async (c) =>
        c.json({
          data: await service.createMaintenancePlan(
            actor(c),
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.patch(
      '/maintenance-plans/:id',
      allowed('manage'),
      describe(
        'productionMaintenancePlanUpdate',
        'Update a maintenance plan or pause it',
        dataResponse(object),
      ),
      apiValidator('param', maintenancePlanParams),
      apiValidator('json', maintenancePlanUpdate),
      async (c) =>
        c.json({
          data: await service.updateMaintenancePlan(
            actor(c),
            c.req.valid('param').id,
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.post(
      '/maintenance-plans/:id/generate',
      allowed('manage'),
      describe(
        'productionMaintenancePlanGenerate',
        'Create an open maintenance order from a due plan',
        dataResponse(object),
      ),
      apiValidator('param', maintenancePlanParams),
      async (c) =>
        c.json({
          data: await service.generatePlanOrder(
            actor(c),
            c.req.valid('param').id,
            await scoped(c),
          ),
        }),
    );

    router.get(
      '/maintenance-orders',
      allowed('read'),
      describe(
        'productionMaintenanceOrders',
        'List repair and maintenance orders',
        dataResponse(object),
      ),
      apiValidator('query', maintenanceQuery),
      async (c) =>
        c.json({
          data: await service.listMaintenanceOrders(
            actor(c),
            c.req.valid('query'),
            await scoped(c),
          ),
        }),
    );

    router.post(
      '/maintenance-orders',
      allowed('manage'),
      describe(
        'productionMaintenanceOrderCreate',
        'Report a repair or maintenance order',
        dataResponse(object),
      ),
      apiValidator('json', maintenanceInput),
      async (c) =>
        c.json({
          data: await service.createMaintenanceOrder(
            actor(c),
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.patch(
      '/maintenance-orders/:id',
      allowed('manage'),
      describe(
        'productionMaintenanceOrderUpdate',
        'Update maintenance status and completion details',
        dataResponse(object),
      ),
      apiValidator('param', maintenanceParams),
      apiValidator('json', maintenanceUpdate),
      async (c) =>
        c.json({
          data: await service.updateMaintenanceOrder(
            actor(c),
            c.req.valid('param').id,
            c.req.valid('json'),
            await scoped(c),
          ),
        }),
    );

    router.get(
      '/attendance-summary',
      allowed('read'),
      describe(
        'productionAttendanceSummary',
        'Monthly attendance and approved overtime summary by person',
        dataResponse(object),
      ),
      apiValidator('query', attendanceSummaryQuery),
      async (c) =>
        c.json({
          data: await service.attendanceSummary(
            actor(c),
            c.req.valid('query'),
            await scoped(c),
          ),
        }),
    );

    router.get(
      '/overtime',
      allowed('read'),
      describe(
        'productionOvertime',
        'List production overtime requests',
        dataResponse(object),
      ),
      apiValidator('query', overtimeQuery),
      async (c) =>
        c.json({
          data: await service.listOvertime(
            actor(c),
            c.req.valid('query'),
            await scoped(c),
          ),
        }),
    );

    router.get(
      '/overtime/candidates',
      allowed('read'),
      describe(
        'productionOvertimeCandidates',
        'List production people available for overtime on a date',
        dataResponse(object),
      ),
      apiValidator('query', overtimeCandidatesQuery),
      async (c) =>
        c.json({
          data: await service.overtimeCandidates(
            actor(c),
            c.req.valid('query'),
            await scoped(c),
          ),
        }),
    );

    router.post(
      '/overtime',
      allowed('manage'),
      describe(
        'productionOvertimeCreate',
        'Submit a production overtime request',
        dataResponse(object),
      ),
      apiValidator('json', overtimeInput),
      async (c) => {
        const created = await service.createOvertime(
          actor(c),
          c.req.valid('json'),
          await scoped(c),
        );
        const rec = created as unknown as Record<string, unknown>;
        const id = typeof rec.id === 'string' ? rec.id : '';
        const sid = typeof rec.subjectId === 'string' ? rec.subjectId : null;
        const authUser = c.get('auth')!.user;
        const actorName =
          (typeof authUser.name === 'string' && authUser.name) ||
          (typeof authUser.email === 'string' ? authUser.email : '');
        if (id) {
          await onApprovalSubmitted(database, {
            domain: 'overtime',
            entityId: id,
            subjectId: sid,
            code:
              typeof rec.requestNo === 'string' && rec.requestNo
                ? rec.requestNo
                : id.slice(0, 8),
            title:
              (typeof rec.reason === 'string' && rec.reason) || '生产加班申请',
            initiatorUserId: String(authUser.id),
            initiatorName: actorName,
            detailUrl: `/functions/production/overtime${sid ? `?subjectId=${encodeURIComponent(sid)}` : ''}`,
            inAppStore,
          });
        }
        return c.json({ data: created });
      },
    );

    router.post(
      '/overtime/:id/decision',
      allowed('approve'),
      describe(
        'productionOvertimeDecision',
        'Approve or reject a production overtime request',
        dataResponse(object),
      ),
      apiValidator('param', overtimeParams),
      apiValidator('json', overtimeDecision),
      async (c): Promise<Response> => {
        const id = c.req.valid('param').id;
        const body = c.req.valid('json');
        const authUser = c.get('auth')!.user;
        const actorName =
          (typeof authUser.name === 'string' && authUser.name) ||
          (typeof authUser.email === 'string' ? authUser.email : '');
        const gate = await enforceDirectApproveStageGate(database, {
          domain: 'overtime',
          decision: body.decision,
          entityId: id,
          actorUserId: String(authUser.id),
          actorName,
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
        const decided = await service.decideOvertime(
          actor(c),
          id,
          body,
          await scoped(c),
        );
        const rec = decided as unknown as Record<string, unknown>;
        const sid = typeof rec.subjectId === 'string' ? rec.subjectId : null;
        await onApprovalDecided(database, {
          domain: 'overtime',
          entityId: id,
          subjectId: sid,
          code:
            typeof rec.requestNo === 'string' && rec.requestNo
              ? rec.requestNo
              : id.slice(0, 8),
          title:
            (typeof rec.reason === 'string' && rec.reason) || '生产加班申请',
          action: body.decision === 'approve' ? 'approve' : 'reject',
          actorUserId: String(authUser.id),
          actorName,
          onBehalfOfUserId: gate.onBehalfOfUserId,
          onBehalfOfName: gate.onBehalfOfName,
          comment: body.reason ?? null,
          detailUrl: `/functions/production/overtime${sid ? `?subjectId=${encodeURIComponent(sid)}` : ''}`,
          initiatorUserId:
            typeof rec.createdBy === 'string' ? rec.createdBy : null,
          inAppStore,
        });
        return c.json({ data: decided });
      },
    );

    const root = new Hono();
    root.route('/production', router);
    return root;
  });
