const mongoose=require('mongoose');
const schema=new mongoose.Schema({
  colid:{type:Number,required:true,index:true},
  name:{type:String,required:true,trim:true},
  mode:{type:String,required:true,enum:['email','whatsapp','sms']},
  subject:{type:String,default:''},
  message:{type:String,required:true},
  updatedby:String
},{timestamps:true});
schema.index({colid:1,mode:1});
module.exports=mongoose.models.messagetemplateds||mongoose.model('messagetemplateds',schema);
