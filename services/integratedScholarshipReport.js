const adhoc = require('./adhocScholarshipReport');
const Application = require('../Models/admissionscholarshipapplicationds');
const Scholarship = require('../Models/admissionscholarshipds');
const Ledger = require('../Models/ledgerstud');
const User = require('../Models/user');
const Program = require('../Models/mprograms');
const Institution = require('../Models/academicmasterinstitutionds');
const Semester = require('../Models/semestermasterds');
const filterFields = {...adhoc.filterFields, source:'Application source', scholarshiptype:'Scholarship basis', scholarshipid:'Scholarship master ID'};

function masterRows(applications, masters, context) {
  const rules = new Map(masters.map(row => [String(row._id), row]));
  const credits = new Map(context.ledgers.map(row => [String(row._id), row]));
  return applications.flatMap(application => {
    const rule = rules.get(String(application.scholarshipid)) || {};
    const linked = credits.get(String(application.ledgerid));
    const credit = linked?.regno === application.regno ? linked : {};
    const valuetype = application.valuetype || rule.type || '';
    const audit = {...application, actor:application.user, feeitem:application.sourcefeeitem,
      feecategory:application.sourcefeecategory, newconcession:application.amount,
      scholarshipname:application.scholarship || rule.scholarship || '', valuetype,
      percentage:valuetype === 'Percentage' ? (application.percentage ?? rule.value ?? '') : '',
      reference:application.reference ?? credit.reference, careofname:application.careofname ?? credit.careofname,
      careofemail:application.careofemail ?? credit.careofemail, documentlink:application.documentlink ?? credit.documentlink};
    return adhoc.buildRows([audit],context).map(row => ({...row, _id:`master:${application._id}`,
      valuetype, source:application.source || 'Apply scholarship', scholarshipid:String(application.scholarshipid),
      scholarshiptype:application.scholarshiptype || rule.scholarshiptype || '',
      sourceledgerid:String(application.sourceledgerid), base:application.base,
      ruleamount:application.ruleamount, ruleorigin:application.valuetype ? 'Saved application rule' : 'Current scholarship master (legacy application)'}));
  });
}
async function load(colid) {
  const rows = (await adhoc.load(colid)).map(row => ({...row,_id:`adhoc:${row._id}`,source:'Ad-hoc',scholarshiptype:'Total'}));
  const applications = await Application.find({colid}).sort({createdAt:-1,_id:-1}).lean();
  const masters = await Scholarship.find({colid,_id:{$in:applications.map(row=>row.scholarshipid)}}).lean();
  const ledgers = await Ledger.find({colid,_id:{$in:applications.map(row=>row.ledgerid)}}).select('regno admissionyear institution reference careofname careofemail documentlink').lean();
  const users = await User.find({colid,$or:[{role:/^Student$/i,regno:{$in:applications.map(row=>row.regno)}},{email:{$in:applications.flatMap(row=>[row.user,row.careofemail])}}]}).select('role name email regno admissionyear institution program programcode').sort({_id:1}).lean();
  const programs = await Program.find({colid,year:{$in:applications.map(row=>row.academicyear)},programcode:{$in:applications.map(row=>row.programcode)}}).select('year program programcode institution').lean();
  const institutions = await Institution.find({colid}).select('institution').lean();
  const semesters = await Semester.find({colid}).select('semester description').lean();
  return [...rows,...masterRows(applications,masters,{ledgers,users,programs,institutions,semesters})];
}
function filterRows(rows,body={}) {
  const extra = new Set(['source','scholarshiptype','scholarshipid']);
  const filters = body.filters || [];
  if(!Array.isArray(filters)||filters.length>50)throw Error('Invalid filters');
  const extras = filters.filter(filter=>extra.has(filter.field));
  if(extras.some(filter=>!Array.isArray(filter.values)))throw Error('Invalid filter values');
  return adhoc.filterRows(rows,{...body,filters:filters.filter(filter=>!extra.has(filter.field))}).filter(row=>extras.every(filter=>!filter.values.length||filter.values.some(value=>filter.operator==='contains'?String(row[filter.field]||'').toLowerCase().includes(String(value).toLowerCase()):String(row[filter.field]||'')===String(value))));
}
module.exports={load,filterRows,filterFields,masterRows};
