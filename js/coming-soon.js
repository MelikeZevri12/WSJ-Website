// The Coming Soon carousel on Home / About / Contact / Stay Updated (since 2026-11-29): the trips switched on in
// admin -> Website -> Coming Soon Trips, read live from the website server (GET /site-api/coming-soon). Clicking a card
// opens its waitlist form (js/waitlist.js, which saves the sign-up as tripSlug "idea-<slug>"). If the server can't be
// reached, or no trip is switched on, the Coming Soon section is hidden.
(function () {
  const row = document.getElementById('comingSoonRow');
  if (!row) return;
  const section = row.closest('.coming-soon');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ready = () => { row.removeAttribute('aria-busy'); document.dispatchEvent(new Event('wsj:coming-soon-ready')); };
  const hide = () => { if (section) section.hidden = true; ready(); };

  fetch('/site-api/coming-soon').then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((trips) => {
    if (!Array.isArray(trips) || !trips.length) return hide();
    row.innerHTML = trips.map((t, i) => `
      <div class="cs-postmark-card" data-idea="idea-${esc(t.slug)}" role="button" tabindex="0" aria-label="${esc(t.name)}: join the interest list">
        <div class="cs-postmark-photo${t.photo ? '' : ' cs-no-photo'}">
          ${t.photo ? `<img src="${esc(t.photo)}" alt="${esc(t.name)}"${t.photoPosition ? ` style="object-position:${esc(t.photoPosition)}"` : ''}${i > 1 ? ' loading="lazy"' : ''}>` : ''}
          <div class="cs-postmark-stamp">&#10022;</div>
        </div>
        <div class="cs-postmark-divider"></div>
        <div class="cs-postmark-title">${esc(t.name)}</div>
      </div>`).join('');
    row.style.setProperty('--cs-cols', Math.min(trips.length, 6));
    row.classList.toggle('cs-many', trips.length > 6);
    ready();
  }).catch(hide);
})();
