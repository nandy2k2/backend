// Address block 2 of the admission forms (field type addresspanel2): a permanent and a correspondence address.
// Each part has its own columns on the application, for example permanent_state and correspondence_pin.
const TYPE = 'addresspanel2', SAME = 'correspondence_same';
const PARTS = { permanent: 'Permanent address', correspondence: 'Correspondence address' };
const KEYS = { address: 'address', country: 'country', state: 'state', district: 'district', pin: 'PIN code' };
const COLUMNS = Object.keys(PARTS).flatMap(p => Object.keys(KEYS).map(k => `${p}_${k}`));
const LABELS = { ...Object.fromEntries(Object.entries(PARTS).flatMap(([p, title]) => Object.entries(KEYS).map(([k, l]) => [`${p}_${k}`, k === 'address' ? title : `${title.replace(' address', '')} ${l}`]))), [SAME]: 'Correspondence same as permanent' };
const text = v => String(v ?? '').trim();

// Only the columns that were sent, so a page without this block never clears a saved address.
function addressFields(body = {}) {
  const out = {};
  for (const key of COLUMNS) if (body[key] !== undefined) out[key] = text(body[key]).slice(0, 500);
  if (body[SAME] !== undefined) out[SAME] = /^yes$/i.test(text(body[SAME])) ? 'Yes' : 'No';
  if (out[SAME] === 'Yes') for (const k of Object.keys(KEYS)) if (out[`permanent_${k}`] !== undefined) out[`correspondence_${k}`] = out[`permanent_${k}`];
  return out;
}
const pinOk = (pin, country) => (!text(country) || /^india$/i.test(text(country)) ? /^\d{6}$/ : /^[A-Za-z0-9][A-Za-z0-9 -]{1,9}$/).test(text(pin));
// The first problem, or ''. An optional address may be blank, but one that is started must be complete.
function addressProblem(data, required) {
  for (const [p, title] of Object.entries(PARTS)) {
    const v = k => text(data[`${p}_${k}`]);
    if (!required && !Object.keys(KEYS).some(k => v(k))) continue;
    for (const [k, l] of Object.entries(KEYS)) if (!v(k)) return `${title}: ${l} is missing`;
    if (!pinOk(v('pin'), v('country'))) return `${title}: enter a valid PIN code`;
  }
  return '';
}
// Checks a submitted application against its form, if the form has this block.
async function submittedAddressProblem(Field, { colid, formid }, data) {
  const field = await Field.findOne({ colid, formid, type: TYPE, isactive: { $ne: 'No' } }).select('isrequired').lean();
  return field ? addressProblem(data, field.isrequired === 'Yes') : '';
}
// Both copies would write to the same columns, so a form can have the block only once.
const blockTaken = (Field, { colid, formid }, type, own) => (type === TYPE ? Field.exists({ colid, formid, type: TYPE, ...own }) : null);
module.exports = { TYPE, SAME, COLUMNS, LABELS, addressFields, addressProblem, submittedAddressProblem, blockTaken };
