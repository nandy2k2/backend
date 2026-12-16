const read=async(model,colid,projection,extra={})=>require('../Models/'+model).find({colid,...extra}).select(projection).lean();
const tag=(rows,source,category,mapper=row=>row)=>rows.map(row=>({...mapper(row),_id:source+':'+row._id,source,recordtype:category}));
async function report(view,colid,extras){
 const get=(model,projection,extra)=>read(model,colid,projection,extra);
 switch(view){
 case 'accounts':return tag(await get('accountds','account description acctype accountgroup'),'accountds','Account');
 case 'costcentres':return tag(await get('financecostcenterds','costcenter description institution'),'financecostcenterds','Cost centre',r=>({...r,name:r.costcenter}));
 case 'costcategories':return extras('costcategory');
 case 'departments':return [...tag(await get('academicmasterdepartmentds','faculty institution department departmentcode description status'),'academicmasterdepartmentds','Department',r=>({...r,name:r.department})),...tag(await get('academicmasterfacultyds','faculty facultycode description status'),'academicmasterfacultyds','Faculty master',r=>({...r,name:r.faculty}))];
 case 'students':return [...tag(await get('user','name email regno academicyear program programcode semester department institution status',{role:/^Student$/i}),'User','Student'),...tag(await get('regulationcoursemapds','academicyear regulation program programcode semester institution department course coursecode coursetype credit status'),'regulationcoursemapds','Course',r=>({...r,name:r.course}))];
 case 'parties':return [...tag(await get('vendords2','vendorname gst pan address state city mobileno email type'),'vendords2','Vendor',r=>({...r,name:r.vendorname,partygstin:r.gst})),...tag(await get('purchasenewvendords','companyname gstno panno contactemail contactphone address status'),'purchasenewvendords','Vendor',r=>({...r,name:r.companyname,partygstin:r.gstno,email:r.contactemail,phone:r.contactphone})),...extras('customer')];
 case 'employees':return tag(await get('user','name email phone role designation department institution empid doj status',{role:{$not:/^Student$/i}}),'User','Non-student user');
 case 'inventory':return [...tag(await get('itemmasterds2','itemname itemcode itemtype category unit description status'),'itemmasterds2','Item',r=>({...r,name:r.itemname})),...tag(await get('storeitemds2','storename storeid itemcode itemname quantity type category unit status'),'storeitemds2','Stock',r=>({...r,name:r.itemname})),...tag(await get('purchasenewitemmasterds','store item category unit quantityavailable approximateprice status'),'purchasenewitemmasterds','Purchase new item',r=>({...r,name:r.item,quantity:r.quantityavailable}))];
 case 'taxes':return extras('taxmaster');
 case 'projects':return [...tag(await get('projects','project agency type yop department funds status1'),'projects','Project',r=>({...r,name:r.project,amount:r.funds,status:r.status1})),...tag(await get('researchgrantapplicationds','academicyear department facultyname projecttitle estimatedtotalamount status fromdate todate'),'researchgrantapplicationds','Grant application',r=>({...r,name:r.projecttitle,amount:r.estimatedtotalamount}))];
 case 'budgets':return [...tag(await get('budgetgroupds','groupname category budgettype status remarks'),'budgetgroupds','Budget group',r=>({...r,name:r.groupname})),...tag(await get('newbudgetcategoryds','category type active'),'newbudgetcategoryds','Budget category',r=>({...r,name:r.category})),...extras('budgethead')];
 case 'banks':return tag(await get('institutionbankaccountds','institution institutioncode accountnumber ifsccode accountholdername accounttype bank branch location status'),'institutionbankaccountds','Bank account',r=>({...r,name:r.bank}));
 default:throw Error('Unknown master report');
 }
}
module.exports={report};
