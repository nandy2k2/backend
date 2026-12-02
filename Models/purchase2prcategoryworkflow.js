const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: {type:Number,required:true,index:true}, category: {type:String,required:true,trim:true}, categorykey: {type:String,required:true},
  active: {type:String,enum:['Yes','No'],default:'Yes'},
  levels: [{level:{type:Number,required:true},title:String,approvername:String,approveremail:{type:String,required:true}}]
}, {timestamps:true});
schema.index({colid:1,categorykey:1},{unique:true});
module.exports = mongoose.models.purchase2prcategoryworkflow || mongoose.model('purchase2prcategoryworkflow',schema);
