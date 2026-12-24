/**
 * Summary Tab — Illustrated Book-Style Family History
 * Features:
 * - Warm paper editorial layout with cover stats pill
 * - Combined archive title/subtitle/stats when both sides exist (Wilson & Garfield Family Archive),
 *   falling back cleanly to single-tree Wilson & Thomas archive
 * - Unobtrusive Family Side filter (All Families / Nathan's Side / Megan's Side) when both sides exist
 * - Sticky left vertical page-progress tick ruler tracking scroll position
 * - Chapters with drop caps, framed parish photographs + italic captions,
 *   archival pull-quotes, and clickable inline ancestor mentions
 */

window.SummaryView = (function () {
  let state = {
    data: null,
    peopleById: {},
    sideFilter: "all", // "all" | "nathan" | "megan"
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
    if ((state.data.chapters || []).some((ch) => ch.side === "megan" || ch.side === "both")) return true;
    return false;
  }

  function getItemSide(item) {
    return (item && item.side) || "nathan";
  }

  function matchesSide(item, filter) {
    if (!filter || filter === "all") return true;
    const s = getItemSide(item);
    return s === filter || s === "both";
  }

  // Convert [[person_id|Display Name]] tokens into clickable inline ancestor spans
  function formatProse(raw) {
    const escaped = esc(raw);
    return escaped.replace(/\[\[([a-zA-Z0-9_-]+)\|([^\]]+)\]\]/g, (_, pid, label) => {
      return `<span class="inline-ancestor-link" data-person="${pid}">${label}</span>`;
    });
  }

  function computeTreeDepth(rootId) {
    if (!rootId || !state.peopleById[rootId]) return 0;
    let maxGen = 1;
    const queue = [{ id: rootId, gen: 1 }];
    const seen = new Set([rootId]);
    while (queue.length) {
      const cur = queue.shift();
      if (cur.gen > maxGen) maxGen = cur.gen;
      const p = state.peopleById[cur.id];
      if (!p) continue;
      for (const pid of [p.fatherId, p.motherId]) {
        if (pid && state.peopleById[pid] && !seen.has(pid)) {
          seen.add(pid);
          queue.push({ id: pid, gen: cur.gen + 1 });
        }
      }
    }
    return maxGen;
  }

  function computeMaxGen(sideFilter) {
    const trees = Array.isArray(state.data?.trees) && state.data.trees.length
      ? state.data.trees
      : [{ id: "nathan", rootPersonId: state.data?.rootPersonId || "p_nathan" }];

    if (sideFilter !== "all") {
      const t = trees.find((x) => x.id === sideFilter);
      if (t) {
        const d = computeTreeDepth(t.rootPersonId);
        if (d > 0) return d;
      }
      const maxP = (state.data.people || [])
        .filter((p) => matchesSide(p, sideFilter))
        .reduce((acc, p) => Math.max(acc, p.generation || 1), 1);
      return maxP;
    }

    const depths = trees.map((t) => computeTreeDepth(t.rootPersonId)).filter((d) => d > 0);
    if (depths.length) return Math.max(...depths);
    return window.FanChart?.getMaxGen?.() || state.data.meta?.generations || 12;
  }

  function renderSideHeader() {
    const viewEl = document.getElementById("view-summary");
    const bar = document.getElementById("summary-header-bar");
    const pills = document.getElementById("summary-side-pills");
    if (!bar || !pills || !state.data) return;

    if (!hasMultipleSides()) {
      bar.style.display = "none";
      viewEl?.classList.remove("has-side-bar");
      state.sideFilter = "all";
      return;
    }

    bar.style.display = "flex";
    viewEl?.classList.add("has-side-bar");

    const items = [
      { id: "all", label: "All Families" },
      { id: "nathan", label: "Nathan’s Side" },
      { id: "megan", label: "Megan’s Side" },
    ];

    pills.innerHTML = items
      .map(
        (it) =>
          `<button class="seg-btn ${state.sideFilter === it.id ? "active" : ""}" data-sum-side="${it.id}">${it.label}</button>`
      )
      .join("");

    pills.querySelectorAll("[data-sum-side]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sideFilter = btn.getAttribute("data-sum-side");
        render();
        document.getElementById("view-summary")?.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  }

  function getCoverCopy(multi) {
    const meta = state.data.meta || {};
    const eyebrow = meta.eyebrow || "Verified Archival Chronicle · 1734 – Present";

    if (!multi) {
      return {
        eyebrow,
        title: "The Wilson & Thomas Family",
        subtitle:
          "Twelve verified generations spanning the chalk cliffs of East Yorkshire, the docks of Victorian Hull, and the medieval parish towers of rural Norfolk.",
        colophon:
          meta.colophon ||
          "Compiled from England & Wales GRO Civil Registration Indexes (FreeBMD), 1851–1881 UK Census Schedules (FreeCEN), Norfolk & Yorkshire Parish Registers and Archdeacon’s Transcripts (FreeREG), and East Riding Archives.",
      };
    }

    if (state.sideFilter === "nathan") {
      return {
        eyebrow: meta.nathanEyebrow || eyebrow,
        title: meta.nathanBookTitle || "The Wilson & Thomas Family",
        subtitle:
          meta.nathanBookSubtitle ||
          "Verified generations spanning the chalk cliffs of East Yorkshire, the docks of Victorian Hull, and the medieval parish towers of rural Norfolk.",
        colophon:
          meta.colophon ||
          "Compiled from England & Wales GRO Civil Registration Indexes (FreeBMD), UK Census Schedules (FreeCEN), Parish Registers & Archdeacon’s Transcripts (FreeREG), and primary archival records.",
      };
    }

    if (state.sideFilter === "megan") {
      return {
        eyebrow: meta.meganEyebrow || "Verified Archival Chronicle · Garfield, Canale & Jarvis",
        title: meta.meganBookTitle || "The Garfield & Canale Family",
        subtitle:
          meta.meganBookSubtitle ||
          "Primary-source lineages tracing Megan Rose Wilson (née Garfield)’s ancestral heritage across the Garfield, Canale, and Jarvis branches.",
        colophon:
          meta.colophon ||
          "Compiled from England & Wales GRO Civil Registration Indexes (FreeBMD), UK Census Schedules (FreeCEN), Parish Registers (FreeREG), and verified public historical records.",
      };
    }

    return {
      eyebrow,
      title: meta.bookTitle || meta.title || "The Wilson & Garfield Family Archive",
      subtitle:
        meta.bookSubtitle ||
        meta.subtitle ||
        "Verified archival lineages uniting Nathan Mark Wilson’s East Yorkshire & Norfolk heritage with Megan Rose Wilson (née Garfield)’s Garfield, Canale & Jarvis roots.",
      colophon:
        meta.colophon ||
        "Compiled from England & Wales GRO Civil Registration Indexes (FreeBMD), UK Census Schedules (FreeCEN), Parish Registers & Archdeacon’s Transcripts (FreeREG), and primary archival records across both family archives.",
    };
  }

  function render() {
    const book = document.getElementById("book-content");
    const ruler = document.getElementById("summary-ruler");
    if (!book || !state.data) return;

    renderSideHeader();
    const multi = hasMultipleSides();

    const peopleCount = (state.data.people || []).filter((p) => matchesSide(p, state.sideFilter)).length;
    const artCount = (state.data.artifacts || []).filter((a) => matchesSide(a, state.sideFilter)).length;
    const placeCount = (state.data.places || []).filter((pl) => matchesSide(pl, state.sideFilter)).length;
    const maxGen = computeMaxGen(state.sideFilter);

    const chapters = (state.data.chapters || []).filter((ch) => matchesSide(ch, state.sideFilter));
    const cover = getCoverCopy(multi);

    const chaptersHtml = chapters.length
      ? chapters
          .map((ch, idx) => {
            const blocksHtml = (ch.blocks || [])
              .map((b) => {
                if (b.type === "prose") {
                  return `<p class="book-prose ${b.dropcap ? "dropcap" : ""}">${formatProse(b.text)}</p>`;
                }
                if (b.type === "figure") {
                  return `
                    <figure class="book-figure" ${b.artifactId ? `data-art="${esc(b.artifactId)}"` : ""}>
                      <img src="${esc(b.image)}" alt="${esc(b.caption)}" loading="lazy" decoding="async" />
                      <figcaption>${esc(b.caption)}</figcaption>
                    </figure>
                  `;
                }
                if (b.type === "quote") {
                  return `
                    <blockquote class="book-quote">
                      “${esc(b.text)}”
                      ${b.cite ? `<div style="margin-top:8px;font-family:var(--font-sans);font-style:normal;font-size:11.5px;color:var(--ink-muted);">${esc(b.cite)}</div>` : ""}
                    </blockquote>
                  `;
                }
                return "";
              })
              .join("");

            return `
              <section class="book-chapter" id="chapter-${idx}" data-chapter-idx="${idx}">
                <div class="chapter-kicker">${esc(ch.kicker)}</div>
                <h2 class="chapter-title">${esc(ch.title)}</h2>
                ${blocksHtml}
              </section>
            `;
          })
          .join("")
      : `<div style="padding:36px 0 64px;text-align:center;color:var(--ink-muted);font-family:var(--font-serif);font-style:italic;font-size:18px;">No chronicle chapters recorded for this family filter yet.</div>`;

    book.innerHTML = `
      <header class="book-cover" id="chapter-cover">
        <div class="book-eyebrow">${esc(cover.eyebrow)}</div>
        <h1 class="book-title">${esc(cover.title)}</h1>
        <p class="book-subtitle">${esc(cover.subtitle)}</p>
        <div class="book-stats-row">
          <div class="book-stat">
            <div class="book-stat-num">${maxGen}</div>
            <div class="book-stat-lbl">Generations</div>
          </div>
          <div class="book-stat">
            <div class="book-stat-num">${peopleCount}</div>
            <div class="book-stat-lbl">Relatives</div>
          </div>
          <div class="book-stat">
            <div class="book-stat-num">${artCount}</div>
            <div class="book-stat-lbl">Records &amp; Photos</div>
          </div>
          <div class="book-stat">
            <div class="book-stat-num">${placeCount}</div>
            <div class="book-stat-lbl">Parishes</div>
          </div>
        </div>
      </header>
      ${chaptersHtml}
      <footer style="text-align:center;padding-top:34px;border-top:1px solid var(--border);color:var(--ink-muted);font-family:var(--font-serif);font-style:italic;font-size:15px;">
        ${esc(cover.colophon)}
      </footer>
    `;

    book.querySelectorAll(".inline-ancestor-link").forEach((el) => {
      el.addEventListener("click", () => state.onSelectPerson?.(el.getAttribute("data-person")));
    });

    book.querySelectorAll(".book-figure[data-art]").forEach((fig) => {
      fig.addEventListener("click", () => state.onOpenArtifact?.(fig.getAttribute("data-art")));
    });

    // Build sticky left progress ruler ticks
    if (ruler) {
      const totalTicks = Math.max(1, chapters.length * 3 + 1);
      const ticks = [];
      for (let i = 0; i < totalTicks; i++) {
        const isMajor = i % 3 === 0;
        const chIdx = Math.floor(i / 3);
        const title = i === 0 ? "Cover" : chapters[Math.min(chapters.length - 1, chIdx - 1)]?.title || "";
        const targetId =
          i === 0 || !chapters.length
            ? "chapter-cover"
            : `chapter-${Math.min(chapters.length - 1, Math.floor((i - 1) / 3))}`;
        ticks.push(
          `<button class="ruler-tick ${isMajor ? "major" : ""} ${i === 0 ? "active" : ""}" data-tick="${i}" data-target="${targetId}" title="${esc(title)}"></button>`
        );
      }
      ruler.innerHTML = ticks.join("");

      ruler.querySelectorAll(".ruler-tick").forEach((btn) => {
        btn.addEventListener("click", () => {
          const target = document.getElementById(btn.getAttribute("data-target"));
          target?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      });

      const scroller = document.getElementById("view-summary");
      if (scroller && !scroller.dataset.rulerBound) {
        scroller.dataset.rulerBound = "1";
        scroller.addEventListener("scroll", () => {
          const maxScroll = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
          const ratio = Math.max(0, Math.min(1, scroller.scrollTop / maxScroll));
          const allTicks = ruler.querySelectorAll(".ruler-tick");
          const activeIdx = Math.round(ratio * (allTicks.length - 1));
          allTicks.forEach((t, idx) => t.classList.toggle("active", idx === activeIdx));
        });
      }
    }
  }

  return {
    init(data, peopleById, onSelectPerson, onOpenArtifact) {
      state.data = data;
      state.peopleById = peopleById;
      state.onSelectPerson = onSelectPerson;
      state.onOpenArtifact = onOpenArtifact;
      render();
    },
    refresh(data, peopleById) {
      state.data = data;
      state.peopleById = peopleById;
      render();
    },
    setSideFilter(side) {
      state.sideFilter = side || "all";
      render();
    },
  };
})();
