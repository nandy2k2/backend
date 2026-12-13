const mongoose=require('mongoose'),{Schema}=mongoose;
const file=new Schema({name:String,url:String},{_id:false});
const person={employeeid:{type:Schema.Types.ObjectId,required:true},employee:String,employeeemail:String,employeerole:String,institution:String,department:String,designation:String};
const level=new Schema({userid:String,name:String,email:String,title:String},{_id:false});
const history=new Schema({event:String,attempt:Number,level:Number,decision:String,text:String,documents:[file],actorid:String,actor:String,email:String,date:Date,snapshot:Schema.Types.Mixed},{_id:false});
const workflow=new Schema({colid:{type:Number,required:true},kind:{type:String,enum:['NoDues','Disciplinary'],required:true},name:{type:String,required:true},roles:[String],institution:String,department:String,active:{type:String,enum:['Yes','No'],default:'Yes'},levels:[level],revision:{type:Number,default:0},locks:{type:Number,default:0},createdby:String,updatedby:String},{timestamps:true});
workflow.index({colid:1,kind:1,name:1},{unique:true});
const service=new Schema({colid:{type:Number,required:true},...person,title:String,details:String,eventdate:Date,documents:[file],createdby:String,updatedby:String,revision:{type:Number,default:0},history:[history]},{timestamps:true});
service.index({colid:1,employeeid:1,eventdate:-1});
const request=new Schema({
 colid:{type:Number,required:true},kind:{type:String,enum:['NoDues','Disciplinary'],required:true},...person,
 initiatorid:{type:Schema.Types.ObjectId,required:true},initiator:String,initiatoremail:String,requestkey:{type:String,required:true},
 title:String,description:String,eventdate:Date,documents:[file],workflowid:Schema.Types.ObjectId,workflowname:String,workflowrevision:Number,
 status:{type:String,enum:['Draft','Awaiting clarification','Pending approval','Approved','Rejected','Closed'],default:'Draft'},actionstatus:{type:String,enum:['Pending','Closed'],default:'Pending'},
 levels:[level],step:{type:Number,default:0},currentreviewerid:String,currentreviewer:String,attempt:{type:Number,default:0},revision:{type:Number,default:0},
 submittedat:Date,approvedat:Date,clarification:{text:String,documents:[file],date:Date},
 closure:{text:String,documents:[file],actiondate:Date,date:Date,actor:String,email:String},
 certificate:{number:String,issuedat:Date,issuedby:String,institutionname:String,address:String,logolink:String},history:[history]
},{timestamps:true});
request.index({colid:1,kind:1,initiatorid:1,requestkey:1},{unique:true});
request.index({colid:1,kind:1,employeeid:1,createdAt:-1});
request.index({colid:1,kind:1,currentreviewerid:1,status:1});
request.index({colid:1,kind:1,status:1,actionstatus:1});
module.exports={Workflow:mongoose.model('hrmanagementworkflowds',workflow),Service:mongoose.model('hremployeeservicerecordds',service),Case:mongoose.model('hrmanagementcaseds',request)};
