// Coming Soon trips (since 2026-11-29): the trip ideas in the "Coming Soon" carousel on the content pages
// (js/coming-soon.js), managed in admin -> Website -> Coming Soon Trips. Kept here, on the website's own server.
//
// A trip: { id, slug, name, photo (a site path or /site-api/coming-soon/photo/<file>, or null), photoPosition,
//   sharePhoto (a 1200x630 JPG made by the admin from the uploaded photo, for WhatsApp / Facebook link previews), show (in the
//   carousel or not), sortOrder, createdAt, updatedAt, deletedAt? }.
// slug is made from the name when the trip is created and never changes after that: it is the trip ID everywhere (its page
// is /coming-soon/<slug> = coming-soon-trip.html; its form saves sign-ups in the cruise API as tripSlug "idea-<slug>").
// Deleting only sets deletedAt (kept in the file, hidden everywhere), so a deleted slug is never reused.
'use strict';
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const SITE = 'https://worldschoolingjourneys.com';
const MAX_PHOTO = 900 * 1024;   // the admin page shrinks photos to 1200px WebP first (usually 100-300 KB)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slugify = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');   // the cruise API takes "idea-" + 55 at most

// what the admin sends: { name, show, photoPosition?, sortOrder?, photoData? } (photoData = "data:image/webp;base64,...")
function validateComingSoon(body, { partial = false } = {}) {
  const out = {};
  if (!partial || body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
    if (name.length < 2 || name.length > 80) return { error: 'Please give the trip a name (2 to 80 characters).' };
    if (!slugify(name)) return { error: 'The name needs at least a few letters or numbers.' };
    out.name = name;
  }
  if (body.show !== undefined) { if (typeof body.show !== 'boolean') return { error: 'show must be true or false.' }; out.show = body.show; }
  if (body.sortOrder !== undefined) { if (!Number.isFinite(body.sortOrder)) return { error: 'sortOrder must be a number.' }; out.sortOrder = body.sortOrder; }
  if (body.photoPosition !== undefined) out.photoPosition = /^[\w\s%.-]{0,30}$/.test(String(body.photoPosition)) ? String(body.photoPosition).trim() : '';
  if (body.photoData !== undefined && body.photoData !== null) {
    const m = /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(body.photoData));
    if (!m) return { error: 'The photo must be a WebP, JPEG or PNG picture.' };
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length || buf.length > MAX_PHOTO) return { error: 'That photo is too large (max 900 KB after resizing).' };
    out.photoFile = { ext: m[1] === 'jpeg' ? 'jpg' : m[1], buf };
  }
  // the link-preview picture: a JPG (WhatsApp doesn't show WebP previews), made by the admin page from the same photo
  if (body.shareData !== undefined && body.shareData !== null) {
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.shareData));
    if (!m) return { error: 'The sharing picture must be a JPEG.' };
    const buf = Buffer.from(m[1], 'base64');
    if (!buf.length || buf.length > MAX_PHOTO) return { error: 'The sharing picture is too large.' };
    out.shareFile = { ext: 'jpg', buf };
  }
  return { value: out };
}

// a free slug for a new trip: from its name, -2, -3... if taken
function newSlug(name, rows) {
  const base = slugify(name) || 'trip';
  let slug = base;
  for (let n = 2; rows.some((r) => r.slug === slug); n++) slug = `${base}-${n}`;
  return slug;
}

async function savePhoto(dataDir, slug, photoFile, suffix = '') {
  const dir = path.join(dataDir, 'coming-soon-photos');
  await fsp.mkdir(dir, { recursive: true });
  const file = `${slug}-${crypto.randomBytes(4).toString('hex')}${suffix}.${photoFile.ext}`;
  await fsp.writeFile(path.join(dir, file), photoFile.buf);
  return `/site-api/coming-soon/photo/${file}`;
}

function photoPath(dataDir, file) {
  if (!/^[a-z0-9-]+-[0-9a-f]{8}(-share)?\.(webp|jpg|png)$/.test(file)) return null;
  const p = path.join(dataDir, 'coming-soon-photos', file);
  return fs.existsSync(p) ? p : null;
}

// The picture for link previews: the trip's sharing JPG, else its photo if that's a JPG, else the site's default.
const shareImage = (t) => `${SITE}${t && (t.sharePhoto || (/\.jpe?g$/i.test(t.photo || '') && t.photo)) || '/images/share/worldschooling-journeys.jpg'}`;

// /coming-soon/<slug> for link-preview robots (WhatsApp, Facebook...: Caddy @comingSoonBot sends only them here; people get
// the real page, coming-soon-trip.html): the trip's own title, text and picture. Like preview.js for cruises: no redirect.
function linkPage(trip, slug) {
  const url = `${SITE}/coming-soon/${slug}`;
  const name = trip ? trip.name : 'Coming Soon trips';
  const heading = trip ? `${name}: Join the Waitlist` : 'Coming Soon trips';
  const desc = 'A Worldschooling Journeys trip idea for homeschool and worldschooling families. Leave your email and we\'ll let you know if it becomes a real trip.';
  const photo = shareImage(trip);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, follow">
<title>${esc(heading)} | Worldschooling Journeys</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Worldschooling Journeys">
<meta property="og:title" content="${esc(heading)}">
<meta property="og:description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(photo)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(heading)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(photo)}">
<link rel="icon" href="/favicon.ico" sizes="48x48">
</head>
<body><h1>${esc(heading)}</h1><p>${esc(desc)}</p><p><img src="${esc(photo)}" alt="" width="600"></p><p><a href="${esc(url)}">${esc(url)}</a></p></body>
</html>
`;
}

const publicView = (t) => ({ slug: t.slug, name: t.name, photo: t.photo || null, photoPosition: t.photoPosition || '' });
const bySort = (a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || String(a.createdAt).localeCompare(String(b.createdAt));

module.exports = { validateComingSoon, newSlug, savePhoto, photoPath, linkPage, publicView, bySort, slugify };
