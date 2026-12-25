import { defineMigration } from '@nocobase/db';

const fields = [
  'addressProvince',
  'addressCity',
  'addressArea',
  'addressStreet',
];
export default defineMigration({
  name: '202612250002_warehouse_addresses',
  transaction: true,
  async up({ builder }) {
    await builder.alterCollection('warehouses', (c) => {
      for (const field of fields)
        c.string(field, { length: 80, nullable: true });
    });
  },
  async down({ builder }) {
    await builder.alterCollection('warehouses', (c) => {
      for (const field of fields) c.dropField(field);
    });
  },
});
