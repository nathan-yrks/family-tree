/**
 * Timeline Tab — Editorial Vertical Stories & All Events
 * - Oversized serif year markers on the left
 * - Thin vertical timeline connector spine
 * - Slightly tilted archival thumbnails in the center column (clicking opens dark-mode artifact inspector)
 * - Rich narrative story cards on the right with clickable ancestor chips
 * - Toggle between "Stories" and chronological "All events"
 * - Unobtrusive Family Side filter chips (All Families / Nathan's Side / Megan's Side) when both sides exist
 */

window.TimelineView = (function () {
  let state = {
    data: null,
    peopleById: {},
    artifactsById: {},
    mode: "stories",
    sideFilter: "all", // "all" | "nathan" | "megan"
    onSelectPerson: null,
    onOpenArtifact: null,
    bound: false,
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
    if ((state.data.stories || []).some((st) => st.side === "megan" || st.side === "both")) return true;
    return false;
  }

  function getStorySide(st) {
    if (st && st.side) return st.side;
    if (st && Array.isArray(st.personIds) && st.personIds.length) {
      const sides = new Set(st.personIds.map((pid) => state.peopleById[pid]?.side).filter(Boolean));
      if (sides.size === 1) return Array.from(sides)[0];
      if (sides.size > 1) return "both";
    }
    return "nathan";
  }

  function getPersonSide(p) {
    return (p && p.side) || "nathan";
  }

  function matchesSide(itemSide, filter) {
    if (!filter || filter === "all") return true;
    return itemSide === filter || itemSide === "both";
  }

  function parseYear(raw) {
    const m = String(raw || "").match(/\d{4}/);
    return m ? Number(m[0]) : 9999;
  }

  function renderSideFilters() {
    const el = document.getElementById("timeline-side-filters");
    if (!el || !state.data) return;

    if (!hasMultipleSides()) {
      el.style.display = "none";
      state.sideFilter = "all";
      return;
    }

    const stories = state.data.stories || [];
    const nathanCount = stories.filter((st) => matchesSide(getStorySide(st), "nathan")).length;
    const meganCount = stories.filter((st) => matchesSide(getStorySide(st), "megan")).length;

    const items = [
      { id: "all", label: "All Families", count: stories.length },
      { id: "nathan", label: "Nathan’s Side", count: nathanCount },
      { id: "megan", label: "Megan’s Side", count: meganCount },
    ];

    el.style.display = "flex";
    el.innerHTML = `
      <div class="segmented-pill" role="tablist" aria-label="Filter timeline by family side">
        ${items
          .map(
            (it) =>
              `<button class="seg-btn ${state.sideFilter === it.id ? "active" : ""}" data-tl-side="${it.id}">${it.label}${state.mode === "stories" ? `<span class="side-chip-count">${it.count}</span>` : ""}</button>`
          )
          .join("")}
      </div>
    `;

    el.querySelectorAll("[data-tl-side]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sideFilter = btn.getAttribute("data-tl-side");
        render();
      });
    });
  }

  function updateSubtitle() {
    const subEl = document.getElementById("timeline-subtitle");
    if (!subEl || !state.data) return;
    if (!hasMultipleSides()) {
      subEl.textContent =
        state.data.meta?.timelineSubtitle ||
        "Primary-source parish registers, Victorian census returns, and civil indexes from East Yorkshire and Norfolk.";
      return;
    }
    if (state.sideFilter === "nathan") {
      subEl.textContent =
        state.data.meta?.nathanTimelineSubtitle ||
        "Primary-source parish registers, Victorian census returns, and civil indexes across Nathan’s East Yorkshire and Norfolk lines.";
    } else if (state.sideFilter === "megan") {
      subEl.textContent =
        state.data.meta?.meganTimelineSubtitle ||
        "Primary-source civil records, census households, and parish entries tracing Megan Rose Wilson (née Garfield)’s Garfield, Canale & Jarvis heritage.";
    } else {
      subEl.textContent =
        state.data.meta?.timelineSubtitle ||
        "Primary-source parish registers, census returns, and civil records uniting both the Wilson–Thomas and Garfield–Canale family archives.";
    }
  }

  function render() {
    if (!state.data) return;
    renderSideFilters();
    updateSubtitle();

    const storiesEl = document.getElementById("timeline-stories");
    const eventsEl = document.getElementById("timeline-events");
    if (!storiesEl || !eventsEl) return;

    if (state.mode === "stories") {
      storiesEl.style.display = "block";
      eventsEl.style.display = "none";

      const visibleStories = (state.data.stories || [])
        .map((st, idx) => ({ st, idx, sortYear: parseYear(st.year) }))
        .filter(({ st }) => matchesSide(getStorySide(st), state.sideFilter))
        .sort((a, b) => a.sortYear - b.sortYear || a.idx - b.idx)
        .map(({ st }) => st);

      if (!visibleStories.length) {
        storiesEl.innerHTML = `<div style="padding:48px 24px;text-align:center;color:var(--ink-muted);font-family:var(--font-serif);font-style:italic;font-size:17px;">No stories recorded for this family filter yet.</div>`;
        return;
      }

      storiesEl.innerHTML = visibleStories
        .map((st) => {
          const art = st.artifactId ? state.artifactsById[st.artifactId] : null;
          const thumbHtml = art?.image
            ? `<img src="${art.image}" alt="${esc(st.title)}" loading="lazy" decoding="async" />`
            : `<div style="padding:10px;height:100%;display:flex;flex-direction:column;justify-content:center;background:linear-gradient(160deg,#F7F1E2,#EADFC8);font-family:var(--font-serif);font-size:11px;line-height:1.25;color:#2D2419;">
                 <div style="font-family:var(--font-sans);font-size:8.5px;text-transform:uppercase;letter-spacing:0.08em;color:#7A6950;margin-bottom:3px;">${esc(art?.recordType || "Record")}</div>
                 <div style="font-weight:600;">${esc(art?.plateHeading || st.title)}</div>
               </div>`;

          const peopleInStory = (st.personIds || []).map((pid) => state.peopleById[pid]).filter(Boolean);
          const nameCounts = {};
          peopleInStory.forEach((p) => (nameCounts[p.name] = (nameCounts[p.name] || 0) + 1));
          const tags = peopleInStory
            .map((p) => {
              const lbl = nameCounts[p.name] > 1 && p.lifespan ? `${p.name} (${p.lifespan})` : p.name;
              return `<button class="person-chip" data-person="${p.id}">${esc(lbl)}</button>`;
            })
            .join("");

          return `
            <article class="timeline-row">
              <div>
                <div class="tl-year">${esc(st.year)}</div>
                <div class="tl-year-sub">${esc(st.place || "")}</div>
              </div>
              <div class="tl-spine"><span class="tl-dot"></span></div>
              <div class="tl-thumb-wrap" ${art ? `data-art="${art.id}"` : ""}>
                <div class="tl-thumb">${thumbHtml}</div>
              </div>
              <div class="tl-card">
                <div class="tl-card-kicker">${esc(st.era || "")}</div>
                <h2 class="tl-card-title">${esc(st.title)}</h2>
                <p class="tl-card-body">${esc(st.body)}</p>
                <div class="tl-tags">${tags}</div>
              </div>
            </article>
          `;
        })
        .join("");

      storiesEl.querySelectorAll("[data-person]").forEach((btn) => {
        btn.addEventListener("click", () => state.onSelectPerson?.(btn.getAttribute("data-person")));
      });
      storiesEl.querySelectorAll("[data-art]").forEach((w) => {
        w.addEventListener("click", () => state.onOpenArtifact?.(w.getAttribute("data-art")));
      });
    } else {
      storiesEl.style.display = "none";
      eventsEl.style.display = "block";

      // Compile chronological list of every dated life event across matching verified people
      const allEvents = [];
      (state.data.people || []).forEach((p) => {
        if (!matchesSide(getPersonSide(p), state.sideFilter)) return;
        (p.events || []).forEach((ev) => {
          const yrMatch = String(ev.date || ev.year || "").match(/\d{4}/);
          allEvents.push({
            sortYear: yrMatch ? Number(yrMatch[0]) : 9999,
            date: ev.date || ev.year || "",
            type: ev.type || "Event",
            desc: ev.detail || ev.type,
            place: ev.place || "",
            personId: p.id,
            personName: p.name,
          });
        });
      });
      allEvents.sort((a, b) => a.sortYear - b.sortYear);

      if (!allEvents.length) {
        eventsEl.innerHTML = `<div style="padding:36px 24px;text-align:center;color:var(--ink-muted);font-family:var(--font-serif);font-style:italic;font-size:16px;">No dated life events in this filter yet.</div>`;
        return;
      }

      eventsEl.innerHTML = allEvents
        .map(
          (e) => `
          <div class="event-strip-row" data-person="${e.personId}">
            <div style="font-family:var(--font-serif);font-size:15px;font-weight:600;">${esc(e.date)}</div>
            <div style="font-size:11.5px;text-transform:uppercase;letter-spacing:0.06em;color:var(--ink-muted);">${esc(e.type)}</div>
            <div><strong>${esc(e.personName)}</strong> — <span style="color:var(--ink-soft)">${esc(e.desc)}</span></div>
            <div style="font-size:12px;color:var(--ink-muted);text-align:right;">${esc(e.place)}</div>
          </div>
        `
        )
        .join("");

      eventsEl.querySelectorAll("[data-person]").forEach((row) => {
        row.addEventListener("click", () => state.onSelectPerson?.(row.getAttribute("data-person")));
      });
    }
  }

  function bind() {
    if (state.bound) return;
    state.bound = true;

    document.querySelectorAll("[data-tl-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-tl-mode]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.mode = btn.getAttribute("data-tl-mode");
        render();
      });
    });
  }

  return {
    init(data, peopleById, onSelectPerson, onOpenArtifact) {
      state.data = data;
      state.peopleById = peopleById;
      state.artifactsById = {};
      (data.artifacts || []).forEach((a) => (state.artifactsById[a.id] = a));
      state.onSelectPerson = onSelectPerson;
      state.onOpenArtifact = onOpenArtifact;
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
  };
})();
