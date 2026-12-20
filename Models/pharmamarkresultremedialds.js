const mongoose=require('mongoose');
// Remedial processed results: same shape as pharmamarkresultds, kept apart so Regular and Remedial results of one exam never overwrite each other.
const base=require('./pharmamarkresultds');
const schema=base.schema.clone();
module.exports=mongoose.models.pharmamarkresultremedialds||mongoose.model('pharmamarkresultremedialds',schema);
