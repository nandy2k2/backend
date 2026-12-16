const mongoose = require('mongoose');
const schema = new mongoose.Schema({ colid: Number, owner: String, configid: String, key: String }, { timestamps: true });
schema.index({ colid: 1, owner: 1 }, { unique: true });
module.exports = mongoose.model('neplmsavatarprofileds', schema);
