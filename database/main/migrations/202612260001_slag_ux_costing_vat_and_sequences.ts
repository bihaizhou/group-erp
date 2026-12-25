import { defineMigration } from '@nocobase/db';

export default defineMigration({
  name: '202612260001_slag_ux_costing_vat_and_sequences',
  transaction: true,
  async up({ builder }) {
    await builder.alterCollection('stockDocumentLines', (c) => {
      c.string('unitPrice', { length: 30, nullable: true });
    });
    await builder.alterCollection('purchaseOrders', (c) => {
      c.string('taxRate', { length: 16, nullable: true });
    });
    await builder.alterCollection('prdSlagSourcePrices', (c) => {
      c.string('taxRate', { length: 16, nullable: true });
    });
    await builder.alterCollection('prdSlagWeighbills', (c) => {
      c.string('taxRate', { length: 16, nullable: true });
      c.string('taxAmount', { length: 32, nullable: true });
    });
    await builder.alterCollection('materialIssuePurposes', (c) => {
      c.string('glAccountCode', { length: 32, nullable: true });
      c.string('glAccountName', { length: 128, nullable: true });
    });
    await builder.createCollection('supplyChainDocSequences', (c) => {
      c.string('id', { length: 32, nullable: false });
      c.primary('id');
      c.string('prefix', { length: 16, nullable: false });
      c.string('businessDate', { length: 8, nullable: false });
      c.integer('lastSeq', { nullable: false });
    });
  },
  async down({ builder }) {
    await builder.dropCollection('supplyChainDocSequences');
    await builder.alterCollection('materialIssuePurposes', (c) => {
      c.dropField('glAccountName');
      c.dropField('glAccountCode');
    });
    await builder.alterCollection('prdSlagWeighbills', (c) => {
      c.dropField('taxAmount');
      c.dropField('taxRate');
    });
    await builder.alterCollection('prdSlagSourcePrices', (c) => {
      c.dropField('taxRate');
    });
    await builder.alterCollection('purchaseOrders', (c) => {
      c.dropField('taxRate');
    });
    await builder.alterCollection('stockDocumentLines', (c) => {
      c.dropField('unitPrice');
    });
  },
});
