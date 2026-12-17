import { defineMigration } from '@nocobase/db';

export default defineMigration({
  name: '202612160003_production_balance_history',
  async up({ builder }) {
    await builder.alterCollection('prdShiftReports', (c) => {
      c.json('balanceHistory', { nullable: true });
    });
  },
  async down({ builder }) {
    await builder.alterCollection('prdShiftReports', (c) => {
      c.dropField('balanceHistory');
    });
  },
});
