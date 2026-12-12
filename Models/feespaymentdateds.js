const mongoose=require('mongoose');
const schema=new mongoose.Schema({
 colid:{type:Number,required:true},academicyear:{type:String,required:true},program:{type:String,required:true},programcode:{type:String,required:true},semester:{type:String,required:true},duedate:{type:Date,required:true},revision:{type:Number,default:0},user:String,
 appliedat:Date,appliedby:String,matched:{type:Number,default:0},modified:{type:Number,default:0}
},{timestamps:true});
schema.index({colid:1,academicyear:1,programcode:1,semester:1},{unique:true});
module.exports=mongoose.model('feespaymentdateds',schema);
