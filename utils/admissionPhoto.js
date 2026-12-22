// The Photo an applicant uploads on the Smart admission form, linked to the person: the CRM 2 lead (photo on the lead,
// which admission copies to the student user) and the student user created straight from an application.
const { PHOTO } = require('./admissionDocuments');
const text = v => String(v ?? '').trim();
const escape = v => text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Latest uploaded photo, or ''. Only web addresses are accepted.
const photoOf = application => {
  const docs = (Array.isArray(application?.documents) ? application.documents : []).filter(d => PHOTO.test(text(d?.documenttype)) && /^https?:\/\//i.test(text(d?.url)));
  return docs.length ? text(docs[docs.length - 1].url) : '';
};
// Never blocks saving an application. An application opened from CRM 2 updates its own lead. Otherwise the lead must have
// the same email and phone, and a photo it already has is kept, because that form is public.
async function linkPhoto(application) {
  try {
    const url = photoOf(application), colid = Number(application?.colid);
    if (!url || !colid) return false;
    const { Lead } = require('../Models/crm2ds');
    let query;
    if (application.crmleadid) query = { _id: application.crmleadid, colid, photo: { $ne: url } };
    else {
      const phonekey = text(application.phone).replace(/\D/g, '').slice(-10);
      if (!text(application.email) || phonekey.length < 10) return false;
      query = { colid, email: new RegExp(`^${escape(application.email)}$`, 'i'), phonekey: new RegExp(`${phonekey}$`), photo: { $in: [null, ''] } };
    }
    const r = await Lead.updateOne(query, { $set: { photo: url } });
    return r.modifiedCount > 0;
  } catch (e) { console.warn('Applicant photo not linked to the lead:', e.message); return false; }
}
module.exports = { photoOf, linkPhoto };
