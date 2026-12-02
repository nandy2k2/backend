const router=require('express').Router();
router.get('/',async(req,res)=>{try{
  const actor=await require('../services/purchase2PoAccess').staff(req);
  if(!actor.admin&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path:'/purchase2-manager-dashboard',access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,'/purchase2-manager-dashboard'))return res.status(403).json({message:'Purchase 2 Manager Dashboard access is required'});
  const scope={colid:actor.colid};
  const [prs,assignments,pos,prItems,poItems,users]=await Promise.all([
    require('../Models/storeprrequestds2').find(scope).select('prnumber category status prstatus reqstatus departmentname storename priority requestedby requestdate createdAt totalamount assignedto assignedtoemail deadline').lean(),
    require('../Models/storepoassignmentds2').find(scope).select('prnumber assignedto assignedtoemail assigneddate createdAt deadline status').lean(),
    require('../Models/storepoorderds2').find(scope).select('poid prnumber vendor storename postatus approvalStatus approvedtime creatorName creatorEmail user name createdAt actualAmount grandtotal total netprice amount price currentStep').lean(),
    require('../Models/storeprrequestitemsds2').find(scope).select('prnumber itemid itemcode itemname quantity allocationstatus isallocated poid').lean(),
    require('../Models/storepoitemsds2').find(scope).select('poid pritemid prallocation itemid itemcode itemname quantity').lean(),
    require('../Models/user').find({...scope,role:{$not:/^Student$/i}}).select('name email').lean()
  ]);
  res.json(require('../services/purchase2ManagerDashboard').buildDashboard({prs,assignments,pos,prItems,poItems,users},req.query.executive));
}catch(error){res.status(400).json({message:error.message});}});
module.exports=router;
