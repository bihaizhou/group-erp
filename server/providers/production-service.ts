import { randomUUID } from 'node:crypto';
import type {
  DatabaseConnection,
  DatabaseManager,
  RepositoryRecord,
} from '@nocobase/db';
import { createServiceToken } from '@nocobase/service-provider';
import { businessDate, businessShiftContext } from './business-date.js';
import { currentCompanyForUser } from './company-identity.js';
import { resolveProductionIdentity } from './production-identity.js';
import { isSuperAdmin } from './super-admin.js';
import { assertPeriodOpen, recordFinanceAudit } from './finance-governance.js';
import { lockSlagPeriod } from './slag-pricing.js';
import type {
  AttendanceSave,
  AttendanceStatus,
  DowntimeCancel,
  DowntimeClose,
  DowntimeInput,
  EquipmentInput,
  EquipmentUpdate,
  MaintenanceInput,
  MaintenancePlanInput,
  MaintenancePlanUpdate,
  MaintenanceUpdate,
  OvertimeDecision,
  OvertimeInput,
  ProductionReportMaterial,
  ProductionReportMaintenance,
  ProductionReportQuery,
  ProductionReportSave,
  ProductionShift,
  ShiftBalanceInput,
  ShiftAttendanceBackfill,
  ShiftReportInput,
  ShiftReportLineInput,
  ShiftReportLineUpdate,
  ShiftReportQuery,
  ShiftReportUpdate,
  ShiftReportVoid,
  UnitMaterialInput,
} from './production-model.js';
import { normalizeDecimal } from './material-model.js';
import {
  stockDelta,
  stockDeltaMicros,
  stockMicros,
  stockQuantity,
} from './inventory-quantity.js';

export const productionServiceToken = createServiceToken<ProductionService>(
  'group-erp/production',
);

export type ProductionPrincipal = { type: string; id: string };
export type ProductionErrorCode =
  | 'PRODUCTION_FORBIDDEN'
  | 'PRODUCTION_NOT_FOUND'
  | 'PRODUCTION_INVALID'
  | 'PRODUCTION_CONFLICT';

export class ProductionError extends Error {
  constructor(
    public readonly code: ProductionErrorCode,
    message: string = code,
  ) {
    super(message);
    this.name = 'ProductionError';
  }
}

export type ProductionScope = {
  readAll: boolean;
  manage: boolean;
  approve: boolean;
};

type Row = RepositoryRecord;
type BalanceEvent = ShiftBalanceInput & {
  actorId: string;
  actorName: string;
  recordedAt: string;
  wetGap: string;
  dryFeed: string;
  dryOutput: string;
  unexplained: string;
};

function balanceHistory(row: Row): BalanceEvent[] {
  return Array.isArray(row.balanceHistory)
    ? (row.balanceHistory as BalanceEvent[])
    : [];
}

function balanceSummary(row: Row) {
  const latest = balanceHistory(row).at(-1);
  return {
    status:
      latest?.action === 'approve'
        ? 'approved'
        : latest?.action === 'return'
          ? 'returned'
          : latest
            ? 'pending'
            : 'open',
    unexplained: latest?.unexplained ?? null,
  };
}

// Only confirmed shift quantities participate. Incoming truck weights and
// separately issued reagents have different boundaries and are never added.
function calculateBalance(
  row: Row,
  data: Extract<ShiftBalanceInput, { action: 'submit' }>,
) {
  const feed = stockMicros(text(row.processedQuantity));
  const output =
    stockMicros(text(row.metalQuantity)) + stockMicros(text(row.sandQuantity));
  const feedWater = stockMicros(data.feedWater);
  const outputWater = stockMicros(data.outputWater);
  if (feedWater > feed || outputWater > output)
    throw new ProductionError('PRODUCTION_INVALID', 'BALANCE_WATER_INVALID');
  const dryFeed = feed - feedWater;
  const dryOutput = output - outputWater;
  const unexplained =
    dryFeed -
    dryOutput -
    stockDeltaMicros(data.wipChange) -
    stockMicros(data.other);
  return {
    wetGap: stockDelta(feed - output),
    dryFeed: stockQuantity(dryFeed),
    dryOutput: stockQuantity(dryOutput),
    unexplained: stockDelta(unexplained),
  };
}
type AttendanceRow = {
  id: string;
  personId: string;
  positionId: string;
  status: AttendanceStatus | 'unrecorded';
  absenceReason: string | null;
  overtimeMinutes: number;
  overtimeContent: string | null;
};

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const number = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const addDays = (date: string, days: number) => {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

/** The manager and an open transaction expose the same repositories. */
type WriteConnection = DatabaseManager | DatabaseConnection;

export class ProductionService {
  constructor(
    private readonly database: DatabaseManager,
    private readonly timeZone: string,
  ) {}

  private async resolveSubject(
    principal: ProductionPrincipal,
    requested: string | undefined,
    scope: ProductionScope,
    write = false,
  ): Promise<string | null> {
    if (scope.readAll) {
      if (write && !(await isSuperAdmin(this.database, principal))) {
        const company = await currentCompanyForUser(
          this.database,
          this.timeZone,
          principal,
        );
        if (company) {
          if (requested && requested !== company)
            throw new ProductionError('PRODUCTION_FORBIDDEN');
          return company;
        }
      }
      if (requested) {
        if (write) {
          const subject = await this.database
            .repository('orgSubjects')
            .findOne({ filter: { id: requested } });
          if (!subject || text(subject.status) !== 'active')
            throw new ProductionError('PRODUCTION_FORBIDDEN');
        }
        return requested;
      }
      if (write)
        throw new ProductionError('PRODUCTION_INVALID', 'SUBJECT_REQUIRED');
      return null;
    }
    const company = await currentCompanyForUser(
      this.database,
      this.timeZone,
      principal,
    );
    if (!company) throw new ProductionError('PRODUCTION_FORBIDDEN');
    if (requested && requested !== company)
      throw new ProductionError('PRODUCTION_FORBIDDEN');
    return company;
  }

  private async findUnit(unitId: string) {
    const unit = await this.database
      .repository('orgUnits')
      .findOne({ filter: { id: unitId } });
    if (!unit)
      throw new ProductionError('PRODUCTION_NOT_FOUND', 'UNIT_NOT_FOUND');
    return unit;
  }

  private async assertUnit(subjectId: string, unitId: string) {
    const unit = await this.findUnit(unitId);
    if (text(unit.subjectId) !== subjectId)
      throw new ProductionError('PRODUCTION_INVALID', 'UNIT_NOT_IN_COMPANY');
    return unit;
  }

  private async unitMaterials(
    database: WriteConnection,
    subjectId: string,
    unitId: string,
  ) {
    const rows = await database.repository('prdUnitMaterials').findMany({
      filter: { unitId, status: 'active' },
      limit: 500,
      sort: (sort) => [
        sort.field('sortOrder').asc(),
        sort.field('createdAt').asc(),
      ],
    });
    const skuIds = [...new Set(rows.map((row) => text(row.skuId)))];
    const skus = skuIds.length
      ? await database.repository('materialSkus').findMany({
          filter: (f) => f.or(skuIds.map((id) => f.string('id').eq(id))),
          limit: 500,
        })
      : [];
    const unitIds = [
      ...new Set(skus.map((row) => text(row.baseUnitId)).filter(Boolean)),
    ];
    const measureUnits = unitIds.length
      ? await database.repository('measureUnits').findMany({
          filter: (f) => f.or(unitIds.map((id) => f.string('id').eq(id))),
          limit: 500,
        })
      : [];
    const warehouseIds = [
      ...new Set(
        rows
          .map((row) => text(row.defaultWarehouseId))
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const warehouses = warehouseIds.length
      ? await database.repository('warehouses').findMany({
          filter: (f) => f.or(warehouseIds.map((id) => f.string('id').eq(id))),
          limit: 500,
        })
      : [];
    const skuById = new Map(skus.map((row) => [text(row.id), row] as const));
    const unitName = new Map(
      measureUnits.map((row) => [text(row.id), text(row.name)] as const),
    );
    const warehouseById = new Map(
      warehouses.map((row) => [text(row.id), row] as const),
    );
    return await Promise.all(
      rows.map(async (row) => {
        const sku = skuById.get(text(row.skuId));
        const skuId = text(row.skuId);
        const warehouseId = text(row.defaultWarehouseId) || null;
        let bookQuantity: string | null = null;
        if (warehouseId) {
          const balances = await database.repository('stockBalances').findMany({
            filter: { subjectId, skuId, warehouseId },
            limit: 200,
          });
          bookQuantity = stockQuantity(
            balances.reduce(
              (sum, balance) => sum + stockMicros(text(balance.quantity)),
              0n,
            ),
          );
        }
        return {
          id: text(row.id),
          unitId,
          subjectId,
          skuId,
          skuCode: text(sku?.code),
          skuName: text(sku?.name),
          unit: unitName.get(text(sku?.baseUnitId)) ?? '',
          role: text(row.role),
          outputType: text(row.outputType) || null,
          defaultWarehouseId: warehouseId,
          warehouseName: text(warehouseById.get(warehouseId ?? '')?.name),
          sortOrder: number(row.sortOrder),
          notes: text(row.notes) || null,
          bookQuantity,
        };
      }),
    );
  }

  private current(row: Row, on: string) {
    const data = (row.data ?? {}) as Record<string, unknown>;
    const start = text(data.startDate);
    const end = text(data.endDate);
    return start <= on && (!end || end > on);
  }

  async options(principal: ProductionPrincipal, scope: ProductionScope) {
    const company = await this.resolveSubject(principal, undefined, scope);
    const subjects = await this.database.repository('orgSubjects').findMany({
      filter: {
        status: 'active',
        ...(company ? { id: company } : {}),
      },
      limit: 1000,
      sort: (sort) => [sort.field('sortOrder').asc(), sort.field('name').asc()],
    });
    const positions = await this.database.repository('orgPositions').findMany({
      filter: { status: 'active', productionRole: 'production' },
      limit: 10000,
    });
    const productionUnits = new Set(
      positions.map((position) => text(position.unitId)).filter(Boolean),
    );
    const units = await this.database.repository('orgUnits').findMany({
      filter: {
        status: 'active',
        ...(company ? { subjectId: company } : {}),
      },
      limit: 5000,
      sort: (sort) => [sort.field('sortOrder').asc(), sort.field('name').asc()],
    });
    return {
      subjects: subjects.map((row) => ({
        id: text(row.id),
        code: text(row.code),
        name: text(row.name),
        type: text(row.type),
      })),
      units: units
        .filter((unit) => productionUnits.has(text(unit.id)))
        .map((unit) => ({
          id: text(unit.id),
          name: text(unit.name),
          subjectId: text(unit.subjectId),
        })),
    };
  }

  async setup(principal: ProductionPrincipal, scope: ProductionScope) {
    const company = await this.resolveSubject(principal, undefined, scope);
    const scopeFilter = company ? { subjectId: company } : undefined;
    const [allUnits, positions, profiles] = await Promise.all([
      this.database.repository('orgUnits').findMany({
        filter: {
          status: 'active',
          ...(company ? { subjectId: company } : {}),
        },
        limit: 5000,
        sort: (sort) => [
          sort.field('sortOrder').asc(),
          sort.field('name').asc(),
        ],
      }),
      this.database.repository('orgPositions').findMany({
        filter: { status: 'active', productionRole: 'production' },
        limit: 10000,
      }),
      this.database.repository('prdUnitProfiles').findMany({
        ...(scopeFilter ? { filter: scopeFilter } : {}),
        limit: 10000,
      }),
    ]);
    const productionUnitIds = new Set(
      positions.map((position) => text(position.unitId)).filter(Boolean),
    );
    const profiledUnitIds = new Set(
      profiles.map((profile) => text(profile.unitId)).filter(Boolean),
    );
    const filteredUnits = allUnits.filter(
      (unit) =>
        productionUnitIds.has(text(unit.id)) ||
        profiledUnitIds.has(text(unit.id)),
    );
    const units = (filteredUnits.length ? filteredUnits : allUnits).sort(
      (a, b) =>
        Number(profiledUnitIds.has(text(b.id))) -
        Number(profiledUnitIds.has(text(a.id))),
    );
    const materials = await this.database
      .repository('prdUnitMaterials')
      .findMany({
        ...(scopeFilter ? { filter: scopeFilter } : {}),
        limit: 10000,
        sort: (sort) => [
          sort.field('sortOrder').asc(),
          sort.field('createdAt').asc(),
        ],
      });
    const skus = await this.database.repository('materialSkus').findMany({
      filter: { status: 'active' },
      limit: 10000,
      sort: (sort) => [sort.field('code').asc()],
    });
    const warehouses = await this.database.repository('warehouses').findMany({
      filter: {
        status: 'active',
        ...(company ? { subjectId: company } : {}),
      },
      limit: 5000,
      sort: (sort) => [sort.field('name').asc()],
    });
    const measureUnitIds = [
      ...new Set(skus.map((row) => text(row.baseUnitId)).filter(Boolean)),
    ];
    const measureUnits = measureUnitIds.length
      ? await this.database.repository('measureUnits').findMany({
          filter: (f) =>
            f.or(measureUnitIds.map((id) => f.string('id').eq(id))),
          limit: 5000,
        })
      : [];
    const skuById = new Map(skus.map((row) => [text(row.id), row] as const));
    const measureUnitName = new Map(
      measureUnits.map((row) => [text(row.id), text(row.name)] as const),
    );
    const warehouseById = new Map(
      warehouses.map((row) => [text(row.id), row] as const),
    );
    return {
      units: units.map((row) => ({
        id: text(row.id),
        code: text(row.code),
        name: text(row.name),
        subjectId: text(row.subjectId),
      })),
      profiles: profiles.map((row) => ({
        unitId: text(row.unitId),
        lineCode: text(row.lineCode) || null,
        processType: text(row.processType) || null,
        designCapacityTpd:
          row.designCapacityTpd === null || row.designCapacityTpd === undefined
            ? null
            : number(row.designCapacityTpd),
        commissionDate: text(row.commissionDate) || null,
        region: text(row.region) || null,
        gatewayKey: text(row.gatewayKey) || null,
        fuxaPageKey: text(row.fuxaPageKey) || null,
        status: text(row.status) || 'active',
      })),
      materials: materials.map((row) => {
        const sku = skuById.get(text(row.skuId));
        const warehouse = warehouseById.get(text(row.defaultWarehouseId));
        return {
          unitId: text(row.unitId),
          skuId: text(row.skuId),
          skuCode: text(sku?.code),
          skuName: text(sku?.name),
          unit: measureUnitName.get(text(sku?.baseUnitId)) ?? '',
          role: text(row.role),
          outputType: text(row.outputType) || null,
          defaultWarehouseId: text(row.defaultWarehouseId) || null,
          warehouseName: text(warehouse?.name),
          sortOrder: number(row.sortOrder),
          status: text(row.status) || 'active',
          notes: text(row.notes) || null,
        };
      }),
      skus: skus.map((row) => ({
        id: text(row.id),
        code: text(row.code),
        name: text(row.name),
        unit: measureUnitName.get(text(row.baseUnitId)) ?? '',
      })),
      warehouses: warehouses.map((row) => ({
        id: text(row.id),
        code: text(row.code),
        name: text(row.name),
        subjectId: text(row.subjectId),
      })),
    };
  }

  async saveUnitSetup(
    principal: ProductionPrincipal,
    unitId: string,
    input: {
      lineCode?: string | null;
      processType?: string | null;
      designCapacityTpd?: number | null;
      commissionDate?: string | null;
      region?: string | null;
      gatewayKey?: string | null;
      fuxaPageKey?: string | null;
      status: 'active' | 'inactive';
      materials: UnitMaterialInput[];
    },
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const unit = await this.findUnit(unitId);
    const subjectId = await this.resolveSubject(
      principal,
      text(unit.subjectId),
      scope,
      true,
    );
    if (!subjectId) throw new ProductionError('PRODUCTION_INVALID');
    await this.assertUnit(subjectId, unitId);
    const seen = new Set<string>();
    const resolved = new Map<
      string,
      { outputType: string; skuId: string; warehouseId: string | null }
    >();
    for (const material of input.materials) {
      if (seen.has(material.skuId))
        throw new ProductionError('PRODUCTION_INVALID', 'DUPLICATE_MATERIAL');
      seen.add(material.skuId);
      const sku = await this.database.repository('materialSkus').findOne({
        filter: { id: material.skuId, status: 'active' },
      });
      if (!sku)
        throw new ProductionError('PRODUCTION_INVALID', 'SKU_NOT_FOUND');
      if (material.defaultWarehouseId) {
        const warehouse = await this.database.repository('warehouses').findOne({
          filter: {
            id: material.defaultWarehouseId,
            subjectId,
            status: 'active',
          },
        });
        if (!warehouse)
          throw new ProductionError(
            'PRODUCTION_INVALID',
            'WAREHOUSE_NOT_FOUND',
          );
      }
      const outputType =
        material.role === 'product' || material.role === 'byproduct'
          ? (material.outputType ??
            (material.role === 'product' ? 'metal' : 'sand'))
          : null;
      // Allow multiple SKUs under the same outputType (e.g. crushed iron,
      // iron powder, burnt aluminum, copper sand all under `metal`).
      // Keep the first entry per outputType for legacy prdOutputMappings sync.
      if (outputType && !resolved.has(outputType)) {
        resolved.set(outputType, {
          outputType,
          skuId: material.skuId,
          warehouseId: material.defaultWarehouseId ?? null,
        });
      }
    }
    const now = new Date().toISOString();
    await this.database.transaction(async (c) => {
      const profiles = c.repository('prdUnitProfiles');
      const previous = await profiles.findOne({ filter: { unitId } });
      const values = {
        subjectId,
        unitId,
        lineCode: input.lineCode ?? null,
        processType: input.processType ?? null,
        designCapacityTpd: input.designCapacityTpd ?? null,
        commissionDate: input.commissionDate ?? null,
        region: input.region ?? null,
        gatewayKey: input.gatewayKey ?? null,
        fuxaPageKey: input.fuxaPageKey ?? null,
        status: input.status,
      };
      if (previous) {
        await profiles.updateOne({
          filter: { id: text(previous.id) },
          values: {
            ...values,
            version: number(previous.version) + 1,
            updatedBy: principal.id,
            updatedAt: now,
          } as never,
        });
      } else {
        await profiles.createOne({
          values: {
            ...values,
            id: randomUUID(),
            version: 1,
            createdBy: principal.id,
            updatedBy: principal.id,
            createdAt: now,
            updatedAt: now,
          } as never,
        });
      }
      const materials = c.repository('prdUnitMaterials');
      await materials.deleteMany({ filter: { unitId } });
      for (const material of input.materials) {
        const outputType =
          material.role === 'product' || material.role === 'byproduct'
            ? (material.outputType ??
              (material.role === 'product' ? 'metal' : 'sand'))
            : null;
        await materials.createOne({
          values: {
            id: randomUUID(),
            subjectId,
            unitId,
            skuId: material.skuId,
            role: material.role,
            outputType,
            defaultWarehouseId: material.defaultWarehouseId ?? null,
            sortOrder: material.sortOrder,
            status: 'active',
            notes: material.notes ?? null,
            version: 1,
            createdBy: principal.id,
            updatedBy: principal.id,
            createdAt: now,
            updatedAt: now,
          } as never,
        });
      }
      // Keep prdOutputMappings in sync so the confirm step and any legacy
      // consumer see the same output types as the unit material list.
      const mappings = c.repository('prdOutputMappings');
      const existing = await mappings.findMany({
        filter: { unitId },
        limit: 50,
      });
      const wanted = [...resolved.entries()];
      const wantedTypes = new Set(wanted.map(([type]) => type));
      for (const row of existing)
        if (!wantedTypes.has(text(row.outputType)))
          await mappings.deleteMany({
            filter: { id: text(row.id) },
          });
      for (const [outputType, entry] of wanted) {
        const current = existing.find(
          (row) => text(row.outputType) === outputType,
        );
        if (current)
          await mappings.updateOne({
            filter: { id: text(current.id) },
            values: {
              skuId: entry.skuId,
              defaultWarehouseId: entry.warehouseId,
              updatedBy: principal.id,
              updatedAt: now,
            } as never,
          });
        else
          await mappings.createOne({
            values: {
              id: randomUUID(),
              subjectId,
              unitId,
              outputType,
              skuId: entry.skuId,
              defaultWarehouseId: entry.warehouseId,
              status: 'active',
              notes: null,
              version: 1,
              createdBy: principal.id,
              updatedBy: principal.id,
              createdAt: now,
              updatedAt: now,
            } as never,
          });
      }
    });
    return this.setup(principal, scope);
  }

  private async productionPeople(
    database: WriteConnection,
    unitId: string,
    subjectId: string,
    onDate: string,
  ): Promise<
    {
      personId: string;
      personName: string;
      positionId: string;
      positionName: string;
    }[]
  > {
    const positions = await database.repository('orgPositions').findMany({
      filter: {
        unitId,
        status: 'active',
        productionRole: 'production',
      },
      limit: 10000,
      sort: (sort) => [sort.field('sortOrder').asc(), sort.field('name').asc()],
    });
    if (!positions.length) return [];

    const assignments = await database
      .repository('personnelAssignments')
      .findMany({
        filter: { subjectId },
        limit: 100000,
      });
    const employees = await database
      .repository('personnelEmployees')
      .findMany({ filter: { status: 'active' }, limit: 100000 });
    const employeeNames = new Map(
      employees.map((row) => [text(row.id), text(row.name)] as const),
    );
    const byPosition = new Map<string, { personId: string; name: string }[]>();
    for (const assignment of assignments) {
      if (
        !this.current(assignment, onDate) ||
        (assignment.data as Record<string, unknown> | undefined)?.type !==
          'primary'
      )
        continue;
      const positionId = text(assignment.positionId);
      const personId = text(assignment.personId);
      const name = employeeNames.get(personId);
      if (!positionId || !personId || !name) continue;
      const list = byPosition.get(positionId) ?? [];
      if (!list.some((person) => person.personId === personId))
        list.push({ personId, name });
      byPosition.set(positionId, list);
    }

    const seen = new Set<string>();
    const rows: {
      personId: string;
      personName: string;
      positionId: string;
      positionName: string;
    }[] = [];
    for (const position of positions) {
      const positionId = text(position.id);
      const people = (byPosition.get(positionId) ?? []).sort((a, b) =>
        a.name.localeCompare(b.name, 'zh-CN'),
      );
      for (const person of people) {
        if (seen.has(person.personId)) continue;
        seen.add(person.personId);
        rows.push({
          personId: person.personId,
          personName: person.name,
          positionId,
          positionName: text(position.name),
        });
      }
    }
    return rows;
  }

  async roster(
    principal: ProductionPrincipal,
    input: {
      unitId: string;
      workDate: string;
      shift: ProductionShift;
    },
    scope: ProductionScope,
  ) {
    const unit = await this.findUnit(input.unitId);
    const subjectId = text(unit.subjectId);
    await this.resolveSubject(principal, subjectId, scope);
    const subject = await this.database
      .repository('orgSubjects')
      .findOne({ filter: { id: subjectId } });
    const people = await this.productionPeople(
      this.database,
      input.unitId,
      subjectId,
      input.workDate,
    );
    if (!people.length)
      return {
        unit: { id: input.unitId, name: text(unit.name) },
        subjectName: text(subject?.name),
        workDate: input.workDate,
        shift: input.shift,
        source: 'positions' as const,
        scheduleId: null,
        rows: [] as (AttendanceRow & {
          personName: string;
          positionName: string;
        })[],
        summary: {
          expected: 0,
          present: 0,
          absent: 0,
          leave: 0,
          rest: 0,
          unrecorded: 0,
          overtimePeople: 0,
          overtimeMinutes: 0,
        },
      };

    const attendanceRows = await this.database
      .repository('prdAttendanceRecords')
      .findMany({
        filter: (f) =>
          f.and([
            f.string('subjectId').eq(subjectId),
            f.date('workDate').on(input.workDate),
            f.string('shift').eq(input.shift),
          ]),
        limit: 10000,
      });
    const attendance = new Map(
      attendanceRows.map((row) => [text(row.personId), row] as const),
    );
    let rows: (AttendanceRow & {
      personName: string;
      positionName: string;
    })[] = people.map((person) => {
      const record = attendance.get(person.personId);
      return {
        id: record ? text(record.id) : '',
        personId: person.personId,
        personName: person.personName,
        positionId: person.positionId,
        positionName: person.positionName,
        status: record
          ? (text(record.status) as AttendanceStatus)
          : 'unrecorded',
        absenceReason: record ? text(record.absenceReason) || null : null,
        overtimeMinutes: record ? number(record.overtimeMinutes) : 0,
        overtimeContent: record ? text(record.overtimeContent) || null : null,
      };
    });
    let source: 'positions' | 'schedule' = 'positions';
    let scheduleId: string | null = null;
    const schedule = await this.database.repository('prdSchedules').findOne({
      filter: (f) =>
        f.and([
          f.string('subjectId').eq(subjectId),
          f.string('unitId').eq(input.unitId),
          f.date('scheduleDate').on(input.workDate),
          f.string('shift').eq(input.shift),
          f.string('status').eq('published'),
        ]),
    });
    if (schedule) {
      const scheduleAssignments = await this.database
        .repository('prdScheduleAssignments')
        .findMany({
          filter: { scheduleId: text(schedule.id) },
          limit: 10000,
        });
      const assigned = new Set(
        scheduleAssignments.map((row) => text(row.personId)),
      );
      rows = rows.filter((row) => assigned.has(row.personId));
      source = 'schedule';
      scheduleId = text(schedule.id);
    }
    const summary = {
      expected: rows.length,
      present: rows.filter((row) => row.status === 'present').length,
      absent: rows.filter((row) => row.status === 'absent').length,
      leave: rows.filter((row) => row.status === 'leave').length,
      rest: rows.filter((row) => row.status === 'rest').length,
      unrecorded: rows.filter((row) => row.status === 'unrecorded').length,
      overtimePeople: rows.filter((row) => row.overtimeMinutes > 0).length,
      overtimeMinutes: rows.reduce((sum, row) => sum + row.overtimeMinutes, 0),
    };
    return {
      unit: { id: input.unitId, name: text(unit.name) },
      subjectName: text(subject?.name),
      workDate: input.workDate,
      shift: input.shift,
      source,
      scheduleId,
      rows,
      summary,
    };
  }

  async save(
    principal: ProductionPrincipal,
    input: AttendanceSave,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const unit = await this.findUnit(input.unitId);
    const subjectId = await this.resolveSubject(
      principal,
      text(unit.subjectId),
      scope,
      true,
    );
    if (!subjectId) throw new ProductionError('PRODUCTION_INVALID');
    await this.assertUnit(subjectId, input.unitId);
    await this.database.transaction(async (connection) => {
      await this.writeAttendance(connection, principal, subjectId, input);
    });
    return this.roster(principal, input, scope);
  }

  /**
   * Replace the attendance of one shift. A record that is no longer submitted
   * is removed, so correcting a roster cannot leave a stale entry behind.
   */
  private async writeAttendance(
    connection: WriteConnection,
    principal: ProductionPrincipal,
    subjectId: string,
    input: Pick<AttendanceSave, 'unitId' | 'workDate' | 'shift' | 'records'>,
    missingOnly = false,
  ) {
    const positions = await connection.repository('orgPositions').findMany({
      filter: {
        unitId: input.unitId,
        status: 'active',
        productionRole: 'production',
      },
      limit: 10000,
    });
    const positionIds = new Set(positions.map((row) => text(row.id)));
    const assignments = await connection
      .repository('personnelAssignments')
      .findMany({ filter: { subjectId }, limit: 100000 });
    const personPositions = new Map<string, string>();
    for (const assignment of assignments) {
      if (
        !this.current(assignment, input.workDate) ||
        (assignment.data as Record<string, unknown> | undefined)?.type !==
          'primary'
      )
        continue;
      const personId = text(assignment.personId);
      const positionId = text(assignment.positionId);
      if (personId && positionId && !personPositions.has(personId))
        personPositions.set(personId, positionId);
    }
    const now = new Date().toISOString();
    for (const record of input.records) {
      if (!positionIds.has(record.positionId))
        throw new ProductionError('PRODUCTION_INVALID', 'POSITION_NOT_IN_UNIT');
      if (personPositions.get(record.personId) !== record.positionId)
        throw new ProductionError(
          'PRODUCTION_INVALID',
          'PERSON_NOT_ON_POSITION',
        );
      if (
        record.overtimeMinutes > 0 &&
        record.status !== 'present' &&
        record.status !== 'rest'
      )
        throw new ProductionError(
          'PRODUCTION_INVALID',
          'OVERTIME_WITHOUT_PRESENCE',
        );
      if (record.overtimeMinutes > 0 && !(record.overtimeContent ?? '').trim())
        throw new ProductionError(
          'PRODUCTION_INVALID',
          'OVERTIME_CONTENT_REQUIRED',
        );
      const existing = await connection
        .repository('prdAttendanceRecords')
        .findOne({
          filter: (f) =>
            f.and([
              f.string('personId').eq(record.personId),
              f.date('workDate').on(input.workDate),
              f.string('shift').eq(input.shift),
            ]),
        });
      const values = {
        subjectId,
        unitId: input.unitId,
        personId: record.personId,
        positionId: record.positionId,
        workDate: input.workDate,
        shift: input.shift,
        status: record.status,
        absenceReason: record.absenceReason ?? null,
        overtimeMinutes: record.overtimeMinutes,
        overtimeContent: record.overtimeContent ?? null,
      };
      if (existing) {
        if (missingOnly)
          throw new ProductionError(
            'PRODUCTION_CONFLICT',
            'ATTENDANCE_ALREADY_RECORDED',
          );
        await connection.repository('prdAttendanceRecords').updateOne({
          filter: { id: text(existing.id) },
          values: {
            ...values,
            version: number(existing.version) + 1,
            updatedBy: principal.id,
            updatedAt: now,
          } as never,
        });
      } else {
        await connection.repository('prdAttendanceRecords').createOne({
          values: {
            ...values,
            id: randomUUID(),
            version: 1,
            createdBy: principal.id,
            updatedBy: principal.id,
            createdAt: now,
            updatedAt: now,
          } as never,
        });
      }
    }
    if (missingOnly) return;
    const submitted = new Set(input.records.map((record) => record.personId));
    const current = await connection
      .repository('prdAttendanceRecords')
      .findMany({
        filter: (f) =>
          f.and([
            f.string('unitId').eq(input.unitId),
            f.date('workDate').on(input.workDate),
            f.string('shift').eq(input.shift),
          ]),
        limit: 1000,
      });
    for (const row of current)
      if (!submitted.has(text(row.personId)))
        await connection
          .repository('prdAttendanceRecords')
          .deleteOne({ filter: { id: text(row.id) } });
  }

  async backfillAttendance(
    principal: ProductionPrincipal,
    actorName: string,
    id: string,
    input: ShiftAttendanceBackfill,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const report = await this.database
      .repository('prdShiftReports')
      .findOne({ filter: { id } });
    if (!report) throw new ProductionError('PRODUCTION_NOT_FOUND');
    const subjectId = text(report.subjectId);
    const unitId = text(report.unitId);
    const workDate = text(report.reportDate);
    const shift = text(report.shift) as ProductionShift;
    await this.resolveSubject(principal, subjectId, scope, true);
    await this.assertUnit(subjectId, unitId);
    if (!scope.readAll) {
      const identity = await resolveProductionIdentity(
        this.database,
        this.timeZone,
        principal,
      );
      if (!identity.units.some((unit) => unit.id === unitId))
        throw new ProductionError('PRODUCTION_FORBIDDEN', 'UNIT_NOT_ASSIGNED');
    }
    const roster = await this.roster(
      principal,
      { unitId, workDate, shift },
      scope,
    );
    const missing = new Map(
      roster.rows
        .filter((row) => row.status === 'unrecorded')
        .map((row) => [row.personId, row.positionId]),
    );
    for (const record of input.records) {
      if (missing.get(record.personId) !== record.positionId)
        throw new ProductionError(
          'PRODUCTION_CONFLICT',
          'ATTENDANCE_ALREADY_RECORDED',
        );
      missing.delete(record.personId);
    }
    await this.database.transaction(async (connection) => {
      await assertPeriodOpen(connection, subjectId, workDate);
      const current = await connection.repository('prdShiftReports').findOne({
        filter: {
          id,
          subjectId,
          unitId,
          status: 'confirmed',
          version: number(report.version),
        },
      });
      if (!current)
        throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
      await this.writeAttendance(
        connection,
        principal,
        subjectId,
        {
          unitId,
          workDate,
          shift,
          records: input.records.map((row) => ({ ...row, overtimeMinutes: 0 })),
        },
        true,
      );
      await recordFinanceAudit(
        connection,
        {
          subjectId,
          entityId: id,
          entityType: 'shift_report',
          action: 'attendance_backfill',
          actorId: principal.id,
          reason: input.evidence,
          after: {
            actorName,
            workDate,
            shift,
            personIds: input.records.map((row) => row.personId),
          },
        },
        true,
      );
    });
    return { count: input.records.length };
  }

  private async attendanceBackfills(reportId: string, subjectId: string) {
    const logs = await this.database.repository('finAuditLogs').findMany({
      filter: {
        subjectId,
        entityType: 'shift_report',
        entityId: reportId,
        action: 'attendance_backfill',
      },
      limit: 500,
      sort: (sort) => [sort.field('createdAt').desc()],
    });
    return logs.map((log) => {
      const metadata = JSON.parse(text(log.afterSnapshot) || '{}') as {
        actorName: string;
        personIds: string[];
      };
      return {
        id: text(log.id),
        recordedAt: text(log.createdAt),
        actorName: metadata.actorName,
        evidence: text(log.reason),
        personIds: metadata.personIds,
      };
    });
  }

  /** Identity and defaults for the single production reporting page. */
  async reportContext(principal: ProductionPrincipal, scope: ProductionScope) {
    const identity = await resolveProductionIdentity(
      this.database,
      this.timeZone,
      principal,
    );
    const current = businessShiftContext(this.timeZone);
    return {
      identity,
      businessDate: identity.today,
      reportDate: current.reportDate,
      shift: current.shift,
      canManage: scope.manage,
    };
  }

  async getReport(
    principal: ProductionPrincipal,
    query: ProductionReportQuery,
    scope: ProductionScope,
  ) {
    const unit = await this.findUnit(query.unitId);
    const subjectId = text(unit.subjectId);
    const resolved = await this.resolveSubject(principal, subjectId, scope);
    if (resolved) await this.assertUnit(resolved, query.unitId);
    const row = await this.database.repository('prdShiftReports').findOne({
      filter: (f) =>
        f.and([
          f.string('unitId').eq(query.unitId),
          f.date('reportDate').on(query.reportDate),
          f.string('shift').eq(query.shift),
        ]),
    });
    const report = row
      ? {
          ...(await this.shiftReportDetail(row)),
          balanceHistory: balanceHistory(row),
          attendanceBackfills: await this.attendanceBackfills(
            text(row.id),
            subjectId,
          ),
        }
      : null;
    const [attendance, downtime, overtime, equipment, weighbillRows] =
      await Promise.all([
        this.roster(
          principal,
          {
            unitId: query.unitId,
            workDate: query.reportDate,
            shift: query.shift,
          },
          scope,
        ),
        this.listDowntimeEvents(
          principal,
          { unitId: query.unitId, date: query.reportDate, shift: query.shift },
          scope,
        ),
        this.listOvertime(
          principal,
          { unitId: query.unitId, businessDate: query.reportDate },
          scope,
        ),
        this.listEquipment(principal, { unitId: query.unitId }, scope),
        this.database
          .repository('prdSlagWeighbills')
          .findMany({
            filter: { subjectId, businessDate: query.reportDate },
            limit: 5000,
          })
          .catch(() => [] as Row[]),
      ]);
    const activeWeighbills = weighbillRows.filter(
      (wb) => text(wb.status) !== 'void',
    );
    const roundTons = (value: number) => Math.round(value * 1000) / 1000;
    const weighbillSummary = {
      trips: activeWeighbills.length,
      netTons: roundTons(
        activeWeighbills.reduce((sum, wb) => sum + number(wb.netTons), 0),
      ),
      dryTons: roundTons(
        activeWeighbills.reduce((sum, wb) => sum + number(wb.dryTons), 0),
      ),
    };
    return {
      unit: {
        id: text(unit.id),
        code: text(unit.code),
        name: text(unit.name),
        subjectId,
      },
      reportDate: query.reportDate,
      shift: query.shift,
      materials: await this.unitMaterials(
        this.database,
        subjectId,
        query.unitId,
      ),
      equipment: equipment.equipment.filter(
        (item) => item.status !== 'retired',
      ),
      maintenance: await this.reportMaintenance(
        subjectId,
        query.unitId,
        query.reportDate,
      ),
      report,
      attendance,
      downtime,
      overtime,
      weighbillSummary,
    };
  }

  /**
   * One transaction for everything the shift lead records: the shift report,
   * the attendance roster, the downtime log and overtime requests. The rows
   * carry client generated ids so a retried submission stays idempotent.
   */
  async submitReport(
    principal: ProductionPrincipal,
    input: ProductionReportSave,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    if (input.reportDate > businessDate(this.timeZone))
      throw new ProductionError('PRODUCTION_INVALID', 'REPORT_DATE_FUTURE');
    const unit = await this.findUnit(input.unitId);
    const subjectId = await this.resolveSubject(
      principal,
      text(unit.subjectId),
      scope,
      true,
    );
    if (!subjectId) throw new ProductionError('PRODUCTION_INVALID');
    await this.assertUnit(subjectId, input.unitId);
    const identity = await resolveProductionIdentity(
      this.database,
      this.timeZone,
      principal,
    );
    const assigned = identity.units.find((item) => item.id === input.unitId);
    if (!scope.readAll && !assigned)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'UNIT_NOT_ASSIGNED');
    await this.database.transaction(async (connection) => {
      if (input.report)
        await this.writeShiftReport(
          connection,
          principal,
          subjectId,
          input,
          assigned?.positionId ?? null,
        );
      await this.writeAttendance(connection, principal, subjectId, {
        unitId: input.unitId,
        workDate: input.reportDate,
        shift: input.shift,
        records: input.attendance,
      });
      for (const row of input.downtime)
        await this.writeDowntime(
          connection,
          principal,
          subjectId,
          input.unitId,
          row,
        );
      for (const row of input.overtime)
        await this.writeOvertime(
          connection,
          principal,
          subjectId,
          input.unitId,
          input.reportDate,
          row,
        );
      for (const row of input.maintenance)
        await this.writeMaintenance(
          connection,
          principal,
          subjectId,
          input.unitId,
          input.reportDate,
          row,
        );
    });
    return this.getReport(
      principal,
      {
        unitId: input.unitId,
        reportDate: input.reportDate,
        shift: input.shift,
      },
      scope,
    );
  }

  private async writeShiftReport(
    connection: DatabaseConnection,
    principal: ProductionPrincipal,
    subjectId: string,
    input: ProductionReportSave,
    positionId: string | null,
  ) {
    const content = input.report!;
    const existing = await connection.repository('prdShiftReports').findOne({
      filter: (f) =>
        f.and([
          f.string('unitId').eq(input.unitId),
          f.date('reportDate').on(input.reportDate),
          f.string('shift').eq(input.shift),
        ]),
    });
    const values = {
      runtimeMinutes: content.runtimeMinutes,
      downtimeMinutes: content.downtimeMinutes,
      notes: content.notes ?? null,
    };
    let reportId: string;
    if (existing) {
      if (text(existing.status) !== 'draft')
        throw new ProductionError('PRODUCTION_INVALID', 'REPORT_NOT_DRAFT');
      if (!content.version)
        throw new ProductionError(
          'PRODUCTION_INVALID',
          'REPORT_VERSION_REQUIRED',
        );
      if (number(existing.version) !== content.version)
        throw new ProductionError('PRODUCTION_CONFLICT');
      const result = await connection.repository('prdShiftReports').updateOne({
        filter: { id: text(existing.id), version: content.version },
        values: {
          ...values,
          version: content.version + 1,
          updatedBy: principal.id,
          updatedAt: new Date().toISOString(),
        } as never,
      });
      if (!result.record) throw new ProductionError('PRODUCTION_CONFLICT');
      reportId = text(existing.id);
    } else {
      if (content.version)
        throw new ProductionError('PRODUCTION_NOT_FOUND', 'REPORT_NOT_FOUND');
      reportId = randomUUID();
      const now = new Date().toISOString();
      await connection.repository('prdShiftReports').createOne({
        values: {
          id: reportId,
          subjectId,
          unitId: input.unitId,
          reportDate: input.reportDate,
          shift: input.shift,
          status: 'draft',
          ...values,
          processedQuantity: '0',
          metalQuantity: '0',
          sandQuantity: '0',
          tailingsQuantity: '0',
          confirmedBy: null,
          confirmedAt: null,
          enteredBy: principal.id,
          enteredByPositionId: positionId,
          sourceChannel: 'manual',
          version: 1,
          createdBy: principal.id,
          updatedBy: principal.id,
          createdAt: now,
          updatedAt: now,
        } as never,
      });
    }
    await this.writeReportMaterials(
      connection,
      principal,
      subjectId,
      input.unitId,
      reportId,
      content.materials,
    );
  }

  /**
   * One row per configured material. The physical count is what the shift lead
   * typed; the book quantity is the stock balance at submission time, so the
   * report keeps the difference it showed even after the warehouse moves.
   */
  private async writeReportMaterials(
    connection: DatabaseConnection,
    principal: ProductionPrincipal,
    subjectId: string,
    unitId: string,
    reportId: string,
    materials: ProductionReportMaterial[],
  ) {
    const repository = connection.repository('prdShiftReportMaterials');
    await repository.deleteMany({ filter: { reportId } });
    if (!materials.length) return;
    const configs = await this.unitMaterials(connection, subjectId, unitId);
    const configBySku = new Map(
      configs.map((row) => [row.skuId, row] as const),
    );
    const now = new Date().toISOString();
    for (const material of materials) {
      const config = configBySku.get(material.skuId);
      if (!config)
        throw new ProductionError(
          'PRODUCTION_INVALID',
          'MATERIAL_NOT_CONFIGURED',
        );
      let bookQuantity: string | null = null;
      if (config.defaultWarehouseId) {
        const balances = await connection.repository('stockBalances').findMany({
          filter: {
            subjectId,
            skuId: material.skuId,
            warehouseId: config.defaultWarehouseId,
          },
          limit: 200,
        });
        const total = balances.reduce(
          (sum, row) => sum + stockMicros(text(row.quantity)),
          0n,
        );
        bookQuantity = stockQuantity(total);
      }
      await repository.createOne({
        values: {
          id: randomUUID(),
          reportId,
          subjectId,
          unitId,
          skuId: material.skuId,
          role: material.role,
          quantity: normalizeDecimal(material.quantity),
          stockQuantity:
            material.stockQuantity === null ||
            material.stockQuantity === undefined
              ? null
              : normalizeDecimal(material.stockQuantity),
          bookQuantity,
          note: material.note ?? '',
          version: 1,
          createdBy: principal.id,
          updatedBy: principal.id,
          createdAt: now,
          updatedAt: now,
        } as never,
      });
    }
    const roleTotals = new Map<string, bigint>();
    const outputTotals = new Map<string, bigint>();
    for (const material of materials) {
      const micros = stockMicros(material.quantity);
      roleTotals.set(
        material.role,
        (roleTotals.get(material.role) ?? 0n) + micros,
      );
      // 产出类型以单元物料清单为准：同一单元可有多个 product 行，
      // 金属/砂料分别按 outputType 聚合，避免砂料混入金属量。
      const config = configBySku.get(material.skuId);
      const outputType =
        config?.outputType ??
        (material.role === 'product'
          ? 'metal'
          : material.role === 'byproduct'
            ? 'sand'
            : null);
      if (outputType)
        outputTotals.set(
          outputType,
          (outputTotals.get(outputType) ?? 0n) + micros,
        );
    }
    await connection.repository('prdShiftReports').updateOne({
      filter: { id: reportId },
      values: {
        processedQuantity: stockQuantity(roleTotals.get('feedstock') ?? 0n),
        metalQuantity: stockQuantity(outputTotals.get('metal') ?? 0n),
        sandQuantity: stockQuantity(outputTotals.get('sand') ?? 0n),
        updatedBy: principal.id,
        updatedAt: now,
      } as never,
    });
  }

  private async writeDowntime(
    connection: WriteConnection,
    principal: ProductionPrincipal,
    subjectId: string,
    unitId: string,
    input: Omit<DowntimeInput, 'unitId'> & {
      id?: string;
      endedAt?: string | null;
      resolution?: string | null;
    },
  ) {
    if (input.equipmentId) {
      const equipment = await connection
        .repository('prdEquipment')
        .findOne({ filter: { id: input.equipmentId } });
      if (!equipment)
        throw new ProductionError(
          'PRODUCTION_NOT_FOUND',
          'EQUIPMENT_NOT_FOUND',
        );
      if (text(equipment.unitId) !== unitId)
        throw new ProductionError(
          'PRODUCTION_INVALID',
          'EQUIPMENT_NOT_IN_UNIT',
        );
    }
    const id = input.id ?? randomUUID();
    if (input.id) {
      const existing = await connection
        .repository('prdDowntimeEvents')
        .findOne({ filter: { id } });
      if (existing) {
        if (text(existing.unitId) !== unitId)
          throw new ProductionError(
            'PRODUCTION_INVALID',
            'DOWNTIME_ID_CONFLICT',
          );
        return existing;
      }
    }
    const startedAt = this.parseInstant(input.startedAt, 'STARTED_AT_INVALID');
    const endedAt = input.endedAt
      ? this.parseInstant(input.endedAt, 'ENDED_AT_INVALID')
      : null;
    let durationMinutes = 0;
    if (endedAt) {
      const diffMs = Date.parse(endedAt) - Date.parse(startedAt);
      if (diffMs < 0)
        throw new ProductionError('PRODUCTION_INVALID', 'ENDED_BEFORE_START');
      durationMinutes = Math.round(diffMs / 60000);
    }
    const closed = Boolean(endedAt);
    const now = new Date().toISOString();
    const eventNo = `DT-${this.localDate(startedAt).replaceAll(
      '-',
      '',
    )}-${id.slice(0, 4).toUpperCase()}`;
    await connection.repository('prdDowntimeEvents').createOne({
      values: {
        id,
        subjectId,
        unitId,
        equipmentId: input.equipmentId ?? null,
        eventNo,
        startedAt,
        endedAt,
        durationMinutes,
        category: input.category,
        impact: input.impact,
        status: closed ? 'closed' : 'open',
        description: input.description,
        resolution: closed ? (input.resolution ?? '当班已恢复') : null,
        reportedBy: principal.id,
        closedBy: closed ? principal.id : null,
        version: 1,
        createdBy: principal.id,
        updatedBy: principal.id,
        createdAt: now,
        updatedAt: now,
      } as never,
    });
    return (await connection
      .repository('prdDowntimeEvents')
      .findOne({ filter: { id } }))!;
  }

  private async writeOvertime(
    connection: WriteConnection,
    principal: ProductionPrincipal,
    subjectId: string,
    unitId: string,
    onDate: string,
    input: Omit<OvertimeInput, 'unitId' | 'businessDate'> & { id?: string },
  ) {
    const id = input.id ?? randomUUID();
    if (input.id) {
      const existing = await connection
        .repository('prdOvertimeRequests')
        .findOne({ filter: { id } });
      if (existing) {
        if (text(existing.unitId) !== unitId)
          throw new ProductionError(
            'PRODUCTION_INVALID',
            'OVERTIME_ID_CONFLICT',
          );
        return existing;
      }
    }
    const people = await this.productionPeople(
      connection,
      unitId,
      subjectId,
      onDate,
    );
    const person = people.find((row) => row.personId === input.personId);
    if (!person)
      throw new ProductionError('PRODUCTION_INVALID', 'PERSON_NOT_ON_POSITION');
    const now = new Date().toISOString();
    const requestNo = `OT-${onDate.replaceAll('-', '')}-${id
      .slice(0, 4)
      .toUpperCase()}`;
    await connection.repository('prdOvertimeRequests').createOne({
      values: {
        id,
        subjectId,
        unitId,
        personId: input.personId,
        positionId: person.positionId,
        businessDate: onDate,
        requestNo,
        hours: input.hours.toFixed(2),
        type: input.type,
        reason: input.reason,
        compensation: input.compensation,
        status: 'submitted',
        approverId: null,
        approverName: null,
        decidedAt: null,
        rejectReason: null,
        version: 1,
        createdBy: principal.id,
        updatedBy: principal.id,
        createdAt: now,
        updatedAt: now,
      } as never,
    });
    return (await connection
      .repository('prdOvertimeRequests')
      .findOne({ filter: { id } }))!;
  }

  private async writeMaintenance(
    connection: DatabaseConnection,
    principal: ProductionPrincipal,
    subjectId: string,
    unitId: string,
    reportDate: string,
    input: ProductionReportMaintenance,
  ) {
    const existing = await connection
      .repository('prdMaintenanceOrders')
      .findOne({ filter: { id: input.id } });
    if (existing) {
      if (text(existing.unitId) !== unitId)
        throw new ProductionError(
          'PRODUCTION_INVALID',
          'MAINTENANCE_ID_CONFLICT',
        );
      return existing;
    }
    const equipment = await connection
      .repository('prdEquipment')
      .findOne({ filter: { id: input.equipmentId } });
    if (!equipment)
      throw new ProductionError('PRODUCTION_NOT_FOUND', 'EQUIPMENT_NOT_FOUND');
    if (text(equipment.unitId) !== unitId)
      throw new ProductionError('PRODUCTION_INVALID', 'EQUIPMENT_NOT_IN_UNIT');
    if (text(equipment.status) === 'retired')
      throw new ProductionError('PRODUCTION_INVALID', 'EQUIPMENT_RETIRED');
    const now = new Date().toISOString();
    const reportedAt = new Date(`${reportDate}T08:00:00+08:00`).toISOString();
    const orderNo = `MO-${reportDate.replaceAll('-', '')}-${input.id
      .slice(0, 4)
      .toUpperCase()}`;
    await connection.repository('prdMaintenanceOrders').createOne({
      values: {
        id: input.id,
        subjectId,
        unitId,
        equipmentId: input.equipmentId,
        planId: null,
        orderNo,
        type: input.kind === 'maintenance' ? 'preventive' : 'repair',
        priority: 'normal',
        status: 'reported',
        reportedBy: principal.id,
        reportedAt,
        assigneeName: input.assigneeName ?? null,
        description: input.description,
        cause: null,
        solution: null,
        startedAt: null,
        finishedAt: null,
        downtimeMinutes: 0,
        version: 1,
        createdBy: principal.id,
        updatedBy: principal.id,
        createdAt: now,
        updatedAt: now,
      } as never,
    });
    return (await connection
      .repository('prdMaintenanceOrders')
      .findOne({ filter: { id: input.id } }))!;
  }

  private async reportMaintenance(
    subjectId: string,
    unitId: string,
    reportDate: string,
  ) {
    const rows = await this.database
      .repository('prdMaintenanceOrders')
      .findMany({
        filter: (f) =>
          f.and([
            f.string('subjectId').eq(subjectId),
            f.string('unitId').eq(unitId),
          ]),
        limit: 1000,
        sort: (sort) => [sort.field('reportedAt').desc()],
      });
    const todays = rows.filter(
      (row) => this.localDate(row.reportedAt) === reportDate,
    );
    const equipmentIds = [
      ...new Set(todays.map((row) => text(row.equipmentId))),
    ];
    const equipment = equipmentIds.length
      ? await this.database.repository('prdEquipment').findMany({
          filter: (f) => f.or(equipmentIds.map((id) => f.string('id').eq(id))),
          limit: 1000,
        })
      : [];
    const names = new Map(
      equipment.map((row) => [text(row.id), text(row.name)] as const),
    );
    return todays.map((row) =>
      this.maintenanceView(row, names.get(text(row.equipmentId)) ?? ''),
    );
  }

  async getSchedule(
    principal: ProductionPrincipal,
    input: { unitId: string; scheduleDate: string; shift: ProductionShift },
    scope: ProductionScope,
  ) {
    const unit = await this.findUnit(input.unitId);
    const subjectId = text(unit.subjectId);
    await this.resolveSubject(principal, subjectId, scope);
    const subject = await this.database
      .repository('orgSubjects')
      .findOne({ filter: { id: subjectId } });
    const row = await this.database.repository('prdSchedules').findOne({
      filter: (f) =>
        f.and([
          f.string('subjectId').eq(subjectId),
          f.string('unitId').eq(input.unitId),
          f.date('scheduleDate').on(input.scheduleDate),
          f.string('shift').eq(input.shift),
        ]),
    });
    return this.schedulePayload(
      row ?? null,
      input.unitId,
      text(unit.name),
      subjectId,
      text(subject?.name),
      input.scheduleDate,
      input.shift,
    );
  }

  async saveSchedule(
    principal: ProductionPrincipal,
    input: {
      unitId: string;
      scheduleDate: string;
      shift: ProductionShift;
      personIds: string[];
      notes?: string | null;
    },
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const unit = await this.findUnit(input.unitId);
    const subjectId = text(unit.subjectId);
    await this.resolveSubject(principal, subjectId, scope);
    const candidates = await this.productionPeople(
      this.database,
      input.unitId,
      subjectId,
      input.scheduleDate,
    );
    const candidateIds = new Set(candidates.map((person) => person.personId));
    const candidateById = new Map(
      candidates.map((person) => [person.personId, person] as const),
    );
    const personIds = [...new Set(input.personIds)];
    if (personIds.some((personId) => !candidateIds.has(personId)))
      throw new ProductionError(
        'PRODUCTION_INVALID',
        'SCHEDULE_PERSON_NOT_IN_UNIT',
      );
    const now = new Date().toISOString();
    const existing = await this.database.repository('prdSchedules').findOne({
      filter: (f) =>
        f.and([
          f.string('subjectId').eq(subjectId),
          f.string('unitId').eq(input.unitId),
          f.date('scheduleDate').on(input.scheduleDate),
          f.string('shift').eq(input.shift),
        ]),
    });
    const scheduleId = existing ? text(existing.id) : randomUUID();
    await this.database.transaction(async (c) => {
      if (existing) {
        await c.repository('prdSchedules').updateMany({
          filter: { id: scheduleId },
          values: {
            notes: input.notes ?? null,
            status: 'draft',
            version: number(existing.version) + 1,
            updatedBy: principal.id,
            updatedAt: now,
          } as never,
        });
      } else {
        await c.repository('prdSchedules').createOne({
          values: {
            id: scheduleId,
            subjectId,
            unitId: input.unitId,
            scheduleDate: input.scheduleDate,
            shift: input.shift,
            status: 'draft',
            notes: input.notes ?? null,
            version: 1,
            createdBy: principal.id,
            updatedBy: principal.id,
            createdAt: now,
            updatedAt: now,
          } as never,
        });
      }
      await c
        .repository('prdScheduleAssignments')
        .deleteMany({ filter: { scheduleId } });
      for (const personId of personIds) {
        const candidate = candidateById.get(personId)!;
        await c.repository('prdScheduleAssignments').createOne({
          values: {
            id: randomUUID(),
            scheduleId,
            subjectId,
            unitId: input.unitId,
            personId,
            positionId: candidate.positionId,
            createdBy: principal.id,
            createdAt: now,
          } as never,
        });
      }
    });
    return this.getSchedule(principal, input, scope);
  }

  async publishSchedule(
    principal: ProductionPrincipal,
    id: string,
    scope: ProductionScope,
  ) {
    if (!scope.approve)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdSchedules')
      .findOne({ filter: { id } });
    if (!row)
      throw new ProductionError('PRODUCTION_NOT_FOUND', 'SCHEDULE_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope);
    const assignments = await this.database
      .repository('prdScheduleAssignments')
      .count({ filter: { scheduleId: id } });
    if (!assignments)
      throw new ProductionError('PRODUCTION_INVALID', 'SCHEDULE_EMPTY');
    await this.database.repository('prdSchedules').updateMany({
      filter: { id },
      values: {
        status: 'published',
        version: number(row.version) + 1,
        updatedBy: principal.id,
        updatedAt: new Date().toISOString(),
      } as never,
    });
    return { id, status: 'published' };
  }

  private async validateEquipmentAsset(
    subjectId: string,
    assetId: string | null | undefined,
  ): Promise<Row | null> {
    if (!assetId) return null;
    const asset = await this.database
      .repository('assets')
      .findOne({ filter: { id: assetId } });
    if (!asset)
      throw new ProductionError('PRODUCTION_INVALID', 'ASSET_NOT_FOUND');
    if (text(asset.subjectId) !== subjectId)
      throw new ProductionError(
        'PRODUCTION_FORBIDDEN',
        'ASSET_SUBJECT_MISMATCH',
      );
    if (text(asset.status) === 'scrapped')
      throw new ProductionError('PRODUCTION_INVALID', 'ASSET_SCRAPPED');
    return asset;
  }

  async listEquipment(
    principal: ProductionPrincipal,
    query: { unitId?: string },
    scope: ProductionScope,
  ) {
    const company = await this.resolveSubject(principal, undefined, scope);
    let unit: Row | null = null;
    if (query.unitId) {
      unit = await this.findUnit(query.unitId);
      if (company && text(unit.subjectId) !== company)
        throw new ProductionError('PRODUCTION_FORBIDDEN');
    }
    const subjectId = unit ? text(unit.subjectId) : (company ?? undefined);
    const filter = {
      ...(subjectId ? { subjectId } : {}),
      ...(unit ? { unitId: text(unit.id) } : {}),
    };
    const rows = await this.database.repository('prdEquipment').findMany({
      filter: Object.keys(filter).length > 0 ? filter : undefined,
      limit: 5000,
      sort: (sort) => [sort.field('code').asc()],
    });
    const assetIds = [
      ...new Set(rows.map((row) => text(row.assetId)).filter(Boolean)),
    ];
    const assets = assetIds.length
      ? await this.database.repository('assets').findMany({
          filter: (f) =>
            f.or(assetIds.map((assetId) => f.string('id').eq(assetId))),
          limit: 5000,
        })
      : [];
    const assetsById = new Map(
      assets.map((asset) => [text(asset.id), asset] as const),
    );
    return {
      equipment: rows.map((row) =>
        this.equipmentView(row, assetsById.get(text(row.assetId)) ?? null),
      ),
    };
  }

  async createEquipment(
    principal: ProductionPrincipal,
    input: EquipmentInput,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const unit = await this.findUnit(input.unitId);
    const subjectId = text(unit.subjectId);
    await this.resolveSubject(principal, subjectId, scope, true);
    const asset = await this.validateEquipmentAsset(subjectId, input.assetId);
    const duplicate = await this.database.repository('prdEquipment').exists({
      filter: { subjectId, code: input.code },
    });
    if (duplicate)
      throw new ProductionError('PRODUCTION_CONFLICT', 'EQUIPMENT_CODE_EXISTS');
    const now = new Date().toISOString();
    const id = randomUUID();
    await this.database.repository('prdEquipment').createOne({
      values: {
        id,
        subjectId,
        unitId: input.unitId,
        code: input.code,
        name: input.name,
        category: input.category ?? null,
        criticality: input.criticality,
        status: input.status,
        location: input.location ?? null,
        commissionedOn: input.commissionedOn ?? null,
        assetId: input.assetId ?? null,
        notes: input.notes ?? null,
        version: 1,
        createdBy: principal.id,
        updatedBy: principal.id,
        createdAt: now,
        updatedAt: now,
      } as never,
    });
    return this.equipmentView(
      (await this.database
        .repository('prdEquipment')
        .findOne({ filter: { id } }))!,
      asset,
    );
  }

  async updateEquipment(
    principal: ProductionPrincipal,
    id: string,
    input: EquipmentUpdate,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database.repository('prdEquipment').findOne({
      filter: { id },
    });
    if (!row)
      throw new ProductionError('PRODUCTION_NOT_FOUND', 'EQUIPMENT_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope, true);
    if (number(row.version) !== input.version)
      throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
    if (input.assetId !== undefined)
      await this.validateEquipmentAsset(text(row.subjectId), input.assetId);
    const equipmentUpdated = await this.database
      .repository('prdEquipment')
      .updateMany({
        filter: { id, version: input.version },
        values: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.criticality !== undefined
            ? { criticality: input.criticality }
            : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.assetId !== undefined ? { assetId: input.assetId } : {}),
          ...(input.location !== undefined ? { location: input.location } : {}),
          ...(input.commissionedOn !== undefined
            ? { commissionedOn: input.commissionedOn }
            : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          version: input.version + 1,
          updatedBy: principal.id,
          updatedAt: new Date().toISOString(),
        } as never,
      });
    if (equipmentUpdated.updatedCount === 0)
      throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
    const updatedRow = (await this.database
      .repository('prdEquipment')
      .findOne({ filter: { id } }))!;
    const linkedAsset = text(updatedRow.assetId)
      ? await this.database
          .repository('assets')
          .findOne({ filter: { id: text(updatedRow.assetId) } })
      : null;
    return this.equipmentView(updatedRow, linkedAsset);
  }

  async listMaintenancePlans(
    principal: ProductionPrincipal,
    query: { unitId?: string },
    scope: ProductionScope,
  ) {
    const company = await this.resolveSubject(principal, undefined, scope);
    let unit: Row | null = null;
    if (query.unitId) {
      unit = await this.findUnit(query.unitId);
      if (company && text(unit.subjectId) !== company)
        throw new ProductionError('PRODUCTION_FORBIDDEN');
    }
    const subjectId = unit ? text(unit.subjectId) : (company ?? undefined);
    const filter = {
      ...(subjectId ? { subjectId } : {}),
      ...(unit ? { unitId: text(unit.id) } : {}),
    };
    const rows = await this.database
      .repository('prdMaintenancePlans')
      .findMany({
        filter: Object.keys(filter).length > 0 ? filter : undefined,
        limit: 5000,
        sort: (sort) => [sort.field('nextDueOn').asc()],
      });
    const equipmentIds = [...new Set(rows.map((row) => text(row.equipmentId)))];
    const equipmentRows =
      equipmentIds.length > 0
        ? await this.database.repository('prdEquipment').findMany({
            filter: (f) =>
              f.or(equipmentIds.map((id) => f.string('id').eq(id))),
            limit: 5000,
          })
        : [];
    const equipmentNames = new Map(
      equipmentRows.map((row) => [text(row.id), text(row.name)]),
    );
    const orders = await this.database
      .repository('prdMaintenanceOrders')
      .findMany({
        filter: subjectId ? { subjectId } : undefined,
        limit: 5000,
      });
    const openByPlan = new Map(
      orders
        .filter(
          (row) =>
            text(row.planId) &&
            ['reported', 'in_progress'].includes(text(row.status)),
        )
        .map((row) => [text(row.planId), row]),
    );
    return {
      plans: rows.map((row) =>
        this.maintenancePlanView(
          row,
          equipmentNames.get(text(row.equipmentId)) ?? '',
          openByPlan.get(text(row.id)) ?? null,
        ),
      ),
    };
  }

  async createMaintenancePlan(
    principal: ProductionPrincipal,
    input: MaintenancePlanInput,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const unit = await this.findUnit(input.unitId);
    const subjectId = text(unit.subjectId);
    await this.resolveSubject(principal, subjectId, scope, true);
    const equipment = await this.database
      .repository('prdEquipment')
      .findOne({ filter: { id: input.equipmentId } });
    if (!equipment)
      throw new ProductionError('PRODUCTION_NOT_FOUND', 'EQUIPMENT_NOT_FOUND');
    if (text(equipment.unitId) !== input.unitId)
      throw new ProductionError('PRODUCTION_INVALID', 'EQUIPMENT_NOT_IN_UNIT');
    const duplicate = await this.database
      .repository('prdMaintenancePlans')
      .exists({
        filter: { equipmentId: input.equipmentId, name: input.name },
      });
    if (duplicate)
      throw new ProductionError('PRODUCTION_CONFLICT', 'PLAN_NAME_EXISTS');
    const now = new Date().toISOString();
    const id = randomUUID();
    await this.database.repository('prdMaintenancePlans').createOne({
      values: {
        id,
        subjectId,
        unitId: input.unitId,
        equipmentId: input.equipmentId,
        name: input.name,
        type: input.type,
        intervalDays: input.intervalDays,
        nextDueOn: input.nextDueOn,
        checklist: input.checklist ?? null,
        assigneeName: input.assigneeName ?? null,
        status: 'active',
        lastCompletedOn: null,
        lastOrderId: null,
        version: 1,
        createdBy: principal.id,
        updatedBy: principal.id,
        createdAt: now,
        updatedAt: now,
      } as never,
    });
    return this.maintenancePlanView(
      (await this.database
        .repository('prdMaintenancePlans')
        .findOne({ filter: { id } }))!,
      text(equipment.name),
      null,
    );
  }

  async updateMaintenancePlan(
    principal: ProductionPrincipal,
    id: string,
    input: MaintenancePlanUpdate,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdMaintenancePlans')
      .findOne({ filter: { id } });
    if (!row)
      throw new ProductionError('PRODUCTION_NOT_FOUND', 'PLAN_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope);
    if (number(row.version) !== input.version)
      throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
    const now = new Date().toISOString();
    await this.database.repository('prdMaintenancePlans').updateMany({
      filter: { id },
      values: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.intervalDays !== undefined
          ? { intervalDays: input.intervalDays }
          : {}),
        ...(input.nextDueOn !== undefined
          ? { nextDueOn: input.nextDueOn }
          : {}),
        ...(input.checklist !== undefined
          ? { checklist: input.checklist }
          : {}),
        ...(input.assigneeName !== undefined
          ? { assigneeName: input.assigneeName }
          : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        version: input.version + 1,
        updatedBy: principal.id,
        updatedAt: now,
      } as never,
    });
    const updated = (await this.database
      .repository('prdMaintenancePlans')
      .findOne({ filter: { id } }))!;
    const equipment = await this.database
      .repository('prdEquipment')
      .findOne({ filter: { id: text(updated.equipmentId) } });
    return this.maintenancePlanView(
      updated,
      equipment ? text(equipment.name) : '',
      null,
    );
  }

  async generatePlanOrder(
    principal: ProductionPrincipal,
    planId: string,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const plan = await this.database
      .repository('prdMaintenancePlans')
      .findOne({ filter: { id: planId } });
    if (!plan)
      throw new ProductionError('PRODUCTION_NOT_FOUND', 'PLAN_NOT_FOUND');
    const subjectId = text(plan.subjectId);
    await this.resolveSubject(principal, subjectId, scope);
    if (text(plan.status) !== 'active')
      throw new ProductionError('PRODUCTION_INVALID', 'PLAN_PAUSED');
    const equipment = await this.database
      .repository('prdEquipment')
      .findOne({ filter: { id: text(plan.equipmentId) } });
    if (!equipment)
      throw new ProductionError('PRODUCTION_NOT_FOUND', 'EQUIPMENT_NOT_FOUND');
    if (text(equipment.status) === 'retired')
      throw new ProductionError('PRODUCTION_INVALID', 'EQUIPMENT_RETIRED');
    const existing = (
      await this.database.repository('prdMaintenanceOrders').findMany({
        filter: { planId },
        limit: 10,
      })
    ).find((order) => ['reported', 'in_progress'].includes(text(order.status)));
    if (existing)
      return {
        ...this.maintenanceView(existing, text(equipment.name)),
        existing: true,
      };
    const now = new Date().toISOString();
    const orderNo = `MO-${now.slice(0, 10).replaceAll('-', '')}-${randomUUID().slice(0, 4).toUpperCase()}`;
    const description = [text(plan.name), text(plan.checklist) || null]
      .filter(Boolean)
      .join('\n');
    const id = randomUUID();
    await this.database.transaction(async (c) => {
      await c.repository('prdMaintenanceOrders').createOne({
        values: {
          id,
          subjectId,
          unitId: text(plan.unitId),
          equipmentId: text(plan.equipmentId),
          planId,
          orderNo,
          type: text(plan.type),
          priority: 'normal',
          status: 'reported',
          reportedBy: principal.id,
          reportedAt: now,
          assigneeName: plan.assigneeName ?? null,
          description,
          cause: null,
          solution: null,
          startedAt: null,
          finishedAt: null,
          downtimeMinutes: 0,
          version: 1,
          createdBy: principal.id,
          updatedBy: principal.id,
          createdAt: now,
          updatedAt: now,
        } as never,
      });
      await c.repository('prdMaintenancePlans').updateMany({
        filter: { id: planId },
        values: { lastOrderId: id, updatedAt: now } as never,
      });
    });
    return {
      ...this.maintenanceView(
        (await this.database
          .repository('prdMaintenanceOrders')
          .findOne({ filter: { id } }))!,
        text(equipment.name),
      ),
      existing: false,
    };
  }

  async listMaintenanceOrders(
    principal: ProductionPrincipal,
    query: { unitId?: string; status?: string },
    scope: ProductionScope,
  ) {
    const company = await this.resolveSubject(principal, undefined, scope);
    let unit: Row | null = null;
    if (query.unitId) {
      unit = await this.findUnit(query.unitId);
      if (company && text(unit.subjectId) !== company)
        throw new ProductionError('PRODUCTION_FORBIDDEN');
    }
    const subjectId = unit ? text(unit.subjectId) : (company ?? undefined);
    const filter = {
      ...(subjectId ? { subjectId } : {}),
      ...(unit ? { unitId: text(unit.id) } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const rows = await this.database
      .repository('prdMaintenanceOrders')
      .findMany({
        filter: Object.keys(filter).length > 0 ? filter : undefined,
        limit: 1000,
        sort: (sort) => [sort.field('reportedAt').desc()],
      });
    const equipmentIds = [...new Set(rows.map((row) => text(row.equipmentId)))];
    const equipment = equipmentIds.length
      ? await this.database.repository('prdEquipment').findMany({
          filter: (f) =>
            f.or(
              equipmentIds.map((equipmentId) => f.string('id').eq(equipmentId)),
            ),
          limit: 5000,
        })
      : [];
    const names = new Map(
      equipment.map((row) => [text(row.id), text(row.name)] as const),
    );
    return {
      orders: rows.map((row) =>
        this.maintenanceView(row, names.get(text(row.equipmentId)) ?? ''),
      ),
    };
  }

  async createMaintenanceOrder(
    principal: ProductionPrincipal,
    input: MaintenanceInput,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const unit = await this.findUnit(input.unitId);
    const subjectId = text(unit.subjectId);
    await this.resolveSubject(principal, subjectId, scope, true);
    const equipment = await this.database
      .repository('prdEquipment')
      .findOne({ filter: { id: input.equipmentId } });
    if (!equipment)
      throw new ProductionError('PRODUCTION_NOT_FOUND', 'EQUIPMENT_NOT_FOUND');
    if (text(equipment.unitId) !== input.unitId)
      throw new ProductionError('PRODUCTION_INVALID', 'EQUIPMENT_NOT_IN_UNIT');
    if (text(equipment.status) === 'retired')
      throw new ProductionError('PRODUCTION_INVALID', 'EQUIPMENT_RETIRED');
    const now = new Date().toISOString();
    const reportedAt = input.reportedAt ?? now;
    const orderNo = `MO-${reportedAt.slice(0, 10).replaceAll('-', '')}-${randomUUID().slice(0, 4).toUpperCase()}`;
    const id = randomUUID();
    await this.database.repository('prdMaintenanceOrders').createOne({
      values: {
        id,
        subjectId,
        unitId: input.unitId,
        equipmentId: input.equipmentId,
        orderNo,
        type: input.type,
        priority: input.priority,
        status: 'reported',
        reportedBy: principal.id,
        reportedAt,
        assigneeName: input.assigneeName ?? null,
        description: input.description,
        cause: null,
        solution: null,
        startedAt: null,
        finishedAt: null,
        downtimeMinutes: 0,
        version: 1,
        createdBy: principal.id,
        updatedBy: principal.id,
        createdAt: now,
        updatedAt: now,
      } as never,
    });
    return this.maintenanceView(
      (await this.database
        .repository('prdMaintenanceOrders')
        .findOne({ filter: { id } }))!,
      text(equipment.name),
    );
  }

  async updateMaintenanceOrder(
    principal: ProductionPrincipal,
    id: string,
    input: MaintenanceUpdate,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdMaintenanceOrders')
      .findOne({ filter: { id } });
    if (!row)
      throw new ProductionError(
        'PRODUCTION_NOT_FOUND',
        'MAINTENANCE_NOT_FOUND',
      );
    await this.resolveSubject(principal, text(row.subjectId), scope);
    if (number(row.version) !== input.version)
      throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
    const current = text(row.status);
    const next = input.status ?? current;
    const allowed: Record<string, string[]> = {
      reported: ['reported', 'in_progress', 'cancelled'],
      in_progress: ['in_progress', 'completed', 'cancelled'],
      completed: ['completed'],
      cancelled: ['cancelled'],
    };
    if (!allowed[current]?.includes(next))
      throw new ProductionError(
        'PRODUCTION_INVALID',
        'MAINTENANCE_STATUS_INVALID',
      );
    if (next === 'completed' && !(input.solution ?? text(row.solution)).trim())
      throw new ProductionError(
        'PRODUCTION_INVALID',
        'MAINTENANCE_SOLUTION_REQUIRED',
      );
    const now = new Date().toISOString();
    const planId = text(row.planId);
    const plan = planId
      ? await this.database
          .repository('prdMaintenancePlans')
          .findOne({ filter: { id: planId } })
      : null;
    const startedAt =
      next === 'in_progress'
        ? text(row.startedAt) || now
        : text(row.startedAt) || null;
    const finishedAt =
      next === 'completed' ? now : text(row.finishedAt) || null;
    await this.database.transaction(async (c) => {
      await c.repository('prdMaintenanceOrders').updateMany({
        filter: { id },
        values: {
          status: next,
          ...(input.assigneeName !== undefined
            ? { assigneeName: input.assigneeName }
            : {}),
          ...(input.cause !== undefined ? { cause: input.cause } : {}),
          ...(input.solution !== undefined ? { solution: input.solution } : {}),
          ...(input.downtimeMinutes !== undefined
            ? { downtimeMinutes: input.downtimeMinutes }
            : {}),
          startedAt,
          finishedAt,
          version: input.version + 1,
          updatedBy: principal.id,
          updatedAt: now,
        } as never,
      });
      const equipmentId = text(row.equipmentId);
      const eqRow = await c
        .repository('prdEquipment')
        .findOne({ filter: { id: equipmentId } });
      const linkedAssetId = eqRow ? text(eqRow.assetId) : '';
      if (next === 'in_progress') {
        if (eqRow && text(eqRow.status) !== 'retired')
          await c.repository('prdEquipment').updateMany({
            filter: { id: equipmentId },
            values: { status: 'maintenance', updatedAt: now } as never,
          });
        if (linkedAssetId) {
          const asset = await c
            .repository('assets')
            .findOne({ filter: { id: linkedAssetId } });
          if (
            asset &&
            text(asset.status) !== 'scrapped' &&
            text(asset.status) !== 'maintenance'
          ) {
            const fromStatus = text(asset.status);
            await c.repository('assets').updateMany({
              filter: { id: linkedAssetId },
              values: {
                status: 'maintenance',
                version: number(asset.version) + 1,
                updatedBy: principal.id,
                updatedAt: new Date(),
              } as never,
            });
            await c.repository('assetEvents').createOne({
              values: {
                id: randomUUID(),
                assetId: linkedAssetId,
                subjectId: text(asset.subjectId),
                action: 'maintenance_start',
                fromStatus,
                toStatus: 'maintenance',
                actorId: principal.id,
                note: `维保工单 ${text(row.orderNo)} 开始维修`,
                createdAt: new Date(),
              } as never,
            });
          }
        }
      }
      if (next === 'completed' || next === 'cancelled') {
        const otherOpen = await c.repository('prdMaintenanceOrders').findMany({
          filter: { equipmentId, status: 'in_progress' },
          limit: 10,
        });
        const stillInProgress = otherOpen.some((o) => text(o.id) !== id);
        if (!stillInProgress) {
          if (eqRow && text(eqRow.status) === 'maintenance')
            await c.repository('prdEquipment').updateMany({
              filter: { id: equipmentId },
              values: { status: 'active', updatedAt: now } as never,
            });
          if (linkedAssetId) {
            const asset = await c
              .repository('assets')
              .findOne({ filter: { id: linkedAssetId } });
            if (asset && text(asset.status) === 'maintenance') {
              const restoredStatus = text(asset.custodianEmployeeId)
                ? 'assigned'
                : 'in_stock';
              await c.repository('assets').updateMany({
                filter: { id: linkedAssetId },
                values: {
                  status: restoredStatus,
                  version: number(asset.version) + 1,
                  updatedBy: principal.id,
                  updatedAt: new Date(),
                } as never,
              });
              await c.repository('assetEvents').createOne({
                values: {
                  id: randomUUID(),
                  assetId: linkedAssetId,
                  subjectId: text(asset.subjectId),
                  action: 'maintenance_end',
                  fromStatus: 'maintenance',
                  toStatus: restoredStatus,
                  actorId: principal.id,
                  note: `维保工单 ${text(row.orderNo)} ${next === 'completed' ? '完工' : '取消'}`,
                  createdAt: new Date(),
                } as never,
              });
            }
          }
        }
      }
      if (next === 'completed' && plan) {
        const completedOn = businessDate(this.timeZone);
        await c.repository('prdMaintenancePlans').updateMany({
          filter: { id: planId },
          values: {
            lastCompletedOn: completedOn,
            nextDueOn: addDays(completedOn, number(plan.intervalDays)),
            lastOrderId: id,
            version: number(plan.version) + 1,
            updatedBy: principal.id,
            updatedAt: now,
          } as never,
        });
      }
    });
    const updated = (await this.database
      .repository('prdMaintenanceOrders')
      .findOne({ filter: { id } }))!;
    const equipment = await this.database
      .repository('prdEquipment')
      .findOne({ filter: { id: text(row.equipmentId) } });
    return this.maintenanceView(updated, equipment ? text(equipment.name) : '');
  }

  private maintenancePlanView(
    row: Row,
    equipmentName: string,
    openOrder: Row | null,
  ) {
    const today = businessDate(this.timeZone);
    const nextDueOn = text(row.nextDueOn);
    const status = text(row.status);
    const dueStatus =
      status === 'paused'
        ? 'paused'
        : nextDueOn < today
          ? 'overdue'
          : nextDueOn <= addDays(today, 7)
            ? 'due_soon'
            : 'ok';
    return {
      id: text(row.id),
      subjectId: text(row.subjectId),
      unitId: text(row.unitId),
      equipmentId: text(row.equipmentId),
      equipmentName,
      name: text(row.name),
      type: text(row.type),
      intervalDays: number(row.intervalDays),
      nextDueOn,
      checklist: text(row.checklist) || null,
      assigneeName: text(row.assigneeName) || null,
      status,
      dueStatus,
      lastCompletedOn: text(row.lastCompletedOn) || null,
      lastOrderId: text(row.lastOrderId) || null,
      openOrderId: openOrder ? text(openOrder.id) : null,
      openOrderNo: openOrder ? text(openOrder.orderNo) : null,
      version: number(row.version),
      updatedAt: text(row.updatedAt),
    };
  }

  private equipmentView(row: Row, asset: Row | null = null) {
    return {
      id: text(row.id),
      subjectId: text(row.subjectId),
      unitId: text(row.unitId),
      code: text(row.code),
      name: text(row.name),
      category: text(row.category) || null,
      criticality: text(row.criticality),
      status: text(row.status),
      location: text(row.location) || null,
      commissionedOn: text(row.commissionedOn) || null,
      assetId: text(row.assetId) || null,
      assetCode: asset ? text(asset.code) || null : null,
      assetName: asset ? text(asset.name) || null : null,
      notes: text(row.notes) || null,
      version: number(row.version),
      updatedAt: text(row.updatedAt),
    };
  }

  private maintenanceView(row: Row, equipmentName: string) {
    return {
      id: text(row.id),
      subjectId: text(row.subjectId),
      unitId: text(row.unitId),
      equipmentId: text(row.equipmentId),
      equipmentName,
      planId: text(row.planId) || null,
      orderNo: text(row.orderNo),
      type: text(row.type),
      priority: text(row.priority),
      status: text(row.status),
      reportedBy: text(row.reportedBy),
      reportedAt: text(row.reportedAt),
      assigneeName: text(row.assigneeName) || null,
      description: text(row.description),
      cause: text(row.cause) || null,
      solution: text(row.solution) || null,
      startedAt: text(row.startedAt) || null,
      finishedAt: text(row.finishedAt) || null,
      downtimeMinutes: number(row.downtimeMinutes),
      version: number(row.version),
      updatedAt: text(row.updatedAt),
    };
  }

  private scheduleView(row: Row) {
    return {
      id: text(row.id),
      subjectId: text(row.subjectId),
      unitId: text(row.unitId),
      scheduleDate: text(row.scheduleDate),
      shift: text(row.shift),
      status: text(row.status),
      notes: text(row.notes) || null,
      version: number(row.version),
      updatedAt: text(row.updatedAt),
    };
  }

  private async schedulePayload(
    row: Row | null,
    unitId: string,
    unitName: string,
    subjectId: string,
    subjectName: string,
    scheduleDate: string,
    shift: ProductionShift,
  ) {
    const people = await this.productionPeople(
      this.database,
      unitId,
      subjectId,
      scheduleDate,
    );
    const assignments = row
      ? await this.database
          .repository('prdScheduleAssignments')
          .findMany({ filter: { scheduleId: text(row.id) }, limit: 10000 })
      : [];
    const assigned = new Set(
      assignments.map((assignment) => text(assignment.personId)),
    );
    return {
      schedule: row ? this.scheduleView(row) : null,
      unit: { id: unitId, name: unitName },
      subjectName,
      scheduleDate,
      shift,
      people: people.map((person) => ({
        ...person,
        assigned: assigned.has(person.personId),
      })),
      summary: { planned: people.length, assigned: assigned.size },
    };
  }

  private async reportInputs(reportIds: string[]) {
    if (!reportIds.length) return new Map<string, Record<string, unknown>[]>();
    const inputs = await this.database
      .repository('prdShiftReportInputs')
      .findMany({
        filter: (f) =>
          f.or(reportIds.map((reportId) => f.string('reportId').eq(reportId))),
        limit: 5000,
        sort: (sort) => [sort.field('createdAt').asc()],
      });
    const skuIds = [...new Set(inputs.map((input) => text(input.skuId)))];
    const unitIds = [...new Set(inputs.map((input) => text(input.unitId)))];
    const documentIds = [
      ...new Set(
        inputs.map((input) => text(input.stockDocumentId)).filter(Boolean),
      ),
    ];
    const [skus, units, documents] = await Promise.all([
      skuIds.length
        ? this.database.repository('materialSkus').findMany({
            filter: (f) =>
              f.or(skuIds.map((skuId) => f.string('id').eq(skuId))),
            limit: 5000,
          })
        : [],
      unitIds.length
        ? this.database.repository('measureUnits').findMany({
            filter: (f) =>
              f.or(unitIds.map((unitId) => f.string('id').eq(unitId))),
            limit: 1000,
          })
        : [],
      documentIds.length
        ? this.database.repository('stockDocuments').findMany({
            filter: (f) =>
              f.or(
                documentIds.map((documentId) => f.string('id').eq(documentId)),
              ),
            limit: 1000,
          })
        : [],
    ]);
    const skuById = new Map(skus.map((sku) => [text(sku.id), sku] as const));
    const unitById = new Map(
      units.map((unit) => [text(unit.id), unit] as const),
    );
    const documentById = new Map(
      documents.map((document) => [text(document.id), document] as const),
    );
    const grouped = new Map<string, Record<string, unknown>[]>();
    for (const input of inputs) {
      const sku = skuById.get(text(input.skuId));
      const unit = unitById.get(text(input.unitId));
      const document = documentById.get(text(input.stockDocumentId));
      const view = {
        id: text(input.id),
        reportId: text(input.reportId),
        skuId: text(input.skuId),
        skuCode: text(sku?.code) || null,
        skuName: text(sku?.name) || null,
        quantity: text(input.quantity),
        unitId: text(input.unitId),
        unit: text(input.unit) || text(unit?.name) || null,
        sourceType: text(input.sourceType),
        issueRequestId: text(input.issueRequestId) || null,
        issueRequestLineId: text(input.issueRequestLineId) || null,
        stockDocumentId: text(input.stockDocumentId) || null,
        stockDocumentLineId: text(input.stockDocumentLineId) || null,
        stockDocumentCode: text(document?.code) || null,
        stockDocumentStatus: document ? text(document.status) : null,
        note: text(input.note) || null,
        version: number(input.version),
      };
      const list = grouped.get(text(input.reportId)) ?? [];
      list.push(view);
      grouped.set(text(input.reportId), list);
    }
    return grouped;
  }

  private reportView(row: Row) {
    return {
      id: text(row.id),
      subjectId: text(row.subjectId),
      unitId: text(row.unitId),
      reportDate: text(row.reportDate),
      shift: text(row.shift),
      status: text(row.status),
      processedQuantity: text(row.processedQuantity),
      metalQuantity: text(row.metalQuantity),
      sandQuantity: text(row.sandQuantity),
      tailingsQuantity: text(row.tailingsQuantity),
      runtimeMinutes: number(row.runtimeMinutes),
      downtimeMinutes: number(row.downtimeMinutes),
      notes: text(row.notes) || null,
      confirmedBy: text(row.confirmedBy) || null,
      balance: balanceSummary(row),
      confirmedAt: text(row.confirmedAt) || null,
      voidedBy: text(row.voidedBy) || null,
      voidedAt: text(row.voidedAt) || null,
      voidReason: text(row.voidReason) || null,
      reopenedBy: text(row.reopenedBy) || null,
      reopenedAt: text(row.reopenedAt) || null,
      correctionHistory: Array.isArray(row.correctionHistory)
        ? row.correctionHistory
        : [],
      version: number(row.version),
      updatedAt: text(row.updatedAt),
    };
  }

  private async shiftReportDetail(
    row: Row,
    inputs?: Record<string, unknown>[],
  ) {
    const reportInputs =
      inputs ??
      (await this.reportInputs([text(row.id)])).get(text(row.id)) ??
      [];
    const outputs = await this.database
      .repository('prdShiftReportOutputs')
      .findMany({
        filter: { reportId: text(row.id) },
        limit: 20,
        sort: (sort) => [sort.field('outputType').asc()],
      });
    const unit = await this.database
      .repository('orgUnits')
      .findOne({ filter: { id: text(row.unitId) } });
    const subject = await this.database
      .repository('orgSubjects')
      .findOne({ filter: { id: text(row.subjectId) } });
    const materialRows = await this.database
      .repository('prdShiftReportMaterials')
      .findMany({ filter: { reportId: text(row.id) }, limit: 200 });
    const documentIds = [
      ...new Set(
        [
          ...outputs.map((output) => text(output.stockDocumentId)),
          ...materialRows.map((material) => text(material.stockDocumentId)),
        ].filter(Boolean),
      ),
    ];
    const documents = documentIds.length
      ? await this.database.repository('stockDocuments').findMany({
          filter: (f) => f.or(documentIds.map((id) => f.string('id').eq(id))),
          limit: 50,
        })
      : [];
    const documentStatus = new Map(
      documents.map((document) => [text(document.id), text(document.status)]),
    );
    const materialSkuIds = [
      ...new Set(materialRows.map((material) => text(material.skuId))),
    ];
    const materialSkus = materialSkuIds.length
      ? await this.database.repository('materialSkus').findMany({
          filter: (f) =>
            f.or(materialSkuIds.map((id) => f.string('id').eq(id))),
          limit: 200,
        })
      : [];
    const materialUnitIds = [
      ...new Set(
        materialSkus.map((sku) => text(sku.baseUnitId)).filter(Boolean),
      ),
    ];
    const materialUnits = materialUnitIds.length
      ? await this.database.repository('measureUnits').findMany({
          filter: (f) =>
            f.or(materialUnitIds.map((id) => f.string('id').eq(id))),
          limit: 200,
        })
      : [];
    const skuName = new Map(
      materialSkus.map((sku) => [text(sku.id), sku] as const),
    );
    const unitName = new Map(
      materialUnits.map(
        (measure) => [text(measure.id), text(measure.name)] as const,
      ),
    );
    return {
      ...this.reportView(row),
      unitName: text(unit?.name),
      subjectName: text(subject?.name),
      inputs: reportInputs,
      materials: materialRows
        .map((material) => {
          const sku = skuName.get(text(material.skuId));
          return {
            id: text(material.id),
            skuId: text(material.skuId),
            skuCode: text(sku?.code),
            skuName: text(sku?.name),
            unit: unitName.get(text(sku?.baseUnitId)) ?? '',
            role: text(material.role),
            quantity: text(material.quantity),
            stockQuantity: text(material.stockQuantity) || null,
            bookQuantity: text(material.bookQuantity) || null,
            stockDocumentId: text(material.stockDocumentId) || null,
            stockDocumentStatus: material.stockDocumentId
              ? (documentStatus.get(text(material.stockDocumentId)) ?? null)
              : null,
            note: text(material.note) || null,
          };
        })
        .sort((left, right) => left.role.localeCompare(right.role)),
      outputs: outputs.map((output) => ({
        id: text(output.id),
        outputType: text(output.outputType),
        skuId: text(output.skuId),
        warehouseId: text(output.warehouseId) || null,
        quantity: text(output.quantity),
        stockDocumentId: text(output.stockDocumentId) || null,
        stockDocumentStatus: output.stockDocumentId
          ? (documentStatus.get(text(output.stockDocumentId)) ?? null)
          : null,
      })),
    };
  }

  async listShiftReports(
    principal: ProductionPrincipal,
    query: ShiftReportQuery,
    scope: ProductionScope,
  ) {
    const company = await this.resolveSubject(principal, undefined, scope);
    if (company) await this.assertUnit(company, query.unitId);
    const rows = await this.database.repository('prdShiftReports').findMany({
      filter: {
        unitId: query.unitId,
        ...(company ? { subjectId: company } : {}),
      },
      limit: 5000,
      sort: (sort) => [
        sort.field('reportDate').desc(),
        sort.field('shift').asc(),
      ],
    });
    const filtered = rows.filter(
      (row) =>
        (!query.reportDate || text(row.reportDate) === query.reportDate) &&
        (!query.status || text(row.status) === query.status),
    );
    const start = (query.page - 1) * query.pageSize;
    const pageRows = filtered.slice(start, start + query.pageSize);
    const inputsByReport = await this.reportInputs(
      pageRows.map((row) => text(row.id)),
    );
    return {
      data: await Promise.all(
        pageRows.map((row) =>
          this.shiftReportDetail(row, inputsByReport.get(text(row.id)) ?? []),
        ),
      ),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total: filtered.length,
      },
    };
  }

  async getShiftReport(
    principal: ProductionPrincipal,
    id: string,
    scope: ProductionScope,
    includeBalance = false,
  ) {
    const row = await this.database
      .repository('prdShiftReports')
      .findOne({ filter: { id } });
    if (!row) throw new ProductionError('PRODUCTION_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope);
    const report = await this.shiftReportDetail(row);
    const history = includeBalance ? balanceHistory(row) : [];
    if (!includeBalance) report.balance.unexplained = null;
    const attendance = includeBalance
      ? (
          await this.roster(
            principal,
            {
              unitId: report.unitId,
              workDate: report.reportDate,
              shift: report.shift as ProductionShift,
            },
            scope,
          )
        ).summary
      : null;
    const lastSubmission = [...history]
      .reverse()
      .find((item) => item.action === 'submit');
    return {
      ...report,
      balanceHistory: history,
      balanceAttendance: attendance,
      canReviewBalance:
        includeBalance &&
        scope.approve &&
        text(row.enteredBy) !== principal.id &&
        lastSubmission?.actorId !== principal.id,
    };
  }

  async recordBalance(
    principal: ProductionPrincipal,
    actorName: string,
    id: string,
    input: ShiftBalanceInput,
    scope: ProductionScope,
  ) {
    if (input.action === 'submit' ? !scope.manage : !scope.approve)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdShiftReports')
      .findOne({ filter: { id } });
    if (!row) throw new ProductionError('PRODUCTION_NOT_FOUND');
    const subjectId = text(row.subjectId);
    const unitId = text(row.unitId);
    await this.resolveSubject(principal, subjectId, scope, true);
    await this.assertUnit(subjectId, unitId);
    if (input.action === 'submit' && !scope.readAll) {
      const identity = await resolveProductionIdentity(
        this.database,
        this.timeZone,
        principal,
      );
      if (!identity.units.some((unit) => unit.id === unitId))
        throw new ProductionError('PRODUCTION_FORBIDDEN', 'UNIT_NOT_ASSIGNED');
    }
    if (text(row.status) !== 'confirmed')
      throw new ProductionError(
        'PRODUCTION_CONFLICT',
        'BALANCE_CONFIRMED_ONLY',
      );
    const history = balanceHistory(row);
    const latest = history.at(-1);
    if (number(row.version) !== input.version) {
      // A lost response may be retried, but never replay another actor's decision.
      if (
        latest?.version === input.version &&
        latest.actorId === principal.id &&
        Object.entries(input).every(
          ([key, value]) => Reflect.get(latest, key) === value,
        )
      )
        return { version: number(row.version), balance: balanceSummary(row) };
      throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
    }
    const submission = [...history]
      .reverse()
      .find((event) => event.action === 'submit');
    const data = input.action === 'submit' ? input : submission;
    if (!data || data.action !== 'submit')
      throw new ProductionError('PRODUCTION_CONFLICT', 'BALANCE_STATE_CHANGED');
    if (input.action === 'submit') {
      if (latest && latest.action !== 'return')
        throw new ProductionError(
          'PRODUCTION_CONFLICT',
          'BALANCE_STATE_CHANGED',
        );
    } else {
      if (
        submission?.actorId === principal.id ||
        text(row.enteredBy) === principal.id
      )
        throw new ProductionError('PRODUCTION_FORBIDDEN', 'SELF_APPROVAL');
      // An approved reconciliation can only be returned with a recorded reason.
      if (
        latest?.action !== 'submit' &&
        !(latest?.action === 'approve' && input.action === 'return')
      )
        throw new ProductionError(
          'PRODUCTION_CONFLICT',
          'BALANCE_STATE_CHANGED',
        );
    }
    const amounts = calculateBalance(row, data);
    if (input.action === 'approve' && amounts.unexplained !== '0')
      throw new ProductionError('PRODUCTION_INVALID', 'BALANCE_UNEXPLAINED');
    const now = new Date().toISOString();
    const event: BalanceEvent = {
      ...input,
      ...amounts,
      actorId: principal.id,
      actorName,
      recordedAt: now,
    };
    const updated = await this.database.transaction(async (tx) => {
      await lockSlagPeriod(tx, subjectId, text(row.reportDate));
      return tx.repository('prdShiftReports').updateOne({
        filter: { id, status: 'confirmed', version: input.version },
        values: {
          balanceHistory: [...history, event],
          version: input.version + 1,
          updatedBy: principal.id,
          updatedAt: now,
        } as never,
      });
    });
    if (!updated.record)
      throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
    return {
      version: input.version + 1,
      balance: balanceSummary(updated.record),
    };
  }

  async createShiftReport(
    principal: ProductionPrincipal,
    input: ShiftReportInput,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const unit = await this.findUnit(input.unitId);
    const subjectId = await this.resolveSubject(
      principal,
      text(unit.subjectId),
      scope,
      true,
    );
    if (!subjectId)
      throw new ProductionError('PRODUCTION_INVALID', 'SUBJECT_REQUIRED');
    await this.assertUnit(subjectId, input.unitId);
    const existing = await this.database.repository('prdShiftReports').findOne({
      filter: (f) =>
        f.and([
          f.string('unitId').eq(input.unitId),
          f.date('reportDate').on(input.reportDate),
          f.string('shift').eq(input.shift),
        ]),
    });
    if (existing)
      throw new ProductionError('PRODUCTION_CONFLICT', 'REPORT_EXISTS');
    const now = new Date().toISOString();
    const record = await this.database.repository('prdShiftReports').createOne({
      values: {
        id: randomUUID(),
        subjectId,
        unitId: input.unitId,
        reportDate: input.reportDate,
        shift: input.shift,
        status: 'draft',
        processedQuantity: normalizeDecimal(input.processedQuantity),
        metalQuantity: normalizeDecimal(input.metalQuantity),
        sandQuantity: normalizeDecimal(input.sandQuantity),
        tailingsQuantity: normalizeDecimal(input.tailingsQuantity),
        runtimeMinutes: input.runtimeMinutes,
        downtimeMinutes: input.downtimeMinutes,
        notes: input.notes ?? null,
        // 与 writeShiftReport 一致记录录入人，否则自报自批校验会被此入口绕过。
        enteredBy: principal.id,
        enteredByPositionId: null,
        sourceChannel: 'manual',
        confirmedBy: null,
        confirmedAt: null,
        version: 1,
        createdBy: principal.id,
        updatedBy: principal.id,
        createdAt: now,
        updatedAt: now,
      } as never,
    });
    return this.shiftReportDetail(record.record);
  }

  async updateShiftReport(
    principal: ProductionPrincipal,
    id: string,
    input: ShiftReportUpdate,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdShiftReports')
      .findOne({ filter: { id } });
    if (!row) throw new ProductionError('PRODUCTION_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope);
    if (text(row.status) !== 'draft')
      throw new ProductionError('PRODUCTION_INVALID', 'REPORT_NOT_DRAFT');
    if (number(row.version) !== input.version)
      throw new ProductionError('PRODUCTION_CONFLICT');
    const result = await this.database.repository('prdShiftReports').updateOne({
      filter: { id, version: input.version },
      values: {
        processedQuantity: normalizeDecimal(input.processedQuantity),
        metalQuantity: normalizeDecimal(input.metalQuantity),
        sandQuantity: normalizeDecimal(input.sandQuantity),
        tailingsQuantity: normalizeDecimal(input.tailingsQuantity),
        runtimeMinutes: input.runtimeMinutes,
        downtimeMinutes: input.downtimeMinutes,
        notes: input.notes ?? null,
        version: input.version + 1,
        updatedBy: principal.id,
        updatedAt: new Date().toISOString(),
      } as never,
    });
    if (!result.record) throw new ProductionError('PRODUCTION_CONFLICT');
    return this.shiftReportDetail(result.record);
  }

  async shiftReportInputOptions(
    principal: ProductionPrincipal,
    id: string,
    scope: ProductionScope,
  ) {
    const report = await this.database
      .repository('prdShiftReports')
      .findOne({ filter: { id } });
    if (!report) throw new ProductionError('PRODUCTION_NOT_FOUND');
    await this.resolveSubject(principal, text(report.subjectId), scope);
    const [skus, units, documents] = await Promise.all([
      this.database.repository('materialSkus').findMany({
        filter: { status: 'active' },
        limit: 10000,
        sort: (sort) => [sort.field('code').asc()],
      }),
      this.database.repository('measureUnits').findMany({
        limit: 1000,
        sort: (sort) => [sort.field('name').asc()],
      }),
      this.database.repository('stockDocuments').findMany({
        filter: {
          subjectId: text(report.subjectId),
          kind: 'issue',
          status: 'posted',
        },
        limit: 200,
        sort: (sort) => [
          sort.field('occurredOn').desc(),
          sort.field('createdAt').desc(),
        ],
      }),
    ]);
    const documentIds = documents.map((document) => text(document.id));
    const lines = documentIds.length
      ? await this.database.repository('stockDocumentLines').findMany({
          filter: (f) =>
            f.or(
              documentIds.map((documentId) =>
                f.string('documentId').eq(documentId),
              ),
            ),
          limit: 5000,
          sort: (sort) => [sort.field('lineNo').asc()],
        })
      : [];
    const unitById = new Map(
      units.map((unit) => [text(unit.id), unit] as const),
    );
    const skuById = new Map(skus.map((sku) => [text(sku.id), sku] as const));
    const linesByDocument = new Map<string, Record<string, unknown>[]>();
    for (const line of lines) {
      const sku = skuById.get(text(line.skuId));
      const unit = unitById.get(text(line.baseUnitId));
      const view = {
        id: text(line.id),
        skuId: text(line.skuId),
        skuCode: text(sku?.code) || null,
        skuName: text(sku?.name) || null,
        quantity: text(line.baseQuantity) || text(line.quantity),
        unitId: text(line.baseUnitId),
        unit: text(unit?.name) || null,
        issueRequestId: text(line.issueRequestId) || null,
        issueRequestLineId: text(line.issueRequestLineId) || null,
      };
      const list = linesByDocument.get(text(line.documentId)) ?? [];
      list.push(view);
      linesByDocument.set(text(line.documentId), list);
    }
    return {
      materials: skus.map((sku) => ({
        id: text(sku.id),
        code: text(sku.code),
        name: text(sku.name),
        unitId: text(sku.baseUnitId),
        unit: text(unitById.get(text(sku.baseUnitId))?.name) || null,
        managementMode: text(sku.managementMode) || null,
      })),
      issueDocuments: documents.map((document) => ({
        id: text(document.id),
        code: text(document.code),
        occurredOn: text(document.occurredOn),
        warehouseId: text(document.warehouseId),
        issueRequestId: text(document.issueRequestId) || null,
        lines: linesByDocument.get(text(document.id)) ?? [],
      })),
    };
  }

  private async inputUnit(skuId: string) {
    const sku = await this.database
      .repository('materialSkus')
      .findOne({ filter: { id: skuId, status: 'active' } });
    if (!sku)
      throw new ProductionError('PRODUCTION_INVALID', 'INPUT_SKU_NOT_FOUND');
    const unit = await this.database
      .repository('measureUnits')
      .findOne({ filter: { id: text(sku.baseUnitId) } });
    if (!unit)
      throw new ProductionError('PRODUCTION_INVALID', 'INPUT_UNIT_MISSING');
    return { sku, unit };
  }

  async addShiftReportInput(
    principal: ProductionPrincipal,
    id: string,
    input: ShiftReportLineInput,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdShiftReports')
      .findOne({ filter: { id } });
    if (!row) throw new ProductionError('PRODUCTION_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope);
    if (text(row.status) !== 'draft')
      throw new ProductionError('PRODUCTION_INVALID', 'REPORT_NOT_DRAFT');
    if (number(row.version) !== input.version)
      throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
    const skuId = input.skuId;
    const quantity = normalizeDecimal(input.quantity);
    let unitId = '';
    let unitName = '';
    let issueRequestId: string | null = null;
    let issueRequestLineId: string | null = null;
    let stockDocumentId: string | null = null;
    let stockDocumentLineId: string | null = null;
    if (input.sourceType === 'manual') {
      if (!input.note)
        throw new ProductionError('PRODUCTION_INVALID', 'INPUT_NOTE_REQUIRED');
      const { sku, unit } = await this.inputUnit(skuId);
      unitId = text(unit.id);
      unitName = text(unit.name);
      const precision = number(unit.precision);
      if (
        !Number.isInteger(precision) ||
        precision < 0 ||
        precision > 6 ||
        stockMicros(quantity) % 10n ** BigInt(6 - precision) !== 0n
      )
        throw new ProductionError('PRODUCTION_INVALID', 'INPUT_PRECISION');
      if (text(sku.managementMode) === 'nonStock' && !input.note.trim())
        throw new ProductionError('PRODUCTION_INVALID', 'INPUT_NOTE_REQUIRED');
    } else {
      if (!input.stockDocumentId || !input.stockDocumentLineId)
        throw new ProductionError('PRODUCTION_INVALID', 'ISSUE_LINE_REQUIRED');
      const document = await this.database
        .repository('stockDocuments')
        .findOne({
          filter: {
            id: input.stockDocumentId,
            subjectId: text(row.subjectId),
            kind: 'issue',
          },
        });
      if (!document || text(document.status) !== 'posted')
        throw new ProductionError('PRODUCTION_INVALID', 'ISSUE_NOT_POSTED');
      const line = await this.database
        .repository('stockDocumentLines')
        .findOne({
          filter: {
            id: input.stockDocumentLineId,
            documentId: input.stockDocumentId,
            subjectId: text(row.subjectId),
          },
        });
      if (!line)
        throw new ProductionError('PRODUCTION_INVALID', 'ISSUE_LINE_NOT_FOUND');
      if (text(line.skuId) !== skuId)
        throw new ProductionError('PRODUCTION_INVALID', 'ISSUE_SKU_MISMATCH');
      const documentRequest = text(document.issueRequestId);
      const lineRequest = text(line.issueRequestId);
      if (
        !documentRequest ||
        !lineRequest ||
        documentRequest !== lineRequest ||
        input.issueRequestId !== documentRequest ||
        input.issueRequestLineId !== text(line.issueRequestLineId)
      )
        throw new ProductionError(
          'PRODUCTION_INVALID',
          'ISSUE_SOURCE_MISMATCH',
        );
      if (stockMicros(quantity) > stockMicros(text(line.baseQuantity)))
        throw new ProductionError(
          'PRODUCTION_INVALID',
          'ISSUE_QUANTITY_EXCEEDED',
        );
      const unit = await this.database
        .repository('measureUnits')
        .findOne({ filter: { id: text(line.baseUnitId) } });
      if (!unit)
        throw new ProductionError('PRODUCTION_INVALID', 'INPUT_UNIT_MISSING');
      unitId = text(unit.id);
      unitName = text(unit.name);
      issueRequestId = documentRequest;
      issueRequestLineId = text(line.issueRequestLineId);
      stockDocumentId = text(document.id);
      stockDocumentLineId = text(line.id);
    }
    const now = new Date().toISOString();
    const created = await this.database.transaction(async (c) => {
      const claimed = await c.repository('prdShiftReports').updateOne({
        filter: { id, version: input.version, status: 'draft' },
        values: {
          version: input.version + 1,
          updatedBy: principal.id,
          updatedAt: now,
        } as never,
      });
      if (!claimed.record)
        throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
      if (
        await c.repository('prdShiftReportInputs').findOne({
          filter: { reportId: id, stockDocumentLineId },
        })
      )
        throw new ProductionError(
          'PRODUCTION_CONFLICT',
          'INPUT_ALREADY_LINKED',
        );
      await c.repository('prdShiftReportInputs').createOne({
        values: {
          id: randomUUID(),
          subjectId: text(row.subjectId),
          reportId: id,
          skuId,
          quantity,
          unitId,
          unit: unitName.slice(0, 20),
          sourceType: input.sourceType,
          issueRequestId,
          issueRequestLineId,
          stockDocumentId,
          stockDocumentLineId,
          note: input.note ?? '',
          version: 1,
          createdBy: principal.id,
          updatedBy: principal.id,
          createdAt: now,
          updatedAt: now,
        } as never,
      });
      return claimed.record;
    });
    return this.shiftReportDetail(created);
  }

  async updateShiftReportInput(
    principal: ProductionPrincipal,
    id: string,
    inputId: string,
    input: ShiftReportLineUpdate,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdShiftReports')
      .findOne({ filter: { id } });
    if (!row) throw new ProductionError('PRODUCTION_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope);
    if (text(row.status) !== 'draft')
      throw new ProductionError('PRODUCTION_INVALID', 'REPORT_NOT_DRAFT');
    if (number(row.version) !== input.version)
      throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
    const existing = await this.database
      .repository('prdShiftReportInputs')
      .findOne({ filter: { id: inputId, reportId: id } });
    if (!existing) throw new ProductionError('PRODUCTION_NOT_FOUND');
    if (text(existing.stockDocumentId))
      throw new ProductionError('PRODUCTION_CONFLICT', 'INPUT_LINKED');
    const quantity = normalizeDecimal(input.quantity);
    const unit = await this.database
      .repository('measureUnits')
      .findOne({ filter: { id: text(existing.unitId) } });
    const precision = number(unit?.precision);
    if (
      !Number.isInteger(precision) ||
      precision < 0 ||
      precision > 6 ||
      stockMicros(quantity) % 10n ** BigInt(6 - precision) !== 0n
    )
      throw new ProductionError('PRODUCTION_INVALID', 'INPUT_PRECISION');
    const now = new Date().toISOString();
    const updated = await this.database.transaction(async (c) => {
      const claimed = await c.repository('prdShiftReports').updateOne({
        filter: { id, version: input.version, status: 'draft' },
        values: {
          version: input.version + 1,
          updatedBy: principal.id,
          updatedAt: now,
        } as never,
      });
      if (!claimed.record)
        throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
      const result = await c.repository('prdShiftReportInputs').updateOne({
        filter: {
          id: inputId,
          reportId: id,
          version: number(existing.version),
        },
        values: {
          quantity,
          note: input.note ?? '',
          version: number(existing.version) + 1,
          updatedBy: principal.id,
          updatedAt: now,
        } as never,
      });
      if (!result.record)
        throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
      return claimed.record;
    });
    return this.shiftReportDetail(updated);
  }

  async removeShiftReportInput(
    principal: ProductionPrincipal,
    id: string,
    inputId: string,
    version: number,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdShiftReports')
      .findOne({ filter: { id } });
    if (!row) throw new ProductionError('PRODUCTION_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope);
    if (text(row.status) !== 'draft')
      throw new ProductionError('PRODUCTION_INVALID', 'REPORT_NOT_DRAFT');
    if (number(row.version) !== version)
      throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
    const existing = await this.database
      .repository('prdShiftReportInputs')
      .findOne({ filter: { id: inputId, reportId: id } });
    if (!existing) throw new ProductionError('PRODUCTION_NOT_FOUND');
    if (text(existing.stockDocumentId))
      throw new ProductionError('PRODUCTION_CONFLICT', 'INPUT_LINKED');
    const now = new Date().toISOString();
    const removed = await this.database.transaction(async (c) => {
      const claimed = await c.repository('prdShiftReports').updateOne({
        filter: { id, version, status: 'draft' },
        values: {
          version: version + 1,
          updatedBy: principal.id,
          updatedAt: now,
        } as never,
      });
      if (!claimed.record)
        throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
      await c
        .repository('prdShiftReportInputs')
        .deleteOne({ filter: { id: inputId, reportId: id } });
      return claimed.record;
    });
    return this.shiftReportDetail(removed);
  }

  async confirmShiftReport(
    principal: ProductionPrincipal,
    id: string,
    version: number,
    scope: ProductionScope,
  ) {
    if (!scope.approve)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdShiftReports')
      .findOne({ filter: { id } });
    if (!row) throw new ProductionError('PRODUCTION_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope);
    if (text(row.status) === 'confirmed') return this.shiftReportDetail(row);
    if (text(row.status) !== 'draft' || number(row.version) !== version)
      throw new ProductionError(
        'PRODUCTION_CONFLICT',
        text(row.status) === 'draft' ? 'VERSION_CONFLICT' : 'REPORT_NOT_DRAFT',
      );
    // 自报自批校验：班报录入人与确认人不能是同一用户（参照资产报废审批）。
    if (text(row.enteredBy) === principal.id)
      throw new ProductionError('PRODUCTION_INVALID', 'SELF_APPROVAL');
    // 停机分钟双口径校验：班报手填停机分钟必须与停机事件表该单元**本班次**
    // ΣdurationMinutes 一致，按 businessShiftContext 归属到对应白/夜班，避免
    // 同日白班与夜班停机互相叠加误报。已取消事件作废不计入；无事件时跳过兼容旧班报。
    const downtimeEvents = await this.database
      .repository('prdDowntimeEvents')
      .findMany({
        filter: { unitId: text(row.unitId) },
        sort: (sort) => [sort.field('startedAt').desc()],
        limit: 5000,
      });
    const shiftDowntimeEvents = downtimeEvents.filter((event) => {
      const started = new Date(text(event.startedAt));
      if (Number.isNaN(started.getTime())) return false;
      const ctx = businessShiftContext(this.timeZone, started);
      return (
        ctx.reportDate === text(row.reportDate) && ctx.shift === text(row.shift)
      );
    });
    const computedDowntime = shiftDowntimeEvents
      .filter((event) => text(event.status) !== 'cancelled')
      .reduce((total, event) => total + number(event.durationMinutes), 0);
    if (
      shiftDowntimeEvents.length > 0 &&
      computedDowntime !== number(row.downtimeMinutes)
    )
      throw new ProductionError(
        'PRODUCTION_INVALID',
        'DOWNTIME_MINUTES_MISMATCH',
      );
    const configs = await this.unitMaterials(
      this.database,
      text(row.subjectId),
      text(row.unitId),
    );
    const configBySku = new Map(
      configs.map((config) => [config.skuId, config]),
    );
    // 产出类型以单元物料清单为准（outputType 由单元设置维护并同步到
    // prdOutputMappings）：同一单元可能同时产出金属与砂料，两者在报工
    // 明细里都是 product 角色，单靠角色推断会撞上 (report_id,
    // output_type) 唯一约束。
    const outputTypeBySku = new Map(
      configs
        .filter((config) => config.outputType)
        .map((config) => [config.skuId, config.outputType as string]),
    );
    const materialRows = await this.database
      .repository('prdShiftReportMaterials')
      .findMany({ filter: { reportId: id }, limit: 200 });
    const selected = materialRows
      .filter(
        (material) =>
          (text(material.role) === 'product' ||
            text(material.role) === 'byproduct') &&
          stockMicros(text(material.quantity)) > 0n,
      )
      .map((material) => {
        const skuId = text(material.skuId);
        const roleOutput = text(material.role) === 'product' ? 'metal' : 'sand';
        return {
          outputType: outputTypeBySku.get(skuId) ?? roleOutput,
          quantity: text(material.quantity),
          skuId,
          warehouseId: configBySku.get(skuId)?.defaultWarehouseId,
        };
      });
    if (!selected.length)
      throw new ProductionError('PRODUCTION_INVALID', 'OUTPUT_REQUIRED');
    // A production shift must never consume from an arbitrary warehouse.
    // Keep the report editable if a stock material has no clear destination.
    for (const material of materialRows) {
      if (
        !['feedstock', 'auxiliary'].includes(text(material.role)) ||
        stockMicros(text(material.quantity)) === 0n
      )
        continue;
      const skuId = text(material.skuId);
      const sku = await this.database
        .repository('materialSkus')
        .findOne({ filter: { id: skuId } });
      if (
        !sku ||
        (sku.managementMode === 'stock' &&
          (!sku.baseUnitId || sku.status !== 'active'))
      )
        throw new ProductionError(
          'PRODUCTION_INVALID',
          'CONSUMPTION_MATERIAL_UNAVAILABLE',
        );
      if (sku.managementMode !== 'stock') continue;
      const configured = configBySku.get(skuId)?.defaultWarehouseId;
      const choices = await this.database.repository('warehouses').findMany({
        filter: {
          subjectId: text(row.subjectId),
          status: 'active',
          ...(configured ? { id: configured } : {}),
        },
        limit: 2,
      });
      if (choices.length !== 1)
        throw new ProductionError(
          'PRODUCTION_INVALID',
          'CONSUMPTION_WAREHOUSE_REQUIRED',
        );
    }
    for (const output of selected)
      if (!output.warehouseId)
        throw new ProductionError(
          'PRODUCTION_INVALID',
          'OUTPUT_WAREHOUSE_MISSING',
        );
    const now = new Date().toISOString();
    const confirmed = await this.database.transaction(async (c) => {
      // Claim the draft revision first; the row lock makes concurrent confirms
      // resolve to a single winner instead of writing duplicate snapshots.
      const claimed = await c.repository('prdShiftReports').updateOne({
        filter: { id, version, status: 'draft' },
        values: {
          status: 'confirmed',
          confirmedBy: principal.id,
          confirmedAt: now,
          version: version + 1,
          updatedBy: principal.id,
          updatedAt: now,
        } as never,
      });
      if (!claimed.record)
        throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
      // 领用输入校验与确认在同一事务内：claim 先取得写锁，随后按事务内
      // 最新数据重新计算累计占用，避免两个并发确认各自读到旧用量后都放行。
      // 用 count 定界，避免固定 limit 截断导致本班报的输入行漏检。
      const inputCount = await c
        .repository('prdShiftReportInputs')
        .count({ filter: { reportId: id } });
      const inputRows = await c.repository('prdShiftReportInputs').findMany({
        filter: { reportId: id },
        limit: Math.max(500, inputCount),
      });
      for (const line of inputRows) {
        if (stockMicros(text(line.quantity)) <= 0n)
          throw new ProductionError('PRODUCTION_INVALID', 'INPUT_QUANTITY');
        if (!text(line.stockDocumentId)) continue;
        const issue = await c
          .repository('stockDocuments')
          .findOne({ filter: { id: text(line.stockDocumentId) } });
        if (!issue || text(issue.status) !== 'posted')
          throw new ProductionError(
            'PRODUCTION_INVALID',
            'INPUT_ISSUE_NOT_POSTED',
          );
      }
      // 同一领用行累计校验：该 stockDocumentLineId 被所有有效班报（draft 或
      // confirmed）引用的量合计不得超过领用行基量 baseQuantity。
      const lineIds = [
        ...new Set(
          inputRows
            .map((input) => text(input.stockDocumentLineId))
            .filter(Boolean),
        ),
      ];
      for (const lineId of lineIds) {
        const stockLine = await c
          .repository('stockDocumentLines')
          .findOne({ filter: { id: lineId } });
        if (!stockLine) continue;
        // 已冲销的领用行不再占用基量：其 original posting 已被 reversal
        // posting（reversesPostingId 指向它）冲销，继续累计会误报超领。
        if (await this.isStockDocumentReversed(c, text(stockLine.documentId)))
          continue;
        // 用 count 定界，避免固定 limit 截断导致累计量偏小、漏判超领。
        const usageCount = await c
          .repository('prdShiftReportInputs')
          .count({ filter: { stockDocumentLineId: lineId } });
        const usages = await c.repository('prdShiftReportInputs').findMany({
          filter: { stockDocumentLineId: lineId },
          limit: Math.max(500, usageCount),
        });
        const reportIds = [
          ...new Set(
            usages.map((usage) => text(usage.reportId)).filter(Boolean),
          ),
        ];
        const usageReports = reportIds.length
          ? await c.repository('prdShiftReports').findMany({
              filter: (f) =>
                f.or(reportIds.map((reportId) => f.string('id').eq(reportId))),
              limit: Math.max(500, reportIds.length),
            })
          : [];
        const activeReportIds = new Set(
          usageReports
            .filter(
              (report) =>
                text(report.status) === 'draft' ||
                text(report.status) === 'confirmed',
            )
            .map((report) => text(report.id)),
        );
        const usedMicros = usages
          .filter((usage) => activeReportIds.has(text(usage.reportId)))
          .reduce(
            (total, usage) => total + stockMicros(text(usage.quantity)),
            0n,
          );
        if (usedMicros > stockMicros(text(stockLine.baseQuantity)))
          throw new ProductionError(
            'PRODUCTION_INVALID',
            'INPUT_LINE_OVER_ISSUED',
          );
      }
      const existing = await c
        .repository('prdShiftReportOutputs')
        .findMany({ filter: { reportId: id }, limit: 20 });
      if (existing.some((output) => text(output.stockDocumentId)))
        throw new ProductionError('PRODUCTION_CONFLICT', 'INBOUND_EXISTS');
      // A previous failed confirmation may have left unlinked snapshots.
      for (const output of existing)
        await c
          .repository('prdShiftReportOutputs')
          .deleteOne({ filter: { id: text(output.id) } });
      for (const output of selected) {
        await c.repository('prdShiftReportOutputs').createOne({
          values: {
            id: randomUUID(),
            reportId: id,
            subjectId: text(row.subjectId),
            unitId: text(row.unitId),
            outputType: output.outputType,
            skuId: output.skuId,
            warehouseId: output.warehouseId ?? null,
            quantity: normalizeDecimal(output.quantity),
            stockDocumentId: null,
            version: 1,
            createdBy: principal.id,
            updatedBy: principal.id,
            createdAt: now,
            updatedAt: now,
          } as never,
        });
      }
      return claimed.record;
    });
    return this.shiftReportDetail(confirmed);
  }

  async prepareShiftReportVoid(
    principal: ProductionPrincipal,
    id: string,
    input: ShiftReportVoid,
    scope: ProductionScope,
  ) {
    if (!scope.approve)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdShiftReports')
      .findOne({ filter: { id } });
    if (!row) throw new ProductionError('PRODUCTION_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope);
    if (text(row.status) !== 'confirmed')
      throw new ProductionError('PRODUCTION_INVALID', 'REPORT_NOT_CONFIRMED');
    if (number(row.version) !== input.version)
      throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
    const outputs = await this.database
      .repository('prdShiftReportOutputs')
      .findMany({ filter: { reportId: id }, limit: 20 });
    const materialRows = await this.database
      .repository('prdShiftReportMaterials')
      .findMany({ filter: { reportId: id }, limit: 200 });
    const documentIds = [
      ...new Set(
        [
          ...outputs.map((output) => text(output.stockDocumentId)),
          ...materialRows.map((m) => text(m.stockDocumentId)),
        ].filter(Boolean),
      ),
    ];
    const documents = documentIds.length
      ? await this.database.repository('stockDocuments').findMany({
          filter: (f) =>
            f.or(
              documentIds.map((documentId) => f.string('id').eq(documentId)),
            ),
          limit: 50,
        })
      : [];
    const byId = new Map(
      documents.map((document) => [text(document.id), document]),
    );
    const cancellableDocuments: {
      id: string;
      kind: 'productionReceipt' | 'productionIssue';
      revision: number;
      lifecycleVersion: number;
    }[] = [];
    for (const documentId of documentIds) {
      const document = byId.get(documentId);
      if (!document)
        throw new ProductionError('PRODUCTION_CONFLICT', 'INBOUND_ACTIVE');
      const status = text(document.status);
      if (status === 'cancelled') continue;
      if (status === 'posted')
        throw new ProductionError('PRODUCTION_CONFLICT', 'INBOUND_ACTIVE');
      const kind = text(document.kind);
      if (kind !== 'productionReceipt' && kind !== 'productionIssue')
        throw new ProductionError('PRODUCTION_CONFLICT', 'INBOUND_ACTIVE');
      cancellableDocuments.push({
        id: documentId,
        kind,
        revision: number(document.revision),
        lifecycleVersion: number(document.lifecycleVersion),
      });
    }
    return {
      subjectId: text(row.subjectId),
      reportDate: text(row.reportDate),
      cancellableDocuments,
    };
  }

  async voidShiftReport(
    principal: ProductionPrincipal,
    id: string,
    input: ShiftReportVoid,
    scope: ProductionScope,
  ) {
    if (!scope.approve)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdShiftReports')
      .findOne({ filter: { id } });
    if (!row) throw new ProductionError('PRODUCTION_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope);
    if (text(row.status) !== 'confirmed')
      throw new ProductionError('PRODUCTION_INVALID', 'REPORT_NOT_CONFIRMED');
    if (number(row.version) !== input.version)
      throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
    const outputs = await this.database
      .repository('prdShiftReportOutputs')
      .findMany({ filter: { reportId: id }, limit: 20 });
    const materialRows = await this.database
      .repository('prdShiftReportMaterials')
      .findMany({ filter: { reportId: id }, limit: 200 });
    const reportInputs = (await this.reportInputs([id])).get(id) ?? [];
    const documentIds = [
      ...new Set(
        [
          ...outputs.map((output) => text(output.stockDocumentId)),
          ...materialRows.map((m) => text(m.stockDocumentId)),
        ].filter(Boolean),
      ),
    ];
    const documents = documentIds.length
      ? await this.database.repository('stockDocuments').findMany({
          filter: (f) =>
            f.or(
              documentIds.map((documentId) => f.string('id').eq(documentId)),
            ),
          limit: 50,
        })
      : [];
    const documentStatus = new Map(
      documents.map((document) => [text(document.id), text(document.status)]),
    );
    if (
      documentIds.some(
        (documentId) => documentStatus.get(documentId) !== 'cancelled',
      )
    )
      throw new ProductionError('PRODUCTION_CONFLICT', 'INBOUND_ACTIVE');
    const now = new Date().toISOString();
    const history = (
      Array.isArray(row.correctionHistory)
        ? row.correctionHistory
        : row.correctionHistory
          ? [row.correctionHistory]
          : []
    ) as Record<string, unknown>[];
    const voided = await this.database.transaction(async (c) => {
      const claimed = await c.repository('prdShiftReports').updateOne({
        filter: { id, version: input.version, status: 'confirmed' },
        values: {
          status: 'void',
          voidedBy: principal.id,
          voidedAt: now,
          voidReason: input.reason,
          version: input.version + 1,
          updatedBy: principal.id,
          updatedAt: now,
          balanceHistory: null,
          correctionHistory: [
            ...history,
            {
              revision: input.version,
              voidedAt: now,
              voidedBy: principal.id,
              reason: input.reason,
              confirmedBy: text(row.confirmedBy) || null,
              confirmedAt: text(row.confirmedAt) || null,
              balanceHistory: balanceHistory(row),
              values: {
                processedQuantity: text(row.processedQuantity),
                metalQuantity: text(row.metalQuantity),
                sandQuantity: text(row.sandQuantity),
                tailingsQuantity: text(row.tailingsQuantity),
                runtimeMinutes: number(row.runtimeMinutes),
                downtimeMinutes: number(row.downtimeMinutes),
                notes: text(row.notes) || null,
              },
              inputs: reportInputs,
              outputs: outputs.map((output) => ({
                outputType: text(output.outputType),
                skuId: text(output.skuId),
                warehouseId: text(output.warehouseId) || null,
                quantity: text(output.quantity),
                stockDocumentId: text(output.stockDocumentId) || null,
              })),
            },
          ],
        } as never,
      });
      if (!claimed.record)
        throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
      for (const output of outputs)
        await c
          .repository('prdShiftReportOutputs')
          .deleteOne({ filter: { id: text(output.id) } });
      await c.repository('prdShiftReportMaterials').updateMany({
        filter: { reportId: id },
        values: { stockDocumentId: null } as never,
      });
      return claimed.record;
    });
    return this.shiftReportDetail(voided);
  }

  async reopenShiftReport(
    principal: ProductionPrincipal,
    id: string,
    version: number,
    scope: ProductionScope,
  ) {
    if (!scope.approve)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdShiftReports')
      .findOne({ filter: { id } });
    if (!row) throw new ProductionError('PRODUCTION_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope);
    if (text(row.status) !== 'void')
      throw new ProductionError('PRODUCTION_INVALID', 'REPORT_NOT_VOID');
    if (number(row.version) !== version)
      throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
    const now = new Date().toISOString();
    const reopened = await this.database.transaction(async (c) => {
      const claimed = await c.repository('prdShiftReports').updateOne({
        filter: { id, version, status: 'void' },
        values: {
          status: 'draft',
          confirmedBy: null,
          confirmedAt: null,
          voidedBy: null,
          voidedAt: null,
          voidReason: null,
          reopenedBy: principal.id,
          reopenedAt: now,
          version: version + 1,
          updatedBy: principal.id,
          updatedAt: now,
        } as never,
      });
      if (!claimed.record)
        throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
      await c
        .repository('prdShiftReportOutputs')
        .deleteMany({ filter: { reportId: id } });
      return claimed.record;
    });
    return this.shiftReportDetail(reopened);
  }

  async inboundDraft(
    principal: ProductionPrincipal,
    id: string,
    scope: ProductionScope,
  ) {
    if (!scope.manage && !scope.approve)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const report = await this.getShiftReport(principal, id, scope);
    if (report.status !== 'confirmed')
      throw new ProductionError('PRODUCTION_INVALID', 'REPORT_NOT_CONFIRMED');
    const configs = await this.unitMaterials(
      this.database,
      report.subjectId,
      report.unitId,
    );
    const configBySku = new Map(configs.map((row) => [row.skuId, row]));
    const materialLines = report.materials.filter(
      (material) =>
        (material.role === 'product' || material.role === 'byproduct') &&
        stockMicros(material.quantity) > 0n,
    );
    const documentIds = [
      ...new Set(
        [
          ...materialLines.map((material) => material.stockDocumentId),
          ...report.outputs.map((output) => output.stockDocumentId),
        ].filter((documentId): documentId is string => Boolean(documentId)),
      ),
    ];
    if (documentIds.length) {
      const existingDocs = await Promise.all(
        documentIds.map((docId) =>
          this.database
            .repository('stockDocuments')
            .findOne({ filter: { id: docId } }),
        ),
      );
      if (existingDocs.some((doc) => !doc))
        throw new ProductionError('PRODUCTION_CONFLICT', 'INBOUND_EXISTS');
      if (existingDocs.some((doc) => text(doc?.status) === 'cancelled'))
        throw new ProductionError(
          'PRODUCTION_CONFLICT',
          'INBOUND_CANCELLED_REOPEN_REQUIRED',
        );
      const allLinked =
        materialLines.every((material) => Boolean(material.stockDocumentId)) &&
        (materialLines.length > 0 ||
          report.outputs.every((output) => Boolean(output.stockDocumentId)));
      if (allLinked) {
        return { report, lines: [], documentId: documentIds[0] };
      }
    }
    const lines: {
      materialId?: string;
      outputId?: string;
      skuId: string;
      warehouseId: string;
      quantity: string;
      unitId: string;
    }[] = [];
    for (const material of materialLines) {
      if (material.stockDocumentId) continue;
      const config = configBySku.get(material.skuId);
      const warehouseId = config?.defaultWarehouseId;
      if (!warehouseId)
        throw new ProductionError(
          'PRODUCTION_INVALID',
          'OUTPUT_WAREHOUSE_MISSING',
        );
      const sku = await this.database
        .repository('materialSkus')
        .findOne({ filter: { id: material.skuId } });
      const unitId = text(sku?.baseUnitId);
      if (!sku || !unitId)
        throw new ProductionError('PRODUCTION_INVALID', 'OUTPUT_UNIT_MISSING');
      lines.push({
        materialId: material.id,
        skuId: material.skuId,
        warehouseId,
        quantity: material.quantity,
        unitId,
      });
    }
    for (const output of materialLines.length ? [] : report.outputs) {
      if (!output.warehouseId)
        throw new ProductionError(
          'PRODUCTION_INVALID',
          'OUTPUT_WAREHOUSE_MISSING',
        );
      const sku = await this.database
        .repository('materialSkus')
        .findOne({ filter: { id: output.skuId } });
      const unitId = text(sku?.baseUnitId);
      if (!sku || !unitId)
        throw new ProductionError('PRODUCTION_INVALID', 'OUTPUT_UNIT_MISSING');
      lines.push({
        outputId: output.id,
        skuId: output.skuId,
        warehouseId: output.warehouseId,
        quantity: output.quantity,
        unitId,
      });
    }
    if (!lines.length)
      throw new ProductionError('PRODUCTION_INVALID', 'OUTPUT_REQUIRED');
    return { report, lines, documentId: null };
  }

  async linkInbound(
    principal: ProductionPrincipal,
    reportId: string,
    documentId: string,
    scope: ProductionScope,
    warehouseId?: string,
    skuIds?: readonly string[],
  ) {
    if (!scope.manage && !scope.approve)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const preflight = await this.database
      .repository('prdShiftReports')
      .findOne({ filter: { id: reportId } });
    if (!preflight) throw new ProductionError('PRODUCTION_NOT_FOUND');
    // Resolve company scope BEFORE opening the transaction so SQLite's
    // single-connection pool cannot deadlock on nested repository reads.
    const verifiedSubjectId = await this.resolveSubject(
      principal,
      text(preflight.subjectId),
      scope,
    );
    return this.database.transaction(async (c) => {
      const report = await c
        .repository('prdShiftReports')
        .findOne({ filter: { id: reportId } });
      if (!report) throw new ProductionError('PRODUCTION_NOT_FOUND');
      if (verifiedSubjectId && text(report.subjectId) !== verifiedSubjectId)
        throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
      if (text(report.status) !== 'confirmed')
        throw new ProductionError('PRODUCTION_INVALID', 'REPORT_NOT_CONFIRMED');
      const document = await c
        .repository('stockDocuments')
        .findOne({ filter: { id: documentId } });
      if (
        !document ||
        text(document.kind) !== 'productionReceipt' ||
        text(document.subjectId) !== text(report.subjectId)
      )
        throw new ProductionError('PRODUCTION_CONFLICT', 'INBOUND_EXISTS');
      if (text(document.status) === 'cancelled')
        throw new ProductionError(
          'PRODUCTION_CONFLICT',
          'INBOUND_CANCELLED_REOPEN_REQUIRED',
        );
      const outputs = await c
        .repository('prdShiftReportOutputs')
        .findMany({ filter: { reportId }, limit: 20 });
      const materials = await c
        .repository('prdShiftReportMaterials')
        .findMany({ filter: { reportId }, limit: 200 });
      if (!outputs.length && !materials.length)
        throw new ProductionError('PRODUCTION_INVALID', 'OUTPUT_REQUIRED');
      const now = new Date().toISOString();
      const targetOutputs = warehouseId
        ? outputs.filter((output) => text(output.warehouseId) === warehouseId)
        : outputs;
      const targetSkuIds = new Set(
        skuIds && skuIds.length > 0
          ? skuIds
          : targetOutputs.map((output) => text(output.skuId)),
      );
      for (const output of targetOutputs) {
        const linked = text(output.stockDocumentId);
        if (linked && linked !== documentId)
          throw new ProductionError('PRODUCTION_CONFLICT', 'INBOUND_EXISTS');
        if (!linked)
          await c.repository('prdShiftReportOutputs').updateOne({
            filter: { id: text(output.id) },
            values: {
              stockDocumentId: documentId,
              updatedBy: principal.id,
              updatedAt: now,
            } as never,
          });
      }
      const outputMaterials = materials.filter(
        (material) =>
          text(material.role) === 'product' ||
          text(material.role) === 'byproduct',
      );
      const targetMaterials =
        warehouseId || (skuIds && skuIds.length > 0)
          ? outputMaterials.filter((material) =>
              targetSkuIds.has(text(material.skuId)),
            )
          : outputMaterials;
      for (const material of targetMaterials) {
        const linked = text(material.stockDocumentId);
        if (linked && linked !== documentId)
          throw new ProductionError('PRODUCTION_CONFLICT', 'INBOUND_EXISTS');
        if (!linked)
          await c.repository('prdShiftReportMaterials').updateOne({
            filter: { id: text(material.id) },
            values: {
              stockDocumentId: documentId,
              updatedBy: principal.id,
              updatedAt: now,
            } as never,
          });
      }
      return documentId;
    });
  }

  async listDowntimeEvents(
    principal: ProductionPrincipal,
    query: {
      unitId?: string;
      date?: string;
      shift?: ProductionShift;
      status?: string;
    },
    scope: ProductionScope,
  ) {
    const company = await this.resolveSubject(principal, undefined, scope);
    let unit: Row | null = null;
    if (query.unitId) {
      unit = await this.findUnit(query.unitId);
      if (company && text(unit.subjectId) !== company)
        throw new ProductionError('PRODUCTION_FORBIDDEN');
    }
    const subjectId = unit ? text(unit.subjectId) : (company ?? undefined);
    const filter = {
      ...(subjectId ? { subjectId } : {}),
      ...(unit ? { unitId: text(unit.id) } : {}),
    };
    const rows = await this.database.repository('prdDowntimeEvents').findMany({
      filter: Object.keys(filter).length > 0 ? filter : undefined,
      limit: 2000,
      sort: (sort) => [sort.field('startedAt').desc()],
    });
    const unitRows = rows.length
      ? await this.database.repository('orgUnits').findMany({
          filter: (f) =>
            f.or(
              [...new Set(rows.map((row) => text(row.unitId)))].map((id) =>
                f.string('id').eq(id),
              ),
            ),
          limit: 5000,
        })
      : [];
    const equipmentIds = [
      ...new Set(rows.map((row) => text(row.equipmentId)).filter(Boolean)),
    ];
    const equipmentRows = equipmentIds.length
      ? await this.database.repository('prdEquipment').findMany({
          filter: (f) =>
            f.or(
              equipmentIds.map((equipmentId) => f.string('id').eq(equipmentId)),
            ),
          limit: 5000,
        })
      : [];
    const unitNames = new Map(
      unitRows.map((row) => [text(row.id), text(row.name)] as const),
    );
    const equipmentNames = new Map(
      equipmentRows.map((row) => [text(row.id), text(row.name)] as const),
    );
    const events = rows.filter((row) => {
      if (query.status && text(row.status) !== query.status) return false;
      if (!query.date) return true;
      if (query.shift) {
        const started = new Date(text(row.startedAt));
        if (Number.isNaN(started.getTime())) return false;
        const ctx = businessShiftContext(this.timeZone, started);
        return ctx.reportDate === query.date && ctx.shift === query.shift;
      }
      return this.localDate(row.startedAt) === query.date;
    });
    return {
      events: events.map((row) =>
        this.downtimeView(
          row,
          unitNames.get(text(row.unitId)) ?? '',
          equipmentNames.get(text(row.equipmentId)) ?? '',
        ),
      ),
      summary: {
        open: events.filter((row) => text(row.status) === 'open').length,
        closed: events.filter((row) => text(row.status) === 'closed').length,
        minutes: events
          .filter((row) => text(row.status) !== 'cancelled')
          .reduce((total, row) => total + number(row.durationMinutes), 0),
      },
    };
  }

  async createDowntimeEvent(
    principal: ProductionPrincipal,
    input: DowntimeInput,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const unit = await this.findUnit(input.unitId);
    const subjectId = await this.resolveSubject(
      principal,
      text(unit.subjectId),
      scope,
      true,
    );
    if (!subjectId) throw new ProductionError('PRODUCTION_INVALID');
    const row = await this.writeDowntime(
      this.database,
      principal,
      subjectId,
      input.unitId,
      input,
    );
    return this.downtimeView(row, text(unit.name), '');
  }

  private async syncDraftShiftDowntime(
    c: WriteConnection,
    principal: ProductionPrincipal,
    unitId: string,
    startedAt: string,
    previousComputedDowntime: number,
    now: string,
  ) {
    const started = new Date(startedAt);
    if (Number.isNaN(started.getTime())) return;
    const shiftCtx = businessShiftContext(this.timeZone, started);
    const draft = await c.repository('prdShiftReports').findOne({
      filter: (f) =>
        f.and([
          f.string('unitId').eq(unitId),
          f.date('reportDate').on(shiftCtx.reportDate),
          f.string('shift').eq(shiftCtx.shift),
          f.string('status').eq('draft'),
        ]),
    });
    if (!draft) return;
    // Only auto-sync when the draft's downtimeMinutes was aligned with the
    // pre-change event total; preserve manual discrepancies so confirm-time
    // DOWNTIME_MINUTES_MISMATCH checks remain enforceable.
    if (number(draft.downtimeMinutes) !== previousComputedDowntime) return;
    const shiftEvents = await c.repository('prdDowntimeEvents').findMany({
      filter: { unitId },
      limit: 5000,
    });
    const newComputedDowntime = Math.min(
      1440,
      shiftEvents
        .filter((event) => {
          if (text(event.status) === 'cancelled') return false;
          const eventStart = new Date(text(event.startedAt));
          if (Number.isNaN(eventStart.getTime())) return false;
          const ctx = businessShiftContext(this.timeZone, eventStart);
          return (
            ctx.reportDate === shiftCtx.reportDate &&
            ctx.shift === shiftCtx.shift
          );
        })
        .reduce((total, event) => total + number(event.durationMinutes), 0),
    );
    if (newComputedDowntime === number(draft.downtimeMinutes)) return;
    await c.repository('prdShiftReports').updateOne({
      filter: { id: text(draft.id), status: 'draft' },
      values: {
        downtimeMinutes: newComputedDowntime,
        updatedBy: principal.id,
        updatedAt: now,
      } as never,
    });
  }

  private async shiftDowntimeTotal(
    c: WriteConnection,
    unitId: string,
    startedAt: string,
  ) {
    const started = new Date(startedAt);
    if (Number.isNaN(started.getTime())) return 0;
    const shiftCtx = businessShiftContext(this.timeZone, started);
    const events = await c.repository('prdDowntimeEvents').findMany({
      filter: { unitId },
      limit: 5000,
    });
    return events
      .filter((event) => {
        if (text(event.status) === 'cancelled') return false;
        const eventStart = new Date(text(event.startedAt));
        if (Number.isNaN(eventStart.getTime())) return false;
        const ctx = businessShiftContext(this.timeZone, eventStart);
        return (
          ctx.reportDate === shiftCtx.reportDate && ctx.shift === shiftCtx.shift
        );
      })
      .reduce((total, event) => total + number(event.durationMinutes), 0);
  }

  async closeDowntimeEvent(
    principal: ProductionPrincipal,
    id: string,
    input: DowntimeClose,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdDowntimeEvents')
      .findOne({ filter: { id } });
    if (!row)
      throw new ProductionError('PRODUCTION_NOT_FOUND', 'DOWNTIME_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope);
    if (text(row.status) !== 'open')
      throw new ProductionError('PRODUCTION_CONFLICT', 'DOWNTIME_NOT_OPEN');
    if (number(row.version) !== input.version)
      throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
    const endedAt = this.parseInstant(input.endedAt, 'ENDED_AT_INVALID');
    if (new Date(endedAt) <= new Date(text(row.startedAt)))
      throw new ProductionError('PRODUCTION_INVALID', 'END_BEFORE_START');
    const durationMinutes = Math.max(
      1,
      Math.round(
        (new Date(endedAt).getTime() -
          new Date(text(row.startedAt)).getTime()) /
          60000,
      ),
    );
    const now = new Date().toISOString();
    const updated = await this.database.transaction(async (c) => {
      const previousTotal = await this.shiftDowntimeTotal(
        c,
        text(row.unitId),
        text(row.startedAt),
      );
      const result = await c.repository('prdDowntimeEvents').updateMany({
        filter: { id, version: input.version, status: 'open' },
        values: {
          status: 'closed',
          endedAt,
          durationMinutes,
          resolution: input.resolution,
          closedBy: principal.id,
          version: input.version + 1,
          updatedBy: principal.id,
          updatedAt: now,
        } as never,
      });
      if (result.updatedCount === 0)
        throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
      await this.syncDraftShiftDowntime(
        c,
        principal,
        text(row.unitId),
        text(row.startedAt),
        previousTotal,
        now,
      );
      return (await c
        .repository('prdDowntimeEvents')
        .findOne({ filter: { id } }))!;
    });
    return this.downtimeView(updated, '', '');
  }

  async cancelDowntimeEvent(
    principal: ProductionPrincipal,
    id: string,
    input: DowntimeCancel,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdDowntimeEvents')
      .findOne({ filter: { id } });
    if (!row)
      throw new ProductionError('PRODUCTION_NOT_FOUND', 'DOWNTIME_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope);
    if (text(row.status) !== 'open')
      throw new ProductionError('PRODUCTION_CONFLICT', 'DOWNTIME_NOT_OPEN');
    if (number(row.version) !== input.version)
      throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
    const now = new Date().toISOString();
    const updated = await this.database.transaction(async (c) => {
      const previousTotal = await this.shiftDowntimeTotal(
        c,
        text(row.unitId),
        text(row.startedAt),
      );
      const cancelledDowntime = await c
        .repository('prdDowntimeEvents')
        .updateMany({
          filter: { id, version: input.version, status: 'open' },
          values: {
            status: 'cancelled',
            resolution: input.reason,
            closedBy: principal.id,
            version: input.version + 1,
            updatedBy: principal.id,
            updatedAt: now,
          } as never,
        });
      if (cancelledDowntime.updatedCount === 0)
        throw new ProductionError('PRODUCTION_CONFLICT', 'VERSION_CONFLICT');
      await this.syncDraftShiftDowntime(
        c,
        principal,
        text(row.unitId),
        text(row.startedAt),
        previousTotal,
        now,
      );
      return (await c
        .repository('prdDowntimeEvents')
        .findOne({ filter: { id } }))!;
    });
    return this.downtimeView(updated, '', '');
  }

  private localDate(value: unknown) {
    const instant = new Date(text(value));
    if (Number.isNaN(instant.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: this.timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(instant);
  }

  /**
   * Whether a stock document's posting has been reversed. A reversal document
   * creates a postings row whose `reversesPostingId` points at the original
   * posting (unique), so existence of such a row is the authoritative signal.
   */
  private async isStockDocumentReversed(
    c: WriteConnection,
    documentId: string,
  ) {
    if (!documentId) return false;
    const posting = await c
      .repository('stockPostings')
      .findOne({ filter: { documentId } });
    if (!posting) return false;
    return c
      .repository('stockPostings')
      .exists({ filter: { reversesPostingId: text(posting.id) } });
  }

  private parseInstant(value: string, code: string) {
    const instant = new Date(value);
    if (Number.isNaN(instant.getTime()))
      throw new ProductionError('PRODUCTION_INVALID', code);
    return instant.toISOString();
  }

  private downtimeView(row: Row, unitName: string, equipmentName: string) {
    return {
      id: text(row.id),
      eventNo: text(row.eventNo),
      subjectId: text(row.subjectId),
      unitId: text(row.unitId),
      unitName,
      equipmentId: text(row.equipmentId) || null,
      equipmentName,
      startedAt: text(row.startedAt),
      endedAt: text(row.endedAt) || null,
      durationMinutes: number(row.durationMinutes),
      category: text(row.category),
      impact: text(row.impact),
      status: text(row.status),
      description: text(row.description),
      resolution: text(row.resolution) || null,
      reportedBy: text(row.reportedBy),
      closedBy: text(row.closedBy) || null,
      version: number(row.version),
    };
  }

  private overtimeView(
    row: Row,
    names: {
      units: Map<string, string>;
      people: Map<string, string>;
      positions: Map<string, string>;
    },
  ) {
    return {
      id: text(row.id),
      requestNo: text(row.requestNo),
      subjectId: text(row.subjectId),
      unitId: text(row.unitId),
      unitName: names.units.get(text(row.unitId)) ?? '',
      personId: text(row.personId),
      personName: names.people.get(text(row.personId)) ?? '',
      positionId: text(row.positionId),
      positionName: names.positions.get(text(row.positionId)) ?? '',
      businessDate: text(row.businessDate),
      hours: text(row.hours),
      type: text(row.type),
      reason: text(row.reason),
      compensation: text(row.compensation),
      status: text(row.status),
      approverId: row.approverId ? text(row.approverId) : null,
      approverName: row.approverName ? text(row.approverName) : null,
      decidedAt: row.decidedAt ? text(row.decidedAt) : null,
      rejectReason: row.rejectReason ? text(row.rejectReason) : null,
      version: Number(row.version),
    };
  }

  private async overtimeNames() {
    const [units, people, positions] = await Promise.all([
      this.database.repository('orgUnits').findMany({ limit: 10000 }),
      this.database
        .repository('personnelEmployees')
        .findMany({ limit: 100000 }),
      this.database.repository('orgPositions').findMany({ limit: 10000 }),
    ]);
    return {
      units: new Map(
        units.map((row) => [text(row.id), text(row.name)] as const),
      ),
      people: new Map(
        people.map((row) => [text(row.id), text(row.name)] as const),
      ),
      positions: new Map(
        positions.map((row) => [text(row.id), text(row.name)] as const),
      ),
    };
  }

  async overtimeCandidates(
    principal: ProductionPrincipal,
    input: { unitId: string; businessDate: string },
    scope: ProductionScope,
  ) {
    const unit = await this.findUnit(input.unitId);
    const subjectId = text(unit.subjectId);
    await this.resolveSubject(principal, subjectId, scope);
    const people = await this.productionPeople(
      this.database,
      input.unitId,
      subjectId,
      input.businessDate,
    );
    return { people };
  }

  async listOvertime(
    principal: ProductionPrincipal,
    query: { unitId?: string; businessDate?: string; status?: string },
    scope: ProductionScope,
  ) {
    const company = await this.resolveSubject(principal, undefined, scope);
    let unit: Row | null = null;
    if (query.unitId) {
      unit = await this.findUnit(query.unitId);
      if (company && text(unit.subjectId) !== company)
        throw new ProductionError('PRODUCTION_FORBIDDEN');
    }
    const subjectId = unit ? text(unit.subjectId) : (company ?? undefined);
    const baseFilter: Record<string, unknown> = {
      ...(subjectId ? { subjectId } : {}),
      ...(unit ? { unitId: text(unit.id) } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const filter = query.businessDate
      ? (f: {
          and: (conditions: unknown[]) => unknown;
          string: (field: string) => { eq: (value: string) => unknown };
          date: (field: string) => { on: (value: string) => unknown };
        }) => {
          const conditions = [];
          if (subjectId) conditions.push(f.string('subjectId').eq(subjectId));
          if (unit) conditions.push(f.string('unitId').eq(text(unit.id)));
          if (query.status)
            conditions.push(f.string('status').eq(query.status));
          conditions.push(
            f.date('businessDate').on(query.businessDate as string),
          );
          return f.and(conditions);
        }
      : Object.keys(baseFilter).length > 0
        ? baseFilter
        : undefined;
    const rows = await this.database
      .repository('prdOvertimeRequests')
      .findMany({
        filter: filter as never,
        limit: 5000,
        sort: (sort) => [
          sort.field('businessDate').desc(),
          sort.field('createdAt').desc(),
        ],
      });
    const names = await this.overtimeNames();
    return { records: rows.map((row) => this.overtimeView(row, names)) };
  }

  async attendanceSummary(
    principal: ProductionPrincipal,
    query: { unitId?: string; month: string },
    scope: ProductionScope,
  ) {
    const company = await this.resolveSubject(principal, undefined, scope);
    let unit: Row | null = null;
    if (query.unitId) {
      unit = await this.findUnit(query.unitId);
      if (company && text(unit.subjectId) !== company)
        throw new ProductionError('PRODUCTION_FORBIDDEN');
    }
    const subjectId = unit ? text(unit.subjectId) : (company ?? undefined);
    const scopeFilter = {
      ...(subjectId ? { subjectId } : {}),
      ...(unit ? { unitId: text(unit.id) } : {}),
    };
    const filterArg =
      Object.keys(scopeFilter).length > 0 ? scopeFilter : undefined;
    const [attendanceRows, overtimeRows, names] = await Promise.all([
      this.database.repository('prdAttendanceRecords').findMany({
        ...(filterArg ? { filter: filterArg } : {}),
        limit: 10000,
      }),
      this.database.repository('prdOvertimeRequests').findMany({
        ...(filterArg ? { filter: filterArg } : {}),
        limit: 10000,
      }),
      this.overtimeNames(),
    ]);
    const monthPrefix = `${query.month}-`;
    type SummaryEntry = {
      personId: string;
      personName: string;
      positionName: string;
      unitId: string;
      unitName: string;
      presentShifts: number;
      absentShifts: number;
      leaveShifts: number;
      restShifts: number;
      approvedOvertimeHours: number;
      pendingOvertimeHours: number;
    };
    const byPerson = new Map<string, SummaryEntry>();
    const ensure = (personId: string, positionId: string, unitId: string) => {
      const key = `${unitId}:${personId}`;
      let entry = byPerson.get(key);
      if (!entry) {
        entry = {
          personId,
          personName: names.people.get(personId) ?? personId,
          positionName: names.positions.get(positionId) ?? '',
          unitId,
          unitName: names.units.get(unitId) ?? '',
          presentShifts: 0,
          absentShifts: 0,
          leaveShifts: 0,
          restShifts: 0,
          approvedOvertimeHours: 0,
          pendingOvertimeHours: 0,
        };
        byPerson.set(key, entry);
      }
      return entry;
    };
    for (const row of attendanceRows) {
      const dateStr = text(row.workDate).slice(0, 10);
      if (!dateStr.startsWith(monthPrefix)) continue;
      const entry = ensure(
        text(row.personId),
        text(row.positionId),
        text(row.unitId),
      );
      const status = text(row.status);
      if (status === 'present') entry.presentShifts += 1;
      else if (status === 'absent') entry.absentShifts += 1;
      else if (status === 'leave') entry.leaveShifts += 1;
      else if (status === 'rest') entry.restShifts += 1;
    }
    for (const row of overtimeRows) {
      const dateStr = text(row.businessDate).slice(0, 10);
      if (!dateStr.startsWith(monthPrefix)) continue;
      const status = text(row.status);
      if (status !== 'approved' && status !== 'submitted') continue;
      const entry = ensure(
        text(row.personId),
        text(row.positionId),
        text(row.unitId),
      );
      const hrs = number(row.hours);
      if (status === 'approved') {
        entry.approvedOvertimeHours =
          Math.round((entry.approvedOvertimeHours + hrs) * 100) / 100;
      } else {
        entry.pendingOvertimeHours =
          Math.round((entry.pendingOvertimeHours + hrs) * 100) / 100;
      }
    }
    const rows = [...byPerson.values()].sort((a, b) =>
      a.personName.localeCompare(b.personName, 'zh-CN'),
    );
    const totals = rows.reduce(
      (acc, r) => ({
        people: acc.people + 1,
        presentShifts: acc.presentShifts + r.presentShifts,
        absentShifts: acc.absentShifts + r.absentShifts,
        leaveShifts: acc.leaveShifts + r.leaveShifts,
        restShifts: acc.restShifts + r.restShifts,
        approvedOvertimeHours:
          Math.round(
            (acc.approvedOvertimeHours + r.approvedOvertimeHours) * 100,
          ) / 100,
      }),
      {
        people: 0,
        presentShifts: 0,
        absentShifts: 0,
        leaveShifts: 0,
        restShifts: 0,
        approvedOvertimeHours: 0,
      },
    );
    return { month: query.month, rows, totals };
  }

  async createOvertime(
    principal: ProductionPrincipal,
    input: OvertimeInput,
    scope: ProductionScope,
  ) {
    if (!scope.manage)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const unit = await this.findUnit(input.unitId);
    const subjectId = await this.resolveSubject(
      principal,
      text(unit.subjectId),
      scope,
      true,
    );
    if (!subjectId) throw new ProductionError('PRODUCTION_INVALID');
    const row = await this.writeOvertime(
      this.database,
      principal,
      subjectId,
      input.unitId,
      input.businessDate,
      input,
    );
    const names = await this.overtimeNames();
    return this.overtimeView(row, names);
  }

  async decideOvertime(
    principal: ProductionPrincipal,
    id: string,
    input: OvertimeDecision,
    scope: ProductionScope,
  ) {
    if (!scope.approve)
      throw new ProductionError('PRODUCTION_FORBIDDEN', 'PERMISSION_DENIED');
    const row = await this.database
      .repository('prdOvertimeRequests')
      .findOne({ filter: { id } });
    if (!row) throw new ProductionError('PRODUCTION_NOT_FOUND');
    await this.resolveSubject(principal, text(row.subjectId), scope, true);
    if (text(row.status) !== 'submitted')
      throw new ProductionError('PRODUCTION_CONFLICT', 'OVERTIME_NOT_PENDING');
    // 自报自批校验：加班申请提交人与审批人不能是同一用户。
    if (text(row.createdBy) === principal.id)
      throw new ProductionError('PRODUCTION_INVALID', 'SELF_APPROVAL');
    if (Number(row.version) !== input.version)
      throw new ProductionError('PRODUCTION_CONFLICT');
    if (input.decision === 'reject' && !input.reason)
      throw new ProductionError('PRODUCTION_INVALID', 'REJECT_REASON_REQUIRED');
    const now = new Date().toISOString();
    const result = await this.database
      .repository('prdOvertimeRequests')
      .updateOne({
        filter: { id, version: input.version },
        values: {
          status: input.decision === 'approve' ? 'approved' : 'rejected',
          approverId: principal.id,
          approverName: null,
          decidedAt: now,
          rejectReason:
            input.decision === 'reject' ? (input.reason ?? null) : null,
          version: input.version + 1,
          updatedBy: principal.id,
          updatedAt: now,
        } as never,
      });
    if (!result.record) throw new ProductionError('PRODUCTION_CONFLICT');
    const names = await this.overtimeNames();
    return this.overtimeView(result.record, names);
  }
}
