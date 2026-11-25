const mongoose=require('mongoose');
const schema=new mongoose.Schema({colid:{type:Number,required:true},requestid:{type:String,required:true},requesthash:String,studentid:mongoose.Schema.Types.ObjectId,regno:String,student:String,actor:String,oldcategory:String,oldquota:String,category:String,quota:String,changefees:Boolean,mode:String,templateid:String,totalpaid:Number,oldbalance:Number,newfees:Number,creditid:mongoose.Schema.Types.ObjectId,newledgerids:[mongoose.Schema.Types.ObjectId],oldrows:[{ledgerid:mongoose.Schema.Types.ObjectId,amount:Number,paid:Number,balance:Number}],feeids:[mongoose.Schema.Types.ObjectId]},{timestamps:true});
schema.index({colid:1,requestid:1},{unique:true});
module.exports=mongoose.model('feecategorytransferds',schema);
