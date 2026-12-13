const mongoose=require('mongoose'),Issue=require('../Models/libraryissueds'),Book=require('../Models/librarybookds'),Fine=require('../Models/libraryfinecategoryds'),Ledger=require('../Models/ledgerstud'),User=require('../Models/user'),logic=require('../services/libraryReturn');
const escaped=v=>String(v||'').trim().replace(/[.*+?^$()|[\]\\{}]/g,'\\$&');
function scope(body){const colid=Number(body.colid);if(!Number.isSafeInteger(colid)||colid<=0||!mongoose.isValidObjectId(body.id))throw Error('Select a valid issued book and institution');return {_id:body.id,colid};}
async function quote(issue,value,session){
 if(!/^Issued$/i.test(String(issue.status||'').trim()))throw Object.assign(Error('This book is already returned or is not an active issue'),{status:409});
 const date=logic.returnDate(value);if(issue.issuedate&&date.label<logic.day(issue.issuedate))throw Error('Return date cannot be before issue date');
 let query=Fine.findOne({colid:issue.colid,category:new RegExp('^'+escaped(issue.category)+'$','i'),status:/^Active$/i});if(session)query=query.session(session);
 return {date,preview:logic.calculate(issue,await query.lean(),date)};
}
exports.preview=async(req,res)=>{try{const issue=await Issue.findOne(scope(req.body)).lean();if(!issue)return res.status(404).json({message:'Issue record not found'});const result=await quote(issue,req.body.returndate);res.json({success:true,...result.preview});}catch(e){res.status(e.status||400).json({message:e.message});}};
exports.returnBook=async(req,res)=>{
 let session;try{
  const filter=scope(req.body);session=await mongoose.startSession();let result;
  await session.withTransaction(async()=>{
   const issue=await Issue.findOne(filter).session(session);if(!issue)throw Error('Issue record not found');
   const {date,preview}=await quote(issue,req.body.returndate,session);
   if(req.body.quote&&req.body.quote!==preview.quote)throw Object.assign(Error('Due date or fine policy changed. Recalculate and confirm the fine again.'),{status:409});
   if(issue.ledgerid)throw Object.assign(Error('A ledger charge already exists for this issue; please review the record'),{status:409});
   if(preview.fineamount>0){
    const profile=await User.findOne({colid:filter.colid,regno:issue.regno,role:/^Student$/i}).session(session).lean()||{};
    const [entry]=await Ledger.create([logic.ledger(issue,profile,preview.fineamount,date,String(req.body.user||''))],{session});
    issue.ledgerid=String(entry._id);
   }
   issue.status='Returned';issue.returndate=date.date;issue.fineamount=preview.fineamount;issue.returnedby=String(req.body.user||'');if(req.body.remarks)issue.remarks=String(req.body.remarks);
   await issue.save({session});
   const book={colid:filter.colid,...(issue.bookid&&mongoose.isValidObjectId(issue.bookid)?{_id:issue.bookid}:{accessionno:issue.accessionno,...(issue.libraryid?(mongoose.isValidObjectId(issue.libraryid)?{$or:[{_id:issue.libraryid},{libraryid:issue.libraryid}]}:{libraryid:issue.libraryid}):issue.libraryname?{libraryname:issue.libraryname}:{})})};
   await Book.updateOne(book,{$set:{status:'Available'}},{session});
   result={success:true,data:issue.toObject(),fineamount:preview.fineamount,latedays:preview.latedays,ledgerid:issue.ledgerid};
  });res.json(result);
 }catch(e){res.status(e.status||400).json({message:e.message});}finally{if(session)await session.endSession();}
};
