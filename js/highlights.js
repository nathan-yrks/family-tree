/**
 * Highlights Tab — Curated Archival Editorial Magazine
 * - Featured full-width Hero Spotlight Card when unfiltered (All Families + All Stories)
 * - Dual filter controls: Family Side (All / Nathan's Side / Megan's Side) + Theme Pills
 *   (All / Coincidences & Mysteries / Sea & Voyages / Wartime & Sacrifice / Trades & Crafts / Courage & Roots)
 *   with live badge counts
 * - Responsive 2-column magazine cards with framed historical photographs, subtle corner year/theme
 *   & family-side badges, Newsreader serif headlines, archival quote/fact callouts, primary citations,
 *   clickable ancestor chips, and direct "Inspect Source" & "View on Map" actions.
 */

window.HighlightsView = (function () {
  const THEMES = [
    { id: "all", label: "All Stories" },
    { id: "coincidence", label: "Coincidences & Mysteries" },
    { id: "sea", label: "Sea & Voyages" },
    { id: "war", label: "Wartime & Sacrifice" },
    { id: "trades", label: "Trades & Crafts" },
    { id: "courage", label: "Courage & Roots" },
  ];

  const THEME_LABELS = {
    coincidence: "Coincidences & Mysteries",
    sea: "Sea & Voyages",
    war: "Wartime & Sacrifice",
    trades: "Trades & Crafts",
    courage: "Courage & Roots",
  };

  const THEME_ACCENTS = {
    coincidence: "#B59268",
    sea: "#5E7D9A",
    war: "#A66E76",
    trades: "#7D684A",
    courage: "#6C9268",
  };

  const SIDE_META = {
    both: { label: "Both Families", dot: "#B59268" },
    nathan: { label: "Nathan’s Side", dot: "#5E7D9A" },
    megan: { label: "Megan’s Side", dot: "#6C9268" },
  };

  let state = {
    data: null,
    peopleById: {},
    artifactsById: {},
    placesById: {},
    callbacks: {},
    sideFilter: "all",  // "all" | "nathan" | "megan"
    themeFilter: "all", // "all" | "sea" | "war" | "coincidence" | "trades" | "courage"
    flashTimer: null,
  };

  function esc(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function hasMultipleSides() {
    if (!state.data) return false;
    if (Array.isArray(state.data.trees) && state.data.trees.length > 1) return true;
    return (state.data.highlights || []).some((h) => h.side === "megan" || h.side === "both");
  }

  function matchesSide(itemSide, filter) {
    if (!filter || filter === "all") return true;
    return itemSide === filter || itemSide === "both";
  }

  function matchesTheme(itemTheme, filter) {
    if (!filter || filter === "all") return true;
    return itemTheme === filter;
  }

  function buildPersonChipsHtml(personIds) {
    const people = (personIds || []).map((pid) => state.peopleById[pid]).filter(Boolean);
    if (!people.length) return "";
    const counts = {};
    people.forEach((p) => {
      counts[p.name] = (counts[p.name] || 0) + 1;
    });
    return `
      <div class="hl-chips" aria-label="Featured ancestors">
        ${people
          .map((p) => {
            const label = counts[p.name] > 1 && p.lifespan ? `${p.name} (${p.lifespan})` : p.name;
            return `<button type="button" class="person-chip" data-hl-person="${esc(p.id)}">${esc(label)}</button>`;
          })
          .join("")}
      </div>
    `;
  }

  function buildActionButtonsHtml(hl) {
    const art = hl.artifactId ? state.artifactsById[hl.artifactId] : null;
    const place = hl.placeId ? state.placesById[hl.placeId] : null;
    const placeTitle = hl.placeLabel || place?.name || "Map";

    const inspectBtn = art
      ? `<button type="button" class="hl-btn-primary" data-hl-artifact="${esc(art.id)}" title="Inspect primary archival source: ${esc(art.title)}">
           <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>
           <span>Inspect Source</span>
         </button>`
      : "";

    const mapBtn = place
      ? `<button type="button" class="hl-btn-secondary" data-hl-place="${esc(place.id)}" title="View ${esc(placeTitle)} on the interactive map">
           <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
           <span>View on Map</span>
         </button>`
      : "";

    return `<div class="hl-card-actions">${inspectBtn}${mapBtn}</div>`;
  }

  function renderHeroCard(hl) {
    const themeLabel = THEME_LABELS[hl.theme] || hl.theme;
    const accent = THEME_ACCENTS[hl.theme] || "#B59268";
    const sideInfo = SIDE_META[hl.side] || SIDE_META.both;
    const art = hl.artifactId ? state.artifactsById[hl.artifactId] : null;
    const imgStyle = hl.imagePosition ? ` style="object-position:${esc(hl.imagePosition)}"` : "";

    return `
      <article class="hl-hero" data-highlight-id="${esc(hl.id)}">
        <div class="hl-hero-media ${art ? "is-clickable" : ""}" ${art ? `data-hl-artifact="${esc(art.id)}" role="button" tabindex="0" aria-label="Inspect primary source for ${esc(hl.title)}"` : ""}>
          <img src="${esc(hl.image)}" alt="${esc(hl.imageAlt || hl.title)}" loading="eager" decoding="async"${imgStyle} />
          <div class="hl-media-scrim"></div>
          <div class="hl-badge-tl">
            <span class="hl-badge-featured-dot"></span>
            <span>Featured · ${esc(hl.year)}</span>
          </div>
          <div class="hl-badge-tr">
            <span class="hl-side-dot" style="background:${sideInfo.dot}"></span>
            <span>${esc(sideInfo.label)}</span>
          </div>
          ${
            hl.placeLabel
              ? `<div class="hl-badge-bl">
                   <span>${esc(hl.placeLabel)}</span>
                 </div>`
              : ""
          }
        </div>
        <div class="hl-hero-body">
          <div class="hl-hero-eyebrow">
            <span class="hl-hero-theme-tag">
              <span class="hl-theme-dot" style="background:${accent}"></span>
              <span>${esc(themeLabel)}</span>
            </span>
            ${hl.kicker ? `<span class="hl-hero-kicker-text">${esc(hl.kicker)}</span>` : ""}
          </div>
          <h2 class="hl-hero-title">${esc(hl.title)}</h2>
          <p class="hl-hero-summary">${esc(hl.summary)}</p>
          <div class="hl-callout" style="border-left-color:${accent}">
            <div class="hl-callout-text">${esc(hl.callout)}</div>
            <div class="hl-cite">${esc(hl.citation)}</div>
          </div>
          ${buildPersonChipsHtml(hl.personIds)}
          ${buildActionButtonsHtml(hl)}
        </div>
      </article>
    `;
  }

  function renderMagazineCard(hl) {
    const themeLabel = THEME_LABELS[hl.theme] || hl.theme;
    const accent = THEME_ACCENTS[hl.theme] || "#B59268";
    const sideInfo = SIDE_META[hl.side] || SIDE_META.both;
    const art = hl.artifactId ? state.artifactsById[hl.artifactId] : null;
    const imgStyle = hl.imagePosition ? ` style="object-position:${esc(hl.imagePosition)}"` : "";

    return `
      <article class="hl-card" data-highlight-id="${esc(hl.id)}">
        <div class="hl-card-media ${art ? "is-clickable" : ""}" ${art ? `data-hl-artifact="${esc(art.id)}" role="button" tabindex="0" aria-label="Inspect primary source for ${esc(hl.title)}"` : ""}>
          <img src="${esc(hl.image)}" alt="${esc(hl.imageAlt || hl.title)}" loading="lazy" decoding="async"${imgStyle} />
          <div class="hl-media-scrim"></div>
          <div class="hl-badge-tl">
            <span class="hl-theme-dot" style="background:${accent}"></span>
            <span>${esc(hl.year)}</span>
            <span class="hl-badge-sep">·</span>
            <span>${esc(themeLabel)}</span>
          </div>
          <div class="hl-badge-tr">
            <span class="hl-side-dot" style="background:${sideInfo.dot}"></span>
            <span>${esc(sideInfo.label)}</span>
          </div>
        </div>
        <div class="hl-card-body">
          ${hl.kicker ? `<div class="hl-card-kicker">${esc(hl.kicker)}</div>` : ""}
          <h3 class="hl-card-title">${esc(hl.title)}</h3>
          <p class="hl-card-summary">${esc(hl.summary)}</p>
          <div class="hl-callout" style="border-left-color:${accent}">
            <div class="hl-callout-text">${esc(hl.callout)}</div>
            <div class="hl-cite">${esc(hl.citation)}</div>
          </div>
          ${buildPersonChipsHtml(hl.personIds)}
          ${buildActionButtonsHtml(hl)}
        </div>
      </article>
    `;
  }

  function render() {
    const root = document.getElementById("highlights-root");
    if (!root || !state.data) return;

    const allHighlights = state.data.highlights || [];
    const multiSide = hasMultipleSides();
    const effectiveSide = multiSide ? state.sideFilter : "all";

    // Side counts across the full archive
    const sideCounts = {
      all: allHighlights.length,
      nathan: allHighlights.filter((h) => matchesSide(h.side, "nathan")).length,
      megan: allHighlights.filter((h) => matchesSide(h.side, "megan")).length,
    };

    // Highlights matching current side (used to compute live theme badge counts)
    const sideFiltered = allHighlights.filter((h) => matchesSide(h.side, effectiveSide));
    const themeCounts = { all: sideFiltered.length };
    THEMES.forEach((t) => {
      if (t.id !== "all") {
        themeCounts[t.id] = sideFiltered.filter((h) => h.theme === t.id).length;
      }
    });

    // Final visible highlights
    const visible = sideFiltered.filter((h) => matchesTheme(h.theme, state.themeFilter));
    const isUnfiltered = effectiveSide === "all" && state.themeFilter === "all";
    const featuredItem = isUnfiltered ? visible.find((h) => h.featured) || visible[0] || null : null;
    const gridItems = featuredItem ? visible.filter((h) => h.id !== featuredItem.id) : visible;

    const subtitle =
      effectiveSide === "nathan"
        ? "Shipwrecks, Victorian trades, Norfolk parish breakthroughs, and coastal stories verified across Nathan’s Wilson & Thomas lines."
        : effectiveSide === "megan"
          ? "Welsh peace petitions, Solent jazz stages, Italian dockland roots, and Bridlington coble-builders verified across Megan’s Garfield & Canale lines."
          : "Curated discoveries uniting both archives — from 1871 next-page neighbours on Ings Lane to North Atlantic wrecks, WWI sacrifice, and four centuries of craftsmanship.";

    const sideFilterHtml = multiSide
      ? `
        <div class="side-filter-strip hl-side-strip">
          <div class="segmented-pill" role="tablist" aria-label="Filter highlights by family side">
            ${[
              { id: "all", label: "All Families", count: sideCounts.all },
              { id: "nathan", label: "Nathan’s Side", count: sideCounts.nathan },
              { id: "megan", label: "Megan’s Side", count: sideCounts.megan },
            ]
              .map(
                (it) =>
                  `<button type="button" class="seg-btn ${effectiveSide === it.id ? "active" : ""}" data-hl-side="${it.id}" role="tab" aria-selected="${effectiveSide === it.id ? "true" : "false"}">${it.label}<span class="side-chip-count">${it.count}</span></button>`
              )
              .join("")}
          </div>
        </div>
      `
      : "";

    const themeFilterHtml = `
      <div class="filter-strip hl-theme-strip" role="tablist" aria-label="Filter highlights by theme">
        ${THEMES.map((t) => {
          const active = state.themeFilter === t.id;
          const cnt = themeCounts[t.id] || 0;
          return `
            <button type="button" class="filter-chip hl-theme-chip ${active ? "active" : ""}" data-hl-theme="${t.id}" role="tab" aria-selected="${active ? "true" : "false"}">
              ${t.id !== "all" ? `<span class="hl-chip-dot" style="background:${THEME_ACCENTS[t.id]}"></span>` : ""}
              <span>${esc(t.label)}</span>
              <span class="side-chip-count">${cnt}</span>
            </button>
          `;
        }).join("")}
      </div>
    `;

    const statusLineHtml = !isUnfiltered
      ? `
        <div class="hl-status-bar">
          <span>Showing <strong>${visible.length}</strong> ${visible.length === 1 ? "curated story" : "curated stories"}${state.themeFilter !== "all" ? ` in ${esc(THEME_LABELS[state.themeFilter])}` : ""}${effectiveSide !== "all" ? ` · ${esc(SIDE_META[effectiveSide].label)}` : ""}</span>
          <button type="button" class="hl-reset-link" data-hl-reset="1">Show all ${allHighlights.length} highlights</button>
        </div>
      `
      : "";

    const contentHtml = visible.length
      ? `
        ${featuredItem ? renderHeroCard(featuredItem) : ""}
        <div class="hl-grid">
          ${gridItems.map(renderMagazineCard).join("")}
        </div>
      `
      : `
        <div class="hl-empty">
          <p>No archival highlights match this filter combination yet.</p>
          <button type="button" class="btn-dark-pill" data-hl-reset="1">Show all highlights</button>
        </div>
      `;

    root.innerHTML = `
      <header class="hl-intro">
        <div class="hl-eyebrow">Curated Archival Highlights · 1661 – Present</div>
        <h1>Extraordinary Stories in the Archive</h1>
        <p>${esc(subtitle)}</p>
      </header>
      <div class="hl-controls">
        ${sideFilterHtml}
        ${themeFilterHtml}
        ${statusLineHtml}
      </div>
      ${contentHtml}
    `;

    bindEvents(root);
  }

  function bindEvents(root) {
    root.querySelectorAll("[data-hl-side]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sideFilter = btn.getAttribute("data-hl-side");
        render();
      });
    });

    root.querySelectorAll("[data-hl-theme]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.themeFilter = btn.getAttribute("data-hl-theme");
        render();
      });
    });

    root.querySelectorAll("[data-hl-reset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sideFilter = "all";
        state.themeFilter = "all";
        render();
      });
    });

    root.querySelectorAll("[data-hl-person]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.callbacks?.openPerson?.(btn.getAttribute("data-hl-person"));
      });
    });

    root.querySelectorAll("[data-hl-artifact]").forEach((el) => {
      const openArt = (e) => {
        e.stopPropagation();
        state.callbacks?.openArtifact?.(el.getAttribute("data-hl-artifact"));
      };
      el.addEventListener("click", openArt);
      if (el.tagName !== "BUTTON") {
        el.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openArt(e);
          }
        });
      }
    });

    root.querySelectorAll("[data-hl-place]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.callbacks?.focusPlace?.(btn.getAttribute("data-hl-place"));
      });
    });
  }

  function focusHighlight(highlightId) {
    if (!highlightId || !state.data) return;
    const hl = (state.data.highlights || []).find((h) => h.id === highlightId);
    if (!hl) return;

    // Ensure current filters don't hide the requested highlight
    let needsRender = false;
    if (state.sideFilter !== "all" && !matchesSide(hl.side, state.sideFilter)) {
      state.sideFilter = "all";
      needsRender = true;
    }
    if (state.themeFilter !== "all" && !matchesTheme(hl.theme, state.themeFilter)) {
      state.themeFilter = "all";
      needsRender = true;
    }
    if (needsRender) render();

    const root = document.getElementById("highlights-root");
    const target = root?.querySelector(`[data-highlight-id="${highlightId}"]`);
    if (!target) return;

    target.scrollIntoView({ behavior: "smooth", block: "center" });
    root.querySelectorAll(".hl-card-flash").forEach((n) => n.classList.remove("hl-card-flash"));
    // Trigger reflow to restart animation if repeated
    void target.offsetWidth;
    target.classList.add("hl-card-flash");
    if (state.flashTimer) clearTimeout(state.flashTimer);
    state.flashTimer = setTimeout(() => target.classList.remove("hl-card-flash"), 2200);
  }

  function syncMaps(data, peopleById, artifactsById, placesById) {
    state.data = data;
    state.peopleById = peopleById || {};
    state.artifactsById = artifactsById || {};
    if (!Object.keys(state.artifactsById).length && data?.artifacts) {
      data.artifacts.forEach((a) => (state.artifactsById[a.id] = a));
    }
    state.placesById = placesById || {};
    if (!Object.keys(state.placesById).length && data?.places) {
      data.places.forEach((p) => (state.placesById[p.id] = p));
    }
  }

  return {
    init(data, peopleById, artifactsById, placesById, callbacks = {}) {
      syncMaps(data, peopleById, artifactsById, placesById);
      state.callbacks = callbacks || {};
      render();
    },
    refresh(data, peopleById, artifactsById, placesById) {
      syncMaps(data, peopleById, artifactsById, placesById);
      render();
    },
    setFilters({ side, theme } = {}) {
      if (side) state.sideFilter = side;
      if (theme) state.themeFilter = theme;
      render();
    },
    focusHighlight,
  };
})();
