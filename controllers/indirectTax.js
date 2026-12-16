const router=require('express').Router(),jwt=require('jsonwebtoken'),mongoose=require('mongoose');
const Record=require('../Models/indirecttaxds'),contract=require('../services/indirectTaxContract'),math=require('../services/indirectTaxMath');
const extras={costcategories:'costcategory',parties:'customer',taxes:'taxmaster',budgets:'budgethead'};
let ready;
const conflict=()=>Error('Record already exists or changed. Reload before editing.');
const dataset=(area,view)=>area==='gst'&&view.startsWith('setup-')&&contract.setup.includes(view.slice(6))?view.slice(6):area==='additional'?extras[view]:null;
const title=(area,view)=>area==='gst'?(contract.reports[view]||contract.datasets[dataset(area,view)]?.title):contract.additional[view];
async function guard(req,res,next){
 try{
  const token=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);
  if(token.purpose||typeof token.user!=='string')return res.sendStatus(401);
  const login=await require('../services/linkedInstitutionSession').actor(token);if(!login)return res.sendStatus(401);
  const user=await require('../Models/user').findOne({_id:login._id,colid:login.authenticationcolid||login.colid}).select('name email role status isdisabled').lean();
  if(!user||/^Student$/i.test(user.role)||user.status===0||/^yes$/i.test(user.isdisabled||''))return res.sendStatus(403);
  const {area,view}=req.params;if(!['gst','additional'].includes(area)||!title(area,view))return res.status(404).json({message:'Unknown report'});
  const path=(area==='gst'?'/gst/':'/additional-reports/')+view,actor={...user,colid:login.colid};
  if(!/^Sysadmin$/i.test(user.role)){
   const excluded=await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:path});
   if(excluded||!/^All$/i.test(user.role)&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,path))return res.sendStatus(403);
  }
  req.actor=actor;res.set('Cache-Control','no-store');next();
 }catch{res.status(401).json({message:'Please log in again'});}
}
router.use('/:area/:view',guard);
const handle=fn=>async(req,res)=>{try{await fn(req,res);}catch(err){res.status(err.code===11000?409:400).json({message:err.code===11000?'Duplicate record. Reload before editing.':/Transaction numbers|replica set|mongos/i.test(err.message)?'GST changes require transaction-capable MongoDB. No data was saved.':err.message});}};
const flat=row=>({...row.data,...(row.data.period?{financialyear:math.financialYear(row.data.period)}:{}),_id:String(row._id),recordid:String(row._id),kind:row.kind,revision:row.revision,source:'GST workspace'});
router.get('/:area/:view/meta',handle(async(req,res)=>{
 const kind=dataset(req.params.area,req.params.view),colid=req.actor.colid;
 const [registrations,institution]=await Promise.all([Record.find({colid,kind:'registration',void:false}).select('data').lean(),require('../Models/insdetails').findOne({colid}).lean()]);
 const suggestions=kind==='registration'?{institution:await require('../Models/academicmasterinstitutionds').distinct('institution',{colid}),accounts:await require('../Models/accountds').distinct('account',{colid})}:{};
 const fields=kind?contract.datasets[kind].fields.map(f=>{const options=f.key==='institution'?suggestions.institution:f.key.endsWith('account')?suggestions.accounts:null;return options?.length?{...f,type:'select',options:f.required?options:['',...options]}:f;}):[];
 res.json({title:title(req.params.area,req.params.view),kind,fields,registrations:registrations.map(r=>r.data),institution:institution||{},guidance:{matching:'Invoice reconciliations compare registration, period, party GSTIN, document number, date and document type. Cross-period records remain separate for timing review. Line values are aggregated. Tolerance is INR 1 per tax head and taxable value; this is a comparison setting, not a statutory tolerance.',eligibility:'Eligibility is explicitly reviewed. RCM credit is excluded until tax is marked discharged. GSTR-2B availability does not automatically grant eligibility. Credit notes carry negative book values. Per-document ITC net credit includes all recorded adjustments; period denotes the original book period. GSTR-3B compares gross ITC, reversal and reclaim in separate sections.',sources:'GST reports use the dedicated GST workspace, not inferred splits of legacy invoices. Statement imports use the downloadable normalized Excel template, not native GST portal JSON. No return is filed or journal entry posted. Blank date filters retain undated master records; date ranges use the document/payment date or, for period summaries, the tax month. Filed book periods cannot be modified; use correcting documents in an open period.',gl:'GL comparison uses period liability movement, not closing balances: outward non-RCM tax plus purchase RCM tax minus recorded discharges, compared with mapped account credits less debits in mjournal2 for the institution. Opening balances are excluded. Cash deposits are not liability discharges.',annual:'Annual data is a books-based working paper with supporting adjustment, challan and filing records. It is not a certified GSTR-9/9C return.',masters:'Additional Reports are read-only views of named existing masters; source tags distinguish records. Employee report lists non-student User records; use role and designation filters. Financial and employee passwords are never returned.'}});
}));
function filterRows(rows,input={}){
 const filters=input.filters||[];if(!Array.isArray(filters)||filters.length>30)throw Error('Use at most 30 filters');
 if(input.from)math.date(input.from);if(input.to)math.date(input.to);if(input.from&&input.to&&input.from>input.to)throw Error('Date range is reversed');
 return rows.filter(row=>{
  const day=String(row.docdate||row.date||row.fileddate||''),period=String(row.period||'');
  const dateMatches=day?(!input.from||day>=input.from)&&(!input.to||day<=input.to):period?(!input.from||period>=input.from.slice(0,7))&&(!input.to||period<=input.to.slice(0,7)):!input.from&&!input.to;
  return dateMatches&&filters.every(f=>{if(!/^[a-zA-Z][a-zA-Z0-9]*$/.test(f.field)||!Array.isArray(f.values))throw Error('Invalid filter');return !f.values.length||f.values.map(String).includes(String(row[f.field]??''));});
 });
}
router.post('/:area/:view/search',handle(async(req,res)=>{
 const {area,view}=req.params,colid=req.actor.colid,kind=dataset(area,view);let rows=[],supporting=[];
 if(area==='additional'){
  const records=await Record.find({colid,void:false,kind:{$in:['customer','taxmaster','costcategory','budgethead']}}).select('kind data revision void').lean();
  rows=await require('../services/additionalMasterReports').report(view,colid,k=>records.filter(r=>r.kind===k).map(r=>({...flat(r),recordtype:contract.datasets[k].title})));
 }else if(kind)rows=(await Record.find({colid,kind,void:false}).select('kind data revision void').sort({updatedAt:-1}).lean()).map(flat);
 else{
  const records=await Record.find({colid,void:false}).select('kind data revision void').lean();let journals=[];
  if(view==='gl')journals=await require('../Models/mjournal2').find({colid,activitydate:{$ne:null}}).select('account institution activitydate debit credit amount transactionref year').lean();
  ({rows,supporting}=require('../services/indirectTaxReports').report(view,records,journals));
 }
 const options={};rows.forEach(row=>Object.entries(row).forEach(([key,value])=>{if(!key.startsWith('_')&&!['revision','records','documentlink'].includes(key)&&['string','number'].includes(typeof value)){if(!options[key])options[key]=new Set();if(String(value)!=='')options[key].add(String(value));}}));
 res.json({rows:filterRows(rows,req.body),supporting:filterRows(supporting,req.body),options:Object.fromEntries(Object.entries(options).map(([key,values])=>[key,[...values].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))]))});
}));
async function save(kind,input,actor,id,revision,skipExisting=false){
 if(!ready)ready=Record.init().catch(error=>{ready=null;throw error;});await ready;
 const data=math.normalize(kind,input),key=math.key(kind,data),session=await mongoose.startSession();let result;
 try{await session.withTransaction(async()=>{
  const old=id?await Record.findOne({_id:id,colid:actor.colid,kind}).session(session).lean():null;
  if(id&&(!old||old.revision!==revision))throw conflict();
  if(kind==='filing'&&old?.data.status==='Filed')throw Error('A filed return acknowledgement is locked. Use a new period for amendments.');
  const same=await Record.findOne({colid:actor.colid,kind,key}).session(session).lean();
  if(same&&String(same._id)!==String(id)){if(skipExisting){result={skipped:true};return;}throw conflict();}
  if(old&&old.key!==key)throw Error('Identity fields cannot be changed. Create a correcting document / new record.');
  if(data.gstin&&kind!=='registration'){
   const registration=await Record.findOneAndUpdate({colid:actor.colid,kind:'registration','data.gstin':data.gstin,'data.active':'Yes'},{$inc:{lockversion:1}},{session,new:true});
   if(!registration)throw Error('Create an active GST registration first');
   if(data.institution&&data.institution!==registration.data.institution)throw Error('Institution must match the selected GST registration');
   data.institution=registration.data.institution;
   if(['books','adjustment'].includes(kind)&&await Record.exists({colid:actor.colid,kind:'filing','data.gstin':data.gstin,'data.period':{$in:[...new Set([data.period,old?.data.period].filter(Boolean))]},'data.status':'Filed',...((kind==='books'&&data.direction==='Sales')?{'data.returntype':{$in:['GSTR-1','GSTR-3B']}}:{'data.returntype':'GSTR-3B'})}).session(session))throw Error('This tax period is filed. Use an amendment in an open period.');
   if(kind==='books'&&old&&await Record.exists({colid:actor.colid,kind:'adjustment','data.bookid':String(old._id)}).session(session))throw Error('A purchase with ITC adjustments cannot be edited. Use a correcting document.');
  }
  if(kind==='registration'){
   await Record.findOneAndUpdate({colid:actor.colid,kind:'lock',key:'registration-mappings'},{$inc:{lockversion:1},$setOnInsert:{data:{}}},{session,upsert:true,new:true});
   if(old&&old.data.institution!==data.institution&&await Record.exists({colid:actor.colid,kind:{$nin:['registration','lock']},'data.gstin':data.gstin}).session(session))throw Error('A referenced GST registration cannot be moved to another institution');
   if(!await require('../Models/academicmasterinstitutionds').exists({colid:actor.colid,institution:data.institution}).session(session))throw Error('Select an institution from Institution master');
   const mapped=math.heads.map(h=>data[h+'account']).filter(Boolean);if(new Set(mapped).size!==mapped.length)throw Error('Each tax head needs a distinct liability account');
   for(const account of mapped)if(!await require('../Models/accountds').exists({colid:actor.colid,account}).session(session))throw Error('GL account not found in Chart of Accounts: '+account);
   const others=await Record.find({colid:actor.colid,kind:'registration','data.institution':data.institution,_id:{$ne:old?._id||new mongoose.Types.ObjectId()}}).session(session).lean();
   if(others.some(r=>math.heads.some(h=>mapped.includes(r.data[h+'account']))))throw Error('Liability accounts cannot be shared by registrations of the same institution');
  }
  if(kind==='adjustment'){
   if(!mongoose.isValidObjectId(data.bookid))throw Error('Select a valid purchase book record ID');
   const source=await Record.findOne({_id:data.bookid,colid:actor.colid,kind:'books','data.gstin':data.gstin,'data.direction':'Purchase','data.doctype':{$ne:'Credit note'}}).session(session).lean();
   if(!source||source.data.itc!=='Eligible'||source.data.rcm==='Yes'&&source.data.rcmpaid!=='Yes')throw Error('Adjustment requires an eligible purchase with RCM discharged when applicable');
   if(data.period<source.data.period)throw Error('Adjustment period cannot precede the purchase book period');
   const adjustments=await Record.find({colid:actor.colid,kind:'adjustment','data.bookid':data.bookid}).session(session).lean();
   const all=[...adjustments.filter(r=>String(r._id)!==String(id)).map(r=>r.data),data];
   math.validateAdjustments(source.data,all);
   if(!math.tax(data))throw Error('Enter a positive adjustment amount');
  }
  const event={actor:actor.email,action:old?'Updated':'Created',date:new Date(),before:old?.data,after:data};
  if(old){const changed=await Record.findOneAndUpdate({_id:old._id,colid:actor.colid,revision},{$set:{data,user:actor.email},$inc:{revision:1},$push:{history:event}},{session,new:true});if(!changed)throw conflict();result={row:flat(changed.toObject())};}
  else{const [created]=await Record.create([{colid:actor.colid,kind,key,data,user:actor.email,history:[event]}],{session});result={row:flat(created.toObject())};}
 });return result;}finally{await session.endSession();}
}
router.post('/:area/:view/save',handle(async(req,res)=>{
 const kind=dataset(req.params.area,req.params.view);if(!kind)throw Error('This report is read-only');
 if(req.body.id&&!mongoose.isValidObjectId(req.body.id))throw Error('Invalid record');
 res.json({...await save(kind,req.body.data,req.actor,req.body.id,req.body.revision),message:'Record saved'});
}));
router.post('/:area/:view/import',handle(async(req,res)=>{
 const kind=dataset(req.params.area,req.params.view);if(!kind||!Array.isArray(req.body.rows)||!req.body.rows.length||req.body.rows.length>100)throw Error('Import 1 to 100 rows per batch');
 const result={saved:0,skipped:0,errors:[]};
 for(let index=0;index<req.body.rows.length;index++)try{const value=await save(kind,req.body.rows[index],req.actor,null,null,true);if(value.skipped)result.skipped++;else result.saved++;}catch(err){result.errors.push({row:index+1,message:err.code===11000?'Duplicate record':err.message});}
 res.json(result);
}));
router.get('/:area/:view/history/:id',handle(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))throw Error('Invalid record');
 const kind=dataset(req.params.area,req.params.view);if(!kind)throw Error('Open the entry workspace to view record audit history');
 const row=await Record.findOne({_id:req.params.id,colid:req.actor.colid,kind}).select('history').lean();if(!row)throw Error('Record not found');res.json({history:row.history});
}));
module.exports=router;
