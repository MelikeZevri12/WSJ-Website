// Land trip page picture editor (since 2026-12-12). Admin → Trips → Land Trips → Edit Page opens the live page with
// ?edit=pictures; js/picture-swaps.js then loads this file. Every picture on screen (and the header) gets a "Change"
// button; a new photo is shrunk (max 1600px wide, WebP) and uploaded to the website server right away
// (POST /site-api/pictures, folder land-trips) and shown in place. Nothing is live until Save, which sends this trip's
// whole list of changed pictures (PUT /site-api/picture-swaps/<trip>): then everyone sees them, no deploy needed.
// Needs the admin login (the same browser's admin token). The page's own files are never changed.
(function () {
  const S = window.WSJSwaps; if (!S || window.WSJPictureEditor) return;
  window.WSJPictureEditor = true;
  const TOKEN_KEY = 'cruiseAdminAuthToken';
  const trip = S.trip();
  const tripName = (document.querySelector('.hero h1, h1') || {}).textContent || trip;
  const pending = new Map();   // original -> new url, or null = back to the original picture
  const savedFor = () => new Map(S.rows().filter((r) => r.trip === trip).map((r) => [r.original, r.url]));
  let saved = savedFor();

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
  .pe-mark{outline:3px solid #708F53;outline-offset:-3px}
  @media (max-width:640px){.pe-bar{padding:10px 14px;gap:8px}.pe-bar .pe-grow{flex-basis:100%}.pe-btn{flex:1}.pe-pic button{padding:7px 11px;font-size:13px}}`;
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
    if (hero && S.heroOriginal()) out.push({ el: hero, original: S.heroOriginal(), what: 'header picture' });
    document.querySelectorAll('img').forEach((img) => {
      if (img.closest('.global-nav, .site-footer, .pe-bar, .pe-layer, [data-pe-skip]')) return;
      const original = S.originalOf(img);
      if (!isPhoto(original)) return;
      out.push({ el: img, original, what: img.getAttribute('alt') || 'picture' });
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
      if (!hit || !(t.el === hit || t.el.contains(hit) || (t.el.parentElement && t.el.parentElement.contains(hit) && !hit.closest('a,button') ))) continue;
      list.push({ ...t, x: x + scrollX, y: y + scrollY, narrow: r.width < 260 });
    }
    // the same picture twice on screen gets one button set (both change together)
    const seen = new Set();
    layer.innerHTML = list.filter((t) => !seen.has(t.original) && seen.add(t.original)).map((t) => {
      const changed = pending.has(t.original) ? pending.get(t.original) !== null : saved.has(t.original);
      const label = busy === t.original ? 'Uploading…' : changed ? '✓ Change' : 'Change';
      return `<div class="pe-pic${t.narrow ? ' pe-narrow' : ''}" style="left:${t.x}px;top:${t.y}px" data-orig="${esc(t.original)}" data-what="${esc(t.what)}">
        <button type="button" class="pe-change${changed ? ' pe-done' : ''}" ${busy ? 'disabled' : ''} title="${changed ? 'Changed (not live until Save if just done). Click to pick another photo' : 'Change this ' + esc(t.what)}">${busy === t.original ? '' : '&#128247;'} ${label}</button>
        ${changed && busy !== t.original ? '<button type="button" class="pe-undo" title="Show the original picture again">Undo</button>' : ''}
      </div>`;
    }).join('');
    layer.style.display = '';
  }
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(place); } };
  addEventListener('scroll', later, { capture: true, passive: true });
  addEventListener('resize', later);
  new MutationObserver((m) => { if (m.some((x) => !layer.contains(x.target) && !bar.contains(x.target))) later(); })
    .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'style', 'class', 'open', 'hidden'] });
  document.addEventListener('load', later, true);   // pictures finishing loading change the layout

  layer.addEventListener('click', (e) => {
    const box = e.target.closest('.pe-pic'); if (!box) return;
    e.preventDefault(); e.stopPropagation();
    if (e.target.closest('.pe-undo')) {
      const o = box.dataset.orig;
      if (saved.has(o)) pending.set(o, null); else pending.delete(o);
      S.preview(o, null); intro(); later(); return;
    }
    picking = box.dataset.orig; file.value = ''; file.click();
  });
  file.addEventListener('change', async () => {
    const f = file.files[0], original = picking; if (!f || !original) return;
    busy = original; place(); say(`Uploading ${f.name}…`);
    try {
      const data = await shrink(f);
      const res = await fetch('/site-api/pictures', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ folder: 'land-trips', data, name: f.name }) });
      const body = await res.json().catch(() => ({}));
      if (res.status === 401) throw new Error('Your admin login has expired. Log in to the admin again (in another tab), then try again.');
      if (!res.ok) throw new Error(body.message || `The website server said ${res.status}.`);
      pending.set(original, body.url);
      S.preview(original, body.url);
      busy = null; intro();
    } catch (err) {
      busy = null; say(`Couldn't use that picture: ${err.message}`, 'err');
    }
    later();
  });

  // a photo from a phone or camera can be huge: 1600px wide at most, WebP (JPEG where the browser can't make WebP)
  async function shrink(f) {
    if (!/^image\//.test(f.type)) throw new Error('please pick a photo (JPG, PNG, WebP or HEIC saved as JPG).');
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
    const list = new Map(saved);
    pending.forEach((url, o) => (url ? list.set(o, url) : list.delete(o)));
    saveBtn.disabled = true; say('Saving…');
    try {
      const res = await fetch(`/site-api/picture-swaps/${encodeURIComponent(trip)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ swaps: [...list].map(([original, url]) => ({ original, url, header: original === S.heroOriginal() })) }) });
      const body = await res.json().catch(() => ({}));
      if (res.status === 401) throw new Error('your admin login has expired. Log in to the admin again (in another tab), then click Save again.');
      if (!res.ok) throw new Error(body.message || `the website server said ${res.status}.`);
      S.setRows(S.rows().filter((r) => r.trip !== trip).concat(body));
      saved = savedFor(); pending.clear(); intro();
      say('Saved. The live page now shows these pictures for everyone (no deploy needed).', 'ok');
      later();
    } catch (err) { saveBtn.disabled = false; say(`Not saved: ${err.message}`, 'err'); }
  });
  function leave() {
    const u = new URL(location.href); u.searchParams.delete('edit');
    location.href = u.pathname + (u.search || '') + u.hash;
  }
  cancelBtn.addEventListener('click', () => {
    if (pending.size && !confirm(`Throw away ${pending.size} picture change${pending.size > 1 ? 's' : ''}? They aren't on the website yet.`)) return;
    pending.clear(); leave();
  });
  addEventListener('beforeunload', (e) => { if (pending.size) { e.preventDefault(); e.returnValue = ''; } });

  intro(); place();
})();
