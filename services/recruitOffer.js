const { Offer, Candidate } = require('../Models/recruitdashds'), R = require('./recruitRules'), { fail, text } = R;
// The candidate's answer, from the private link or entered by staff for a signed paper copy.
async function reply(o, { accept, signature, reason, by, staff = false }) {
  if (o.status !== 'Sent') throw fail(o.status === 'Withdrawn' ? 'This offer is withdrawn' : `This offer is already ${o.status.toLowerCase()}`, 409); if (!staff && o.replyby < R.today()) throw fail(`The date to reply, ${R.showDay(o.replyby)}, is over. Please contact the institution.`, 409); if (accept && !staff && text(signature).length < 3) throw fail('Type your full name to accept', 400, { errors: { signature: 'Type your full name to accept' } }); if (!accept && !text(reason)) throw fail('Write the reason', 400, { errors: { reason: 'Write the reason' } });
  const status = accept ? 'Accepted' : 'Declined'; if (!(await Offer.updateOne({ _id: o._id, status: 'Sent' }, { $set: { status, respondedat: new Date(), signature: R.line(signature).slice(0, 120), reason: text(reason).slice(0, 1000) } })).modifiedCount) throw fail('This offer has changed. Reload the page.', 409);
  await Candidate.updateOne({ _id: o.candidateid, colid: o.colid, status: 'Offered' }, { $set: { status }, $push: { history: { at: new Date(), by, action: `Offer ${status.toLowerCase()}`, note: text(reason).slice(0, 500) } } }); return { status, message: accept ? 'Offer accepted' : 'Offer declined' };
}
module.exports = { reply };
