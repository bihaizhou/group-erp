import { randomUUID } from 'node:crypto';
import { defineSeed, type SeedContext } from '@nocobase/db';

// A historical draft only. Leave today's shift open for the operator and never post stock.
export default defineSeed({
  name: '202612240001_production_shift_sample',
  sample: true,
  transaction: true,
  async run({ repository }: Pick<SeedContext, 'repository'>) {
    const company = await repository('orgSubjects').findOne({
      filter: { code: 'TESTCO' },
    });
    if (!company) return;
    const subjectId = String(company.id);
    const unit = await repository('orgUnits').findOne({
      filter: { subjectId, code: 'DEMO-UNIT-PRODUCTION' },
    });
    if (!unit) return;
    const unitId = String(unit.id);
    const reportDate = '2026-12-18',
      shift = 'day';
    const scope = { unitId, subjectId };
    if (
      await repository('prdShiftReports').findOne({
        filter: (f) =>
          f.and([
            f.string('unitId').eq(unitId),
            f.date('reportDate').on(reportDate),
            f.string('shift').eq(shift),
          ]),
      })
    )
      return;
    const equipment = await repository('prdEquipment').findOne({
      filter: { ...scope, code: 'CR-01', status: 'active' },
    });
    const profile = await repository('prdUnitProfiles').findOne({
      filter: { ...scope, lineCode: 'PRD-L1' },
    });
    if (!equipment || !profile) return;
    if (
      await repository('prdAttendanceRecords').findOne({
        filter: (f) =>
          f.and([
            f.string('unitId').eq(unitId),
            f.date('workDate').on(reportDate),
            f.string('shift').eq(shift),
          ]),
      })
    )
      return;
    const eventNo = 'DEMO-DT-20261218-01';
    if (
      await repository('prdDowntimeEvents').findOne({
        filter: { ...scope, eventNo },
      })
    )
      return;
    const crew = [];
    for (const key of ['SHIFTLEAD', 'PLANNER', 'WORKER1', 'WORKER2']) {
      const assignment = await repository('personnelAssignments').findOne({
        filter: { subjectId, code: 'DEMO-ASG-' + key, status: 'active' },
      });
      if (
        !assignment?.personId ||
        !assignment.positionId ||
        !assignment.accountId
      )
        return;
      const position = await repository('orgPositions').findOne({
        filter: {
          unitId,
          id: String(assignment.positionId),
          code: 'DEMO-POS-' + key,
          productionRole: 'production',
        },
      });
      if (!position) return;
      crew.push({
        personId: String(assignment.personId),
        positionId: String(assignment.positionId),
        accountId: String(assignment.accountId),
        key,
      });
    }
    const rows = [];
    for (const [code, role, quantity, stockQuantity, bookQuantity] of [
      ['SLAG01', 'feedstock', '120.5', null, null],
      ['FE01', 'product', '7', '40', '40'],
      ['AL01', 'product', '1.25', '6.5', '6.5'],
      ['SAND01', 'byproduct', '112.25', '119.5', '120'],
      ['REAGENT01', 'auxiliary', '0.16', null, null],
    ] as const) {
      const sku = await repository('materialSkus').findOne({
        filter: { code, status: 'active' },
      });
      if (!sku?.id) return;
      const skuId = String(sku.id);
      const config = await repository('prdUnitMaterials').findOne({
        filter: { ...scope, skuId, role, status: 'active' },
      });
      if (!config) return;
      rows.push({ skuId, role, quantity, stockQuantity, bookQuantity });
    }
    const lead = crew[0]!;
    const now = reportDate + 'T11:55:00.000Z',
      actor = lead.accountId,
      reportId = randomUUID();
    const stamp = {
      ...scope,
      version: 1,
      createdBy: actor,
      updatedBy: actor,
      createdAt: now,
      updatedAt: now,
    };
    await repository('prdShiftReports').createOne({
      values: {
        ...stamp,
        id: reportId,
        reportDate,
        shift,
        status: 'draft',
        runtimeMinutes: 690,
        downtimeMinutes: 30,
        processedQuantity: '120.5',
        metalQuantity: '8.25',
        sandQuantity: '112.25',
        tailingsQuantity: '0',
        sourceChannel: 'manual',
        enteredBy: actor,
        enteredByPositionId: lead.positionId,
        notes:
          '演示班报。回收铁和回收铝分别入库。破碎机停机清理 30 分钟。砂料实盘比账面少 0.5 吨，交接后由仓管复盘。',
      },
    });
    for (const line of rows)
      await repository('prdShiftReportMaterials').createOne({
        values: { ...stamp, ...line, id: randomUUID(), reportId, note: '' },
      });
    for (const person of crew)
      await repository('prdAttendanceRecords').createOne({
        values: {
          ...stamp,
          id: randomUUID(),
          personId: person.personId,
          positionId: person.positionId,
          workDate: reportDate,
          shift,
          status: person.key === 'WORKER2' ? 'leave' : 'present',
          absenceReason: person.key === 'WORKER2' ? '事假，已办请假手续' : null,
          overtimeMinutes: 0,
        },
      });
    await repository('prdDowntimeEvents').createOne({
      values: {
        ...stamp,
        id: randomUUID(),
        eventNo,
        equipmentId: equipment.id,
        category: 'production',
        impact: 'stop',
        status: 'closed',
        description: '进料口积料，停机清理',
        resolution: '清理后恢复运行',
        startedAt: reportDate + 'T02:00:00.000Z',
        endedAt: reportDate + 'T02:30:00.000Z',
        durationMinutes: 30,
        reportedBy: actor,
        closedBy: actor,
      },
    });
  },
});
