const mongoose=require('mongoose');
const schema=new mongoose.Schema({
 colid:{type:Number,required:true,unique:true},keycipher:{type:String,select:false},
 active:{type:String,enum:['Yes','No'],default:'No'},voiceid:String,voicename:String,
 model:{type:String,enum:['heygen-avatar-6','heygen-avatar-6-turbo'],default:'heygen-avatar-6-turbo'},updatedby:String
},{timestamps:true});
module.exports=mongoose.model('heygensettingsds',schema);
