const required = ['name', 'email', 'phone', 'password'];

function normalizeLeadUpload(row) {
  const input = Object.fromEntries(Object.entries(row).map(([key, value]) => {
    const trimmed = key.trim();
    const normalized = required.find(field => field === trimmed.toLowerCase()) || trimmed;
    return [normalized, value];
  }).filter(([, value]) => value !== null && value !== undefined && !(typeof value === 'string' && !value.trim())));
  const missing = required.filter(field => !String(input[field] ?? '').trim());
  if (missing.length) throw new Error(`Required upload fields missing: ${missing.join(', ')}`);
  return input;
}

module.exports = { normalizeLeadUpload };
