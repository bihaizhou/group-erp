import { defineMigration } from '@nocobase/db';

/**
 * Plant-level incineration power plant contract pricing table for raw slag
 * disposal fees and raw slag purchase costs. Maintained by Finance / GM and
 * automatically matched when weighbridge operators record incoming trucks so
 * gate weighers never manually type or view commercial unit prices.
 */
export default defineMigration({
  name: '202612140001_slag_source_prices',
  async up({ builder }) {
    await builder.createCollection('prdSlagSourcePrices', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('subjectId', { length: 36, nullable: false });
      c.string('sourceName', { length: 200, nullable: false });
      c.string('settlementMode', {
        length: 32,
        nullable: false,
        defaultValue: 'disposal_fee',
      });
      c.string('unitPrice', { length: 32, nullable: false, defaultValue: '0' });
      c.string('effectiveFrom', { length: 16, nullable: false });
      c.string('effectiveTo', { length: 16, nullable: true });
      c.string('status', {
        length: 24,
        nullable: false,
        defaultValue: 'active',
      });
      c.text('notes', { nullable: true });
      c.string('createdBy', { length: 64, nullable: true });
      c.string('updatedBy', { length: 64, nullable: true });
      c.datetimeTz('createdAt', { nullable: false });
      c.datetimeTz('updatedAt', { nullable: false });
      c.primary('id');
      c.index(['subjectId', 'sourceName', 'settlementMode']);
      c.index(['subjectId', 'status']);
    });
  },
  async down({ builder }) {
    await builder.dropCollection('prdSlagSourcePrices');
  },
});
