// Settings > Colour scheme. Reading is open, because application forms, the lead login and payment pages have no staff login.
// Saving needs a staff login that is allowed to open the Colour scheme page; the institution comes from the login token.
const ColourScheme = require("../Models/colourschemeds");
const { guard, run, fail } = require("../services/staffGuard");
const { checkScheme } = require("../services/colourSchemeRules");

exports.getColourScheme = async (req, res) => {
  try {
    const colid = Number(req.query.colid);
    if (!Number.isFinite(colid) || !colid) return res.status(400).json({ success: false, message: "colid is required" });
    const data = await ColourScheme.findOne({ colid }).select("-user -username -__v").lean();
    res.json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, message: "Unable to read the colour scheme" });
  }
};

exports.saveColourScheme = [guard(() => ["/colour-scheme"]), run(async (req, a) => {
  const saved = await ColourScheme.findOne({ colid: a.colid }).lean();
  const { data, errors } = checkScheme(req.body, saved || {});
  if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, errors);
  if (!Object.keys(data).length) throw fail("There is nothing to save");
  const row = await ColourScheme.findOneAndUpdate({ colid: a.colid }, { $set: { ...data, user: a.email, username: a.name } }, { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }).select("-user -username -__v").lean();
  return { success: true, data: row };
})];
