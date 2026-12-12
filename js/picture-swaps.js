// Picture swaps (since 2026-12-12): pictures changed in the land trip page picture editor (admin → Trips → Land Trips →
// Edit Page), read live from the website server (GET /site-api/picture-swaps, server/site-api/picture-swaps.js), so a
// save shows on the website right away, no deploy. Each swap = "on this trip's page, at this SPOT, show picture B
// instead of A". A spot = the section + the card's own title (or the picture's alt text), see spotOf(): the same photo
// file used in the itinerary and in a card are two spots, each changed on its own (user 2026-12-12).
// - On a land trip page (<body data-trip="morocco">): that trip's swaps, whatever draws the picture (written in the
//   page, drawn by the page's script later, or the header's background).
// - Everywhere (this file is also loaded by the footer): a trip's HEADER picture swap also changes its cards
//   (inline background-image) on the home page, listings, the other Austria pages...
// The land trip pages load this file in their <head> (data-land-trip) so the header waits for it (max 1.5 s) instead of
// showing the old picture first. With ?edit=pictures it also loads js/picture-editor.js.
(function () {
  if (window.WSJSwaps) return;
  const me = document.currentScript;
  const tripPage = !!(me && me.hasAttribute('data-land-trip'));
  const root = document.documentElement;
  let rows = [], headerMap = {}, heroOrig = null, started = false;

  if (tripPage) {
    const st = document.createElement('style');
    st.textContent = 'html.ps-wait .hero{background-image:none !important}';
    document.head.appendChild(st);
    root.classList.add('ps-wait');
    setTimeout(() => root.classList.remove('ps-wait'), 1500);   // the server is slow or down: show the page's own pictures
  }

  const pathOf = (src) => { try { const u = new URL(src, location.href); return u.origin === location.origin ? decodeURIComponent(u.pathname) : null; } catch (e) { return null; } };
  const trip = () => (document.body && document.body.dataset.trip) || '';
  // WHICH place a picture is on the page: its section + its card's own title (or its alt text). The header = 'header'.
  function spotOf(el) {
    if (el.matches && el.matches('.hero')) return 'header';
    const sec = el.closest('section[id]');
    let label = '';
    for (let n = el.parentElement, k = 0; n && n !== sec && k < 6; n = n.parentElement, k++) {
      const h = n.querySelector('.stop-title, h3, h4, h5');
      if (h && n.querySelectorAll('img:not([data-ps-extra])').length === 1) { label = h.textContent; break; }   // a card with just this picture
    }
    if (!label) label = el.getAttribute('alt') || '';
    return ((sec ? sec.id : '') + ' · ' + label).replace(/\s+/g, ' ').trim().slice(0, 160);
  }
  function buildMap() {
    headerMap = {};
    rows.forEach((r) => { if (r.header && r.url !== r.original) headerMap[r.original] = r.url; });   // every trip's header (cards)
  }
  // this page's change for (original, spot): one for exactly that spot, else an older change saved without a spot
  function rowFor(original, spot) {
    const mine = rows.filter((r) => r.trip === trip() && r.original === original);
    return mine.find((r) => r.spot === spot) || mine.find((r) => !r.spot) || null;
  }
  function urlFor(original, spot) { const r = rowFor(original, spot); return r ? r.url : null; }

  function fixImg(img) {
    if (img.dataset.psExtra) return;   // a carousel's extra picture (below)
    const cur = img.getAttribute('src');
    if (!cur) return;
    const key = img.dataset.psOrig && cur === img.dataset.psUrl ? img.dataset.psOrig : pathOf(cur);
    if (!key) return;
    const row = tripPage ? rowFor(key, spotOf(img)) : null;
    const to = row && row.url;
    if (to && to !== key) {
      img.dataset.psOrig = key; img.dataset.psUrl = to;
      if (cur !== to) { img.removeAttribute('srcset'); img.setAttribute('src', to); }
    } else if (img.dataset.psOrig === key) {   // put back (editor Undo / "keep the original here")
      delete img.dataset.psUrl; delete img.dataset.psOrig;
      if (cur !== key) img.setAttribute('src', key);
    }
    if (tripPage) carousel(img, (row && row.extra) || []);
  }

  // A place with more than one picture (Austria itinerary days, since 2026-12-12) = a carousel in the same frame:
  // swipe on phones, arrows on computers, dots. One picture = the plain picture, as before.
  function carousel(img, extra) {
    const car = img.parentElement && img.parentElement.closest('.ps-car');
    const key = extra.join('|');
    if (car && car.dataset.extra === key) return;
    if (car) { car.parentNode.insertBefore(img, car); car.remove(); }
    if (!extra.length) return;
    const box = document.createElement('div'); box.className = 'ps-car'; box.dataset.extra = key;
    const track = document.createElement('div'); track.className = 'ps-track';
    img.parentNode.insertBefore(box, img);
    track.appendChild(img);
    extra.forEach((u) => {
      const i = document.createElement('img');
      i.src = u; i.alt = img.alt || ''; i.loading = 'lazy'; i.dataset.psExtra = '1'; i.setAttribute('data-pe-skip', '');
      track.appendChild(i);
    });
    const n = extra.length + 1;
    box.innerHTML = '';
    box.appendChild(track);
    box.insertAdjacentHTML('beforeend', '<button type="button" class="ps-prev" aria-label="Previous picture">&#8249;</button><button type="button" class="ps-next" aria-label="Next picture">&#8250;</button>'
      + '<div class="ps-dots">' + Array.from({ length: n }, (_, k) => '<i' + (k ? '' : ' class="on"') + '></i>').join('') + '</div>');
    const dots = box.querySelectorAll('.ps-dots i'), prev = box.querySelector('.ps-prev'), next = box.querySelector('.ps-next');
    const at = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    const go = (k) => track.scrollTo({ left: Math.max(0, Math.min(n - 1, k)) * track.clientWidth, behavior: 'smooth' });
    const mark = () => { const k = at(); dots.forEach((d, j) => d.classList.toggle('on', j === k)); prev.hidden = k <= 0; next.hidden = k >= n - 1; };
    track.addEventListener('scroll', mark, { passive: true });
    mark();
    prev.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); go(at() - 1); });
    next.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); go(at() + 1); });
    // computers: drag with the mouse like a swipe (touch screens swipe natively), and the arrow keys when it's focused
    track.tabIndex = 0; track.setAttribute('aria-label', 'Pictures of this day: drag, swipe or use the arrow keys');
    track.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); go(at() + (e.key === 'ArrowRight' ? 1 : -1)); } });
    track.addEventListener('dragstart', (e) => e.preventDefault());
    let drag = null;
    track.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      drag = { x: e.clientX, left: track.scrollLeft, start: at(), moved: false };
      track.setPointerCapture(e.pointerId); track.classList.add('ps-drag');
    });
    track.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x; if (Math.abs(dx) > 4) drag.moved = true;
      track.scrollLeft = drag.left - dx;
    });
    const endDrag = (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, d = drag;
      track.classList.remove('ps-drag');
      go(Math.abs(dx) > track.clientWidth * 0.15 ? d.start + (dx < 0 ? 1 : -1) : d.start);   // a short drag snaps back
      setTimeout(() => { if (drag === d) drag = null; }, 0);
    };
    track.addEventListener('pointerup', endDrag);
    track.addEventListener('pointercancel', endDrag);
    track.addEventListener('click', (e) => { if (drag && drag.moved) { e.preventDefault(); e.stopPropagation(); } }, true);   // a drag isn't a click
  }
  const carCss = document.createElement('style');
  carCss.textContent = '.ps-car{position:absolute;inset:0;overflow:hidden}'
    + '.ps-track{display:flex;width:100%;height:100%;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;-webkit-overflow-scrolling:touch}'
    + '.ps-track::-webkit-scrollbar{display:none}'
    + '.ps-track img{position:static !important;flex:0 0 100%;width:100%;height:100%;object-fit:cover;scroll-snap-align:start;display:block}'
    + '.ps-prev,.ps-next{position:absolute;top:50%;transform:translateY(-50%);width:34px;height:34px;border-radius:50%;border:0;background:rgba(255,253,247,.88);color:#152230;font-size:22px;line-height:1;cursor:pointer;display:grid;place-items:center;opacity:.85;transition:opacity .15s;box-shadow:0 2px 8px rgba(0,0,0,.25);z-index:1}'
    + '.ps-prev{left:8px}.ps-next{right:8px}.ps-prev:hover,.ps-next:hover,.ps-prev:focus-visible,.ps-next:focus-visible{opacity:1}'
    + '.ps-prev[hidden],.ps-next[hidden]{display:none}'
    + '@media (hover:none){.ps-prev,.ps-next{display:none}}'
    + '@media (hover:hover){.ps-track{cursor:grab}.ps-track.ps-drag{cursor:grabbing;scroll-snap-type:none}}'
    + '.ps-track:focus-visible{outline:3px solid rgba(255,255,255,.9);outline-offset:-3px}'
    + '.ps-dots{position:absolute;left:0;right:0;bottom:8px;display:flex;justify-content:center;gap:6px;pointer-events:none}'
    + '.ps-dots i{width:7px;height:7px;border-radius:50%;background:rgba(255,255,255,.55);box-shadow:0 0 2px rgba(0,0,0,.4)}.ps-dots i.on{background:#fff}';
  document.head.appendChild(carCss);
  // inline background-image: url('...') (trip cards) follow the trips' header swaps; the original style is remembered
  function fixStyle(el) {
    const orig = el.dataset.psStyle || el.getAttribute('style');
    if (!orig || orig.indexOf('url(') < 0) return;
    let changed = false;
    const next = orig.replace(/url\((['"]?)([^'")]+)\1\)/g, (m, q, src) => { const to = headerMap[pathOf(src)]; if (!to) return m; changed = true; return "url('" + to + "')"; });
    if (changed) { if (!el.dataset.psStyle) el.dataset.psStyle = orig; if (el.getAttribute('style') !== next) el.setAttribute('style', next); }
    else if (el.dataset.psStyle) { el.setAttribute('style', el.dataset.psStyle); delete el.dataset.psStyle; }
  }
  // the land trip page header: a CSS background (page <style>), read once
  function fixHero() {
    const hero = tripPage && document.querySelector('header.hero, .hero');
    if (!hero) return;
    if (heroOrig === null) {
      hero.style.backgroundImage = '';
      const urls = [...getComputedStyle(hero).backgroundImage.matchAll(/url\(["']?([^"')]+)["']?\)/g)];
      heroOrig = urls.length ? pathOf(urls[urls.length - 1][1]) : '';
      if (heroOrig) hero.dataset.psOrig = heroOrig;
    }
    const to = heroOrig && urlFor(heroOrig, 'header');
    hero.style.backgroundImage = to && to !== heroOrig ? "linear-gradient(transparent, transparent), url('" + to + "')" : '';
  }
  function applyIn(node) {
    if (node.nodeType !== 1) return;
    if (node.tagName === 'IMG') fixImg(node);
    else if (node.hasAttribute('style')) fixStyle(node);
    node.querySelectorAll && node.querySelectorAll('img[src], [style*="url("]').forEach((el) => (el.tagName === 'IMG' ? fixImg(el) : fixStyle(el)));
  }
  function applyAll() { buildMap(); if (document.body) { fixHero(); applyIn(document.body); } }

  function start() {
    if (started) return; started = true;
    root.classList.remove('ps-wait');   // first, so the header's own picture can be read (same moment: nothing is drawn in between)
    applyAll();
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'childList') m.addedNodes.forEach(applyIn);
        else if (m.attributeName === 'src' && m.target.tagName === 'IMG') fixImg(m.target);
        else if (m.attributeName === 'style' && m.target !== document.querySelector('.hero')) fixStyle(m.target);
      }
    }).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'style'] });
  }

  const ready = fetch('/site-api/picture-swaps').then((r) => (r.ok ? r.json() : [])).catch(() => [])
    .then((list) => { rows = Array.isArray(list) ? list : []; })
    .then(() => new Promise((res) => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', res, { once: true }) : res())))
    .then(() => { if (rows.length || tripPage) start(); else root.classList.remove('ps-wait'); });

  window.WSJSwaps = {
    ready,
    rows: () => rows.slice(),
    trip,
    spotOf,
    heroOriginal: () => heroOrig,
    // the page's original address of a picture (even after it was swapped)
    originalOf: (img) => (img.dataset.psOrig && img.getAttribute('src') === img.dataset.psUrl ? img.dataset.psOrig : pathOf(img.getAttribute('src') || '')),
    // editor: show `url` for `original` at `spot` now (null = drop that spot's change); not saved
    preview(original, spot, url, extra) {
      const keep = rows.filter((r) => !(r.trip === trip() && r.original === original && (r.spot || '') === spot));
      if (url) keep.push({ trip: trip(), original, spot, url, ...(extra && extra.length ? { extra } : {}), header: spot === 'header' });
      rows = keep; start(); applyAll();
    },
    setRows(list) { rows = list.slice(); start(); applyAll(); },
  };

  if (tripPage && /[?&]edit=pictures\b/.test(location.search)) {
    ready.then(() => { const s = document.createElement('script'); s.src = '/js/picture-editor.js?t=' + Date.now(); document.body.appendChild(s); });
  }
})();
