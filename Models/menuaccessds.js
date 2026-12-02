const mongoose = require('mongoose');

const menuaccessdsschema = new mongoose.Schema({
  colid: {
    type: Number,
    required: [true, 'Please enter colid']
  },
  menugroup: {
    type: String,
    required: [true, 'Please enter menu group']
  },
  groupname: {
    type: String
  },
  title: {
    type: String,
    required: [true, 'Please enter title']
  },
  path: {
    type: String,
    required: [true, 'Please enter path']
  },
  role: {
    type: String,
    required: [true, 'Please enter role']
  },
  access: {
    type: String,
    enum: ['Allow', 'Deny'],
    default: 'Allow'
  },
  order: { type: Number },
  grouporder: { type: Number },
  displaytitle: { type: String, default: '' },
  groupdisplaytitle: { type: String, default: '' },
  configured2: { type: Boolean, default: false },
  user: {
    type: String
  },
  status1: {
    type: String
  },
  comments: {
    type: String
  }
}, { timestamps: true });

menuaccessdsschema.index({colid:1,role:1});
menuaccessdsschema.index({colid:1,path:1,role:1});
module.exports = mongoose.model('menuaccessds', menuaccessdsschema);
