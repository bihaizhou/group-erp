import { defineMigration } from '@nocobase/db';

/**
 * Adds enterprise-grade financial governance foundations:
 * 1. `finPeriods` for monthly accounting period close / reopen locking.
 * 2. `finAuditLogs` for append-only audit trail across weighbills, payables,
 *    period locks, and collections.
 * 3. Reversal / void audit columns on `prdSlagWeighbills` and `finPayables`,
 *    plus tax fields (`taxRate`, `taxAmount`) on `finPayables`.
 */
export default defineMigration({
  name: '202612020001_finance_periods_and_audit',
  async up({ builder }) {
    await builder.createCollection('finPeriods', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('subjectId', { length: 36, nullable: false });
      c.string('period', { length: 7, nullable: false });
      c.string('status', { length: 16, nullable: false, defaultValue: 'open' });
      c.string('closedBy', { length: 64, nullable: true });
      c.datetimeTz('closedAt', { nullable: true });
      c.string('reopenedBy', { length: 64, nullable: true });
      c.datetimeTz('reopenedAt', { nullable: true });
      c.text('reason', { nullable: true });
      c.datetimeTz('createdAt', { nullable: false });
      c.datetimeTz('updatedAt', { nullable: false });
      c.primary('id');
      c.unique(['subjectId', 'period']);
      c.index(['subjectId', 'status']);
    });

    await builder.createCollection('finAuditLogs', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('subjectId', { length: 36, nullable: false });
      c.string('entityType', { length: 32, nullable: false });
      c.string('entityId', { length: 36, nullable: false });
      c.string('entityNo', { length: 64, nullable: true });
      c.string('action', { length: 32, nullable: false });
      c.string('actorId', { length: 64, nullable: false });
      c.text('reason', { nullable: true });
      c.text('beforeSnapshot', { nullable: true });
      c.text('afterSnapshot', { nullable: true });
      c.datetimeTz('createdAt', { nullable: false });
      c.primary('id');
      c.index(['subjectId', 'createdAt']);
      c.index(['entityType', 'entityId']);
    });

    await builder.alterCollection('prdSlagWeighbills', (c) => {
      c.string('reversedFromId', { length: 36, nullable: true });
      c.text('voidReason', { nullable: true });
      c.string('voidedBy', { length: 64, nullable: true });
      c.datetimeTz('voidedAt', { nullable: true });
    });

    await builder.alterCollection('finPayables', (c) => {
      c.string('reversedFromId', { length: 36, nullable: true });
      c.text('voidReason', { nullable: true });
      c.string('voidedBy', { length: 64, nullable: true });
      c.datetimeTz('voidedAt', { nullable: true });
      c.string('taxRate', { length: 16, nullable: true, defaultValue: '0' });
      c.string('taxAmount', { length: 32, nullable: true, defaultValue: '0' });
    });
  },
  async down({ builder }) {
    await builder.alterCollection('finPayables', (c) => {
      c.dropField('taxAmount');
      c.dropField('taxRate');
      c.dropField('voidedAt');
      c.dropField('voidedBy');
      c.dropField('voidReason');
      c.dropField('reversedFromId');
    });
    await builder.alterCollection('prdSlagWeighbills', (c) => {
      c.dropField('voidedAt');
      c.dropField('voidedBy');
      c.dropField('voidReason');
      c.dropField('reversedFromId');
    });
    await builder.dropCollection('finAuditLogs');
    await builder.dropCollection('finPeriods');
  },
});
