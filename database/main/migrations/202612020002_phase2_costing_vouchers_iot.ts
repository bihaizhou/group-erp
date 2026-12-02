import { defineMigration } from '@nocobase/db';

/**
 * Phase 2 Enterprise ERP Upgrade:
 * 1. `finVouchers` & `finVoucherLines` for double-entry CAS general ledger
 *    vouchers with Kingdee / Yonyou export tracking.
 * 2. Weighbridge IoT hardware integration & anti-fraud provenance columns on
 *    `prdSlagWeighbills` (`sourceChannel`, `deviceId`, `capturePhotoUrl`, `rawPayload`).
 */
export default defineMigration({
  name: '202612020002_phase2_costing_vouchers_iot',
  async up({ builder }) {
    await builder.createCollection('finVouchers', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('subjectId', { length: 36, nullable: false });
      c.string('period', { length: 7, nullable: false });
      c.string('voucherNo', { length: 64, nullable: false });
      c.string('voucherDate', { length: 16, nullable: false });
      c.string('voucherWord', {
        length: 16,
        nullable: false,
        defaultValue: '记',
      });
      c.string('sourceType', { length: 32, nullable: false });
      c.string('summary', { length: 255, nullable: false });
      c.string('totalDebit', {
        length: 32,
        nullable: false,
        defaultValue: '0.00',
      });
      c.string('totalCredit', {
        length: 32,
        nullable: false,
        defaultValue: '0.00',
      });
      c.string('status', {
        length: 16,
        nullable: false,
        defaultValue: 'draft',
      });
      c.string('exportedFormat', { length: 32, nullable: true });
      c.datetimeTz('exportedAt', { nullable: true });
      c.string('createdBy', { length: 64, nullable: false });
      c.datetimeTz('createdAt', { nullable: false });
      c.datetimeTz('updatedAt', { nullable: false });
      c.primary('id');
      c.unique(['subjectId', 'voucherNo']);
      c.index(['subjectId', 'period', 'sourceType']);
    });

    await builder.createCollection('finVoucherLines', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('voucherId', { length: 36, nullable: false });
      c.integer('lineNo', { nullable: false });
      c.string('accountCode', { length: 32, nullable: false });
      c.string('accountName', { length: 128, nullable: false });
      c.string('auxCounterparty', { length: 200, nullable: true });
      c.string('summary', { length: 255, nullable: false });
      c.string('debitAmount', {
        length: 32,
        nullable: false,
        defaultValue: '0.00',
      });
      c.string('creditAmount', {
        length: 32,
        nullable: false,
        defaultValue: '0.00',
      });
      c.datetimeTz('createdAt', { nullable: false });
      c.primary('id');
      c.index(['voucherId', 'lineNo']);
      c.foreignKey(['voucherId'], {
        references: { collection: 'finVouchers', fields: ['id'] },
        name: 'finVoucherLines_voucher_fk',
      });
    });

    await builder.alterCollection('prdSlagWeighbills', (c) => {
      c.string('sourceChannel', {
        length: 24,
        nullable: false,
        defaultValue: 'manual',
      });
      c.string('deviceId', { length: 64, nullable: true });
      c.string('capturePhotoUrl', { length: 500, nullable: true });
      c.text('rawPayload', { nullable: true });
    });
  },
  async down({ builder }) {
    await builder.alterCollection('prdSlagWeighbills', (c) => {
      c.dropField('rawPayload');
      c.dropField('capturePhotoUrl');
      c.dropField('deviceId');
      c.dropField('sourceChannel');
    });
    await builder.dropCollection('finVoucherLines');
    await builder.dropCollection('finVouchers');
  },
});
