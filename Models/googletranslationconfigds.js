const mongoose=require('mongoose');
const schema=new mongoose.Schema({colid:{type:Number,required:true,unique:true},keycipher:{type:String,select:false},active:{type:String,enum:['Yes','No'],default:'No'},updatedby:String},{timestamps:true});
module.exports=mongoose.models.googletranslationconfigds||mongoose.model('googletranslationconfigds',schema);
