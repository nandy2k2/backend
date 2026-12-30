// Employee details of Payroll dashboard 2 > Manage employees. One list of fields drives the form, the Excel template, the export
// and the checks. Everything is kept in the user model; the login is the email.
const { text, key, num } = require('./payrollRules'), T = require('./payrollTax'), base = require('./onboardingRules');
const YN = ['Yes', 'No'], BLOOD = ['A+ve', 'A-ve', 'B+ve', 'B-ve', 'AB+ve', 'AB-ve', 'O+ve', 'O-ve'];
// key in the user model, Excel heading, label, type, options. combo: a list where another value can be typed.
const GROUPS = [
  ['Job', [['name', 'Employee Name', '', 'text'], ['regno', 'Employee ID', '', 'text'], ['email', 'Email', 'Email (login)', 'email'], ['phone', 'Phone', '', 'mobile'], ['institution', 'Institution', '', 'combo'], ['department', 'Department', '', 'combo'], ['subdepartment', 'Sub_Deparment', 'Sub department', 'combo'], ['designation', 'Designation', '', 'combo'], ['employeetype', 'EmployeeType', 'Employee type', 'combo', ['Teaching Staff', 'Admin Staff']], ['jobfamily', 'JobFamily', 'Job family', 'combo', ['Academic', 'Non-Academic']], ['employeeclassification', 'EmployeeClassification', 'Classification', 'combo', ['Vacational', 'Non Vacational']], ['hrstatus', 'hrstatus', 'HR status', 'combo', ['Probation', 'Confirmed', 'Contract', 'Notice period']], ['joiningdate', 'DateOfJoining', 'Date of joining', 'date'], ['biometricid', 'Bio Metric Id', 'Biometric ID', 'text'], ['employeecentre', 'Employee Centre', '', 'combo'], ['othercentres', 'Other Centres Associated With', '', 'text'], ['councilregistrationno', 'Council Registration No', '', 'text']]],
  ['Payroll', [['payrollapplicable', 'Applicable For Payroll', 'Applicable for payroll', 'select', YN], ['salarypaymentmode', 'SalaryPaymentMode', 'Salary payment mode', 'combo', ['NEFT', 'Bank transfer', 'Cheque', 'Cash']], ['payrolllocation', 'Payroll Location', '', 'combo'], ['paypackage', 'Pay Package', 'Pay package (yearly)', 'amount'], ['iseligibleforpf', 'Is Eligible For PF', 'Eligible for PF', 'select', YN], ['isepsapplicable', 'Is EPS Applicable', 'EPS applicable', 'select', YN], ['islwfapplicable', 'Is LWF Applicable', 'LWF applicable', 'select', YN], ['uan', 'UAN', '', 'text'], ['pfno', 'PF No', 'PF number', 'text'], ['pfjoiningdate', 'PF Dt Of Joining', 'PF joining date', 'date']]],
  ['Bank', [['bankfirstname', 'First Name As Per Bank', 'First name on the account', 'text'], ['bankmiddlename', 'Middle Name As Per Bank', 'Middle name on the account', 'text'], ['banklastname', 'Last Name As Per Bank', 'Last name on the account', 'text'], ['bankname', 'Bank Name', 'Bank', 'text'], ['bankbranchname', 'Bank Branch Name', 'Branch', 'text'], ['bankaccountno', 'Bank AC No', 'Account number', 'text'], ['ifsccode', 'IFSC Code', 'IFSC', 'text']]],
  ['Personal', [['salutation', 'Salutation', '', 'combo', ['Mr.', 'Ms.', 'Mrs.', 'Dr.', 'Prof.']], ['firstname', 'First Name', '', 'text'], ['middlename', 'Middle Name', '', 'text'], ['lastname', 'Last Name', '', 'text'], ['gender', 'Gender', '', 'select', ['Male', 'Female', 'Other']], ['dob', 'Date Of Birth', 'Date of birth', 'date'], ['bloodgroup', 'Blood Group', '', 'select', BLOOD], ['maritalstatus', 'Marital Status', '', 'select', ['Single', 'Married', 'Divorced', 'Widowed', 'Separated']], ['highestqualification', 'Highest Qualification', '', 'text'], ['qualification', 'Qualification', '', 'text']]],
  ['Family', [['fathername', 'Father Name', "Father's name", 'text'], ['fathermobile', 'Father Contact No', "Father's contact number", 'phone'], ['mothername', 'Mother Name', "Mother's name", 'text'], ['mothermobile', 'Mother Contact No', "Mother's contact number", 'phone'], ['spousename', 'Spouse Name', '', 'text'], ['spousecontactno', 'Spouse ContactNo', 'Spouse contact number', 'phone'], ['premarriagefirstname', 'Pre Marriage FirstName', 'First name before marriage', 'text'], ['premarriagemiddlename', 'PreMarriage MiddleName', 'Middle name before marriage', 'text'], ['premarriagelastname', 'Pre MarriageLastName', 'Last name before marriage', 'text'], ['nomineename', 'Nominee Name', '', 'text'], ['nomineerelation', 'Relation With Nominee', '', 'text'], ['nomineedob', 'Nominee DoB', 'Nominee date of birth', 'date']]],
  ['Contact', [['contact', 'MobileNo', 'Mobile number', 'phone'], ['emergencycontactno', 'Emergency Contact No', '', 'phone'], ['personalemail', 'Personal email', '', 'email'], ['permanentaddress', 'Permanent Addr', 'Permanent address', 'area'], ['city', 'City', '', 'text'], ['state', 'State', '', 'text'], ['pincode', 'PinCode', 'PIN code', 'pin'], ['country', 'Country', '', 'text'], ['presentaddress', 'Present Addr', 'Present address', 'area'], ['presentcity', 'Present City', '', 'text'], ['presentstate', 'Present State', '', 'text'], ['presentpincode', 'Present Pin Code', 'Present PIN code', 'pin']]],
  ['Identity', [['pan', 'PAN', '', 'text'], ['aadhar', 'AadharNo', 'Aadhaar number', 'text'], ['drivinglicenseno', 'Driving License No', 'Driving licence number', 'text'], ['passportno', 'Passport', 'Passport number', 'text'], ['electioncardno', 'ElectionCardNo', 'Election card number', 'text']]],
  ['Leaving', [['retirementage', 'Retirement Age', '', 'age'], ['expectedretirementdate', 'Expected Retirement Date', '', 'date'], ['isretired', 'IS Retired', 'Retired', 'select', YN], ['actualretirementdate', 'Actual Retirement Date', '', 'date'], ['isresigned', 'Is Resigned', 'Resigned', 'select', YN], ['resignationdate', 'Resignation Date', '', 'date'], ['lastworkingday', 'Last Working Day', '', 'date'], ['leavingreason', 'Reason For Leaving', '', 'area']]]
].map(([title, list]) => ({ title, fields: list.map(([k, header, label, type, options]) => ({ key: k, header, label: label || header, type, ...(options ? { options } : {}) })) }));
const FIELDS = GROUPS.flatMap(g => g.fields), FIELD = Object.fromEntries(FIELDS.map(f => [f.key, f])), REQUIRED = ['name', 'email', 'phone', 'department'];
const LISTED = ['institution', 'department', 'subdepartment', 'designation', 'employeecentre', 'payrolllocation', 'employeetype', 'jobfamily', 'employeeclassification', 'hrstatus'];
// The order of the employee file; the template and the export use it.
const HEADERS = ['Employee Name', 'Phone', 'Employee ID', 'Email', 'Applicable For Payroll', 'Institution', 'Department', 'hrstatus', 'Salutation', 'Bio Metric Id', 'First Name', 'Middle Name', 'Last Name', 'EmployeeType', 'Gender', 'Date Of Birth', 'Blood Group', 'Father Name', 'Mother Name', 'Father Contact No', 'Mother Contact No', 'Marital Status', 'Pre Marriage FirstName', 'PreMarriage MiddleName', 'Pre MarriageLastName', 'Spouse Name', 'Spouse ContactNo', 'Relation With Nominee', 'Nominee Name', 'Nominee DoB', 'Highest Qualification', 'Qualification', 'Permanent Addr', 'Country', 'State', 'City', 'PinCode', 'MobileNo', 'Emergency Contact No', 'Personal email', 'Present Addr', 'Present City', 'Present State', 'Present Pin Code', 'PAN', 'AadharNo', 'Driving License No', 'Passport', 'ElectionCardNo', 'SalaryPaymentMode', 'DateOfJoining', 'JobFamily', 'EmployeeClassification', 'Sub_Deparment', 'Designation', 'Payroll Location', 'Pay Package', 'Retirement Age', 'Expected Retirement Date', 'Employee Centre', 'Council Registration No', 'First Name As Per Bank', 'Middle Name As Per Bank', 'Last Name As Per Bank', 'Bank Name', 'Bank Branch Name', 'Bank AC No', 'IFSC Code', 'Is Eligible For PF', 'Is EPS Applicable', 'Is LWF Applicable', 'UAN', 'PF Dt Of Joining', 'PF No', 'Is Resigned', 'IS Retired', 'Actual Retirement Date', 'Resignation Date', 'Last Working Day', 'Reason For Leaving', 'Other Centres Associated With'];
const NONE = /^(na|n\/a|n\.a\.?|nil|none|null|-+|\.+)$/i, tidy = v => { const t = text(v).replace(/^['’]+(?=\d)/, '').replace(/\s+/g, ' ').trim(); return NONE.test(t) ? '' : t; };
// Dates of birth go back further than salary dates, so this is not the payroll date reader. Excel serial numbers may have a time part.
function dateOf(v) {
  if (v instanceof Date) return Number.isNaN(+v) ? '' : v.toISOString().slice(0, 10); let t = text(v); const m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) t = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; else if (/^\d{4,5}(\.\d+)?$/.test(t)) t = new Date((Math.floor(Number(t) + 0.001) - 25569) * 86400000).toISOString().slice(0, 10); else t = t.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return ''; const d = new Date(`${t}T00:00:00Z`); return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === t && t >= '1920-01-01' && t <= '2100-12-31' ? t : '';
}
const digits = v => v.replace(/[\s-]/g, ''), india = v => !v || /^(india|indian|in|bharat)$/i.test(v);
const PATTERN = { pan: [v => digits(v).toUpperCase(), T.PAN, 'PAN is not valid. It looks like ABCPA1234C, and the 4th letter is P for a person'], aadhar: [digits, /^[2-9]\d{11}$/, 'Aadhaar has 12 digits and does not start with 0 or 1'], uan: [digits, /^\d{12}$/, 'UAN has 12 digits'] };
// known: { field: [values in use] } so that "physics" is saved as "Physics". partial: an upload, where an empty cell keeps the saved value.
function clean(input, { today, known = {}, partial = false }) {
  const v = {}, errors = {}, warnings = [], bad = (k, m) => { errors[k] = errors[k] || m; };
  for (const f of FIELDS) v[f.key] = tidy(input?.[f.key]);
  for (const [k, from] of [['presentaddress', 'permanentaddress'], ['presentcity', 'city'], ['presentstate', 'state'], ['presentpincode', 'pincode']]) if (/^(same|same as (above|permanent).*|do|ditto)$/i.test(v[k])) v[k] = v[from];
  if (india(v.country)) v.country = v.country ? 'India' : ''; v.email = v.email.toLowerCase(); if (!v.phone) v.phone = v.contact;
  v.bloodgroup = (m => (m ? `${m[1].toUpperCase()}${/^(-|n)/i.test(m[2]) ? '-' : '+'}ve` : v.bloodgroup))(v.bloodgroup.match(/^(AB|A|B|O)\s*(\+|-|pos|neg)/i));
  if (/^(unmarried|un-married)$/i.test(v.maritalstatus)) v.maritalstatus = 'Single'; if (/^(m|f)$/i.test(v.gender)) v.gender = /^m$/i.test(v.gender) ? 'Male' : 'Female';
  for (const f of FIELDS) {
    const k = f.key, t = v[k]; if (!t) continue;
    if (t.length > (f.type === 'area' ? 500 : 150)) { bad(k, `${f.label} is too long`); continue; }
    if (f.type === 'select') { const x = f.options.find(o => key(o) === key(t)) || (f.options === YN ? (/^(y|true|1)$/i.test(t) ? 'Yes' : /^(n|false|0)$/i.test(t) ? 'No' : '') : ''); if (x) v[k] = x; else bad(k, `${f.label}: use ${f.options.join(', ')}`); }
    else if (f.type === 'combo') v[k] = [...(known[k] || []), ...(f.options || [])].find(o => key(o) === key(t)) || t;
    else if (f.type === 'date') { const d = dateOf(t); if (d) v[k] = d; else bad(k, `${f.label} is not a valid date (DD-MM-YYYY)`); }
    else if (f.type === 'email') { v[k] = t.toLowerCase(); if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;.]{2,}$/.test(t)) bad(k, `Enter a valid ${k === 'email' ? 'email' : 'personal email'}`); }
    else if (f.type === 'phone') { if (!/^\+?[\d\s()./-]{6,20}$/.test(t)) bad(k, `${f.label} is not valid`); }
    else if (f.type === 'pin') { v[k] = digits(t); if (!(india(v.country) ? /^[1-9]\d{5}$/ : /^[A-Za-z\d]{3,10}$/).test(v[k])) bad(k, `${f.label} must have 6 digits`); }
    else if (f.type === 'amount') { const n = num(t); if (n >= 0 && n <= 999999999) v[k] = String(n); else bad(k, `${f.label} must be an amount`); }
    else if (f.type === 'age') { const n = Number(t); if (!(Number.isInteger(n) && n >= 40 && n <= 80)) bad(k, 'Retirement age must be 40 to 80'); }
    if (PATTERN[k]) { v[k] = PATTERN[k][0](t); if (!PATTERN[k][1].test(v[k])) bad(k, PATTERN[k][2]); }
  }
  for (const k of REQUIRED) if (!v[k] && !(partial && k !== 'email')) bad(k, `${FIELD[k].label} is required`);
  if (v.name && !/\p{L}/u.test(v.name)) bad('name', 'Enter a valid name'); if (/@example\.com$/.test(v.email)) errors.email = 'This is the sample row. Enter the real email';
  if (v.phone && !errors.phone) { const m = base.mobileOf(v.phone, india(v.country) ? 'India' : v.country); if (m) v.phone = m; else bad('phone', 'Phone must be a 10-digit mobile number'); }
  if (v.regno && !/^[A-Za-z0-9][A-Za-z0-9 ./_-]{0,59}$/.test(v.regno)) bad('regno', 'Employee ID: use letters, numbers, space and . / _ -');
  const after = (k, from, m) => { if (v[k] && v[from] && !errors[k] && !errors[from] && v[k] < v[from]) bad(k, m); };
  for (const k of ['dob', 'nomineedob']) if (v[k] && !errors[k] && v[k] >= today) bad(k, `${FIELD[k].label} must be in the past`);
  if (v.dob && v.joiningdate && !errors.dob && !errors.joiningdate && Number(v.joiningdate.slice(0, 4)) - Number(v.dob.slice(0, 4)) < 14) bad('joiningdate', 'The joining date is too close to the date of birth');
  for (const k of ['resignationdate', 'lastworkingday', 'actualretirementdate', 'expectedretirementdate']) after(k, 'joiningdate', `${FIELD[k].label} is before the date of joining`); after('lastworkingday', 'resignationdate', 'The last working day is before the resignation date'); after('pfjoiningdate', 'dob', 'The PF joining date is before the date of birth');
  if (v.iseligibleforpf === 'No' && v.isepsapplicable === 'Yes') bad('isepsapplicable', 'EPS cannot apply without PF');
  let bank = null; const R = require('./payrollRules');
  if (v.bankaccountno) { const c = R.cleanAccount({ accountnumber: v.bankaccountno, ifsccode: v.ifsccode, bankname: v.bankname, branchname: v.bankbranchname, accountholdername: [v.bankfirstname, v.bankmiddlename, v.banklastname].filter(Boolean).join(' ') || v.name || 'Employee' }); for (const [k, to] of [['accountnumber', 'bankaccountno'], ['ifsccode', 'ifsccode'], ['bankname', 'bankname'], ['accountholdername', 'bankfirstname']]) if (c.errors[k]) bad(to, `${k === 'accountnumber' ? 'Bank account number: enter' : ''}${k === 'accountnumber' ? c.errors[k].replace(/^Enter/, '') : c.errors[k]}`); bank = c.value; v.bankaccountno = bank.accountnumber; v.ifsccode = bank.ifsccode; if (/^\d{15,}0$/.test(v.bankaccountno)) warnings.push('Check the account number: Excel changes the last digits of a number longer than 15 digits unless the cell is text'); }
  else if (v.ifsccode || v.bankname) warnings.push('No account number, so the bank account is not added');
  if (v.isresigned === 'Yes' && v.payrollapplicable === 'Yes' && v.lastworkingday && v.lastworkingday < today.slice(0, 7)) warnings.push('Resigned, but still applicable for payroll');
  for (const k of ['department', 'designation', 'institution']) if (v[k] && known[k]?.length && !known[k].some(o => key(o) === key(v[k]))) warnings.push(`New ${k}: ${v[k]}`);
  return { value: v, errors, warnings, bank: Object.keys(errors).some(k => ['bankaccountno', 'ifsccode', 'bankname', 'bankfirstname'].includes(k)) ? null : bank };
}
// The $set for the user model. An upload writes only the cells that have a value; the form also clears what was emptied.
function toUser(v, partial) {
  const set = {}; for (const f of FIELDS) { if (f.key === 'email' || (partial && !v[f.key])) continue; set[f.key] = v[f.key]; }
  if ('regno' in set && !set.regno) set.regno = 'NA'; if ('permanentaddress' in set) set.address = set.permanentaddress;
  for (const [k, to] of [['joiningdate', 'joiningdate'], ['dob', 'birthdate']]) if (k in set) set[to] = set[k] ? new Date(`${set[k]}T00:00:00Z`) : null;
  return set;
}
// Bank account, UAN and PF choices are also edited on other payroll screens, so what is saved there is shown first.
function fromUser(u, bank, tax) {
  const v = Object.fromEntries(FIELDS.map(f => [f.key, tidy(u[f.key])])); v.joiningdate = u.joiningdate ? dateOf(new Date(u.joiningdate)) : ''; v.dob = u.birthdate ? dateOf(new Date(u.birthdate)) : dateOf(u.dob) || ''; v.email = text(u.email);
  if (!v.permanentaddress) v.permanentaddress = tidy(u.address);
  if (bank) Object.assign(v, { bankname: bank.bankname, bankbranchname: bank.branchname, bankaccountno: bank.accountnumber, ifsccode: bank.ifsccode });
  if (tax) { if (tax.uan) v.uan = tax.uan; if (tax.pfnumber) v.pfno = tax.pfnumber; if (['Yes', 'No'].includes(tax.pf)) v.iseligibleforpf = tax.pf; if (tax.eps === 'No') v.isepsapplicable = 'No'; }
  return v;
}
const applicable = u => /^yes$/i.test(text(u?.payrollapplicable));
module.exports = { GROUPS, FIELDS, HEADERS, REQUIRED, LISTED, clean, toUser, fromUser, applicable, dateOf, tidy };
