// Home + About trip strips, filled from js/trips.js:
//   #soonGrid   - "Departing Soon": the next SOON_LIMIT departures (cruises + land trips), not sold out, sideways slider.
//                 While a sale is on (js/black-friday.js, home page only) it shows just the sale trips instead.
//   #cruise-grid - every upcoming cruise and 3+ cruise journey (not sold out), sideways slider
//   #land-grid   - every upcoming land trip, sideways slider
// Each slider's year buttons are built from the years that actually have trips;
// picking a year on the land trips also links each card to that year.
(function(){
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // "8-day Worldschooling Mediterranean Ravenna to Barcelona Cruise" -> "Mediterranean Ravenna to Barcelona Cruise"
  const shortTitle = (t) => String(t || "").replace(/^(\d+-(leg|day)\s+)+/i, "").replace(/^(mini\s+)?worldschooling\s+/i, "");
  const bySoonest = (a, b) => String(a.sortDate).localeCompare(String(b.sortDate));
  // "Trips Filling Up Now": how many of the soonest departures the slider holds (3 per view on desktop)
  const SOON_LIMIT = 8;

  const CALENDAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="1.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>';
  function priceHTML(c){
    if (!c.price) return `<div><div class="cc-price">${c.onRequest ? "Contact for availability" : c.tag && /waitlist/i.test(c.tag) ? "Waitlist" : "Coming soon"}</div></div>`;
    return `<div><div class="cc-price-label">Starting from</div><div class="cc-price">${esc(c.price)} <small>/ ${c.per === "family" ? "family" : "person"}</small></div></div>`;
  }
  // Two stacked zones: the photo on top (fully visible), the dates, name,
  // price and Learn More on a navy band underneath.
  function cardHTML(c){
    return `<a href="${esc(c.href)}" target="_blank" rel="noopener" class="spotlight-card style-photo trip-card${c.photo ? " has-photo" : ""}${c.promoCode ? " has-bf" : ""}">` +
      `<div class="sp-photo"${c.photo ? ` style="background-image:url('${esc(c.photo)}')"` : ""}></div>` +
      (c.photo ? "" : `<span class="sp-caption">Photo: ${esc(c.photoLabel)}</span>`) +
      (c.tag ? `<span class="cc-tag">${esc(c.tag)}</span>` : "") +
      (c.promoCode ? `<span class="bf-ribbon">${esc(c.promoLabel)}</span>` : "") +
      `<div class="sp-overlay"><div class="spotlight-dates">${CALENDAR}<span>${esc(c.dates)}</span></div>` +
      `<div class="spotlight-title">${esc(shortTitle(c.title))}</div>` +
      (c.shipLine ? `<div class="cc-ship">${esc(c.shipLine)}</div>` : "") +
      (c.promoCode ? `<div class="cc-bf-code">Code <strong>${esc(c.promoCode)}</strong></div>` : "") +
      `<div class="cc-foot">${priceHTML(c)}<span class="cc-more">Learn More</span></div></div></a>`;
  }

  // arrowsHost: where the ‹ › buttons go (default: after the year buttons, or just above the cards)
  function setupSlider(gridId, years, cardsFor, arrowsHost){
    const grid = document.getElementById(gridId);
    if (!grid) return;
    const row = document.querySelector(`.trip-filter-row[data-filter-target="${gridId}"]`);
    const emptyNote = document.querySelector(`.trip-empty-note[data-empty-for="${gridId}"]`);
    let year = null;
    // ‹ › buttons, only shown when there's more to scroll to
    const arrows = document.createElement("div");
    arrows.className = "strip-arrows";
    arrows.innerHTML = '<button type="button" class="strip-arrow" data-dir="-1" aria-label="Previous trips">&#8249;</button><button type="button" class="strip-arrow" data-dir="1" aria-label="More trips">&#8250;</button>';
    if (arrowsHost) arrowsHost.prepend(arrows);
    else (row || grid).insertAdjacentElement(row ? "afterend" : "beforebegin", arrows);
    const [prev, next] = arrows.querySelectorAll("button");
    function updateArrows(){
      const max = grid.scrollWidth - grid.clientWidth;
      arrows.hidden = max <= 2;
      prev.disabled = grid.scrollLeft <= 2;
      next.disabled = grid.scrollLeft >= max - 2;
    }
    arrows.addEventListener("click", (e) => {
      const btn = e.target.closest(".strip-arrow");
      if (!btn) return;
      const card = grid.querySelector(".spotlight-card");
      const step = card ? card.getBoundingClientRect().width + 18 : grid.clientWidth;
      grid.scrollBy({ left: Number(btn.dataset.dir) * step, behavior: "smooth" });
    });
    grid.addEventListener("scroll", updateArrows, { passive: true });
    window.addEventListener("resize", updateArrows);

    function draw(){
      const cards = cardsFor(year).sort(bySoonest);
      grid.innerHTML = cards.map(cardHTML).join("");
      grid.scrollLeft = 0;
      if (emptyNote) emptyNote.hidden = cards.length > 0;
      updateArrows();
    }
    if (row) {
      row.innerHTML = '<button type="button" class="trip-filter-btn active" data-year="all" aria-pressed="true">All</button>' +
        years.map((y) => `<button type="button" class="trip-filter-btn" data-year="${y}" aria-pressed="false">${y}</button>`).join("");
      row.hidden = years.length < 2;   // nothing to filter with a single year (the buttons appear once trips span 2+ years)
      row.addEventListener("click", (e) => {
        const btn = e.target.closest(".trip-filter-btn");
        if (!btn) return;
        row.querySelectorAll(".trip-filter-btn").forEach((b) => { b.classList.toggle("active", b === btn); b.setAttribute("aria-pressed", String(b === btn)); });
        year = btn.dataset.year === "all" ? null : Number(btn.dataset.year);
        draw();
      });
    }
    draw();
  }

  // Sale cards (js/black-friday.js): every sale trip + year still upcoming, linked to that year
  function promoCards(W){
    const P = window.WSJPromo;
    if (!P || !P.on) return [];
    return Object.keys(P.trips).flatMap((slug) => P.trips[slug].years.map((y) => {
      const c = W.landTrips(y).find((t) => t.slug === slug);
      return c && { ...c, tag: null, promoCode: P.trips[slug].code, promoLabel: P.label };
    })).filter(Boolean);
  }
  let promoShown = false;
  function setupPromo(W){
    const soon = document.getElementById("soonGrid");
    const cards = soon ? promoCards(W) : [];
    if (!cards.length) return;
    promoShown = true;
    const strip = soon.closest(".spotlight-strip");
    strip.classList.add("is-bf");
    strip.querySelector(".eyebrow").textContent = window.WSJPromo.label;
    strip.querySelector("h3").textContent = "Black Friday Deals Are Here";
    setupSlider("soonGrid", [], () => cards.slice(), soon.parentElement.querySelector(".spotlight-actions"));
  }

  async function init(){
    const W = window.WSJ;
    // Land trips need no network - draw them straight away
    setupSlider("land-grid", W.landYears(), (y) => W.landTrips(y));
    setupPromo(W);

    const soon = document.getElementById("soonGrid");
    const cruiseGrid = document.getElementById("cruise-grid");
    if (!soon && !cruiseGrid) return;
    let data;
    try {
      data = await W.loadCruiseCards();
    } catch (e) {
      if (cruiseGrid) cruiseGrid.outerHTML = '<p class="trip-empty-note">Cruises couldn’t be loaded right now. <a href="/worldschooling-trips#cruises">See all cruises</a></p>';
      setupSoon(() => W.landTrips());
      return;
    }
    const cruiseCards = [...data.cruises, ...data.journeys].filter((c) => !c.soldOut);
    const cruiseYears = [...new Set(cruiseCards.map((c) => c.year))].sort();
    setupSlider("cruise-grid", cruiseYears, (y) => cruiseCards.filter((c) => !y || c.year === y));
    // individual cruises + land trips (journeys repeat their first cruise's date)
    setupSoon(() => [...data.cruises.filter((c) => !c.soldOut), ...W.landTrips()]);
  }
  function setupSoon(all){
    const soon = document.getElementById("soonGrid");
    if (soon && !promoShown) setupSlider("soonGrid", [], () => all().sort(bySoonest).slice(0, SOON_LIMIT), soon.parentElement.querySelector(".spotlight-actions"));
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
