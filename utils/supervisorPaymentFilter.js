// Waived fees are cleared; partial, unpaid and unlinked entries remain uncleared.
function supervisorPaymentState(row) {
  return /^(paid|waived)$/i.test(String(row.paymentstatus || '').trim()) ? 'Paid' : 'Unpaid';
}
module.exports = {supervisorPaymentState};
