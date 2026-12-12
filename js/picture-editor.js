// Land trip page picture editor (since 2026-12-12). Admin → Trips → Land Trips → Edit Page opens the live page with
// ?edit=pictures; js/picture-swaps.js then loads this file. Every picture on screen (and the header) gets a "Change"
// button. Change opens a small window: upload a new photo (shrunk to max 1600px wide WebP, uploaded to the website server
// right away: POST /site-api/pictures, folder land-trips) or pick a picture already on this page (so repeating sections
// can share one). Each SPOT is changed on its own (WSJSwaps.spotOf: section + the card's title), even when two spots
// used the same photo file. Nothing is live until Save, which sends this trip's whole list
// (PUT /site-api/picture-swaps/<trip>): then everyone sees it, no deploy. Needs the admin login (same browser).
(function () {
  const S = window.WSJSwaps; if (!S || window.WSJPictureEditor) return;
  window.WSJPictureEditor = true;
  const TOKEN_KEY = 'cruiseAdminAuthToken';
  const trip = S.trip();
  const tripName = (document.querySelector('.hero h1, h1') || {}).textContent || trip;
  const K = (o, s) => o + '|' + s;
  const pending = new Map();   // K(original, spot) -> { original, spot, url } (url null = drop that spot's change)
  let saved = [];              // this trip's saved rows
  const loadSaved = () => { saved = S.rows().filter((r) => r.trip === trip); };
  loadSaved();
  // what a spot shows now ({ url, extra }): a not-yet-saved change, else its own saved change, else an older change
  // saved without a spot, else the page's own picture. extra = more pictures after the first (a carousel).
  function state(o, s) {
    const p = pending.get(K(o, s));
    if (p && p.url) return { url: p.url, extra: p.extra || [] };
    const own = !p && saved.find((r) => r.original === o && r.spot === s);
    if (own) return { url: own.url, extra: own.extra || [] };
    const old = saved.find((r) => r.original === o && !r.spot);
    return { url: old ? old.url : o, extra: [] };
  }
  const current = (o, s) => state(o, s).url;
  // Austria Summer / Fall / Winter itinerary days can hold several pictures (a swipe carousel; user 2026-12-12)
  const MANY_TRIPS = ['austria-summer', 'austria-fall', 'austria-winter'];
  const allowsMany = (spot) => MANY_TRIPS.includes(trip) && /^itinerary · /.test(spot);
  const MAX_PICS = 12;

  const css = document.createElement('style');
  css.textContent = `
  .pe-bar{position:fixed;left:0;right:0;bottom:0;z-index:3000;background:#152230;color:#fffdf7;display:flex;align-items:center;gap:14px;padding:12px 20px;font:15px/1.4 'Titillium Web',system-ui,sans-serif;box-shadow:0 -8px 24px rgba(0,0,0,.25);flex-wrap:wrap}
  .pe-bar b{font-weight:700} .pe-bar .pe-grow{flex:1;min-width:200px} .pe-bar .pe-msg{opacity:.85}
  .pe-bar .pe-msg.err{color:#ffb4a2;opacity:1} .pe-bar .pe-msg.ok{color:#c8e0b0;opacity:1}
  .pe-btn{font:inherit;font-weight:700;border-radius:7px;padding:9px 18px;cursor:pointer;border:1px solid rgba(255,255,255,.35);background:transparent;color:#fffdf7;white-space:nowrap}
  .pe-btn.pe-save{background:#708F53;border-color:#708F53} .pe-btn:disabled{opacity:.45;cursor:default}
  .pe-bar a{color:#c8e0b0}
  body.pe-on{padding-bottom:76px}
  .pe-layer{position:absolute;left:0;top:0;width:0;height:0;z-index:2999}
  .pe-pic{position:absolute;display:flex;gap:6px;transform:translateX(-100%)}
  .pe-pic.pe-narrow{flex-direction:column;align-items:flex-end}
  .pe-pic button{font:700 13.5px/1 'Titillium Web',system-ui,sans-serif;border:0;border-radius:999px;padding:8px 13px;cursor:pointer;background:rgba(21,34,48,.86);color:#fffdf7;box-shadow:0 2px 8px rgba(0,0,0,.3);white-space:nowrap;display:inline-flex;align-items:center;gap:6px}
  .pe-pic button:hover{background:#152230}
  .pe-pic .pe-change.pe-done{background:#708F53}
  .pe-pic .pe-undo{background:rgba(255,253,247,.94);color:#152230}
  .pe-pic button:disabled{opacity:.7;cursor:wait}
  .pe-scrim{position:fixed;inset:0;z-index:3001;background:rgba(21,34,48,.55);display:grid;place-items:center;padding:20px;font:15px/1.45 'Titillium Web',system-ui,sans-serif;color:#152230}
  .pe-win{background:#fffdf7;border-radius:14px;width:min(760px,100%);max-height:calc(100vh - 40px);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.35)}
  .pe-win header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:16px 20px;border-bottom:1px solid rgba(21,34,48,.16)}
  .pe-win h3{margin:0;font:700 20px/1.3 'Libre Baskerville',Georgia,serif}
  .pe-win .pe-where{font-size:13px;color:#6d6552;margin-top:3px}
  .pe-x{border:0;background:none;font-size:24px;line-height:1;cursor:pointer;color:#6d6552;padding:2px 6px}
  .pe-body{padding:16px 20px 20px;overflow:auto}
  .pe-up,.pe-add{font:inherit;font-weight:700;border:0;border-radius:8px;padding:12px 18px;background:#708F53;color:#fff;cursor:pointer;width:100%}
  .pe-btns{display:flex;gap:10px} .pe-btns > *{flex:1}
  .pe-up.pe-sec{background:#fffdf7;color:#152230;border:1px solid rgba(21,34,48,.25)}
  .pe-up:disabled,.pe-add:disabled{opacity:.5;cursor:default}
  .pe-busy{margin:0 0 12px;font-weight:700;color:#708F53}
  .pe-day .pe-tile{position:relative;border-radius:9px;overflow:hidden;aspect-ratio:4/3;background:#eee}
  .pe-day .pe-tile img{width:100%;height:100%;object-fit:cover;display:block}
  .pe-tile-act{position:absolute;top:6px;right:6px;display:flex;gap:4px}
  .pe-tile-act button{border:0;border-radius:999px;background:rgba(255,253,247,.94);color:#152230;font:700 12px/1 inherit;font-family:inherit;padding:5px 8px;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.25)}
  .pe-tile-act button:hover{background:#fff}
  .pe-foot{display:flex;justify-content:flex-end;margin-top:16px}
  .pe-done-btn{font:inherit;font-weight:700;border:0;border-radius:8px;padding:10px 22px;background:#152230;color:#fff;cursor:pointer}
  @media (max-width:640px){.pe-btns{flex-direction:column}}
  .pe-or{margin:18px 0 10px;font-size:12px;font-weight:800;letter-spacing:.07em;text-transform:uppercase;color:#708F53}
  .pe-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:10px}
  .pe-grid > button{border:2px solid transparent;border-radius:9px;padding:0;cursor:pointer;background:#eee;aspect-ratio:4/3;overflow:hidden;position:relative}
  .pe-grid > button:hover,.pe-grid > button:focus-visible{border-color:#708F53}
  .pe-grid > button.pe-cur{border-color:#152230;cursor:default}
  .pe-grid img{width:100%;height:100%;object-fit:cover;display:block}
  .pe-grid span{position:absolute;left:6px;bottom:6px;background:rgba(21,34,48,.85);color:#fff;font-size:11px;font-weight:700;border-radius:999px;padding:1px 8px}
  @media (max-width:640px){.pe-bar{padding:10px 14px;gap:8px}.pe-bar .pe-grow{flex-basis:100%}.pe-btn{flex:1}.pe-pic button{padding:7px 11px;font-size:13px}
    .pe-scrim{padding:0;place-items:stretch}.pe-win{border-radius:0;max-height:none;height:100%;width:100%}.pe-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}`;
  document.head.appendChild(css);

  // ---- the bar at the bottom ----
  const bar = document.createElement('div');
  bar.className = 'pe-bar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Picture editor');
  bar.innerHTML = `<div class="pe-grow"><b>Editing pictures</b> · ${esc(tripName.trim())}<br><span class="pe-msg" aria-live="polite"></span></div>
    <button type="button" class="pe-btn pe-cancel">Close</button><button type="button" class="pe-btn pe-save" disabled>Save</button>`;
  document.body.appendChild(bar); document.body.classList.add('pe-on');
  const msg = bar.querySelector('.pe-msg'), saveBtn = bar.querySelector('.pe-save'), cancelBtn = bar.querySelector('.pe-cancel');
  function say(text, kind = '') { msg.textContent = text; msg.className = `pe-msg ${kind}`; }
  function esc(v) { return String(v || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  function intro() {
    const n = pending.size;
    saveBtn.disabled = !n; cancelBtn.textContent = n ? 'Cancel' : 'Close';
    say(n ? `${n} picture${n > 1 ? 's' : ''} changed, not live yet. Click Save to put ${n > 1 ? 'them' : 'it'} on the website.`
      : 'Click Change on any picture. Pick another year or open a section to reach its pictures.');
  }

  // ---- the admin login (the same token the admin page keeps) ----
  function token() {
    const t = localStorage.getItem(TOKEN_KEY);
    try { const p = JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); if (p.exp * 1000 > Date.now()) return t; } catch (e) { /* no or bad token */ }
    return null;
  }
  function leave() {
    const u = new URL(location.href); u.searchParams.delete('edit');
    location.href = u.pathname + (u.search || '') + u.hash;
  }
  if (!trip) { say('This page has no trip name (data-trip), so its pictures can\'t be edited here.', 'err'); saveBtn.hidden = true; return; }
  if (!token()) {
    say('', 'err');
    msg.innerHTML = 'Please <a href="/admin" target="_blank" rel="noopener">log in to the admin</a> first, then reload this page.';
    saveBtn.hidden = true; cancelBtn.addEventListener('click', leave); return;
  }

  // ---- which pictures get a button: the page's own photos (not the navbar, footer, logos or tiny icons) ----
  const isPhoto = (src) => /^\/(images|site-api\/pictures)\//.test(src || '');
  function targets() {
    const out = [];
    const hero = document.querySelector('header.hero, .hero');
    if (hero && S.heroOriginal()) out.push({ el: hero, original: S.heroOriginal(), spot: 'header', what: 'header picture' });
    document.querySelectorAll('img').forEach((img) => {
      if (img.closest('.global-nav, .site-footer, .pe-bar, .pe-layer, .pe-scrim, [data-pe-skip]')) return;
      const original = S.originalOf(img);
      if (!isPhoto(original)) return;
      // a carousel: the button goes on the whole frame, not on its first picture (which may be scrolled away)
      out.push({ el: img.closest('.ps-car') || img, original, spot: S.spotOf(img), what: img.getAttribute('alt') || 'picture' });
    });
    return out;
  }

  // ---- the buttons: a layer on top of the page, one button set per picture that's on screen right now ----
  const layer = document.createElement('div'); layer.className = 'pe-layer'; document.body.appendChild(layer);
  const file = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', hidden: true });
  document.body.appendChild(file);
  let picking = null, busy = null, queued = false;
  function place() {
    queued = false;
    layer.style.display = 'none';   // so the "is it covered?" check below sees the page, not our buttons
    const list = [], vh = innerHeight, vw = innerWidth;
    for (const t of targets()) {
      const r = t.el.getBoundingClientRect();
      if (r.width < 90 || r.height < 60) continue;
      const x = Math.min(r.right, vw) - 10, y = Math.max(r.top, t.el.matches('.hero') ? 80 : 0) + 10;
      if (y < 0 || y > vh - 90 || x < 60 || r.bottom < y + 30) continue;
      const hit = document.elementFromPoint(x - 4, y + 4);
      if (!hit || !(t.el === hit || t.el.contains(hit) || (t.el.parentElement && t.el.parentElement.contains(hit) && !hit.closest('a,button')))) continue;
      list.push({ ...t, x: x + scrollX, y: y + scrollY, narrow: r.width < 260 });
    }
    const seen = new Set();
    layer.innerHTML = list.filter((t) => !seen.has(K(t.original, t.spot)) && seen.add(K(t.original, t.spot))).map((t) => {
      const st = state(t.original, t.spot), many = st.extra.length ? ` · ${st.extra.length + 1} photos` : '';
      const changed = st.url !== t.original || st.extra.length > 0;
      const mine = busy === K(t.original, t.spot);
      return `<div class="pe-pic${t.narrow ? ' pe-narrow' : ''}" style="left:${t.x}px;top:${t.y}px" data-orig="${esc(t.original)}" data-spot="${esc(t.spot)}" data-what="${esc(t.what)}">
        <button type="button" class="pe-change${changed ? ' pe-done' : ''}" ${busy ? 'disabled' : ''} title="${changed ? 'Changed. Click to pick another picture' : 'Change this ' + esc(t.what)}">${mine ? 'Uploading…' : (changed ? '&#128247; ✓ Change' + many : '&#128247; Change' + (allowsMany(t.spot) ? ' / add photos' : ''))}</button>
        ${changed && !mine ? '<button type="button" class="pe-undo" title="Show the original picture here again">Undo</button>' : ''}
      </div>`;
    }).join('');
    layer.style.display = '';
  }
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(place); } };
  addEventListener('scroll', later, { capture: true, passive: true });
  addEventListener('resize', later);
  new MutationObserver((m) => { if (m.some((x) => !layer.contains(x.target) && !bar.contains(x.target) && !(x.target.closest && x.target.closest('.pe-scrim')))) later(); })
    .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'style', 'class', 'open', 'hidden'] });
  document.addEventListener('load', later, true);   // pictures finishing loading change the layout

  // set what one spot shows (not saved yet): { url, extra }. url === original with no extra = the page's own picture
  function setState(original, spot, url, extra = []) {
    const own = saved.find((r) => r.original === original && r.spot === spot);
    const old = saved.find((r) => r.original === original && !r.spot);
    const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    if (url === original && !extra.length) {
      if (old) pending.set(K(original, spot), { original, spot, url: original, extra: [] });   // an older change still covers it: keep the original here
      else if (own) pending.set(K(original, spot), { original, spot, url: null, extra: [] });
      else pending.delete(K(original, spot));
    } else if (own && own.url === url && same(own.extra || [], extra)) pending.delete(K(original, spot));
    else pending.set(K(original, spot), { original, spot, url, extra });
    const p = pending.get(K(original, spot));
    if (p) S.preview(original, spot, p.url, p.extra); else S.preview(original, spot, own ? own.url : null, own ? own.extra : []);
    intro(); later();
  }
  const setSpot = (original, spot, url) => setState(original, spot, url, state(original, spot).extra);

  layer.addEventListener('click', (e) => {
    const box = e.target.closest('.pe-pic'); if (!box) return;
    e.preventDefault(); e.stopPropagation();
    const o = box.dataset.orig, s = box.dataset.spot;
    if (e.target.closest('.pe-undo')) { setState(o, s, o, []); return; }
    openPicker(o, s, box.dataset.what);
  });

  // ---- the Change window: upload a new photo, or use a picture already on this page.
  // Austria itinerary days: the day's pictures (a carousel when 2+), add several, remove one, make one the first. ----
  function pagePictures() {
    const urls = new Map();   // url -> true (in page order)
    const hero = S.heroOriginal(); if (hero) urls.set(current(hero, 'header'), 1);
    document.querySelectorAll('img').forEach((img) => {
      if (img.closest('.global-nav, .site-footer, .pe-bar, .pe-layer, .pe-scrim, [data-pe-skip]')) return;
      const src = new URL(img.getAttribute('src') || '', location.href);
      if (src.origin === location.origin && isPhoto(src.pathname)) urls.set(decodeURIComponent(src.pathname), 1);
    });
    saved.concat([...pending.values()]).forEach((r) => {
      if (r.url && r.url !== r.original) urls.set(r.url, 1);
      (r.extra || []).forEach((u) => urls.set(u, 1));
    });
    return [...urls.keys()];
  }
  let picker = null;   // the open window: { original, spot, what, el, uploading }
  function openPicker(original, spot, what) {
    const el = document.createElement('div'); el.className = 'pe-scrim';
    document.body.appendChild(el);
    picker = { original, spot, what, el, uploading: '' };
    const onKey = (e) => { if (e.key === 'Escape' && !picker.uploading) close(); };
    function close() { el.remove(); removeEventListener('keydown', onKey); picker = null; }
    addEventListener('keydown', onKey);
    el.addEventListener('click', (e) => {
      if (picker && picker.uploading) return;
      if (e.target === el || e.target.closest('.pe-x, .pe-done-btn')) return close();
      const st = state(original, spot), pics = [st.url, ...st.extra];
      if (e.target.closest('.pe-up')) { file.multiple = false; file.dataset.mode = 'first'; file.value = ''; file.click(); return; }
      if (e.target.closest('.pe-add')) { file.multiple = true; file.dataset.mode = 'add'; file.value = ''; file.click(); return; }
      const rm = e.target.closest('[data-rm]');
      if (rm) { const k = +rm.dataset.rm; const rest = pics.filter((_, j) => j !== k); setState(original, spot, rest[0], rest.slice(1)); return renderPicker(); }
      const first = e.target.closest('[data-first]');
      if (first) { const k = +first.dataset.first; const rest = [pics[k], ...pics.filter((_, j) => j !== k)]; setState(original, spot, rest[0], rest.slice(1)); return renderPicker(); }
      const use = e.target.closest('[data-use]');
      if (!use) return;
      if (allowsMany(spot)) {   // add it to the day's pictures
        if (pics.includes(use.dataset.use) || pics.length >= MAX_PICS) return;
        setState(original, spot, st.url, [...st.extra, use.dataset.use]); return renderPicker();
      }
      if (use.dataset.use !== st.url) { close(); setSpot(original, spot, use.dataset.use); }
    });
    renderPicker();
    el.querySelector('.pe-up, .pe-add').focus();
  }
  function renderPicker() {
    if (!picker) return;
    const { original, spot, what, el, uploading } = picker;
    const many = allowsMany(spot), st = state(original, spot), pics = [st.url, ...st.extra];
    const day = many ? `<div class="pe-or">Pictures of this day${pics.length > 1 ? ' (people swipe through them)' : ' (add more to make a swipe carousel)'}</div>
      <div class="pe-grid pe-day">${pics.map((u, k) => `<div class="pe-tile"><img src="${esc(u)}" alt="" loading="lazy"><span>${k ? k + 1 : 'First'}</span>
        <div class="pe-tile-act">${k ? `<button type="button" data-first="${k}" title="Show this one first">Make first</button>` : ''}${pics.length > 1 ? `<button type="button" data-rm="${k}" title="Take this picture out">✕</button>` : ''}</div></div>`).join('')}</div>` : '';
    el.innerHTML = `<div class="pe-win" role="dialog" aria-modal="true" aria-label="Change this picture">
      <header><div><h3>${many ? 'Pictures of this day' : 'Change this picture'}</h3><div class="pe-where">${esc(spot === 'header' ? 'Page header' : what)}</div></div><button type="button" class="pe-x" aria-label="Close">×</button></header>
      <div class="pe-body">
        ${uploading ? `<p class="pe-busy">${esc(uploading)}</p>` : ''}
        <div class="pe-btns">${many ? `<button type="button" class="pe-add pe-up2" ${uploading || pics.length >= MAX_PICS ? 'disabled' : ''}>+ Add photos (you can pick several)</button>` : ''}
          <button type="button" class="pe-up ${many ? 'pe-sec' : ''}" ${uploading ? 'disabled' : ''}>${many ? 'Replace the first photo' : 'Upload a new photo'}</button></div>
        ${day}
        <div class="pe-or">${many ? 'Or add a picture already on this page' : 'Or use a picture already on this page'}</div>
        <div class="pe-grid">${pagePictures().map((u) => { const on = many ? pics.includes(u) : u === st.url;
          return `<button type="button" data-use="${esc(u)}" class="${on ? 'pe-cur' : ''}" title="${on ? 'Already here' : many ? 'Add to this day' : 'Use this picture here'}"><img src="${esc(u)}" alt="" loading="lazy">${on ? `<span>${many ? 'Added' : 'Now'}</span>` : ''}</button>`; }).join('')}</div>
        ${many ? '<div class="pe-foot"><button type="button" class="pe-done-btn">Done</button></div>' : ''}
      </div></div>`;
  }

  file.addEventListener('change', async () => {
    const files = [...file.files], pk = picker; if (!files.length || !pk) return;
    const { original, spot } = pk, add = file.dataset.mode === 'add';
    busy = K(original, spot); place();
    let done = 0;
    try {
      for (const f of files) {
        const st = state(original, spot);
        if (add && 1 + st.extra.length >= MAX_PICS) { say(`At most ${MAX_PICS} pictures in one place.`, 'err'); break; }
        pk.uploading = files.length > 1 ? `Uploading ${done + 1} of ${files.length}…` : `Uploading ${f.name}…`; renderPicker(); say(pk.uploading);
        const data = await shrink(f);
        const res = await fetch('/site-api/pictures', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
          body: JSON.stringify({ folder: 'land-trips', data, name: f.name }) });
        const body = await res.json().catch(() => ({}));
        if (res.status === 401) throw new Error('Your admin login has expired. Log in to the admin again (in another tab), then try again.');
        if (!res.ok) throw new Error(body.message || `The website server said ${res.status}.`);
        if (add) setState(original, spot, st.url, [...st.extra, body.url]); else setState(original, spot, body.url, st.extra);
        done++;
      }
      pk.uploading = '';
      if (!add && !allowsMany(spot) && picker === pk) pk.el.querySelector('.pe-x').click();   // one photo, one place: done
      else renderPicker();
      if (done) intro();
    } catch (err) {
      pk.uploading = ''; renderPicker();
      say(`Couldn't use that picture: ${err.message}`, 'err');
    }
    busy = null; later();
  });


  // a photo from a phone or camera can be huge: 1600px wide at most, WebP (JPEG where the browser can't make WebP)
  async function shrink(f) {
    if (!/^image\//.test(f.type)) throw new Error('please pick a photo (JPG, PNG or WebP).');
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('this file can\'t be opened as a picture.')); i.src = URL.createObjectURL(f); });
    const scale = Math.min(1, 1600 / img.naturalWidth);
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.naturalWidth * scale), height: Math.round(img.naturalHeight * scale) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(img.src);
    let out = c.toDataURL('image/webp', 0.82);
    if (!out.startsWith('data:image/webp')) out = c.toDataURL('image/jpeg', 0.85);
    return out;
  }

  // ---- Save: this trip's whole list (what was saved before + the changes); Close / Cancel ----
  saveBtn.addEventListener('click', async () => {
    const list = new Map(saved.map((r) => [K(r.original, r.spot || ''), { original: r.original, spot: r.spot || '', url: r.url, extra: r.extra || [], header: !!r.header }]));
    pending.forEach((p, k) => (p.url === null ? list.delete(k) : list.set(k, { original: p.original, spot: p.spot, url: p.url, extra: p.extra || [], header: p.spot === 'header' })));
    saveBtn.disabled = true; say('Saving…');
    try {
      const res = await fetch(`/site-api/picture-swaps/${encodeURIComponent(trip)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ swaps: [...list.values()] }) });
      const body = await res.json().catch(() => ({}));
      if (res.status === 401) throw new Error('your admin login has expired. Log in to the admin again (in another tab), then click Save again.');
      if (!res.ok) throw new Error(body.message || `the website server said ${res.status}.`);
      S.setRows(S.rows().filter((r) => r.trip !== trip).concat(body));
      loadSaved(); pending.clear(); intro();
      say('Saved. The live page now shows these pictures for everyone (no deploy needed).', 'ok');
      later();
    } catch (err) { saveBtn.disabled = false; say(`Not saved: ${err.message}`, 'err'); }
  });
  cancelBtn.addEventListener('click', () => {
    if (pending.size && !confirm(`Throw away ${pending.size} picture change${pending.size > 1 ? 's' : ''}? They aren't on the website yet.`)) return;
    pending.clear(); leave();
  });
  addEventListener('beforeunload', (e) => { if (pending.size) { e.preventDefault(); e.returnValue = ''; } });

  intro(); place();
})();
