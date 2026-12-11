const router = require('express').Router();
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { Master, Semester } = require('../Models/feeconfigurationnewds');
const Program = require('../Models/mprograms');
const Institution = require('../Models/academicmasterinstitutionds');
const Fees = require('../Models/fees');
const SemesterMaster = require('../Models/semestermasterds');
const { fail, modes, sortSemesters, rowKey, expand } = require('../services/feeConfigurationNew');
const paths = ['categories','items','quotas','semesters','wizard'].map(kind => `/fee-configuration-new-${kind}`);
let feeIndex;
async function ensureFeeIndex() {
  if(!feeIndex)feeIndex=Fees.collection.createIndex({feeconfignewkey:1},{unique:true,sparse:true}).catch(error=>{feeIndex=null;throw error;});
  await feeIndex;
}
const text = value => typeof value === 'string' ? value.trim() : '';
const run = fn => async (req,res,next) => { try { await fn(req,res,next); } catch (e) { res.status(e.status || (e.code === 11000 ? 409 : 500)).json({ message: e.code === 11000 ? 'This entry already exists' : e.message }); } };
router.use(run(async(req,res,next) => {
  let actor;
  try {
    const identity = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);
    if (identity.purpose) throw Error();
    actor = await require('../services/linkedInstitutionSession').actor(identity);
    if (!actor || !Number(actor.colid)) throw Error();
  } catch { return res.status(401).json({ message: 'Please log in again' }); }
  req.feeActor = actor;
  req.feeAccess = async path => {
    if (/^sysadmin$/i.test(actor.role)) return true;
    const excluded = await require('../Models/userPageExclusion').findOne({colid:actor.colid,userid:actor._id,role:actor.role}).lean();
    if (excluded?.denied?.includes(path)) return false;
    return /^all$/i.test(actor.role) || !!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'}) || await require('../services/additionalAccess').hasPage(actor,path);
  };
  next();
}));
async function allow(req, kind) {
  if (!['categories','items','quotas','semesters','wizard'].includes(kind)) throw fail('Invalid master');
  if (!await req.feeAccess(`/fee-configuration-new-${kind}`)) throw Object.assign(Error('Page access is required'),{status:403});
}
const validId = value => typeof value === 'string' && mongoose.isValidObjectId(value);
function ids(values) {
  if (!Array.isArray(values) || !values.length || values.length > 10000 || values.some(value => !validId(value))) throw fail('Select valid records');
  return [...new Set(values)];
}
router.get('/options',run(async(req,res) => {
  if (!(await Promise.all(paths.map(path => req.feeAccess(path)))).some(Boolean)) return res.status(403).json({message:'Page access is required'});
  const colid = req.feeActor.colid;
  const [institutions,programs,masters,semesters,semesterOptions] = await Promise.all([
    Institution.find({colid}).select('institution').sort({institution:1}).lean(),
    Program.find({colid}).select('year institution program programcode').sort({program:1,programcode:1}).lean(),
    Master.find({colid,active:'Yes'}).sort({name:1}).lean(),
    Semester.find({colid}).lean(), SemesterMaster.find({colid,status:{$ne:'Inactive'}}).select('semester').lean()
  ]);
  res.json({institutions:institutions.map(row=>row.institution),programs,years:[...new Set(programs.map(row=>row.year).filter(Boolean))].sort(),masters,semesters,semesterOptions:sortSemesters(semesterOptions.map(row=>row.semester)),modes});
}));
router.get('/masters/:kind',run(async(req,res) => {
  await allow(req,req.params.kind);
  const colid = req.feeActor.colid, kind = req.params.kind;
  const filter = {colid,...(kind==='semesters'?{}:{kind})};
  const fields = kind==='semesters'?['academicyear','institution','program','programcode','semester']:['name','description','active'];
  for(const field of fields) if(text(req.query[field])) filter[field] = {$regex:text(req.query[field]).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),$options:'i'};
  const Model = kind==='semesters'?Semester:Master;
  res.json({rows:await Model.find(filter).sort(kind==='semesters'?{academicyear:1,program:1,semester:1}:{name:1}).lean()});
}));
router.post('/masters/:kind/save',run(async(req,res) => {
  const kind=req.params.kind; await allow(req,kind);
  const colid=req.feeActor.colid, b=req.body;
  if(b.id&&!validId(b.id))throw fail('Invalid record');
  if(kind==='semesters'){
    const programids=ids(b.programids),year=text(b.academicyear);
    const semesters=Array.isArray(b.semesters)?sortSemesters(b.semesters.map(text).filter(Boolean)):[];
    if(!year||!semesters.length||semesters.length>100||semesters.some(s=>s.length>40))throw fail('Select academic year, programs and semesters');
    if(b.id&&(programids.length!==1||semesters.length!==1))throw fail('Edit one program and semester at a time');
    const programs=await Program.find({colid,year,_id:{$in:programids}}).lean();
    if(programs.length!==programids.length)throw fail('Select programs from Program master for this academic year');
    const rows=programs.flatMap(p=>semesters.map(semester=>({colid,academicyear:year,programid:p._id,program:p.program,programcode:p.programcode,institution:p.institution||'',semester,user:req.feeActor.email})));
    if(b.id){const row=await Semester.findOneAndUpdate({colid,_id:b.id},{$set:rows[0]},{new:true,runValidators:true});if(!row)throw fail('Record not found');}
    else await Semester.bulkWrite(rows.map(row=>({updateOne:{filter:{colid,academicyear:year,programid:row.programid,semester:row.semester},update:{$set:row},upsert:true}})));
    return res.json({saved:rows.length});
  }
  const name=text(b.name),description=text(b.description),active=b.active||'Yes';
  if(!name||name.length>200||description.length>20000||!['Yes','No'].includes(active))throw fail('Enter a name and valid active status');
  const values={colid,kind,name,key:name.toLocaleLowerCase('en'),description,active,user:req.feeActor.email};
  if(b.id){const row=await Master.findOneAndUpdate({colid,kind,_id:b.id},{$set:values},{new:true,runValidators:true});if(!row)throw fail('Record not found');res.json({row});}
  else res.json({row:await Master.create(values)});
}));
router.post('/masters/:kind/delete',run(async(req,res) => {
  const kind=req.params.kind;await allow(req,kind);
  const Model=kind==='semesters'?Semester:Master;
  const result=await Model.deleteMany({colid:req.feeActor.colid,...(kind==='semesters'?{}:{kind}),_id:{$in:ids(req.body.ids)}});
  res.json({deleted:result.deletedCount});
}));
async function combinations(req) {
  const b=req.body,colid=req.feeActor.colid,year=text(b.academicyear),institution=text(b.institution);
  if(!year||!institution)throw fail('Select academic year and institution');
  const selected={programids:ids(b.programids),quotaids:ids(b.quotaids),categoryids:ids(b.categoryids),itemids:ids(b.itemids)};
  const size=Object.values(selected).reduce((n,list)=>n*list.length,1);
  if(size>10000)throw fail('Select fewer combinations (maximum 10,000 grid rows)');
  const [institute,programs,masters,semesterRows]=await Promise.all([
    Institution.exists({colid,institution}),Program.find({colid,year,institution,_id:{$in:selected.programids}}).lean(),
    Master.find({colid,active:'Yes',_id:{$in:[...selected.quotaids,...selected.categoryids,...selected.itemids]}}).lean(),
    Semester.find({colid,academicyear:year,programid:{$in:selected.programids}}).lean()
  ]);
  if(!institute||programs.length!==selected.programids.length)throw fail('Select matching institution and programs from the masters');
  if(programs.some(row=>!text(row.program)||!text(row.programcode)))throw fail('Selected programs must have names and program codes in Program master');
  const master=(kind,values)=>{const result=values.map(id=>masters.find(row=>String(row._id)===id&&row.kind===kind));if(result.some(row=>!row))throw fail('Select valid active master entries');return result;};
  const quotas=master('quotas',selected.quotaids),categories=master('categories',selected.categoryids),items=master('items',selected.itemids);
  const semesterIndex=new Map();
  for(const row of semesterRows){const id=String(row.programid);if(!semesterIndex.has(id))semesterIndex.set(id,[]);semesterIndex.get(id).push(row.semester);}
  for(const [id,values]of semesterIndex)semesterIndex.set(id,sortSemesters(values));
  const result=programs.flatMap(p=>quotas.flatMap(q=>categories.flatMap(c=>items.map(i=>({
    colid,academicyear:year,institution,programid:String(p._id),program:p.program,programcode:p.programcode,
    quotaid:String(q._id),quota:q.name,categoryid:String(c._id),feecategory:c.name,itemid:String(i._id),feeitem:i.name,
    availableSemesters:semesterIndex.get(String(p._id))||[]
  })))));
  if(result.some(row=>!row.availableSemesters.length))throw fail('Add programwise semesters for every selected program before generating fees');
  return result;
}
const feeTuple = row => JSON.stringify([row.program,row.programcode,row.quota,row.feecategory,row.feeeitem]);
function indexFees(rows,bySemester=false) {
  const index=new Map();
  for(const row of rows){const key=feeTuple(row)+(bySemester?JSON.stringify(row.semester):'');if(!index.has(key))index.set(key,[]);index.get(key).push(row);}
  return index;
}
router.post('/preview',run(async(req,res)=>{
  await allow(req,'wizard');const rows=await combinations(req);
  const existing=await Fees.find({colid:req.feeActor.colid,academicyear:rows[0].academicyear,programcode:{$in:[...new Set(rows.map(r=>r.programcode))]},quota:{$in:[...new Set(rows.map(r=>r.quota))]},feecategory:{$in:[...new Set(rows.map(r=>r.feecategory))]},feeeitem:{$in:[...new Set(rows.map(r=>r.feeitem))]},$or:[{institution:rows[0].institution},{institution:{$exists:false}},{institution:''}],gender:{$in:['All','',null]},category:{$in:['',null]}}).select('program programcode quota feecategory feeeitem semester amount institution').lean();
  const indexed=indexFees(existing);
  res.json({rows:rows.map(row=>{const matches=(indexed.get(feeTuple({...row,feeeitem:row.feeitem}))||[]).filter(r=>row.availableSemesters.includes(r.semester));const values=[...new Set(matches.map(r=>r.amount))];return {...row,id:rowKey(row),amount:values.length===1?values[0]:'',existing:matches.map(r=>({semester:r.semester,amount:r.amount})),mode:'All Semesters',semesters:[]};})});
}));
router.post('/save',run(async(req,res)=>{
  await allow(req,'wizard');const canonical=await combinations(req), b=req.body;
  if(!Array.isArray(b.rows)||b.rows.length!==canonical.length)throw fail('Regenerate the fee grid before saving');
  const edits=new Map(b.rows.map(row=>[row.id,row]));
  if(edits.size!==canonical.length)throw fail('Duplicate grid rows');
  const values=expand(canonical.map(row=>{const edit=edits.get(rowKey(row));if(!edit)throw fail('Grid selections have changed');return {...row,amount:edit.amount,mode:edit.mode,semesters:edit.semesters};}),req.feeActor);
  if(values.length>100000)throw fail('Select fewer fee/semester combinations');
  // Adopt an existing compatible row instead of inserting another copy. Hashes
  // protect repeat/concurrent submissions without indexing legacy duplicate data.
  const existing=await Fees.find({colid:req.feeActor.colid,academicyear:canonical[0].academicyear,programcode:{$in:[...new Set(values.map(r=>r.programcode))]},$or:[{institution:canonical[0].institution},{institution:{$exists:false}},{institution:''}],gender:{$in:['All','',null]},category:{$in:['',null]}}).select('program programcode quota feecategory feeeitem semester institution feeconfignewkey').lean();
  const indexed=indexFees(existing,true);
  const operations=values.map(row=>{const matches=indexed.get(feeTuple(row)+JSON.stringify(row.semester))||[];if(matches.length>1)throw fail(`Existing duplicate fee entries for ${row.programcode}, ${row.quota}, ${row.feecategory}, ${row.feeeitem}, semester ${row.semester}. Resolve duplicates before saving.`);const old=matches[0];return {updateOne:{filter:old?{colid:row.colid,_id:old._id}:{feeconfignewkey:row.feeconfignewkey,colid:row.colid},update:{$set:{institution:row.institution,amount:row.amount,feeconfignewkey:row.feeconfignewkey},$setOnInsert:Object.fromEntries(Object.entries(row).filter(([key])=>!['institution','amount','feeconfignewkey'].includes(key)))},upsert:!old}};});
  await ensureFeeIndex();
  for(let i=0;i<operations.length;i+=500){const batch=operations.slice(i,i+500);try{await Fees.bulkWrite(batch,{ordered:false});}catch(e){if(e.writeErrors?.length&&e.writeErrors.every(error=>error.code===11000))await Fees.bulkWrite(batch,{ordered:false});else throw e;}}
  res.json({saved:values.length});
}));
module.exports=router;
