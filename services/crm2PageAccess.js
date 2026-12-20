// True when a staff user may open any of the given pages: All/Sysadmin always; otherwise a role menu grant
// or an additional page grant, unless the user has a page exclusion for that page.
const Exclusion = require('../Models/userPageExclusion');
const Menu = require('../Models/menuaccessds');
const additional = require('../services/additionalAccess');
async function canOpen(actor, paths) {
  if (/^(All|Sysadmin)$/i.test(actor?.role || '')) return true;
  for (const path of paths) {
    if (await Exclusion.exists({ colid: actor.colid, userid: actor._id, role: actor.role, denied: path })) continue;
    if (await Menu.exists({ colid: actor.colid, role: actor.role, path, access: 'Allow' }) || await additional.hasPage(actor, path)) return true;
  }
  return false;
}
module.exports = { canOpen };
