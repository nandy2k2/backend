const jwt=require('jsonwebtoken'),User=require('../Models/user');
module.exports=page=>async(req,res,next)=>{
 try{
  const token=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);
  if(token.purpose||typeof token.user!=='string')return res.sendStatus(401);
  const actor=await require('./linkedInstitutionSession').actor(token);
  if(!actor||/^student$/i.test(actor.role))return res.sendStatus(403);
  const user=await User.findOne({_id:actor._id,colid:actor.authenticationcolid}).select('role status isdisabled photo').lean();
  if(!user||user.status===0||/^yes$/i.test(user.isdisabled||''))return res.sendStatus(403);
  if(!/^Sysadmin$/i.test(user.role)){
   if(await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:user.role,denied:page}))return res.sendStatus(403);
   if(!/^All$/i.test(user.role)&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:user.role,path:page,access:'Allow'})&&!await require('./additionalAccess').hasPage({...actor,role:user.role},page))return res.sendStatus(403);
  }
  req.actor=actor;req.photo=user.photo||'';req.scope={colid:actor.colid,owner:String(actor._id)};res.set('Cache-Control','no-store');next();
 }catch{return res.sendStatus(401);}
};
