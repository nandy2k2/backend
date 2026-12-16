const clean = value => String(value || '').trim();
exports.enrich = (rows, users) => {
  const institutions = new Map();
  for (const user of users) {
    const email = clean(user.email).toLowerCase();
    if (!institutions.has(email)) institutions.set(email, new Set());
    if (clean(user.institution)) institutions.get(email).add(clean(user.institution));
  }
  return rows.map(row => {
    const matches = institutions.get(clean(row.submittedby).toLowerCase());
    return { ...row, institution: clean(row.institution) || (matches?.size === 1 ? [...matches][0] : 'Institution not specified') };
  });
};
