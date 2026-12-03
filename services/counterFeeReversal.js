function reversalItems(receipt) {
  const items = receipt.items || [];
  const grouped = new Map();
  let total = 0;
  for (const item of items) {
    const amount = Math.round(Number(item.paidamount) * 100);
    if (!/^[a-f\d]{24}$/i.test(String(item.ledgerid)) || !Number.isSafeInteger(amount) || amount <= 0) throw Error('Receipt has an invalid ledger link or amount');
    total += amount;
    grouped.set(String(item.ledgerid), (grouped.get(String(item.ledgerid)) || 0) + amount);
  }
  if (!items.length || total !== Math.round(Number(receipt.totalpaid) * 100)) throw Error('Receipt item amounts do not match its total');
  return [...grouped].map(([id, paise]) => ({id, amount: paise / 100}));
}
module.exports = {reversalItems};
