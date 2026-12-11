const router=require('express').Router(),jwt=require('jsonwebtoken'),mongoose=require('mongoose'),crypto=require('node:crypto'),{promisify}=require('node:util');
const scrypt=promisify(crypto.scrypt),{Password,Template,Seed}=require('../Models/offerletter2ds');
const presets=require('../services/offerLetter2Presets.json'),{sanitize,render,salarySummary,styles,modes,fail}=require('../services/offerLetter2');
const Candidate=require('../Models/recruitmentapplicationds'),Job=require('../Models/recruitmentjobpostds'),Structure=require('../Models/hrstructure'),Component=require('../Models/hrstructuresal'),Institution=require('../Models/insdetails');
const pages={settings:'/settings-access-password',templates:'/recruitment-offer-templates-2',generate:'/recruitment-offer-letter-2'};
let passwordIndex;
async function ensurePasswordIndex(){if(!passwordIndex)passwordIndex=Password.collection.createIndex({colid:1,active:1},{unique:true,partialFilterExpression:{active:'Yes'}}).catch(error=>{passwordIndex=null;throw error;});await passwordIndex;}
const text=v=>typeof v==='string'?v.trim():'';
const id=v=>typeof v==='string'&&mongoose.isValidObjectId(v);
const handle=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){res.status(e.status||400).json({message:e.code===11000?(req.path?.startsWith('/passwords')?'Only one Access password may be active. Edit it or deactivate it first.':'This template ID already exists in your institution'):e.message,code:e.code==='PAGE_ACCESS_REQUIRED'?e.code:undefined});}};
router.use(async(req,res,next)=>{
 try{const identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);if(identity.purpose)throw Error();const actor=await require('../services/linkedInstitutionSession').actor(identity);if(!actor)throw Error();req.offerActor=actor;next();}catch{res.status(401).json({message:'Please log in again'});}
});
async function allowed(req,kind){
 const actor=req.offerActor,path=pages[kind];if(!path)throw fail('Invalid page');
 if(/^Sysadmin$/i.test(actor.role))return;
 const excluded=await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:path});
 if(excluded||!/^All$/i.test(actor.role)&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,path))throw Object.assign(Error('Page access is required'),{status:403});
}
function locked(){return Object.assign(Error('Unlock this page using the active Access password from Settings'),{status:403,code:'PAGE_ACCESS_REQUIRED'});}
async function protect(req,kind){
 await allowed(req,kind);
 try{
  const grant=jwt.verify(String(req.get('x-page-access-token')||''),process.env.JWT_SECRET),actor=req.offerActor;
  if(kind==='settings'){
   if(grant.purpose!=='access-password-settings'||grant.user!==actor.email||Number(grant.colid)!==Number(actor.colid))throw locked();
   return;
  }
  if(grant.purpose!=='offer-letter-2-access'||grant.user!==actor.email||Number(grant.colid)!==Number(actor.colid)||!id(grant.passwordid))throw locked();
  if(!await Password.exists({_id:grant.passwordid,colid:actor.colid,active:'Yes',revision:grant.revision}))throw locked();
 }catch{throw locked();}
}
const attempts=new Map();
router.post('/unlock',handle(async(req,res)=>{
 const kind=req.body.page;if(!['templates','generate','settings'].includes(kind))throw fail('Select a protected page');await allowed(req,kind);
 const actor=req.offerActor,key=`${actor.colid}:${actor.email}:${req.ip}`,now=Date.now();
 for(const [k,v]of attempts)if(v.until<=now)attempts.delete(k);
 if(attempts.get(key)?.count>=10)throw Object.assign(Error('Too many incorrect passwords. Try again in 15 minutes.'),{status:429});
 if(kind==='settings'){
  if(!require('../services/allRoleLogin').validPassword(req.body.password)){
   const record=attempts.get(key)||{count:0,until:now+15*60000};record.count++;attempts.set(key,record);throw fail('Incorrect settings protection password');
  }
  attempts.delete(key);
  return res.json({token:jwt.sign({purpose:'access-password-settings',user:actor.email,colid:actor.colid},process.env.JWT_SECRET,{expiresIn:'15m'}),expiresIn:900});
 }
 const config=await Password.findOne({colid:actor.colid,active:'Yes'}).select('+passwordhash +salt').lean();
 if(!config)throw fail('No active Access password is configured. Ask an administrator to configure Settings > Access password.');
 const supplied=text(req.body.password);if(!supplied||supplied.length>256)throw fail('Enter the access password');
 const hash=await scrypt(supplied,config.salt,64),expected=Buffer.from(config.passwordhash,'hex');
 if(hash.length!==expected.length||!crypto.timingSafeEqual(hash,expected)){const record=attempts.get(key)||{count:0,until:now+15*60000};record.count++;attempts.set(key,record);throw fail('Incorrect access password');}
 attempts.delete(key);const token=jwt.sign({purpose:'offer-letter-2-access',user:actor.email,colid:actor.colid,passwordid:String(config._id),revision:config.revision},process.env.JWT_SECRET,{expiresIn:'15m'});
 res.json({token,expiresIn:900});
}));
router.get('/passwords',handle(async(req,res)=>{await protect(req,'settings');res.json({rows:await Password.find({colid:req.offerActor.colid}).select('active revision createdAt updatedAt user').sort({updatedAt:-1}).lean()});}));
router.post('/passwords/save',handle(async(req,res)=>{
 await protect(req,'settings');const b=req.body,colid=req.offerActor.colid,active=b.active||'Yes';if(!['Yes','No'].includes(active)||b.id&&!id(b.id))throw fail('Select valid password settings');
 const update={active,user:req.offerActor.email};
 if(text(b.password)){if(text(b.password).length<6||text(b.password).length>256)throw fail('Use an access password of 6 to 256 characters');update.salt=crypto.randomBytes(24).toString('hex');update.passwordhash=(await scrypt(text(b.password),update.salt,64)).toString('hex');}
 if(!b.id&&!update.passwordhash)throw fail('Enter a password');
 await ensurePasswordIndex();
 if(b.id){if(!await Password.findOneAndUpdate({_id:b.id,colid},{$set:update,$inc:{revision:1}},{runValidators:true}))throw fail('Password configuration not found');}
 else await Password.create({...update,colid});res.json({message:'Access password saved'});
}));
function selectedIds(body){if(!Array.isArray(body.ids)||!body.ids.length||body.ids.length>1000||body.ids.some(value=>!id(value)))throw fail('Select valid records');return [...new Set(body.ids)];}
router.post('/passwords/delete',handle(async(req,res)=>{await protect(req,'settings');const result=await Password.deleteMany({colid:req.offerActor.colid,_id:{$in:selectedIds(req.body)}});res.json({deleted:result.deletedCount});}));
const seeds=new Map();
async function seed(colid){
 if(seeds.has(colid))return seeds.get(colid);
 const pending=(async()=>{if(await Seed.exists({colid,version:'provided-v1'}))return;const operations=presets.map(row=>({updateOne:{filter:{colid,templateid:row.templateid},update:{$setOnInsert:{...row,colid}},upsert:true}}));try{await Template.bulkWrite(operations,{ordered:false});}catch(e){if(e.writeErrors?.every(row=>row.code===11000))await Template.bulkWrite(operations,{ordered:false});else throw e;}try{await Seed.updateOne({colid},{$set:{version:'provided-v1'}},{upsert:true});}catch(e){if(e.code===11000)await Seed.updateOne({colid},{$set:{version:'provided-v1'}});else throw e;}})();
 seeds.set(colid,pending);try{await pending;}finally{seeds.delete(colid);}
}
router.get('/templates',handle(async(req,res)=>{await protect(req,'templates');await seed(req.offerActor.colid);res.json({rows:await Template.find({colid:req.offerActor.colid}).sort({templatename:1}).lean()});}));
router.post('/templates/save',handle(async(req,res)=>{
 await protect(req,'templates');const b=req.body,colid=req.offerActor.colid;
 if(b.id&&!id(b.id))throw fail('Invalid template');
 const value={templateid:text(b.templateid),templatename:text(b.templatename),jobrole:text(b.jobrole),description:text(b.description),htmlcontent:sanitize(b.htmlcontent),status:b.status||'Active',user:req.offerActor.email};
 if(!/^[a-zA-Z0-9_-]{1,100}$/.test(value.templateid)||!value.templatename||!value.htmlcontent||value.htmlcontent.length>200000||!['Active','Inactive'].includes(value.status))throw fail('Enter a valid template ID, name, content and status');
 if(b.id){if(!await Template.findOneAndUpdate({_id:b.id,colid},{$set:value},{runValidators:true}))throw fail('Template not found');}else await Template.create({...value,colid});res.json({message:'Template saved'});
}));
router.post('/templates/delete',handle(async(req,res)=>{await protect(req,'templates');const result=await Template.deleteMany({colid:req.offerActor.colid,_id:{$in:selectedIds(req.body)}});res.json({deleted:result.deletedCount});}));
const finalQuery=(colid,jobid)=>({colid,jobid,$or:[{approvalstatus:/^approved$/i},{status:/^(approved|confirmed|selected|final approved)$/i}]});
router.get('/options',handle(async(req,res)=>{
 await protect(req,'generate');const colid=req.offerActor.colid;await seed(colid);
 const [jobs,templates,structures]=await Promise.all([Job.find({colid}).select('jobid title department').sort({title:1}).lean(),Template.find({colid,status:'Active'}).select('templateid templatename jobrole').sort({templatename:1}).lean(),Structure.find({colid,status1:{$nin:['Inactive','Disabled']}}).select('struture designation level').sort({struture:1}).lean()]);res.json({jobs,templates,structures,modes});
}));
router.get('/candidates',handle(async(req,res)=>{await protect(req,'generate');if(!text(req.query.jobid))return res.json({rows:[]});res.json({rows:await Candidate.find(finalQuery(req.offerActor.colid,text(req.query.jobid))).select('applicantname email phone applicationno jobid status approvalstatus').sort({applicantname:1}).lean()});}));
function date(value,label,required=false){if(!value&&!required)return '';if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)throw fail(`Enter a valid ${label}`);return new Date(value).toLocaleDateString('en-GB',{timeZone:'Asia/Kolkata'});}
router.post('/generate',handle(async(req,res)=>{
 await protect(req,'generate');const b=req.body,colid=req.offerActor.colid;
 if(!id(b.applicationid)||!id(b.templateid)||!modes.includes(b.salarymode))throw fail('Select candidate, template and salary option');
 const [candidate,template,job,institution]=await Promise.all([Candidate.findOne({...finalQuery(colid,text(b.jobid)),_id:b.applicationid}).select('applicantname email phone applicationno jobid customfields').lean(),Template.findOne({colid,_id:b.templateid,status:'Active'}).lean(),Job.findOne({colid,jobid:text(b.jobid)}).select('title department').lean(),Institution.findOne({colid}).lean()]);
 if(!candidate||!template||!job)throw fail('Select an approved candidate, job and active template from this institution');
 if(!institution?.institutionname||!institution?.address)throw fail('Configure institution name and address in Institution details');
 const values={name:candidate.applicantname,email:candidate.email,phone:candidate.phone,institutionname:institution.institutionname,institutionaddress:institution.address,institutionlogo:/^https?:\/\//i.test(institution.logolink||'')?institution.logolink:'',offerid:`OFFER-${candidate.applicationno||candidate._id}`,today:new Date().toLocaleDateString('en-GB',{timeZone:'Asia/Kolkata'}),letterdate:date(b.letterdate,'letter date',true),joiningdate:date(b.joiningdate,'joining date',true),contractenddate:date(b.contractenddate,'contract end date'),bondenddate:date(b.bondenddate,'bond end date'),designation:text(b.designation)||job.title,department:text(b.department)||job.department||'',candidateaddress:text(b.candidateaddress)||String(candidate.customfields?.address||candidate.customfields?.presentaddress||''),signatoryname:text(b.signatoryname),signatorydesignation:text(b.signatorydesignation),jurisdiction:text(b.jurisdiction),place:text(b.place)||text(b.jurisdiction),jobtitle:job.title,jobid:candidate.jobid,salarymode:b.salarymode,ctc:b.ctc};
 for(const field of ['contractenddate','bondenddate'])if(b[field]&&b[field]<b.joiningdate)throw fail('Contract/bond end date cannot be before the joining date');
 let summary;
 if(b.salarymode==='Include salary details'){
  if(!id(b.structureid)||!await Structure.exists({colid,_id:b.structureid,status1:{$nin:['Inactive','Disabled']}}))throw fail('Select an active salary template');
  summary=salarySummary(await Component.find({colid,stuctureid:b.structureid,status1:{$nin:['Inactive','Disabled']}}).select('component amount type').lean());
 }
 const result=render(template.htmlcontent,values,summary);
 res.json({...result,styles,candidate:{name:candidate.applicantname,email:candidate.email},template:template.templatename});
}));
module.exports=router;
