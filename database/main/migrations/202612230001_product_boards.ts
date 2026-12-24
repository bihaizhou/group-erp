import { defineMigration } from '@nocobase/db';

export default defineMigration({
  name: '202612230001_product_boards',
  transaction: true,
  async up({ builder }) {
    await builder.createCollection('opsProductBoards', (c) => {
      c.string('subjectId', { length: 36, nullable: false });
      c.primary('subjectId');
      c.foreignKey('subjectId', { references: { collection:'orgSubjects', fields:['id'] }, name:'opsProductBoards_subject_fk' });
      c.integer('version', { nullable: false });
      c.json('layout', { nullable: true });
      c.string('updatedBy',{length:200,nullable:false});
      c.datetimeTz('updatedAt',{nullable:false});
    });
  },
  async down({ builder }) { await builder.dropCollection('opsProductBoards'); },
});
