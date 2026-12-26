// Contract for the three standalone finance modules (Financial Accounting & Statements,
// Budgeting & Budgetary Control, Cost Accounting & Cost Centres). They keep their own masters,
// vouchers, budgets and cost data in finledgerds and never read the older finance or budget modules.
const yesNo = ['Yes', 'No'];
const text = (key, label, required = false) => ({ key, label, type: 'text', required });
const num = (key, label, required = false, signed = false) => ({ key, label, type: 'number', required, signed });
const pick = (key, label, options, required = true) => ({ key, label, type: 'select', options, required });
const date = (key, label, required = false) => ({ key, label, type: 'date', required });

const natures = ['Asset', 'Liability', 'Capital Fund', 'Income', 'Expenditure'];
const subtypes = ['General', 'Cash', 'Bank', 'Fixed Asset', 'Investment', 'Current Asset', 'Current Liability', 'Loan', 'Salary', 'Depreciation'];
const tradingHeads = ['', 'Sales / direct income', 'Purchases', 'Direct expense', 'Stock', 'Stock adjustment'];
const voucherTypes = ['Journal', 'Payment', 'Receipt', 'Contra', 'Adjustment'];

const kinds = {
  account: { title: 'Chart of accounts', key: ['code'], fields: [text('code', 'Account code', true), text('name', 'Account name', true), pick('nature', 'Nature', natures), text('group', 'Account group'), text('schedule', 'Schedule'), pick('subtype', 'Sub type', subtypes), pick('cashflow', 'Cash flow activity', ['Operating', 'Investing', 'Financing']), num('opening', 'Opening balance'), pick('openingtype', 'Opening Dr / Cr', ['Dr', 'Cr']), pick('trading', 'Trading account head (blank = not in trading)', tradingHeads, false), pick('active', 'Active', yesNo)] },
  party: { title: 'Party master', key: ['code'], fields: [text('code', 'Party code', true), text('name', 'Party name', true), pick('partytype', 'Party type', ['Vendor', 'Customer', 'Student', 'Employee', 'Other']), text('gstin', 'GSTIN'), text('phone', 'Phone'), text('email', 'Email'), pick('active', 'Active', yesNo)] },
  voucher: { title: 'Voucher entry', key: ['financialyear', 'vouchertype', 'voucherno'], fields: [pick('vouchertype', 'Voucher type', voucherTypes), text('voucherno', 'Voucher number (blank = automatic)'), date('date', 'Voucher date', true), text('reference', 'Reference / cheque number'), text('narration', 'Narration')] },
  costcentre: { title: 'Cost centre master', key: ['code'], fields: [text('code', 'Cost centre code', true), text('name', 'Cost centre name', true), text('department', 'Department'), text('campus', 'Campus'), text('unit', 'Unit'), text('activity', 'Activity'), pick('active', 'Active', yesNo)] },
  budget: { title: 'Annual budget entry', key: ['financialyear', 'account', 'department', 'costcentre', 'project', 'budgettype'], approval: true, fields: [text('financialyear', 'Financial year (e.g. 2026-27)', true), text('account', 'Account code', true), text('department', 'Department'), text('costcentre', 'Cost centre code'), text('project', 'Project'), pick('budgettype', 'Budget type', ['Revenue', 'Capital']), num('amount', 'Budget amount', true), text('phasing', 'Monthly phasing (Even, or 12 percentages Apr to Mar)'), text('remarks', 'Remarks')] },
  revision: { title: 'Budget revision', key: ['budget', 'reason', 'change'], approval: true, fields: [text('budget', 'Budget record', true), num('change', 'Change amount (+ increase / - reduce)', true, true), text('reason', 'Reason for revision', true)] },
  commitment: { title: 'PO commitments', key: ['financialyear', 'pono', 'account'], fields: [text('financialyear', 'Financial year', true), text('pono', 'PO number', true), date('podate', 'PO date', true), text('vendor', 'Vendor'), text('account', 'Account code', true), text('department', 'Department'), text('costcentre', 'Cost centre code'), text('project', 'Project'), num('amount', 'PO amount', true), num('settled', 'Amount invoiced / settled'), pick('status', 'Status', ['Open', 'Closed'])] },
  allocation: { title: 'Allocation and apportionment rules', key: ['financialyear', 'name'], fields: [text('financialyear', 'Financial year', true), text('name', 'Rule name', true), text('source', 'Source cost centre code', true), text('costcategory', 'Only this cost category (optional)'), text('basis', 'Basis (e.g. floor area, students)', true), text('targets', 'Targets as CODE:percent, CODE:percent', true)] },
  strength: { title: 'Student strength', key: ['financialyear', 'program', 'course', 'costcentre', 'unit'], fields: [text('financialyear', 'Financial year', true), text('program', 'Programme', true), text('course', 'Course'), text('costcentre', 'Cost centre code'), text('unit', 'Unit'), num('students', 'Students', true)] },
  // Financial Accounting Dashboard only: fee accounts, payment mode accounts and bank statement lines.
  feemap: { title: 'Fee accounts', key: ['feecategory', 'feeitem'], fields: [text('feecategory', 'Fee category (blank = all)'), text('feeitem', 'Fee item (blank = all)'), text('receivable', 'Fees receivable account', true), text('income', 'Fee income account', true), text('collection', 'Collection account (cash or bank)', true), text('concession', 'Concession account', true), text('refundaccount', 'Refund account (blank = income account)'), text('costcentre', 'Cost centre code'), pick('active', 'Active', yesNo)] },
  feemode: { title: 'Payment mode accounts', key: ['paymode'], fields: [text('paymode', 'Payment mode', true), text('account', 'Cash or bank account', true)] },
  bankline: { title: 'Bank statement', key: ['account', 'date', 'deposit', 'withdrawal', 'reference', 'description'], fields: [text('account', 'Bank account code', true), date('date', 'Date', true), text('description', 'Description', true), text('reference', 'Reference / cheque number'), num('withdrawal', 'Withdrawal'), num('deposit', 'Deposit')] }
};

// Field rules shared by the server (enforced in clean()) and the page (shown inline before saving).
const codeRule = { pattern: '^[A-Za-z0-9][A-Za-z0-9_./-]{0,29}$', message: 'Use 1 to 30 letters, numbers, - _ / or . (no spaces)', upper: true };
const fyRule = { pattern: '^\\d{4}-\\d{2}$', message: 'Use the format 2026-27', fy: true };
const fieldRules = {
  receivable: codeRule, income: codeRule, collection: codeRule, concession: codeRule, refundaccount: codeRule, feecategory: { maxLength: 200 }, feeitem: { maxLength: 200 }, paymode: { maxLength: 60 }, description: { maxLength: 300 }, deposit: { min: 0, max: 1e12 }, withdrawal: { min: 0, max: 1e12 },
  code: codeRule, account: codeRule, costcentre: codeRule, source: codeRule,
  name: { minLength: 2, maxLength: 150 }, group: { maxLength: 100 }, schedule: { maxLength: 100 },
  gstin: { pattern: '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$', message: 'Enter a valid 15-character GSTIN, e.g. 29ABCDE1234F1Z5', upper: true },
  phone: { pattern: '^(\\+?91[ -]?)?[6-9][0-9]{9}$', message: 'Enter a valid 10-digit mobile number' },
  email: { pattern: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$', message: 'Enter a valid email address', lower: true },
  financialyear: fyRule, pono: { pattern: '^[A-Za-z0-9][A-Za-z0-9_./ -]{0,39}$', message: 'Use up to 40 letters, numbers, spaces, - _ / or .' },
  voucherno: { pattern: '^[A-Za-z0-9][A-Za-z0-9_./-]{0,39}$', message: 'Use up to 40 letters, numbers, - _ / or . (no spaces)' },
  reference: { maxLength: 60 }, narration: { maxLength: 500 }, remarks: { maxLength: 500 }, reason: { minLength: 5, maxLength: 500 }, basis: { minLength: 2, maxLength: 100 },
  amount: { min: 0.01, max: 1e12 }, opening: { min: 0, max: 1e12 }, settled: { min: 0, max: 1e12 }, change: { min: -1e12, max: 1e12 }, students: { min: 1, max: 1000000, integer: true }
};
for (const kind of Object.values(kinds)) for (const f of kind.fields) Object.assign(f, fieldRules[f.key] || {}, f.type === 'select' || f.type === 'date' ? { pattern: undefined, upper: undefined } : {});

const lineFields = [text('account', 'Account code', true), num('debit', 'Debit'), num('credit', 'Credit'), text('party', 'Party code'), text('department', 'Department'), text('costcentre', 'Cost centre'), text('project', 'Project'), text('campus', 'Campus'), text('activity', 'Activity'), text('program', 'Programme'), text('course', 'Course'), text('costcategory', 'Cost category'), pick('costnature', 'Direct / Indirect', ['', 'Direct', 'Indirect'], false), pick('behaviour', 'Fixed / Variable', ['', 'Variable', 'Fixed'], false), text('unit', 'Unit')];

const modules = {
  fa: {
    title: 'Financial Accounting & Statements', path: '/fa-statements/',
    setup: { accounts: 'account', parties: 'party', vouchers: 'voucher' },
    reports: {
      'trading-account': 'Trading Account', 'profit-loss': 'Profit and Loss Account', 'chart-accounts': 'Chart of Accounts-wise Report',
      'balance-sheet': 'Balance Sheet', 'income-expenditure': 'Income & Expenditure Account', 'trial-balance': 'Trial Balance (Opening, Debit, Credit and Closing)',
      'receipts-payments': 'Receipts & Payments Account', 'cash-flow': 'Cash Flow Statement (Direct and Indirect Method)', 'general-ledger': 'General Ledger Report',
      'party-ledger': 'Party-wise Ledger Report', 'day-book': 'Day Book', 'month-book': 'Month Book', 'journal-register': 'Journal Register',
      'reverse-journal-register': 'Reverse Journal Register', 'payment-register': 'Payment Register', 'receipt-register': 'Receipt Register',
      'contra-adjustment-register': 'Contra and Adjustment Voucher Register', 'bank-book': 'Bank Book', 'cash-book': 'Cash Book',
      'schedule-statements': 'Schedule-wise Financial Statements', 'comparative-statements': 'Comparative Financial Statements (Current vs Previous Year)',
      'periodic-statements': 'Monthly, Quarterly and Annual Financial Statements', 'ratios-kpi': 'Financial Ratios and KPI Reports',
      'audit-trail': 'Audit Trail / User Activity Log', 'voucher-modifications': 'Voucher Modification and Deletion Report'
    }
  },
  budget: {
    title: 'Budgeting & Budgetary Control', path: '/budget-control/',
    setup: { budgets: 'budget', revisions: 'revision', commitments: 'commitment' },
    reports: {
      'annual-budget': 'Annual Budget (Department / Cost Centre-wise)', 'revised-budget': 'Revised Budget Report', 'budget-vs-actual': 'Budget vs Actual Income & Expenditure',
      utilisation: 'Budget Utilisation Report', 'available-budget': 'Budget Balance / Available Budget Report', 'committed-expenditure': 'Committed Expenditure Report (PO-wise)',
      'uncommitted-budget': 'Uncommitted Budget Report', 'variance-analysis': 'Budget Variance Analysis', 'capital-revenue': 'Capital and Revenue Budget Reports',
      'department-utilisation': 'Department-wise Budget Utilisation', 'project-utilisation': 'Project-wise Budget Utilisation',
      performance: 'Monthly and Quarterly Budget Performance', 'approval-history': 'Budget Approval and Revision History'
    }
  },
  cost: {
    title: 'Cost Accounting & Cost Centres', path: '/cost-accounting/',
    setup: { costcentres: 'costcentre', allocations: 'allocation', strengths: 'strength' },
    reports: {
      'costcentre-ie': 'Cost Centre-wise Income & Expenditure', 'department-cost': 'Department-wise Cost Reports', 'course-cost': 'Course-wise Cost Analysis',
      'programme-surplus': 'Programme-wise Profitability / Surplus Analysis', 'category-expenditure': 'Cost Category-wise Expenditure', 'direct-indirect': 'Direct and Indirect Cost Reports',
      'fixed-variable': 'Fixed and Variable Cost Analysis', 'employee-cost': 'Employee Cost / Salary Cost by Department', 'allocation-apportionment': 'Cost Allocation and Apportionment Reports',
      'campus-activity': 'Campus-wise and Activity-wise Cost Reports', 'cost-per-student': 'Cost per Student Analysis', 'revenue-per-student': 'Revenue per Student Analysis',
      'unit-contribution': 'Unit-wise Profitability / Contribution Report'
    }
  },
  // One page and one Menu access entry for all of these.
  desk: { title: 'Financial Accounting Dashboard', path: '/financial-accounting-dashboard', single: true, setup: { feemaps: 'feemap', feemodes: 'feemode', bankstatement: 'bankline' }, reports: {} }
};

// Extra filters a report understands, shown by the page beside financial year and dates.
const reportFilters = {
  'general-ledger': ['account'], 'party-ledger': ['party'], 'cash-flow': ['method'], 'periodic-statements': ['period'], 'comparative-statements': [],
  'variance-analysis': ['threshold'], performance: ['period'], 'bank-book': ['account'], 'cash-book': ['account']
};
const commonFilters = { fa: ['department', 'costcentre', 'project'], budget: ['department', 'costcentre', 'project'], cost: ['department', 'campus', 'program'] };

function view(module, name) {
  const m = modules[module];
  if (!m) return null;
  if (m.single) return name === 'dashboard' || m.setup[name] ? { module, name, dashboard: name === 'dashboard', kind: m.setup[name], title: m.setup[name] ? kinds[m.setup[name]].title : m.title, path: m.path } : null;
  if (name === 'dashboard') return { module, name, dashboard: true, title: `${m.title} dashboard`, path: m.path + name };
  if (m.setup[name]) return { module, name, kind: m.setup[name], title: kinds[m.setup[name]].title, path: m.path + name };
  if (m.reports[name]) return { module, name, report: true, title: m.reports[name], path: m.path + name, filters: [...(reportFilters[name] || []), ...commonFilters[module]] };
  return null;
}

module.exports = { tradingHeads, kinds, lineFields, modules, view, voucherTypes, natures, subtypes };
