// Picture swaps (since 2026-12-12): pictures changed in the land trip page picture editor (admin → Trips → Land Trips →
// Edit Page), read live from the website server (GET /site-api/picture-swaps, server/site-api/picture-swaps.js), so a
// save shows on the website right away, no deploy. Each swap = "on this trip's page, show picture B instead of A".
// - On a land trip page (<body data-trip="morocco">): that trip's swaps, by the picture's original address, whatever
//   draws it (written in the page, drawn by the page's script later, or the header's background).
// - Everywhere (this file is also loaded by the footer): a trip's HEADER picture swap also changes its cards
//   (inline background-image) on the home page, listings, the other Austria pages...
// The land trip pages load this file in their <head> (data-land-trip) so the header waits for it (max 1.5 s) instead of
// showing the old picture first. With ?edit=pictures it also loads js/picture-editor.js.
(function () {
  if (window.WSJSwaps) return;
  const me = document.currentScript;
  const tripPage = !!(me && me.hasAttribute('data-land-trip'));
  const root = document.documentElement;
  let rows = [], work = {}, heroOrig = null, started = false;

  if (tripPage) {
    const st = document.createElement('style');
    st.textContent = 'html.ps-wait .hero{background-image:none !important}';
    document.head.appendChild(st);
    root.classList.add('ps-wait');
    setTimeout(() => root.classList.remove('ps-wait'), 1500);   // the server is slow or down: show the page's own pictures
  }

  const pathOf = (src) => { try { const u = new URL(src, location.href); return u.origin === location.origin ? decodeURIComponent(u.pathname) : null; } catch (e) { return null; } };
  const trip = () => (document.body && document.body.dataset.trip) || '';
  function buildMap() {
    work = {};
    rows.forEach((r) => { if (r.header) work[r.original] = r.url; });           // every trip's header (cards)
    rows.forEach((r) => { if (r.trip === trip()) work[r.original] = r.url; });  // this page's own
  }

  function fixImg(img) {
    const cur = img.getAttribute('src');
    if (!cur) return;
    const key = img.dataset.psOrig && cur === img.dataset.psUrl ? img.dataset.psOrig : pathOf(cur);
    if (!key) return;
    const to = work[key];
    if (to) {
      img.dataset.psOrig = key; img.dataset.psUrl = to;
      if (cur !== to) { img.removeAttribute('srcset'); img.setAttribute('src', to); }
    } else if (img.dataset.psOrig === key) {   // put back (editor Undo)
      delete img.dataset.psUrl; delete img.dataset.psOrig;
      if (cur !== key) img.setAttribute('src', key);
    }
  }
  // inline background-image: url('...') (trip cards); the original is remembered so an Undo can put it back
  function fixStyle(el) {
    const orig = el.dataset.psStyle || el.getAttribute('style');
    if (!orig || orig.indexOf('url(') < 0) return;
    let changed = false;
    const next = orig.replace(/url\((['"]?)([^'")]+)\1\)/g, (m, q, src) => { const to = work[pathOf(src)]; if (!to) return m; changed = true; return `url('${to}')`; });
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
    const to = heroOrig && work[heroOrig];
    hero.style.backgroundImage = to ? `linear-gradient(transparent, transparent), url('${to}')` : '';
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
    heroOriginal: () => heroOrig,
    // the page's original address of a picture (even after it was swapped)
    originalOf: (img) => (img.dataset.psOrig && img.getAttribute('src') === img.dataset.psUrl ? img.dataset.psOrig : pathOf(img.getAttribute('src') || '')),
    // editor: show `url` for `original` on this page now (null = back to the original); not saved
    preview(original, url) {
      const keep = rows.filter((r) => !(r.trip === trip() && r.original === original));
      if (url) keep.push({ trip: trip(), original, url, header: original === heroOrig });
      rows = keep; start(); applyAll();
    },
    setRows(list) { rows = list.slice(); start(); applyAll(); },
  };

  if (tripPage && /[?&]edit=pictures\b/.test(location.search)) {
    ready.then(() => { const s = document.createElement('script'); s.src = `/js/picture-editor.js?t=${Date.now()}`; document.body.appendChild(s); });
  }
})();
