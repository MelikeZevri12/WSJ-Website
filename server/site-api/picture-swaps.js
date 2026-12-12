// Picture swaps (since 2026-12-12): the land trip page picture editor (admin → Trips → Land Trips → Edit Page, which
// opens the live page with ?edit=pictures, js/picture-editor.js) changes a page's pictures without a deploy.
// Each row says "on this trip's page, show picture `url` instead of `original`":
//   { trip: 'morocco', original: '/images/land-trips/morocco/group-photo.webp', url: '/site-api/pictures/land-trips/x-1a2b3c4d.webp',
//     spot: 'itinerary · Thermal spa day', header: false, changedAt }
// spot (since 2026-12-12, after the first version changed every place a photo file was used): WHICH place on the page,
// = the section id + the card's own title (or the picture's alt text), worked out by js/picture-swaps.js spotOf().
// 'header' = the page header. A row without a spot (saved by the first version) changes every place that file is used.
// A row whose url is the original itself = "keep the original here" (Undo of a place a no-spot row still changes).
// The pages apply them while they load (js/picture-swaps.js). A swap only changes that trip's own page, except the
// trip's header picture (header: true), which also changes everywhere the trip's card shows it (home, listings...).
// The picture files themselves are uploaded through POST /site-api/pictures (folder "land-trips").
'use strict';

const TRIP = /^[a-z0-9-]{1,60}$/;
// an original is one of the website's own pictures; a new one is an uploaded picture (or another website picture)
const ORIGINAL = /^\/images\/[A-Za-z0-9._\/-]{1,200}\.(webp|jpe?g|png)$/;
const NEW_URL = /^(\/site-api\/pictures\/land-trips\/[a-z0-9-]+-[0-9a-f]{8}\.(webp|jpg|png)|\/images\/[A-Za-z0-9._\/-]{1,200}\.(webp|jpe?g|png))$/;
const MAX_PER_TRIP = 300;
const MAX_EXTRA = 11;   // 12 pictures in one carousel at most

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
    const spot = String(s && s.spot || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    const key = `${original}|${spot}`;
    if (seen.has(key) || (url === original && !spot)) continue;
    seen.add(key);
    // extra (since 2026-12-12, Austria itinerary days): more pictures after the first one = a swipeable carousel on the page
    const extra = Array.isArray(s && s.extra) ? s.extra.map(String) : [];
    if (extra.length > MAX_EXTRA) return { error: `At most ${MAX_EXTRA + 1} pictures in one place.` };
    if (extra.some((u) => !NEW_URL.test(u) || u.includes('..'))) return { error: 'Not an uploaded picture in the carousel.' };
    if (extra.length && !spot) return { error: 'A carousel needs its place on the page.' };
    rows.push({ trip, original, ...(spot ? { spot } : {}), url, ...(extra.length ? { extra } : {}), header: !!(s && s.header), changedAt: now });
  }
  return { value: rows };
}

// what the pages get: no dates
const publicRow = (r) => ({ trip: r.trip, original: r.original, ...(r.spot ? { spot: r.spot } : {}), url: r.url, ...(r.extra && r.extra.length ? { extra: r.extra } : {}), header: !!r.header });

module.exports = { validateSwaps, publicRow, TRIP };
