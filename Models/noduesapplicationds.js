const mongoose=require('mongoose'),{Schema}=mongoose;
const decision=new Schema({status:{type:String,enum:['Pending','Approved','Rejected'],default:'Pending'},comments:String,reviewerid:String,reviewer:String,revieweremail:String,date:Date,summary:Schema.Types.Mixed},{_id:false});
const schema=new Schema({
 colid:{type:Number,required:true},studentid:{type:Schema.Types.ObjectId,required:true},academicyear:{type:String,required:true},
 student:String,email:String,regno:{type:String,required:true},institution:String,department:String,program:String,programcode:String,regulation:String,semester:String,section:String,
 reason:String,status:{type:String,enum:['Pending','Approved','Rejected'],default:'Pending'},attempt:{type:Number,default:1},revision:{type:Number,default:0},submittedat:Date,
 stages:{fees:{type:decision,default:()=>({})},library:{type:decision,default:()=>({})},hostel:{type:decision,default:()=>({})},hod:{type:decision,default:()=>({})}},
 history:[{event:String,stage:String,decision:String,attempt:Number,comments:String,actorid:String,actor:String,email:String,date:Date,summary:Schema.Types.Mixed}],
 certificate:{number:String,issuedat:Date,issuedby:String,institutionname:String,address:String,logolink:String}
},{timestamps:true});
schema.index({colid:1,studentid:1,academicyear:1},{unique:true});
schema.index({colid:1,academicyear:1,submittedat:-1});
for(const stage of ['fees','library','hostel','hod'])schema.index({colid:1,['stages.'+stage+'.status']:1,submittedat:1});
module.exports=mongoose.model('noduesapplicationds',schema);
