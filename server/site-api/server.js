// The website's own small server ("site API"), separate from the cruise API.
// It keeps the website's internal data: for now the testimonials (admin →
// Testimonials tab). Plain Node, no packages to install.
//
// Runs on the VPS as the systemd service "site-api" (~/apps/site-api), on
// 127.0.0.1:3100. Caddy sends https://worldschoolingjourneys.com/site-api/*
// here (server/Caddyfile.site), so the admin page talks to it on its own
// address: no extra domain, no CORS.
//
// Data: ~/apps/site-api/data/testimonials.json. Every change first copies the
// previous file into data/backups/ (the last 100 are kept). On the very first
// start the file is created from seed/testimonials.json (the testimonials the
// website had on 2026-11-02).
//
// Login: the admin page's staff login (the cruise API's ADMIN_PASSWORD) gives a
// signed token. This server only checks that signature, with the same
// JWT_SECRET (read from ~/apps/site-api/.env, copied from the cruise API's .env
// on the server). It never sees or stores the password.
//
//   POST   /site-api/pictures  { folder, data, name? } staff login: a picture uploaded in the admin (pictures.js) -> { url }
//   GET    /site-api/pictures/:folder/:file           public: that picture (cached for a year; every upload gets a new name)
//   GET    /site-api/picture-swaps                    public: the land trip pictures changed in the page picture editor (picture-swaps.js)
//   PUT    /site-api/picture-swaps/:trip              staff login: { swaps: [{ original, url, header? }] } = that trip's whole list
//   GET    /site-api/coming-soon                      public: the Coming Soon trips shown in the carousel (coming-soon.js)
//   GET    /site-api/coming-soon?all=1                staff login: every Coming Soon trip, shown or not
//   POST   /site-api/coming-soon                      staff login: add one { name, show, photoData?, shareData? }
//   PUT    /site-api/coming-soon/:id                  staff login: change name / show / order / photo (the slug never changes)
//   DELETE /site-api/coming-soon/:id                  staff login: delete it (kept in the file as deletedAt; sign-ups untouched)
//   GET    /site-api/coming-soon/photo/:file          public: an uploaded Coming Soon photo
//   GET    /site-api/coming-soon/trip/:slug           public: one trip (not deleted) for its page, coming-soon-trip.html
//   GET    /site-api/coming-soon/link/:slug           public: the link-preview page of /coming-soon/<slug> (Caddy sends preview robots here)
//   GET    /site-api/health
//   GET    /site-api/testimonials[?category=cruise]   public
//   POST   /site-api/testimonials                     staff login
//   PUT    /site-api/testimonials/:id                 staff login
//   DELETE /site-api/testimonials/:id                 staff login
//   POST   /site-api/signups                          public (the /black-friday waitlist form)
//   GET    /site-api/signups[?campaign=black-friday-2026]   staff login
//   DELETE /site-api/signups/:id                      staff login
//   POST   /site-api/messages                         public (the "Send A Message" form; partner / jobs / press / general)
//   GET    /site-api/messages[?reason=jobs]           staff login
//   PATCH  /site-api/messages/:id  { handled }        staff login
//   DELETE /site-api/messages/:id                     staff login
//   GET    /site-api/bf-email/info                   staff login: the sale trips + codes, is email set up
//   GET    /site-api/bf-email/preview/:signupId       staff login: { subject, html } of that family's email
//   POST   /site-api/bf-email/test   { to, signupId? } staff login: a [Test] copy to any address (nothing is marked)
//   POST   /site-api/bf-email/send/:signupId          staff login: the real email for the trips not emailed yet, then marked
//   GET    /site-api/preview/cruises/:slug, /preview/journeys/:slug   public: link-preview page for Facebook/WhatsApp/...
//          robots only (Caddy @previewBot sends them here); that cruise's own title, description and picture (preview.js)
//   GET    /site-api/unsubscribe?id=&t=               public: "Unsubscribe me" page (a button, so link scanners can't unsubscribe anyone)
//   POST   /site-api/unsubscribe?id=&t=               public: unsubscribes (the button, or a mail app's one-click Unsubscribe)
//
// A sign-up (data/signups.json): { id, campaign, name, email, trips: [{ slug, title }], createdAt, updatedAt,
//   emailed?: [{ slug, code, at }], unsubscribedAt? }  (emailed = the Black Friday code emails sent to them, one entry per trip;
//   unsubscribedAt = they clicked Unsubscribe in one of those emails: never emailed again)
// The Black Friday email itself: bf-email.js (design + which trips have a code). Sending: smtp.js.
//
// A testimonial: { id, name, fullText, shortVersion, category, featured, carousel, photo?, sortOrder, createdAt, updatedAt }
'use strict';
const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { renderBlackFridayEmail, saleTripsFor, SALE_TRIPS } = require('./bf-email');
const { sendMail, mailConfig } = require('./smtp');
const { createPreview } = require('./preview');
const CS = require('./coming-soon');
const PIC = require('./pictures');
const SWAP = require('./picture-swaps');

const CATEGORIES = ['cruise', 'land_trip', 'port_excursion', 'austria_retreat'];
const MAX_BODY = 200 * 1024;
const KEEP_BACKUPS = 100;

// ---------- storage: one JSON file per collection ----------
function createStore(dataDir, name, seedFile) {
  const file = path.join(dataDir, `${name}.json`);
  const backups = path.join(dataDir, 'backups');
  let rows = null;
  let queue = Promise.resolve();

  async function load() {
    if (rows) return rows;
    await fsp.mkdir(backups, { recursive: true });
    if (!fs.existsSync(file)) {
      const seed = seedFile && fs.existsSync(seedFile) ? await fsp.readFile(seedFile, 'utf8') : '[]';
      await fsp.writeFile(file, seed);
    }
    rows = JSON.parse(await fsp.readFile(file, 'utf8'));
    return rows;
  }
  // fn edits the rows and returns what to answer with; a falsy answer (not
  // found) means nothing changed. Changes run one at a time; the old file is backed up, the new one is
  // written to a temp file and renamed over it, so a crash can't leave half a file.
  function change(fn) {
    const run = queue.then(async () => {
      const current = await load();
      const next = JSON.parse(JSON.stringify(current));
      const result = fn(next);
      if (!result) return result;   // nothing found to change: no backup, no write
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      await fsp.copyFile(file, path.join(backups, `${name}-${stamp}.json`));
      const tmp = `${file}.tmp`;
      await fsp.writeFile(tmp, JSON.stringify(next, null, 1));
      await fsp.rename(tmp, file);
      rows = next;
      const old = (await fsp.readdir(backups)).filter((f) => f.startsWith(`${name}-`)).sort();
      await Promise.all(old.slice(0, Math.max(0, old.length - KEEP_BACKUPS)).map((f) => fsp.unlink(path.join(backups, f))));
      return result;
    });
    queue = run.catch(() => {});
    return run;
  }
  return { load, change };
}

// ---------- staff login check (HS256 token from the cruise API's /auth/login) ----------
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
function verifyToken(token, secret, now = Date.now()) {
  if (!token || !secret) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    if (header.alg !== 'HS256') return false;
    const expected = Buffer.from(b64url(crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest()));
    const given = Buffer.from(parts[2]);
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return false;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    if (typeof payload.exp === 'number' && payload.exp * 1000 < now) return false;
    return payload.role === 'cruise-team';
  } catch {
    return false;
  }
}

// ---------- testimonials ----------
const clip = (v, max) => (typeof v === 'string' ? v : '').trim().slice(0, max);
function validateTestimonial(body) {
  const name = clip(body.name, 120);
  const fullText = clip(body.fullText, 10000);
  const shortVersion = clip(body.shortVersion, 1000);
  const category = clip(body.category, 40);
  if (!name) return { error: 'Name is required.' };
  if (!fullText && !shortVersion) return { error: 'Add the full text, the short version, or both.' };
  if (!CATEGORIES.includes(category)) return { error: 'Pick a type: Cruise, Land Trip, Port Excursion or Austria Retreat.' };
  const value = { name, fullText, shortVersion, category };
  // "Featured" = one of our best (admin star): shown first on the website. Left as it
  // was when a save doesn't mention it; new testimonials start not featured.
  // "carousel" = picked to show in the website carousels (admin "Carousel" switch). Same rules.
  for (const key of ['featured', 'carousel']) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'boolean') return { error: `${key} must be true or false.` };
    value[key] = body[key];
  }
  // "photo" (since 2026-12-12) = a picture uploaded in the admin (POST /site-api/pictures, folder testimonials), not shown
  // on the website yet. Same rules: left as it was when a save doesn't mention it; '' (or null) removes it.
  if (body.photo !== undefined) {
    const photo = body.photo === null ? '' : body.photo;
    if (typeof photo !== 'string' || (photo && !/^\/site-api\/pictures\/testimonials\/[a-z0-9-]+-[0-9a-f]{8}\.(webp|jpg|png)$/.test(photo))) return { error: 'The photo must be a picture uploaded in the admin.' };
    value.photo = photo;
  }
  return { value };
}
const bySortOrder = (a, b) => a.sortOrder - b.sortOrder || String(a.createdAt).localeCompare(String(b.createdAt));

// ---------- sign-ups from public forms (the Black Friday waitlist page) ----------
// One list per campaign. The same email signing up again for the same campaign updates
// their entry (new name, trips added) instead of making a second one.
const CAMPAIGNS = ['black-friday-2026'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SIGNUPS_PER_HOUR = 20;   // per visitor (IP address): enough for a family, not for a bot
function validateSignup(body) {
  const campaign = clip(body.campaign, 60);
  if (!CAMPAIGNS.includes(campaign)) return { error: 'Unknown sign-up list.' };
  const name = clip(body.name, 120);
  const email = clip(body.email, 200).toLowerCase();
  if (!name) return { error: 'Please add your name.' };
  if (!EMAIL_RE.test(email)) return { error: 'Please add a valid email address.' };
  if (!Array.isArray(body.trips) || !body.trips.length) return { error: 'Please pick at least one trip.' };
  const trips = [];
  for (const t of body.trips.slice(0, 30)) {
    const slug = clip(t && t.slug, 60), title = clip(t && t.title, 150);
    if (!/^[a-z0-9-]+$/.test(slug) || !title) return { error: 'Please pick the trips from the list.' };
    if (!trips.some((x) => x.slug === slug)) trips.push({ slug, title });
  }
  return { value: { campaign, name, email, trips } };
}

// ---------- contact form messages (admin -> Messages, since 2026-11-12) ----------
// The "Send A Message" form (js/contact-form.js) still emails the right inbox through the cruise API; after that
// it also saves Partnership / Work With Us / Press / General Question messages here, so the team has a list.
// Cruise and land trip questions aren't saved (they go to booking@ / landtrips@ as before).
// A message (data/messages.json): { id, reason, name, email, message, page, handled, createdAt, updatedAt }
const MESSAGE_REASONS = ['partner', 'jobs', 'press', 'general'];
function validateMessage(body) {
  const reason = clip(body.reason, 20);
  if (!MESSAGE_REASONS.includes(reason)) return { error: 'This kind of message isn\'t saved here.' };
  const name = clip(body.fullName || body.name, 120);
  const email = clip(body.email, 200).toLowerCase();
  const message = clip(body.message, 5000);
  if (!name) return { error: 'Please add your name.' };
  if (!EMAIL_RE.test(email)) return { error: 'Please add a valid email address.' };
  if (!message) return { error: 'Please write a message.' };
  return { value: { reason, name, email, message, page: clip(body.page, 200) } };
}

// ---------- HTTP ----------
// Black Friday code emails: the sale trips a sign-up picked that haven't been emailed yet
const BF_CAMPAIGN = 'black-friday-2026';
const SEND_GAP_MS = 2000;   // at least this long between two real emails, so the mail server isn't flooded
function bfDue(row) {
  if (row.campaign !== BF_CAMPAIGN || row.unsubscribedAt) return [];
  const done = new Set((row.emailed || []).map((e) => e.slug));
  return saleTripsFor(row.trips).filter((slug) => !done.has(slug));
}

// each sign-up's unsubscribe link carries a signature, so nobody can unsubscribe someone else by guessing
const SITE_URL = 'https://worldschoolingjourneys.com';
const unsubToken = (secret, id) => crypto.createHmac('sha256', String(secret)).update('unsub:' + id).digest('base64url').slice(0, 24);
const unsubUrl = (secret, id) => `${SITE_URL}/site-api/unsubscribe?id=${encodeURIComponent(id)}&t=${unsubToken(secret, id)}`;
function unsubPage(title, body, form) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title></head>
<body style="margin:0;background:#f4f1e9;font-family:'Segoe UI',Arial,sans-serif;color:#152230;">
<div style="max-width:520px;margin:60px auto;background:#fffdf7;border:1px solid #e2ddd0;border-radius:14px;padding:32px 28px;text-align:center;">
<div style="font-family:Georgia,serif;font-size:22px;font-weight:700;margin-bottom:12px;">${esc(title)}</div>
<p style="font-size:16px;line-height:1.6;margin:0 0 20px;">${esc(body)}</p>${form || ''}
<p style="font-size:14px;margin:22px 0 0;"><a href="${SITE_URL}" style="color:#708F53;font-weight:700;">worldschoolingjourneys.com</a></p></div></body></html>`;
}

// Booking Request Sandbox (frontend/sandbox.html): the practice page may only email these addresses (SANDBOX_EMAIL_TO in .env,
// comma separated, e.g. the owner's own test inbox). Empty = sandbox emails switched off.
const sandboxAddresses = (env = process.env) => String(env.SANDBOX_EMAIL_TO || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const SANDBOX_PER_HOUR = 60;

function createServer({ dataDir, seedDir, secret, mail = mailConfig(), mailer = sendMail, preview = createPreview(), sandboxTo = sandboxAddresses(), sandboxPerHour = SANDBOX_PER_HOUR }) {
  const testimonials = createStore(dataDir, 'testimonials', seedDir && path.join(seedDir, 'testimonials.json'));
  const signups = createStore(dataDir, 'signups', null);
  const messages = createStore(dataDir, 'messages', null);
  const comingSoon = createStore(dataDir, 'coming-soon', seedDir && path.join(seedDir, 'coming-soon.json'));
  const swaps = createStore(dataDir, 'picture-swaps', null);
  // sign-ups per visitor in the last hour (kept in memory only)
  const recent = new Map();
  const sandboxSent = new Map();   // sandbox emails per visitor in the last hour (memory only)
  function tooMany(req) {
    // Caddy passes the visitor's address in X-Forwarded-For (the last entry is the one Caddy saw)
    const ip = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress || '?';
    const hourAgo = Date.now() - 3600e3;
    const times = (recent.get(ip) || []).filter((t) => t > hourAgo);
    times.push(Date.now()); recent.set(ip, times);
    if (recent.size > 5000) for (const [k, v] of recent) if (v[v.length - 1] < hourAgo) recent.delete(k);
    return times.length > SIGNUPS_PER_HOUR;
  }

  // emails go out one at a time, at least SEND_GAP_MS apart; a family being emailed can't be emailed twice at once
  const sending = new Set();
  let mailQueue = Promise.resolve(), lastSent = 0;
  function paced(job) {
    const run = mailQueue.then(async () => {
      const wait = lastSent + SEND_GAP_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      // a mail server refusal goes back to the admin page word for word (502), not as a generic error
      try { return await job(); } catch (err) {
        console.error(new Date().toISOString(), 'email not sent:', err.message);   // shows in: sudo journalctl -u site-api
        throw Object.assign(err, { status: err.status || 502 });
      } finally { lastSent = Date.now(); }
    });
    mailQueue = run.catch(() => {});
    return run;
  }

  function send(res, status, body) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(body));
  }
  function readBody(req, max = MAX_BODY) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > max) { reject(Object.assign(new Error('Too much data.'), { status: 413 })); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
        catch { reject(Object.assign(new Error('That wasn\'t valid JSON.'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }
  const isStaff = (req) => verifyToken((req.headers.authorization || '').replace(/^Bearer /, ''), secret);

  async function handle(req, res) {
    const url = new URL(req.url, 'http://local');
    const p = url.pathname.replace(/\/+$/, '');
    if (p === '/site-api/health' && req.method === 'GET') return send(res, 200, { ok: true });

    // link previews for cruise / back-to-back pages (preview.js)
    const pv = p.match(/^\/site-api\/preview\/(cruises|journeys)\/([^/]{1,200})$/);
    if (pv && (req.method === 'GET' || req.method === 'HEAD')) {
      let slug; try { slug = decodeURIComponent(pv[2]); } catch { slug = ''; }
      const html = await preview(pv[1], slug);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=600', 'X-Content-Type-Options': 'nosniff' });
      return res.end(req.method === 'HEAD' ? undefined : html);
    }

    // unsubscribe link from the Black Friday emails (public; checked by the link's signature)
    if (p === '/site-api/unsubscribe' && (req.method === 'GET' || req.method === 'POST')) {
      const html = (status, page) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(page); };
      if (url.searchParams.get('test')) return html(200, unsubPage('This was a test email', 'Nothing was changed. In the real emails this link unsubscribes the family.'));
      const id = String(url.searchParams.get('id') || ''), t = String(url.searchParams.get('t') || '');
      const good = /^[A-Za-z0-9-]{1,64}$/.test(id) && t.length === 24 && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(unsubToken(secret, id)));
      if (!good) return html(400, unsubPage('Link not recognized', 'This unsubscribe link looks incomplete. Please use the link from the email, or contact us through our website.'));
      if (req.method === 'GET') {
        const row = (await signups.load()).find((r) => r.id === id);
        if (row && row.unsubscribedAt) return html(200, unsubPage('You’re unsubscribed', 'You won’t get any more Black Friday emails from us.'));
        return html(200, unsubPage('Unsubscribe?', 'Stop getting emails about our Black Friday sale?',
          `<form method="post" action="/site-api/unsubscribe?id=${encodeURIComponent(id)}&amp;t=${t}"><button type="submit" style="font:inherit;font-size:16px;font-weight:700;background:#708F53;color:#fff;border:0;border-radius:6px;padding:12px 26px;cursor:pointer;">Yes, unsubscribe me</button></form>`));
      }
      await new Promise((resolve) => { req.resume(); req.on('end', resolve); req.on('error', resolve); });   // the form / one-click body isn't needed
      await signups.change((rows) => { const r = rows.find((x) => x.id === id); if (!r || r.unsubscribedAt) return null; r.unsubscribedAt = new Date().toISOString(); return r; });
      return html(200, unsubPage('You’re unsubscribed', 'You won’t get any more Black Friday emails from us. Sorry to see you go!'));
    }

    // Booking Request Sandbox: practice emails ("[Sandbox]" in the subject), only ever to the SANDBOX_EMAIL_TO addresses.
    // GET says whether it's on (and to which addresses, so the page can offer them); POST sends one email.
    if (p === '/site-api/sandbox/email') {
      if (req.method === 'GET') return send(res, 200, { on: !!(mail && sandboxTo.length), to: sandboxTo });
      if (req.method !== 'POST') return send(res, 405, { message: 'Use POST.' });
      if (!sandboxTo.length) return send(res, 503, { message: 'Sandbox emails are switched off (SANDBOX_EMAIL_TO is empty on the website server).' });
      const ip = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress || '?';
      const hourAgo = Date.now() - 3600e3, times = (sandboxSent.get(ip) || []).filter((t) => t > hourAgo);
      if (times.length >= sandboxPerHour) return send(res, 429, { message: `That's ${sandboxPerHour} sandbox emails this hour. Try again later.` });
      const body = await readBody(req);
      const to = String(body.to || sandboxTo[0]).trim().toLowerCase();
      if (!sandboxTo.includes(to)) return send(res, 400, { message: 'The sandbox can only email the test addresses set on the website server.' });
      const replyTo = sandboxTo.includes(String(body.replyTo || '').trim().toLowerCase()) ? String(body.replyTo).trim() : '';
      const subject = clip(body.subject, 180), text = clip(body.text, 20000), html = String(body.html || '').slice(0, 150000);
      if (!subject || (!text && !html)) return send(res, 400, { message: 'A sandbox email needs a subject and a message.' });
      const note = 'Sent by the Booking Request Sandbox: practice only, not a real booking.';
      times.push(Date.now()); sandboxSent.set(ip, times);
      // threading: the page gives each email its own Message-ID and points replies at the email they answer
      const msgId = (v) => (/^<[^<>\s@]{1,120}@[^<>\s@]{1,120}>$/.test(String(v || '')) ? String(v) : '');
      const references = String(body.references || '').split(/\s+/).map(msgId).filter(Boolean).slice(-20).join(' ');
      await paced(() => mailer(mail, { to, replyTo, fromName: clip(body.fromName, 80) || 'Booking Request Sandbox',
        messageId: msgId(body.messageId), inReplyTo: msgId(body.inReplyTo), references,
        // "Re: [Sandbox] ..." keeps the same subject as the email it answers (Gmail threads only on matching subjects)
        subject: /^re:\s*/i.test(subject) ? `Re: [Sandbox] ${subject.replace(/^re:\s*/i, '')}` : `[Sandbox] ${subject}`,
        text: `${text || 'Open this email in an app that shows HTML.'}\n\n${note}`,
        html: `${html || `<pre style="font-family:inherit;white-space:pre-wrap">${text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</pre>`}<p style="font-size:12px;color:#8a8370;margin-top:24px">${note}</p>` }));
      return send(res, 200, { ok: true, to });
    }

    // ---- Pictures uploaded in the admin (pictures.js): cruise/journey headers, host, port and cabin photos ----
    if (p === '/site-api/pictures' && req.method === 'POST') {
      if (!isStaff(req)) return send(res, 401, { message: 'Please log in again.' });
      const { value, error } = PIC.validatePicture(await readBody(req, 4500 * 1024));
      if (error) return send(res, 400, { message: error });
      return send(res, 201, { url: await PIC.savePicture(dataDir, value) });
    }
    const pic = p.match(/^\/site-api\/pictures\/([a-z-]+)\/([^/]{1,100})$/);
    if (pic && (req.method === 'GET' || req.method === 'HEAD')) {
      const file = PIC.picturePath(dataDir, pic[1], pic[2]);
      if (!file) return send(res, 404, { message: 'Picture not found.' });
      res.writeHead(200, { 'Content-Type': PIC.TYPES[file.split('.').pop()], 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
      return res.end(req.method === 'HEAD' ? undefined : await fsp.readFile(file));
    }

    // ---- Picture swaps (picture-swaps.js): land trip pictures changed in the page picture editor ----
    if (p === '/site-api/picture-swaps' && req.method === 'GET') {
      return send(res, 200, (await swaps.load()).map(SWAP.publicRow));
    }
    const swapTrip = p.match(/^\/site-api\/picture-swaps\/([^/]{1,80})$/);
    if (swapTrip && req.method === 'PUT') {
      if (!isStaff(req)) return send(res, 401, { message: 'Please log in again.' });
      const { value, error } = SWAP.validateSwaps(swapTrip[1], await readBody(req));
      if (error) return send(res, 400, { message: error });
      await swaps.change((rows) => { const keep = rows.filter((r) => r.trip !== swapTrip[1]); rows.length = 0; rows.push(...keep, ...value); return true; });
      return send(res, 200, value.map(SWAP.publicRow));
    }

    // ---- Coming Soon trips (coming-soon.js): public list, admin list + add/edit, photos, share-link pages ----
    if (p === '/site-api/coming-soon' && req.method === 'GET') {
      const rows = (await comingSoon.load()).filter((t) => !t.deletedAt).sort(CS.bySort);   // deleted trips are kept in the file only
      if (url.searchParams.get('all')) {
        if (!isStaff(req)) return send(res, 401, { message: 'Please log in again.' });
        return send(res, 200, rows);
      }
      return send(res, 200, rows.filter((t) => t.show).map(CS.publicView));
    }
    const csPhoto = p.match(/^\/site-api\/coming-soon\/photo\/([^/]{1,100})$/);
    if (csPhoto && (req.method === 'GET' || req.method === 'HEAD')) {
      const file = CS.photoPath(dataDir, csPhoto[1]);
      if (!file) return send(res, 404, { message: 'Photo not found.' });
      const type = { webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png' }[file.split('.').pop()];
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
      return res.end(req.method === 'HEAD' ? undefined : await fsp.readFile(file));
    }
    // one trip for its own page (coming-soon-trip.html at /coming-soon/<slug>): any trip not deleted, shown in the carousel or not
    const csTrip = p.match(/^\/site-api\/coming-soon\/trip\/([a-z0-9-]{1,80})$/);
    if (csTrip && req.method === 'GET') {
      const t = (await comingSoon.load()).find((r) => r.slug === csTrip[1] && !r.deletedAt);
      return t ? send(res, 200, CS.publicView(t)) : send(res, 404, { message: 'This trip is no longer available.' });
    }
    const csLink = p.match(/^\/site-api\/coming-soon\/link\/([a-z0-9-]{1,80})$/);
    if (csLink && (req.method === 'GET' || req.method === 'HEAD')) {
      const trip = (await comingSoon.load()).find((t) => t.slug === csLink[1] && !t.deletedAt) || null;
      res.writeHead(trip ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' });
      return res.end(req.method === 'HEAD' ? undefined : CS.linkPage(trip, csLink[1]));
    }
    const csOne = p.match(/^\/site-api\/coming-soon\/([A-Za-z0-9-]{1,80})$/);
    if ((p === '/site-api/coming-soon' && req.method === 'POST') || (csOne && req.method === 'PUT')) {
      if (!isStaff(req)) return send(res, 401, { message: 'Please log in again.' });
      const { value, error } = CS.validateComingSoon(await readBody(req, 1600 * 1024), { partial: req.method === 'PUT' });
      if (error) return send(res, 400, { message: error });
      const now = new Date().toISOString();
      const { photoFile, shareFile, ...fields } = value;
      if (req.method === 'POST') {
        let created;
        await comingSoon.change((rows) => {
          const slug = CS.newSlug(fields.name, rows);
          created = { id: `cs-${slug}`, slug, name: fields.name, photo: null, photoPosition: fields.photoPosition || '', show: fields.show !== false,
            sortOrder: fields.sortOrder ?? rows.reduce((m, r) => Math.max(m, r.sortOrder || 0), 0) + 10, createdAt: now, updatedAt: now };
          rows.push(created); return created;
        });
        if (photoFile) {
          const photo = await CS.savePhoto(dataDir, created.slug, photoFile);
          const sharePhoto = shareFile ? await CS.savePhoto(dataDir, created.slug, shareFile, '-share') : null;
          created = await comingSoon.change((rows) => { const t = rows.find((r) => r.id === created.id); if (!t) return null; t.photo = photo; t.sharePhoto = sharePhoto; return t; });
        }
        return send(res, 201, created);
      }
      const existing = (await comingSoon.load()).find((t) => t.id === csOne[1] && !t.deletedAt);
      if (!existing) return send(res, 404, { message: 'Coming Soon trip not found.' });
      const photo = photoFile ? await CS.savePhoto(dataDir, existing.slug, photoFile) : undefined;
      const sharePhoto = photoFile && shareFile ? await CS.savePhoto(dataDir, existing.slug, shareFile, '-share') : null;
      const row = await comingSoon.change((rows) => {
        const t = rows.find((r) => r.id === csOne[1] && !r.deletedAt);
        if (!t) return null;
        // the slug never changes; a new photo starts centered
        Object.assign(t, fields, photo ? { photo, sharePhoto, photoPosition: fields.photoPosition || '' } : {}, { updatedAt: now });
        return t;
      });
      return row ? send(res, 200, row) : send(res, 404, { message: 'Coming Soon trip not found.' });
    }
    // Delete (staff login): the trip disappears from the admin, the carousel and its share link. It stays in the data file
    // marked deletedAt, so its slug is never given to a new trip (its sign-ups would attach to that one) and it can be undone
    // by removing deletedAt in data/coming-soon.json. Its sign-ups (cruise API) are not touched.
    if (csOne && req.method === 'DELETE') {
      if (!isStaff(req)) return send(res, 401, { message: 'Please log in again.' });
      const gone = await comingSoon.change((rows) => {
        const t = rows.find((r) => r.id === csOne[1] && !r.deletedAt);
        if (!t) return null;
        t.deletedAt = new Date().toISOString(); t.show = false; return t;
      });
      return gone ? send(res, 200, { ok: true }) : send(res, 404, { message: 'Coming Soon trip not found.' });
    }

    if (p === '/site-api/testimonials' && req.method === 'GET') {
      const category = url.searchParams.get('category');
      if (category && !CATEGORIES.includes(category)) return send(res, 400, { message: 'Unknown category.' });
      const rows = (await testimonials.load()).filter((t) => !category || t.category === category).sort(bySortOrder);
      return send(res, 200, rows);
    }

    // public sign-up form
    if (p === '/site-api/signups' && req.method === 'POST') {
      const body = await readBody(req);
      if (body.website) return send(res, 201, { ok: true });   // honeypot filled in = a bot: pretend it worked, save nothing
      if (tooMany(req)) return send(res, 429, { message: 'Too many sign-ups from this connection. Please try again in an hour.' });
      const { value, error } = validateSignup(body);
      if (error) return send(res, 400, { message: error });
      const now = new Date().toISOString();
      await signups.change((rows) => {
        const same = rows.find((r) => r.campaign === value.campaign && r.email === value.email);
        if (same) {
          same.name = value.name;
          value.trips.forEach((t) => { if (!same.trips.some((x) => x.slug === t.slug)) same.trips.push(t); });
          same.updatedAt = now; return same;
        }
        const row = { id: crypto.randomUUID(), ...value, createdAt: now, updatedAt: now };
        rows.push(row); return row;
      });
      return send(res, 201, { ok: true });
    }
    // contact form messages: saved by anyone (the form), listed / marked handled / deleted by staff
    if (p === '/site-api/messages' && req.method === 'POST') {
      const body = await readBody(req);
      if (body.website) return send(res, 201, { ok: true });   // honeypot
      if (tooMany(req)) return send(res, 429, { message: 'Too many messages from this connection. Please try again in an hour.' });
      const { value, error } = validateMessage(body);
      if (error) return send(res, 400, { message: error });
      const now = new Date().toISOString();
      await messages.change((rows) => { const row = { id: crypto.randomUUID(), ...value, handled: false, createdAt: now, updatedAt: now }; rows.push(row); return row; });
      return send(res, 201, { ok: true });
    }
    const msgOne = p.match(/^\/site-api\/messages\/([A-Za-z0-9-]{1,64})$/);
    if ((p === '/site-api/messages' && req.method === 'GET') || (msgOne && (req.method === 'PATCH' || req.method === 'DELETE'))) {
      if (!isStaff(req)) return send(res, 401, { message: 'Please log in again.' });
      if (req.method === 'GET') {
        const reason = url.searchParams.get('reason');
        const rows = (await messages.load()).filter((r) => !reason || r.reason === reason)
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        return send(res, 200, rows);
      }
      if (req.method === 'PATCH') {
        const body = await readBody(req);
        if (typeof body.handled !== 'boolean') return send(res, 400, { message: 'handled must be true or false.' });
        const row = await messages.change((rows) => { const r = rows.find((x) => x.id === msgOne[1]); if (!r) return null; r.handled = body.handled; r.updatedAt = new Date().toISOString(); return r; });
        return row ? send(res, 200, row) : send(res, 404, { message: 'Message not found.' });
      }
      const gone = await messages.change((rows) => { const i = rows.findIndex((r) => r.id === msgOne[1]); if (i < 0) return false; rows.splice(i, 1); return true; });
      return gone ? send(res, 200, { ok: true }) : send(res, 404, { message: 'Message not found.' });
    }

    // the lists, for the admin page
    const signup = p.match(/^\/site-api\/signups\/([A-Za-z0-9-]{1,64})$/);
    if ((p === '/site-api/signups' && req.method === 'GET') || (signup && req.method === 'DELETE')) {
      if (!isStaff(req)) return send(res, 401, { message: 'Please log in again.' });
      if (req.method === 'GET') {
        const campaign = url.searchParams.get('campaign');
        const rows = (await signups.load()).filter((r) => !campaign || r.campaign === campaign)
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
          .map((r) => ({ ...r, bfDue: bfDue(r) }));
        return send(res, 200, rows);
      }
      const gone = await signups.change((rows) => {
        const i = rows.findIndex((r) => r.id === signup[1]);
        if (i < 0) return false;
        rows.splice(i, 1); return true;
      });
      return gone ? send(res, 200, { ok: true }) : send(res, 404, { message: 'Sign-up not found.' });
    }

    // Black Friday code emails (admin → Black Friday → Email the Codes)
    if (p.startsWith('/site-api/bf-email/')) {
      if (!isStaff(req)) return send(res, 401, { message: 'Please log in again.' });
      if (p === '/site-api/bf-email/info' && req.method === 'GET') {
        return send(res, 200, { mailReady: !!mail, trips: Object.entries(SALE_TRIPS).map(([slug, t]) => ({ slug, title: t.title, dates: t.dates, code: t.code, saving: t.saving })) });
      }
      const preview = p.match(/^\/site-api\/bf-email\/preview\/([A-Za-z0-9-]{1,64})$/);
      if (preview && req.method === 'GET') {
        const row = (await signups.load()).find((r) => r.id === preview[1]);
        if (!row) return send(res, 404, { message: 'Sign-up not found.' });
        const due = bfDue(row);
        const msg = renderBlackFridayEmail({ name: row.name, trips: due.length ? due : row.trips }, { unsubscribeUrl: unsubUrl(secret, row.id) });
        if (!msg) return send(res, 404, { message: 'None of their trips has a code yet.' });
        return send(res, 200, { subject: msg.subject, html: msg.html, due });
      }
      if (p === '/site-api/bf-email/test' && req.method === 'POST') {
        const body = await readBody(req);
        const row = body.signupId && (await signups.load()).find((r) => r.id === body.signupId);
        // a real family's email if one is picked, otherwise every sale trip
        const msg = renderBlackFridayEmail({ name: row ? row.name : 'Friend', trips: row ? row.trips : Object.keys(SALE_TRIPS) }, { test: true, unsubscribeUrl: `${SITE_URL}/site-api/unsubscribe?test=1` });
        if (!msg) return send(res, 400, { message: 'None of their trips has a code yet.' });
        await paced(() => mailer(mail, { to: clip(body.to, 200), subject: msg.subject, text: msg.text, html: msg.html, unsubscribe: msg.unsubscribe }));
        return send(res, 200, { ok: true, subject: msg.subject });
      }
      const real = p.match(/^\/site-api\/bf-email\/send\/([A-Za-z0-9-]{1,64})$/);
      if (real && req.method === 'POST') {
        const id = real[1];
        if (sending.has(id)) return send(res, 409, { message: 'Already being sent.' });
        sending.add(id);
        try {
          const row = (await signups.load()).find((r) => r.id === id);
          if (!row) return send(res, 404, { message: 'Sign-up not found.' });
          const due = bfDue(row);
          if (!due.length) return send(res, 409, { message: 'Nothing to send: already emailed, or none of their trips has a code yet.' });
          const msg = renderBlackFridayEmail({ name: row.name, trips: due }, { unsubscribeUrl: unsubUrl(secret, row.id) });
          await paced(() => mailer(mail, { to: row.email, subject: msg.subject, text: msg.text, html: msg.html, unsubscribe: msg.unsubscribe }));
          const at = new Date().toISOString();
          const saved = await signups.change((rows) => {
            const r = rows.find((x) => x.id === id);
            if (!r) return null;
            r.emailed = (r.emailed || []).concat(due.map((slug) => ({ slug, code: SALE_TRIPS[slug].code, at })));
            return r;
          });
          return send(res, 200, saved ? { ...saved, bfDue: bfDue(saved) } : { ok: true });
        } finally { sending.delete(id); }
      }
      return send(res, 404, { message: 'Not found.' });
    }

    const one = p.match(/^\/site-api\/testimonials\/([A-Za-z0-9-]{1,64})$/);
    const isWrite = (p === '/site-api/testimonials' && req.method === 'POST') || (one && (req.method === 'PUT' || req.method === 'DELETE'));
    if (!isWrite) return send(res, 404, { message: 'Not found.' });
    if (!isStaff(req)) return send(res, 401, { message: 'Please log in again.' });

    if (req.method === 'DELETE') {
      const gone = await testimonials.change((rows) => {
        const i = rows.findIndex((t) => t.id === one[1]);
        if (i < 0) return false;
        rows.splice(i, 1); return true;
      });
      return gone ? send(res, 200, { ok: true }) : send(res, 404, { message: 'Testimonial not found.' });
    }

    const { value, error } = validateTestimonial(await readBody(req));
    if (error) return send(res, 400, { message: error });
    const now = new Date().toISOString();
    if (req.method === 'POST') {
      const row = await testimonials.change((rows) => {
        const t = { id: crypto.randomUUID(), featured: false, carousel: false, ...value, sortOrder: rows.reduce((m, r) => Math.max(m, r.sortOrder || 0), 0) + 10, createdAt: now, updatedAt: now };
        rows.push(t); return t;
      });
      return send(res, 201, row);
    }
    const row = await testimonials.change((rows) => {
      const t = rows.find((r) => r.id === one[1]);
      if (!t) return null;
      Object.assign(t, value, { updatedAt: now }); return t;
    });
    return row ? send(res, 200, row) : send(res, 404, { message: 'Testimonial not found.' });
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (!err.status) console.error(new Date().toISOString(), req.method, req.url, err);
      if (!res.headersSent) send(res, err.status || 500, { message: err.status ? err.message : 'Something went wrong on the website server.' });
    });
  });
}

module.exports = { createServer, verifyToken, validateTestimonial, validateSignup, validateMessage, bfDue, unsubUrl, CATEGORIES, CAMPAIGNS, MESSAGE_REASONS };

if (require.main === module) {
  const port = Number(process.env.SITE_API_PORT || 3100);
  const secret = process.env.JWT_SECRET;
  if (!secret) { console.error('JWT_SECRET is missing (see the setup steps in server/site-api/README.md).'); process.exit(1); }
  createServer({ dataDir: process.env.SITE_API_DATA || path.join(__dirname, 'data'), seedDir: path.join(__dirname, 'seed'), secret })
    .listen(port, '127.0.0.1', () => console.log(`site-api listening on 127.0.0.1:${port}`));
}
