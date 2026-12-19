const mongoose=require('mongoose');
const schema=new mongoose.Schema({colid:{type:Number,required:true},assignmentid:mongoose.Schema.Types.ObjectId,academicyear:String,regulation:String,programcode:String,examcode:String,action:String,actorid:String,actor:String,templateid:String,component:String,recordids:[String],status:String,summary:mongoose.Schema.Types.Mixed,startedat:Date,completedat:Date},{timestamps:true});
schema.index({colid:1,assignmentid:1,examcode:1,createdAt:-1});
module.exports=mongoose.models.examcoordinatorprocessinglogds||mongoose.model('examcoordinatorprocessinglogds',schema);
