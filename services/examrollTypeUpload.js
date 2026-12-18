const fields=['colid','academicyear','regulation','examcode','programcode','semester','coursecode','regno'];
function identity(row){const category=String(row.type||'').trim().toLowerCase();const paper=String(row.papertype||row.coursetype||row.subjecttype||'').trim().toLowerCase();return JSON.stringify([category,paper]);}
function base(row){return Object.fromEntries(fields.map(key=>[key,row[key]]));}
let pending;
async function ensure(Model){
 if(!pending)pending=(async()=>{
  await Model.init();
  const keys=Object.fromEntries(fields.map(field=>[field,1]));
  await Model.collection.createIndex(keys,{unique:true,name:'examroll_legacy_identity',partialFilterExpression:{uploadtypekey:null}});
  await Model.collection.createIndex({...keys,uploadtypekey:1},{unique:true,name:'examroll_type_identity',partialFilterExpression:{uploadtypekey:{$type:'string'}}});
  const indexes=await Model.collection.indexes();
  for(const index of indexes)if(index.unique&&!index.partialFilterExpression&&JSON.stringify(Object.keys(index.key))===JSON.stringify(fields))await Model.collection.dropIndex(index.name);
 })().catch(error=>{pending=null;throw error;});
 return pending;
}
module.exports={identity,base,ensure};
