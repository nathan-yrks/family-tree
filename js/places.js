/**
 * Places Tab — Archival Clustered Geographic Map (Leaflet)
 * - Warm cream & pale blue-grey map aesthetic with dark circular count badges
 * - Dynamic regional focus presets driven by `data.mapPresets` (falling back to
 *   All Britain / East Yorkshire / Norfolk / Migrations, plus automatic Europe & Abroad
 *   support whenever international pins such as Italy are present)
 * - Optional Family Side filter (All Families / Nathan's Side / Megan's Side) when both sides exist
 * - Generous fitBounds padding preventing marker badges from clipping behind top/bottom floating pills
 * - Hover brings crowded marker badges cleanly to front (riseOnHover + CSS z-index)
 */

window.PlacesView = (function () {
  const UK_COUNTRY_RE = /^(uk|u\.k\.|united kingdom|england|scotland|wales|great britain|britain|northern ireland)$/i;

  let state = {
    data: null,
    peopleById: {},
    artifactsById: {},
    map: null,
    markersLayer: null,
    arcsLayer: null,
    focusMode: "all",
    sideFilter: "all", // "all" | "nathan" | "megan"
    activePlaceId: null,
    hasShownOnce: false,
    onSelectPerson: null,
    onOpenArtifact: null,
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
    if ((state.data.people || []).some((p) => p.side === "megan" || p.side === "both")) return true;
    if ((state.data.places || []).some((pl) => pl.side === "megan" || pl.side === "both")) return true;
    return false;
  }

  function getPlaceSide(p) {
    if (p && p.side) return p.side;
    if (p && Array.isArray(p.personIds) && p.personIds.length) {
      const sides = new Set(p.personIds.map((pid) => state.peopleById[pid]?.side).filter(Boolean));
      if (sides.size === 1) return Array.from(sides)[0];
      if (sides.size > 1) return "both";
    }
    return "nathan";
  }

  function getMigrationSide(m) {
    if (m && m.side) return m.side;
    const placesById = {};
    (state.data?.places || []).forEach((p) => (placesById[p.id] = p));
    const s1 = placesById[m.fromPlaceId] ? getPlaceSide(placesById[m.fromPlaceId]) : null;
    const s2 = placesById[m.toPlaceId] ? getPlaceSide(placesById[m.toPlaceId]) : null;
    const sides = new Set([s1, s2].filter(Boolean));
    if (sides.has("both") || sides.size > 1) return "both";
    if (sides.size === 1) return Array.from(sides)[0];
    return "nathan";
  }

  function matchesSide(itemSide, filter) {
    if (!filter || filter === "all") return true;
    return itemSide === filter || itemSide === "both";
  }

  function isInternationalPlace(p) {
    if (!p || p.id === "pl_iceland") return false;
    if (p.isInternational === true) return true;
    if (p.country && !UK_COUNTRY_RE.test(String(p.country).trim())) return true;
    if (typeof p.lat === "number" && typeof p.lon === "number") {
      // Outside the British Isles bounding box (e.g., Italy, France, Malta, Gibraltar, etc.)
      if (p.lat < 49.5 || p.lat > 61.2 || p.lon < -8.6 || p.lon > 2.2) return true;
    }
    return false;
  }

  function getVisiblePlaces() {
    return (state.data?.places || []).filter((p) => matchesSide(getPlaceSide(p), state.sideFilter));
  }

  function getVisibleMigrations() {
    return (state.data?.migrations || []).filter((m) => matchesSide(getMigrationSide(m), state.sideFilter));
  }

  function getMapPresets() {
    if (Array.isArray(state.data?.mapPresets) && state.data.mapPresets.length > 0) {
      return state.data.mapPresets;
    }
    const allPlaces = state.data?.places || [];
    const hasIntl = allPlaces.some(isInternationalPlace);

    const presets = [
      {
        id: "all",
        label: hasIntl ? "All Places" : "All Britain",
        excludePlaceIds: ["pl_iceland"],
        maxZoom: hasIntl ? 8 : 9,
      },
      {
        id: "yorkshire",
        label: "East Yorkshire",
        regions: ["Yorkshire"],
        uncluster: true,
        maxZoom: 10,
      },
      {
        id: "norfolk",
        label: "Norfolk",
        regions: ["Norfolk"],
        uncluster: true,
        maxZoom: 10,
      },
    ];

    if (hasIntl) {
      presets.push({
        id: "international",
        label: "Europe & Abroad",
        isInternational: true,
        uncluster: true,
        maxZoom: 9,
      });
    }

    presets.push({
      id: "migrations",
      label: "Migrations",
      isMigrations: true,
      excludePlaceIds: hasIntl ? ["pl_iceland"] : ["pl_iceland"],
      maxZoom: 8,
    });

    return presets;
  }

  function getActivePreset() {
    const presets = getMapPresets();
    return presets.find((pr) => pr.id === state.focusMode) || presets[0];
  }

  function getPlacesForPreset(preset) {
    let list = getVisiblePlaces();
    if (!preset) return list;

    if (preset.side && state.sideFilter === "all") {
      list = list.filter((p) => matchesSide(getPlaceSide(p), preset.side));
    }
    if (Array.isArray(preset.placeIds) && preset.placeIds.length) {
      const set = new Set(preset.placeIds);
      list = list.filter((p) => set.has(p.id));
    }
    if (Array.isArray(preset.regions) && preset.regions.length) {
      const needles = preset.regions.map((r) => String(r).toLowerCase());
      list = list.filter((p) => {
        const hay = `${p.region || ""} ${p.county || ""} ${p.country || ""} ${p.name || ""}`.toLowerCase();
        return needles.some((n) => hay.includes(n));
      });
    }
    if (preset.isInternational) {
      list = list.filter(isInternationalPlace);
    }
    if (Array.isArray(preset.excludePlaceIds) && preset.excludePlaceIds.length) {
      const ex = new Set(preset.excludePlaceIds);
      list = list.filter((p) => !ex.has(p.id));
    }
    return list;
  }

  function getSafeFitPadding(drawerOpen = false) {
    const multiRowTop = hasMultipleSides();
    const isPhone = window.innerWidth <= 640;
    const topPad = isPhone ? (multiRowTop ? 148 : 112) : (window.innerWidth <= 960 ? (multiRowTop ? 156 : 120) : (multiRowTop ? 124 : 88));
    const bottomPad = isPhone ? 92 : 116; // Clears bottom floating nav pill + marker badge height
    const sidePad = isPhone ? 24 : 56;
    const rightPad = drawerOpen && window.innerWidth > 960 ? 410 : sidePad;
    return {
      paddingTopLeft: [sidePad, topPad],
      paddingBottomRight: [rightPad, bottomPad],
    };
  }

  function applyPresetView(preset, animate = true, drawerOpen = false) {
    if (!state.map || !preset) return;
    const padOpts = getSafeFitPadding(drawerOpen);
    const maxZoom = preset.maxZoom || (preset.uncluster ? 10 : 9);

    if (Array.isArray(preset.bounds) && preset.bounds.length === 2) {
      const b = L.latLngBounds(preset.bounds);
      if (animate) state.map.flyToBounds(b, { ...padOpts, maxZoom, duration: 0.75 });
      else state.map.fitBounds(b, { ...padOpts, maxZoom });
      return;
    }

    const targets = getPlacesForPreset(preset).filter((p) => typeof p.lat === "number" && typeof p.lon === "number");
    if (targets.length >= 2) {
      const b = L.latLngBounds(targets.map((p) => [p.lat, p.lon]));
      if (animate) state.map.flyToBounds(b, { ...padOpts, maxZoom, duration: 0.75 });
      else state.map.fitBounds(b, { ...padOpts, maxZoom });
      return;
    }

    if (targets.length === 1) {
      const pt = [targets[0].lat, targets[0].lon];
      const z = preset.zoom || Math.min(10, maxZoom);
      if (animate) state.map.flyTo(pt, z, { duration: 0.75 });
      else state.map.setView(pt, z);
      return;
    }

    if (Array.isArray(preset.center) && preset.center.length === 2) {
      const z = preset.zoom || 7;
      if (animate) state.map.flyTo(preset.center, z, { duration: 0.75 });
      else state.map.setView(preset.center, z);
    }
  }

  function renderControls() {
    const presetBar = document.getElementById("places-preset-pills");
    const sideBar = document.getElementById("places-side-filters");
    if (!state.data) return;

    const presets = getMapPresets();
    if (!presets.some((pr) => pr.id === state.focusMode)) {
      state.focusMode = presets[0]?.id || "all";
    }

    if (presetBar) {
      presetBar.innerHTML = presets
        .map(
          (pr) =>
            `<button class="seg-btn ${state.focusMode === pr.id ? "active" : ""}" data-map-focus="${esc(pr.id)}">${esc(pr.label)}</button>`
        )
        .join("");

      presetBar.querySelectorAll("[data-map-focus]").forEach((btn) => {
        btn.addEventListener("click", () => setFocus(btn.getAttribute("data-map-focus")));
      });
    }

    if (sideBar) {
      if (!hasMultipleSides()) {
        sideBar.style.display = "none";
        state.sideFilter = "all";
      } else {
        sideBar.style.display = "block";
        const items = [
          { id: "all", label: "All Families" },
          { id: "nathan", label: "Nathan’s Side" },
          { id: "megan", label: "Megan’s Side" },
        ];
        sideBar.innerHTML = `
          <div class="segmented-pill" role="tablist" aria-label="Filter places by family side">
            ${items
              .map(
                (it) =>
                  `<button class="seg-btn ${state.sideFilter === it.id ? "active" : ""}" data-map-side="${it.id}">${it.label}</button>`
              )
              .join("")}
          </div>
        `;
        sideBar.querySelectorAll("[data-map-side]").forEach((btn) => {
          btn.addEventListener("click", () => {
            state.sideFilter = btn.getAttribute("data-map-side");
            renderControls();
            renderArcs();
            renderMarkers();
            const preset = getActivePreset();
            const isMig = !!(preset?.isMigrations || preset?.id === "migrations");
            applyPresetView(preset, true, isMig);
            if (isMig) openMigrationsDrawer();
          });
        });
      }
    }
  }

  function initMap() {
    const el = document.getElementById("places-map");
    if (!el || typeof L === "undefined") return;

    state.map = L.map("places-map", {
      center: [53.25, -0.35],
      zoom: 7,
      zoomControl: false,
      attributionControl: true,
    });

    // Clean minimalist Esri World Light Gray Canvas (free, zero API key) styled warm cream & slate sea via CSS
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
      attribution: "Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ",
      maxZoom: 16,
    }).addTo(state.map);

    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 16,
      opacity: 0.72,
    }).addTo(state.map);

    L.control.zoom({ position: "bottomright" }).addTo(state.map);

    state.arcsLayer = L.layerGroup().addTo(state.map);
    state.markersLayer = L.layerGroup().addTo(state.map);

    state.map.on("zoomend", renderMarkers);
    state.map.on("click", closeDrawer);

    renderControls();
    renderArcs();
    renderMarkers();
  }

  // Generate smooth curved arc points between two [lat, lon] pairs
  function curvedArc(p1, p2, bend = 0.18, steps = 28) {
    const lat1 = p1[0], lng1 = p1[1];
    const lat2 = p2[0], lng2 = p2[1];
    const midLat = (lat1 + lat2) / 2;
    const midLng = (lng1 + lng2) / 2;
    const dLat = lat2 - lat1;
    const dLng = lng2 - lng1;
    const ctrlLat = midLat - dLng * bend;
    const ctrlLng = midLng + dLat * bend;
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const lat = (1 - t) * (1 - t) * lat1 + 2 * (1 - t) * t * ctrlLat + t * t * lat2;
      const lng = (1 - t) * (1 - t) * lng1 + 2 * (1 - t) * t * ctrlLng + t * t * lng2;
      pts.push([lat, lng]);
    }
    return pts;
  }

  function renderArcs() {
    if (!state.arcsLayer || !state.data) return;
    state.arcsLayer.clearLayers();
    const migrations = getVisibleMigrations();
    const placesById = {};
    (state.data.places || []).forEach((p) => (placesById[p.id] = p));

    const activePreset = getActivePreset();
    const highlight = !!(activePreset?.isMigrations || state.focusMode === "migrations");

    migrations.forEach((m) => {
      const from = placesById[m.fromPlaceId];
      const to = placesById[m.toPlaceId];
      if (!from || !to) return;

      const pts = curvedArc([from.lat, from.lon], [to.lat, to.lon], m.bend ?? 0.16);
      const line = L.polyline(pts, {
        color: m.color || "#3B352D",
        weight: highlight ? 2.8 : 1.7,
        opacity: highlight ? 0.85 : 0.34,
        dashArray: highlight ? "6 6" : "4 6",
        interactive: true,
      });

      line.bindTooltip(
        `<div style="font-family:var(--font-serif);font-size:13px;"><strong>${esc(m.label)}</strong><br/><span style="font-family:var(--font-sans);font-size:11px;color:#555">${esc(m.years)} · ${esc(m.detail)}</span></div>`,
        { sticky: true, direction: "top" }
      );
      line.addTo(state.arcsLayer);
    });
  }

  function makeInteractiveMarker(lat, lon, html, isSelected = false, extraZ = 0) {
    const icon = L.divIcon({
      className: isSelected ? "place-marker-wrap is-selected" : "place-marker-wrap",
      html,
      iconSize: null,
      iconAnchor: [44, 15],
    });

    const baseZ = (isSelected ? 1500 : 0) + extraZ;
    const marker = L.marker([lat, lon], {
      icon,
      riseOnHover: true,
      riseOffset: 2500,
      zIndexOffset: baseZ,
    });

    marker.on("mouseover", () => marker.setZIndexOffset(3000));
    marker.on("mouseout", () => marker.setZIndexOffset(baseZ));
    return marker;
  }

  function renderMarkers() {
    if (!state.markersLayer || !state.map || !state.data) return;
    state.markersLayer.clearLayers();

    const zoom = state.map.getZoom();
    const places = getVisiblePlaces();
    const activePreset = getActivePreset();
    const clusterZoomThreshold = 7;

    const isIntlPreset = !!(
      activePreset?.isInternational ||
      activePreset?.id === "international" ||
      (Array.isArray(activePreset?.placeIds) && activePreset.placeIds.length > 0)
    );
    const shouldUnclusterAll = !!activePreset?.uncluster && !isIntlPreset;

    const addIndividualPin = (p, extraZ = 0) => {
      const count = p.recordCount || (p.personIds?.length || 1);
      const isSelected = state.activePlaceId === p.id;
      const marker = makeInteractiveMarker(
        p.lat,
        p.lon,
        `<div class="place-cluster-badge ${isSelected ? "is-selected" : ""}"><span>${esc(p.name)}</span><span class="place-cluster-count">${count}</span></div>`,
        isSelected,
        extraZ
      );

      marker.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        openPlaceDrawer(p.id);
      });
      marker.addTo(state.markersLayer);
    };

    // Cluster by region (or country at wide European zoom <= 5) when zoomed out,
    // while keeping Europe & Abroad international pins individually unclustered so Flanders/Kassel/Italy/Iceland never get buried!
    if (zoom <= clusterZoomThreshold && !shouldUnclusterAll) {
      const spotlightIds = new Set(Array.isArray(activePreset?.placeIds) ? activePreset.placeIds : []);
      const excludeOnAll = new Set(
        state.focusMode === "all" && Array.isArray(activePreset?.excludePlaceIds)
          ? activePreset.excludePlaceIds
          : state.focusMode === "all"
            ? ["pl_iceland"]
            : []
      );
      const groups = {};

      places.forEach((p) => {
        if (excludeOnAll.has(p.id)) return;

        // On Europe & Abroad (or low-zoom international view), keep spotlight/international pins individual
        if (isIntlPreset && (spotlightIds.has(p.id) || isInternationalPlace(p) || p.id === "pl_iceland")) {
          addIndividualPin(p, 500);
          return;
        }

        // At wide continental zoom (<= 5), group British places into one clean UK cluster so Belgium/Germany aren't buried
        const isUK = !isInternationalPlace(p) && p.id !== "pl_iceland";
        const key = zoom <= 5 && isUK ? "United Kingdom" : (p.region || p.county || p.country || "England");
        if (!groups[key]) {
          groups[key] = { region: key, places: [], latSum: 0, lonSum: 0, recordCount: 0 };
        }
        groups[key].places.push(p);
        groups[key].latSum += p.lat;
        groups[key].lonSum += p.lon;
        groups[key].recordCount += p.recordCount || (p.personIds?.length || 1);
      });

      Object.values(groups).forEach((g) => {
        const lat = g.latSum / g.places.length;
        const lon = g.lonSum / g.places.length;
        const single = g.places.length === 1;
        const label = single ? g.places[0].name : g.region;
        const isSelected = single && state.activePlaceId === g.places[0].id;

        const marker = makeInteractiveMarker(
          lat,
          lon,
          `<div class="place-cluster-badge ${isSelected ? "is-selected" : ""}"><span>${esc(label)}</span><span class="place-cluster-count">${g.recordCount}</span></div>`,
          isSelected
        );

        marker.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          if (single) {
            openPlaceDrawer(g.places[0].id);
            state.map.flyTo([lat, lon], 10, { duration: 0.7 });
          } else {
            const bounds = L.latLngBounds(g.places.map((p) => [p.lat, p.lon]));
            const padOpts = getSafeFitPadding(false);
            state.map.flyToBounds(bounds.pad(0.18), { ...padOpts, maxZoom: 10, duration: 0.8 });
          }
        });
        marker.addTo(state.markersLayer);
      });
    } else {
      // Individual parish pins
      places.forEach((p) => addIndividualPin(p));
    }
  }

  function openPlaceDrawer(placeId) {
    const place = (state.data?.places || []).find((p) => p.id === placeId);
    const drawer = document.getElementById("place-drawer");
    if (!place || !drawer) return;
    state.activePlaceId = placeId;
    renderMarkers();

    let people = (place.personIds || []).map((id) => state.peopleById[id]).filter(Boolean);
    if (state.sideFilter !== "all") {
      const sideFilteredPeople = people.filter((p) => matchesSide(p.side || "nathan", state.sideFilter));
      if (sideFilteredPeople.length) people = sideFilteredPeople;
    }

    let artifacts = (place.artifactIds || []).map((id) => state.artifactsById[id]).filter(Boolean);
    if (state.sideFilter !== "all") {
      const sideFilteredArts = artifacts.filter((a) => matchesSide(a.side || "nathan", state.sideFilter));
      if (sideFilteredArts.length) artifacts = sideFilteredArts;
    }

    const regionLine = [place.county || place.region, place.country && !UK_COUNTRY_RE.test(place.country) ? place.country : null, place.era]
      .filter(Boolean)
      .join(" · ");

    drawer.innerHTML = `
      <div style="position:relative;flex-shrink:0;">
        ${
          place.image
            ? `<img class="place-drawer-hero" src="${place.image}" alt="${esc(place.name)}" loading="lazy" decoding="async" />`
            : `<div style="height:86px;background:linear-gradient(135deg,#EAE2D2,#DCE5EC);"></div>`
        }
        <button class="drawer-close" id="place-drawer-close" style="background:rgba(255,253,249,0.9);box-shadow:var(--shadow-sm);" title="Close">✕</button>
      </div>
      <div class="drawer-body">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.1em;color:var(--ink-muted);margin-bottom:4px;">
          ${esc(regionLine)}
        </div>
        <h2 class="drawer-name" style="margin-bottom:10px;">${esc(place.name)}</h2>
        <p class="drawer-bio">${esc(place.description)}</p>

        ${
          people.length
            ? `<div class="drawer-section-label"><span>Ancestors here</span><span>${people.length}</span></div>
               ${people
                 .map(
                   (p) => `
                 <button class="rel-card" data-open-person="${p.id}">
                   <div>
                     <div style="font-weight:500;font-size:13px;">${esc(p.name)}</div>
                     <div style="font-size:11.5px;color:var(--ink-muted);">${esc(p.lifespan || "")}${p.occupation ? ` · ${esc(p.occupation)}` : ""}</div>
                   </div>
                   <span style="color:var(--ink-muted);font-size:13px;">→</span>
                 </button>
               `
                 )
                 .join("")}`
            : ""
        }

        ${
          artifacts.length
            ? `<div class="drawer-section-label"><span>Records &amp; photographs</span><span>${artifacts.length}</span></div>
               ${artifacts
                 .map(
                   (a) => `
                 <button class="rel-card" data-open-art="${a.id}">
                   <div>
                     <div style="font-weight:500;font-size:12.5px;">${esc(a.title)}</div>
                     <div style="font-size:11px;color:var(--ink-muted);">${esc(a.recordType)} · ${esc(a.date)}</div>
                   </div>
                   <span style="color:var(--ink-muted);font-size:12px;">Inspect</span>
                 </button>
               `
                 )
                 .join("")}`
            : ""
        }
      </div>
    `;

    drawer.classList.add("open");

    drawer.querySelector("#place-drawer-close")?.addEventListener("click", closeDrawer);
    drawer.querySelectorAll("[data-open-person]").forEach((btn) => {
      btn.addEventListener("click", () => state.onSelectPerson?.(btn.getAttribute("data-open-person")));
    });
    drawer.querySelectorAll("[data-open-art]").forEach((btn) => {
      btn.addEventListener("click", () => state.onOpenArtifact?.(btn.getAttribute("data-open-art")));
    });
  }

  function openMigrationsDrawer() {
    const drawer = document.getElementById("place-drawer");
    if (!drawer || !state.data) return;
    const migrations = getVisibleMigrations();
    const intro =
      state.data.meta?.migrationsIntro ||
      (hasMultipleSides()
        ? "Tracing ancestral movements across Britain, Europe, and the North Sea uniting the Wilson–Thomas and Garfield–Canale families."
        : "Tracing how Norfolk villagers, Yorkshire Wolds yeomen, Filey fishermen, and Hull trawler crews converged on Bridlington and Buckrose — plus the 1905 Arctic voyage to Iceland.");

    drawer.innerHTML = `
      <div class="drawer-header">
        <button class="drawer-close" id="place-drawer-close" title="Close">✕</button>
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.1em;color:var(--ink-muted);margin-bottom:4px;">Family Movement &amp; Sea Routes</div>
        <h2 class="drawer-name">Journeys Across Land &amp; Sea</h2>
      </div>
      <div class="drawer-body">
        <p class="drawer-bio">${esc(intro)}</p>
        ${
          migrations.length
            ? migrations
                .map(
                  (m) => `
          <div class="source-item" style="border-left:3px solid ${m.color || "#1C1A17"};cursor:pointer;" data-mig-to="${esc(m.toPlaceId)}">
            <div style="font-family:var(--font-serif);font-size:15.5px;font-weight:600;">${esc(m.label)}</div>
            <div style="font-size:11.5px;color:var(--ink-muted);margin:2px 0 6px;">${esc(m.years)}</div>
            <div style="font-size:12.5px;color:var(--ink-soft);line-height:1.5;">${esc(m.detail)}</div>
          </div>
        `
                )
                .join("")
            : `<p class="drawer-bio">No migration routes recorded for this family filter yet.</p>`
        }
      </div>
    `;
    drawer.classList.add("open");
    drawer.querySelector("#place-drawer-close")?.addEventListener("click", closeDrawer);
    drawer.querySelectorAll("[data-mig-to]").forEach((card) => {
      card.addEventListener("click", () => focusPlace(card.getAttribute("data-mig-to")));
    });
  }

  function closeDrawer() {
    state.activePlaceId = null;
    document.getElementById("place-drawer")?.classList.remove("open");
    renderMarkers();
  }

  function setFocus(mode) {
    state.focusMode = mode;
    renderControls();
    if (!state.map) return;

    const preset = getActivePreset();
    const isMig = !!(preset?.isMigrations || mode === "migrations");

    if (isMig) {
      openMigrationsDrawer();
      applyPresetView(preset, true, true);
    } else {
      closeDrawer();
      applyPresetView(preset, true, false);
    }

    renderArcs();
    setTimeout(renderMarkers, 220);
  }

  return {
    init(data, peopleById, onSelectPerson, onOpenArtifact) {
      state.data = data;
      state.peopleById = peopleById;
      state.artifactsById = {};
      (data.artifacts || []).forEach((a) => (state.artifactsById[a.id] = a));
      state.onSelectPerson = onSelectPerson;
      state.onOpenArtifact = onOpenArtifact;
      initMap();
    },
    refresh(data, peopleById) {
      state.data = data;
      state.peopleById = peopleById;
      state.artifactsById = {};
      (data.artifacts || []).forEach((a) => (state.artifactsById[a.id] = a));
      renderControls();
      renderArcs();
      renderMarkers();
    },
    invalidate() {
      if (state.map) {
        setTimeout(() => {
          state.map.invalidateSize();
          if (!state.hasShownOnce) {
            state.hasShownOnce = true;
            const preset = getActivePreset();
            applyPresetView(preset, false, false);
          }
          renderMarkers();
        }, 60);
      }
    },
    focusPlace(placeId) {
      const place = (state.data?.places || []).find((p) => p.id === placeId);
      if (!place || !state.map) return;
      // Ensure side filter won't hide the focused place
      if (state.sideFilter !== "all" && !matchesSide(getPlaceSide(place), state.sideFilter)) {
        state.sideFilter = "all";
        renderControls();
        renderArcs();
      }
      state.map.flyTo([place.lat, place.lon], 11, { duration: 0.8 });
      openPlaceDrawer(placeId);
    },
  };
})();
