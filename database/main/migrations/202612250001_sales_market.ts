import { defineMigration } from '@nocobase/db';

export default defineMigration({
  name: '202612250001_sales_market',
  transaction: true,
  async up({ builder }) {
    await builder.createCollection('salesWarehouseLimits', (c) => {
      c.string('warehouseId', { length: 36, nullable: false });
      c.primary('warehouseId');
      c.string('subjectId', { length: 36, nullable: false });
      c.string('unitId', { length: 36, nullable: false });
      c.string('capacity', { length: 25, nullable: false });
      c.integer('warnPercent', { nullable: false });
      c.integer('version', { nullable: false });
      c.string('updatedBy', { length: 200, nullable: false });
      c.datetimeTz('updatedAt', { nullable: false });
      c.foreignKey('warehouseId', {
        references: { collection: 'warehouses', fields: ['id'] },
        name: 'salesLimits_warehouse_fk',
      });
      c.index('subjectId');
    });
    await builder.createCollection('salesMarketLots', (c) => {
      for (const name of ['id', 'subjectId', 'warehouseId', 'skuId'])
        c.string(name, { length: 36, nullable: false });
      c.primary('id');
      c.string('actorId', { length: 200, nullable: false });
      c.string('quantity', { length: 25, nullable: false });
      c.string('unit', { length: 80, nullable: false });
      c.string('product', { length: 300, nullable: false });
      c.string('state', { length: 20, nullable: false });
      c.string('goodsId', { length: 32, nullable: true });
      c.unique(['goodsId']);
      c.json('payload', { nullable: false });
      c.json('snapshot', { nullable: true });
      c.string('issue', { length: 120, nullable: true });
      c.integer('version', { nullable: false });
      c.datetimeTz('createdAt', { nullable: false });
      c.datetimeTz('updatedAt', { nullable: false });
      c.index(['subjectId', 'createdAt']);
      c.index(['state', 'updatedAt']);
      c.foreignKey('subjectId', {
        references: { collection: 'orgSubjects', fields: ['id'] },
        name: 'salesLots_subject_fk',
      });
    });
  },
  async down({ builder }) {
    await builder.dropCollection('salesMarketLots');
    await builder.dropCollection('salesWarehouseLimits');
  },
});
