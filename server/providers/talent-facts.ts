import type { DatabaseManager } from '@nocobase/db';
import type { AuthorizationContext } from '@nocobase/app-plugin-authorization/server';
import { currentCompanyForUser } from './company-identity.js';
import { isSuperAdmin } from './super-admin.js';
import { accessFor } from './field-access.js';
import { pageFieldPoliciesFor } from './page-field-visibility.js';
import {
  numericCastExpr,
  resolveSqlTable,
  extractSqlRows,
  type RawSqlClient,
} from './sql-helpers.js';
import { loadProjectInputs } from './sales-project-cards.js';
import { periodEnd, type SourceData } from './talent-analytics.js';
import { shiftMonth } from '../../shared/talent.js';
import { peopleFail } from './people-model.js';
import { computeFinanceSummarySql } from './finance-analytics.js';

export async function talentAccess(
  db: DatabaseManager,
  auth: AuthorizationContext,
  id: string,
  zone: string,
) {
  const user = { type: 'user', id };
  const can = async (key: string, action: string) =>
    (await auth.authorize({ resource: { type: 'settings', id: key }, action }))
      .effect === 'permit';
  const page = (k: string) => pageFieldPoliciesFor(db, user, k);
  const [
    admin,
    own,
    finance,
    ops,
    prod,
    fa,
    oa,
    pa,
    overview,
    sales,
    report,
    ot,
    emp,
    profiles,
    ev,
  ] = await Promise.all([
    isSuperAdmin(db, user),
    currentCompanyForUser(db, zone, user),
    can('finance', 'read'),
    can('operations', 'read'),
    can('production', 'read'),
    can('finance', 'readAll'),
    can('operations', 'readAll'),
    can('production', 'readAll'),
    page('people-overview'),
    page('sales-orders'),
    page('production-shift-reports'),
    page('production-overtime'),
    page('people-employees'),
    page('people-profiles'),
    page('people-evaluations'),
  ]);
  if (
    [
      'activePeople',
      'profiles',
      'evaluations',
      'developmentPlans',
      'workforcePlans',
    ].some((f) => accessFor(overview, 'people.overview', f) === 'hidden') ||
    [
      accessFor(emp, 'people.employee', 'name'),
      accessFor(profiles, 'people.profile', 'name'),
      accessFor(ev, 'people.evaluation', 'data'),
    ].includes('hidden')
  )
    return peopleFail('PEOPLE_FORBIDDEN');
  return {
    financial: (s: string) =>
      (finance || ops) &&
      (admin || fa || oa || own === s) &&
      accessFor(sales, 'execution.document', 'totalAmount') !== 'hidden' &&
      accessFor(sales, 'execution.document.line', 'unitPrice') !== 'hidden',
    production: (s: string) =>
      prod &&
      (admin || pa || own === s) &&
      accessFor(report, 'production.shiftReport', 'processedQuantity') !==
        'hidden',
    attendance: (s: string) =>
      prod &&
      (admin || pa || own === s) &&
      accessFor(ot, 'production.overtime', 'hours') !== 'hidden',
  };
}
export type Access = Awaited<ReturnType<typeof talentAccess>>;
export async function sourceSeries(
  db: DatabaseManager,
  ids: string[],
  access: Access,
  period: string,
  today: string,
) {
  const conn = db.connection(),
    from = shiftMonth(period, -12) + '-01',
    to = periodEnd(period, today);
  const result = new Map<string, SourceData>();
  function put(id: string, m: string, values: SourceData) {
    const key = id + '/' + m;
    result.set(key, { ...result.get(key), ...values });
  }
  const productionIds = ids.filter(access.production),
    financeIds = ids.filter(access.financial),
    attendanceIds = ids.filter(access.attendance);
  if (productionIds.length) {
    const input = await loadProjectInputs(conn, [], productionIds, from, to);
    for (const [id, months] of input.production)
      for (const [m, v] of months) put(id, m, { processed: v.tons });
  }
  const client = await conn.client<RawSqlClient>();
  async function grouped(
    allowed: string[],
    tables: string,
    company: string,
    date: string,
    where: string,
    value: string,
    key: 'sales' | 'shifts' | 'extra',
  ) {
    for (let i = 0; i < allowed.length; i += 80) {
      const batch = allowed.slice(i, i + 80);
      const sql =
        'SELECT ' +
        company +
        ' AS project, SUBSTR(CAST(' +
        date +
        ' AS TEXT),1,7) AS period, SUM(' +
        value +
        ') AS total FROM ' +
        tables +
        ' WHERE ' +
        company +
        ' IN (' +
        batch.map(() => '?').join(',') +
        ') AND ' +
        date +
        ' BETWEEN ? AND ? AND ' +
        where +
        ' GROUP BY 1,2';
      for (const r of extractSqlRows(
        await client.raw(sql, [...batch, from, to]),
      ))
        put(String(r.project), String(r.period), { [key]: Number(r.total) });
    }
  }
  if (attendanceIds.length) {
    const a = resolveSqlTable(conn, 'prdAttendanceRecords', [
        'subjectId',
        'workDate',
        'status',
      ]),
      o = resolveSqlTable(conn, 'prdOvertimeRequests', [
        'subjectId',
        'businessDate',
        'status',
        'hours',
      ]);
    await grouped(
      attendanceIds,
      a.tableSql,
      a.cols.subjectId,
      a.cols.workDate,
      '1=1',
      'CASE WHEN ' + a.cols.status + "='present' THEN 1 ELSE 0 END",
      'shifts',
    );
    for (const v of result.values()) if (v.shifts != null) v.extra = 0;
    await grouped(
      attendanceIds,
      o.tableSql,
      o.cols.subjectId,
      o.cols.businessDate,
      o.cols.status + "='approved'",
      numericCastExpr(conn.dialect, o.cols.hours),
      'extra',
    );
  }
  if (financeIds.length) {
    const r = resolveSqlTable(conn, 'salesReceivables', [
        'subjectId',
        'documentId',
        'amount',
        'status',
      ]),
      d = resolveSqlTable(conn, 'stockDocuments', [
        'id',
        'occurredOn',
        'subjectId',
      ]);
    await grouped(
      financeIds,
      r.tableSql +
        ' r JOIN ' +
        d.tableSql +
        ' d ON r.' +
        r.cols.documentId +
        '=d.' +
        d.cols.id +
        ' AND r.' +
        r.cols.subjectId +
        '=d.' +
        d.cols.subjectId,
      'r.' + r.cols.subjectId,
      'd.' + d.cols.occurredOn,
      'r.' + r.cols.status + "<>'void'",
      numericCastExpr(conn.dialect, 'r.' + r.cols.amount),
      'sales',
    );
    for (const subjectId of financeIds) {
      const s = await computeFinanceSummarySql(db, {
        subjectId,
        dateFrom: period + '-01',
        dateTo: to,
      });
      const f = result.get(subjectId + '/' + period);
      if (s.weighbillCount || s.totalRevenue || f?.sales != null)
        put(subjectId, period, { revenue: s.totalRevenue });
    }
  }
  return result;
}
