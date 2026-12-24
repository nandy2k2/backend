// Emails of vehicle requisitions and room bookings. They go out after the reply; a missing email configuration or a slow
// mail server never stops a booking or an approval.
const { deps } = require('./crm2DocApprovalMail'), B = require('./bookingRules'), { text } = require('./staffGuard');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NAME = { vehicle: 'Vehicle requisition', room: 'Room booking' };
function compose(r, title, line) {
  const rows = [['Request', r.requestno], [r.kind === 'vehicle' ? 'Vehicle' : r.resourcetype, [r.resourcename, r.resourcenote].filter(Boolean).join(', ')], ['When', B.span(r)], ...(r.kind === 'vehicle' ? [['Trip', `${r.pickup} to ${r.destination} (${r.triptype})`], ['Driver', [r.drivername, r.driverphone].filter(Boolean).join(', ')]] : []), ['Reason', r.reason], ['People', r.participants], ['Special requests', r.specialrequests], ['Requested by', `${r.requestername} (${r.requesteremail})`]].filter(x => text(x[1]));
  return { subject: `${NAME[r.kind]} ${r.requestno}: ${title}`, text: [line, '', ...rows.map(([a, b]) => `${a}: ${b}`)].join('\n'), html: `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:580px;margin:auto;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;color:#0f172a"><div style="padding:20px 26px;background:#1d4ed8;color:#fff;font-size:18px;font-weight:700">${esc(NAME[r.kind])}: ${esc(title)}</div><div style="padding:22px 26px"><p style="margin:0 0 14px">${esc(line)}</p><table style="width:100%;border-collapse:collapse">${rows.map(([a, b]) => `<tr><td style="padding:7px 10px 7px 0;color:#64748b;vertical-align:top;width:34%">${esc(a)}</td><td style="padding:7px 0;font-weight:600">${esc(b)}</td></tr>`).join('')}</table></div></div>` };
}
function send(r, to, title, line) {
  const list = [...new Set(to.map(p => text(p).toLowerCase()).filter(Boolean))]; if (!list.length) return Promise.resolve();
  const work = (async () => { const config = await deps.config(r.colid); if (!config) return; const m = compose(r, title, line); for (const email of list) try { await deps.send(config, { to: email, ...m }); } catch (e) { console.error('Booking email failed', e.message); } })().catch(e => console.error('Booking email failed', e.message));
  send.last = work; return work;
}
module.exports = { send, compose };
