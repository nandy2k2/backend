const text = value => String(value ?? '').trim();
const exact = value => new RegExp(`^${text(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');

async function ensureUploadMasters(input, colid, { masterModels, Address }) {
  for (const kind of ['source', 'leadgroup']) {
    const name = text(input[kind]);
    if (!name) continue;
    const filter = { colid, namekey: name.toLowerCase() };
    let row = await masterModels[kind].findOne({ colid, $or: [{ namekey: filter.namekey }, { name: exact(name) }] }).lean();
    if (!row) {
      try {
        row = await masterModels[kind].findOneAndUpdate(filter, { $setOnInsert: { ...filter, name, status: 'Active', createdby: text(input.user) } }, { upsert: true, new: true, runValidators: true }).lean();
      } catch (err) {
        if (err.code !== 11000) throw err;
        row = await masterModels[kind].findOne(filter).lean();
        if (!row) throw err;
      }
    }
    input[kind] = row.name;
  }
  const country = text(input.country), state = text(input.state), city = text(input.city);
  if ((state || city) && !country) throw new Error('Country is required when uploading state or city');
  if (city && !state) throw new Error('State is required when uploading city');
  if (!country) return;
  const query = { colid, country: exact(country), ...(state ? { state: exact(state) } : {}), ...(city ? { city: exact(city) } : {}) };
  if (await Address.exists(query)) return;
  const filter = { colid, countrykey: country.toLowerCase(), statekey: state.toLowerCase(), citykey: city.toLowerCase() };
  try {
    // Partial hierarchy nodes retain blank descendants; never invent a city/state.
    await Address.updateOne(filter, { $setOnInsert: { ...filter, country, state, city, user: text(input.user) } }, { upsert: true });
  } catch (err) {
    if (err.code !== 11000 || !await Address.exists(filter)) throw err;
  }
}
module.exports = { ensureUploadMasters };
