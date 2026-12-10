const mongoose = require('mongoose');
const schema = new mongoose.Schema({
 colid: {type:Number,required:true},
 linkedcolid: {type:Number,required:true,min:1},
 institutionname: {type:String,required:true,trim:true,maxLength:300},
 description: {type:String,trim:true,maxLength:4000},
 user: String
},{timestamps:true});
schema.index({colid:1,linkedcolid:1},{unique:true});
module.exports = mongoose.models.linkedinstitutionds || mongoose.model('linkedinstitutionds',schema);
