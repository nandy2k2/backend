const mongoose = require("mongoose");

const conductExamRoomSchema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true },
  campus: { type: String, required: true, trim: true },
  building: { type: String, required: true, trim: true },
  floor: { type: String, trim: true, default: "" },
  room: { type: String, required: true, trim: true },
  noofseats: { type: Number, required: true, min: 0 },
  blockno: { type: String, trim: true, default: "" },
  // One text for each row, front row first: S seat, X seat not in use, G empty floor.
  layout: { rows: Number, columns: Number, cells: { type: [String], default: undefined }, door: String },
  roomresourceid: { type: String, trim: true, default: "" },
  status: { type: String, enum: ["Pending", "Approved", "Rejected"], default: "Pending", index: true },
  approvalcomments: { type: String, trim: true, default: "" },
  approvedby: { type: String, trim: true, default: "" },
  approveddate: { type: String, trim: true, default: "" },
  user: { type: String, trim: true }
}, { timestamps: true });

conductExamRoomSchema.index({ colid: 1, campus: 1, building: 1, room: 1 }, { unique: true });

module.exports = mongoose.model("conductexamroomds", conductExamRoomSchema);
