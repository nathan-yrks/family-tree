/**
 * Main Application Controller — Family Tree Archival Web App
 * Supports both single-tree (Wilson & Thomas) and dual-tree (Nathan Wilson ↔ Megan Wilson née Garfield)
 * archives driven dynamically by optional `data.trees` config array.
 * Orchestrates all 6 views, floating Person Detail Drawer, Pedigree List mode,
 * Command-K global search, localStorage-persisted Add/Edit/Photo modal,
 * and live GEDCOM 5.5.1 + JSON export.
 */

window.FamilyApp = (function () {
  const STORAGE_KEY = "wilson_thomas_family_edits_v1";

  const QUADRANT_HEX = {
    root: "#EFE9DC",
    patPat: "#DFCBB2",
    patMat: "#C5D8C1",
    matPat: "#C0D0DE",
    matMat: "#E1C2C6",
  };

  const DEFAULT_BRANCH_HEX = {
    root: "#EFE9DC",
    wilson: "#DFCBB2",
    allison: "#C5D8C1",
    thomas: "#C0D0DE",
    webb: "#E1C2C6",
    garfield: "#DFCBB2",
    garfield_mat: "#C5D8C1",
    canale: "#C0D0DE",
    jarvis: "#E1C2C6",
    patPat: "#DFCBB2",
    patMat: "#C5D8C1",
    matPat: "#C0D0DE",
    matMat: "#E1C2C6",
  };

  const DEFAULT_NATHAN_BRANCHES = {
    patPat: { key: "wilson",  label: "Wilson, Brigham & Brooks", sub: "Bridlington, Nunburnholme & Filey" },
    patMat: { key: "allison", label: "Allison & Woodhead",       sub: "Flixton, Reighton, Driffield & Hunmanby" },
    matPat: { key: "thomas",  label: "Thomas, Mears & Dawson",   sub: "Hull, North Sea & Norfolk" },
    matMat: { key: "webb",    label: "Webb & Turner",            sub: "Bridlington & Driffield" },
  };

  let state = {
    baseData: null,
    data: null,
    peopleById: {},
    artifactsById: {},
    placesById: {},
    childrenMap: {},
    spousesMap: {},
    branchColorMap: { ...DEFAULT_BRANCH_HEX },
    personQuadMap: {},
    activeTreeId: null,
    pedigreeSideFilter: "all", // "all" | "nathan" | "megan"
    activeView: "tree",
    treeMode: "fan", // "fan" | "pedigree"
    selectedPersonId: null,
    drawerTab: "story", // "story" | "family" | "sources" | "notes"
    lineageOpen: false,
    cmdkIdx: 0,
    cmdkItems: [],
  };

  function esc(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  // =========================================================================
  // Dual-Tree Normalization & Side Helpers
  // =========================================================================

  function getTrees(data = state.data) {
    if (Array.isArray(data?.trees) && data.trees.length > 0) {
      return data.trees;
    }
    return [
      {
        id: "nathan",
        label: "Nathan's Tree",
        subtitle: "Wilson & Thomas",
        rootPersonId: data?.rootPersonId || "p_nathan",
        branches: DEFAULT_NATHAN_BRANCHES,
      },
    ];
  }

  function hasMultipleTrees(data = state.data) {
    return getTrees(data).length > 1;
  }

  function hasMultipleSides(data = state.data) {
    if (hasMultipleTrees(data)) return true;
    return (data?.people || []).some((p) => p.side === "megan" || p.side === "both");
  }

  function getActiveTree() {
    const trees = getTrees();
    return trees.find((t) => t.id === state.activeTreeId) || trees[0];
  }

  function getPersonSide(p) {
    return (p && p.side) || "nathan";
  }

  function matchesSide(itemSide, filter) {
    if (!filter || filter === "all") return true;
    return itemSide === filter || itemSide === "both";
  }

  function getPersonRelation(p, preferredTreeId = state.activeTreeId) {
    if (!p) return "";
    if (preferredTreeId === "megan" && p.relationToMegan) return p.relationToMegan;
    if (preferredTreeId === "nathan" && p.relationToRoot) return p.relationToRoot;
    return p.relationToRoot || p.relationToMegan || "";
  }

  function getBranchColorHex(person) {
    if (!person) return QUADRANT_HEX.root;
    if (person.branch && state.branchColorMap[person.branch]) {
      return state.branchColorMap[person.branch];
    }
    const q = state.personQuadMap[person.id];
    if (q && QUADRANT_HEX[q]) return QUADRANT_HEX[q];
    return QUADRANT_HEX.root;
  }

  function rebuildBranchColorIndex() {
    const map = { ...DEFAULT_BRANCH_HEX };
    const pQuad = {};
    const trees = getTrees();

    trees.forEach((t) => {
      const branches = t.branches || {};
      ["patPat", "patMat", "matPat", "matMat"].forEach((quad) => {
        const key = branches[quad]?.key;
        if (key) map[key] = QUADRANT_HEX[quad];
      });

      // Walk ancestors from each tree's root to assign fallback quadrant colors by position
      if (t.rootPersonId && state.peopleById[t.rootPersonId]) {
        const queue = [{ id: t.rootPersonId, ahn: 1, gen: 1, quad: "root" }];
        const seen = new Set();
        while (queue.length) {
          const cur = queue.shift();
          if (seen.has(cur.id)) continue;
          seen.add(cur.id);
          const person = state.peopleById[cur.id];
          if (!person) continue;

          let quad = cur.quad;
          if (cur.gen === 2) quad = cur.ahn === 2 ? "patPat" : "matPat";
          else if (cur.gen === 3) {
            if (cur.ahn === 4) quad = "patPat";
            else if (cur.ahn === 5) quad = "patMat";
            else if (cur.ahn === 6) quad = "matPat";
            else if (cur.ahn === 7) quad = "matMat";
          }
          if (!pQuad[cur.id]) pQuad[cur.id] = quad;

          if (person.fatherId && state.peopleById[person.fatherId]) {
            queue.push({ id: person.fatherId, ahn: cur.ahn * 2, gen: cur.gen + 1, quad });
          }
          if (person.motherId && state.peopleById[person.motherId]) {
            queue.push({ id: person.motherId, ahn: cur.ahn * 2 + 1, gen: cur.gen + 1, quad });
          }
        }
      }
    });

    state.branchColorMap = map;
    state.personQuadMap = pQuad;
  }

  // =========================================================================
  // Local Storage Edits & Data Merging
  // =========================================================================

  function loadEdits() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : { personOverrides: {}, addedPeople: [], addedArtifacts: [] };
    } catch {
      return { personOverrides: {}, addedPeople: [], addedArtifacts: [] };
    }
  }

  function saveEdits(edits) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(edits));
    } catch (err) {
      alert("Could not save to browser storage (photo may be too large). Try a smaller image.");
      console.error(err);
    }
  }

  function mergeData() {
    const edits = loadEdits();
    const merged = deepClone(state.baseData);

    merged.people = (merged.people || []).map((p) => {
      const ov = edits.personOverrides?.[p.id];
      return ov ? { ...p, ...ov } : p;
    });

    (edits.addedPeople || []).forEach((ap) => {
      if (!merged.people.some((p) => p.id === ap.id)) {
        merged.people.push(ap);
      }
    });

    merged.artifacts = merged.artifacts || [];
    (edits.addedArtifacts || []).forEach((aa) => {
      if (!merged.artifacts.some((a) => a.id === aa.id)) {
        merged.artifacts.unshift(aa);
      }
    });

    state.data = merged;
    const trees = getTrees(state.data);
    if (!state.activeTreeId || !trees.some((t) => t.id === state.activeTreeId)) {
      state.activeTreeId = trees[0].id;
    }
    if (hasMultipleTrees(state.data) && state.pedigreeSideFilter === "all" && !state._pedigreeTouched) {
      state.pedigreeSideFilter = state.activeTreeId;
    }

    rebuildIndexes();
  }

  function rebuildIndexes() {
    state.peopleById = {};
    state.artifactsById = {};
    state.placesById = {};
    state.childrenMap = {};
    state.spousesMap = {};

    (state.data.people || []).forEach((p) => {
      state.peopleById[p.id] = p;
      state.childrenMap[p.id] = [];
      state.spousesMap[p.id] = new Map();
    });

    (state.data.artifacts || []).forEach((a) => {
      state.artifactsById[a.id] = a;
    });

    (state.data.places || []).forEach((pl) => {
      state.placesById[pl.id] = pl;
    });

    // Derive parent-child & spouse relationships
    (state.data.people || []).forEach((p) => {
      if (p.fatherId && state.childrenMap[p.fatherId]) {
        state.childrenMap[p.fatherId].push(p.id);
      }
      if (p.motherId && state.childrenMap[p.motherId]) {
        state.childrenMap[p.motherId].push(p.id);
      }
      if (p.fatherId && p.motherId && state.spousesMap[p.fatherId] && state.spousesMap[p.motherId]) {
        if (!state.spousesMap[p.fatherId].has(p.motherId)) {
          state.spousesMap[p.fatherId].set(p.motherId, { id: p.motherId, info: "" });
        }
        if (!state.spousesMap[p.motherId].has(p.fatherId)) {
          state.spousesMap[p.motherId].set(p.fatherId, { id: p.fatherId, info: "" });
        }
      }
      (p.marriages || []).forEach((m) => {
        if (m.spouseId && state.peopleById[m.spouseId]) {
          state.spousesMap[p.id].set(m.spouseId, {
            id: m.spouseId,
            info: [m.date, m.place].filter(Boolean).join(" · "),
          });
          state.spousesMap[m.spouseId].set(p.id, {
            id: p.id,
            info: [m.date, m.place].filter(Boolean).join(" · "),
          });
        }
      });
    });

    rebuildBranchColorIndex();
    updateArchiveBranding();
  }

  function updateArchiveBranding() {
    const multi = hasMultipleTrees();
    const metaTitle = state.data?.meta?.title;
    const brandTitle = metaTitle
      ? metaTitle.replace(/^The\s+/i, "")
      : multi
        ? "Wilson & Garfield Archive"
        : "Wilson & Thomas Archive";

    const titleEl = document.getElementById("brand-menu-title");
    if (titleEl) titleEl.textContent = brandTitle;

    const statsEl = document.getElementById("brand-menu-stats");
    const gens = window.FanChart?.getMaxGen?.() || state.data?.meta?.generations || 14;
    if (multi) {
      document.title = `The Wilson & Garfield Family Tree — ${state.data?.meta?.generations || gens} Generations (1661–Present)`;
    } else if (metaTitle) {
      document.title = `Family Tree — ${metaTitle}`;
    }

    if (statsEl && state.data) {
      statsEl.textContent = `${state.data.people.length} relatives · ${state.data.artifacts.length} records · ${gens} ${gens === 1 ? "gen" : "gens"}`;
    }

    renderTreeSwitcher();
    renderBrandMenuTrees();
  }

  function renderTreeSwitcher() {
    const el = document.getElementById("tree-switcher");
    if (!el || !state.data) return;
    const trees = getTrees();

    if (trees.length <= 1) {
      el.style.display = "none";
      el.innerHTML = "";
      return;
    }

    el.style.display = "inline-flex";
    el.innerHTML = trees
      .map((t) => {
        const active = t.id === state.activeTreeId;
        return `
          <button class="tree-switch-btn ${active ? "active" : ""}" data-switch-tree="${esc(t.id)}" role="tab" aria-selected="${active ? "true" : "false"}">
            <span class="tree-switch-label">${esc(t.label)}</span>
            ${t.subtitle ? `<span class="tree-switch-sub">${esc(t.subtitle)}</span>` : ""}
          </button>
        `;
      })
      .join("");

    el.querySelectorAll("[data-switch-tree]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tid = btn.getAttribute("data-switch-tree");
        if (tid !== state.activeTreeId) {
          switchTree(tid);
        }
      });
    });
  }

  function renderBrandMenuTrees() {
    const el = document.getElementById("brand-menu-trees");
    if (!el || !state.data) return;
    const trees = getTrees();

    if (trees.length <= 1) {
      const t = trees[0];
      const rootP = state.peopleById[t.rootPersonId];
      el.innerHTML = `
        <button class="brand-menu-item" data-tree-focus="${esc(t.id)}">
          <span>Centre on ${esc(rootP?.name || "Focal Person")}</span>
          <span class="brand-menu-badge">Gen 1</span>
        </button>
      `;
    } else {
      el.innerHTML =
        trees
          .map((t) => {
            const active = t.id === state.activeTreeId;
            return `
              <button class="brand-menu-item ${active ? "active-tree" : ""}" data-tree-focus="${esc(t.id)}">
                <span>${esc(t.label)}${t.subtitle ? ` <span style="color:var(--ink-muted);font-weight:400;">· ${esc(t.subtitle)}</span>` : ""}</span>
                <span class="brand-menu-badge">${active ? "Active" : "Switch"}</span>
              </button>
            `;
          })
          .join("") + `<div class="brand-menu-divider"></div>`;
    }

    el.querySelectorAll("[data-tree-focus]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tid = btn.getAttribute("data-tree-focus");
        document.getElementById("brand-menu")?.classList.remove("open");
        const targetTree = trees.find((x) => x.id === tid) || trees[0];
        if (state.activeView !== "tree") switchView("tree");
        if (state.treeMode !== "fan") toggleTreeMode();
        if (tid !== state.activeTreeId) {
          switchTree(tid, { skipFit: false });
        }
        if (targetTree?.rootPersonId && state.peopleById[targetTree.rootPersonId]) {
          openPerson(targetTree.rootPersonId, true);
        }
      });
    });
  }

  function switchTree(treeId, opts = {}) {
    const trees = getTrees();
    const target = trees.find((t) => t.id === treeId);
    if (!target) return;

    state.activeTreeId = target.id;
    state.pedigreeSideFilter = target.id;

    window.FanChart?.setTree(target, { fit: !opts.skipFit });
    updateArchiveBranding();

    if (state.treeMode === "pedigree") {
      renderPedigreeList();
    }
    if (opts.focusRoot && target.rootPersonId && state.peopleById[target.rootPersonId]) {
      openPerson(target.rootPersonId, false);
    } else if (state.selectedPersonId && state.peopleById[state.selectedPersonId]) {
      renderPersonDrawer();
    }
  }

  function refreshAllViews() {
    mergeData();
    window.FanChart?.refresh(state.data, state.peopleById, getActiveTree());
    window.ArtifactsView?.refresh(state.data, state.peopleById);
    window.TimelineView?.refresh(state.data, state.peopleById);
    window.PlacesView?.refresh(state.data, state.peopleById);
    window.HighlightsView?.refresh(state.data, state.peopleById, state.artifactsById, state.placesById);
    window.SummaryView?.refresh(state.data, state.peopleById);
    window.ResearchView?.refresh(state.data, state.peopleById, state.artifactsById, state.placesById);
    renderPedigreeList();
    updateArchiveBranding();
    if (state.selectedPersonId && state.peopleById[state.selectedPersonId]) {
      renderPersonDrawer();
    }
  }

  // =========================================================================
  // View & Tree Mode Switching
  // =========================================================================

  function switchView(viewName) {
    state.activeView = viewName;
    document.querySelectorAll(".view-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `view-${viewName}`);
    });
    document.querySelectorAll(".nav-tab").forEach((b) => {
      const active = b.getAttribute("data-view") === viewName;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
      if (active) {
        b.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
      }
    });

    if (viewName !== "places") {
      document.getElementById("place-drawer")?.classList.remove("open");
    }
    if (viewName === "places") {
      window.PlacesView?.invalidate();
    }
    if (viewName === "research") {
      window.ResearchView?.onViewActivated?.();
    }
    if (viewName === "tree" && state.treeMode === "fan") {
      setTimeout(() => window.FanChart?.refresh(state.data, state.peopleById, getActiveTree()), 30);
    }
  }

  function toggleTreeMode() {
    state.treeMode = state.treeMode === "fan" ? "pedigree" : "fan";
    const isFan = state.treeMode === "fan";
    document.getElementById("tree-canvas-wrap").style.display = isFan ? "block" : "none";
    document.getElementById("pedigree-view").classList.toggle("active", !isFan);
    document.getElementById("tree-legend").style.display = isFan ? "flex" : "none";
    document.getElementById("zoom-group").style.display = isFan ? "inline-flex" : "none";
    document.getElementById("tree-mode-label").textContent = isFan ? "Fan chart" : "Pedigree list";
    if (!isFan) renderPedigreeList();
  }

  function renderPedigreeList() {
    const el = document.getElementById("pedigree-view");
    if (!el || !state.data) return;

    const multi = hasMultipleSides();
    const allPeople = state.data.people || [];
    const activeFilter = multi ? state.pedigreeSideFilter : "all";
    const visiblePeople = allPeople.filter((p) => matchesSide(getPersonSide(p), activeFilter));

    const sideBarHtml = multi
      ? (() => {
          const nathanCount = allPeople.filter((p) => matchesSide(getPersonSide(p), "nathan")).length;
          const meganCount = allPeople.filter((p) => matchesSide(getPersonSide(p), "megan")).length;
          const items = [
            { id: "all", label: "All Families", count: allPeople.length },
            { id: "nathan", label: "Nathan’s Side", count: nathanCount },
            { id: "megan", label: "Megan’s Side", count: meganCount },
          ];
          return `
            <div class="pedigree-side-bar">
              <div class="segmented-pill" role="tablist" aria-label="Filter pedigree list by family side">
                ${items
                  .map(
                    (it) =>
                      `<button class="seg-btn ${activeFilter === it.id ? "active" : ""}" data-ped-side="${it.id}">${it.label}<span class="side-chip-count">${it.count}</span></button>`
                  )
                  .join("")}
              </div>
            </div>
          `;
        })()
      : "";

    // Group visible people by generation number
    const byGen = {};
    visiblePeople.forEach((p) => {
      const g = p.generation || 1;
      if (!byGen[g]) byGen[g] = [];
      byGen[g].push(p);
    });

    const genNames = {
      1: "Generation 1 — Focal Generation",
      2: "Generation 2 — Parents & Aunt/Uncle",
      3: "Generation 3 — Grandparents",
      4: "Generation 4 — Great-Grandparents",
      5: "Generation 5 — 2× Great-Grandparents",
      6: "Generation 6 — 3× Great-Grandparents",
      7: "Generation 7 — 4× Great-Grandparents",
      8: "Generation 8 — 5× Great-Grandparents",
      9: "Generation 9 — 6× Great-Grandparents",
      10: "Generation 10 — 7× Great-Grandparents",
      11: "Generation 11 — 8× Great-Grandparents",
      12: "Generation 12 — 9× Great-Grandparents",
      13: "Generation 13 — 10× Great-Grandparents",
      14: "Generation 14 — 11× Great-Grandparents",
      15: "Generation 15 — 12× Great-Grandparents",
    };

    const gens = Object.keys(byGen)
      .map(Number)
      .sort((a, b) => a - b);

    const sectionsHtml = gens.length
      ? gens
          .map((g) => {
            const list = byGen[g];
            return `
              <section class="pedigree-gen-block">
                <h2 class="pedigree-gen-title">
                  <span>${genNames[g] || `Generation ${g}`}</span>
                  <span class="pedigree-gen-count">${list.length} ${list.length === 1 ? "person" : "people"}</span>
                </h2>
                <div class="pedigree-grid">
                  ${list
                    .map((p) => {
                      const sideTag =
                        multi && activeFilter === "all"
                          ? `<span class="pedigree-card-side">${getPersonSide(p) === "megan" ? "Megan’s" : getPersonSide(p) === "both" ? "Both" : "Nathan’s"}</span>`
                          : "";
                      return `
                        <button class="pedigree-card" data-open-person="${p.id}">
                          <div class="monogram-badge" style="width:38px;height:38px;font-size:14px;background:${getBranchColorHex(p)};">
                            ${esc(initials(p.name))}
                          </div>
                          <div style="min-width:0;flex:1;">
                            <div style="font-family:var(--font-serif);font-size:16px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(p.name)}${sideTag}</div>
                            <div style="font-size:11.5px;color:var(--ink-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(p.lifespan || "")}${p.primaryPlace ? ` · ${esc(p.primaryPlace)}` : ""}</div>
                          </div>
                        </button>
                      `;
                    })
                    .join("")}
                </div>
              </section>
            `;
          })
          .join("")
      : `<div style="padding:48px 24px;text-align:center;color:var(--ink-muted);font-family:var(--font-serif);font-style:italic;font-size:17px;">No relatives found in this filter yet.</div>`;

    el.innerHTML = sideBarHtml + sectionsHtml;

    el.querySelectorAll("[data-ped-side]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state._pedigreeTouched = true;
        state.pedigreeSideFilter = btn.getAttribute("data-ped-side");
        renderPedigreeList();
      });
    });

    el.querySelectorAll("[data-open-person]").forEach((btn) => {
      btn.addEventListener("click", () => openPerson(btn.getAttribute("data-open-person")));
    });
  }

  // =========================================================================
  // Lineage Tracing & Cross-Tree Resolution
  // =========================================================================

  function initials(name) {
    let s = String(name || "?").replace(/\s*\((?:Sr|Jr|later [^)]+|n[eé]e [^)]+)\)/gi, "").trim();
    s = s.replace(/\s*\([^)]+\)\s*/g, " ").trim();
    if (s.split(/\s+/).length < 2) {
      s = String(name || "?").replace(/[()]/g, "").trim();
    }
    const parts = s.split(/\s+/).filter(Boolean);
    return ((parts[0]?.[0] || "") + (parts[parts.length - 1]?.[0] || "")).toUpperCase();
  }

  // Find all distinct ancestral paths from targetId down to a specific focal rootId
  // Handles pedigree collapse (e.g. first-cousin marriage) cleanly and safely with per-path cycle guards
  function findAllLineagesFromRoot(rootId, targetId, maxPaths = 6) {
    if (!rootId || !state.peopleById[rootId]) return [];
    if (targetId === rootId) return [[rootId]];
    const results = [];
    const MAX_DEPTH = 18;

    function dfs(curId, path, visited) {
      if (results.length >= maxPaths || path.length > MAX_DEPTH) return;
      const cur = state.peopleById[curId];
      if (!cur) return;
      for (const pid of [cur.fatherId, cur.motherId]) {
        if (!pid || !state.peopleById[pid] || visited.has(pid)) continue;
        const nextPath = [...path, pid];
        if (pid === targetId) {
          results.push([...nextPath].reverse());
          if (results.length >= maxPaths) return;
        } else {
          visited.add(pid);
          dfs(pid, nextPath, visited);
          visited.delete(pid);
        }
      }
    }

    dfs(rootId, [rootId], new Set([rootId]));
    results.sort((a, b) => a.length - b.length);
    return results;
  }

  // Shortest ancestral path from targetId down to a specific focal rootId
  function findLineageFromRoot(rootId, targetId) {
    const paths = findAllLineagesFromRoot(rootId, targetId, 1);
    return paths.length ? paths[0] : null;
  }

  // Trace targetId to their respective focal spouse (Nathan or Megan), capturing multiple paths on pedigree collapse
  function findLineageForPerson(targetId) {
    const p = state.peopleById[targetId];
    if (!p) return null;
    const trees = getTrees();
    const pSide = getPersonSide(p);

    // Prioritize the tree matching the person's own side, then active tree, then others
    const ordered = [...trees].sort((a, b) => {
      const scoreA = (a.id === pSide ? 2 : 0) + (a.id === state.activeTreeId ? 1 : 0);
      const scoreB = (b.id === pSide ? 2 : 0) + (b.id === state.activeTreeId ? 1 : 0);
      return scoreB - scoreA;
    });

    for (const t of ordered) {
      const paths = findAllLineagesFromRoot(t.rootPersonId, targetId, 6);
      if (paths.length) {
        const rootPerson = state.peopleById[t.rootPersonId];
        const focalFirst = (rootPerson?.shortName || rootPerson?.name || t.label).split(/\s+/)[0];
        return { tree: t, path: paths[0], paths, focalFirst };
      }
    }
    return null;
  }

  // Determine which tree owns targetId so "Show in tree" seamlessly switches trees when needed
  function findTreeContainingPerson(personId) {
    const trees = getTrees();
    const active = getActiveTree();

    if (active && findLineageFromRoot(active.rootPersonId, personId)) {
      return active.id;
    }
    for (const t of trees) {
      if (t.id !== active?.id && findLineageFromRoot(t.rootPersonId, personId)) {
        return t.id;
      }
    }
    const p = state.peopleById[personId];
    if (p) {
      const bySide = trees.find((t) => t.id === getPersonSide(p));
      if (bySide) return bySide.id;
    }
    return active?.id || trees[0]?.id;
  }

  // =========================================================================
  // Person Detail Drawer
  // =========================================================================

  function openPerson(personId, switchToTreeAndFocus = false) {
    if (!state.peopleById[personId]) return;
    state.selectedPersonId = personId;
    state.drawerTab = "story";
    state.lineageOpen = false;

    if (switchToTreeAndFocus) {
      const targetTreeId = findTreeContainingPerson(personId);
      if (state.activeView !== "tree") switchView("tree");
      if (state.treeMode !== "fan") toggleTreeMode();
      if (targetTreeId && targetTreeId !== state.activeTreeId) {
        switchTree(targetTreeId, { skipFit: true });
      }
    }

    window.FanChart?.setSelected(personId);
    renderPersonDrawer();
    document.getElementById("person-drawer")?.classList.add("open");

    if (switchToTreeAndFocus) {
      setTimeout(() => {
        const focused = window.FanChart?.focusPerson(personId);
        if (!focused) {
          // Collateral relative (e.g. sibling/uncle): focus parent wedge or fit chart gracefully
          const p = state.peopleById[personId];
          const fallbackFocused =
            (p?.fatherId && window.FanChart?.focusPerson(p.fatherId)) ||
            (p?.motherId && window.FanChart?.focusPerson(p.motherId));
          if (!fallbackFocused) window.FanChart?.fitToScreen();
          window.FanChart?.setSelected(personId);
        }
      }, 60);
    }
  }

  function closePersonDrawer() {
    state.selectedPersonId = null;
    window.FanChart?.setSelected(null);
    document.getElementById("person-drawer")?.classList.remove("open");
  }

  function getPersonArtifacts(personId) {
    return (state.data.artifacts || []).filter((a) => (a.personIds || []).includes(personId));
  }

  function getSiblings(person) {
    const sibs = new Set();
    if (person.fatherId && state.childrenMap[person.fatherId]) {
      state.childrenMap[person.fatherId].forEach((cid) => cid !== person.id && sibs.add(cid));
    }
    if (person.motherId && state.childrenMap[person.motherId]) {
      state.childrenMap[person.motherId].forEach((cid) => cid !== person.id && sibs.add(cid));
    }
    return Array.from(sibs).map((id) => state.peopleById[id]).filter(Boolean);
  }

  function renderPersonDrawer() {
    const drawer = document.getElementById("person-drawer");
    const p = state.peopleById[state.selectedPersonId];
    if (!drawer || !p) return;

    const bg = getBranchColorHex(p);
    const lineageInfo = findLineageForPerson(p.id);
    const lineage = lineageInfo?.path || null;
    const allLineages = lineageInfo?.paths || (lineage ? [lineage] : []);
    const linkedArts = getPersonArtifacts(p.id);
    const trees = getTrees();
    const targetTreeId = findTreeContainingPerson(p.id);
    const targetTree = trees.find((t) => t.id === targetTreeId);
    const isOtherTree = hasMultipleTrees() && targetTree && targetTree.id !== state.activeTreeId;
    const showInTreeLabel = isOtherTree ? `Show in ${targetTree.label}` : "Show in tree";

    let bodyHtml = "";

    if (state.drawerTab === "story") {
      const pathCount = allLineages.length;
      const lineageHtml =
        lineage && lineage.length > 1
          ? `
            <button class="lineage-toggle" id="toggle-lineage-btn">
              <span>${pathCount} family ${pathCount === 1 ? "path" : "paths"} to ${esc(lineageInfo.focalFirst)} (${pathCount > 1 ? "shared ancestor · " : ""}${lineage.length - 1} ${lineage.length - 1 === 1 ? "step" : "steps"})</span>
              <span>${state.lineageOpen ? "▴" : "▾"}</span>
            </button>
            <div class="lineage-chain ${state.lineageOpen ? "open" : ""}">
              ${allLineages
                .map((pathArr, pIdx) => {
                  const pathHeader =
                    pathCount > 1
                      ? `<div class="lineage-path-label">Path ${pIdx + 1} · via ${esc(state.peopleById[pathArr[1]]?.shortName || state.peopleById[pathArr[1]]?.name || "")}</div>`
                      : "";
                  const stepsHtml = pathArr
                    .map((id, i) => {
                      const lp = state.peopleById[id];
                      return `
                        <div class="lineage-step" data-open-person="${id}">
                          <span style="width:18px;font-size:10.5px;color:var(--ink-muted);">${i === 0 ? "●" : "↳"}</span>
                          <span style="${id === p.id ? "font-weight:600;color:var(--ink);" : ""}">${esc(lp.name)}</span>
                          <span style="margin-left:auto;font-size:11px;color:var(--ink-muted);">${esc(getPersonRelation(lp, lineageInfo.tree.id))}</span>
                        </div>
                      `;
                    })
                    .join("");
                  return `<div class="lineage-path-group">${pathHeader}${stepsHtml}</div>`;
                })
                .join("")}
            </div>
          `
          : "";

      const artStripHtml = linkedArts.length
        ? `
          <div class="drawer-section-label"><span>Artifacts &amp; Photos</span><span>${linkedArts.length}</span></div>
          <div class="drawer-artifacts-strip">
            ${linkedArts
              .map(
                (a) => `
              <button class="mini-artifact-card" data-open-art="${a.id}">
                ${
                  a.image
                    ? `<img class="mini-artifact-thumb" src="${a.image}" alt="${esc(a.title)}" loading="lazy" decoding="async" />`
                    : `<div class="mini-artifact-thumb" style="padding:8px;display:flex;flex-direction:column;justify-content:center;background:linear-gradient(155deg,#F6F0E1,#E9DEC7);font-family:var(--font-serif);font-size:10px;line-height:1.25;color:#2E251A;">
                         <div style="font-family:var(--font-sans);font-size:8px;text-transform:uppercase;color:#786850;">${esc(a.recordType)}</div>
                         <div style="font-weight:600;margin-top:2px;">${esc((a.plateHeading || a.title).slice(0, 34))}</div>
                       </div>`
                }
                <div class="mini-artifact-cap">${esc(a.date)} · ${esc(a.title)}</div>
              </button>
            `
              )
              .join("")}
          </div>
        `
        : "";

      const eventsHtml = (p.events || []).length
        ? `
          <div class="drawer-section-label"><span>Life events</span><span>${p.events.length}</span></div>
          <div>
            ${p.events
              .map(
                (ev) => `
              <div class="life-event-row">
                <div class="life-event-year">${esc(ev.year || (ev.date || "").match(/\d{4}/)?.[0] || "—")}</div>
                <div class="life-event-desc">
                  <div><strong>${esc(ev.type)}</strong>${ev.detail ? ` — ${esc(ev.detail)}` : ""}</div>
                  <div class="life-event-place">${esc([ev.date, ev.place].filter(Boolean).join(" · "))}</div>
                </div>
              </div>
            `
              )
              .join("")}
          </div>
        `
        : "";

      const occHtml = p.occupation
        ? `<div style="margin-bottom:10px;padding:7px 11px;border-radius:10px;background:var(--paper-alt);border:1px solid var(--border-strong);font-size:12px;color:var(--ink);">
             <span style="font-size:10px;text-transform:uppercase;letter-spacing:0.08em;color:#2E5A2B;font-weight:600;display:block;margin-bottom:2px;">Verified Archival Occupation</span>
             <strong>${esc(p.occupation)}</strong>
           </div>`
        : "";

      const likelyHtml = p.likelyTrade
        ? `<div style="margin-bottom:10px;padding:7px 11px;border-radius:10px;background:#FAF5EA;border:1px dashed rgba(138,110,66,0.35);font-size:12px;color:var(--ink-soft);">
             <span style="font-size:10px;text-transform:uppercase;letter-spacing:0.08em;color:#7D561C;font-weight:600;display:block;margin-bottom:2px;">Likely Trade &amp; Regional Context</span>
             ${esc(p.likelyTrade)}
           </div>`
        : "";

      const addrHtml = (p.residences || []).length
        ? `<div style="margin-bottom:12px;padding:7px 11px;border-radius:10px;background:var(--paper);border:1px solid var(--border);font-size:12px;color:var(--ink-soft);">
             <span style="font-size:10px;text-transform:uppercase;letter-spacing:0.08em;color:var(--ink-muted);font-weight:600;display:block;margin-bottom:3px;">Recorded Historic Addresses</span>
             ${p.residences.map((r) => `<div style="margin-bottom:2px;">📍 ${esc(r)}</div>`).join("")}
           </div>`
        : "";

      const rns = p.researchNextStep;
      const rfVotes = rns ? window.ResearchView?.getFrontierVoteCount?.(p.id) || 0 : 0;
      const rfVoted = rns ? Boolean(window.ResearchView?.hasVotedFrontier?.(p.id)) : false;
      const frontierHtml = rns
        ? `
          <section class="research-frontier-card" aria-label="Research Frontier: Next Record Needed">
            <div class="rf-top-row">
              <span class="rf-eyebrow">Research Frontier · Next Record Needed</span>
              ${rns.badge ? `<span class="rf-badge">${esc(rns.badge)}</span>` : ""}
            </div>
            <h3 class="rf-headline">${esc(rns.headline)}</h3>
            ${rns.citation ? `<div class="rf-citation">${esc(rns.citation)}</div>` : ""}
            ${rns.unlocks ? `<p class="rf-unlocks">${esc(rns.unlocks)}</p>` : ""}
            <div class="rf-actions">
              <button type="button" class="rd-vote-btn rf-vote-btn ${rfVoted ? "voted" : ""}" id="btn-rf-vote" aria-pressed="${rfVoted ? "true" : "false"}">
                <span class="rd-vote-arrow">▲</span>
                <span>${rfVoted ? "Voted Next" : "Vote Next"}</span>
                <span class="rd-vote-count">${rfVotes}</span>
              </button>
              <button type="button" class="rd-action-pill" id="btn-rf-clue">+ I Have a Clue</button>
            </div>
          </section>
        `
        : "";

      bodyHtml = `
        ${lineageHtml}
        ${occHtml}
        ${likelyHtml}
        ${addrHtml}
        <p class="drawer-bio">${esc(p.bio || "Verified ancestor in the family archive.")}</p>
        ${artStripHtml}
        ${eventsHtml}
        ${frontierHtml}
      `;
    } else if (state.drawerTab === "family") {
      const father = p.fatherId ? state.peopleById[p.fatherId] : null;
      const mother = p.motherId ? state.peopleById[p.motherId] : null;
      const spouses = Array.from(state.spousesMap[p.id]?.values() || []);
      const children = (state.childrenMap[p.id] || []).map((id) => state.peopleById[id]).filter(Boolean);
      const siblings = getSiblings(p);

      const relRow = (personObj, roleLabel, extra = "") => `
        <button class="rel-card" data-open-person="${personObj.id}">
          <div style="min-width:0;flex:1;">
            <div style="font-weight:500;font-size:13.5px;">${esc(personObj.name)}</div>
            <div style="font-size:11.5px;color:var(--ink-muted);">${esc(roleLabel)}${extra ? ` · ${esc(extra)}` : ""}${personObj.lifespan ? ` · ${esc(personObj.lifespan)}` : ""}</div>
          </div>
          <span style="color:var(--ink-muted);flex-shrink:0;">→</span>
        </button>
      `;

      bodyHtml = `
        <div class="drawer-section-label"><span>Parents</span></div>
        ${father ? relRow(father, "Father") : `<div style="font-size:12.5px;color:var(--ink-muted);margin-bottom:8px;">Father not yet proven in primary records</div>`}
        ${mother ? relRow(mother, "Mother") : `<div style="font-size:12.5px;color:var(--ink-muted);margin-bottom:8px;">Mother not yet proven in primary records</div>`}

        ${
          spouses.length
            ? `<div class="drawer-section-label"><span>Spouses</span></div>
               ${spouses
                 .map((sp) => {
                   const obj = state.peopleById[sp.id];
                   if (!obj) return "";
                   const spouseTree = hasMultipleTrees() ? trees.find((t) => t.rootPersonId === obj.id) : null;
                   const roleLbl = spouseTree ? `Spouse · ${spouseTree.label}` : "Spouse";
                   return relRow(obj, roleLbl, sp.info);
                 })
                 .join("")}`
            : ""
        }

        ${
          (p.otherMarriages || []).length
            ? p.otherMarriages
                .map(
                  (om) => `<div class="source-item"><strong>${esc(om.name)}</strong><div style="font-size:11.5px;color:var(--ink-muted);">${esc(om.detail)}</div></div>`
                )
                .join("")
            : ""
        }

        ${
          children.length
            ? `<div class="drawer-section-label"><span>Children in tree</span><span>${children.length}</span></div>
               ${children.map((c) => relRow(c, "Child")).join("")}`
            : ""
        }

        ${
          siblings.length
            ? `<div class="drawer-section-label"><span>Siblings in tree</span><span>${siblings.length}</span></div>
               ${siblings.map((s) => relRow(s, "Sibling")).join("")}`
            : ""
        }

        ${
          (p.siblingNotes || []).length
            ? `<div class="drawer-section-label"><span>Recorded Siblings (GRO / Census)</span><span>${p.siblingNotes.length}</span></div>
               ${p.siblingNotes
                 .map(
                   (sn) => `<div class="source-item" style="padding:8px 11px;"><strong>${esc(sn.name)}</strong><div style="font-size:11.5px;color:var(--ink-muted);">${esc(sn.detail)}</div></div>`
                 )
                 .join("")}`
            : ""
        }
      `;
    } else if (state.drawerTab === "sources") {
      const sources = p.sources || [];
      bodyHtml = `
        <div class="drawer-section-label"><span>Primary Archival Citations</span><span>${sources.length}</span></div>
        ${
          sources.length
            ? sources
                .map(
                  (s) => `
              <div class="source-item">
                <div>
                  <strong>${esc(s.title)}</strong>
                  <span class="confidence-pill" style="${s.status === "Candidate" ? "background:#F7ECD8;color:#7D561C;" : ""}">${esc(s.status || "Verified")}</span>
                </div>
                <div class="source-cite">${esc(s.citation)}</div>
                ${s.detail ? `<div style="font-size:12px;color:var(--ink-soft);margin-top:5px;">${esc(s.detail)}</div>` : ""}
              </div>
            `
                )
                .join("")
            : `<p class="drawer-bio">Added from family records.</p>`
        }
      `;
    } else if (state.drawerTab === "notes") {
      bodyHtml = `
        <div class="drawer-section-label"><span>Archival Research Notes</span></div>
        <p class="drawer-bio">${esc(p.researchNotes || "All core dates and links for this individual are backed by primary civil, census, or parish records in the Sources tab.")}</p>
        <div class="drawer-section-label"><span>Your Personal Family Notes</span></div>
        <div class="form-field">
          <textarea id="personal-note-input" rows="5" placeholder="Add family stories, memories, photos or extra details for ${esc(p.name)}…">${esc(p.userNote || "")}</textarea>
        </div>
        <button class="btn-dark-pill" id="save-personal-note">Save note</button>
        <span id="note-saved-msg" style="font-size:12px;color:#2E5A2B;margin-left:10px;opacity:0;transition:opacity 0.2s;">Saved locally ✓</span>
      `;
    }

    const relationLabel = getPersonRelation(p, lineageInfo?.tree?.id || state.activeTreeId);

    drawer.innerHTML = `
      <div class="drawer-header">
        <button class="drawer-close" id="drawer-close-btn" title="Close">✕</button>
        <div class="drawer-identity">
          <div class="monogram-badge" style="background:${bg};">${esc(initials(p.name))}</div>
          <div>
            <h2 class="drawer-name">${esc(p.name)}</h2>
            <div class="drawer-meta">
              ${esc([p.lifespan, relationLabel].filter(Boolean).join(" · "))}
            </div>
          </div>
        </div>
        <div class="drawer-actions">
          <button class="btn-dark-pill" id="btn-show-in-tree">${esc(showInTreeLabel)}</button>
          <button class="btn-light-pill" id="btn-request-research-person" title="Ask Nathan to research this ancestor">Request Research</button>
          <button class="btn-light-pill" id="btn-edit-person">Edit</button>
          <button class="btn-light-pill" id="btn-add-photo-person">+ Photo</button>
        </div>
      </div>
      <div class="drawer-tabs">
        <button class="drawer-tab ${state.drawerTab === "story" ? "active" : ""}" data-dtab="story">Story</button>
        <button class="drawer-tab ${state.drawerTab === "family" ? "active" : ""}" data-dtab="family">Family</button>
        <button class="drawer-tab ${state.drawerTab === "sources" ? "active" : ""}" data-dtab="sources">Sources (${(p.sources || []).length})</button>
        <button class="drawer-tab ${state.drawerTab === "notes" ? "active" : ""}" data-dtab="notes">Notes</button>
      </div>
      <div class="drawer-body">${bodyHtml}</div>
    `;

    drawer.querySelector("#drawer-close-btn")?.addEventListener("click", closePersonDrawer);
    drawer.querySelector("#btn-show-in-tree")?.addEventListener("click", () => openPerson(p.id, true));
    drawer.querySelector("#btn-request-research-person")?.addEventListener("click", () => {
      window.ResearchView?.openRequestModal({
        category: "person",
        targetType: "person",
        targetId: p.id,
        targetLabel: `${p.name}${p.lifespan ? ` (${p.lifespan})` : ""}`,
        familySide: getPersonSide(p),
      });
    });
    drawer.querySelector("#btn-rf-vote")?.addEventListener("click", () => {
      window.ResearchView?.voteFrontier(p.id);
    });
    drawer.querySelector("#btn-rf-clue")?.addEventListener("click", () => {
      window.ResearchView?.openClueModal("frontier", p.id, p.name);
    });
    drawer.querySelector("#btn-edit-person")?.addEventListener("click", () => openEditorModal("edit", p.id));
    drawer.querySelector("#btn-add-photo-person")?.addEventListener("click", () => openEditorModal("photo", p.id));

    drawer.querySelectorAll("[data-dtab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.drawerTab = btn.getAttribute("data-dtab");
        renderPersonDrawer();
      });
    });

    drawer.querySelector("#toggle-lineage-btn")?.addEventListener("click", () => {
      state.lineageOpen = !state.lineageOpen;
      renderPersonDrawer();
    });

    drawer.querySelectorAll("[data-open-person]").forEach((btn) => {
      btn.addEventListener("click", () => openPerson(btn.getAttribute("data-open-person")));
    });

    drawer.querySelectorAll("[data-open-art]").forEach((btn) => {
      btn.addEventListener("click", () => window.ArtifactsView?.openLightboxById(btn.getAttribute("data-open-art")));
    });

    drawer.querySelector("#save-personal-note")?.addEventListener("click", () => {
      const val = drawer.querySelector("#personal-note-input")?.value || "";
      const edits = loadEdits();
      edits.personOverrides = edits.personOverrides || {};
      edits.personOverrides[p.id] = { ...(edits.personOverrides[p.id] || {}), userNote: val };
      saveEdits(edits);
      state.peopleById[p.id].userNote = val;
      const msg = drawer.querySelector("#note-saved-msg");
      if (msg) {
        msg.style.opacity = "1";
        setTimeout(() => (msg.style.opacity = "0"), 1800);
      }
    });
  }

  // =========================================================================
  // Global Command-K Search
  // =========================================================================

  function openCmdK() {
    const modal = document.getElementById("cmdk-modal");
    const input = document.getElementById("cmdk-input");
    if (!modal || !input) return;
    modal.classList.add("open");
    input.value = "";
    state.cmdkIdx = 0;
    renderCmdKResults("");
    setTimeout(() => input.focus(), 20);
  }

  function closeCmdK() {
    document.getElementById("cmdk-modal")?.classList.remove("open");
  }

  function renderCmdKResults(query) {
    const box = document.getElementById("cmdk-results");
    if (!box || !state.data) return;
    const q = query.trim().toLowerCase();
    const items = [];

    if (!q) {
      // Include focal roots of all configured trees first, plus curated showcase highlights
      const trees = getTrees();
      const seen = new Set();
      const featuredIds = [
        ...trees.map((t) => t.rootPersonId),
        "p_nathan",
        "p_m_megan",
        "p_doreen_allison",
        "p_joyce_webb",
        "p_fergus_mears",
        "p_alfred_welburn_mears",
        "p_thomas_brooks",
        "p_matthew_brigham",
        "p_john_willis",
        "p_samuel_secker_mears",
        "p_samuel_secker_1721",
        "p_john_wenham_1732",
      ];
      // Also surface Megan's parents/grandparents if present
      const meganTree = trees.find((t) => t.id === "megan");
      if (meganTree && state.peopleById[meganTree.rootPersonId]) {
        const mp = state.peopleById[meganTree.rootPersonId];
        [mp.fatherId, mp.motherId].forEach((pid) => {
          if (!pid) return;
          featuredIds.splice(2, 0, pid);
          const pp = state.peopleById[pid];
          if (pp?.fatherId) featuredIds.splice(4, 0, pp.fatherId);
          if (pp?.motherId) featuredIds.splice(5, 0, pp.motherId);
        });
      }

      featuredIds.forEach((id) => {
        if (!id || seen.has(id)) return;
        const p = state.peopleById[id];
        if (!p) return;
        seen.add(id);
        items.push({
          kind: "Person",
          title: p.name,
          sub: `${p.lifespan || ""} · ${p.primaryPlace || getPersonRelation(p)}`,
          action: () => openPerson(p.id, true),
        });
      });

      (state.data.highlights || []).slice(0, 2).forEach((hl) => {
        items.push({
          kind: "Highlight",
          title: hl.title,
          sub: `${hl.year || ""}${hl.placeLabel ? ` · ${hl.placeLabel}` : ""}`,
          action: () => {
            switchView("highlights");
            setTimeout(() => window.HighlightsView?.focusHighlight(hl.id), 40);
          },
        });
      });

      (state.data.places || []).slice(0, 3).forEach((pl) => {
        items.push({
          kind: "Place",
          title: pl.name,
          sub: `${pl.county || pl.region || ""} · ${pl.era || ""}`,
          action: () => {
            switchView("places");
            setTimeout(() => window.PlacesView?.focusPlace(pl.id), 160);
          },
        });
      });
    } else {
      // Surface matching Curated Highlights prominently so topic searches ("shipwreck", "ww1", "jazz", "peace petition", "horn", "Ings Lane") jump straight in
      const hlMatches = [];
      (state.data.highlights || []).forEach((hl) => {
        const hay = `${hl.title} ${hl.kicker || ""} ${hl.year || ""} ${hl.theme || ""} ${hl.side || ""} ${hl.summary || ""} ${hl.callout || ""} ${hl.citation || ""} ${hl.placeLabel || ""} ${(hl.keywords || []).join(" ")}`.toLowerCase();
        if (hay.includes(q)) {
          hlMatches.push({
            kind: "Highlight",
            title: hl.title,
            sub: `${hl.year || ""}${hl.placeLabel ? ` · ${hl.placeLabel}` : ""}`,
            action: () => {
              switchView("highlights");
              setTimeout(() => window.HighlightsView?.focusHighlight(hl.id), 40);
            },
          });
        }
      });
      hlMatches.slice(0, 4).forEach((m) => items.push(m));

      const placeMatches = [];
      (state.data.places || []).forEach((pl) => {
        const nameLow = String(pl.name || "").toLowerCase();
        const hay = `${nameLow} ${pl.county || ""} ${pl.region || ""} ${pl.country || ""} ${pl.description || ""}`.toLowerCase();
        if (hay.includes(q)) {
          placeMatches.push({
            rank: nameLow.includes(q) ? 0 : 1,
            kind: "Place",
            title: pl.name,
            sub: `${pl.county || pl.region || pl.country || ""} · ${pl.era || ""}`,
            action: () => {
              switchView("places");
              setTimeout(() => window.PlacesView?.focusPlace(pl.id), 160);
            },
          });
        }
      });
      placeMatches.sort((a, b) => a.rank - b.rank);
      placeMatches.slice(0, 4).forEach((m) => items.push(m));

      const peopleMatches = [];
      (state.data.people || []).forEach((p) => {
        const rnsText = p.researchNextStep
          ? `${p.researchNextStep.headline || ""} ${p.researchNextStep.citation || ""} ${p.researchNextStep.badge || ""} ${p.researchNextStep.unlocks || ""}`
          : "";
        const nameLow = String(p.name || "").toLowerCase();
        const hay = `${nameLow} ${p.lifespan || ""} ${p.primaryPlace || ""} ${p.occupation || ""} ${p.likelyTrade || ""} ${(p.residences || []).join(" ")} ${p.bio || ""} ${p.relationToRoot || ""} ${p.relationToMegan || ""} ${p.branch || ""} ${p.side || ""} ${rnsText}`.toLowerCase();
        if (hay.includes(q)) {
          peopleMatches.push({
            rank: nameLow.includes(q) ? 0 : 1,
            kind: `Gen ${p.generation || "?"}`,
            title: p.name,
            sub: `${p.lifespan || ""} · ${p.primaryPlace || p.occupation || getPersonRelation(p)}`,
            action: () => openPerson(p.id, true),
          });
        }
      });
      peopleMatches.sort((a, b) => a.rank - b.rank);
      peopleMatches.slice(0, 8).forEach((m) => items.push(m));

      const artMatches = [];
      (state.data.artifacts || []).forEach((a) => {
        const hay = `${a.title} ${a.date || ""} ${a.place || ""} ${a.citation || ""} ${a.summary || ""}`.toLowerCase();
        if (hay.includes(q)) {
          artMatches.push({
            kind: a.recordType || "Record",
            title: a.title,
            sub: `${a.date || ""} · ${a.place || ""}`,
            action: () => window.ArtifactsView?.openLightboxById(a.id),
          });
        }
      });
      artMatches.slice(0, 4).forEach((m) => items.push(m));

      const reqMatches = [];
      (window.ResearchView?.getSearchableItems?.() || []).forEach((r) => {
        if (r.haystack.includes(q)) {
          reqMatches.push({
            kind: `Request · ${r.status}`,
            title: r.title,
            sub: r.sub,
            action: () => {
              switchView("research");
              setTimeout(() => window.ResearchView?.focusRequest(r.id), 40);
            },
          });
        }
      });
      reqMatches.slice(0, 4).forEach((m) => items.push(m));
    }

    state.cmdkItems = items.slice(0, 18);
    if (state.cmdkIdx >= state.cmdkItems.length) state.cmdkIdx = 0;

    if (!state.cmdkItems.length) {
      box.innerHTML = `<div style="padding:24px;text-align:center;color:var(--ink-muted);font-size:13px;">No matching ancestors, records, or parishes found for “${esc(query)}”.</div>`;
      return;
    }

    box.innerHTML = state.cmdkItems
      .map(
        (it, i) => `
        <button class="cmdk-item ${i === state.cmdkIdx ? "active" : ""}" data-cidx="${i}">
          <div style="min-width:0;padding-right:12px;">
            <div class="cmdk-item-title">${esc(it.title)}</div>
            <div class="cmdk-item-sub" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(it.sub)}</div>
          </div>
          <span class="cmdk-item-kind">${esc(it.kind)}</span>
        </button>
      `
      )
      .join("");

    box.querySelectorAll("[data-cidx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = state.cmdkItems[Number(btn.getAttribute("data-cidx"))];
        closeCmdK();
        item?.action();
      });
    });
  }

  // =========================================================================
  // Add / Edit Ancestor & Photo Upload Modal
  // =========================================================================

  function buildBranchOptionsHtml() {
    const trees = getTrees();
    const quadOrder = ["patPat", "patMat", "matPat", "matMat"];

    if (trees.length <= 1) {
      const branches = trees[0]?.branches || DEFAULT_NATHAN_BRANCHES;
      return quadOrder
        .filter((q) => branches[q])
        .map((q) => `<option value="${esc(branches[q].key)}|${esc(trees[0].id)}">${esc(branches[q].label)}</option>`)
        .join("");
    }

    return trees
      .map((t) => {
        const branches = t.branches || {};
        const opts = quadOrder
          .filter((q) => branches[q])
          .map(
            (q) =>
              `<option value="${esc(branches[q].key)}|${esc(t.id)}" ${t.id === state.activeTreeId && q === "patPat" ? "selected" : ""}>${esc(branches[q].label)}</option>`
          )
          .join("");
        return `<optgroup label="${esc(t.label)}${t.subtitle ? ` (${esc(t.subtitle)})` : ""}">${opts}</optgroup>`;
      })
      .join("");
  }

  function openEditorModal(mode = "add", personId = null) {
    const modal = document.getElementById("editor-modal");
    const box = document.getElementById("editor-box");
    if (!modal || !box) return;

    const p = personId ? state.peopleById[personId] : null;
    const peopleOptions = (state.data.people || [])
      .map((x) => `<option value="${x.id}" ${x.id === personId ? "selected" : ""}>${esc(x.name)} (${esc(x.lifespan || `Gen ${x.generation}`)})</option>`)
      .join("");

    if (mode === "edit" && p) {
      box.innerHTML = `
        <h2 class="editor-title">Edit ${esc(p.name)}</h2>
        <p class="editor-local-notice">Saved privately on this device only — to suggest an official archive update, use <strong>Request Research</strong>.</p>
        <form id="editor-form">
          <div class="form-grid">
            <div class="form-field full"><label>Full Name</label><input name="name" value="${esc(p.name)}" required /></div>
            <div class="form-field"><label>Lifespan</label><input name="lifespan" value="${esc(p.lifespan || "")}" placeholder="e.g. 1895–1976" /></div>
            <div class="form-field"><label>Primary Place</label><input name="primaryPlace" value="${esc(p.primaryPlace || "")}" /></div>
            <div class="form-field full"><label>Occupation</label><input name="occupation" value="${esc(p.occupation || "")}" /></div>
            <div class="form-field full"><label>Biography</label><textarea name="bio" rows="4">${esc(p.bio || "")}</textarea></div>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px;">
            <button type="button" class="btn-light-pill" id="editor-cancel">Cancel</button>
            <button type="submit" class="btn-dark-pill">Save on this device</button>
          </div>
        </form>
      `;
    } else if (mode === "photo") {
      box.innerHTML = `
        <h2 class="editor-title">Add Personal Photo (This Device)</h2>
        <p class="editor-local-notice">Stored locally in this browser only. Have a family photo you want added to the shared archive? <button type="button" class="rd-inline-link" id="open-req-from-editor">Tell Nathan via Research Request →</button></p>
        <form id="editor-form">
          <div class="form-field"><label>Title</label><input name="title" required placeholder="e.g. Family Wedding Day, 1965" /></div>
          <div class="form-grid">
            <div class="form-field"><label>Date / Year</label><input name="date" placeholder="e.g. 1965" /></div>
            <div class="form-field"><label>Place</label><input name="place" placeholder="e.g. Bridlington, Yorkshire" /></div>
          </div>
          <div class="form-field"><label>Linked Relative</label><select name="personId">${peopleOptions}</select></div>
          <div class="form-field"><label>Image File (stored locally in browser)</label><input type="file" name="file" accept="image/*" required /></div>
          <div class="form-field"><label>Caption / Story</label><textarea name="summary" rows="3" placeholder="Describe who is in the photograph or what the document shows…"></textarea></div>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px;">
            <button type="button" class="btn-light-pill" id="editor-cancel">Cancel</button>
            <button type="submit" class="btn-dark-pill">Save on this device</button>
          </div>
        </form>
      `;
    } else if (mode === "chooser") {
      box.innerHTML = `
        <div class="rd-modal-head">
          <div>
            <div class="rd-modal-eyebrow">Contribute or Take Notes</div>
            <h2 class="editor-title" style="margin:2px 0 0;">How would you like to add to the tree?</h2>
          </div>
          <button type="button" class="drawer-close" id="editor-cancel" style="position:static;" title="Close">✕</button>
        </div>

        <div class="add-chooser-grid">
          <button type="button" class="add-chooser-card primary" id="choose-research-request">
            <div class="add-chooser-badge">Shared · Goes to Nathan</div>
            <div class="add-chooser-title">Submit a Research Request or Clue</div>
            <p class="add-chooser-desc">Ask Nathan to investigate an ancestor, village, or family mystery — or share a clue/correction. Tracked live on the Research Desk.</p>
          </button>

          <button type="button" class="add-chooser-card" id="choose-local-person">
            <div class="add-chooser-badge local">Private · This Device Only</div>
            <div class="add-chooser-title">Add a Personal Draft Relative</div>
            <p class="add-chooser-desc">Try adding a draft relative locally in your own browser sandbox (never uploaded or sent to Nathan).</p>
          </button>

          <button type="button" class="add-chooser-card" id="choose-local-photo">
            <div class="add-chooser-badge local">Private · This Device Only</div>
            <div class="add-chooser-title">Attach a Local Photo Preview</div>
            <p class="add-chooser-desc">Preview a personal photo inside your own browser without publishing it online.</p>
          </button>
        </div>
      `;
    } else {
      box.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;flex-wrap:wrap;">
          <h2 class="editor-title" style="margin:0;">Personal Draft Relative</h2>
          <button type="button" class="btn-light-pill" id="switch-to-photo-mode">+ Local Photo instead</button>
        </div>
        <p class="editor-local-notice">Saved privately in this browser only (not sent to Nathan). Want Nathan to verify &amp; add someone? <button type="button" class="rd-inline-link" id="open-req-from-editor">Submit a Research Request →</button></p>
        <form id="editor-form">
          <div class="form-grid">
            <div class="form-field full"><label>Full Name</label><input name="name" required placeholder="e.g. Arthur Wilson" /></div>
            <div class="form-field"><label>Lifespan</label><input name="lifespan" placeholder="e.g. 1920–1998" /></div>
            <div class="form-field"><label>Primary Place</label><input name="primaryPlace" placeholder="e.g. Bridlington, Yorkshire" /></div>
            <div class="form-field"><label>Branch</label>
              <select name="branch">${buildBranchOptionsHtml()}</select>
            </div>
            <div class="form-field"><label>Generation</label><input name="generation" type="number" min="1" max="15" value="4" /></div>
            <div class="form-field full"><label>Link as Parent of (optional)</label>
              <select name="childId"><option value="">— Standalone relative —</option>${peopleOptions}</select>
            </div>
            <div class="form-field full"><label>Parent Role (if linking)</label>
              <select name="parentRole"><option value="fatherId">Father</option><option value="motherId">Mother</option></select>
            </div>
            <div class="form-field full"><label>Notes / Biography</label><textarea name="bio" rows="3" placeholder="Facts, dates, or stories…"></textarea></div>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px;">
            <button type="button" class="btn-light-pill" id="editor-cancel">Cancel</button>
            <button type="submit" class="btn-dark-pill">Save on this device</button>
          </div>
        </form>
      `;
    }

    modal.classList.add("open");
    box.querySelector("#editor-cancel")?.addEventListener("click", closeEditorModal);
    box.querySelector("#switch-to-photo-mode")?.addEventListener("click", () => openEditorModal("photo", state.selectedPersonId));
    box.querySelector("#choose-research-request")?.addEventListener("click", () => {
      closeEditorModal();
      window.ResearchView?.openRequestModal();
    });
    box.querySelector("#choose-local-person")?.addEventListener("click", () => openEditorModal("add", state.selectedPersonId));
    box.querySelector("#choose-local-photo")?.addEventListener("click", () => openEditorModal("photo", state.selectedPersonId));
    box.querySelector("#open-req-from-editor")?.addEventListener("click", () => {
      closeEditorModal();
      window.ResearchView?.openRequestModal({ category: mode === "photo" ? "clue_photo" : "person" });
    });

    box.querySelector("#editor-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const edits = loadEdits();

      if (mode === "edit" && p) {
        edits.personOverrides = edits.personOverrides || {};
        edits.personOverrides[p.id] = {
          ...(edits.personOverrides[p.id] || {}),
          name: fd.get("name"),
          lifespan: fd.get("lifespan"),
          primaryPlace: fd.get("primaryPlace"),
          occupation: fd.get("occupation"),
          bio: fd.get("bio"),
        };
        saveEdits(edits);
        closeEditorModal();
        refreshAllViews();
      } else if (mode === "photo") {
        const file = fd.get("file");
        if (!file || !file.size) return;
        const linkedPid = fd.get("personId");
        const linkedPerson = linkedPid ? state.peopleById[linkedPid] : null;
        const artSide = linkedPerson ? getPersonSide(linkedPerson) : state.activeTreeId || "nathan";
        const reader = new FileReader();
        reader.onload = () => {
          edits.addedArtifacts = edits.addedArtifacts || [];
          const newArt = {
            id: `art_user_${Date.now()}`,
            title: fd.get("title"),
            date: fd.get("date") || "Family Archive",
            recordType: "Family Photograph",
            category: "place",
            side: artSide,
            place: fd.get("place") || "",
            image: reader.result,
            summary: fd.get("summary") || "Uploaded to the personal Family Archive.",
            citation: "Personal Family Collection (added locally)",
            personIds: linkedPid ? [linkedPid] : [],
            topics: [{ label: "Family Photo", detail: "Uploaded directly into this interactive archive." }],
          };
          edits.addedArtifacts.push(newArt);
          saveEdits(edits);
          closeEditorModal();
          refreshAllViews();
          window.ArtifactsView?.openLightboxById(newArt.id);
        };
        reader.readAsDataURL(file);
      } else {
        const newId = `p_user_${Date.now()}`;
        const branchRaw = String(fd.get("branch") || "wilson|nathan");
        const [branchKey, branchSide] = branchRaw.split("|");
        const childId = fd.get("childId");
        const childObj = childId ? state.peopleById[childId] : null;
        const personSide = childObj ? getPersonSide(childObj) : branchSide || state.activeTreeId || "nathan";

        const newPerson = {
          id: newId,
          name: fd.get("name"),
          lifespan: fd.get("lifespan"),
          primaryPlace: fd.get("primaryPlace"),
          branch: branchKey,
          side: personSide,
          generation: Number(fd.get("generation")) || 4,
          bio: fd.get("bio"),
          relationToRoot: "Family Member (User Added)",
          events: [],
          sources: [{ title: "Personal Family Addition", status: "Family Memory", citation: "Added locally via Family Tree app" }],
        };
        edits.addedPeople = edits.addedPeople || [];
        edits.addedPeople.push(newPerson);

        const role = fd.get("parentRole");
        if (childId && role) {
          edits.personOverrides = edits.personOverrides || {};
          edits.personOverrides[childId] = { ...(edits.personOverrides[childId] || {}), [role]: newId };
        }
        saveEdits(edits);
        closeEditorModal();
        refreshAllViews();
        openPerson(newId, true);
      }
    });
  }

  function closeEditorModal() {
    document.getElementById("editor-modal")?.classList.remove("open");
  }

  // =========================================================================
  // GEDCOM 5.5.1 & JSON Export
  // =========================================================================

  function buildGedcom() {
    const multi = hasMultipleTrees();
    const archiveName = state.data?.meta?.title || (multi ? "Wilson & Garfield Family Tree Archive" : "Wilson & Thomas Family Tree Archive");
    const lines = [
      "0 HEAD",
      "1 SOUR FAMILY_TREE_ARCHIVE",
      `2 NAME ${archiveName}`,
      "1 GEDC",
      "2 VERS 5.5.1",
      "2 FORM LINEAGE-LINKED",
      "1 CHAR UTF-8",
    ];

    const idNum = {};
    state.data.people.forEach((p, i) => (idNum[p.id] = `I${i + 1}`));

    const famKeyToId = {};
    const fams = [];
    function getFam(fId, mId) {
      const key = `${fId || ""}|${mId || ""}`;
      if (!famKeyToId[key]) {
        const fid = `F${fams.length + 1}`;
        famKeyToId[key] = fid;
        fams.push({ id: fid, husb: fId, wife: mId, children: [] });
      }
      return famKeyToId[key];
    }

    state.data.people.forEach((p) => {
      if (p.fatherId || p.motherId) {
        const fid = getFam(p.fatherId, p.motherId);
        const fam = fams.find((x) => x.id === fid);
        if (fam) fam.children.push(p.id);
      }
    });

    // Also include explicit marriages without recorded children yet (e.g., Nathan & Megan)
    state.data.people.forEach((p) => {
      (p.marriages || []).forEach((m) => {
        if (!m.spouseId || !state.peopleById[m.spouseId]) return;
        const sp = state.peopleById[m.spouseId];
        const husb = p.sex === "F" && sp.sex !== "F" ? sp.id : p.id;
        const wife = husb === p.id ? sp.id : p.id;
        const key1 = `${husb}|${wife}`;
        const key2 = `${wife}|${husb}`;
        if (!famKeyToId[key1] && !famKeyToId[key2]) {
          getFam(husb, wife);
        }
      });
    });

    state.data.people.forEach((p) => {
      const parts = p.name.trim().split(/\s+/);
      const surname = parts.pop() || "";
      const given = parts.join(" ");
      lines.push(`0 @${idNum[p.id]}@ INDI`);
      lines.push(`1 NAME ${given} /${surname}/`);
      if (p.sex) lines.push(`1 SEX ${p.sex}`);
      if (p.occupation) lines.push(`1 OCCU ${p.occupation}`);
      (p.events || []).forEach((ev) => {
        const t = (ev.type || "").toLowerCase();
        const tag = t.includes("birth") ? "BIRT" : t.includes("bap") ? "CHR" : t.includes("death") ? "DEAT" : t.includes("bur") ? "BURI" : null;
        if (tag) {
          lines.push(`1 ${tag}`);
          if (ev.date) lines.push(`2 DATE ${ev.date.toUpperCase()}`);
          if (ev.place) lines.push(`2 PLAC ${ev.place}`);
        }
      });
      if (p.fatherId || p.motherId) {
        const fid = famKeyToId[`${p.fatherId || ""}|${p.motherId || ""}`];
        if (fid) lines.push(`1 FAMC @${fid}@`);
      }
      fams.forEach((f) => {
        if (f.husb === p.id || f.wife === p.id) lines.push(`1 FAMS @${f.id}@`);
      });
      if (p.bio) lines.push(`1 NOTE ${p.bio.replace(/\r?\n/g, " ")}`);
    });

    fams.forEach((f) => {
      lines.push(`0 @${f.id}@ FAM`);
      if (f.husb && idNum[f.husb]) lines.push(`1 HUSB @${idNum[f.husb]}@`);
      if (f.wife && idNum[f.wife]) lines.push(`1 WIFE @${idNum[f.wife]}@`);
      f.children.forEach((cid) => {
        if (idNum[cid]) lines.push(`1 CHIL @${idNum[cid]}@`);
      });
    });

    lines.push("0 TRLR");
    return lines.join("\n") + "\n";
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // =========================================================================
  // Bind Global Chrome & Keyboard Shortcuts
  // =========================================================================

  function bindGlobal() {
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.getAttribute("data-view")));
    });

    document.getElementById("tree-mode-toggle")?.addEventListener("click", toggleTreeMode);

    const brandBtn = document.getElementById("brand-pill");
    const brandMenu = document.getElementById("brand-menu");
    brandBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = brandMenu.classList.toggle("open");
      brandBtn.setAttribute("aria-expanded", open ? "true" : "false");
    });

    document.addEventListener("click", () => brandMenu?.classList.remove("open"));

    brandMenu?.querySelectorAll("[data-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.getAttribute("data-action");
        brandMenu.classList.remove("open");
        const baseName = hasMultipleTrees() ? "wilson-garfield-family" : "wilson-thomas-family";
        if (act === "focus-root") openPerson(getActiveTree().rootPersonId, true);
        if (act === "fit-tree") {
          switchView("tree");
          if (state.treeMode !== "fan") toggleTreeMode();
          window.FanChart?.fitToScreen();
        }
        if (act === "open-research") {
          switchView("research");
        }
        if (act === "export-gedcom") downloadFile(`${baseName}.ged`, buildGedcom(), "text/plain;charset=utf-8");
        if (act === "export-json") downloadFile(`${baseName}.json`, JSON.stringify(state.data, null, 2), "application/json");
        if (act === "reset-edits") {
          if (confirm("Reset any local edits and photos you added in this browser? The core verified archive stays intact.")) {
            localStorage.removeItem(STORAGE_KEY);
            refreshAllViews();
          }
        }
      });
    });

    document.getElementById("open-search-btn")?.addEventListener("click", openCmdK);
    document.getElementById("open-add-btn")?.addEventListener("click", () => openEditorModal("chooser"));

    const cmdkModal = document.getElementById("cmdk-modal");
    const cmdkInput = document.getElementById("cmdk-input");
    cmdkModal?.addEventListener("click", (e) => {
      if (e.target === cmdkModal) closeCmdK();
    });
    cmdkInput?.addEventListener("input", () => {
      state.cmdkIdx = 0;
      renderCmdKResults(cmdkInput.value);
    });
    cmdkInput?.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        state.cmdkIdx = Math.min(state.cmdkItems.length - 1, state.cmdkIdx + 1);
        renderCmdKResults(cmdkInput.value);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        state.cmdkIdx = Math.max(0, state.cmdkIdx - 1);
        renderCmdKResults(cmdkInput.value);
      } else if (e.key === "Enter") {
        e.preventDefault();
        const item = state.cmdkItems[state.cmdkIdx];
        if (item) {
          closeCmdK();
          item.action();
        }
      }
    });

    const edModal = document.getElementById("editor-modal");
    edModal?.addEventListener("click", (e) => {
      if (e.target === edModal) closeEditorModal();
    });

    window.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (cmdkModal.classList.contains("open")) closeCmdK();
        else openCmdK();
      } else if (e.key === "Escape") {
        if (cmdkModal.classList.contains("open")) closeCmdK();
        else if (document.getElementById("research-modal")?.classList.contains("open")) window.ResearchView?.closeModal();
        else if (edModal.classList.contains("open")) closeEditorModal();
        else if (document.getElementById("person-drawer")?.classList.contains("open") && !document.getElementById("artifact-lightbox")?.classList.contains("open")) {
          closePersonDrawer();
        } else if (document.getElementById("place-drawer")?.classList.contains("open") && !document.getElementById("artifact-lightbox")?.classList.contains("open")) {
          document.getElementById("place-drawer")?.classList.remove("open");
        }
      } else if (e.key === "0" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
        if (state.activeView === "tree" && state.treeMode === "fan") {
          window.FanChart?.fitToScreen();
        }
      }
    });
  }

  function start() {
    if (!window.FAMILY_DATA) {
      console.error("window.FAMILY_DATA not loaded!");
      return;
    }
    state.baseData = window.FAMILY_DATA;
    mergeData();
    bindGlobal();

    const activeTree = getActiveTree();
    window.FanChart?.init(state.data, state.peopleById, (pid) => openPerson(pid), activeTree);
    window.ArtifactsView?.init(state.data, state.peopleById, (pid) => openPerson(pid, true));
    window.TimelineView?.init(
      state.data,
      state.peopleById,
      (pid) => openPerson(pid),
      (aid) => window.ArtifactsView?.openLightboxById(aid)
    );
    window.PlacesView?.init(
      state.data,
      state.peopleById,
      (pid) => openPerson(pid),
      (aid) => window.ArtifactsView?.openLightboxById(aid)
    );
    window.HighlightsView?.init(
      state.data,
      state.peopleById,
      state.artifactsById,
      state.placesById,
      {
        openPerson: (pid) => openPerson(pid),
        openArtifact: (aid) => window.ArtifactsView?.openLightboxById(aid),
        focusPlace: (plid) => {
          switchView("places");
          setTimeout(() => window.PlacesView?.focusPlace(plid), 160);
        },
      }
    );
    window.SummaryView?.init(
      state.data,
      state.peopleById,
      (pid) => openPerson(pid),
      (aid) => window.ArtifactsView?.openLightboxById(aid)
    );
    window.ResearchView?.init(
      state.data,
      state.peopleById,
      state.artifactsById,
      state.placesById,
      {
        openPerson: (pid, focus) => openPerson(pid, Boolean(focus)),
        openArtifact: (aid) => window.ArtifactsView?.openLightboxById(aid),
        focusPlace: (plid) => {
          switchView("places");
          setTimeout(() => window.PlacesView?.focusPlace(plid), 160);
        },
        focusHighlight: (hlid) => {
          switchView("highlights");
          setTimeout(() => window.HighlightsView?.focusHighlight(hlid), 50);
        },
        switchView: (v) => switchView(v),
        getBranchColor: (p) => getBranchColorHex(p),
        onDataUpdated: () => {
          if (state.selectedPersonId && state.peopleById[state.selectedPersonId]) {
            renderPersonDrawer();
          }
        },
      }
    );

    renderPedigreeList();
    updateArchiveBranding();
    handleHashRoute();
    window.addEventListener("hashchange", handleHashRoute);
  }

  function handleHashRoute() {
    const raw = (window.location.hash || "").replace(/^#/, "").trim();
    if (!raw) return;
    closeCmdK();
    closeEditorModal();
    if (raw === "request") {
      switchView("research");
      setTimeout(() => window.ResearchView?.openRequestModal(), 40);
      return;
    }
    window.ResearchView?.closeModal();
    if (raw === "research") {
      switchView("research");
      window.ResearchView?.setSubView("requests");
      return;
    }
    if (raw.startsWith("research=")) {
      const reqId = decodeURIComponent(raw.slice("research=".length));
      switchView("research");
      setTimeout(() => window.ResearchView?.focusRequest(reqId), 80);
      return;
    }
    if (raw === "frontiers") {
      switchView("research");
      window.ResearchView?.setSubView("frontiers");
      return;
    }
    if (raw.startsWith("frontiers=")) {
      const pid = decodeURIComponent(raw.slice("frontiers=".length));
      switchView("research");
      setTimeout(() => window.ResearchView?.focusFrontier(pid), 80);
    }
  }

  document.addEventListener("DOMContentLoaded", start);

  return {
    openPerson,
    switchView,
    switchTree,
    getActiveTree,
    openArtifact: (id) => window.ArtifactsView?.openLightboxById(id),
  };
})();
