const router = require('express').Router();
const mongoose = require('mongoose');
const User = require('../Models/user');
const Program = require('../Models/mprograms');
const { Lead, masterModels } = require('../Models/crm2ds');
const { Assignment } = require('../Models/crm2programds');
const { applyFilters } = require('../utils/crm2LeadFilters');
const { loadOverview } = require('../services/crm2DashboardOverview');
const { monthlyComparison, monthlyDetails } = require('../services/crm2MonthlyComparison');
const Application = require('../Models/admissionapplicationdynamic');
const Form = require('../Models/admissiondynamicform');
const { applicationBreakdown, applicationBreakdownDetails } = require('../services/crm2ApplicationBreakdown');
const leadScope = (colid, year, assignments) => ({ colid, $or: [{ academicyear: year }, { 'programsinterested.academicyear': year }, { _id: { $in: assignments.map(row => row.leadid) } }] });
async function detailsScope(req) {
  const year = String(req.query.academicyear || '').trim();
  if (!year) throw Error('Select academic year');
  const assignments = await Assignment.find({ colid: req.colid, academicyear: year }).select('leadid').lean();
  return leadScope(req.colid, year, assignments);
}
const schema = new mongoose.Schema({ colid: { type:Number,required:true }, academicyear: { type:String,required:true }, program:String, programcode: {type:String,required:true}, capacity:{type:Number,min:0,required:true} },{timestamps:true});
schema.index({colid:1,academicyear:1,programcode:1},{unique:true});
const Capacity = mongoose.models.crm2seatcapacity || mongoose.model('crm2seatcapacity',schema);
const wrap = fn => async(req,res)=>{try{const token=String(req.get('authorization')||req.body?.token||req.query.token||'').replace(/^Bearer\s+/i,'');const identity=require('jsonwebtoken').verify(token,process.env.JWT_SECRET);req.colid=Number(identity.colid);const user=await User.findOne({colid:req.colid,email:String(identity.user||identity.email).toLowerCase(),role:{$not:/^(Student|Agent|Publisher)$/i}}).select('_id').lean();if(!user)throw Error('Authorized staff login required');await fn(req,res);}catch(e){res.status(400).json({message:e.code===11000?'Capacity already exists for this program and year':e.message});}};
router.get('/options',wrap(async(req,res)=>{const years=await Program.distinct('year',{colid:req.colid});const programs=await Program.find({colid:req.colid,...(req.query.academicyear?{year:req.query.academicyear}:{})}).select('program programcode year').sort({program:1}).lean();res.json({years:years.filter(Boolean).sort().reverse(),programs});}));
router.get('/capacities',wrap(async(req,res)=>res.json({data:await Capacity.find({colid:req.colid,...(req.query.academicyear?{academicyear:req.query.academicyear}:{})}).sort({program:1}).lean()})));
router.post('/capacities/save',wrap(async(req,res)=>{
  const rows=req.body.rows;if(!Array.isArray(rows)||!rows.length)throw Error('Select programs and capacity');
  const operations=[];for(const row of rows){if(!row.academicyear||!String(row.capacity).trim()||!Number.isInteger(Number(row.capacity))||Number(row.capacity)<0)throw Error('Enter academic year and non-negative whole-number capacity');const program=await Program.findOne({colid:req.colid,year:row.academicyear,programcode:String(row.programcode)}).lean();if(!program)throw Error('Program not found in selected year');operations.push({updateOne:{filter:{colid:req.colid,academicyear:row.academicyear,programcode:program.programcode},update:{$set:{program:program.program,capacity:Number(row.capacity)}},upsert:true}});}await Capacity.bulkWrite(operations);res.json({success:true});
}));
router.post('/capacities/delete',wrap(async(req,res)=>{const ids=req.body.ids;if(!Array.isArray(ids)||ids.some(id=>!mongoose.isValidObjectId(id)))throw Error('Select valid records');await Capacity.deleteMany({colid:req.colid,_id:{$in:ids}});res.json({success:true});}));
router.get('/lead-details', wrap(async (req, res) => {
  const query = applyFilters(await detailsScope(req), { ...req.query, dateField: 'dateadded' });
  res.json({ ids: await Lead.distinct('_id', query) });
}));
router.get('/monthly-comparison', wrap(async (req, res) => {
  const leadQuery = await detailsScope(req);
  res.json(await monthlyComparison({ Lead, Application, leadQuery, colid: req.colid, year: String(req.query.academicyear).trim(), from: req.query.from, to: req.query.to }));
}));
router.get('/monthly-comparison/details', wrap(async (req, res) => {
  const leadQuery = await detailsScope(req);
  res.json(await monthlyDetails({ Lead, Application, leadQuery, colid: req.colid, year: String(req.query.academicyear).trim(), from: req.query.from, to: req.query.to, month: req.query.month, kind: req.query.kind }));
}));
for (const [path, handler] of [['/application-breakdown', applicationBreakdown], ['/application-breakdown/details', applicationBreakdownDetails]]) {
  router.get(path, wrap(async (req, res) => {
    const year = String(req.query.academicyear || '').trim();
    if (!year) throw Error('Select academic year');
    res.json(await handler({ Lead, Application, Form, Program, User, Agent: masterModels.agent, Publisher: masterModels.publisher, Source: masterModels.source, UtmSource: masterModels.utmsource, colid: req.colid, year, from: req.query.from, to: req.query.to, dimension: req.query.dimension, group: req.query.group, metric: req.query.metric }));
  }));
}
router.get('/filter-options', wrap(async (req, res) => {
  const field = String(req.query.field || '');
  if (Lead.schema.path(field)?.instance !== 'String' || /password|token|secret|emailkey|phonekey|^_|\./i.test(field)) throw Error('Invalid filter field');
  const search = new RegExp(String(req.query.search || '').slice(0, 200).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const query = await detailsScope(req);
  const values = await Lead.aggregate([{ $match: { ...query, [field]: { $type: 'string', $ne: '', $regex: search } } }, { $group: { _id: `$${field}` } }, { $sort: { _id: 1 } }, { $limit: 100 }]);
  res.json({ data: values.map(row => ({ name: row._id })) });
}));
router.get('/report',wrap(async(req,res)=>{
  const year=String(req.query.academicyear||'').trim();if(!year)throw Error('Select academic year');
  const assignments=await Assignment.find({colid:req.colid,academicyear:year}).select('leadid program programcode admitted').lean();
  const leads=await Lead.find(leadScope(req.colid, year, assignments)).select('name email phone academicyear counsellorname counselloremail agentname agentemail pipeline source utmsource admitted admissionoffice program programcode programsinterested addedby dateadded createdAt').lean();
  const byLead=new Map();for(const a of assignments){const k=String(a.leadid);if(!byLead.has(k))byLead.set(k,[]);byLead.get(k).push(a);}
  const rows=leads.map(lead=>{const linked=byLead.get(String(lead._id))||[];const interested=(lead.programsinterested||[]).filter(p=>p.academicyear===year);return {...lead,programcodes:[...new Set([...linked,...interested,...(lead.academicyear===year&&lead.programcode?[lead]:[])].map(p=>String(p.programcode)))],admittedcodes:lead.admitted==='Yes'?[...new Set((linked.some(p=>p.admitted==='Yes')?linked.filter(p=>p.admitted==='Yes'):lead.academicyear===year&&lead.programcode?[lead]:[]).map(p=>String(p.programcode)))]:[]};});
  const [capacities,programs,counselors,agents,overview]=await Promise.all([Capacity.find({colid:req.colid,academicyear:year}).lean(),Program.find({colid:req.colid,year}).select('program programcode').lean(),User.find({colid:req.colid,$or:[{role:/^counsel+or$/i},{email:{$in:leads.map(l=>l.counselloremail).filter(Boolean)}}]}).select('name email').lean(),masterModels.agent.find({colid:req.colid}).select('name email').lean(),loadOverview(req.colid,year,rows)]);
  res.json({...overview,capacities,programs,counselors,agents});
}));
// CRM2 admin dashboard 2: funnel and program / counselor / source / publisher drill-downs, colid scoped, staff login required.
// Every dashboard 2 call also needs page access to /crm2-admin-dashboard-2 (All and Sysadmin always have it).
const DASH2='/crm2-admin-dashboard-2',COUNSEL2='/crm2-counselor-dashboard-2';
const escapeRx=v=>String(v||'').replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
// leadmode=my (CRM 2 Counselor Dashboard 2): only leads whose counselor is the signed-in user. Access to that page is enough.
const myMode=req=>String(req.query?.leadmode||req.body?.leadmode||'')==='my';
const ownLeads=(req,actor)=>(actor.my?{counselloremail:new RegExp(`^${escapeRx(actor.email)}$`,'i')}:{});
async function dash2(req){
  const token=String(req.get('authorization')||req.body?.token||req.query.token||'').replace(/^Bearer\s+/i,'');
  const identity=require('jsonwebtoken').verify(token,process.env.JWT_SECRET);
  const actor=await User.findOne({colid:req.colid,email:String(identity.user||identity.email).toLowerCase()}).select('_id role colid email').lean();
  if(!actor)throw Error('Authorized staff login required');
  const access=require('../services/crm2PageAccess');
  if(myMode(req)){
    if(await access.canOpen(actor,[COUNSEL2]))return {...actor,my:true};
    throw Error('You do not have access to CRM 2 Counselor Dashboard 2');
  }
  if(await access.canOpen(actor,[DASH2]))return actor;
  throw Error('You do not have access to CRM 2 Admin Dashboard 2');
}
const vault=require('../services/crm2PasswordVault');
router.get('/dashboard2',wrap(async(req,res)=>{
  const actor=await dash2(req);
  const year=String(req.query.academicyear||'').trim();if(!year)throw Error('Select academic year');
  let assignments=await Assignment.find({colid:req.colid,academicyear:year}).select('leadid program programcode admitted').lean();
  const leadQuery=actor.my?{...leadScope(req.colid,year,assignments),...ownLeads(req,actor)}:leadScope(req.colid,year,assignments);
  const leads=await Lead.find(leadQuery).select('+password +passwordvault username name email phone academicyear counsellorname counselloremail agentname publisher pipeline source admitted program programcode programsinterested dateadded createdAt').lean();
  // Counselor view: only applications and assignments of the counselor's own leads, so nothing about other leads is sent.
  let appQuery={colid:req.colid,academicyear:year};
  if(actor.my){
    const ids=new Set(leads.map(l=>String(l._id)));
    assignments=assignments.filter(a=>ids.has(String(a.leadid)));
    const emails=[...new Set(leads.map(l=>String(l.email||'').trim()).filter(Boolean))];
    appQuery={...appQuery,$or:[{crmleadid:{$in:[...ids]}},...(emails.length?[{email:{$in:emails.map(e=>new RegExp(`^${escapeRx(e)}$`,'i'))}}]:[])]};
  }
  const [applications,programs,capacities]=await Promise.all([
    Application.find(appQuery).select('crmleadid email programapplied programcode applicationstatus paymentstatus paidamount enrollmentstatus').lean(),
    Program.find({colid:req.colid,year}).select('program programcode').lean(),
    Capacity.find({colid:req.colid,academicyear:year}).select('program programcode capacity').lean()
  ]);
  // The password itself never goes in this list; only whether one is set. It is revealed per lead on request.
  const states=new Map(leads.map(l=>[String(l._id),vault.reveal(l).state]));
  const usernames=new Map(leads.map(l=>[String(l._id),l.username||l.email]));
  const data=require('../services/crm2AdminDashboard2').buildDashboard2({year,leads:leads.map(({password,passwordvault,...l})=>l),assignments,applications,programs,capacities});
  data.leads=data.leads.map(l=>({...l,username:usernames.get(l._id)||l.email,password:states.get(l._id)}));
  if(actor.my)data.mode='my';
  res.json(data);
}));
// Quick search across all academic years by name, email or phone.
router.get('/dashboard2/search',wrap(async(req,res)=>{
  const actor=await dash2(req);
  const q=String(req.query.q||'').trim().slice(0,100);
  if(q.length<2)return res.json({data:[]});
  const rx=new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i'),digits=q.replace(/\D/g,'');
  const or=[{name:rx},{email:rx},{phone:rx}];if(digits.length>=4)or.push({phone:new RegExp(digits.split('').join('\\D*'))});
  const data=await Lead.find({colid:req.colid,$or:or,...ownLeads(req,actor)}).select('name email phone academicyear counsellorname pipeline admitted').sort({updatedAt:-1}).limit(20).lean();
  res.json({data});
}));
const LEAD_HIDDEN=/^(password|passwordvault|usernamekey|emailkey|phonekey|authenticator.*|expo.*token|__v)$/i;
router.get('/dashboard2/lead/:id',wrap(async(req,res)=>{
  const actor=await dash2(req);
  if(!mongoose.isValidObjectId(req.params.id))throw Error('Invalid lead');
  const lead=await Lead.findOne({_id:req.params.id,colid:req.colid,...ownLeads(req,actor)}).select('+password +passwordvault').lean();
  if(!lead)throw Error(actor.my?'Lead not found among the leads assigned to you':'Lead not found');
  const email=String(lead.email||'').trim();
  const {Task,Note}=require('../Models/crm2leadrecordsds');
  const [assignments,applications,tasks,notes]=await Promise.all([
    Assignment.find({colid:req.colid,leadid:lead._id}).lean(),
    Application.find({colid:req.colid,$or:[{crmleadid:String(lead._id)},...(email?[{email:new RegExp(`^${email.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}$`,'i')}]:[])]}).select('applicationid applicationnumber academicyear programapplied programcode applicationstatus paymentstatus paidamount paiddate enrollmentstatus createdAt').sort({createdAt:-1}).limit(50).lean(),
    Task.find({colid:req.colid,leadid:lead._id}).sort({duedate:-1}).limit(100).lean(),
    Note.find({colid:req.colid,leadid:lead._id}).sort({createdAt:-1}).limit(100).lean()
  ]);
  const safe=Object.fromEntries(Object.entries(lead).filter(([k])=>!LEAD_HIDDEN.test(k)));
  res.json({lead:{...safe,username:lead.username||email,password:vault.reveal(lead).state},assignments,applications,tasks,notes});
}));
// Reveal one lead's portal login. POST so the password never sits in a URL or cache.
router.post('/dashboard2/lead/:id/credentials',wrap(async(req,res)=>{
  const actor=await dash2(req);
  if(!mongoose.isValidObjectId(req.params.id))throw Error('Invalid lead');
  const lead=await Lead.findOne({_id:req.params.id,colid:req.colid,...ownLeads(req,actor)}).select('+password +passwordvault email username').lean();
  if(!lead)throw Error(actor.my?'Lead not found among the leads assigned to you':'Lead not found');
  const {state,password}=vault.reveal(lead);
  res.set('Cache-Control','no-store').json({username:lead.username||lead.email||'',state,password});
}));
module.exports=router;
