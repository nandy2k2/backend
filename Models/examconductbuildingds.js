const mongoose = require("mongoose");
// Exam conduct dashboard > Room master: buildings with their floors. The rooms are in conductexamroomds.
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true },
  campus: { type: String, required: true, trim: true },
  building: { type: String, required: true, trim: true },
  floors: [{ type: String, trim: true }],
  user: { type: String, trim: true }
}, { timestamps: true });
schema.index({ colid: 1, campus: 1, building: 1 }, { unique: true });
module.exports = mongoose.model("examconductbuildingds", schema);
