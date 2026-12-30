const mongoose=require('mongoose');
// Processed result per student per course and exam: sub-component and component aggregates, total and scaled final.
const schema=new mongoose.Schema({
  colid:{type:Number,required:true,index:true},
  academicyear:{type:String,required:true},
  regulation:String,
  program:String,
  programcode:{type:String,required:true},
  semester:String,
  course:String,
  coursecode:{type:String,required:true},
  exam:String,
  examcode:{type:String,required:true},
  structureid:mongoose.Schema.Types.ObjectId,
  structure:String,
  regno:{type:String,required:true},
  student:String,
  subcomponents:[{_id:false,componentcode:String,set:String,subcomponentid:String,name:String,raw:Number,fullmarks:Number,scaled:Number,scaledmarks:Number,entered:Boolean}],
  components:[{_id:false,code:String,name:String,obtained:Number,fullmarks:Number,remedial:Boolean,actual:Number,maxmarks:Number,passmarks:Number,result:String}],
  mode:{type:String,default:'Regular'},
  obtained:Number,
  fullmarks:Number,
  scaled:Number,
  scaledfullmarks:Number,
  final:Number,
  roundoff:Boolean,
  passmarks:Number,
  overallresult:String,
  failany:Boolean,
  result:String,
  failedin:[String],
  missing:[String],
  status:String,
  processedby:String,
  processedat:Date
},{timestamps:true});
schema.index({colid:1,academicyear:1,examcode:1,programcode:1,coursecode:1,regno:1},{unique:true});
module.exports=mongoose.models.pharmamarkresultds||mongoose.model('pharmamarkresultds',schema);
