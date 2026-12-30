// Build an email-safe HTML version of a Daily Buzz edition and send it via Resend.
// Runs inside GitHub Actions (which CAN reach api.resend.com, unlike the publish sandbox).
//
// Subscribers source (in priority order):
//   1. Firestore project "Research" — if BUZZ_BOT_EMAIL + BUZZ_BOT_PASSWORD are set, sign in as the
//      read-only "buzz bot" Firebase user (keyless; org blocks service-account keys) and send to every
//      buzz_subscribers doc with status == 'active'. Each gets its own one-click unsubscribe link
//      (research.beitouroots.com/unsubscribe.html?id=<docId>&e=<email>).
//   2. Fallback: BUZZ_SUBSCRIBERS (comma-separated) with a mailto unsubscribe.
//
// Env: RESEND_API_KEY (required), BUZZ_BOT_EMAIL + BUZZ_BOT_PASSWORD (optional, keyless Firestore read), BUZZ_SUBSCRIBERS (fallback).
// Arg: edition "am" | "pm".
import { readFileSync } from 'node:fs';
import { parse } from 'node-html-parser';

const EDITION = (process.argv[2] || process.env.EDITION || 'am').toLowerCase();
const isAM = EDITION === 'am';
const KEY = process.env.RESEND_API_KEY;
const SITE = 'https://research.beitouroots.com';
const FROM = 'The Daily Buzz <support@beitouroots.com>';
const SUPPORT_UNSUB = 'mailto:support@beitouroots.com?subject=Unsubscribe';

if (!KEY) { console.error('Missing RESEND_API_KEY'); process.exit(1); }

// ---------- subscribers (keyless: sign in as the read-only buzz-bot Firebase user) ----------
// These two are PUBLIC project identifiers (NOT secrets): the web apiKey + projectId.
const WEB_API_KEY = 'AIzaSyAyeLq_FvnrMLVb41_p0v1PILqW7geGA4M';
const PROJECT_ID = 'beitou-roots-research';

async function botIdToken(email, password) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${WEB_API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!j.idToken) throw new Error('bot sign-in failed: ' + JSON.stringify(j.error || j));
  return j.idToken;
}

async function fromFirestore() {
  const token = await botIdToken(process.env.BUZZ_BOT_EMAIL, process.env.BUZZ_BOT_PASSWORD);
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: 'buzz_subscribers' }],
      where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'active' } } },
    }}),
  });
  if (!r.ok) throw new Error('Firestore query failed: ' + r.status + ' ' + await r.text());
  const out = await r.json();
  return (out || []).filter(x => x.document).map(x => ({
    id: x.document.name.split('/').pop(),
    email: ((x.document.fields?.email?.stringValue) || '').trim().toLowerCase(),
  })).filter(s => s.email);
}

async function getSubscribers() {
  // TEST MODE: send to this one address only and never touch the subscriber list.
  if (process.env.BUZZ_TEST_TO) { console.log('TEST MODE: one recipient only.'); return [{ id: null, email: process.env.BUZZ_TEST_TO.trim().toLowerCase() }]; }
  if (process.env.BUZZ_BOT_EMAIL && process.env.BUZZ_BOT_PASSWORD) {
    try { const s = await fromFirestore(); console.log(`Loaded ${s.length} active subscriber(s) from Firestore.`); return s; }
    catch (e) { console.error('Firestore load failed, falling back to BUZZ_SUBSCRIBERS:', e.message); }
  }
  const list = (process.env.BUZZ_SUBSCRIBERS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return list.map(email => ({ id: null, email }));
}

let RAW = await getSubscribers();
// dedupe by email (first wins)
const seen = new Set();
const SUBS = RAW.filter(s => (seen.has(s.email) ? false : (seen.add(s.email), true)));
if (!SUBS.length) { console.error('No subscribers; nothing to send.'); process.exit(0); }

// SAFETY CIRCUIT-BREAKER: refuse to mass-send if the list suddenly balloons (junk/abuse signups,
// email-bomb). A sane ceiling for early growth; the run fails loudly (red X in Actions) so Mel
// notices and can purge junk in the admin console. Raise SEND_CAP deliberately as the list grows.
const SEND_CAP = 1000;
if (SUBS.length > SEND_CAP) {
  console.error(`ABORT: ${SUBS.length} active subscribers exceeds SEND_CAP ${SEND_CAP}. Possible abuse/junk signups. NOT sending. Review admin.html; if this is legit growth, raise SEND_CAP in send-buzz.mjs.`);
  process.exit(1);
}

// ---------- brand (mirrors the website: morning = sunshine yellow fills + gold text; afternoon = violet) ----------
const ACCENT = isAM ? '#c8870f' : '#a98cf5';      // readable accent TEXT (gold / violet)
const SUN    = isAM ? '#ffc400' : '#9b7bf0';       // bright highlight FILL (BUZZ box)
const BTN_BG = isAM ? '#ffc400' : '#7B4ADB';       // CTA button fill (sunshine / violet)
const BTN_TX = isAM ? '#14161b' : '#ffffff';       // CTA button text (dark on yellow / white on violet)
// Surfaces: morning = light, afternoon = the site's dark palette.
const C = isAM
  ? { page:'#eee9dd', panel:'#ffffff', cube:'#f6f3ec', cubeTx:'#14161b', line:'#14161b', shadow:'#14161b', ink:'#14161b', body:'#2f343c', sub:'#5f6675', muted:'#6b7280', faint:'#9aa1ab', chip:'#d8d4c8', up:'#13864a', down:'#cf3a20' }
  : { page:'#0a0d13', panel:'#11161f', cube:'#0d1119', cubeTx:'#9b7bf0', line:'#2c3648', shadow:'#000000', ink:'#eef2f9', body:'#d3dae6', sub:'#8b95a7', muted:'#8b95a7', faint:'#8b95a7', chip:'#2c3648', up:'#3ddc84', down:'#ff7a66' };
// Outlook desktop can ignore CSS backgrounds, so dark surfaces also get a bgcolor attribute.
const bg = (c) => (isAM ? '' : ` bgcolor="${c}"`);
const HEAD_X = isAM ? '' : '<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark">';
const NAME   = isAM ? 'Morning' : 'Afternoon';
const TIME   = isAM ? '6 AM' : '2 PM';

const root = parse(readFileSync(new URL('../../index.html', import.meta.url), 'utf8'));
const ed = root.querySelector(isAM ? '#ed-morning' : '#ed-afternoon');
if (!ed) { console.error('Edition not found in index.html'); process.exit(1); }

const txt = (el) => (el ? el.structuredText.replace(/\s+/g, ' ').trim() : '');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Masthead bits
const dateStr = txt(ed.querySelector('.subline b')) || '';
const tiles = ed.querySelectorAll('.tile').map(t => ({
  lbl: txt(t.querySelector('.t-lbl')),
  val: txt(t.querySelector('.t-val')),
  chg: txt(t.querySelector('.t-chg')),
  up: !!t.querySelector('.t-chg.up'),
}));

// Story cards (.vector) + Big Brain (.anchor)
const cards = ed.querySelectorAll('.vector, .anchor').map(card => {
  const head = card.querySelector('.vhead, h2');
  const tag = card.querySelector('.vtag');
  const bullets = card.querySelectorAll('.blist li').map(li => txt(li)).filter(Boolean);
  const sources = card.querySelectorAll('.sources a.chip').map(a => ({ name: txt(a), href: a.getAttribute('href') || SITE }));
  return { tag: txt(tag), head: txt(head), bullets, sources, anchor: card.classList.contains('anchor') };
});

// ---- email-safe HTML (tables + inline styles, themed per edition via C above) ----
let tileRows = '';
for (let i = 0; i < tiles.length; i += 3) {
  tileRows += `<tr>${tiles.slice(i, i + 3).map(t => `
    <td align="center" valign="top" width="33%" style="padding:5px;">
      <a href="${SITE}" style="text-decoration:none;color:inherit;display:block;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"${bg(C.panel)} style="border:2px solid ${C.line};background:${C.panel};box-shadow:3px 3px 0 ${C.shadow};">
        <tr><td align="center" style="padding:8px 4px;font-family:'Courier New',monospace;">
          <div style="font-size:10px;letter-spacing:.06em;color:${C.muted};text-transform:uppercase;">${esc(t.lbl)}</div>
          <div style="font-size:16px;font-weight:bold;color:${C.ink};margin:3px 0;">${esc(t.val)}</div>
          <div style="font-size:11px;font-weight:bold;color:${t.up ? C.up : C.down};">${esc(t.chg)}</div>
        </td></tr>
      </table>
      </a>
    </td>`).join('')}</tr>`;
}

const cardBlocks = cards.map((c, i) => {
  const num = c.anchor ? '🧠' : String(i + 1).padStart(2, '0');
  const bullets = c.bullets.map(b => `<li style="margin:0 0 8px;line-height:1.5;">${esc(b)}</li>`).join('');
  const srcs = c.sources.length ? `<div style="margin-top:10px;font-family:'Courier New',monospace;font-size:11px;">${c.sources.map(s => `<a href="${esc(s.href)}" style="color:${ACCENT};text-decoration:none;border:1px solid ${C.chip};padding:3px 7px;margin-right:5px;display:inline-block;">${esc(s.name)}</a>`).join('')}</div>` : '';
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"${bg(C.panel)} style="margin:0 0 18px;border:2px solid ${C.line};background:${C.panel};box-shadow:6px 6px 0 ${C.shadow};">
    <tr>
      <td valign="top" width="54" align="center"${bg(c.anchor ? SUN : C.cube)} style="padding:18px 0;border-right:2px solid ${C.line};background:${c.anchor ? SUN : C.cube};font-family:'Arial Black',Arial,sans-serif;font-weight:bold;font-size:18px;color:${c.anchor ? '#14161b' : C.cubeTx};">${num}</td>
      <td valign="top" style="padding:16px 18px;">
        <div style="font-family:'Courier New',monospace;font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:${ACCENT};font-weight:bold;margin-bottom:6px;">${esc(c.tag)}</div>
        <div style="font-family:Arial,sans-serif;font-weight:bold;font-size:18px;color:${C.ink};line-height:1.25;margin-bottom:10px;">${esc(c.head)}</div>
        <ul style="margin:0;padding-left:18px;font-family:Arial,sans-serif;font-size:14px;color:${C.body};">${bullets}</ul>
        ${srcs}
      </td>
    </tr>
  </table>`;
}).join('');

const subject = `${isAM ? '☕' : '🍸'} ${NAME} Buzz — ${dateStr}`;
const preheader = `Your ${NAME.toLowerCase()} markets readout, as of ${TIME} Pacific.`;

// {{UNSUB}} is replaced per recipient with their own unsubscribe link.
const htmlTemplate = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${HEAD_X}</head>
<body${bg(C.page)} style="margin:0;padding:0;background:${C.page};">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"${bg(C.page)} style="background:${C.page};"><tr><td align="center" style="padding:18px 10px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;">
  <tr><td style="font-family:'Courier New',monospace;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:${C.ink};padding:0 0 10px;">
    <a href="${SITE}" style="background:#7B4ADB;color:#fff;padding:3px 7px;font-weight:bold;text-decoration:none;">$</a><a href="${SITE}" style="text-decoration:none;color:${C.ink};"> Beitou Roots <span style="color:${C.up};">Research</span></a>
  </td></tr>
  <tr><td${bg(C.panel)} style="background:${C.panel};border:2px solid ${C.line};box-shadow:8px 8px 0 ${C.shadow};padding:24px;">
    <div style="font-family:'Courier New',monospace;font-size:11px;letter-spacing:.2em;text-transform:uppercase;margin-bottom:8px;"><a href="${SITE}" style="text-decoration:none;color:${ACCENT};">${isAM ? '☕ Your 6 AM jolt' : '🍸 The closing-bell rundown'}</a></div>
    <div style="font-family:'Arial Black',Arial,sans-serif;font-weight:bold;font-size:34px;text-transform:uppercase;line-height:${isAM ? '1' : '1.5'};"><a href="${SITE}" style="text-decoration:none;color:${C.ink};">${NAME} </a><a href="${SITE}" style="background:${SUN};color:#14161b;padding:2px 8px;text-decoration:none;">Buzz</a></div>
    <div style="font-family:'Courier New',monospace;font-size:12px;margin-top:12px;"><a href="${SITE}" style="text-decoration:none;color:${C.sub};">📅 <b style="color:${C.ink};">${esc(dateStr)}</b> &nbsp;·&nbsp; as of ${TIME} Pacific &nbsp;·&nbsp; ${isAM ? 'pre-market' : 'market close'}</a></div>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 4px;">${tileRows}</table>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 0;"><tr><td align="center">
      <a href="${SITE}" style="display:inline-block;background:${BTN_BG};color:${BTN_TX};font-family:Arial,sans-serif;font-weight:bold;font-size:16px;text-decoration:none;padding:14px 28px;border:2px solid ${C.line};box-shadow:4px 4px 0 ${C.shadow};">▶ Play the audio &amp; read it on the web</a>
    </td></tr></table>
  </td></tr>

  <tr><td style="padding:22px 0 0;">${cardBlocks}</td></tr>

  <tr><td style="font-family:Arial,sans-serif;font-size:12px;color:${C.muted};padding:8px 4px 30px;text-align:center;line-height:1.6;">
    You're receiving The Daily Buzz from Beitou Roots Research.<br>
    <a href="${SITE}" style="color:${ACCENT};">Read online</a> &nbsp;·&nbsp; <a href="{{UNSUB}}" style="color:${C.muted};">Unsubscribe</a><br>
    <span style="color:${C.faint};">Beitou Roots, Inc.</span>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;

// ---- send via Resend (one message per subscriber so each has its own unsubscribe) ----
let ok = 0, fail = 0;
for (const sub of SUBS) {
  const webUnsub = sub.id ? `${SITE}/unsubscribe.html?id=${encodeURIComponent(sub.id)}&e=${encodeURIComponent(sub.email)}` : null;
  const clickUnsub = webUnsub || `${SUPPORT_UNSUB}%20${encodeURIComponent(sub.email)}`;
  // Gmail/Apple "Unsubscribe" header: prefer the one-click web page, always offer the mailto too.
  const listUnsub = webUnsub ? `<${webUnsub}>, <${SUPPORT_UNSUB}%20${encodeURIComponent(sub.email)}>` : `<${SUPPORT_UNSUB}%20${encodeURIComponent(sub.email)}>`;
  const body = {
    from: FROM,
    to: [sub.email],
    subject,
    html: htmlTemplate.replace('{{UNSUB}}', clickUnsub),
    headers: { 'List-Unsubscribe': listUnsub },
  };
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    // This repo's run logs are public: never print a subscriber's address.
    if (r.ok) { ok++; }
    else { fail++; console.error(`FAILED for recipient ${ok + fail} of ${SUBS.length}: HTTP ${r.status}`); }
  } catch (e) { fail++; console.error(`ERROR for recipient ${ok + fail} of ${SUBS.length}: ${e.name}`); }
}
console.log(`Done. sent=${ok} failed=${fail} edition=${EDITION} subject="${subject}"`);
if (fail) process.exit(1);
