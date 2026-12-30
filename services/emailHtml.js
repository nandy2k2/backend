// HTML written in the email editor: only what mail programs show safely is kept, everything else is dropped.
// Images uploaded in the editor are saved as src="image:<token>" and become inline (cid) images when the email is sent.
const { Parser } = require('htmlparser2');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const unesc = v => String(v).replace(/&(amp|lt|gt|quot|#39);/g, (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[k]));
const TOKEN = /\{\{\s*([^{}]*?)\s*\}\}/g, IMAGE = /^image:([a-f\d]{32})$/, OWNLINK = /^\{\{\s*(loginlink|applicationlink)\s*\}\}$/i;
const TAGS = new Set('p div span br b strong i em u s strike sub sup small h1 h2 h3 h4 ul ol li a img table thead tbody tfoot tr td th colgroup col caption blockquote hr font'.split(' '));
const DROP = new Set('script style head title meta link iframe object embed svg math form input button select textarea noscript template audio video canvas'.split(' ')), VOID = new Set(['br', 'img', 'hr', 'col', 'meta', 'link', 'input', 'embed']);
const STYLES = /^(color|background-color|background|font-size|font-family|font-weight|font-style|text-decoration|text-decoration-line|text-align|line-height|letter-spacing|vertical-align|width|max-width|height|display|list-style-type|table-layout|border|border-(top|right|bottom|left)|border-(collapse|spacing|radius|color|style|width)|(margin|padding)(-(top|right|bottom|left))?)$/;
const ATTRS = { font: ['color', 'face', 'size'], table: ['width', 'border', 'cellpadding', 'cellspacing', 'align', 'bgcolor'], td: ['colspan', 'rowspan', 'width', 'align', 'valign', 'bgcolor'], th: ['colspan', 'rowspan', 'width', 'align', 'valign', 'bgcolor'], tr: ['align', 'valign', 'bgcolor'], col: ['span', 'width'], img: ['width', 'height', 'align'], ol: ['start', 'type'], p: ['align'], div: ['align'] };
const BLOCK = new Set('p div h1 h2 h3 h4 ul ol li table tr blockquote hr'.split(' '));

function styleOf(value) {
  return String(value || '').split(';').map(x => { const i = x.indexOf(':'); return i < 1 ? null : [x.slice(0, i).trim().toLowerCase(), x.slice(i + 1).trim()]; })
    .filter(x => x && STYLES.test(x[0]) && x[1].length <= 160 && /^[\w\s.,%#()'"+-]+$/.test(x[1]) && !/url\s*\(|expression|var\s*\(|attr\s*\(/i.test(x[1]) && !(x[0] === 'display' && !/^(block|inline|inline-block)$/i.test(x[1])))
    .map(([k, v]) => `${k}:${v.replace(/"/g, "'")}`).join(';');
}
const linkOf = v => { const s = String(v || '').trim(); const own = OWNLINK.exec(s); return own ? `{{${own[1].toLowerCase()}}}` : /^(https?:\/\/[^\s]+|mailto:[^\s]+|tel:[+\d\s()-]+)$/i.test(s) && s.length <= 2000 ? s : ''; };

// Returns { html, text, images }. `text` is the plain version for mail programs that show no HTML.
function clean(input) {
  let html = '', text = '', skip = 0; const images = [], open = [], links = [];
  const line = () => { if (text && !text.endsWith('\n')) text += '\n'; };
  const parser = new Parser({
    onopentag(tag, a) {
      if (skip || DROP.has(tag)) { if (!VOID.has(tag)) skip += 1; return; }
      if (!TAGS.has(tag)) return;
      const out = [], put = (k, v) => out.push(` ${k}="${esc(v)}"`);
      if (tag === 'img') {
        const src = String(a.src || '').trim(), own = IMAGE.exec(src); if (!own && !/^https?:\/\/[^\s]+$/i.test(src)) return;
        if (own) images.push(own[1]); put('src', src); put('alt', String(a.alt || '').slice(0, 200)); if (a.alt) text += `[${String(a.alt).slice(0, 200)}]`;
      }
      if (tag === 'a') { const href = linkOf(a.href); if (href) { put('href', href); put('target', '_blank'); put('rel', 'noopener noreferrer'); } links.push([href, text.length]); }
      for (const k of ATTRS[tag] || []) if (/^[\w#%., -]{1,60}$/.test(String(a[k] ?? ''))) put(k, a[k]);
      const style = styleOf(a.style); if (style) put('style', style);
      html += `<${tag}${out.join('')}>`; if (!VOID.has(tag)) open.push(tag);
      if (tag === 'br') text += '\n'; else if (BLOCK.has(tag)) line(); if (tag === 'li') text += '- '; if ((tag === 'td' || tag === 'th') && text && !text.endsWith('\n')) text += '   ';
    },
    ontext(t) { if (!skip) { html += esc(t); text += t.replace(/[\s\u00a0]+/g, ' '); } },
    onclosetag(tag) {
      if (VOID.has(tag)) return; if (skip) { skip -= 1; return; } if (!TAGS.has(tag) || open[open.length - 1] !== tag) return; open.pop();
      if (tag === 'a') { const [href, at] = links.pop() || []; if (href && !text.slice(at).includes(href)) text += ` (${href})`; }
      html += `</${tag}>`; if (BLOCK.has(tag)) { line(); if (/^(p|h\d|table|ul|ol|blockquote)$/.test(tag)) text += '\n'; }
    }
  }, { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true });
  parser.write(String(input || '')); parser.end(); while (open.length) html += `</${open.pop()}>`;
  return { html: html.trim(), text: text.replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+(?!-)/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), images: [...new Set(images)] };
}
// A message saved before the editor existed, as HTML.
const fromText = body => String(body || '').split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\{\{\s*(loginlink|applicationlink)\s*\}\}/gi, '<a href="{{$1}}">{{$1}}</a>').replace(/\n/g, '<br>')}</p>`).join('');
const tokens = s => [...String(s).matchAll(TOKEN)].map(m => m[1].toLowerCase()), hrefs = html => [...html.matchAll(/ href="([^"]*)"/g)].map(m => unesc(m[1]));
// Details are put in, escaped. Inside a web address they are also made safe for an address.
function fill(html, values) {
  const get = k => values[k.toLowerCase()] ?? '';
  return html.replace(/ href="([^"]*)"/g, (_, h) => { const href = unesc(h), own = OWNLINK.exec(href), to = own ? get(own[1]) : href.replace(TOKEN, (x, k) => encodeURIComponent(get(k))); return to ? ` href="${esc(to)}"` : ''; })
    .replace(TOKEN, (_, k) => esc(get(k)))
    .replace(/<p(?=[ >])([^>]*?)(?: style="([^"]*)")?>/g, (_, a, s) => `<p${a} style="margin:0 0 12px${s ? `;${s}` : ''}">`)
    .replace(/<img ([^>]*?)(?: style="([^"]*)")?>/g, (_, a, s) => `<img ${a} style="max-width:100%;border:0${s ? `;${s}` : ''}">`);
}
// `change(token)` gives the address to use; an image that no longer exists is left out.
const images = (html, change) => html.replace(/<img [^>]*src="image:([a-f\d]{32})"[^>]*>/g, (tag, t) => { const to = change(t); return to ? tag.replace(`image:${t}`, to) : ''; });
// Links go through `base` so clicks are counted, and a 1-pixel image counts opens.
function track(html, base, token) {
  const links = [], out = html.replace(/ href="(https?:[^"]*)"/gi, (_, h) => ` href="${esc(`${base}/link/${token}/${links.push(unesc(h)) - 1}`)}"`);
  return { links, html: out.replace('</body>', `<img src="${esc(`${base}/open/${token}`)}" width="1" height="1" alt="" style="display:block;border:0"></body>`) };
}
module.exports = { clean, fromText, fill, images, track, tokens, hrefs, esc };
