import { defineMigration } from '@nocobase/db';

// Append-only supplier evidence. Refunds never create synthetic cash movements,
// and a credit consumes an existing AP without changing its original amount.
export default defineMigration({
  name: '202612160002_purchase_return_settlements',
  async up({ builder }) {
    await builder.createCollection('finPurchaseReturns', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('subjectId', { length: 36, nullable: false });
      c.string('returnId', { length: 36, nullable: false });
      c.string('orderId', { length: 36, nullable: false });
      c.string('payableId', { length: 36, nullable: false });
      c.string('targetId', { length: 36, nullable: true });
      c.string('method', { length: 16, nullable: false });
      c.string('amount', { length: 32, nullable: false });
      c.string('businessDate', { length: 10, nullable: false });
      c.string('evidence', { length: 100, nullable: false });
      c.string('evidenceKey', { length: 64, nullable: false });
      c.string('createdBy', { length: 64, nullable: false });
      c.datetimeTz('createdAt', { nullable: false });
      c.primary('id');
      c.unique(['subjectId', 'evidenceKey']);
      c.index(['subjectId', 'returnId']);
      c.index(['payableId']);
      c.index(['targetId']);
    });
  },
  async down({ builder }) {
    await builder.dropCollection('finPurchaseReturns');
  },
});
