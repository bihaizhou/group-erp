import { defineMigration } from '@nocobase/db';

// Null identifies legacy rows. A zero amount alone cannot tell a free contract
// from an unmatched truck, so upgrades must not silently reprice old records.
export default defineMigration({
  name: '202612150001_weighbill_pricing',
  async up({ builder }) {
    await builder.alterCollection('prdSlagWeighbills', (c) => {
      c.string('pricingState', { length: 24, nullable: true });
    });
  },
  async down({ builder }) {
    await builder.alterCollection('prdSlagWeighbills', (c) => {
      c.dropField('pricingState');
    });
  },
});
