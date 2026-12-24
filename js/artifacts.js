/**
 * Artifacts Tab (Gallery + Index) & Dark-Mode Lightbox Inspector
 * - Light-mode Gallery (masonry of historic parish photos & archival facsimile plates) and Index table
 * - Unobtrusive Family Side filter chips (All Families / Nathan's Side / Megan's Side) when both sides exist
 * - Record-type filter chips with live side-aware counts
 * - Full-screen Dark-Mode Lightbox Inspector with responsive document header,
 *   prev/next arrows, keyboard shortcuts, interactive Entity/Topic pills,
 *   Compare cross-references, and Parsed text (Original Entry / Modern Annotated toggle)
 */

window.ArtifactsView = (function () {
  const EXTRA_CATEGORY_LABELS = {
    military: "Military & Service",
    migration: "Migration & Naturalisation",
    newspaper: "Newspapers & Trade",
    will: "Wills & Probate",
  };

  let state = {
    data: null,
    peopleById: {},
    artifactsById: {},
    mode: "gallery",
    sideFilter: "all",       // "all" | "nathan" | "megan"
    filter: "all",
    activeIdx: 0,
    activeList: [],
    filteredList: [],
    lbTab: "overview",       // "overview" | "parsed"
    parsedMode: "original",  // "original" | "modern"
    activeNote: null,
    sidebarVisible: true,
    onSelectPerson: null,
    bound: false,
  };

  function hasMultipleSides() {
    if (!state.data) return false;
    if (Array.isArray(state.data.trees) && state.data.trees.length > 1) return true;
    if ((state.data.people || []).some((p) => p.side === "megan" || p.side === "both")) return true;
    if ((state.data.artifacts || []).some((a) => a.side === "megan" || a.side === "both")) return true;
    return false;
  }

  function getArtifactSide(a) {
    if (a && a.side) return a.side;
    if (a && Array.isArray(a.personIds) && a.personIds.length) {
      const sides = new Set(a.personIds.map((pid) => state.peopleById[pid]?.side).filter(Boolean));
      if (sides.size === 1) return Array.from(sides)[0];
      if (sides.size > 1) return "both";
    }
    return "nathan";
  }

  function matchesSide(a, filter) {
    if (!filter || filter === "all") return true;
    const s = getArtifactSide(a);
    return s === filter || s === "both";
  }

  function getSideFiltered() {
    const all = state.data?.artifacts || [];
    return all.filter((a) => matchesSide(a, state.sideFilter));
  }

  function getFiltered() {
    const sideList = getSideFiltered();
    if (state.filter === "all") return sideList;
    return sideList.filter((a) => a.category === state.filter || a.branch === state.filter);
  }

  function renderSideFilters() {
    const el = document.getElementById("artifact-side-filters");
    if (!el || !state.data) return;

    if (!hasMultipleSides()) {
      el.style.display = "none";
      state.sideFilter = "all";
      return;
    }

    const all = state.data.artifacts || [];
    const nathanCount = all.filter((a) => matchesSide(a, "nathan")).length;
    const meganCount = all.filter((a) => matchesSide(a, "megan")).length;

    const items = [
      { id: "all", label: "All Families", count: all.length },
      { id: "nathan", label: "Nathan’s Side", count: nathanCount },
      { id: "megan", label: "Megan’s Side", count: meganCount },
    ];

    el.style.display = "flex";
    el.innerHTML = `
      <div class="segmented-pill" role="tablist" aria-label="Filter artifacts by family side">
        ${items
          .map(
            (it) =>
              `<button class="seg-btn ${state.sideFilter === it.id ? "active" : ""}" data-art-side="${it.id}">${it.label}<span class="side-chip-count">${it.count}</span></button>`
          )
          .join("")}
      </div>
    `;

    el.querySelectorAll("[data-art-side]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sideFilter = btn.getAttribute("data-art-side");
        render();
      });
    });
  }

  function renderFilters() {
    const el = document.getElementById("artifact-filters");
    if (!el || !state.data) return;
    const base = getSideFiltered();
    const counts = {
      all: base.length,
      parish: base.filter((a) => a.category === "parish").length,
      census: base.filter((a) => a.category === "census").length,
      bmd: base.filter((a) => a.category === "bmd").length,
      place: base.filter((a) => a.category === "place").length,
    };
    const chips = [
      { id: "all", label: `All records (${counts.all})` },
      { id: "parish", label: `Parish registers (${counts.parish})` },
      { id: "census", label: `Census returns (${counts.census})` },
      { id: "bmd", label: `Civil BMD (${counts.bmd})` },
      { id: "place", label: `Historic places (${counts.place})` },
    ];

    // Automatically surface any extra archival categories present (e.g., military, migration, newspaper)
    const coreSet = new Set(["parish", "census", "bmd", "place"]);
    const extraCounts = {};
    base.forEach((a) => {
      if (a.category && !coreSet.has(a.category)) {
        extraCounts[a.category] = (extraCounts[a.category] || 0) + 1;
      }
    });
    Object.entries(extraCounts).forEach(([cat, cnt]) => {
      const lbl = EXTRA_CATEGORY_LABELS[cat] || (cat.charAt(0).toUpperCase() + cat.slice(1));
      chips.push({ id: cat, label: `${lbl} (${cnt})` });
    });

    if (state.filter !== "all" && !chips.some((c) => c.id === state.filter)) {
      state.filter = "all";
    }

    el.innerHTML = chips
      .map(
        (c) =>
          `<button class="filter-chip ${state.filter === c.id ? "active" : ""}" data-filter="${escapeHtml(c.id)}">${escapeHtml(c.label)}</button>`
      )
      .join("");

    el.querySelectorAll(".filter-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filter = btn.getAttribute("data-filter");
        render();
      });
    });
  }

  function renderTileVisual(a) {
    if (a.image) {
      return `<img class="artifact-tile-img" src="${a.image}" alt="${escapeHtml(a.title)}" loading="lazy" decoding="async" />`;
    }
    const cls = a.category === "census" ? "census" : a.category === "bmd" ? "gro" : "";
    return `
      <div class="doc-plate ${cls}">
        <div class="doc-plate-kicker">${escapeHtml(a.recordType || "Archival Record")} · ${escapeHtml(a.date || "")}</div>
        <div class="doc-plate-heading">${escapeHtml(a.plateHeading || a.title)}</div>
        <p class="doc-plate-excerpt">${escapeHtml(a.plateExcerpt || a.summary || "")}</p>
        <div class="doc-plate-sig">${escapeHtml(a.citation || "")}</div>
      </div>
    `;
  }

  function render() {
    if (!state.data) return;
    renderSideFilters();
    renderFilters();
    state.filteredList = getFiltered();

    const gal = document.getElementById("artifacts-gallery");
    const idx = document.getElementById("artifacts-index");
    if (!gal || !idx) return;

    if (!state.filteredList.length) {
      const emptyMsg = `<div style="padding:48px 24px;text-align:center;color:var(--ink-muted);font-family:var(--font-serif);font-style:italic;font-size:17px;">No matching archival records in this filter yet.</div>`;
      gal.style.display = state.mode === "gallery" ? "block" : "none";
      idx.style.display = state.mode === "index" ? "block" : "none";
      if (state.mode === "gallery") gal.innerHTML = emptyMsg;
      else idx.innerHTML = emptyMsg;
      return;
    }

    if (state.mode === "gallery") {
      gal.style.display = "block";
      idx.style.display = "none";
      gal.innerHTML = state.filteredList
        .map(
          (a, i) => `
          <article class="artifact-tile" data-idx="${i}">
            ${renderTileVisual(a)}
            <div class="artifact-tile-meta">
              <div class="artifact-tile-kicker">${escapeHtml(a.recordType)} · ${escapeHtml(a.date)}</div>
              <h3 class="artifact-tile-title">${escapeHtml(a.title)}</h3>
            </div>
          </article>
        `
        )
        .join("");

      gal.querySelectorAll(".artifact-tile").forEach((tile) => {
        tile.addEventListener("click", () => openLightboxById(state.filteredList[Number(tile.dataset.idx)].id, true));
      });
    } else {
      gal.style.display = "none";
      idx.style.display = "block";
      idx.innerHTML = `
        <table class="artifacts-index-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Title</th>
              <th>Type</th>
              <th>Place</th>
              <th>Archival Reference</th>
            </tr>
          </thead>
          <tbody>
            ${state.filteredList
              .map(
                (a) => `
              <tr data-aid="${a.id}">
                <td style="font-family:var(--font-serif);font-weight:600;white-space:nowrap">${escapeHtml(a.date)}</td>
                <td><strong>${escapeHtml(a.title)}</strong></td>
                <td>${escapeHtml(a.recordType)}</td>
                <td>${escapeHtml(a.place || "")}</td>
                <td style="font-family:var(--font-mono);font-size:11.5px;color:var(--ink-muted)">${escapeHtml(a.citation || "")}</td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      `;
      idx.querySelectorAll("tbody tr").forEach((tr) => {
        tr.addEventListener("click", () => openLightboxById(tr.getAttribute("data-aid"), true));
      });
    }
  }

  function openLightboxById(artifactId, preferFiltered = false) {
    const all = state.data?.artifacts || [];
    let list = all;
    if (preferFiltered && state.filteredList.some((a) => a.id === artifactId)) {
      list = state.filteredList;
    }
    const idx = list.findIndex((a) => a.id === artifactId);
    if (idx < 0) return;
    state.activeList = list;
    state.activeIdx = idx;
    state.lbTab = "overview";
    state.activeNote = null;
    renderLightbox();
    document.getElementById("artifact-lightbox")?.classList.add("open");
  }

  function closeLightbox() {
    document.getElementById("artifact-lightbox")?.classList.remove("open");
  }

  function stepLightbox(delta) {
    const list = state.activeList.length ? state.activeList : (state.data?.artifacts || []);
    if (!list.length) return;
    state.activeIdx = (state.activeIdx + delta + list.length) % list.length;
    state.activeNote = null;
    renderLightbox();
  }

  function renderLightbox() {
    const list = state.activeList.length ? state.activeList : (state.data?.artifacts || []);
    const a = list[state.activeIdx];
    if (!a) return;

    const pad = (n) => String(n).padStart(3, "0");
    document.getElementById("lb-counter").textContent = `${pad(state.activeIdx + 1)} / ${pad(list.length)}`;
    document.getElementById("lb-cap-title").textContent = a.title;
    document.getElementById("lb-cap-cite").textContent = a.citation || a.place || "";

    const mediaWrap = document.getElementById("lb-media-wrap");
    if (a.image) {
      mediaWrap.innerHTML = `<img src="${a.image}" alt="${escapeHtml(a.title)}" decoding="async" />`;
    } else {
      const tableHtml = a.householdRows
        ? `<div class="lightbox-doc-table-wrap">
            <table style="width:100%;border-collapse:collapse;font-family:var(--font-sans);font-size:12px;">
              <thead>
                <tr style="border-bottom:1.5px solid #8A7A62;text-align:left;">
                  <th style="padding:5px 6px;">Name</th>
                  <th style="padding:5px 6px;">Rel.</th>
                  <th style="padding:5px 6px;">Age</th>
                  <th style="padding:5px 6px;">Occupation</th>
                  <th style="padding:5px 6px;">Birthplace</th>
                </tr>
              </thead>
              <tbody>
                ${a.householdRows
                  .map(
                    (r) => `<tr style="border-bottom:1px solid rgba(112,92,60,0.2);${r.highlight ? "background:rgba(195,155,95,0.22);font-weight:600;" : ""}">
                      <td style="padding:5px 6px;">${escapeHtml(r.name)}</td>
                      <td style="padding:5px 6px;">${escapeHtml(r.rel)}</td>
                      <td style="padding:5px 6px;">${escapeHtml(r.age)}</td>
                      <td style="padding:5px 6px;">${escapeHtml(r.occ)}</td>
                      <td style="padding:5px 6px;">${escapeHtml(r.born)}</td>
                    </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>`
        : "";

      const bodyText = a.householdRows
        ? (a.plateExcerpt || a.summary)
        : (a.parsedOriginal || a.plateExcerpt || a.summary);

      mediaWrap.innerHTML = `
        <div class="lightbox-doc-sheet">
          <div style="font-family:var(--font-sans);font-size:10.5px;letter-spacing:0.14em;text-transform:uppercase;color:#74644B;margin-bottom:6px;">
            Archival Transcription Extract · ${escapeHtml(a.recordType)}
          </div>
          <h2>${escapeHtml(a.plateHeading || a.title)}</h2>
          <div style="font-size:12.5px;color:#5D4E39;margin-bottom:13px;padding-bottom:10px;border-bottom:1px solid rgba(112,92,60,0.25);">
            ${escapeHtml(a.date)} · ${escapeHtml(a.place || "")}
          </div>
          <div style="font-size:14.5px;line-height:1.62;white-space:pre-wrap;">${escapeHtml(bodyText)}</div>
          ${tableHtml}
          <div style="margin-top:14px;padding-top:9px;border-top:1px dashed rgba(112,92,60,0.35);font-family:var(--font-mono);font-size:11px;color:#665843;">
            Source: ${escapeHtml(a.citation || "")}
          </div>
        </div>
      `;
    }

    // Render dark right-hand sidebar (toggle via class so responsive CSS grid rows/columns always work)
    const lbEl = document.getElementById("artifact-lightbox");
    const sb = document.getElementById("lb-sidebar");
    lbEl?.classList.toggle("lightbox-sidebar-hidden", !state.sidebarVisible);
    sb.style.display = state.sidebarVisible ? "flex" : "none";

    const peoplePills = (a.personIds || [])
      .map((pid) => state.peopleById[pid])
      .filter(Boolean)
      .map((p) => `<button class="lb-pill" data-open-person="${p.id}">👤 ${escapeHtml(p.name)}</button>`)
      .join("");

    const topicPills = (a.topics || [])
      .map((t, i) => {
        const isStr = typeof t === "string";
        const label = isStr ? t : t?.label;
        if (!label) return "";
        const hasDetail = !isStr && Boolean(t?.detail);
        return `<button class="lb-pill ${hasDetail ? "" : "lb-pill-static"}" data-topic-idx="${i}">${escapeHtml(label)}</button>`;
      })
      .join("");

    const compareCards = (a.compareIds || [])
      .map((cid) => state.artifactsById[cid])
      .filter(Boolean)
      .map(
        (ca) => `
        <button class="lb-compare-card" data-compare-id="${ca.id}">
          <div class="lb-compare-label">Compare · ${escapeHtml(ca.date)}</div>
          <div class="lb-compare-title">${escapeHtml(ca.title)}</div>
        </button>
      `
      )
      .join("");

    const bodyHtml =
      state.lbTab === "overview"
        ? `
          <p class="lb-narrative">${escapeHtml(a.summary)}</p>
          ${
            state.activeNote
              ? `<div class="lb-note-callout"><strong>${escapeHtml(state.activeNote.label)}</strong><br/>${escapeHtml(state.activeNote.detail)}</div>`
              : ""
          }
          ${
            peoplePills || topicPills
              ? `<div style="font-size:10.5px;text-transform:uppercase;letter-spacing:0.09em;color:var(--dark-muted);margin-bottom:8px;">Entities &amp; Highlights</div>
                 <div class="lb-pills">${peoplePills}${topicPills}</div>`
              : ""
          }
          ${
            compareCards
              ? `<div style="font-size:10.5px;text-transform:uppercase;letter-spacing:0.09em;color:var(--dark-muted);margin:14px 0 8px;">Cross-Referenced Records</div>${compareCards}`
              : ""
          }
        `
        : `
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
            <span style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:var(--dark-muted);">Transcribed Text</span>
            <select id="lb-parsed-select" style="background:#242220;color:#F5F1E9;border:1px solid var(--dark-border);border-radius:999px;padding:4px 10px;font-size:12px;">
              <option value="original" ${state.parsedMode === "original" ? "selected" : ""}>Archival Entry</option>
              <option value="modern" ${state.parsedMode === "modern" ? "selected" : ""}>Modern Annotated</option>
            </select>
          </div>
          <div class="lb-parsed-box">${escapeHtml(
            state.parsedMode === "modern" ? (a.parsedModern || a.summary) : (a.parsedOriginal || a.summary)
          )}</div>
          ${
            a.citation
              ? `<div style="margin-top:14px;font-family:var(--font-mono);font-size:11px;color:var(--dark-muted);">${escapeHtml(a.citation)}</div>`
              : ""
          }
        `;

    sb.innerHTML = `
      <div class="lb-side-head">
        <div class="lb-kicker">${escapeHtml(a.recordType)} · ${escapeHtml(a.date)}</div>
        <h2 class="lb-title">${escapeHtml(a.title)}</h2>
      </div>
      <div class="lb-tabs">
        <button class="lb-tab ${state.lbTab === "overview" ? "active" : ""}" data-lbtab="overview">Context</button>
        <button class="lb-tab ${state.lbTab === "parsed" ? "active" : ""}" data-lbtab="parsed">Parsed text</button>
      </div>
      <div class="lb-side-body">${bodyHtml}</div>
    `;

    sb.querySelectorAll("[data-lbtab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.lbTab = btn.getAttribute("data-lbtab");
        renderLightbox();
      });
    });

    sb.querySelector("#lb-parsed-select")?.addEventListener("change", (e) => {
      state.parsedMode = e.target.value;
      renderLightbox();
    });

    sb.querySelectorAll("[data-open-person]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.getAttribute("data-open-person");
        closeLightbox();
        if (state.onSelectPerson) state.onSelectPerson(pid);
      });
    });

    sb.querySelectorAll("[data-topic-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const t = (a.topics || [])[Number(btn.getAttribute("data-topic-idx"))];
        if (!t || typeof t === "string" || !t.detail) return;
        state.activeNote = state.activeNote?.label === t.label ? null : t;
        renderLightbox();
      });
    });

    sb.querySelectorAll("[data-compare-id]").forEach((btn) => {
      btn.addEventListener("click", () => openLightboxById(btn.getAttribute("data-compare-id")));
    });
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function bind() {
    if (state.bound) return;
    state.bound = true;

    document.querySelectorAll("[data-art-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-art-mode]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.mode = btn.getAttribute("data-art-mode");
        render();
      });
    });

    document.getElementById("lb-close")?.addEventListener("click", closeLightbox);
    document.getElementById("lb-prev")?.addEventListener("click", () => stepLightbox(-1));
    document.getElementById("lb-next")?.addEventListener("click", () => stepLightbox(1));
    document.getElementById("lb-toggle-panel")?.addEventListener("click", () => {
      state.sidebarVisible = !state.sidebarVisible;
      renderLightbox();
    });

    window.addEventListener("keydown", (e) => {
      const lb = document.getElementById("artifact-lightbox");
      if (!lb || !lb.classList.contains("open")) return;
      if (e.key === "Escape") closeLightbox();
      if (e.key === "ArrowLeft") stepLightbox(-1);
      if (e.key === "ArrowRight") stepLightbox(1);
    });

    // Touch swipe left/right on Lightbox stage for effortless mobile gallery navigation
    const stage = document.querySelector("#artifact-lightbox .lightbox-stage");
    if (stage) {
      let sx = 0;
      let sy = 0;
      let tracking = false;
      stage.addEventListener("touchstart", (e) => {
        if (e.touches.length !== 1) {
          tracking = false;
          return;
        }
        tracking = true;
        sx = e.touches[0].clientX;
        sy = e.touches[0].clientY;
      }, { passive: true });
      stage.addEventListener("touchend", (e) => {
        if (!tracking || !e.changedTouches.length) return;
        tracking = false;
        const dx = e.changedTouches[0].clientX - sx;
        const dy = e.changedTouches[0].clientY - sy;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          stepLightbox(dx < 0 ? 1 : -1);
        }
      }, { passive: true });
    }
  }

  return {
    init(data, peopleById, onSelectPerson) {
      state.data = data;
      state.peopleById = peopleById;
      state.artifactsById = {};
      (data.artifacts || []).forEach((a) => (state.artifactsById[a.id] = a));
      state.onSelectPerson = onSelectPerson;
      bind();
      render();
    },
    refresh(data, peopleById) {
      state.data = data;
      state.peopleById = peopleById;
      state.artifactsById = {};
      (data.artifacts || []).forEach((a) => (state.artifactsById[a.id] = a));
      render();
    },
    setSideFilter(side) {
      state.sideFilter = side || "all";
      render();
    },
    openLightboxById,
    closeLightbox,
  };
})();
