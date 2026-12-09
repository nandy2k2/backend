const mongoose=require('mongoose');
const schema=new mongoose.Schema({colid:{type:Number,required:true},labelid:{type:String,required:true},language:{type:String,required:true},translation:{type:String,required:true},expires:{type:Date,required:true}},{timestamps:true});
schema.index({colid:1,labelid:1,language:1},{unique:true});schema.index({expires:1},{expireAfterSeconds:0});
module.exports=mongoose.models.uiTranslationCacheds||mongoose.model('uiTranslationCacheds',schema);
