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

  function shortMapLabel(name) {
    if (!name) return "";
    const exact = {
      "Isola del Liri (Contrada Selva & San Lorenzo Martire)": "Isola del Liri",
      "Castelliri (formerly Castelluccio)": "Castelliri",
      "Cervaro (Cassinate Valley)": "Cervaro",
      "Quedlinburg (WWI POW Camp)": "Quedlinburg",
      "Niederzwehren Cemetery, Kassel": "Kassel",
      "Flanders (Ypres Salient), Belgium": "Flanders",
      "Cape Portland (Dyrhólaey), Iceland": "Iceland",
      "New York Harbor & Detroit, MI (SS Carmania 1923)": "New York & Detroit",
      "Liverpool (Pier Head & Port of Embarkation)": "Liverpool",
      "Felling-on-Tyne (Heworth, Gateshead)": "Felling-on-Tyne",
      "Kingston upon Hull, Sculcoates & Drypool": "Hull",
      "Bridlington & Buckrose": "Bridlington",
      "Bromsgrove & Bournheath (Catshill)": "Bromsgrove",
      "Bedhampton & Fort Southwick (Portsdown)": "Southwick Fort",
      "Market Rasen & Barton-upon-Humber": "Market Rasen",
      "Elvington & Acomb (York)": "Elvington",
      "Epping & Loughton": "Epping",
      "Barmby on the Moor": "Barmby Moor",
      "Marlborough & Swindon": "Wiltshire",
      "Horton Heath & Eastleigh (The Concorde Club)": "Eastleigh",
      "Llantrisant & Ystradyfodwg (Rhondda Valley)": "Rhondda",
      "Crickhowell, Llanbedr & Llangattock": "Crickhowell",
      "South Ferriby & Ferriby Sluice": "South Ferriby",
      "Long Sutton (Sutton St Mary)": "Long Sutton",
      "Runhall, Welborne & East Tuddenham": "Runhall",
      "Foulsham, Bintree & Bawdeswell": "Foulsham",
      "Wymondham Abbey & Attleborough": "Wymondham",
      "Hughenden & Little Missenden": "Hughenden",
      "Great Marlow & Lane End": "Great Marlow",
      "Brompton-by-Sawdon & Kingthorpe": "Brompton",
      "East & West Ness (Hovingham)": "Hovingham",
      "Tower Hill Memorial, London": "Tower Hill",
      "Sturton-le-Steeple & Fenton": "Sturton",
      "Nunburnholme (Yorkshire Wolds)": "Nunburnholme",
      "Grassington, Yorkshire Dales": "Grassington",
      "Scarborough & Lebberston": "Scarborough",
      "Flixton & Folkton": "Flixton",
      "Reighton & Speeton": "Reighton",
      "Bosham & Westbourne": "Bosham",
      "Havant & Farlington": "Havant",
      "Tibthorpe (Kirkburn)": "Tibthorpe",
      "West Dean (Lower Colworth)": "West Dean",
    };
    if (exact[name]) return exact[name];
    return String(name).replace(/\s*\([^)]*\)/g, "").trim();
  }

  function britainMacroCluster(p) {
    const reg = p.region || p.county || "England";
    if (reg === "East Riding of Yorkshire" || reg === "North Yorkshire" || reg === "West Yorkshire") return "Yorkshire";
    if (reg === "Lincolnshire" || reg === "Bassetlaw, Nottinghamshire") return "Lincs & Notts";
    if (reg === "Greater London" || reg === "Chilterns & Thames Valley" || reg === "Essex" || reg === "Wiltshire") return "London & Chilterns";
    if (reg === "South Coast & Sussex" || reg === "Hampshire & Solent") return "Hants & Sussex";
    if (reg === "South Wales Valleys" || reg === "West Wales" || reg === "Black Mountains & Welsh Borders") return "Wales";
    if (reg === "West Midlands") return "Worcestershire";
    if (reg === "North East England") return "Tyneside";
    if (reg === "North West England") return "Liverpool";
    return reg;
  }

  function intlMacroCluster(p) {
    if (p.region === "Lazio, Italy" || p.country === "Italy") return "Lazio, Italy";
    if (p.region === "Germany" || p.country === "Germany") return "Germany";
    if (p.id === "pl_m_flanders") return "Flanders";
    if (p.id === "pl_iceland") return "Iceland";
    if (p.id === "pl_m_new_york_detroit") return "New York & Detroit";
    return shortMapLabel(p.name);
  }

  function getSafeFitPadding(drawerOpen = false) {
    const multiRowTop = hasMultipleSides();
    const isPhone = window.innerWidth <= 640;
    const topPad = isPhone ? (multiRowTop ? 150 : 114) : (window.innerWidth <= 960 ? (multiRowTop ? 158 : 122) : (multiRowTop ? 128 : 92));
    const bottomPad = isPhone ? 96 : 118; // Clears bottom floating nav pill + marker badge height
    const sidePad = isPhone ? (state.focusMode === "all" ? 38 : 68) : 112;   // Clears half-width of center-anchored map badges on left/right edges
    const rightPad = drawerOpen && window.innerWidth > 960 ? 430 : sidePad;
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
    state.map.on("moveend", renderMarkers);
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

  function makeInteractiveMarker(lat, lon, html, isSelected = false, extraZ = 0, offsetX = 0, offsetY = 0) {
    const icon = L.divIcon({
      className: isSelected ? "place-marker-wrap is-selected" : "place-marker-wrap",
      html,
      iconSize: [0, 0],
      iconAnchor: [-offsetX, -offsetY],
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

  // Deterministic screen-space declutterer so adjacent badges (e.g. Isola del Liri & Castelliri
  // or neighbouring UK clusters on 390px mobile) never bury each other at any zoom level.
  function placeDeclutteredBadges(items) {
    if (!state.map || !items.length) return;
    const isPhone = window.innerWidth <= 640;
    const badgeH = isPhone ? 25 : 30;
    const charW = isPhone ? 6.2 : 7.0;
    const padW = isPhone ? 38 : 48;

    // Project every item to current map container pixel coords and sort top-to-bottom
    const projected = items.map((it) => {
      const pt = state.map.latLngToContainerPoint([it.lat, it.lon]);
      const w = Math.max(isPhone ? 62 : 76, it.label.length * charW + padW);
      return { it, x: pt.x, y: pt.y, w, h: badgeH, ox: 0, oy: 0 };
    });
    projected.sort((a, b) => (a.it.isSelected ? -1 : b.it.isSelected ? 1 : a.y - b.y || a.x - b.x));

    const mapW = state.map.getSize ? state.map.getSize().x : window.innerWidth;
    const placed = [];
    const overlaps = (ax, ay, aw, ah, bx, by, bw, bh) =>
      Math.abs(ax - bx) < (aw + bw) / 2 + 4 && Math.abs(ay - by) < (ah + bh) / 2 + 3;

    const candidates = [
      [0, 0], [0, -1], [0, 1], [-0.45, -1], [0.45, -1], [-0.45, 1], [0.45, 1],
      [0, -2], [0, 2], [-0.7, 0], [0.7, 0], [-0.8, -1.6], [0.8, -1.6], [-0.8, 1.6], [0.8, 1.6],
      [0, -3], [0, 3],
    ];

    projected.forEach((p) => {
      let best = [0, 0];
      let found = false;
      const onScreenX = p.x >= 0 && p.x <= mapW;
      const minCx = p.w / 2 + 8;
      const maxCx = mapW - p.w / 2 - 8;

      for (const [mx, my] of candidates) {
        let dx = mx * p.w;
        const dy = my * (p.h + 4);
        if (onScreenX && maxCx > minCx) {
          const clampedX = Math.max(minCx, Math.min(maxCx, p.x + dx));
          dx = clampedX - p.x;
        }
        const cx = p.x + dx;
        const cy = p.y + dy;
        let hit = false;
        for (const q of placed) {
          if (overlaps(cx, cy, p.w, p.h, q.x + q.ox, q.y + q.oy, q.w, q.h)) {
            hit = true;
            break;
          }
        }
        if (!hit) {
          best = [dx, dy];
          found = true;
          break;
        }
      }
      if (!found) {
        let dx = 0;
        if (onScreenX && maxCx > minCx) {
          dx = Math.max(minCx, Math.min(maxCx, p.x)) - p.x;
        }
        best = [dx, (placed.length % 2 === 0 ? -1 : 1) * (p.h + 4)];
      }
      p.ox = Math.round(best[0]);
      p.oy = Math.round(best[1]);
      placed.push(p);

      const marker = makeInteractiveMarker(
        p.it.lat,
        p.it.lon,
        `<div class="place-cluster-badge ${p.it.isSelected ? "is-selected" : ""}"><span>${esc(p.it.label)}</span><span class="place-cluster-count">${p.it.count}</span></div>`,
        p.it.isSelected,
        p.it.extraZ || 0,
        p.ox,
        p.oy
      );
      marker.on("click", p.it.onClick);
      marker.addTo(state.markersLayer);
    });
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

    const badgeItems = [];
    const queuePlace = (p, extraZ = 0) => {
      const count = p.recordCount || (p.personIds?.length || 1);
      const isSelected = state.activePlaceId === p.id;
      badgeItems.push({
        lat: p.lat,
        lon: p.lon,
        label: shortMapLabel(p.name),
        count,
        isSelected,
        extraZ,
        onClick: (e) => {
          L.DomEvent.stopPropagation(e);
          openPlaceDrawer(p.id);
        },
      });
    };

    const queueCluster = (g, extraZ = 0) => {
      const lat = g.latSum / g.places.length;
      const lon = g.lonSum / g.places.length;
      const single = g.places.length === 1;
      const label = single ? shortMapLabel(g.places[0].name) : g.label;
      const isSelected = single && state.activePlaceId === g.places[0].id;
      badgeItems.push({
        lat,
        lon,
        label,
        count: g.recordCount,
        isSelected,
        extraZ,
        onClick: (e) => {
          L.DomEvent.stopPropagation(e);
          if (single) {
            openPlaceDrawer(g.places[0].id);
            state.map.flyTo([lat, lon], 10, { duration: 0.7 });
          } else {
            const bounds = L.latLngBounds(g.places.map((p) => [p.lat, p.lon]));
            const padOpts = getSafeFitPadding(false);
            const targetMaxZ = g.label === "Lazio, Italy" ? 12 : 10;
            state.map.flyToBounds(bounds.pad(0.24), { ...padOpts, maxZoom: targetMaxZ, duration: 0.8 });
          }
        },
      });
    };

    // 1. Europe & Abroad preset at wide continental zoom (<= 6):
    //    Show clean non-overlapping international macro-clusters (Lazio, Germany, Flanders, Iceland, New York & Detroit)
    //    without burying them under UK pins; clicking any cluster zooms cleanly in and unclusters every commune/town!
    if (isIntlPreset && zoom <= 6) {
      const spotlightIds = new Set(Array.isArray(activePreset?.placeIds) ? activePreset.placeIds : []);
      const intlGroups = {};
      places.forEach((p) => {
        if (!spotlightIds.has(p.id) && !isInternationalPlace(p) && p.id !== "pl_iceland") return;
        const key = intlMacroCluster(p);
        if (!intlGroups[key]) {
          intlGroups[key] = { label: key, places: [], latSum: 0, lonSum: 0, recordCount: 0 };
        }
        intlGroups[key].places.push(p);
        intlGroups[key].latSum += p.lat;
        intlGroups[key].lonSum += p.lon;
        intlGroups[key].recordCount += p.recordCount || (p.personIds?.length || 1);
      });
      Object.values(intlGroups).forEach((g) => queueCluster(g, 500));
      placeDeclutteredBadges(badgeItems);
      return;
    }

    // 2. Standard zoomed-out view (All Britain / Migrations / zoomed-out map, zoom <= 7):
    //    Use clean UK & international macro-clusters so every badge is crisp & legible on 1440px AND 390px!
    if (zoom <= clusterZoomThreshold && !shouldUnclusterAll) {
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
        const isUK = !isInternationalPlace(p) && p.id !== "pl_iceland";
        const key = isUK
          ? ((zoom <= 4 || (zoom <= 5 && state.focusMode !== "all")) ? "United Kingdom" : britainMacroCluster(p))
          : intlMacroCluster(p);
        if (!groups[key]) {
          groups[key] = { label: key, places: [], latSum: 0, lonSum: 0, recordCount: 0 };
        }
        groups[key].places.push(p);
        groups[key].latSum += p.lat;
        groups[key].lonSum += p.lon;
        groups[key].recordCount += p.recordCount || (p.personIds?.length || 1);
      });

      Object.values(groups).forEach((g) => queueCluster(g));
      placeDeclutteredBadges(badgeItems);
      return;
    }

    // 3. Zoomed-in view or regional unclustered preset: show individual pins with screen-space decluttering
    const visibleAtZoom = shouldUnclusterAll ? getPlacesForPreset(activePreset) : places;
    visibleAtZoom.forEach((p) => queuePlace(p));
    placeDeclutteredBadges(badgeItems);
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
        <div class="place-drawer-actions">
          <button type="button" class="btn-light-pill" id="btn-request-research-place">
            <span>Request research on ${esc(place.name)}</span>
          </button>
        </div>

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
    drawer.querySelector("#btn-request-research-place")?.addEventListener("click", () => {
      const sides = new Set(people.map((x) => x.side || "nathan"));
      const inferredSide = sides.size > 1 ? "both" : sides.size === 1 ? Array.from(sides)[0] : "unsure";
      window.ResearchView?.openRequestModal({
        category: "place",
        targetType: "place",
        targetId: place.id,
        targetLabel: place.name,
        familySide: inferredSide,
      });
    });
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
    drawer.querySelector("#btn-request-research-place")?.addEventListener("click", () => {
      const sides = new Set(people.map((x) => x.side || "nathan"));
      const inferredSide = sides.size > 1 ? "both" : sides.size === 1 ? Array.from(sides)[0] : "unsure";
      window.ResearchView?.openRequestModal({
        category: "place",
        targetType: "place",
        targetId: place.id,
        targetLabel: place.name,
        familySide: inferredSide,
      });
    });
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
      const targetZoom = place.region === "Lazio, Italy" ? 12 : 11;
      state.map.flyTo([place.lat, place.lon], targetZoom, { duration: 0.8 });
      openPlaceDrawer(placeId);
    },
  };
})();
