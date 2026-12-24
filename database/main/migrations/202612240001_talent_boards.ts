import { defineMigration } from '@nocobase/db';
export default defineMigration({
 name:'202612240001_talent_boards',transaction:true,
 async up({builder}){
 await builder.createCollection('hrTalentBoards', c=>{
 c.string('id',{length:44,nullable:false});c.primary('id');
 c.string('subjectId',{length:36,nullable:false});
 c.foreignKey('subjectId',{references:{collection:'orgSubjects',fields:['id']},name:'hrTalentBoards_subject_fk'});
 c.string('period',{length:7,nullable:false});
 c.integer('version',{nullable:false});c.json('layout',{nullable:false});
 c.json('frozen',{nullable:true});c.string('updatedBy',{length:200,nullable:false});c.datetimeTz('updatedAt',{nullable:false});
 });
 },
 async down({builder}){await builder.dropCollection('hrTalentBoards')}
});
