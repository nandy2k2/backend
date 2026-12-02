const mongoose=require('mongoose');
const PR=require('../Models/storeprrequestds2'), Item=require('../Models/storeprrequestitemsds2'), Workflow=require('../Models/purchase2prcategoryworkflow');
const text=value=>String(value??'').trim(), normalized=value=>text(value).toLowerCase();
function categoryOf(items) {
  if(!items.length)throw Error('Add PR items before submitting');
  const category=text(items[0].category);
  if(!category||items.some(item=>normalized(item.category)!==normalized(category)))throw Error('All PR items must have the same category');
  return category;
}
function validateLevels(levels) {
  if(!Array.isArray(levels)||!levels.length)throw Error('Add at least one approval level');
  const rows=levels.map(row=>({level:Number(row.level),title:text(row.title),approvername:text(row.approvername),approveremail:normalized(row.approveremail)})).sort((a,b)=>a.level-b.level);
  if(rows.some(row=>!Number.isInteger(row.level)||row.level<1||!row.approveremail)||new Set(rows.map(row=>row.level)).size!==rows.length)throw Error('Use unique positive level numbers and select an approver for every level');
  return rows;
}
async function route(pr,session) {
  if(pr.categoryapprovalstatus&&pr.categoryapprovalstatus!=='Unrouted')return pr;
  const items=await Item.find({colid:pr.colid,prnumber:pr.prnumber}).session(session).lean();
  const category=categoryOf(items);
  const workflow=await Workflow.findOne({colid:pr.colid,categorykey:normalized(category),active:'Yes'}).session(session).lean();
  const levels=workflow?validateLevels(workflow.levels):[];
  return PR.findOneAndUpdate({_id:pr._id,colid:pr.colid},{$set:{category,categoryapprovalstatus:levels.length?'Pending':'Not required',categoryworkflowid:workflow?String(workflow._id):'',categorylevels:levels,categorylevel:levels[0]?.level??null,status:levels.length?'Pending category approval':'Approved'}},{new:true,session}).lean();
}
async function create(actor,body) {
  const session=await mongoose.startSession();let result;
  try {await session.withTransaction(async()=>{
    const inputs=body.items;
    if(!Array.isArray(inputs)||!inputs.length)throw Error('Add PR items');
    const master=await require('../Models/itemmasterds2').find({colid:actor.colid,_id:{$in:inputs.map(row=>row.itemid)}}).session(session).lean();
    const items=inputs.map(row=>{
      const item=master.find(item=>String(item._id)===String(row.itemid));
      const quantity=Number(row.quantity),rate=Number(row.estimatedprice||0);
      if(!item||!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(rate)||rate<0)throw Error('Select valid items with positive quantities and non-negative rates');
      return {itemid:String(item._id),itemname:item.itemname,itemcode:item.itemcode,category:item.category,unit:item.unit,itemtype:item.itemtype,make:text(row.make),remarks:text(row.remarks),quantity,requestedquantity:quantity,estimatedprice:rate,estimatedtotal:quantity*rate};
    });
    categoryOf(items);
    const header=body.header||{};
    const payload={colid:actor.colid,name:actor.name,user:actor.email,requestedby:actor.name,requestedbyemail:actor.email,status:'Submitted',categoryapprovalstatus:'Unrouted',totalamount:items.reduce((sum,item)=>sum+item.estimatedtotal,0)};
    for(const key of ['storeid','storename','departmentname','priority','remarks','attachments'])if(header[key]!==undefined)payload[key]=header[key];
    const pr=await require('./purchase2PrCreation').save(PR,'storeprrequestds2',payload,null,session);
    await Item.insertMany(items.map(item=>({...item,colid:actor.colid,user:actor.email,name:actor.name,prnumber:pr.prnumber,prrequestid:String(pr._id)})),{session});
    result=await route(pr,session);
  });return result;} finally {await session.endSession();}
}
async function submit(actor,id) {
  const session=await mongoose.startSession();let result;
  try {await session.withTransaction(async()=>{
    const pr=await PR.findOneAndUpdate({_id:id,colid:actor.colid},{$inc:{porevision:1}},{new:true,session}).lean();
    if(!pr||pr.categoryapprovalstatus!=='Unrouted')throw Error('PR has already been submitted or is not available');
    if(!actor.admin&&normalized(pr.requestedbyemail||pr.user)!==normalized(actor.email))throw Error('Only the requester can submit this PR');
    result=await route(pr,session);
  });return result;}finally{await session.endSession();}
}
function reviewChanges(items,inputs) {
  if(!Array.isArray(inputs)||inputs.length!==items.length)throw Error('Review every PR item');
  const seen=new Set();
  return inputs.map(input=>{
    const item=items.find(item=>String(item._id)===String(input.id));
    const quantity=Number(input.quantity);
    if(!item||seen.has(String(item._id))||!Number.isFinite(quantity)||quantity<=0)throw Error('Enter a positive quantity for each unique PR item');
    seen.add(String(item._id));
    return {id:String(item._id),itemname:item.itemname,previousquantity:item.quantity,quantity,comments:text(input.comments)};
  });
}
async function action(actor,id,body) {
  if(!['approve','reject'].includes(body.action))throw Error('Select approve or reject');
  if(body.action==='reject'&&!text(body.comments))throw Error('Enter rejection comments');
  const session=await mongoose.startSession();let result;
  try {await session.withTransaction(async()=>{
    const pr=await PR.findOneAndUpdate({_id:id,colid:actor.colid},{$inc:{porevision:1}},{new:true,session}).lean();
    if(!pr||pr.categoryapprovalstatus!=='Pending')throw Error('PR is not pending category approval');
    if(Number(body.level)!==Number(pr.categorylevel))throw Error('Approval level changed. Reload this PR');
    const current=pr.categorylevels.find(row=>Number(row.level)===Number(pr.categorylevel));
    if(!current||(!actor.admin&&normalized(actor.email)!==normalized(current.approveremail)))throw Error('This approval level is not assigned to you');
    const items=await Item.find({colid:actor.colid,prnumber:pr.prnumber}).session(session).lean();
    const changes=reviewChanges(items,body.items);
    for(const change of changes){
      const item=items.find(row=>String(row._id)===change.id);
      await Item.updateOne({_id:item._id,colid:actor.colid},{$set:{requestedquantity:item.requestedquantity??item.quantity,quantity:change.quantity,estimatedtotal:change.quantity*Number(item.estimatedprice||0),approvalcomments:change.comments||item.approvalcomments||''}},{session});
    }
    const next=pr.categorylevels.find(row=>Number(row.level)>Number(current.level));
    const history=[...(pr.categoryapprovalhistory||[]),{level:current.level,title:current.title,approvername:actor.name,approveremail:actor.email,date:new Date(),action:body.action,comments:text(body.comments),items:changes}];
    const rejected=body.action==='reject',status=rejected?'Rejected':next?'Pending':'Approved';
    result=await PR.findOneAndUpdate({_id:pr._id,colid:actor.colid},{$set:{categoryapprovalstatus:status,categorylevel:!rejected&&next?next.level:pr.categorylevel,categoryapprovalhistory:history,categoryapprovalcomments:history.map(row=>`${row.approvername||row.approveremail} (Level ${row.level}): ${row.comments||'-'}`).join('\n'),totalamount:changes.reduce((sum,change)=>sum+change.quantity*Number(items.find(row=>String(row._id)===change.id).estimatedprice||0),0),status:rejected?'Rejected':next?'Pending category approval':'Approved'}},{new:true,session}).lean();
  });return result;}finally{await session.endSession();}
}
module.exports={create,submit,route,action,categoryOf,validateLevels,reviewChanges};
