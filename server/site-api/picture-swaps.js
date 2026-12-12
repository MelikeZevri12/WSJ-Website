// Picture swaps (since 2026-12-12): the land trip page picture editor (admin → Trips → Land Trips → Edit Page, which
// opens the live page with ?edit=pictures, js/picture-editor.js) changes a page's pictures without a deploy.
// Each row says "on this trip's page, show picture `url` instead of `original`":
//   { trip: 'morocco', original: '/images/land-trips/morocco/group-photo.webp', url: '/site-api/pictures/land-trips/x-1a2b3c4d.webp',
//     header: false, changedAt }
// The pages apply them while they load (js/picture-swaps.js). A swap only changes that trip's own page, except the
// trip's header picture (header: true), which also changes everywhere the trip's card shows it (home, listings...).
// The picture files themselves are uploaded through POST /site-api/pictures (folder "land-trips").
'use strict';

const TRIP = /^[a-z0-9-]{1,60}$/;
// an original is one of the website's own pictures; a new one is an uploaded picture (or another website picture)
const ORIGINAL = /^\/images\/[A-Za-z0-9._\/-]{1,200}\.(webp|jpe?g|png)$/;
const NEW_URL = /^(\/site-api\/pictures\/land-trips\/[a-z0-9-]+-[0-9a-f]{8}\.(webp|jpg|png)|\/images\/[A-Za-z0-9._\/-]{1,200}\.(webp|jpe?g|png))$/;
const MAX_PER_TRIP = 300;

// PUT body { swaps: [{ original, url, header? }] } -> { value: [rows] } or { error }. The list replaces the trip's
// whole list (a picture put back to its original is simply left out).
function validateSwaps(trip, body) {
  if (!TRIP.test(String(trip || ''))) return { error: 'Unknown trip.' };
  const list = body && body.swaps;
  if (!Array.isArray(list)) return { error: 'Send the list of changed pictures.' };
  if (list.length > MAX_PER_TRIP) return { error: 'Too many pictures.' };
  const seen = new Set(), rows = [], now = new Date().toISOString();
  for (const s of list) {
    const original = String(s && s.original || ''), url = String(s && s.url || '');
    if (!ORIGINAL.test(original) || original.includes('..')) return { error: `Not a picture of the website: ${original.slice(0, 80)}` };
    if (!NEW_URL.test(url) || url.includes('..')) return { error: `Not an uploaded picture: ${url.slice(0, 80)}` };
    if (seen.has(original) || url === original) continue;
    seen.add(original);
    rows.push({ trip, original, url, header: !!(s && s.header), changedAt: now });
  }
  return { value: rows };
}

// what the pages get: no dates
const publicRow = (r) => ({ trip: r.trip, original: r.original, url: r.url, header: !!r.header });

module.exports = { validateSwaps, publicRow, TRIP };
