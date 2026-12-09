const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../Models/user');
const Program = require('../Models/mprograms');
const Semester = require('../Models/semestermasterds');
const Fees = require('../Models/fees');
const router = express.Router();
const fields = ['academicyear','admissionyear','name','gender','phone','city','address','fathermobile','mothermobile','program','programcode','semester','feecategory','status'];
const text = value => String(value ?? '').trim();
const fail = message => Object.assign(new Error(message), {status:400});
const run = fn => async (req,res) => {try {await fn(req,res);} catch(e) {res.status(e.status || (e.code===11000 || e.name==='ValidationError'?400:500)).json({message:e.code===11000?'Duplicate login or registration number':e.message});}};
function scope(req) {
 const colid=Number(req.body?.colid ?? req.query.colid);
 if(!Number.isSafeInteger(colid)||colid<=0)throw fail('Valid colid is required');
 if(req.user?.colid && Number(req.user.colid)!==colid)throw fail('Institution mismatch');
 return {colid,role:'Student'};
}
const feeQuery = (colid,body) => ({colid,academicyear:text(body.academicyear),program:text(body.program),programcode:text(body.programcode),...(text(body.feecategory)?{feecategory:text(body.feecategory)}:{})});
router.get('/options',run(async(req,res)=>{
 const {colid}=scope(req);
 const [programs,semesters,feeYears]=await Promise.all([Program.find({colid}).select('year program programcode').lean(),Semester.find({colid,status:{$ne:'Inactive'}}).select('semester').lean(),Fees.distinct('academicyear',{colid})]);
 res.json({programs,semesters:semesters.map(r=>r.semester),years:[...new Set([...programs.map(r=>r.year),...feeYears].filter(Boolean))].sort()});
}));
router.get('/fees',run(async(req,res)=>{
 const {colid}=scope(req);
 if(!text(req.query.academicyear)||!text(req.query.programcode)||!text(req.query.program))return res.json({categories:[],summary:[]});
 const rows=await Fees.find(feeQuery(colid,req.query)).select('feecategory semester amount').lean();
 const summary={};
 if(text(req.query.feecategory))for(const r of rows)summary[r.semester||'Unspecified']=(summary[r.semester||'Unspecified']||0)+(Number(r.amount)||0);
 res.json({categories:[...new Set(rows.map(r=>r.feecategory).filter(Boolean))].sort(),summary:Object.entries(summary).map(([semester,amount])=>({semester,amount})).sort((a,b)=>a.semester.localeCompare(b.semester,undefined,{numeric:true}))});
}));
router.get('/',run(async(req,res)=>{
 const query=scope(req),filters=JSON.parse(req.query.filters||'[]');
 if(!Array.isArray(filters)||filters.length>30)throw fail('Invalid filters');
 for(const f of filters)if([...fields,'regno','email'].includes(f.field)&&text(f.value)){
  query[f.field]=f.field==='status'?Number(f.value):{$regex:text(f.value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),$options:'i'};
 }
 const page=Math.max(0,Number(req.query.page)||0),limit=Math.min(100,Math.max(1,Number(req.query.limit)||25));
 const [rows,total]=await Promise.all([User.find(query).select([...fields,'regno','email'].join(' ')).sort({name:1,_id:1}).skip(page*limit).limit(limit).lean(),User.countDocuments(query)]);
 res.json({rows,total});
}));
async function save(req,body) {
 const query=scope(req),values=Object.fromEntries(fields.map(f=>[f,f==='status'?Number(body[f]??1):text(body[f])]));
 if(!values.programcode && values.program && values.academicyear){
  const matches=await Program.find({colid:query.colid,year:values.academicyear,program:values.program}).select('programcode').lean();
  const codes=[...new Set(matches.map(p=>p.programcode).filter(Boolean))];
  if(codes.length===1)values.programcode=codes[0];
 }
 for(const f of ['academicyear','admissionyear','name','phone','program','programcode','semester','feecategory'])if(!values[f])throw fail(`${f} is required`);
 if(!['Male','Female','Not specified'].includes(values.gender))throw fail('Select a valid gender');
 if(![0,1].includes(values.status))throw fail('Status must be 1 or 0');
 const [program,semester,fee]=await Promise.all([Program.exists({colid:query.colid,year:values.academicyear,program:values.program,programcode:values.programcode}),Semester.exists({colid:query.colid,semester:values.semester,status:{$ne:'Inactive'}}),Fees.exists(feeQuery(query.colid,values))]);
 if(!program)throw fail('Program must match the academic year in Program master');
 if(!semester)throw fail('Semester is not available in Semester master');
 if(!fee)throw fail('Fee category is not configured for this academic year and program');
 if(body.id){
  if(!mongoose.isValidObjectId(body.id))throw fail('Invalid student ID');
  const updated=await User.findOneAndUpdate({...query,_id:body.id},{$set:values},{new:true,runValidators:true});
  if(!updated)throw fail('Student not found');return updated;
 }
 // Lock serial allocation per institution/year/program within this server process.
 const key=JSON.stringify([query.colid,values.academicyear,values.programcode]);
 const previous=locks.get(key)||Promise.resolve();let release;const pending=new Promise(resolve=>{release=resolve;});locks.set(key,pending);
 await previous;
 try {
  const count=await User.countDocuments({...query,academicyear:values.academicyear,programcode:values.programcode});
  const prefix=`${query.colid}-${values.academicyear}-${values.programcode}-`;let serial=count+1;
  while(await User.exists({...query,regno:prefix+serial}))serial++;
  const regno=prefix+serial,id=new mongoose.Types.ObjectId();
  return await User.create({...query,...values,_id:id,regno,email:`student.${id}@students.local`,password:crypto.randomBytes(9).toString('base64url'),section:'NA',department:'NA',user:text(req.body.user),addedby:text(req.body.user),lastlogin:new Date(Date.now()+365*86400000)});
 }finally{release();if(locks.get(key)===pending)locks.delete(key);}
}
const locks=new Map();
router.post('/save',run(async(req,res)=>res.json({row:await save(req,req.body)})));
router.post('/bulk',run(async(req,res)=>{
 scope(req);if(!Array.isArray(req.body.rows)||req.body.rows.length>100)throw fail('Upload batches of up to 100 rows');
 let saved=0;const errors=[];
 for(const [i,row] of req.body.rows.entries())try {await save(req,{...row,id:undefined});saved++;}catch(e){errors.push({row:i+1,message:e.message});}
 res.json({saved,errors});
}));
router.post('/delete',run(async(req,res)=>{
 const query=scope(req);
 if(req.body.password!=='Pablo1803')throw fail('Invalid deletion password');
 if(!Array.isArray(req.body.ids)||!req.body.ids.length||!req.body.ids.every(id=>mongoose.isValidObjectId(id)))throw fail('Select valid students');
 const result=await User.deleteMany({...query,_id:{$in:req.body.ids}});res.json({deleted:result.deletedCount});
}));
module.exports=router;
