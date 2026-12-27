// One promotion made in Academic coordinator dashboard 2: who was moved, from where and to where, so that it can be undone.
const mongoose = require('mongoose'), place = { semester: String, section: String, academicyear: String };
const row = new mongoose.Schema({ studentid: { type: mongoose.Schema.Types.ObjectId, required: true }, name: String, regno: String, program: String, programcode: String, cancelled: { type: Boolean, default: false }, from: place, to: place }, { _id: false });
const schema = new mongoose.Schema({ colid: { type: Number, required: true }, source: { type: String, enum: ['Screen', 'Excel', 'Enrollment change'], default: 'Screen' }, includecancelled: { type: Boolean, default: false }, rows: [row], user: String, username: String, undoneat: Date, undoneby: String, undonecount: Number }, { timestamps: true });
schema.index({ colid: 1, createdAt: -1 });
module.exports = mongoose.models.coordinatorpromotionds || mongoose.model('coordinatorpromotionds', schema);
