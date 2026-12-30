// Address block 2 and 3 of the admission forms (field types addresspanel2 and addresspanel3): a permanent and a
// correspondence address. Block 3 also asks for the city.
// Each part has its own columns on the application, for example permanent_state and correspondence_pin.
const TYPES = ['addresspanel2', 'addresspanel3'], SAME = 'correspondence_same';
const PARTS = { permanent: 'Permanent address', correspondence: 'Correspondence address' };
const KEYS = { address: 'address', country: 'country', state: 'state', district: 'district', city: 'city', pin: 'PIN code' };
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
function addressProblem(data, required, type) {
  const keys = Object.entries(KEYS).filter(([k]) => k !== 'city' || type === 'addresspanel3');
  for (const [p, title] of Object.entries(PARTS)) {
    const v = k => text(data[`${p}_${k}`]);
    if (!required && !keys.some(([k]) => v(k))) continue;
    for (const [k, l] of keys) if (!v(k)) return `${title}: ${l} is missing`;
    // Block 3 lets the applicant type a place that is not in the list, so “Other” itself is not an answer.
    if (type === 'addresspanel3') for (const k of ['country', 'state', 'district']) if (/^others?$/i.test(v(k)) || !/\p{L}/u.test(v(k))) return `${title}: type the ${k} name`;
    if (!pinOk(v('pin'), v('country'))) return `${title}: enter a valid PIN code`;
  }
  return '';
}
// Checks a submitted application against its form, if the form has this block.
async function submittedAddressProblem(Field, { colid, formid }, data) {
  const field = await Field.findOne({ colid, formid, type: { $in: TYPES }, isactive: { $ne: 'No' } }).select('isrequired type').lean();
  return field ? addressProblem(data, field.isrequired === 'Yes', field.type) : '';
}
// Both blocks write to the same columns, so a form has each block once and shows only one of the two.
const blockTaken = (Field, { colid, formid }, type, own) => (TYPES.includes(type) ? Field.exists({ colid, formid, ...own, $or: [{ type }, { type: { $in: TYPES }, isactive: { $ne: 'No' } }] }) : null);
const TAKEN = 'This form already has Address block 2 or Address block 3. A form can use only one of them';
module.exports = { TYPES, TAKEN, SAME, COLUMNS, LABELS, addressFields, addressProblem, submittedAddressProblem, blockTaken };
