import { defineMigration } from '@nocobase/db';

export default defineMigration({
  name: '202612220001_sales_futures',
  async up({ builder }) {
    await builder.createCollection('salesFutures', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('subjectId', { length: 36, nullable: false });
      c.string('skuId', { length: 36, nullable: false });
      c.string('symbol', { length: 12, nullable: true });
      c.integer('version', { nullable: false });
      c.string('updatedBy', { length: 200, nullable: false });
      c.datetimeTz('updatedAt', { nullable: false });
      c.primary('id');
      c.unique(['subjectId', 'skuId']);
      c.foreignKey(['subjectId'], {references: {collection: 'orgSubjects', fields:['id']}, name:'salesFutures_subject_fk'});
      c.foreignKey(['skuId'], {references: {collection: 'materialSkus', fields:['id']}, name:'salesFutures_sku_fk'});
    });
  },
  async down({builder}) { await builder.dropCollection('salesFutures'); },
});
