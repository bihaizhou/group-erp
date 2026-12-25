import { defineMigration } from '@nocobase/db';
export default defineMigration({
  name: '202612250003_sales_invoice_reference',
  transaction: true,
  async up({ builder }) {
    await builder.alterCollection('salesReceivables', (c) => {
      c.string('invoiceReference', { length: 200, nullable: true });
    });
  },
  async down({ builder }) {
    await builder.alterCollection('salesReceivables', (c) => {
      c.dropField('invoiceReference');
    });
  },
});
