const text = value => String(value ?? '').trim();
const isPaid = row => /^(paid|success|successful)$/i.test(text(row.paymentstatus)) || (!/^(failed|failure|pending|initiated|cancelled|not required)$/i.test(text(row.paymentstatus)) && Number(row.paidamount) > 0);
const isSubmitted = row => /^(applied|submitted|admitted|approved|accepted|enrolled)$/i.test(text(row.applicationstatus)) || isPaid(row) || /^enrolled$/i.test(text(row.enrollmentstatus));
const isAttempted = row => /^(initiated|failed|failure|cancelled|processing|inprocess|in progress)$/i.test(text(row.paymentstatus)) || !!text(row.paymentrefno) || !!(row.paymentdetails && Object.keys(row.paymentdetails).length);
const isUnpaid = row => !isPaid(row) && (Number(row.applicationfeeamount) > 0 || /^(pending|initiated|failed|failure|cancelled|unpaid|not paid|processing|inprocess|in progress)$/i.test(text(row.paymentstatus)));
const metrics = {
  total: () => true, submitted: isSubmitted, paid: isPaid,
  initiatedUnpaid: row => isUnpaid(row) && isAttempted(row),
  notInitiatedUnpaid: row => isUnpaid(row) && !isAttempted(row)
};
module.exports = { isPaid, isSubmitted, isAttempted, isUnpaid, metrics };
