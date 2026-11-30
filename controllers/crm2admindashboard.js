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
module.exports=router;
