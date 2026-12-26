const mongoose=require('mongoose');
// Marks of one examiner when a component has several examiners. They are combined into pharmamarkentryds when the marks are processed.
const schema=new mongoose.Schema({
  colid:{type:Number,required:true,index:true}, assignmentid:{type:mongoose.Schema.Types.ObjectId,required:true},
  academicyear:{type:String,required:true}, examcode:{type:String,required:true}, programcode:{type:String,required:true}, coursecode:{type:String,required:true},
  structureid:mongoose.Schema.Types.ObjectId, componentcode:String, mode:{type:String,default:'Regular'}, subcomponentid:{type:String,required:true}, subcomponent:String,
  regno:{type:String,required:true}, student:String, questions:[{type:Number,default:null}], total:{type:Number,required:true}, fullmarks:Number, user:String
},{timestamps:true});
schema.index({colid:1,assignmentid:1,subcomponentid:1,regno:1},{unique:true});
schema.index({colid:1,academicyear:1,examcode:1,programcode:1,coursecode:1});
module.exports=mongoose.models.marksexaminerentryds||mongoose.model('marksexaminerentryds',schema);
