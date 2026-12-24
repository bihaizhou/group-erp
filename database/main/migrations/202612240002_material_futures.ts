import { randomUUID } from 'node:crypto';
import { defineMigration } from '@nocobase/db';

const tagId = '950ded64-b4ec-4089-b635-56666523059a';
const owner = 'migration:202612240002_material_futures';
export default defineMigration({
  name: '202612240002_material_futures',
  async up({builder, query}) {
    for (const table of ['materialNames','materialSkus'] as const)
      await builder.alterCollection(table, c => {
        c.string('futuresSymbol', {length:12,nullable:true});
      });
    const now = new Date();
    const metadata = {
      notes:'', status:'active',revision:1,lifecycleVersion:0,
      statusChangedAt:now,createdBy:owner,createdAt:now,updatedAt:now
    };
    await query.insertInto('materialTags').values({
      ...metadata,id:tagId,code:'ERP_PRODUCT',name:'产品',appliesTo:'both'
    }).execute();

    // Use explicit production roles and actual bindings only. Never infer a
    // futures contract from the spelling of a material or its production role.
    const outputs=await query.selectFrom('prdUnitMaterials').select(['skuId','role']).where('status','=','active').execute();
    const products=new Set(outputs.filter(row=>row.role==='product'||row.role==='byproduct').map(row=>String(row.skuId)));
    const old=await query.selectFrom('salesFutures').select(['skuId','symbol']).execute();
    const links=new Map<string,Set<string>>();
    for (const row of old) {
      if(!row.symbol)continue;
      const sku=String(row.skuId);
      products.add(sku);
      const symbols=links.get(sku)??new Set<string>();
      symbols.add(String(row.symbol));
      links.set(sku,symbols);
    }
    // Promote a tag or binding to the name only if all its variants agree.
    // Keep the old rows as an archive, including any conflicting contracts.
    const all=await query.selectFrom('materialSkus').select(['id','materialNameId','managementMode','name']).execute();
    const byName=new Map<string,typeof all>();
    for(const item of all){
      const key=String(item.materialNameId);
      const items=byName.get(key)??[];
      items.push(item);byName.set(key,items);
    }
    const tag=async(targetKind:string,targetId:string)=>{
      await query.insertInto('materialTagLinks').values({
        ...metadata,id:randomUUID(),code:'PRODUCT-'+randomUUID().toUpperCase(),
        name:'产品',tagId,targetKind,targetId
      }).execute();
    };
    for(const [nameId,items] of byName){
      const group=items.filter(i=>products.has(String(i.id))&&i.managementMode==='stock');
      if(!group.length)continue;
      const whole=group.length===items.length;
      if(whole)await tag('names',nameId);
      const values=group.map(item=>{
        const set=links.get(String(item.id));
        return !set?null:set.size===1?[...set][0]:'CONFLICT';
      });
      const common=whole&&values[0]&&values[0]!=='CONFLICT'&&values.every(v=>v===values[0]);
      if(common)await query.updateTable('materialNames').set({futuresSymbol:values[0]}).where('id','=',nameId).execute();
      for (const [index,item] of group.entries()){
        const id=String(item.id);
        if(!whole)await tag('skus',id);
        if(!common&&values[index])await query.updateTable('materialSkus').set({futuresSymbol:values[index]}).where('id','=',id).execute();
      }
    }
  },
  async down({builder,query}){
    await query.deleteFrom('materialTagLinks').where('tagId','=',tagId).where('createdBy','=',owner).execute();
    await query.deleteFrom('materialTags').where('id','=',tagId).where('createdBy','=',owner).execute();
    for (const table of ['materialSkus','materialNames'] as const)
      await builder.alterCollection(table,c=>{c.dropField('futuresSymbol');});
  }
});
