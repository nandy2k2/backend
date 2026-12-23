// Runs an existing controller and returns its answer, so it can be checked before it is sent on.
const fail = (message, status) => Object.assign(Error(message), { status });
module.exports = (handler, req, body) => new Promise((resolve, reject) => {
  const q = Object.create(req, { body: { value: body }, user: { value: undefined } }), res = { statusCode: 200, status(n) { this.statusCode = n; return this; }, set() { return this; }, json(d) { if (this.statusCode >= 400) reject(fail(d?.message || 'This could not be done', this.statusCode >= 500 ? 502 : this.statusCode)); else resolve(d); return this; } };
  Promise.resolve(handler(q, res)).catch(reject);
});
