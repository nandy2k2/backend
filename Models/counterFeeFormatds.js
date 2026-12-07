const mongoose=require('mongoose');
const schema=new mongoose.Schema({
 colid:{type:Number,required:true},transactionid:{type:String,required:true},key:{type:String,required:true},signature:String,
 admissiontype:String,semestername:String,institution:String,bookmastername:String,chequedate:Date,bankname:String,chequebranch:String,
 collectedby:String,collectedbyname:String,student:mongoose.Schema.Types.Mixed,receipt:mongoose.Schema.Types.Mixed,
 state:{type:String,enum:['Posted','Cheque pending'],required:true}
},{timestamps:true});
schema.index({colid:1,key:1},{unique:true});schema.index({colid:1,transactionid:1},{unique:true});
module.exports=mongoose.model('CounterFeeFormatds',schema);
