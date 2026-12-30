const mongoose=require('mongoose');
// Grade, grace and final result of a student in one course of an exam. The processed marks (pharmamarkresultds) are never changed.
const side={_id:false,final:Number,percent:Number,grade:String,point:Number,result:String,failedin:[String],components:[{_id:false,code:String,name:String,obtained:Number,fullmarks:Number,passmarks:Number,result:String}]};
const grace={total:{type:Number,default:0},overall:{type:Number,default:0},parts:[{_id:false,code:String,name:String,marks:Number}],note:String,suggested:Boolean,template:String,by:String,at:Date};
const schema=new mongoose.Schema({
  colid:{type:Number,required:true,index:true}, academicyear:{type:String,required:true}, examcode:{type:String,required:true}, programcode:{type:String,required:true}, coursecode:{type:String,required:true}, mode:{type:String,default:'Regular'}, regno:{type:String,required:true},
  regulation:String, program:String, semester:String, course:String, exam:String, student:String, absent:{type:Boolean,default:false}, fullmarks:Number,
  schemeid:mongoose.Schema.Types.ObjectId, scheme:String, marks:String, before:side, grace, after:side, gradedat:Date, gradedby:String, finalat:Date, finalby:String,
  history:[{_id:false,at:Date,by:String,action:String,grace:Number,from:{final:Number,grade:String,result:String},to:{final:Number,grade:String,result:String},note:String}]
},{timestamps:true});
schema.index({colid:1,academicyear:1,examcode:1,programcode:1,coursecode:1,mode:1,regno:1},{unique:true});
module.exports=mongoose.models.marksfinalresultds||mongoose.model('marksfinalresultds',schema);
