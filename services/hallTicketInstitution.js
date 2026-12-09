const Master=require('../Models/academicmasterinstitutionds');
const text=value=>String(value??'').trim();
const escaped=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
async function resolve(colid,payload,includeUniversity=false){
 const alias=text(payload.student?.institution||payload.rows?.[0]?.institution||payload.institution?.institutionname);
 if(!alias)return null;
 const exact=new RegExp(`^${escaped(alias)}$`,'i');
 const alternatives=['institution','institutioncode','shortname'].map(field=>({[field]:exact}));
 if(/^[a-f\d]{24}$/i.test(alias))alternatives.unshift({_id:alias});
 const rows=await Master.find({colid,$or:alternatives}).select(includeUniversity?'institution institutioncode shortname university':'institution institutioncode shortname').lean();
 for(const field of ['_id','institution','institutioncode','shortname']){
  const matches=rows.filter(row=>text(row[field]).toLowerCase()===alias.toLowerCase());
  if(matches.length===1)return matches[0];
  if(matches.length>1)return null;
 }
 return null;
}
module.exports={resolve};
