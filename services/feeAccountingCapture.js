const mongoose = require('mongoose');

const installed = Symbol.for('campus.feeAccountingCapture.installed');
const methods = ['insertOne', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace', 'bulkWrite', 'deleteOne', 'deleteMany', 'findOneAndDelete'];

function installFeeAccountingCapture(service, Collection = mongoose.Collection) {
  if (typeof service?.requestSweep !== 'function') throw new TypeError('Accounting service.requestSweep is required');
  const proto = Collection.prototype;
  if (Object.prototype.hasOwnProperty.call(proto, installed)) return;
  Object.defineProperty(proto, installed, { value: true });
  const wake = () => {
    try { Promise.resolve(service.requestSweep()).catch(() => {}); }
    catch { /* Wakeups are hints; the periodic sweep is the durable fallback. */ }
  };
  for (const method of methods) {
    const original = proto[method];
    if (typeof original !== 'function') continue;
    proto[method] = function (...args) {
      if ((this.name || this.collectionName) !== 'ledgerstuds') return original.apply(this, args);
      let result;
      try { result = original.apply(this, args); }
      catch (error) { wake(); throw error; }
      // Failed bulk operations may have committed a subset of their writes.
      return Promise.resolve(result).then(value => { wake(); return value; }, error => { wake(); throw error; });
    };
  }
}

module.exports = { installFeeAccountingCapture };
