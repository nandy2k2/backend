const router=require('express').Router(),jwt=require('jsonwebtoken'),mongoose=require('mongoose');
const Program=require('../Models/mprograms'),Contact=require('../Models/universitycontactds');
const Institution=require('../Models/academicmasterinstitutionds'),Designation=require('../Models/academicdesignationds'),User=require('../Models/user');
const Faculty=require('../Models/academicmasterfacultyds'),Department=require('../Models/academicmasterdepartmentds');
const {programPayload,resolveIncharge}=require('./mprogramsmanagementctlrds');
const paths={programs:'/university-institute-program',officers:'/university-officer-list',mis:'/university-mis-coordinators'};
const text=v=>typeof v==='string'?v.trim():'',fail=message=>Object.assign(Error(message),{status:400});
const contactFields=['name','designation','department','institution','phone','alternatephone','email','location','address','responsibilities','active'];
const run=fn=>async(req,res,next)=>{try{await fn(req,res,next);}catch(e){res.status(e.status||e.statusCode||400).json({message:e.message});}};
router.use(run(async(req,res,next)=>{
 try{const identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);if(identity.purpose)throw Error();req.actor=await require('../services/linkedInstitutionSession').actor(identity);if(!req.actor?.colid)throw Error();}catch{return res.status(401).json({message:'Please log in again'});}
 next();
}));
async function allow(req){
 const path=paths[req.params.kind],actor=req.actor;if(!path)throw fail('Invalid directory');
 if(/^sysadmin$/i.test(actor.role))return;
 if(await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:path}))throw Object.assign(Error('Page access is required'),{status:403});
 if(!/^all$/i.test(actor.role)&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,path))throw Object.assign(Error('Page access is required'),{status:403});
}
function scope(req){return {colid:req.actor.colid,...(req.params.kind==='programs'?{institution:text(req.query.institution||req.body.institution)}:{kind:req.params.kind})};}
async function institute(req){const value=text(req.query.institution||req.body.institution);if(!value||!await Institution.exists({colid:req.actor.colid,institution:value}))throw fail('Select an institute from Institution master');return value;}
function ids(values){if(!Array.isArray(values)||!values.length||values.length>10000||values.some(id=>typeof id!=='string'||!mongoose.isValidObjectId(id)))throw fail('Select valid records');return [...new Set(values)];}
const model=req=>req.params.kind==='programs'?Program:Contact;
router.get('/:kind/options',run(async(req,res)=>{
 await allow(req);const colid=req.actor.colid;
 const [institutions,designations,faculties,departments,users]=await Promise.all([Institution.find({colid}).select('institution').sort({institution:1}).lean(),Designation.find({colid}).select('designation').sort({designation:1}).lean(),Faculty.find({colid}).select('faculty').sort({faculty:1}).lean(),Department.find({colid}).select('institution faculty department').sort({department:1}).lean(),req.query.search?User.find({colid,name:{$regex:text(req.query.search).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),$options:'i'}}).select('name email').limit(30).lean():[]]);
 res.json({institutions:institutions.map(r=>r.institution),designations:designations.map(r=>r.designation),faculties:faculties.map(r=>r.faculty),departments,users});
}));
router.get('/:kind',run(async(req,res)=>{await allow(req);if(req.params.kind==='programs')await institute(req);res.json({rows:await model(req).find(scope(req)).sort({name:1,year:-1}).lean()});}));
async function values(req,body){
 if(req.params.kind==='programs'){
  const value=programPayload({...body,institution:await institute(req),colid:req.actor.colid,user:req.actor.email});
  if(!value.program||!value.programcode)throw fail('Program and programcode are required');
  await resolveIncharge(value);await new Program(value).validate();return value;
 }
 const value=Object.fromEntries(contactFields.map(field=>[field,text(body[field])]));value.active=value.active||'Yes';
 if(!value.name||!['Yes','No'].includes(value.active))throw fail('Enter a name and valid active status');
 if(value.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email))throw fail('Enter a valid email');
 if(value.institution&&!await Institution.exists({colid:req.actor.colid,institution:value.institution}))throw fail('Select an institute from Institution master');
 return {...value,colid:req.actor.colid,kind:req.params.kind,user:req.actor.email};
}
router.post('/:kind/save',run(async(req,res)=>{
 await allow(req);const value=await values(req,req.body),Model=model(req);
 if(req.body.id){const id=ids([req.body.id])[0];if(!await Model.findOneAndUpdate({...scope(req),_id:id},{$set:value},{new:true,runValidators:true}))throw fail('Record not found in the selected institute');}
 else await Model.create(value);res.json({message:'Saved'});
}));
router.post('/:kind/delete',run(async(req,res)=>{await allow(req);if(req.params.kind==='programs')await institute(req);const result=await model(req).deleteMany({...scope(req),_id:{$in:ids(req.body.ids)}});res.json({deleted:result.deletedCount});}));
router.post('/:kind/bulk',run(async(req,res)=>{
 await allow(req);if(!Array.isArray(req.body.rows)||!req.body.rows.length||req.body.rows.length>10000)throw fail('Upload 1 to 10,000 rows');
 if(req.params.kind==='programs')await institute(req);
 const errors=[];let saved=0;
 for(let i=0;i<req.body.rows.length;i++)try{
  const body=req.body.rows[i],value=await values(req,body),Model=model(req);
  // A supplied ID can update only within the same scoped institute/directory.
  const match=body.id?{...scope(req),_id:ids([body.id])[0]}:req.params.kind==='programs'?{...scope(req),year:value.year,programcode:value.programcode}:null;
  if(body.id){if(!await Model.findOneAndUpdate(match,{$set:value},{runValidators:true}))throw fail('Record not found');}
  else if(match)await Model.updateOne(match,{$set:value},{upsert:true,runValidators:true});else await Model.create(value);
  saved++;
 }catch(e){errors.push({row:i+2,message:e.message});}
 res.json({saved,errors});
}));
module.exports=router;
