const jwt=require('jsonwebtoken');
const Linked=require('../Models/linkedinstitutionds');
const User=require('../Models/user');
const valid=value=>Number.isSafeInteger(Number(value))&&Number(value)>0;
async function context(identity){
 const colid=Number(identity.colid),authenticationcolid=Number(identity.parentcolid||identity.colid);
 if(!valid(colid)||!valid(authenticationcolid)||!identity.user)throw Error('Invalid login');
 if(identity.parentcolid){
  if(!identity.linkedInstitutionId||!await Linked.exists({_id:identity.linkedInstitutionId,colid:authenticationcolid,linkedcolid:colid}))throw Error('Linked institution access is no longer available');
 }
 return {colid,authenticationcolid};
}
async function actor(identity){
 const scope=await context(identity);
 const user=await User.findOne({colid:scope.authenticationcolid,email:identity.user}).select('name email role colid').lean();
 return user?{...user,colid:scope.colid,authenticationcolid:scope.authenticationcolid}:null;
}
function switchResponse(data,link){
 if(data.status!=='Success')return data;
 const claims=jwt.verify(data.token,process.env.JWT_SECRET);
 if(Number(claims.colid)!==Number(link.colid)||Number(data.colid)!==Number(link.colid))throw Error('Parent institution login does not match this link');
 const token=jwt.sign({...claims,colid:String(link.linkedcolid),parentcolid:Number(link.colid),linkedInstitutionId:String(link._id)},process.env.JWT_SECRET);
 return {...data,colid:Number(link.linkedcolid),authenticationcolid:Number(link.colid),linkedinstitution:link.institutionname,token};
}
module.exports={context,actor,switchResponse};
