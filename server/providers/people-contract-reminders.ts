import { randomUUID } from 'node:crypto';
import type { DatabaseManager } from '@nocobase/db';
import type { InAppStore } from '@nocobase/app-plugin-notification-in-app/server';
import { businessDate } from './business-date.js';
import { syncAccountPositionPermissions } from './position-permission-sync.js';
import { recordSystemAudit } from './finance-governance.js';
import { inAppDeliveryId } from './in-app-delivery-id.js';
import { runSlaEscalationSweep } from './approval-orchestrator.js';

/** How many days before the contract end the reminder is delivered. */
export const CONTRACT_REMINDER_DAYS = 30;

const text = (value: unknown) => (typeof value === 'string' ? value : '');

const addDays = (date: string, days: number) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

/**
 * Daily in-app reminder for labour contracts nearing their end date.
 *
 * Delivers one in-app item per employment and contract end date to the
 * employee's own account, and a copy to the supervisor found through the
 * employee's current primary position (`orgPositions.reportsToId`), so the
 * responsible manager is reminded as well. Employees without an account (or
 * without an employment in effect today) are skipped; the personnel overview
 * keeps listing every expiring contract for HR.
 */
export class ContractReminders {
  private lastRun = '';

  constructor(
    private readonly database: DatabaseManager,
    private readonly store: InAppStore,
    private readonly timeZone: string,
  ) {}

  async run(now: Date = new Date()) {
    const today = businessDate(this.timeZone, now);
    if (this.lastRun === today) return { delivered: 0, skipped: true };
    const horizon = addDays(today, CONTRACT_REMINDER_DAYS);
    const rows = await this.database
      .repository('personnelEmployments')
      .findMany({
        limit: 5001,
      });
    const due = rows
      .map((row) => ({
        id: text(row.id),
        employeeId: text(row.personId) || text(row.employeeId),
        name: text(row.name),
        data: (row.data ?? {}) as Record<string, unknown>,
        subjectId: text(row.subjectId),
      }))
      .filter((row) => {
        const contractEnd = text(row.data.contractEnd);
        if (!contractEnd || contractEnd < today || contractEnd > horizon)
          return false;
        const startDate = text(row.data.startDate);
        if (startDate && startDate > today) return false;
        const endDate = text(row.data.endDate);
        return !endDate || endDate >= today;
      });
    this.lastRun = today;
    await this.syncExpiredPositionPermissions(today);
    await runSlaEscalationSweep(this.database, this.store).catch(() => undefined);
    if (!due.length) return { delivered: 0, skipped: false };
    const employeeIds = [...new Set(due.map((row) => row.employeeId))];
    const employeeSet = new Set(employeeIds);
    const employees = (
      await this.database.repository('personnelEmployees').findMany({
        limit: 5001,
      })
    ).filter((row) => employeeSet.has(text(row.id)));
    const accounts = new Map(
      employees.map((row) => [
        text(row.id),
        text(row.accountId) ||
          text((row.data as Record<string, unknown> | undefined)?.accountId),
      ]),
    );
    const supervisors = await this.supervisorAccounts(employeeIds, today);
    const send = async (
      key: string,
      accountId: string,
      body: string,
    ) => {
      try {
        const deliveryId = inAppDeliveryId(key);
        // Earlier SQLite installations accepted long IDs. A daily sweep must
        // not deliver a second copy of an existing reminder after upgrade.
        if (
          deliveryId !== key &&
          this.database.connection?.().dialect === 'sqlite' &&
          (await this.database.repository('notificationInAppItems').findOne({
            filter: { deliveryId: key },
          }))
        ) {
          return false;
        }
        const notificationId = randomUUID();
        const item = await this.store.deliver({
          deliveryId,
          notificationId,
          userId: accountId,
          createdAt: new Date().toISOString(),
          message: {
            to: accountId,
            title: '劳动合同即将到期 · Labour contract expiring',
            body,
          },
        });
        // On a duplicate key the plugin returns the original notification.
        return item.notificationId === notificationId;
      } catch {
        // A duplicate delivery for the same contract and end date is expected
        // when the sweep runs again; nothing else is worth failing the job.
        return false;
      }
    };
    let delivered = 0;
    for (const row of due) {
      const contractEnd = text(row.data.contractEnd);
      const accountId = accounts.get(row.employeeId);
      if (accountId) {
        const copy = `${row.name} 的劳动合同将于 ${contractEnd} 到期。 / The labour contract of ${row.name} ends on ${contractEnd}.`;
        if (
          await send(
            `contract-expiry:${row.id}:${contractEnd}`,
            accountId,
            copy,
          )
        )
          delivered += 1;
      }
      for (const managerId of supervisors.get(row.employeeId) ?? []) {
        if (managerId === accountId) continue;
        const copy = `${row.name} 的劳动合同将于 ${contractEnd} 到期，请安排续签或离职流程。 / The labour contract of ${row.name} ends on ${contractEnd}; plan the renewal or exit.`;
        if (
          await send(
            `contract-expiry:${row.id}:${contractEnd}:manager:${managerId}`,
            managerId,
            copy,
          )
        )
          delivered += 1;
      }
    }
    return { delivered, skipped: false };
  }

  /**
   * Resolve the account ids of current supervisors for the given employees via
   * `orgPositions.reportsToId`. Any failure degrades to "no supervisor" so a
   * malformed org tree never blocks the employee reminder.
   */
  private async supervisorAccounts(
    employeeIds: string[],
    today: string,
  ): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    try {
      const employeeSet = new Set(employeeIds);
      const assignments = (
        await this.database.repository('personnelAssignments').findMany({
          limit: 5001,
        })
      ).filter((row) => employeeSet.has(text(row.personId)));
      const primary = new Map<string, string>();
      for (const row of assignments) {
        const data = (row.data ?? {}) as Record<string, unknown>;
        if (text(data.type) !== 'primary') continue;
        const startDate = text(data.startDate);
        const endDate = text(data.endDate);
        if (startDate && startDate > today) continue;
        if (endDate && endDate <= today) continue;
        const personId = text(row.personId);
        if (personId && !primary.has(personId))
          primary.set(personId, text(row.positionId));
      }
      const positionIds = [...new Set([...primary.values()].filter(Boolean))];
      if (!positionIds.length) return result;
      const positionSet = new Set(positionIds);
      const positions = (
        await this.database.repository('orgPositions').findMany({ limit: 5001 })
      ).filter((row) => positionSet.has(text(row.id)));
      const reportTo = new Map(
        positions.map((row) => [text(row.id), text(row.reportsToId)]),
      );
      const supervisorPositionIds = [
        ...new Set(
          positionIds
            .map((id) => reportTo.get(id) ?? '')
            .filter((value) => value !== ''),
        ),
      ];
      if (!supervisorPositionIds.length) return result;
      const supervisorPositionSet = new Set(supervisorPositionIds);
      const reports = (
        await this.database.repository('personnelAssignments').findMany({
          limit: 5001,
        })
      ).filter((row) => supervisorPositionSet.has(text(row.positionId)));
      const supervisorPersons = new Map<string, string[]>();
      for (const row of reports) {
        const data = (row.data ?? {}) as Record<string, unknown>;
        const startDate = text(data.startDate);
        const endDate = text(data.endDate);
        if (startDate && startDate > today) continue;
        if (endDate && endDate <= today) continue;
        const positionId = text(row.positionId);
        const personId = text(row.personId);
        if (!positionId || !personId) continue;
        const list = supervisorPersons.get(positionId) ?? [];
        list.push(personId);
        supervisorPersons.set(positionId, list);
      }
      const managerPersonIds = [
        ...new Set([...supervisorPersons.values()].flat()),
      ];
      if (!managerPersonIds.length) return result;
      const managerSet = new Set(managerPersonIds);
      const managers = (
        await this.database.repository('personnelEmployees').findMany({
          limit: 5001,
        })
      ).filter((row) => managerSet.has(text(row.id)));
      const managerAccounts = new Map(
        managers.map((row) => [
          text(row.id),
          text(row.accountId) ||
            text((row.data as Record<string, unknown> | undefined)?.accountId),
        ]),
      );
      for (const [personId, positionId] of primary) {
        const target = reportTo.get(positionId);
        if (!target) continue;
        const accounts = (supervisorPersons.get(target) ?? [])
          .map((id) => managerAccounts.get(id) ?? '')
          .filter(Boolean);
        if (accounts.length) result.set(personId, [...new Set(accounts)]);
      }
    } catch {
      return new Map();
    }
    return result;
  }

  /**
   * Daily reconciliation for time-bound position assignments that have expired
   * (`endDate <= today`), revoking stale position-derived permission sets
   * automatically without disturbing manual grants.
   */
  private async syncExpiredPositionPermissions(today: string): Promise<void> {
    try {
      const assignments = await this.database
        .repository('personnelAssignments')
        .findMany({ filter: { status: 'active' }, limit: 10000 });
      const expiredPersonIds = new Set<string>();
      for (const row of assignments) {
        const raw = row.data;
        let endDate = '';
        if (raw && typeof raw === 'object') {
          endDate = text((raw as Record<string, unknown>).endDate);
        } else if (typeof raw === 'string') {
          try {
            const parsed = JSON.parse(raw) as Record<string, unknown>;
            endDate = text(parsed.endDate);
          } catch {
            // ignore malformed JSON
          }
        }
        if (endDate && endDate <= today) {
          const personId = text(row.personId);
          if (personId) expiredPersonIds.add(personId);
        }
      }
      if (expiredPersonIds.size === 0) return;
      const employees = await this.database
        .repository('personnelEmployees')
        .findMany({ filter: { status: 'active' }, limit: 10000 });
      const accountIds = [
        ...new Set(
          employees
            .filter((emp) => expiredPersonIds.has(text(emp.id)))
            .map((emp) => text(emp.accountId))
            .filter(Boolean),
        ),
      ];
      const conn = this.database.connection();
      for (const accountId of accountIds) {
        try {
          const synced = await syncAccountPositionPermissions(
            conn,
            accountId,
            this.timeZone,
          );
          if (synced.revoked > 0 || synced.granted > 0) {
            await recordSystemAudit(this.database, {
              module: 'permissions',
              entityType: 'positionExpirySync',
              entityId: accountId,
              action: 'auto_sync',
              actorId: 'system',
              actorName: 'System Scheduler',
              summary: `任职到期自动权限同步（账号 ${accountId}，新增 ${synced.granted}，自动回收 ${synced.revoked}）`,
              after: synced,
            });
          }
        } catch (err) {
          console.warn(
            `[position-expiry-sync] failed for account ${accountId}:`,
            err instanceof Error ? err.message : String(err),
          );
        }
      }
    } catch (err) {
      console.warn(
        '[position-expiry-sync] daily sweep failed:',
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}
