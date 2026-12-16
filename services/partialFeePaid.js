exports.scope = { paid: { $gt: 0 }, balance: { $gt: 0 }, feetransferretired: { $ne: true } };
exports.apply = query => ({ ...query, ...exports.scope });
