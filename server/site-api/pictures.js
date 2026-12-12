// Pictures uploaded in the website admin (since 2026-12-08: cruise + journey headers, host photos, port photos, cabin
// photos). They used to go to the cruise API (POST /uploads/cruise-hero-image, files in ~/apps/cruise-backend/uploads);
// now they're kept here, on the website's own server, in data/pictures/<folder>/, and served at
// /site-api/pictures/<folder>/<file>. The admin shrinks each photo first (max 1600px wide, WebP; JPEG where the browser
// can't make WebP) and sends it as a data: URL. The older pictures live in frontend/images/library/ (part of the website).
'use strict';
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const FOLDERS = ['cruises', 'journeys', 'ports', 'cabins', 'hosts', 'land-trips', 'testimonials'];   // land-trips: the page picture editor (picture-swaps.js); testimonials: a photo per testimonial
const MAX_BYTES = 3 * 1024 * 1024;   // after the admin's resizing a photo is usually 100-500 KB
const TYPES = { webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png' };

// { folder, data, name? } -> { value: { folder, ext, buf, base } } or { error }
function validatePicture(body) {
  const folder = String(body && body.folder || '');
  if (!FOLDERS.includes(folder)) return { error: 'Unknown picture folder.' };
  const m = /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(body.data || ''));
  if (!m) return { error: 'The picture must be a WebP, JPEG or PNG image.' };
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > MAX_BYTES) return { error: 'That picture is too large (max 3 MB after resizing).' };
  // a readable start of the file name from the original name ("Mediterranean Coast.jpg" -> "mediterranean-coast")
  const base = String(body.name || '').replace(/\.[a-z0-9]+$/i, '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'picture';
  return { value: { folder, ext: m[1] === 'jpeg' ? 'jpg' : m[1], buf, base } };
}

async function savePicture(dataDir, v) {
  const dir = path.join(dataDir, 'pictures', v.folder);
  await fsp.mkdir(dir, { recursive: true });
  const file = `${v.base}-${crypto.randomBytes(4).toString('hex')}.${v.ext}`;   // a new name for every upload (long caching is safe)
  await fsp.writeFile(path.join(dir, file), v.buf);
  return `/site-api/pictures/${v.folder}/${file}`;
}

// the file on disk for /site-api/pictures/<folder>/<file>, or null
function picturePath(dataDir, folder, file) {
  if (!FOLDERS.includes(folder) || !/^[a-z0-9-]+-[0-9a-f]{8}\.(webp|jpg|png)$/.test(file)) return null;
  const p = path.join(dataDir, 'pictures', folder, file);
  return fs.existsSync(p) ? p : null;
}

module.exports = { validatePicture, savePicture, picturePath, FOLDERS, TYPES };
