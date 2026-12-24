const mongoose=require('mongoose');
const knowledge=require('./aiHelpKnowledge');
const def=(file,fields,scope='admin',status='status',exportName='')=>({file,fields:fields.split(' '),scope,status,exportName});
const academic='academicyear regulation program programcode semester course coursecode';
const datasets={
 students:def('user','name email regno academicyear admissionyear regulation program programcode semester section status status1','student'),
 fee_configuration:def('fees','academicyear institution regulation program programcode semester feegroup feecategory feeeitem amount refundable gender category quota status','staff'),
 student_ledger:def('ledgerstud','regno student academicyear admissionyear program programcode semester feegroup feecategory feeitem feeid amount paid concession balance duedate paiddate refundedamount refundamount refunddate refundmode refundrefno','student'),
 admission_cancellations:def('admissionrefundds','regno student academicyear program programcode semester feegroup feeitem paid refunded administrativecharges grossrefund netrefund refunddate refundmode refundrefno','student'),
 scholarship_awards:def('admissionscholarshipapplicationds','regno scholarship scholarshiptype semester academicyear programcode sourcefeeitem base amount valuetype percentage sourcekind reference createdAt','student'),
 adhoc_scholarships:def('adhocscholarshipds','regno student academicyear program programcode semester feeitem feecategory scholarshipname valuetype percentage amount paid oldconcession newconcession oldbalance newbalance reference createdAt','student'),
 late_fee_policy:def('latefeepolicyds','academicyear program programcode semester startdate enddate amount finetype','staff'),
 late_fee_ledger:def('latefeesledgerds','regno student academicyear program programcode semester amount paid balance paiddate finetype rate days refno status','student'),
 refund_requests:def('standaloneFeeRefundds','requestno snapshot.regno snapshot.student snapshot.academicyear snapshot.programcode snapshot.semester snapshot.feeitem state requestedPaise approvedPaise deductionPaise netPaise paidPaise balancePaise currentLevel createdby createdAt','admin','state','Request'),
 refund_payments:def('standaloneFeeRefundds','requestid receiptno amountPaise paidAt mode reference chequeno balanceAfterPaise cancelled cancelledAt cancelreason cancelnote','admin','cancelled','Payment'),
 refund_cancellations:def('standaloneFeeRefundds','paymentid requestid receiptno reason note actorname date amountPaise ledgerUpdated','admin','ledgerUpdated','Cancellation'),
 receipt_cancellations:def('counterfeecancellationds','receiptid transactionid cancelreason cancelnote cancelledby cancelledat totalpaid'),
 counter_receipts:def('counterfee2transactionds','regno student academicyear program programcode semester transactionid receiptno paiddate totalpaid cancelled paymode collectedbyname','student','cancelled'),
 online_payments:def('icicipaymentds','regno student refno status amount createdAt','student'),
 exams:def('conductexamds','academicyear regulation examname examcode formactive type program programcode semester','staff','formactive'),
 exam_form_dates:def('conductexamformfillupdatesds','academicyear exam examcode program programcode examfee lastdate lastdatefine1 lastdatefine1amount lastdatefine2 lastdatefine2amount lastdatefine3 lastdatefine3amount iafillingdate','staff'),
 exam_courses:def('conductexamcourseds',`${academic} exam examcode coursemastercode coursetype deliverytype examdate examslot`,'staff'),
 examroll:def('conductexamrollds',`${academic} exam examcode regno student fees attendance atkt disciplinary admitcardeligible paymentstatus submissionid ledgerfeeid examdate examslot batch blockno seatno shortbarcode papertype coursetype type subjecttype`,'student','paymentstatus'),
 internal_marks:def('exammodel2componentmarksds',`${academic} exam examcode regno student scoretype componenttype assessmentcomponent maxmarks rawmarks marksobtained attendance passstatus approvalstatus submissionstatus examineremail`,'faculty','approvalstatus'),
 internal_approval:def('internalmarksapprovalrequestds',`${academic} requestno examcode assessmentcomponent approvalstatus currentlevel currentapproveremail submittedby comments`,'approver','approvalstatus'),
 internal_questions:def('internalquestionwiseds',`${academic} examcode questionno questiontype fullmarks assessmentcomponent conumber user`,'staff','','Question'),
 questionwise_marks:def('internalquestionwiseds',`${academic} examcode regno student questionno fullmarks marks attendance assessmentcomponent conumber user`,'faculty','','Mark'),
 marks_entry_dates:def('conductexaminternalmarksentrydatesds','academicyear regulation program programcode semester examcode startdate enddate','staff'),
 practical_batches:def('practicalBatch','academicyear exam examcode batch description','staff','','Batch'),
 practical_batch_students:def('practicalBatch','batchid academicyear examcode regno student program programcode semester','student','','Member'),
 workload:def('workloadassignmentds',`${academic} facultyname facultyemail hoursperweek user`,'faculty'),
 timetable:def('neplmstimetableds',`${academic} facultyemail classdate classtime durationminutes section status`,'faculty'),
 lms_resources:def('neplmsresourceds',`${academic} facultyemail title resourcetype section status createdAt`,'faculty'),
 lms_submissions:def('neplmsassignmentsubmissionds',`${academic} regno student email assignmentid fullmarks marks status submitteddate gradedby`,'submission'),
 attendance:def('neplmsattendanceds','academicyear program programcode semester course coursecode regno student facultyemail classdate attendance section','faculty','attendance'),
 course_design:def('courseDesign','assignmentid owner title status step submittedat approvedat','owner','status','Submission'),
 crm2_leads:def('crm2ds','name email phone academicyear source utmsource leadgroup pipeline stage stagetime active admitted admissionstatus counsellorname counselloremail telecallername telecalleremail agentname agentemail publisher publisheremail followupdate dateadded programsinterested.program programsinterested.programcode programsinterested.academicyear programsinterested.priority','lead','pipeline','Lead'),
 crm2_program_assignments:def('crm2programds','leadid academicyear program programcode active admitted counsellorname counselloremail pipeline case followupdate','leadchild','pipeline','Assignment'),
 crm2_tasks:def('crm2leadrecordsds','leadid lead task duedate status createdby createdAt','leadchild','status','Task'),
 crm2_notes:def('crm2leadrecordsds','leadid lead note createdby createdAt','leadchild','','Note'),
 crm2_input_history:def('@crm2inputhistory','leadid order actorname source name email phone matchedby createdAt','leadchild'),
 crm2_admissions:def('crm2admissionds','assignmentid leadid studentid regno academicyear program programcode feesdone scholarshipsdone scholarshipsskipped createdAt','leadchild','','Admission'),
 crm2_applications:def('admissionapplicationdynamic','crmleadid formid academicyear name applicationid applicationnumber programcode applicationstatus enrollmentstatus paymentstatus provisionalpaymentstatus createdAt','application','applicationstatus'),
 crm2_queries:def('crm2leadqueryds','lead leadname counsellorname counselloremail subject status unreadStaff unreadLead updatedAt','counsellor','status'),
 campaigns:def('crm2campaignds','name description owner createdAt','owner','','Campaign'),
 campaign_runs:def('crm2campaignds','campaign owner mode subject status total createdAt','owner','status','Run'),
 campaign_deliveries:def('crm2campaignds','campaign run lead name mode status sentat openedat clickedat error','campaign','status','Delivery'),
 queue_levels:def('crm2campusqueuelevel','program programcode level title active campuscounselor campuscounseloremail','staff','active'),
 queue_tokens:def('crm2campusqueue','program programcode day number leadid lead level title status claimedby counter','queue','status','Token'),
 queue_counters:def('crm2campusqueue','levelid number building floor active','staff','active','Counter'),
 queue_bookings:def('crm2campusqueue','levelid counterid userid day','booking','','Booking'),
 purchase_pr:def('storeprrequestds2','prnumber storename storeid departmentname requestdate requestedby requestedbyemail priority category categoryapprovalstatus totalamount status categoryapprovalcomments','requester'),
 purchase_pr_items:def('storeprrequestitemsds2','prnumber prrequestid itemcode itemname category unit quantity requestedquantity estimatedprice estimatedtotal approvalcomments','admin'),
 purchase_assignments:def('storepoassignmentds2','prnumber requestid assignedto assignedtoemail assignedby deadline assigneddate departmentname priority status','executive'),
 purchase_po:def('storepoorderds2','poid prnumber vendor storename deliverylocation deliveryaddress postatus approvalStatus currentStep subtotal discountamount gstamount grandtotal creatorEmail user createdAt','buyer','approvalStatus'),
 purchase_po_items:def('storepoitemsds2','poid itemname itemcode quantity unit price discount discountamount gst gstamount total grandtotal','admin'),
 purchase_quotations:def('@purchase2quotation','prnumber vendorid vendor paymentterms lines.pritemid lines.quantity lines.price lines.discount lines.gst lines.total user createdAt','buyer'),
 purchase_stores:def('storemasterds2','storename storemanager user phone location','admin'),
 purchase_vendor_catalog:def('vendoritemds2','vendorid vendorname itemid itemcode item category status verified mappingtype','admin')
};
const text=v=>String(v??'').trim();
const esc=v=>text(v).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const model=d=>{if(d.file.startsWith('@')){const value=mongoose.models[d.file.slice(1)];if(!value)throw Error('This operational module is not loaded on this server');return value;}const module=require(`../Models/${d.file}`);return d.exportName?module[d.exportName]:module;};
const ownLeadQuery=context=>{
 const role=text(context.role).toLowerCase();
 const fields=role==='agent'?['agentemail']:role==='publisher'?['publisheremail']:role==='telecaller'?['telecalleremail']:['counselloremail'];
 return {$or:fields.map(f=>({[f]:context.email}))};
};
function authorize({colid,context}){
 if(!context?.verified||!Number.isSafeInteger(Number(colid))||Number(colid)<=0)throw Error('Verified login is required for operational lookups');
 if(!context.adminScope&&!context.email)throw Error('Current user identity is required');
}
async function ownership(d,args){
 const {colid,context}=args;
 if(context.adminScope)return {};
 const student=/^student$/i.test(context.role||'');
 if(d.scope==='staff'){if(student)throw Error('Staff access is required');return {};}
 if(['student','submission'].includes(d.scope)&&student){if(!context.regno)throw Error('Student registration number is required');return {regno:context.regno};}
 if(d.scope==='submission'){
  const assigned=await require('../Models/workloadassignmentds').find({colid,facultyemail:context.email}).select('academicyear programcode semester coursecode').lean();
  return {$or:assigned.length?assigned.map(row=>Object.fromEntries(['academicyear','programcode','semester','coursecode'].map(f=>[f,row[f]||'']))):[{_id:{$in:[]}}]};
 }
 if(d.scope==='faculty'){
  if(student){if(!context.regno)throw Error('Student registration number is required');return {regno:context.regno,...(d.file==='exammodel2componentmarksds'?{approvalstatus:'Approved',scoretype:'Internal'}:{})};}
  const M=model(d),owner=['facultyemail','examineremail','user'].find(f=>M.schema.path(f)&&d.fields.includes(f));if(owner)return {[owner]:context.email};
 }
 if(d.scope==='owner')return {owner:context.email};
 if(d.scope==='counsellor')return {counselloremail:context.email};
 if(d.scope==='requester')return {requestedbyemail:context.email};
 if(d.scope==='executive')return {assignedtoemail:context.email};
 if(d.scope==='buyer')return {$or:[{creatorEmail:context.email},{user:context.email}]};
 if(d.scope==='approver')return {$or:[{currentapproveremail:context.email},{submittedby:context.email}]};
 if(d.scope==='booking'){if(!context.userid)throw Error('Current user ID is required');return {userid:context.userid};}
 if(d.scope==='queue'){
  const Level=require('../Models/crm2campusqueuelevel');const ids=await Level.find({colid,campuscounseloremail:context.email,active:'Yes'}).distinct('_id');return {levelid:{$in:ids}};
 }
 if(d.scope==='lead')return ownLeadQuery(context);
 if(['leadchild','application'].includes(d.scope)){
  const Lead=require('../Models/crm2ds').Lead;const ids=await Lead.find({colid,...ownLeadQuery(context)}).distinct('_id');return {[d.scope==='application'?'crmleadid':'leadid']:{$in:ids}};
 }
 if(d.scope==='campaign'){
  const Campaign=require('../Models/crm2campaignds').Campaign;const ids=await Campaign.find({colid,owner:context.email}).distinct('_id');return {campaign:{$in:ids}};
 }
 throw Error('This lookup requires an institution administrator; use the page for your assigned records');
}
function scalar(value,path){
 if(value!==null&&typeof value==='object')throw Error('Filter values must be scalar values, not query objects');
 if(path?.instance==='Number'){if(!Number.isFinite(Number(value)))throw Error('Invalid numeric filter');return Number(value);}
 if(path?.instance==='Boolean'){if(![true,false,'true','false'].includes(value))throw Error('Invalid boolean filter');return value===true||value==='true';}
 if(path?.instance==='ObjectID'||path?.instance==='ObjectId'){if(!mongoose.isValidObjectId(value))throw Error('Invalid record ID');return new mongoose.Types.ObjectId(value);}
 if(path?.instance==='Date'){const date=new Date(value);if(!Number.isFinite(date.getTime()))throw Error('Invalid date filter');return date;}
 return text(value);
}
async function queryFor(d,args){
 authorize(args);const M=model(d),filters=args.filters||{};
 if(Array.isArray(filters)||typeof filters!=='object'||Object.keys(filters).length>30)throw Error('Filters must be a field/value object with at most 30 fields');
 const conditions=[{colid:Number(args.colid)},await ownership(d,args)];
 if(d.file==='user')conditions.push({role:'Student'});
 for(const [field,value]of Object.entries(filters)){
  if(!['_id',...d.fields,...(d.file==='crm2ds'?['phonekey']:[])].includes(field)||field.includes('$'))throw Error(`Unsupported filter field: ${field}`);
  if(Array.isArray(value)&&value.length>100)throw Error('Filter arrays may contain at most 100 values');
  if(value!==undefined&&value!==null&&value!=='')conditions.push({[field]:Array.isArray(value)?{$in:value.map(v=>scalar(v,M.schema.path(field)))}:scalar(value,M.schema.path(field))});
 }
 if(args.from||args.to){
  const field=text(args.datefield)||'createdAt';if(!d.fields.includes(field)||!M.schema.path(field))throw Error('Select an available date field');
  const range={};for(const [key,value]of [['$gte',args.from],['$lte',args.to]])if(value){const date=new Date(value);if(!Number.isFinite(date.getTime()))throw Error('Invalid date range');range[key]=M.schema.path(field).instance==='Date'?date:['startdate','enddate','day'].includes(field)?date.toISOString().slice(0,10):date.toISOString();}
  if(range.$gte&&range.$lte&&range.$gte>range.$lte)throw Error('From date is after To date');conditions.push({[field]:range});
 }
 return {M,query:{$and:conditions}};
}
async function lookup(args){
 const d=Object.hasOwn(datasets,text(args.dataset))?datasets[text(args.dataset)]:null;if(!d)throw Error('Select an available dataset using erp_lookup_catalog');
 const {M,query}=await queryFor(d,args),limit=Math.min(50,Math.max(1,Number(args.limit)||20)),offset=Math.min(5000,Math.max(0,Number(args.offset)||0));
 const projection=d.fields.filter(f=>M.schema.path(f)||d.file==='@purchase2quotation'&&f.startsWith('lines.')).join(' ');
 const [rows,total]=await Promise.all([M.find(query).select(projection||'_id').sort({_id:-1}).skip(offset).limit(limit).maxTimeMS(10000).lean(),M.countDocuments(query).maxTimeMS(10000)]);
 return {dataset:args.dataset,total,returned:rows.length,offset,hasMore:offset+rows.length<total,rows,note:'Read-only result; list may be paginated. Do not treat a partial list as the full financial total. Paise fields are paise, not rupees.'};
}
async function summary(args){
 const d=Object.hasOwn(datasets,text(args.dataset))?datasets[text(args.dataset)]:null;if(!d)throw Error('Select an available dataset');
 const field=text(args.groupby)||d.status;if(!field||!d.fields.includes(field))throw Error('Select an available groupby field');
 const {M,query}=await queryFor(d,args);if(!M.schema.path(field))throw Error('Field is not available for this dataset');
 const rows=await M.aggregate([{$match:query},{$group:{_id:`$${field}`,count:{$sum:1}}},{$sort:{count:-1}},{$limit:101}]).option({maxTimeMS:10000});
 return {dataset:args.dataset,groupby:field,groups:rows.slice(0,100),truncated:rows.length>100};
}
const measures={student_ledger:['amount','paid','concession','balance','refundedamount'],admission_cancellations:['paid','refunded','administrativecharges','grossrefund','netrefund'],refund_requests:['requestedPaise','approvedPaise','deductionPaise','netPaise','paidPaise','balancePaise'],refund_payments:['amountPaise'],receipt_cancellations:['totalpaid'],counter_receipts:['totalpaid'],online_payments:['amount'],scholarship_awards:['base','amount'],late_fee_ledger:['amount','paid','balance'],purchase_pr:['totalamount'],purchase_po:['subtotal','discountamount','gstamount','grandtotal']};
async function financialSummary(args){
 const fields=measures[args.dataset],d=datasets[args.dataset];if(!fields)throw Error('This dataset does not support financial totals');
 const {M,query}=await queryFor(d,args),groupby=text(args.groupby);
 if(groupby&&(!d.fields.includes(groupby)||!M.schema.path(groupby)))throw Error('Unsupported financial grouping field');
 if(['refund_payments','counter_receipts'].includes(args.dataset))query.$and.push({cancelled:{$ne:true}});
 if(args.dataset==='online_payments')query.$and.push({status:/^SUCCESS$/i});
 const sums=Object.fromEntries(fields.filter(f=>M.schema.path(f)?.instance==='Number').map(f=>[f,{$sum:{$ifNull:[`$${f}`,0]}}]));
 const result=await M.aggregate([{$match:query},{$facet:{totals:[{$group:{_id:null,count:{$sum:1},...sums}}],groups:groupby?[{$group:{_id:`$${groupby}`,count:{$sum:1},...sums}},{$sort:{count:-1}},{$limit:101}]:[{$match:{_id:{$exists:false}}}]}}]).option({maxTimeMS:10000});
 return {dataset:args.dataset,totals:result[0]?.totals?.[0]||{count:0},groups:(result[0]?.groups||[]).slice(0,100),groupsTruncated:(result[0]?.groups||[]).length>100,note:'All permitted matching rows, not a sample. Cancelled counter/refund payments are excluded; online payments include SUCCESS only. Paise fields require division by 100. Ledger totals are current ledger state, not datewise cash collection. Do not add totals from different sources as if they were distinct transactions.'};
}
async function leadStatus(args){
 const filters={};if(args.leadid)filters._id=args.leadid;else if(args.email)filters.email=text(args.email).toLowerCase();else if(args.phone)filters.phonekey=text(args.phone).replace(/\D/g,'');else if(args.name)filters.name=text(args.name);else throw Error('Provide a lead ID, exact email, phone or name');
 const data=await lookup({...args,dataset:'crm2_leads',filters,limit:10});
 if(data.total!==1)return {...data,note:data.total?'Multiple leads match. Ask the user to select a lead ID before checking related details.':'No permitted matching lead found in this institution. Do not infer admitted, rejected or deleted.'};
 const leadid=String(data.rows[0]._id),related={};
 for(const dataset of ['crm2_program_assignments','crm2_tasks','crm2_admissions','crm2_applications','crm2_queries','crm2_input_history']){
  // Queries use lead rather than leadid; applications use crmleadid.
  try{related[dataset]=await lookup({...args,dataset,filters:{[dataset==='crm2_applications'?'crmleadid':dataset==='crm2_queries'?'lead':'leadid']:leadid},limit:10});}catch(e){related[dataset]={unavailable:e.message};}
 }
 return {...data,related,note:'Pipeline, wizard stage, Active, Admitted, admission status and payment status are distinct. Check related counts/hasMore before drawing conclusions.'};
}
async function campaignPerformance(args){
 const {M,query}=await queryFor(datasets.campaign_deliveries,{...args,datefield:args.datefield||'sentat'});
 // Match the report's Email+Sent+tracking-token denominator without returning tokens.
 const trackable={$and:[{$eq:['$status','Sent']},{$eq:['$mode','Email']},{$ne:[{$ifNull:['$token','']},'']}]};
 const count=condition=>({$sum:{$cond:[condition,1,0]}});
 const group={_id:null,total:{$sum:1},sent:count({$eq:['$status','Sent']}),failed:count({$eq:['$status','Failed']}),unknown:count({$in:['$status',['Unknown','Pending']]}),trackable:count(trackable),opened:count({$and:[trackable,{$ne:[{$ifNull:['$openedat',null]},null]}]}),clicked:count({$and:[trackable,{$ne:[{$ifNull:['$clickedat',null]},null]}]})};
 const rows=await M.aggregate([{$match:query},{$group:group}]).option({maxTimeMS:10000});
 const metrics=rows[0]||{total:0,sent:0,failed:0,unknown:0,trackable:0,opened:0,clicked:0};
 delete metrics._id;
 return {...metrics,ctr:metrics.trackable?Number((100*metrics.clicked/metrics.trackable).toFixed(2)):null,openRate:metrics.trackable?Number((100*metrics.opened/metrics.trackable).toFixed(2)):null,note:'Rates use trackable sent Email deliveries only, matching the campaign report. WhatsApp is not measured by email pixels. Opens/clicks are tracking signals, not proof a person read the message.'};
}
const tools=[
 {name:'erp_page_search',description:'Find exact current menu group, page title and relative URL for Fees reports, Admission cancellation/refunds, ALL Conduct exam variants, LMS/NEP LMS, Purchase 2, CRM 2/campaign/queue pages. Does not grant access.',schema:{query:'search words',group:'optional menu group',limit:'1-100'},handler:async args=>({pages:knowledge.searchPages(args)})},
 {name:'erp_workflow_help',description:'Verified workflows: admission_cancellation (including activation vs undo), fee_refund, fees_reports, conduct_examination_new, integrated_lms_new, purchase2, crm2, crm2_campaign, crm2_queue.',schema:{topic:'workflow key or search text'},handler:async({topic})=>knowledge.workflow(topic)},
 {name:'erp_lookup_catalog',description:`List allowlisted read-only operational datasets and fields. Available: ${Object.keys(datasets).join(', ')}. Never exposes arbitrary models, credentials, OTPs or private document bodies.`,schema:{module:'optional dataset keyword'},handler:async({module})=>Object.entries(datasets).filter(([key])=>!module||key.includes(text(module))).map(([dataset,d])=>({dataset,fields:d.fields,scope:d.scope,statusfield:d.status}))},
 {name:'erp_record_lookup',description:'Read-only scoped records from an allowlisted dataset. Call erp_lookup_catalog for exact dataset/fields. Supports exact filters, dates and bounded pagination. Cannot add/update/delete, send messages, approve, reactivate or transfer money.',schema:{dataset:'catalog dataset',filters:'field/value object; no operators',datefield:'optional permitted date field',from:'optional ISO date/time',to:'optional ISO date/time',limit:'1-50',offset:'0-5000'},handler:lookup},
 {name:'erp_status_summary',description:'Read-only counts by status/pipeline/program/etc from an allowlisted dataset over all permitted matching rows, not just the first result page.',schema:{dataset:'catalog dataset',filters:'field/value object',groupby:'permitted field; defaults to status field',datefield:'optional date field',from:'optional ISO date/time',to:'optional ISO date/time'},handler:summary},
 {name:'erp_financial_summary',description:`Read-only exact totals over all scoped rows, optionally grouped by a permitted field. Datasets: ${Object.keys(measures).join(', ')}. Excludes cancelled counter/refund receipts and non-SUCCESS online payments. Never sums a paginated sample.`,schema:{dataset:'financial dataset',filters:'field/value object',groupby:'optional permitted field',datefield:'optional date field',from:'optional ISO date/time',to:'optional ISO date/time'},handler:financialSummary},
 {name:'crm2_lead_status',description:'Find a lead and its independent pipeline/active/admitted/wizard/followup/counselor states plus program assignments, tasks, admission, applications and queries. Parent ownership and colid enforced; clarify ambiguous names. Read-only.',schema:{leadid:'optional exact lead ID',email:'optional exact email',phone:'optional exact phone',name:'optional exact name'},handler:leadStatus},
 {name:'crm2_campaign_performance',description:'Read-only campaign sent/failed/unknown counts and Email opened/clicked/CTR using the same trackable Email denominator as the CRM 2 campaign report. Does not send messages or expose tracking tokens. Counselor ownership enforced.',schema:{filters:'optional exact campaign/run/mode field filters',from:'optional ISO date/time',to:'optional ISO date/time',datefield:'sentat by default'},handler:campaignPerformance},
 {name:'student_cancellation_status',description:'Read-only cancellation/account/ledger diagnosis by colid and regno only. Keeps duplicate User records visible. Explains that status=1 is not undoing cancellation or refunds.',schema:{regno:'required student registration number'},handler:async args=>{if(!text(args.regno))throw Error('Student regno is required');const filters={regno:text(args.regno)},result={};for(const dataset of ['students','admission_cancellations','student_ledger'])result[dataset]=await lookup({...args,dataset,filters});return {...result,guidance:knowledge.workflows.admission_cancellation};}}
];
const catalog=()=>Object.entries(datasets).map(([dataset,d])=>({dataset,fields:d.fields,statusfield:d.status,scope:d.scope}));
module.exports={tools,datasets,catalog,lookup,summary,financialSummary,leadStatus,campaignPerformance,queryFor};
