const mongoose=require('mongoose');
const PR=require('../Models/storeprrequestds2'),Item=require('../Models/storeprrequestitemsds2'),Assignment=require('../Models/storepoassignmentds2'),User=require('../Models/user');
const text=value=>String(value??'').trim();
const exact=value=>new RegExp('^'+text(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$','i');
const html=value=>text(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
function validate(body){
  const ids=[...new Set(Array.isArray(body.ids)?body.ids:[])],deadline=text(body.deadline);
  if(!ids.length||ids.some(id=>!mongoose.isValidObjectId(id))||!/^\d{4}-\d{2}-\d{2}$/.test(deadline)||!Number.isFinite(Date.parse(deadline))||new Date(deadline).toISOString().slice(0,10)!==deadline)throw Error('Select PRs, executive and a valid deadline date');
  return {ids,deadline,email:text(body.email)};
}
async function assign(actor,body){
  const {ids,deadline,email}=validate(body),colid=actor.colid;
  const hierarchy=await require('../Models/organizationhierarchyds').findOne({colid,manageremail:exact(actor.email),employeeemail:exact(email),status:{$not:/^inactive$/i}}).lean();
  if(!hierarchy)throw Error('Select a Purchase Executive reporting to you');
  const executive=await User.findOne({colid,email:exact(email),role:{$not:/^Student$/i}}).select('name email').lean();
  if(!executive)throw Error('Executive not found');
  const config=await require('../Models/emailconfigurationds').findOne({colid,default:/^yes$/i,isactive:{$not:/^no$/i}}).lean();
  if(!config)throw Error('Configure a default active email configuration before assigning');
  const transporter=require('nodemailer').createTransport({host:config.smtp||config.smptp||(/gmail/i.test(config.provider)?'smtp.gmail.com':''),port:Number(config.port||587),secure:/^yes$/i.test(config.secure)||Number(config.port)===465,auth:{user:config.username,pass:config.password}});
  await transporter.verify();
  const session=await mongoose.startSession();let assigned=[];
  try{await session.withTransaction(async()=>{
    assigned=[];
    for(const id of ids){
      // Use the same PR lock as PO allocation and category review.
      const pr=await PR.findOneAndUpdate({_id:id,colid},{$inc:{porevision:1}},{new:true,session}).lean();
      if(!pr)throw Error('PR not found in this institution');
      if(['status','prstatus','reqstatus'].some(field=>['completed','po generated','cancelled','canceled','closed'].includes(text(pr[field]).toLowerCase())))throw Error(`${pr.prnumber}: completed or cancelled PRs cannot be assigned`);
      const items=await Item.find({colid,prnumber:pr.prnumber}).session(session).lean();
      if(!items.length||items.some(row=>!Number.isFinite(Number(row.quantity))||Number(row.quantity)<=0))throw Error(`${pr.prnumber}: add valid PR items before assigning`);
      const availability=await require('./purchase2PrPo').read(colid,pr.prnumber,session);
      if(availability.complete)throw Error(`${pr.prnumber}: all PR quantities are already allocated to POs`);
      const now=new Date();
      const audit={level:pr.categorylevel||0,title:'Direct approval on PO assignment',approvername:actor.name,approveremail:actor.email,date:now,action:'assigned',comments:text(body.remarks)||'Approved automatically during PO assignment; PR approval bypassed.',previousstatus:pr.status,previouscategoryapprovalstatus:pr.categoryapprovalstatus,assignedto:executive.name,assignedtoemail:executive.email,items:[]};
      await Assignment.findOneAndUpdate({colid,prnumber:pr.prnumber},{$set:{requestid:String(pr._id),assignedto:executive.name,assignedtoemail:executive.email,assignedby:actor.name,assignedbyemail:actor.email,assigneddate:now,deadline:new Date(`${deadline}T23:59:59.999+05:30`),status:'Assigned',remarks:text(body.remarks),departmentname:pr.departmentname,priority:pr.priority}},{upsert:true,runValidators:true,session});
      await PR.updateOne({_id:pr._id,colid},{$set:{status:'Approved',prstatus:'Approved',reqstatus:'Approved',categoryapprovalstatus:'Approved',categoryapprovalhistory:[...(pr.categoryapprovalhistory||[]),audit],categoryapprovalcomments:[pr.categoryapprovalcomments,`${actor.name||actor.email}: ${audit.comments}`].filter(Boolean).join('\n'),assignedto:executive.name,assignedtoemail:executive.email,approvedby:actor.name,approvedbyemail:actor.email,approveddate:now,directassignmentapproval:true}},{session});
      assigned.push({pr,items});
    }
  });}finally{await session.endSession();}
  const warnings=[];
  for(const {pr,items} of assigned){try{
    await transporter.sendMail({from:config.username,to:executive.email,subject:`PR assignment: ${pr.prnumber} · Due ${deadline}`,html:`<h2>Purchase requisition assignment</h2><p>PR: ${html(pr.prnumber)}<br>Department: ${html(pr.departmentname)}<br>Deadline: ${html(deadline)}<br>Priority: ${html(pr.priority)}<br>Status: Approved</p><table border="1" cellpadding="8" cellspacing="0"><tr><th>Item</th><th>Code</th><th>Quantity</th><th>UOM</th><th>Specifications / review comments</th></tr>${items.map(item=>`<tr><td>${html(item.itemname)}</td><td>${html(item.itemcode)}</td><td>${html(item.quantity)}</td><td>${html(item.unit)}</td><td>${html([item.make,item.specifications,item.remarks,item.approvalcomments].filter(Boolean).join(' · '))}</td></tr>`).join('')}</table>`});
  }catch(error){warnings.push(`${pr.prnumber}: ${error.message}`);}}
  return {assigned:assigned.length,warnings};
}
module.exports={assign,validate};
