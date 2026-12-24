/**
 * Interactive Multi-Generation Radial Fan Chart (SVG)
 * Faithful to warm-archival editorial aesthetic:
 * - Semi-circular (216° archival fan) centered on active focal person at bottom center
 * - Dynamic dual-tree support driven by `data.trees` (falling back to single `data.rootPersonId`)
 * - Maps the 4 grandparent quadrants (ahn 4, 5, 6, 7) dynamically to the 4 warm archival palettes:
 *   patPat = warm tan (#DFCBB2), patMat = sage green (#C5D8C1),
 *   matPat = slate blue (#C0D0DE), matMat = dusty rose (#E1C2C6)
 * - Dynamically updates #tree-legend and #gen-count-pill on every tree switch
 * - Hover highlights entire lineage path to focal person + dark tooltip pill
 * - Drag-to-pan, mousewheel zoom, +/- zoom controls, and smooth focus-on-ancestor
 */

window.FanChart = (function () {
  const SVG_NS = "http://www.w3.org/2000/svg";

  // 4 canonical archival quadrant palettes (HSL base tuned for warm paper elegance)
  const QUADRANT_COLORS = {
    root:   { h: 35,  s: 16, l: 92 },
    patPat: { h: 33,  s: 36, l: 78 }, // Warm tan / sand (#DFCBB2) — Paternal Grandfather
    patMat: { h: 112, s: 23, l: 80 }, // Soft sage green (#C5D8C1) — Paternal Grandmother
    matPat: { h: 207, s: 28, l: 80 }, // Slate blue-grey (#C0D0DE) — Maternal Grandfather
    matMat: { h: 351, s: 31, l: 82 }, // Dusty rose (#E1C2C6)      — Maternal Grandmother
  };

  const QUADRANT_HEX = {
    root: "#EFE9DC",
    patPat: "#DFCBB2",
    patMat: "#C5D8C1",
    matPat: "#C0D0DE",
    matMat: "#E1C2C6",
  };

  const QUADRANT_ORDER = ["patPat", "patMat", "matPat", "matMat"];
  const QUADRANT_AHN = { patPat: 4, patMat: 5, matPat: 6, matMat: 7 };

  const DEFAULT_BRANCHES = {
    patPat: { key: "wilson",  label: "Wilson, Brigham & Brooks", sub: "Bridlington, Nunburnholme & Filey" },
    patMat: { key: "allison", label: "Allison & Woodhead",       sub: "Flixton, Reighton, Driffield & Hunmanby" },
    matPat: { key: "thomas",  label: "Thomas, Mears & Dawson",   sub: "Hull, North Sea & Norfolk" },
    matMat: { key: "webb",    label: "Webb & Turner",            sub: "Bridlington & Driffield" },
  };

  let state = {
    data: null,
    peopleById: {},
    activeTree: null,
    slots: [],       // Array of { ahn, gen, idxInGen, person, quadrant, branch, a0, a1, r0, r1 }
    personSlotCounts: {},
    selectedId: null,
    selectedAhn: null,
    hoveredId: null,
    hoveredAhn: null,
    filterQuadrant: null,
    maxGen: 1,
    zoom: 1,
    panX: 0,
    panY: 0,
    isDragging: false,
    dragMoved: false,
    dragStartX: 0,
    dragStartY: 0,
    panStartX: 0,
    panStartY: 0,
    suppressClickUntil: 0,
    touchMode: null,
    touchStartX: 0,
    touchStartY: 0,
    touchPanStartX: 0,
    touchPanStartY: 0,
    touchMoved: false,
    touchWasPinch: false,
    pinchStartDist: 1,
    pinchStartZoom: 1,
    pinchStartPanX: 0,
    pinchStartPanY: 0,
    pinchStartMidX: 0,
    pinchStartMidY: 0,
    onSelect: null,
    cx: 0,
    cy: 0,
    baseRadius: 56,
    bound: false,
  };

  function esc(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function el(tag, attrs = {}, parent = null) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  function resolveActiveTree(data, treeOverride) {
    if (treeOverride) return treeOverride;
    if (Array.isArray(data?.trees) && data.trees.length > 0) {
      return data.trees[0];
    }
    return {
      id: "nathan",
      label: "Nathan's Tree",
      subtitle: "Wilson & Thomas",
      rootPersonId: data?.rootPersonId || "p_nathan",
      branches: DEFAULT_BRANCHES,
    };
  }

  // Build Ahnentafel tree slots starting from rootId (1 = focal, 2 = father, 3 = mother, 2n = father, 2n+1 = mother)
  function buildSlots(peopleById, rootId, activeTree) {
    const slots = [];
    if (!rootId || !peopleById[rootId]) return { slots, maxGen: 1 };

    const bCfg = activeTree?.branches || {};
    const keyFor = (quad) => bCfg[quad]?.key || quad;

    // Supports pedigree collapse (DAG where shared ancestors appear in multiple Ahnentafel slots)
    // while guarding against any accidental cycle in user-edited trees via per-path ancestor sets.
    const MAX_GEN_GUARD = 18;
    const queue = [{ ahn: 1, gen: 1, id: rootId, quadrant: "root", branch: "root", pathSet: new Set([rootId]) }];
    let maxGen = 1;

    while (queue.length) {
      const cur = queue.shift();
      const person = peopleById[cur.id];
      if (!person || cur.gen > MAX_GEN_GUARD) continue;
      if (cur.gen > maxGen) maxGen = cur.gen;

      const idxInGen = cur.ahn - Math.pow(2, cur.gen - 1);
      let quadrant = cur.quadrant;
      let branch = cur.branch;

      if (cur.gen === 2) {
        quadrant = cur.ahn === 2 ? "patPat" : "matPat";
        branch = keyFor(quadrant);
      } else if (cur.gen === 3) {
        if (cur.ahn === 4) quadrant = "patPat";
        else if (cur.ahn === 5) quadrant = "patMat";
        else if (cur.ahn === 6) quadrant = "matPat";
        else if (cur.ahn === 7) quadrant = "matMat";
        branch = keyFor(quadrant);
      }

      slots.push({
        ahn: cur.ahn,
        gen: cur.gen,
        idxInGen,
        person,
        quadrant,
        branch,
      });

      if (person.fatherId && peopleById[person.fatherId] && !cur.pathSet.has(person.fatherId)) {
        const nextSet = new Set(cur.pathSet);
        nextSet.add(person.fatherId);
        queue.push({ ahn: cur.ahn * 2, gen: cur.gen + 1, id: person.fatherId, quadrant, branch, pathSet: nextSet });
      }
      if (person.motherId && peopleById[person.motherId] && !cur.pathSet.has(person.motherId)) {
        const nextSet = new Set(cur.pathSet);
        nextSet.add(person.motherId);
        queue.push({ ahn: cur.ahn * 2 + 1, gen: cur.gen + 1, id: person.motherId, quadrant, branch, pathSet: nextSet });
      }
    }
    return { slots, maxGen };
  }

  // Compute ring radii: wider inner rings + comfortable outer rings so all 14 generations fit labels cleanly
  function ringRadii(gen) {
    const widths = [0, 56, 62, 66, 66, 60, 56, 52, 46, 42, 38, 36, 36, 34, 34, 30];
    let r0 = 0;
    for (let g = 1; g < gen; g++) {
      r0 += widths[g] || 30;
    }
    const r1 = r0 + (widths[gen] || 30);
    return [r0, r1];
  }

  function wedgeColor(quadrant, gen, idxInGen) {
    const base = QUADRANT_COLORS[quadrant] || QUADRANT_COLORS.patPat;
    // Gentle lightness progression & subtle alternating tint per cell for archival richness
    const lShift = Math.min(11, Math.max(0, (gen - 3) * 1.15));
    const alt = idxInGen % 2 === 0 ? 0 : -2.2;
    const sShift = Math.max(-8, -(gen - 3) * 0.7);
    return `hsl(${base.h}, ${Math.max(12, base.s + sShift)}%, ${Math.min(93, base.l + lShift + alt)}%)`;
  }

  // Convert polar angle (0° = straight up, -108° = far left, +108° = far right) to SVG coords
  function polar(cx, cy, r, deg) {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
  }

  function arcPath(cx, cy, r0, r1, a0, a1) {
    const [x0, y0] = polar(cx, cy, r1, a0);
    const [x1, y1] = polar(cx, cy, r1, a1);
    const [x2, y2] = polar(cx, cy, r0, a1);
    const [x3, y3] = polar(cx, cy, r0, a0);
    const large = a1 - a0 > 180 ? 1 : 0;
    return [
      `M ${x0.toFixed(2)} ${y0.toFixed(2)}`,
      `A ${r1} ${r1} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`,
      `L ${x2.toFixed(2)} ${y2.toFixed(2)}`,
      `A ${r0} ${r0} 0 ${large} 0 ${x3.toFixed(2)} ${y3.toFixed(2)}`,
      "Z",
    ].join(" ");
  }

  // Trace all Ahnentafel descendants down to root (ahn -> floor(ahn/2) -> ... -> 1)
  function getPathAhns(ahn) {
    const set = new Set();
    let cur = ahn;
    while (cur >= 1) {
      set.add(cur);
      cur = Math.floor(cur / 2);
    }
    return set;
  }

  function renderLegend() {
    const legendEl = document.getElementById("tree-legend");
    if (!legendEl || !state.activeTree) return;

    const branches = state.activeTree.branches || {};
    const slotByAhn = {};
    state.slots.forEach((s) => (slotByAhn[s.ahn] = s));

    const rowsHtml = QUADRANT_ORDER.map((quad) => {
      const cfg = branches[quad];
      const gpSlot = slotByAhn[QUADRANT_AHN[quad]];
      if (!cfg && !gpSlot) return "";

      const label = cfg?.label || gpSlot?.person?.name || quad;
      const sub = cfg?.sub || gpSlot?.person?.primaryPlace || "";
      const bKey = cfg?.key || quad;
      const dimmed = state.filterQuadrant && state.filterQuadrant !== quad;

      return `
        <div class="legend-row" data-quadrant="${quad}" data-branch="${esc(bKey)}" style="opacity:${dimmed ? "0.42" : "1"}">
          <span class="legend-dot" style="background: var(--quad-${quad})"></span>
          <span><strong>${esc(label)}</strong>${sub ? ` · ${esc(sub)}` : ""}</span>
        </div>
      `;
    })
      .filter(Boolean)
      .join("");

    legendEl.innerHTML = rowsHtml;

    legendEl.querySelectorAll(".legend-row").forEach((row) => {
      const q = row.getAttribute("data-quadrant");
      row.addEventListener("click", () => {
        state.filterQuadrant = state.filterQuadrant === q ? null : q;
        legendEl.querySelectorAll(".legend-row").forEach((r) => {
          r.style.opacity = state.filterQuadrant && r.getAttribute("data-quadrant") !== state.filterQuadrant ? "0.42" : "1";
        });
        updateHighlights();
      });
    });
  }

  function render() {
    const svg = document.getElementById("fan-svg");
    if (!svg || !state.data) return;
    svg.innerHTML = "";

    const rect = svg.getBoundingClientRect();
    const w = rect.width || window.innerWidth;
    const h = rect.height || window.innerHeight;
    state.cx = w / 2;
    state.cy = h * 0.72;

    const tree = resolveActiveTree(state.data, state.activeTree);
    state.activeTree = tree;
    const rootId = tree.rootPersonId || state.data.rootPersonId;

    const { slots, maxGen } = buildSlots(state.peopleById, rootId, tree);
    state.slots = slots;
    state.maxGen = maxGen;
    const slotCounts = {};
    slots.forEach((s) => {
      slotCounts[s.person.id] = (slotCounts[s.person.id] || 0) + 1;
    });
    state.personSlotCounts = slotCounts;

    const genPill = document.getElementById("gen-count-pill");
    if (genPill) {
      genPill.innerHTML = `<strong>${maxGen}</strong> ${maxGen === 1 ? "generation" : "generations"}`;
    }
    renderLegend();

    const gViewport = el("g", { id: "fan-viewport" }, svg);
    applyTransform(gViewport);

    // Subtle archival concentric guide arcs behind the fan
    const guides = el("g", { class: "fan-guides", opacity: "0.35" }, gViewport);
    const totalSpan = 216; // -108° to +108°
    const startDeg = -totalSpan / 2;

    for (let g = 2; g <= maxGen; g++) {
      const [, r1] = ringRadii(g);
      const [gx0, gy0] = polar(state.cx, state.cy, r1, startDeg);
      const [gx1, gy1] = polar(state.cx, state.cy, r1, startDeg + totalSpan);
      el("path", {
        d: `M ${gx0} ${gy0} A ${r1} ${r1} 0 1 1 ${gx1} ${gy1}`,
        fill: "none",
        stroke: "rgba(28,26,23,0.06)",
        "stroke-width": g % 3 === 0 ? "0.9" : "0.5",
        "stroke-dasharray": g % 3 === 0 ? "none" : "2 4",
      }, guides);
    }

    const wedgesGroup = el("g", { id: "fan-wedges" }, gViewport);
    const slotMap = {};
    slots.forEach((s) => (slotMap[s.ahn] = s));

    // Recursive angular layout: keeps 4 grandparent quadrants balanced while giving deeper subtrees
    // (Gen 11–14 East Dereham, Gen 12 East Meon) generous breathing room so zero outer wedges compress unlabeled
    const weightCache = {};
    function subtreeWeight(ahn) {
      if (weightCache[ahn] !== undefined) return weightCache[ahn];
      const s = slotMap[ahn];
      if (!s) return 0;
      const leftW = subtreeWeight(ahn * 2);
      const rightW = subtreeWeight(ahn * 2 + 1);
      const wVal = Math.max(1, leftW + rightW);
      weightCache[ahn] = wVal;
      return wVal;
    }

    const depthCache = {};
    function maxDepth(ahn) {
      if (depthCache[ahn] !== undefined) return depthCache[ahn];
      const s = slotMap[ahn];
      if (!s) return 0;
      const dVal = 1 + Math.max(maxDepth(ahn * 2), maxDepth(ahn * 2 + 1));
      depthCache[ahn] = dVal;
      return dVal;
    }

    function assignAngles(ahn, a0, a1) {
      const s = slotMap[ahn];
      if (!s) return;
      s.a0 = a0;
      s.a1 = a1;
      const [r0, r1] = ringRadii(s.gen);
      s.r0 = r0;
      s.r1 = r1;

      const hasF = !!slotMap[ahn * 2];
      const hasM = !!slotMap[ahn * 2 + 1];
      if (!hasF && !hasM) return;

      if (hasF && hasM) {
        let splitRatio = 0.5;
        if (s.gen >= 3) {
          const wF = subtreeWeight(ahn * 2) * Math.pow(1.25, Math.max(0, maxDepth(ahn * 2) - 3));
          const wM = subtreeWeight(ahn * 2 + 1) * Math.pow(1.25, Math.max(0, maxDepth(ahn * 2 + 1) - 3));
          const raw = wF / (wF + wM);
          if (s.gen === 3) {
            splitRatio = 0.5 * 0.45 + raw * 0.55;
            splitRatio = Math.max(0.32, Math.min(0.68, splitRatio));
          } else {
            splitRatio = 0.5 * 0.20 + raw * 0.80;
            splitRatio = Math.max(0.20, Math.min(0.80, splitRatio));
          }
        }
        const mid = a0 + (a1 - a0) * splitRatio;
        assignAngles(ahn * 2, a0, mid);
        assignAngles(ahn * 2 + 1, mid, a1);
      } else {
        // Single-parent node: expand sole parent's arc progressively in outer rings
        const share = s.gen < 3 ? 0.5 : s.gen >= 8 ? 1.0 : s.gen >= 5 ? 0.82 : 0.58;
        if (hasF) {
          assignAngles(ahn * 2, a0, a0 + (a1 - a0) * share);
        } else {
          assignAngles(ahn * 2 + 1, a1 - (a1 - a0) * share, a1);
        }
      }
    }

    assignAngles(1, startDeg, startDeg + totalSpan);

    // Draw outer rings (gen >= 2)
    for (const s of slots) {
      if (s.gen === 1) continue;
      const g = el("g", {
        class: "fan-wedge",
        "data-id": s.person.id,
        "data-ahn": s.ahn,
        "data-quadrant": s.quadrant,
        "data-branch": s.branch,
      }, wedgesGroup);

      const d = arcPath(state.cx, state.cy, s.r0, s.r1, s.a0, s.a1);
      el("path", {
        d,
        fill: wedgeColor(s.quadrant, s.gen, s.idxInGen),
      }, g);

      const spanDeg = s.a1 - s.a0;
      const midDeg = (s.a0 + s.a1) / 2;
      const rMid = (s.r0 + s.r1) / 2;
      const arcLen = (spanDeg * Math.PI / 180) * rMid;
      const radialThick = s.r1 - s.r0;

      const useRadial = (s.gen >= 5 && arcLen < radialThick * 1.55) || (s.gen >= 4 && spanDeg < 12.5);
      const layout = fitWedgeText(s.person, arcLen, radialThick, s.gen, useRadial);
      if (layout) {
        const [tx, ty] = polar(state.cx, state.cy, rMid, midDeg);
        let rot = midDeg;
        if (useRadial) {
          rot = midDeg < 0 ? midDeg + 90 : midDeg - 90;
        }

        if (!useRadial && layout.lines.length >= 2) {
          const offsets = layout.lines.length === 3 ? [11, 0, -11] : [6.5, -6.5];
          layout.lines.forEach((ln, idx) => {
            const [lx, ly] = polar(state.cx, state.cy, rMid + offsets[idx], midDeg);
            const isSub = ln.sub;
            const tn = el("text", {
              x: lx.toFixed(1), y: ly.toFixed(1),
              class: isSub ? "fan-label-sub" : "fan-label",
              "font-size": isSub ? Math.max(7.2, layout.fontSize - 1.8) : layout.fontSize,
              transform: `rotate(${rot.toFixed(1)} ${lx.toFixed(1)} ${ly.toFixed(1)})`,
            }, g);
            tn.textContent = ln.text;
          });
        } else {
          const t = el("text", {
            x: tx.toFixed(1), y: ty.toFixed(1),
            class: "fan-label",
            "font-size": layout.fontSize,
            transform: `rotate(${rot.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)})`,
          }, g);
          t.textContent = layout.lines[0].text;
        }
      }

      g.addEventListener("mouseenter", (e) => handleHover(s, e));
      g.addEventListener("mousemove", (e) => moveTooltip(e));
      g.addEventListener("mouseleave", () => clearHover());
      g.addEventListener("click", (e) => {
        e.stopPropagation();
        if (Date.now() < state.suppressClickUntil) return;
        clearHover();
        state.selectedAhn = s.ahn;
        if (state.onSelect) state.onSelect(s.person.id);
      });
    }

    // Center focal medallion (dynamically renders Nathan Wilson or Megan Wilson / active focal root)
    const rootSlot = slotMap[1];
    if (rootSlot) {
      const rg = el("g", {
        class: "fan-wedge fan-root",
        "data-id": rootSlot.person.id,
        "data-ahn": "1",
        "data-quadrant": "root",
      }, wedgesGroup);

      el("circle", {
        cx: state.cx, cy: state.cy, r: 52,
        fill: "#FFFFFF",
        stroke: "#D8D0C3",
        "stroke-width": 1.6,
      }, rg);

      el("rect", {
        x: state.cx - 19, y: state.cy - 28, width: 38, height: 40, rx: 8,
        fill: "#EFE9DC",
        stroke: "rgba(28,26,23,0.12)",
        "stroke-width": 1,
      }, rg);

      const initialsNode = el("text", {
        x: state.cx, y: state.cy - 8,
        class: "fan-label",
        "font-size": 15,
        "font-weight": 600,
      }, rg);
      initialsNode.textContent = getInitials(rootSlot.person.name);

      const shortLbl = rootSlot.person.shortName || compactShortName(rootSlot.person.name);
      const nameLbl = el("text", {
        x: state.cx, y: state.cy + 24,
        class: "fan-label",
        "font-size": shortLbl.length > 15 ? 9.2 : 10.5,
        "font-weight": 600,
      }, rg);
      nameLbl.textContent = shortLbl;

      const yrLbl = el("text", {
        x: state.cx, y: state.cy + 36,
        class: "fan-label-sub",
        "font-size": 8.5,
      }, rg);
      yrLbl.textContent = rootSlot.person.lifespan || "";

      rg.addEventListener("mouseenter", (e) => handleHover(rootSlot, e));
      rg.addEventListener("mousemove", (e) => moveTooltip(e));
      rg.addEventListener("mouseleave", () => clearHover());
      rg.addEventListener("click", (e) => {
        e.stopPropagation();
        if (Date.now() < state.suppressClickUntil) return;
        clearHover();
        if (state.onSelect) state.onSelect(rootSlot.person.id);
      });
    }

    updateHighlights();
  }

  function cleanNameParts(name) {
    let s = String(name || "?").replace(/\s*\((?:Sr|Jr|later [^)]+|n[eé]e [^)]+)\)/gi, "").trim();
    s = s.replace(/\s*\([^)]+\)\s*/g, " ").replace(/[\[\]]/g, "").trim();
    if (s.split(/\s+/).length < 2) {
      s = String(name || "?").replace(/[()\[\]]/g, "").trim();
    }
    return s.split(/\s+/).filter(Boolean);
  }

  function compactShortName(name) {
    const parts = cleanNameParts(name);
    if (parts.length <= 1) return parts[0] || "Focal Person";
    return `${parts[0]} ${parts[parts.length - 1]}`;
  }

  function estWidth(text, fontSize) {
    return text.length * fontSize * 0.56;
  }

  function fitWedgeText(person, arcLen, radialThick, gen, useRadial) {
    const parts = cleanNameParts(person.name);
    const first = parts[0] || "";
    const last = parts[parts.length - 1] || "";

    const availW = useRadial ? (radialThick - 7) : (arcLen - 9);
    const availH = useRadial ? (arcLen - Math.min(4, arcLen * 0.24)) : (radialThick - 6);
    if (availW < 14 || availH < (useRadial ? 4.8 : 6.5)) return null;

    if (!useRadial && gen <= 3) {
      const full = `${first} ${last}`;
      const baseFs = gen === 2 ? 12.2 : 11.2;
      const fs = Math.min(baseFs, Math.max(8.5, availW / (full.length * 0.56)));
      return {
        fontSize: Number(fs.toFixed(1)),
        lines: [
          { text: full, sub: false },
          ...(person.lifespan ? [{ text: person.lifespan, sub: true }] : []),
        ],
      };
    }

    if (!useRadial && gen === 4) {
      const full = `${first} ${last}`;
      if (estWidth(full, 10) <= availW) {
        return {
          fontSize: 10,
          lines: [
            { text: full, sub: false },
            ...(person.lifespan ? [{ text: person.lifespan, sub: true }] : []),
          ],
        };
      }
      const longest = Math.max(first.length, last.length);
      const fs = Math.min(9.8, Math.max(7.6, availW / (longest * 0.56)));
      const showLife = person.lifespan && availH >= 38 && estWidth(person.lifespan, fs - 1.6) <= availW;
      return {
        fontSize: Number(fs.toFixed(1)),
        lines: [
          { text: first, sub: false },
          { text: last, sub: false },
          ...(showLife ? [{ text: person.lifespan, sub: true }] : []),
        ],
      };
    }

    if (!useRadial) {
      const candidates = [`${first} ${last}`, `${first[0]}. ${last}`, last];
      for (const cand of candidates) {
        for (const fs of [9.4, 8.6, 7.8, 7.0]) {
          if (estWidth(cand, fs) <= availW) {
            return { fontSize: fs, lines: [{ text: cand, sub: false }] };
          }
        }
      }
      return null;
    }

    const maxFsByHeight = Math.min(gen <= 5 ? 9.4 : gen <= 7 ? 8.6 : 7.6, availH * 0.82);
    if (maxFsByHeight < 4.6) return null;

    const candidates = [`${first} ${last}`, `${first[0]}. ${last}`, last];
    for (const cand of candidates) {
      const fitFs = Math.min(maxFsByHeight, availW / (cand.length * 0.56));
      if (fitFs >= 5.2) {
        return { fontSize: Number(fitFs.toFixed(1)), lines: [{ text: cand, sub: false }] };
      }
    }
    const minFs = Math.max(5.0, Math.min(maxFsByHeight, 5.8));
    const maxChars = Math.max(4, Math.floor(availW / (minFs * 0.57)));
    if (maxChars >= 4) {
      const clipped = last.length > maxChars ? `${last.slice(0, maxChars - 1)}.` : last;
      return { fontSize: Number(minFs.toFixed(1)), lines: [{ text: clipped, sub: false }] };
    }
    return null;
  }

  function getInitials(name) {
    const p = cleanNameParts(name);
    return ((p[0]?.[0] || "") + (p[p.length - 1]?.[0] || "")).toUpperCase();
  }

  function handleHover(slot, evt) {
    state.hoveredId = slot.person.id;
    state.hoveredAhn = slot.ahn;
    const tip = document.getElementById("tree-tooltip");
    if (tip) {
      const span = slot.person.lifespan ? `<span class="tree-tooltip-sub">${esc(slot.person.lifespan)}</span>` : "";
      const place = slot.person.primaryPlace ? `<span class="tree-tooltip-sub">· ${esc(slot.person.primaryPlace)}</span>` : "";
      const dupCount = state.personSlotCounts[slot.person.id] || 1;
      const shared = dupCount > 1 ? `<span class="tree-tooltip-sub">· Shared ancestor (×${dupCount})</span>` : "";
      tip.innerHTML = `${esc(slot.person.name)}${span}${place}${shared}`;
      tip.classList.add("visible");
      moveTooltip(evt);
    }
    updateHighlights(slot.ahn);
  }

  function moveTooltip(evt) {
    const tip = document.getElementById("tree-tooltip");
    if (!tip) return;
    tip.style.left = `${evt.clientX}px`;
    tip.style.top = `${evt.clientY}px`;
  }

  function clearHover() {
    state.hoveredId = null;
    state.hoveredAhn = null;
    const tip = document.getElementById("tree-tooltip");
    if (tip) tip.classList.remove("visible");
    updateHighlights();
  }

  function updateHighlights(hoverAhn = null) {
    const svg = document.getElementById("fan-svg");
    if (!svg) return;

    // When hovering a specific wedge (including either slot of a pedigree-collapse ancestor),
    // highlight that exact slot's chain down to root. When idle with a selected ancestor,
    // light up ALL chains for that ancestor so shared ancestors show both converging paths!
    let pathSet = null;
    if (hoverAhn) {
      pathSet = getPathAhns(hoverAhn);
    } else if (state.selectedId) {
      const matchingSlots = state.slots.filter((s) => s.person.id === state.selectedId);
      if (matchingSlots.length) {
        pathSet = new Set();
        matchingSlots.forEach((ms) => {
          getPathAhns(ms.ahn).forEach((a) => pathSet.add(a));
        });
      }
    }

    svg.querySelectorAll(".fan-wedge").forEach((elNode) => {
      const id = elNode.getAttribute("data-id");
      const ahn = Number(elNode.getAttribute("data-ahn"));
      const quad = elNode.getAttribute("data-quadrant");
      const isSelected = id === state.selectedId;
      const isHovered = hoverAhn ? ahn === hoverAhn : id === state.hoveredId;
      elNode.classList.toggle("selected", isSelected);
      elNode.classList.toggle("hovered", isHovered);
      const inPath = pathSet && pathSet.has(ahn);
      elNode.classList.toggle("path-highlight", !!inPath && !isSelected);

      let dim = false;
      if (state.filterQuadrant && quad && quad !== "root" && quad !== state.filterQuadrant) {
        dim = true;
      } else if (hoverAhn && !inPath) {
        dim = true;
      }
      elNode.classList.toggle("dimmed", dim);
    });
  }

  function applyTransform(gNode) {
    const g = gNode || document.getElementById("fan-viewport");
    if (!g) return;
    g.setAttribute(
      "transform",
      `translate(${(state.cx + state.panX).toFixed(1)}, ${(state.cy + state.panY).toFixed(1)}) scale(${state.zoom.toFixed(3)}) translate(${(-state.cx).toFixed(1)}, ${(-state.cy).toFixed(1)})`
    );
    const pct = document.getElementById("zoom-pct");
    if (pct) pct.textContent = `${Math.round(state.zoom * 100)}%`;
  }

  function fitToScreen() {
    const svg = document.getElementById("fan-svg");
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const w = rect.width || window.innerWidth || 1200;
    const h = rect.height || window.innerHeight || 760;
    const [, outerR] = ringRadii(Math.max(3, state.maxGen));
    const isNarrow = w <= 768;

    if (isNarrow) {
      // Narrow mobile/tablet viewports: lower min zoom floor to 0.22 so the full 12–14 generation fan
      // fits horizontally with comfortable margins and sits centered cleanly between top & bottom chrome.
      const topClear = w <= 640 ? 112 : 96;
      const bottomWingClear = w <= 640 ? 130 : 124;
      const availTotalH = Math.max(200, h - topClear - bottomWingClear);
      const scaleH = availTotalH / (outerR * 1.31 + 12);
      const scaleW = (w * 0.93) / (outerR * 2.0);
      state.zoom = Math.max(0.22, Math.min(1.15, Math.min(scaleH, scaleW)));
      state.panX = 0;
      const midAvailY = topClear + availTotalH / 2;
      // 216° fan extends 1.0*R above center and sin(18°) ≈ 0.309*R below center -> midpoint at centerY - 0.3455*R
      const targetCenterY = midAvailY + 0.3455 * outerR * state.zoom;
      state.panY = targetCenterY - state.cy;
    } else {
      // Desktop framing preserved identically (1440×900+): clear top switcher (~82px) & bottom-left legend (~126px)
      const topClear = 84;
      const bottomWingClear = 128;
      const availTotalH = Math.max(300, h - topClear - bottomWingClear);
      const scaleH = availTotalH / (outerR * 1.31 + 16);
      const scaleW = (w * 0.88) / (outerR * 1.95);
      state.zoom = Math.max(0.45, Math.min(1.22, Math.min(scaleH, scaleW)));
      state.panX = 0;
      const targetCenterY = topClear + outerR * state.zoom + 8;
      state.panY = targetCenterY - state.cy;
    }
    applyTransform();
  }

  function focusPerson(personId, preferredAhn = null) {
    const s =
      (preferredAhn && state.slots.find((x) => x.person.id === personId && x.ahn === preferredAhn)) ||
      (state.selectedAhn && state.slots.find((x) => x.person.id === personId && x.ahn === state.selectedAhn)) ||
      state.slots.find((x) => x.person.id === personId);
    if (!s) return false;
    state.selectedId = personId;
    state.selectedAhn = s.ahn;
    if (s.gen === 1) {
      fitToScreen();
    } else {
      const midDeg = (s.a0 + s.a1) / 2;
      const rMid = (s.r0 + s.r1) / 2;
      const [wx, wy] = polar(state.cx, state.cy, rMid, midDeg);
      if (window.innerWidth <= 640) {
        // Mobile bottom-sheet drawer: keep node centered horizontally and lifted into upper viewport
        const svg = document.getElementById("fan-svg");
        const h = svg?.getBoundingClientRect().height || window.innerHeight || 844;
        const targetZoom = s.gen <= 4 ? 0.85 : s.gen <= 7 ? 1.12 : 1.42;
        state.zoom = targetZoom;
        state.panX = (state.cx - wx) * targetZoom;
        const targetScreenY = Math.max(135, h * 0.24);
        state.panY = targetScreenY - state.cy + (state.cy - wy) * targetZoom;
      } else {
        const targetZoom = s.gen <= 4 ? 1.05 : s.gen <= 7 ? 1.35 : 1.75;
        state.zoom = targetZoom;
        const drawerOffset = window.innerWidth > 960 ? -160 : 0;
        state.panX = (state.cx - wx) * targetZoom + drawerOffset;
        state.panY = (state.cy * 0.68 - wy) * targetZoom;
      }
      applyTransform();
    }
    updateHighlights();
    return true;
  }

  function bindInteractions() {
    if (state.bound) return;
    state.bound = true;

    const wrap = document.getElementById("tree-canvas-wrap");
    if (!wrap) return;

    const getMinZoom = () => (window.innerWidth <= 768 ? 0.22 : 0.35);

    const startPinch = (touches) => {
      const rect = wrap.getBoundingClientRect();
      const t0 = touches[0];
      const t1 = touches[1];
      state.touchMode = "pinch";
      state.touchWasPinch = true;
      state.touchMoved = true;
      state.pinchStartDist = Math.max(1, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      state.pinchStartZoom = state.zoom;
      state.pinchStartPanX = state.panX;
      state.pinchStartPanY = state.panY;
      state.pinchStartMidX = (t0.clientX + t1.clientX) / 2 - rect.left;
      state.pinchStartMidY = (t0.clientY + t1.clientY) / 2 - rect.top;
      clearHover();
    };

    wrap.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      state.isDragging = true;
      state.dragMoved = false;
      state.dragStartX = e.clientX;
      state.dragStartY = e.clientY;
      state.panStartX = state.panX;
      state.panStartY = state.panY;
      wrap.classList.add("dragging");
    });

    window.addEventListener("mousemove", (e) => {
      if (!state.isDragging) return;
      const dx = e.clientX - state.dragStartX;
      const dy = e.clientY - state.dragStartY;
      if (Math.hypot(dx, dy) > 5) state.dragMoved = true;
      state.panX = state.panStartX + dx;
      state.panY = state.panStartY + dy;
      applyTransform();
    });

    window.addEventListener("mouseup", () => {
      if (state.isDragging && state.dragMoved) {
        state.suppressClickUntil = Date.now() + 260;
      }
      state.isDragging = false;
      state.dragMoved = false;
      wrap.classList.remove("dragging");
    });

    // Touch pan (1-finger with 6px tap threshold) & midpoint-anchored pinch-to-zoom (2-finger)
    wrap.addEventListener("touchstart", (e) => {
      if (e.touches.length === 1) {
        const t = e.touches[0];
        state.touchMode = "pan-pending";
        state.touchStartX = t.clientX;
        state.touchStartY = t.clientY;
        state.touchPanStartX = state.panX;
        state.touchPanStartY = state.panY;
        state.touchMoved = false;
        state.touchWasPinch = false;
      } else if (e.touches.length >= 2) {
        e.preventDefault();
        startPinch(e.touches);
      }
    }, { passive: false });

    wrap.addEventListener("touchmove", (e) => {
      if (e.touches.length >= 2) {
        e.preventDefault();
        if (state.touchMode !== "pinch") {
          startPinch(e.touches);
          return;
        }
        const rect = wrap.getBoundingClientRect();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.max(1, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
        const curMidX = (t0.clientX + t1.clientX) / 2 - rect.left;
        const curMidY = (t0.clientY + t1.clientY) / 2 - rect.top;
        const newZoom = Math.max(0.22, Math.min(3.5, state.pinchStartZoom * (dist / state.pinchStartDist)));
        const ratio = newZoom / state.pinchStartZoom;
        state.zoom = newZoom;
        state.panX = curMidX - state.cx - (state.pinchStartMidX - state.cx - state.pinchStartPanX) * ratio;
        state.panY = curMidY - state.cy - (state.pinchStartMidY - state.cy - state.pinchStartPanY) * ratio;
        applyTransform();
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        if (state.touchMode === "pinch") {
          e.preventDefault();
          state.touchMode = "pan";
          state.touchMoved = true;
          state.touchStartX = t.clientX;
          state.touchStartY = t.clientY;
          state.touchPanStartX = state.panX;
          state.touchPanStartY = state.panY;
          return;
        }
        if (state.touchMode === "pan-pending" || state.touchMode === "pan") {
          const dx = t.clientX - state.touchStartX;
          const dy = t.clientY - state.touchStartY;
          if (state.touchMode === "pan-pending" && Math.hypot(dx, dy) > 6) {
            state.touchMode = "pan";
            state.touchMoved = true;
            clearHover();
          }
          if (state.touchMode === "pan") {
            e.preventDefault();
            state.panX = state.touchPanStartX + dx;
            state.panY = state.touchPanStartY + dy;
            applyTransform();
          }
        }
      }
    }, { passive: false });

    const endTouch = (e) => {
      if (e.touches.length === 1 && state.touchMode === "pinch") {
        const t = e.touches[0];
        state.touchMode = "pan";
        state.touchMoved = true;
        state.touchStartX = t.clientX;
        state.touchStartY = t.clientY;
        state.touchPanStartX = state.panX;
        state.touchPanStartY = state.panY;
        state.suppressClickUntil = Date.now() + 400;
      } else if (e.touches.length === 0) {
        if (state.touchMoved || state.touchWasPinch) {
          state.suppressClickUntil = Date.now() + 400;
        }
        state.touchMode = null;
        state.touchMoved = false;
        state.touchWasPinch = false;
      }
    };

    wrap.addEventListener("touchend", endTouch, { passive: true });
    wrap.addEventListener("touchcancel", endTouch, { passive: true });

    wrap.addEventListener("wheel", (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.91;
      state.zoom = Math.max(getMinZoom(), Math.min(3.5, state.zoom * factor));
      applyTransform();
    }, { passive: false });

    document.getElementById("zoom-in")?.addEventListener("click", () => {
      state.zoom = Math.min(3.5, state.zoom * 1.18);
      applyTransform();
    });

    document.getElementById("zoom-out")?.addEventListener("click", () => {
      state.zoom = Math.max(getMinZoom(), state.zoom * 0.84);
      applyTransform();
    });

    window.addEventListener("resize", () => {
      // Avoid resetting pan/zoom when mobile virtual keyboard opens inside an input modal
      if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
      render();
      fitToScreen();
    });
  }

  return {
    init(data, peopleById, onSelect, activeTree = null) {
      state.data = data;
      state.peopleById = peopleById;
      state.activeTree = resolveActiveTree(data, activeTree);
      state.onSelect = onSelect;
      state.filterQuadrant = null;
      bindInteractions();
      render();
      fitToScreen();
    },
    refresh(data, peopleById, activeTree = null) {
      state.data = data;
      state.peopleById = peopleById;
      if (activeTree) state.activeTree = activeTree;
      else state.activeTree = resolveActiveTree(data, state.activeTree);
      render();
    },
    setTree(activeTree, opts = {}) {
      state.activeTree = resolveActiveTree(state.data, activeTree);
      state.filterQuadrant = null;
      render();
      if (opts.fit !== false) fitToScreen();
    },
    setSelected(id) {
      state.selectedId = id;
      if (!id || !state.slots.some((s) => s.person.id === id && s.ahn === state.selectedAhn)) {
        state.selectedAhn = id ? (state.slots.find((s) => s.person.id === id)?.ahn || null) : null;
      }
      updateHighlights();
    },
    hasPerson(id) {
      return state.slots.some((s) => s.person.id === id);
    },
    focusPerson,
    fitToScreen,
    getSlots() { return state.slots; },
    getMaxGen() { return state.maxGen; },
    getQuadrantHex(quad) { return QUADRANT_HEX[quad] || QUADRANT_HEX.root; },
  };
})();
