const mongoose=require('mongoose');
const schema=new mongoose.Schema({
 colid:{type:Number,required:true,index:true},kind:{type:String,enum:['officers','mis'],required:true},
 name:{type:String,required:true,trim:true},designation:{type:String,trim:true},department:{type:String,trim:true},
 institution:{type:String,trim:true},phone:{type:String,trim:true},alternatephone:{type:String,trim:true},
 email:{type:String,trim:true},location:{type:String,trim:true},address:{type:String,trim:true},
 responsibilities:{type:String,trim:true},active:{type:String,enum:['Yes','No'],default:'Yes'},user:String
},{timestamps:true});
schema.index({colid:1,kind:1,name:1});
module.exports=mongoose.models.universitycontactds||mongoose.model('universitycontactds',schema);
