import { defineMigration } from '@nocobase/db';

/**
 * Adds three core slag-disposal closed-loop foundations:
 * 1. `prdEquipment.assetId` linking production equipment to fixed assets.
 * 2. `prdSlagWeighbills` for raw slag weighbridge intake, moisture dry-weight
 *    conversion, disposal fee / feedstock cost settlement, and stock receipt linkage.
 * 3. `finPayables` for real procurement payables and slag disposal fee settlements
 *    in the Finance module.
 */
export default defineMigration({
  name: '202612010002_slag_closed_loop',
  async up({ builder }) {
    await builder.alterCollection('prdEquipment', (c) => {
      c.string('assetId', { length: 36, nullable: true });
      c.index(['subjectId', 'assetId']);
    });

    await builder.createCollection('prdSlagWeighbills', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('subjectId', { length: 36, nullable: false });
      c.string('unitId', { length: 36, nullable: true });
      c.string('weighbillNo', { length: 64, nullable: false });
      c.string('businessDate', { length: 16, nullable: false });
      c.string('plateNo', { length: 32, nullable: false });
      c.string('sourceName', { length: 200, nullable: false });
      c.string('skuId', { length: 36, nullable: true });
      c.string('warehouseId', { length: 36, nullable: true });
      c.string('grossTons', { length: 32, nullable: false });
      c.string('tareTons', { length: 32, nullable: false });
      c.string('netTons', { length: 32, nullable: false });
      c.string('moisturePct', { length: 16, nullable: false, defaultValue: '0' });
      c.string('dryTons', { length: 32, nullable: false });
      c.string('settlementMode', {
        length: 24,
        nullable: false,
        defaultValue: 'disposal_fee',
      });
      c.string('unitPrice', { length: 32, nullable: false, defaultValue: '0' });
      c.string('amount', { length: 32, nullable: false, defaultValue: '0' });
      c.string('stockDocumentId', { length: 36, nullable: true });
      c.string('status', {
        length: 24,
        nullable: false,
        defaultValue: 'recorded',
      });
      c.text('notes', { nullable: true });
      c.string('createdBy', { length: 64, nullable: false });
      c.datetimeTz('createdAt', { nullable: false });
      c.datetimeTz('updatedAt', { nullable: false });
      c.primary('id');
      c.unique(['subjectId', 'weighbillNo']);
      c.index(['subjectId', 'businessDate']);
    });

    await builder.createCollection('finPayables', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('subjectId', { length: 36, nullable: false });
      c.string('payableNo', { length: 64, nullable: false });
      c.string('sourceType', {
        length: 32,
        nullable: false,
        defaultValue: 'manual',
      });
      c.string('sourceId', { length: 36, nullable: true });
      c.string('counterpartyName', { length: 200, nullable: false });
      c.string('direction', {
        length: 24,
        nullable: false,
        defaultValue: 'payable',
      });
      c.string('businessDate', { length: 16, nullable: false });
      c.string('dueDate', { length: 16, nullable: true });
      c.string('amount', { length: 32, nullable: false });
      c.string('paidAmount', { length: 32, nullable: false, defaultValue: '0' });
      c.string('invoiceNo', { length: 100, nullable: true });
      c.string('status', { length: 24, nullable: false, defaultValue: 'open' });
      c.text('notes', { nullable: true });
      c.string('createdBy', { length: 64, nullable: false });
      c.datetimeTz('createdAt', { nullable: false });
      c.datetimeTz('updatedAt', { nullable: false });
      c.primary('id');
      c.unique(['subjectId', 'payableNo']);
      c.index(['subjectId', 'direction', 'status']);
    });
  },
  async down({ builder }) {
    await builder.dropCollection('finPayables');
    await builder.dropCollection('prdSlagWeighbills');
    await builder.alterCollection('prdEquipment', (c) => {
      c.dropField('assetId');
    });
  },
});
