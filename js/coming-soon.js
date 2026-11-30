// The Coming Soon carousel on Home / About / Contact / Stay Updated (since 2026-11-29): the trips switched on in
// admin -> Website -> Coming Soon Trips, read live from the website server (GET /site-api/coming-soon). Each card links to
// the trip's own page, /coming-soon/<slug> (coming-soon-trip.html: photo, title, waitlist form). If the server can't be
// reached, or no trip is switched on, the Coming Soon section is hidden.
// Automatic carousel (2026-11-30): 5 cards at a time on desktop (css/trip-strips.css), one card further every few seconds,
// back to the start after the last; pauses while hovered / focused / just swiped, and doesn't move for visitors who asked
// their device for reduced motion. Dots under it jump to a position. Nothing moves when all cards already fit.
(function () {
  const row = document.getElementById('comingSoonRow');
  if (!row) return;
  const section = row.closest('.coming-soon');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ready = () => { row.removeAttribute('aria-busy'); document.dispatchEvent(new Event('wsj:coming-soon-ready')); };
  const hide = () => { if (section) section.hidden = true; ready(); };
  const EVERY_MS = 3500, RESUME_AFTER_MS = 6000;

  fetch('/site-api/coming-soon').then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((trips) => {
    if (!Array.isArray(trips) || !trips.length) return hide();
    row.innerHTML = trips.map((t, i) => `
      <a class="cs-postmark-card" href="/coming-soon/${esc(t.slug)}" data-idea="idea-${esc(t.slug)}" aria-label="${esc(t.name)}: join the waitlist">
        <div class="cs-postmark-photo${t.photo ? '' : ' cs-no-photo'}">
          ${t.photo ? `<img src="${esc(t.photo)}" alt="${esc(t.name)}"${t.photoPosition ? ` style="object-position:${esc(t.photoPosition)}"` : ''}${i > 4 ? ' loading="lazy"' : ''}>` : ''}
          <div class="cs-postmark-stamp">&#10022;</div>
        </div>
        <div class="cs-postmark-divider"></div>
        <div class="cs-postmark-title">${esc(t.name)}</div>
      </a>`).join('');
    ready();
    carousel();
  }).catch(hide);

  function carousel() {
    const cards = [...row.children];
    const dots = document.createElement('div');
    dots.className = 'cs-dots';
    row.after(dots);
    const step = () => (cards[1] ? cards[1].offsetLeft - cards[0].offsetLeft : row.clientWidth);
    const maxIndex = () => Math.max(0, Math.round((row.scrollWidth - row.clientWidth) / step()));
    const index = () => Math.round(row.scrollLeft / step());
    const go = (i) => row.scrollTo({ left: i * step(), behavior: 'smooth' });

    // dots: one per position; redrawn when the window size changes how many cards fit
    function drawDots() {
      const n = maxIndex() + 1;
      row.classList.toggle('cs-few', n === 1);
      dots.hidden = n === 1;
      if (dots.children.length !== n) {
        dots.innerHTML = Array.from({ length: n }, (_, i) => `<button type="button" class="cs-dot" aria-label="Show trip ${i + 1}"></button>`).join('');
      }
      [...dots.children].forEach((d, i) => d.classList.toggle('on', i === Math.min(index(), n - 1)));
    }
    dots.addEventListener('click', (e) => {
      const d = e.target.closest('.cs-dot'); if (!d) return;
      go([...dots.children].indexOf(d)); pauseFor(RESUME_AFTER_MS);
    });
    let raf = 0;
    row.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(drawDots); }, { passive: true });
    window.addEventListener('resize', drawDots);
    drawDots();

    // moving by itself
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let hovered = false, focused = false, pausedUntil = 0;
    const pauseFor = (ms) => { pausedUntil = Date.now() + ms; };
    row.addEventListener('mouseenter', () => { hovered = true; });
    row.addEventListener('mouseleave', () => { hovered = false; });
    section.addEventListener('focusin', () => { focused = true; });
    section.addEventListener('focusout', () => { focused = false; });
    ['pointerdown', 'touchstart', 'wheel'].forEach((ev) => row.addEventListener(ev, () => pauseFor(RESUME_AFTER_MS), { passive: true }));
    let visible = true;
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => { visible = es[0].isIntersecting; }).observe(row);
    setInterval(() => {
      if (document.hidden || !visible || hovered || focused || Date.now() < pausedUntil) return;
      const max = maxIndex(); if (!max) return;
      const i = index();
      go(i >= max ? 0 : i + 1);
    }, EVERY_MS);
  }
})();
