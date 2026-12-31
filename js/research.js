/**
 * Research Desk Tab — Family Research Requests & Open Archival Frontiers
 * - Dual sub-views: "Requests" (family-submitted queue with live status tracker)
 *   & "Open Frontiers" (all 18 verified end-of-line brick walls from family-tree.json)
 * - Hybrid static-snapshot + live Google Apps Script sync (0ms first paint, live updates)
 * - Moderation-first workflow: submitter sees an instant local "Awaiting Nathan's Review"
 *   receipt on their own device; public board displays approved items only
 * - Features: 5-stage genealogy status pipeline, family side & sort filters, "Me too!"
 *   live upvotes, moderated family clue sharing, clickable "View Result" archive jump links,
 *   contextual Person/Place pre-fill, Smart "Already in Archive" search inside the form,
 *   duplicate-request hints, honeypot spam guard, and #research/#frontiers/#request deep links.
 */

window.ResearchView = (function () {
  const CACHE_KEY = "ft_research_live_cache_v1";
  const VOTED_KEY = "ft_research_votes_v1";
  const MINE_KEY = "ft_research_my_submissions_v1";
  const PASSCODE_KEY = "ft_family_passcode_v1";
  const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

  const STATUS_ORDER = ["all", "pending", "processing", "waiting", "finished", "on_hold"];

  const STATUS_META = {
    all: { label: "All Requests", short: "All", dot: "#1C1A17" },
    pending: {
      label: "Pending",
      short: "Pending",
      desc: "In Nathan’s research queue",
      dot: "#B59268",
      bg: "#F7EFE0",
      ink: "#6B4D21",
      border: "rgba(181, 146, 104, 0.36)",
    },
    processing: {
      label: "Processing",
      short: "Processing",
      desc: "Actively digging through primary records",
      dot: "#5E7D9A",
      bg: "#E7EFF6",
      ink: "#2C4B68",
      border: "rgba(94, 125, 154, 0.36)",
    },
    waiting: {
      label: "Waiting on Record",
      short: "Waiting",
      desc: "Waiting on a certificate, parish reply, or clue",
      dot: "#A66E76",
      bg: "#F6E9EB",
      ink: "#763C44",
      border: "rgba(166, 110, 118, 0.36)",
    },
    finished: {
      label: "Finished",
      short: "Finished",
      desc: "Verified & added to the archive",
      dot: "#6C9268",
      bg: "#E6F0E4",
      ink: "#2D592A",
      border: "rgba(108, 146, 104, 0.36)",
    },
    on_hold: {
      label: "On Hold",
      short: "On Hold",
      desc: "Brick wall — primary records not yet available",
      dot: "#7B746A",
      bg: "#EFECE6",
      ink: "#4A453E",
      border: "rgba(123, 116, 106, 0.30)",
    },
  };

  const CATEGORY_META = {
    person: {
      label: "Person / Ancestor",
      short: "Person",
      titlePlaceholder: "e.g. Find Great-Uncle George’s WWI service record",
      detailsPlaceholder: "Who would you like researched, and what questions are you hoping to answer?",
    },
    place: {
      label: "Town / Area",
      short: "Place",
      titlePlaceholder: "e.g. Trace our family’s years in Filey & Flixton",
      detailsPlaceholder: "Which town, village, street, or parish would you like explored?",
    },
    mystery: {
      label: "Family Mystery",
      short: "Mystery",
      titlePlaceholder: "e.g. Did an ancestor sail to Canada in the 1920s?",
      detailsPlaceholder: "Tell Nathan about the family rumour, old photo question, or missing link.",
    },
    clue_photo: {
      label: "Share a Clue / Photo",
      short: "Clue / Photo",
      titlePlaceholder: "e.g. Grandad worked on Bridlington harbour boats",
      detailsPlaceholder: "Share the family memory, story, date, or let Nathan know you have a photo or document to scan.",
    },
    correction: {
      label: "Spot a Correction",
      short: "Correction",
      titlePlaceholder: "e.g. Extra middle name or spelling note on a profile",
      detailsPlaceholder: "Let Nathan know what looks off and what you remember or have seen on a record.",
    },
  };

  const SIDE_META = {
    nathan: { label: "Nathan’s Side", dot: "#5E7D9A" },
    megan: { label: "Megan’s Side", dot: "#6C9268" },
    both: { label: "Both Families", dot: "#B59268" },
    unsure: { label: "General / Unsure", dot: "#7B746A" },
  };

  let state = {
    data: null,
    peopleById: {},
    artifactsById: {},
    placesById: {},
    highlightsById: {},
    callbacks: {},
    config: { apiUrl: "", moderationEnabled: false, passcodeRequired: false },
    limits: null,
    requests: [],
    frontierVotes: {},
    frontierClues: {},
    syncedAt: null,
    syncStatus: "snapshot", // "snapshot" | "syncing" | "live" | "error"
    hasFetchedOnce: false,
    subView: "requests", // "requests" | "frontiers"
    statusFilter: "all",
    sideFilter: "all",
    sortMode: "votes", // "votes" | "updated" | "newest"
    frontierSort: "votes", // "votes" | "generation"
    flashTimer: null,
    toastTimer: null,
    modalFormState: null,
  };

  function esc(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function initials(name) {
    let s = String(name || "?").replace(/\s*\((?:Sr|Jr|later [^)]+|n[eé]e [^)]+)\)/gi, "").trim();
    s = s.replace(/\s*\([^)]+\)\s*/g, " ").trim();
    if (s.split(/\s+/).length < 2) s = String(name || "?").replace(/[()]/g, "").trim();
    const parts = s.split(/\s+/).filter(Boolean);
    return ((parts[0]?.[0] || "") + (parts[parts.length - 1]?.[0] || "")).toUpperCase();
  }

  function formatShortDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
    const diffMs = Date.now() - d.getTime();
    const mins = Math.floor(diffMs / 60000);
    if (mins < 2) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 14) return `${days}d ago`;
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }

  function getApiUrl() {
    return String(state.config?.apiUrl || "").trim();
  }

  function getTodayLondonKey() {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/London",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
    } catch {
      return new Date().toISOString().slice(0, 10);
    }
  }

  function getEffectiveLimits() {
    const raw = state.limits;
    if (!raw || typeof raw !== "object") return null;

    const maxOpen = Math.max(0, Number(raw.maxOpenRequests) || 0);
    const maxDaily = Math.max(0, Number(raw.maxDailyRequests) || 0);
    const paused = Boolean(raw.paused);
    const todayKey = getTodayLondonKey();

    const liveOpenFallback = (state.requests || []).filter(
      (r) => r.status === "pending" || r.status === "processing"
    ).length;
    const openRequests =
      typeof raw.openRequests === "number" && Number.isFinite(raw.openRequests)
        ? Math.max(0, raw.openRequests)
        : liveOpenFallback;

    const sameDay = !raw.todayKey || String(raw.todayKey).slice(0, 10) === todayKey;
    const dailyRequestsUsed = sameDay
      ? Math.max(0, Number(raw.dailyRequestsUsed) || 0)
      : 0;

    let pauseReason = "";
    if (paused) {
      pauseReason = "submissions_paused";
    } else if (maxOpen > 0 && openRequests >= maxOpen) {
      pauseReason = "queue_full";
    } else if (maxDaily > 0 && dailyRequestsUsed >= maxDaily) {
      pauseReason = "daily_limit_reached";
    }

    return {
      maxOpenRequests: maxOpen,
      openRequests,
      openRemaining: maxOpen > 0 ? Math.max(0, maxOpen - openRequests) : null,
      maxDailyRequests: maxDaily,
      dailyRequestsUsed,
      dailyRemaining: maxDaily > 0 ? Math.max(0, maxDaily - dailyRequestsUsed) : null,
      todayKey,
      timezone: raw.timezone || "Europe/London",
      paused,
      acceptingRequests: !pauseReason,
      pauseReason,
    };
  }

  function buildQuotaPillHtml() {
    const lim = getEffectiveLimits();
    if (!lim || (!lim.paused && lim.maxOpenRequests === 0 && lim.maxDailyRequests === 0)) {
      return "";
    }

    let tone = "is-open";
    let label = "";
    let title = "Live research queue availability";

    if (!lim.acceptingRequests) {
      tone = "is-full";
      if (lim.pauseReason === "submissions_paused") {
        label = "Requests briefly paused";
        title = "Nathan is catching up on current research — upvoting and sharing clues stay open";
      } else if (lim.pauseReason === "queue_full") {
        label = `Queue full (${lim.openRequests}/${lim.maxOpenRequests} active)`;
        title = `Maximum of ${lim.maxOpenRequests} active requests at once — a new slot opens as soon as one finishes`;
      } else {
        label = `Today’s slots full (${lim.dailyRequestsUsed}/${lim.maxDailyRequests})`;
        title = `Up to ${lim.maxDailyRequests} new requests per day — fresh slots open at midnight UK time`;
      }
    } else {
      const lowOpen = lim.openRemaining !== null && lim.openRemaining <= 1;
      const lowDaily = lim.dailyRemaining !== null && lim.dailyRemaining <= 1;
      if (lowOpen || lowDaily) tone = "is-low";
      const parts = [];
      if (lim.maxOpenRequests > 0) {
        parts.push(`${lim.openRequests}/${lim.maxOpenRequests} active`);
      }
      if (lim.maxDailyRequests > 0) {
        parts.push(`${lim.dailyRemaining} of ${lim.maxDailyRequests} left today`);
      }
      label = `Queue: ${parts.join(" · ")}`;
      title = "Active requests in progress and remaining new request slots today (resets midnight UK time)";
    }

    return `<div id="research-quota-pill" class="rd-quota-pill ${tone}" title="${esc(title)}"><span class="rd-quota-dot"></span><span>${esc(label)}</span></div>`;
  }

  function buildModalQuotaBarHtml() {
    const lim = getEffectiveLimits();
    if (!lim || (!lim.maxOpenRequests && !lim.maxDailyRequests)) return "";
    const parts = [];
    if (lim.maxOpenRequests > 0) {
      parts.push(`<strong>${lim.openRequests} of ${lim.maxOpenRequests}</strong> active in queue`);
    }
    if (lim.maxDailyRequests > 0) {
      parts.push(`<strong>${lim.dailyRemaining} of ${lim.maxDailyRequests}</strong> new slots left today (resets midnight UK)`);
    }
    return `<div class="rd-modal-quota-bar">${parts.join(" · ")}</div>`;
  }

  // =========================================================================
  // Local Storage Helpers (Votes, Pending Receipts, Short Live Cache)
  // =========================================================================

  function loadVotes() {
    try {
      const raw = JSON.parse(localStorage.getItem(VOTED_KEY) || "{}");
      return {
        requests: raw.requests || {},
        frontiers: raw.frontiers || {},
      };
    } catch {
      return { requests: {}, frontiers: {} };
    }
  }

  function saveVotes(votes) {
    try {
      localStorage.setItem(VOTED_KEY, JSON.stringify(votes));
    } catch {
      // ignore quota errors
    }
  }

  function loadMySubmissions() {
    try {
      const arr = JSON.parse(localStorage.getItem(MINE_KEY) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function saveMySubmissions(list) {
    try {
      localStorage.setItem(MINE_KEY, JSON.stringify(list.slice(0, 20)));
    } catch {
      // ignore
    }
  }

  function addMySubmission(entry) {
    const list = loadMySubmissions().filter((x) => x.id !== entry.id);
    list.unshift(entry);
    saveMySubmissions(list);
  }

  function pruneApprovedLocalReceipts() {
    const list = loadMySubmissions();
    if (!list.length) return;
    const approvedReqIds = new Set(state.requests.map((r) => r.id));
    const approvedClueIds = new Set();
    state.requests.forEach((r) => (r.clues || []).forEach((c) => approvedClueIds.add(c.id)));
    Object.values(state.frontierClues || {}).forEach((arr) => (arr || []).forEach((c) => approvedClueIds.add(c.id)));

    const remaining = list.filter((item) => {
      if (item.kind === "clue") return !approvedClueIds.has(item.id);
      return !approvedReqIds.has(item.id);
    });
    if (remaining.length !== list.length) {
      saveMySubmissions(remaining);
    }
  }

  function loadSavedPasscode() {
    try {
      return String(localStorage.getItem(PASSCODE_KEY) || "").trim();
    } catch {
      return "";
    }
  }

  function savePasscode(code) {
    try {
      const clean = String(code || "").trim();
      if (clean) localStorage.setItem(PASSCODE_KEY, clean);
    } catch {
      // ignore
    }
  }

  function loadLiveCache() {
    try {
      const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      if (!raw || !raw.savedAt || Date.now() - raw.savedAt > CACHE_TTL_MS) return null;
      if (raw.apiUrl !== getApiUrl()) return null;
      return raw.payload || null;
    } catch {
      return null;
    }
  }

  function saveLiveCache(payload) {
    try {
      localStorage.setItem(
        CACHE_KEY,
        JSON.stringify({ apiUrl: getApiUrl(), savedAt: Date.now(), payload })
      );
    } catch {
      // ignore
    }
  }

  function showToast(message) {
    let el = document.getElementById("ft-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "ft-toast";
      el.className = "ft-toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add("visible");
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove("visible"), 2400);
  }

  // =========================================================================
  // Data Hydration & Live Google Apps Script Sync
  // =========================================================================

  function applySnapshot(snap, fromLive = false) {
    if (!snap || typeof snap !== "object") return;
    if (snap.config && typeof snap.config === "object") {
      state.config = { ...state.config, ...snap.config };
    }
    if (Array.isArray(snap.requests)) {
      state.requests = snap.requests;
    }
    if (snap.limits && typeof snap.limits === "object") {
      state.limits = { ...snap.limits };
    } else if (fromLive && state.limits && Array.isArray(snap.requests)) {
      const todayKey = getTodayLondonKey();
      const openCount = snap.requests.filter(
        (r) => r.status === "pending" || r.status === "processing"
      ).length;
      const dailyCount = snap.requests.filter((r) => {
        if (!r.submittedAt) return false;
        try {
          const d = new Date(r.submittedAt);
          if (Number.isNaN(d.getTime())) return false;
          const k = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Europe/London",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(d);
          return k === todayKey;
        } catch {
          return false;
        }
      }).length;
      state.limits = {
        ...state.limits,
        openRequests: openCount,
        dailyRequestsUsed: dailyCount,
        todayKey,
      };
    }
    if (snap.frontierVotes && typeof snap.frontierVotes === "object") {
      state.frontierVotes = { ...snap.frontierVotes };
    }
    if (snap.frontierClues && typeof snap.frontierClues === "object") {
      state.frontierClues = { ...snap.frontierClues };
    }
    state.syncedAt = snap.generatedAt || snap.syncedAt || state.syncedAt;
    if (fromLive) {
      state.syncStatus = "live";
    }
    pruneApprovedLocalReceipts();
  }

  async function fetchLive(force = false) {
    const apiUrl = getApiUrl();
    if (!apiUrl) {
      state.syncStatus = "snapshot";
      render();
      return;
    }
    if (state.syncStatus === "syncing") return;
    if (!force && state.hasFetchedOnce) return;

    state.syncStatus = "syncing";
    renderSyncPillOnly();
    try {
      const sep = apiUrl.includes("?") ? "&" : "?";
      const resp = await fetch(`${apiUrl}${sep}_t=${Date.now()}`, {
        method: "GET",
        redirect: "follow",
      });
      const json = await resp.json();
      if (!json || !json.ok) {
        throw new Error(json?.error || "Live fetch failed");
      }
      state.hasFetchedOnce = true;
      applySnapshot(json, true);
      saveLiveCache(json);
      render();
      state.callbacks?.onDataUpdated?.();
    } catch (err) {
      console.warn("Research Desk live sync fallback to snapshot:", err);
      state.syncStatus = "error";
      renderSyncPillOnly();
    }
  }

  async function postToApi(payload) {
    const apiUrl = getApiUrl();
    if (!apiUrl) {
      return { ok: false, unconfigured: true, error: "Live Research Desk endpoint is not connected yet." };
    }
    try {
      const resp = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        redirect: "follow",
        body: JSON.stringify(payload),
      });
      const json = await resp.json();
      return json || { ok: false, error: "Unexpected response from research desk." };
    } catch (err) {
      console.warn("Research Desk POST failed:", err);
      return { ok: false, networkError: true, error: "Could not reach the research desk right now. Check your connection and try again." };
    }
  }

  function renderSyncPillOnly() {
    const pill = document.getElementById("research-sync-pill");
    if (!pill) return;
    pill.innerHTML = buildSyncPillInner();
    pill.querySelector("[data-rd-refresh]")?.addEventListener("click", () => fetchLive(true));
  }

  function buildSyncPillInner() {
    const apiUrl = getApiUrl();
    if (!apiUrl) {
      return `<span class="rd-sync-dot snapshot"></span><span>Archive snapshot</span>`;
    }
    if (state.syncStatus === "syncing") {
      return `<span class="rd-sync-dot syncing"></span><span>Checking live updates…</span>`;
    }
    if (state.syncStatus === "live") {
      const ago = state.syncedAt ? ` · ${esc(formatShortDate(state.syncedAt))}` : "";
      return `<span class="rd-sync-dot live"></span><span>Live${ago}</span><button type="button" class="rd-refresh-btn" data-rd-refresh="1" title="Refresh live status">↻</button>`;
    }
    if (state.syncStatus === "error") {
      return `<span class="rd-sync-dot snapshot"></span><span>Showing snapshot</span><button type="button" class="rd-refresh-btn" data-rd-refresh="1" title="Retry live sync">↻</button>`;
    }
    return `<span class="rd-sync-dot snapshot"></span><span>Archive snapshot</span><button type="button" class="rd-refresh-btn" data-rd-refresh="1" title="Sync live status">↻</button>`;
  }

  // =========================================================================
  // Voting Actions (Requests & Open Frontiers)
  // =========================================================================

  async function voteRequest(reqId) {
    const votes = loadVotes();
    if (votes.requests[reqId]) {
      showToast("You already voted for this request ✓");
      return;
    }
    const target = state.requests.find((r) => r.id === reqId);
    if (!target) return;

    votes.requests[reqId] = true;
    saveVotes(votes);
    target.votes = (Number(target.votes) || 1) + 1;
    render();

    if (getApiUrl()) {
      const res = await postToApi({ action: "vote_request", requestId: reqId });
      if (res.ok && typeof res.votes === "number") {
        target.votes = res.votes;
        render();
        showToast("Vote added — Nathan will see it’s popular ✓");
      } else if (!res.ok) {
        showToast("Vote saved on this device ✓");
      }
    } else {
      showToast("Vote noted on this device ✓");
    }
  }

  async function voteFrontier(personId) {
    const person = state.peopleById[personId];
    if (!person) return;
    const votes = loadVotes();
    if (votes.frontiers[personId]) {
      showToast(`You already voted for ${person.name} ✓`);
      return;
    }

    votes.frontiers[personId] = true;
    saveVotes(votes);
    state.frontierVotes[personId] = (Number(state.frontierVotes[personId]) || 0) + 1;
    render();
    state.callbacks?.onDataUpdated?.();

    if (getApiUrl()) {
      const res = await postToApi({
        action: "vote_frontier",
        personId,
        personName: person.name,
      });
      if (res.ok && typeof res.votes === "number") {
        state.frontierVotes[personId] = res.votes;
        render();
        state.callbacks?.onDataUpdated?.();
        showToast(`Voted for ${person.name}’s frontier ✓`);
      } else {
        showToast("Vote noted on this device ✓");
      }
    } else {
      showToast(`Vote noted for ${person.name} ✓`);
    }
  }

  function getFrontierVoteCount(personId) {
    const base = Number(state.frontierVotes[personId]) || 0;
    if (hasVotedFrontier(personId) && state.syncStatus !== "live") {
      return Math.max(1, base);
    }
    return base;
  }

  function hasVotedFrontier(personId) {
    return Boolean(loadVotes().frontiers[personId]);
  }

  function getFrontierClues(personId) {
    return state.frontierClues[personId] || [];
  }

  // =========================================================================
  // Deep-Link Share Helper & Result Jump Resolution
  // =========================================================================

  function copyShareLink(hashFragment) {
    const base = window.location.href.split("#")[0];
    const url = `${base}#${hashFragment}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(
        () => showToast("Shareable link copied ✓"),
        () => fallbackCopy(url)
      );
    } else {
      fallbackCopy(url);
    }
  }

  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      showToast("Copied to clipboard ✓");
    } catch {
      showToast("Could not copy automatically");
    }
    ta.remove();
  }

  function resolveArchiveJump(type, id, customLabel = "") {
    if (!type || !id) return null;
    if (type === "person" && state.peopleById[id]) {
      const p = state.peopleById[id];
      return {
        label: customLabel || `View ${p.name} in Tree`,
        action: () => state.callbacks?.openPerson?.(id, true),
      };
    }
    if (type === "place" && state.placesById[id]) {
      const pl = state.placesById[id];
      return {
        label: customLabel || `View ${pl.name} on Map`,
        action: () => state.callbacks?.focusPlace?.(id),
      };
    }
    if (type === "artifact" && state.artifactsById[id]) {
      const a = state.artifactsById[id];
      return {
        label: customLabel || `Inspect ${a.title}`,
        action: () => state.callbacks?.openArtifact?.(id),
      };
    }
    if (type === "highlight" && state.highlightsById[id]) {
      const h = state.highlightsById[id];
      return {
        label: customLabel || `Read Highlight: ${h.title}`,
        action: () => state.callbacks?.focusHighlight?.(id),
      };
    }
    return null;
  }

  // =========================================================================
  // Rendering: Main Research Desk View
  // =========================================================================

  function getFrontierPeople() {
    return (state.data?.people || []).filter((p) => Boolean(p.researchNextStep));
  }

  function matchesSide(itemSide, filter) {
    if (!filter || filter === "all") return true;
    return itemSide === filter || itemSide === "both";
  }

  function renderLocalReceiptsBanner() {
    const mine = loadMySubmissions();
    if (!mine.length) return "";
    const heldLabel = state.config?.moderationEnabled
      ? "Your Recent Submissions · Awaiting Nathan’s Review"
      : "Your Recent Submissions · Held for Quick Privacy Check";
    const heldHint = state.config?.moderationEnabled
      ? "Only visible on this device until approved"
      : "Held privately until Nathan checks personal details";
    return `
      <section class="rd-pending-banner" aria-label="Your recently submitted items awaiting review">
        <div class="rd-pending-banner-head">
          <div class="rd-pending-eyebrow">
            <span class="rd-pending-dot"></span>
            <span>${esc(heldLabel)}</span>
          </div>
          <span class="rd-pending-hint">${esc(heldHint)}</span>
        </div>
        <div class="rd-pending-list">
          ${mine
            .map(
              (m) => `
            <div class="rd-pending-item">
              <div class="rd-pending-item-main">
                <span class="rd-id-chip">${esc(m.id)}</span>
                <strong class="rd-pending-item-title">${esc(m.kind === "clue" ? `Clue for ${m.parentTitle || m.parentId}` : m.title)}</strong>
                ${m.targetLabel ? `<span class="rd-pending-target">· ${esc(m.targetLabel)}</span>` : ""}
              </div>
              <div class="rd-pending-item-meta">
                <span>Sent ${esc(formatShortDate(m.submittedAt))}</span>
                <button type="button" class="rd-dismiss-receipt" data-dismiss-receipt="${esc(m.id)}" title="Dismiss local receipt">✕</button>
              </div>
            </div>
          `
            )
            .join("")}
        </div>
      </section>
    `;
  }

  function renderRequestCard(req, votedMap) {
    const st = STATUS_META[req.status] || STATUS_META.pending;
    const cat = CATEGORY_META[req.category] || CATEGORY_META.person;
    const side = SIDE_META[req.familySide] || SIDE_META.unsure;
    const hasVoted = Boolean(votedMap.requests[req.id]);

    const targetJump = resolveArchiveJump(req.targetType, req.targetId, req.targetLabel);
    const resultJump = req.status === "finished" ? resolveArchiveJump(req.resolvedLinkType, req.resolvedLinkId, req.resolvedLinkLabel) : null;
    const allClues = req.clues || [];

    const cluesHtml =
      req.knownClues || allClues.length
        ? `
          <div class="rd-clues-box">
            <div class="rd-clues-label">Family Clues &amp; Notes</div>
            ${req.knownClues ? `<p class="rd-clue-text">${esc(req.knownClues)}</p>` : ""}
            ${allClues
              .map(
                (c) => `
              <div class="rd-clue-entry">
                <p class="rd-clue-text">${esc(c.text)}</p>
                <div class="rd-clue-by">— ${esc(c.authorName || "Family Member")}${c.submittedAt ? ` · ${esc(formatShortDate(c.submittedAt))}` : ""}</div>
              </div>
            `
              )
              .join("")}
          </div>
        `
        : "";

    const updateHtml = req.nathanNote
      ? `
        <div class="rd-update-callout" style="border-left-color:${st.dot}">
          <div class="rd-update-eyebrow">
            <span>Nathan’s Research Update</span>
            ${req.updatedAt ? `<span>Updated ${esc(formatShortDate(req.updatedAt))}</span>` : ""}
          </div>
          <div class="rd-update-text">${esc(req.nathanNote)}</div>
        </div>
      `
      : "";

    const resultBannerHtml = resultJump
      ? `
        <div class="rd-result-banner">
          <div class="rd-result-copy">
            <span class="rd-result-check">✓</span>
            <span>Verified &amp; added to the family archive</span>
          </div>
          <button type="button" class="rd-result-btn" data-rd-jump-type="${esc(req.resolvedLinkType)}" data-rd-jump-id="${esc(req.resolvedLinkId)}">
            <span>${esc(resultJump.label)}</span>
            <span aria-hidden="true">→</span>
          </button>
        </div>
      `
      : "";

    return `
      <article class="rd-card status-${esc(req.status)}" data-request-id="${esc(req.id)}">
        <div class="rd-card-top">
          <div class="rd-card-badges">
            <span class="rd-status-pill" style="background:${st.bg};color:${st.ink};border-color:${st.border};" title="${esc(st.desc)}">
              <span class="rd-status-dot" style="background:${st.dot}"></span>
              <span>${esc(st.label)}</span>
            </span>
            <span class="rd-meta-pill">${esc(cat.short)}</span>
            <span class="rd-meta-pill">
              <span class="hl-side-dot" style="background:${side.dot}"></span>
              <span>${esc(side.label)}</span>
            </span>
          </div>
          <span class="rd-id-chip">${esc(req.id)}</span>
        </div>

        <h3 class="rd-card-title">${esc(req.title)}</h3>

        ${
          req.targetLabel
            ? targetJump
              ? `<div class="rd-target-row">
                   <button type="button" class="rd-target-chip is-link" data-rd-jump-type="${esc(req.targetType)}" data-rd-jump-id="${esc(req.targetId)}">
                     <span>Linked: ${esc(req.targetLabel)}</span>
                     <span aria-hidden="true">→</span>
                   </button>
                 </div>`
              : `<div class="rd-target-row"><span class="rd-target-chip">Focus: ${esc(req.targetLabel)}</span></div>`
            : ""
        }

        <p class="rd-card-details">${esc(req.details)}</p>

        ${cluesHtml}
        ${updateHtml}
        ${resultBannerHtml}

        <div class="rd-card-footer">
          <div class="rd-card-actions">
            <button type="button" class="rd-vote-btn ${hasVoted ? "voted" : ""}" data-vote-req="${esc(req.id)}" aria-pressed="${hasVoted ? "true" : "false"}" title="${hasVoted ? "You already voted" : "Upvote this research request"}">
              <span class="rd-vote-arrow">▲</span>
              <span>${hasVoted ? "Voted" : "Me too"}</span>
              <span class="rd-vote-count">${Number(req.votes) || 1}</span>
            </button>
            <button type="button" class="rd-action-pill" data-clue-req="${esc(req.id)}">+ Add a Clue</button>
            <button type="button" class="rd-action-pill rd-share-pill" data-share-hash="research=${esc(req.id)}" title="Copy direct link to this request">Copy Link</button>
          </div>
          <div class="rd-card-byline">
            Requested by <strong>${esc(req.requesterName || "Family Member")}</strong>${req.submittedAt ? ` · ${esc(formatShortDate(req.submittedAt))}` : ""}
          </div>
        </div>
      </article>
    `;
  }

  function renderRequestsSubView() {
    const allReqs = state.requests || [];
    const votedMap = loadVotes();

    const sideCounts = {
      all: allReqs.length,
      nathan: allReqs.filter((r) => matchesSide(r.familySide, "nathan")).length,
      megan: allReqs.filter((r) => matchesSide(r.familySide, "megan")).length,
    };

    const sideFiltered = allReqs.filter((r) => matchesSide(r.familySide, state.sideFilter));
    const statusCounts = { all: sideFiltered.length };
    STATUS_ORDER.forEach((st) => {
      if (st !== "all") statusCounts[st] = sideFiltered.filter((r) => r.status === st).length;
    });

    const visible = sideFiltered
      .filter((r) => state.statusFilter === "all" || r.status === state.statusFilter)
      .slice()
      .sort((a, b) => {
        if (state.sortMode === "votes") {
          const dv = (Number(b.votes) || 1) - (Number(a.votes) || 1);
          if (dv !== 0) return dv;
        }
        if (state.sortMode === "newest") {
          return String(b.submittedAt || "").localeCompare(String(a.submittedAt || ""));
        }
        return String(b.updatedAt || b.submittedAt || "").localeCompare(String(a.updatedAt || a.submittedAt || ""));
      });

    const frontierCount = getFrontierPeople().length;

    const controlsHtml = `
      <div class="rd-controls">
        <div class="side-filter-strip">
          <div class="segmented-pill" role="tablist" aria-label="Filter requests by family side">
            ${[
              { id: "all", label: "All Families", count: sideCounts.all },
              { id: "nathan", label: "Nathan’s Side", count: sideCounts.nathan },
              { id: "megan", label: "Megan’s Side", count: sideCounts.megan },
            ]
              .map(
                (it) =>
                  `<button type="button" class="seg-btn ${state.sideFilter === it.id ? "active" : ""}" data-rd-side="${it.id}" role="tab" aria-selected="${state.sideFilter === it.id ? "true" : "false"}">${it.label}<span class="side-chip-count">${it.count}</span></button>`
              )
              .join("")}
          </div>
        </div>

        <div class="filter-strip rd-status-strip" role="tablist" aria-label="Filter requests by status">
          ${STATUS_ORDER.map((stId) => {
            const meta = STATUS_META[stId];
            const active = state.statusFilter === stId;
            return `
              <button type="button" class="filter-chip rd-status-chip ${active ? "active" : ""}" data-rd-status="${stId}" role="tab" aria-selected="${active ? "true" : "false"}">
                ${stId !== "all" ? `<span class="hl-chip-dot" style="background:${meta.dot}"></span>` : ""}
                <span>${esc(meta.label)}</span>
                <span class="side-chip-count">${statusCounts[stId] || 0}</span>
              </button>
            `;
          }).join("")}
        </div>

        ${
          allReqs.length > 1
            ? `<div class="rd-sort-bar">
                 <span class="rd-sort-summary">Showing <strong>${visible.length}</strong> ${visible.length === 1 ? "request" : "requests"}</span>
                 <label class="rd-sort-label">
                   <span>Sort:</span>
                   <select id="rd-sort-select" class="rd-sort-select" aria-label="Sort requests">
                     <option value="votes" ${state.sortMode === "votes" ? "selected" : ""}>Most Voted</option>
                     <option value="updated" ${state.sortMode === "updated" ? "selected" : ""}>Recently Updated</option>
                     <option value="newest" ${state.sortMode === "newest" ? "selected" : ""}>Newest First</option>
                   </select>
                 </label>
               </div>`
            : ""
        }
      </div>
    `;

    let listHtml = "";
    if (visible.length) {
      listHtml = `<div class="rd-cards-grid">${visible.map((r) => renderRequestCard(r, votedMap)).join("")}</div>`;
    } else if (allReqs.length === 0) {
      listHtml = `
        <div class="rd-empty-card">
          <div class="rd-empty-eyebrow">Community Research Queue</div>
          <h3>Be the first to suggest a line of enquiry</h3>
          <p>Curious about a specific relative, an ancestral village, a wartime mystery, or have a family story to check against primary records? Submit a request below and follow every step from <strong>Pending</strong> to <strong>Finished</strong>.</p>
          <div class="rd-empty-actions">
            <button type="button" class="btn-dark-pill" data-rd-open-modal="1">+ Submit a Research Request</button>
            ${
              frontierCount
                ? `<button type="button" class="btn-light-pill" data-rd-subview="frontiers">Explore ${frontierCount} Open Frontiers →</button>`
                : ""
            }
          </div>
        </div>
      `;
    } else {
      listHtml = `
        <div class="rd-empty-card">
          <h3>No requests match this filter</h3>
          <p>Try switching status or family side to see all ${allReqs.length} approved research requests.</p>
          <div class="rd-empty-actions">
            <button type="button" class="btn-dark-pill" data-rd-reset-filters="1">Show all requests</button>
          </div>
        </div>
      `;
    }

    return `${renderLocalReceiptsBanner()}${controlsHtml}${listHtml}`;
  }

  function renderFrontiersSubView() {
    const frontiers = getFrontierPeople();
    const votedMap = loadVotes();

    const sideCounts = {
      all: frontiers.length,
      nathan: frontiers.filter((p) => matchesSide(p.side || "nathan", "nathan")).length,
      megan: frontiers.filter((p) => matchesSide(p.side || "nathan", "megan")).length,
    };

    const visible = frontiers
      .filter((p) => matchesSide(p.side || "nathan", state.sideFilter))
      .slice()
      .sort((a, b) => {
        if (state.frontierSort === "votes") {
          const dv = getFrontierVoteCount(b.id) - getFrontierVoteCount(a.id);
          if (dv !== 0) return dv;
        }
        return (a.generation || 99) - (b.generation || 99);
      });

    const getBranchHex = (p) => state.callbacks?.getBranchColor?.(p) || "#EFE9DC";

    return `
      ${renderLocalReceiptsBanner()}
      <div class="rd-controls">
        <div class="side-filter-strip">
          <div class="segmented-pill" role="tablist" aria-label="Filter open frontiers by family side">
            ${[
              { id: "all", label: "All Frontiers", count: sideCounts.all },
              { id: "nathan", label: "Nathan’s Side", count: sideCounts.nathan },
              { id: "megan", label: "Megan’s Side", count: sideCounts.megan },
            ]
              .map(
                (it) =>
                  `<button type="button" class="seg-btn ${state.sideFilter === it.id ? "active" : ""}" data-rd-side="${it.id}" role="tab" aria-selected="${state.sideFilter === it.id ? "true" : "false"}">${it.label}<span class="side-chip-count">${it.count}</span></button>`
              )
              .join("")}
          </div>
        </div>
        <div class="rd-sort-bar">
          <span class="rd-sort-summary"><strong>${visible.length}</strong> active end-of-line archival frontiers — vote which brick wall Nathan tackles next</span>
          <label class="rd-sort-label">
            <span>Sort:</span>
            <select id="rd-frontier-sort" class="rd-sort-select" aria-label="Sort frontiers">
              <option value="votes" ${state.frontierSort === "votes" ? "selected" : ""}>Most Voted</option>
              <option value="generation" ${state.frontierSort === "generation" ? "selected" : ""}>Closest Generation</option>
            </select>
          </label>
        </div>
      </div>

      <div class="rd-cards-grid">
        ${visible
          .map((p) => {
            const rns = p.researchNextStep || {};
            const sideInfo = SIDE_META[p.side || "nathan"] || SIDE_META.nathan;
            const voteCount = getFrontierVoteCount(p.id);
            const hasVoted = Boolean(votedMap.frontiers[p.id]);
            const clues = getFrontierClues(p.id);

            return `
              <article class="rd-card rd-frontier-card" data-frontier-id="${esc(p.id)}">
                <div class="rd-frontier-head">
                  <div class="monogram-badge" style="width:42px;height:42px;font-size:15px;background:${getBranchHex(p)};">
                    ${esc(initials(p.name))}
                  </div>
                  <div style="min-width:0;flex:1;">
                    <div class="rd-frontier-person-row">
                      <button type="button" class="rd-frontier-person-link" data-rd-jump-type="person" data-rd-jump-id="${esc(p.id)}">${esc(p.name)}</button>
                      <span class="rd-meta-pill">Gen ${esc(p.generation || "?")}</span>
                      <span class="rd-meta-pill">
                        <span class="hl-side-dot" style="background:${sideInfo.dot}"></span>
                        <span>${esc(sideInfo.label)}</span>
                      </span>
                    </div>
                    <div class="rd-frontier-sub">${esc([p.lifespan, p.primaryPlace].filter(Boolean).join(" · "))}</div>
                  </div>
                </div>

                <div class="rd-frontier-body">
                  <div class="rf-top-row">
                    <span class="rf-eyebrow">Next Record Needed</span>
                    ${rns.badge ? `<span class="rf-badge">${esc(rns.badge)}</span>` : ""}
                  </div>
                  <h3 class="rf-headline">${esc(rns.headline)}</h3>
                  ${rns.citation ? `<div class="rf-citation">${esc(rns.citation)}</div>` : ""}
                  ${rns.unlocks ? `<p class="rf-unlocks">${esc(rns.unlocks)}</p>` : ""}
                </div>

                ${
                  clues.length
                    ? `<div class="rd-clues-box">
                         <div class="rd-clues-label">Family Clues Shared (${clues.length})</div>
                         ${clues
                           .map(
                             (c) => `
                           <div class="rd-clue-entry">
                             <p class="rd-clue-text">${esc(c.text)}</p>
                             <div class="rd-clue-by">— ${esc(c.authorName || "Family Member")}${c.submittedAt ? ` · ${esc(formatShortDate(c.submittedAt))}` : ""}</div>
                           </div>
                         `
                           )
                           .join("")}
                       </div>`
                    : ""
                }

                <div class="rd-card-footer">
                  <div class="rd-card-actions">
                    <button type="button" class="rd-vote-btn ${hasVoted ? "voted" : ""}" data-vote-frontier="${esc(p.id)}" aria-pressed="${hasVoted ? "true" : "false"}">
                      <span class="rd-vote-arrow">▲</span>
                      <span>${hasVoted ? "Voted Next" : "Vote Next"}</span>
                      <span class="rd-vote-count">${voteCount}</span>
                    </button>
                    <button type="button" class="rd-action-pill" data-clue-frontier="${esc(p.id)}">+ I Have a Clue</button>
                    <button type="button" class="rd-action-pill" data-rd-jump-type="person" data-rd-jump-id="${esc(p.id)}">Open in Tree →</button>
                  </div>
                </div>
              </article>
            `;
          })
          .join("")}
      </div>
    `;
  }

  function render() {
    const root = document.getElementById("research-root");
    if (!root || !state.data) return;

    // Update top sticky sub-view segmented pill counts
    const reqTabBtn = document.querySelector('[data-research-mode="requests"]');
    const frTabBtn = document.querySelector('[data-research-mode="frontiers"]');
    const frontierCount = getFrontierPeople().length;
    if (reqTabBtn) {
      reqTabBtn.classList.toggle("active", state.subView === "requests");
      reqTabBtn.innerHTML = `Requests${state.requests.length ? `<span class="side-chip-count">${state.requests.length}</span>` : ""}`;
    }
    if (frTabBtn) {
      frTabBtn.classList.toggle("active", state.subView === "frontiers");
      frTabBtn.innerHTML = `Open Frontiers<span class="side-chip-count">${frontierCount}</span>`;
    }

    const introSub =
      state.subView === "frontiers"
        ? "These are the verified end-of-line brick walls across both family trees. Vote on which ancestor Nathan should tackle next, or drop a family clue if something rings a bell."
        : "Suggest an ancestor, village, wartime lead, or family rumour for Nathan to research using primary records — and follow live progress from Pending to Finished.";

    const lim = getEffectiveLimits();
    const isBlocked = Boolean(lim && !lim.acceptingRequests);
    const ctaClass = isBlocked
      ? "btn-light-pill rd-primary-cta rd-cta-paused"
      : "btn-dark-pill rd-primary-cta";
    const ctaLabel = !isBlocked
      ? "+ Submit a Research Request"
      : lim.pauseReason === "daily_limit_reached"
      ? "Daily Limit Reached — Opens Tomorrow"
      : lim.pauseReason === "submissions_paused"
      ? "Requests Briefly Paused"
      : "Queue Full — Check Back Soon";

    root.innerHTML = `
      <header class="hl-intro rd-intro">
        <div class="hl-eyebrow">Family Research Desk · Collaborative Queue</div>
        <h1>Research Requests &amp; Open Frontiers</h1>
        <p>${esc(introSub)}</p>
        <div class="rd-hero-actions">
          <button type="button" class="${ctaClass}" data-rd-open-modal="1">
            <span>${esc(ctaLabel)}</span>
          </button>
          <button type="button" class="btn-light-pill" data-share-hash="request" title="Copy direct link to the submission form">
            <span>Copy Form Link</span>
          </button>
          ${buildQuotaPillHtml()}
          <div id="research-sync-pill" class="rd-sync-pill">${buildSyncPillInner()}</div>
        </div>
      </header>

      ${state.subView === "frontiers" ? renderFrontiersSubView() : renderRequestsSubView()}
    `;

    bindViewEvents(root);
  }

  function bindViewEvents(root) {
    root.querySelectorAll("[data-rd-open-modal]").forEach((btn) => {
      btn.addEventListener("click", () => openRequestModal());
    });

    root.querySelectorAll("[data-rd-subview]").forEach((btn) => {
      btn.addEventListener("click", () => setSubView(btn.getAttribute("data-rd-subview")));
    });

    root.querySelectorAll("[data-rd-side]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sideFilter = btn.getAttribute("data-rd-side");
        render();
      });
    });

    root.querySelectorAll("[data-rd-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.statusFilter = btn.getAttribute("data-rd-status");
        render();
      });
    });

    root.querySelectorAll("[data-rd-reset-filters]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sideFilter = "all";
        state.statusFilter = "all";
        render();
      });
    });

    root.querySelector("#rd-sort-select")?.addEventListener("change", (e) => {
      state.sortMode = e.target.value;
      render();
    });

    root.querySelector("#rd-frontier-sort")?.addEventListener("change", (e) => {
      state.frontierSort = e.target.value;
      render();
    });

    root.querySelectorAll("[data-rd-refresh]").forEach((btn) => {
      btn.addEventListener("click", () => fetchLive(true));
    });

    root.querySelectorAll("[data-vote-req]").forEach((btn) => {
      btn.addEventListener("click", () => voteRequest(btn.getAttribute("data-vote-req")));
    });

    root.querySelectorAll("[data-vote-frontier]").forEach((btn) => {
      btn.addEventListener("click", () => voteFrontier(btn.getAttribute("data-vote-frontier")));
    });

    root.querySelectorAll("[data-clue-req]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rid = btn.getAttribute("data-clue-req");
        const req = state.requests.find((r) => r.id === rid);
        openClueModal("request", rid, req?.title || rid);
      });
    });

    root.querySelectorAll("[data-clue-frontier]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.getAttribute("data-clue-frontier");
        const p = state.peopleById[pid];
        openClueModal("frontier", pid, p?.name || pid);
      });
    });

    root.querySelectorAll("[data-share-hash]").forEach((btn) => {
      btn.addEventListener("click", () => copyShareLink(btn.getAttribute("data-share-hash")));
    });

    root.querySelectorAll("[data-dismiss-receipt]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-dismiss-receipt");
        saveMySubmissions(loadMySubmissions().filter((x) => x.id !== id));
        render();
      });
    });

    root.querySelectorAll("[data-rd-jump-type]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const type = btn.getAttribute("data-rd-jump-type");
        const id = btn.getAttribute("data-rd-jump-id");
        const jump = resolveArchiveJump(type, id);
        jump?.action?.();
      });
    });
  }

  // =========================================================================
  // Smart Request Submission Modal (with Already-in-Archive Live Search)
  // =========================================================================

  function searchArchiveMatches(query, activeCategory = "person") {
    const q = String(query || "").trim().toLowerCase();
    if (q.length < 2 || !state.data) return [];
    const personMatches = [];
    const placeMatches = [];

    (state.data.people || []).forEach((p) => {
      const nameLow = String(p.name || "").toLowerCase();
      const hay = `${nameLow} ${p.lifespan || ""} ${p.primaryPlace || ""} ${p.occupation || ""}`.toLowerCase();
      if (hay.includes(q)) {
        const rank = nameLow.startsWith(q) ? 0 : nameLow.includes(q) ? 1 : 2;
        personMatches.push({
          rank,
          type: "person",
          id: p.id,
          label: `${p.name}${p.lifespan ? ` (${p.lifespan})` : ""}`,
          sub: [p.primaryPlace, `Gen ${p.generation || "?"}`].filter(Boolean).join(" · "),
          side: p.side || "nathan",
        });
      }
    });

    (state.data.places || []).forEach((pl) => {
      const nameLow = String(pl.name || "").toLowerCase();
      const hay = `${nameLow} ${pl.county || ""} ${pl.region || ""} ${pl.country || ""}`.toLowerCase();
      if (hay.includes(q)) {
        const rank = nameLow.startsWith(q) ? 0 : nameLow.includes(q) ? 1 : 2;
        const linkedPeople = (pl.personIds || []).map((pid) => state.peopleById[pid]).filter(Boolean);
        const sides = new Set(linkedPeople.map((x) => x.side || "nathan"));
        const inferredSide = sides.size > 1 ? "both" : sides.size === 1 ? Array.from(sides)[0] : "unsure";
        placeMatches.push({
          rank,
          type: "place",
          id: pl.id,
          label: pl.name,
          sub: [pl.county || pl.region || pl.country, pl.era].filter(Boolean).join(" · "),
          side: inferredSide,
        });
      }
    });

    personMatches.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));
    placeMatches.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));

    // Guarantee balanced slots so busy parishes never hide Place results (and prioritize Places for "Town / Area")
    const primary = activeCategory === "place" ? placeMatches : personMatches;
    const secondary = activeCategory === "place" ? personMatches : placeMatches;
    const primaryQuota = Math.min(primary.length, secondary.length ? 4 : 6);
    const secondaryQuota = Math.min(secondary.length, 6 - primaryQuota);
    const extraPrimary = Math.min(primary.length - primaryQuota, 6 - primaryQuota - secondaryQuota);

    return [
      ...primary.slice(0, primaryQuota + extraPrimary),
      ...secondary.slice(0, secondaryQuota),
    ];
  }

  function findSimilarExistingRequests(query) {
    const q = String(query || "").trim().toLowerCase();
    if (q.length < 3 || !state.requests.length) return [];
    const words = q.split(/\s+/).filter((w) => w.length >= 3);
    if (!words.length) return [];
    return state.requests
      .filter((r) => {
        const hay = `${r.title} ${r.targetLabel || ""} ${r.details || ""}`.toLowerCase();
        return words.some((w) => hay.includes(w));
      })
      .slice(0, 2);
  }

  function renderModalQuotaPaused(modal, lim, prefill = {}) {
    let eyebrow = "Research Queue · Temporarily Full";
    let headline = "The Research Queue Is Full Right Now";
    let body =
      "To keep every investigation thorough and checked against primary records, we keep up to " +
      `${lim.maxOpenRequests} active requests in the queue at once. As soon as one finishes, a fresh slot opens automatically.`;

    if (lim.pauseReason === "daily_limit_reached") {
      eyebrow = "Daily Queue Limit Reached";
      headline = "Today’s Research Slots Are Filled";
      body =
        `We accept up to ${lim.maxDailyRequests} new research requests per day so every question gets proper archival research. ` +
        "Fresh slots open again automatically at midnight UK time.";
    } else if (lim.pauseReason === "submissions_paused") {
      eyebrow = "Research Desk Catching Up";
      headline = "New Requests Are Briefly Paused";
      body =
        "Nathan is currently catching up on existing research requests. Please check back soon — fresh slots will reopen shortly.";
    }

    const stats = [];
    if (lim.maxOpenRequests > 0) {
      stats.push(`Active in queue: <strong>${lim.openRequests} / ${lim.maxOpenRequests}</strong>`);
    }
    if (lim.maxDailyRequests > 0) {
      stats.push(`Submitted today (UK): <strong>${lim.dailyRequestsUsed} / ${lim.maxDailyRequests}</strong>`);
    }

    const prefillNote = prefill?.targetLabel
      ? `<div class="rd-attached-pill" style="margin:0 auto 14px;justify-content:center;"><span>Saved interest: <strong>${esc(prefill.targetLabel)}</strong></span></div>`
      : "";

    modal.setAttribute("aria-label", headline);
    modal.innerHTML = `
      <div class="editor-box rd-modal-box rd-paused-box" style="max-width:460px;text-align:center;">
        <div class="rd-paused-icon" aria-hidden="true">⏳</div>
        <div class="rd-modal-eyebrow">${esc(eyebrow)}</div>
        <h2 class="editor-title" style="margin:6px 0 10px;">${esc(headline)}</h2>
        ${prefillNote}
        <p style="font-size:13.5px;color:var(--ink-soft);margin:0 0 14px;line-height:1.6;">${esc(body)}</p>
        ${stats.length ? `<div class="rd-paused-stats">${stats.join(" · ")}</div>` : ""}
        <p style="font-size:12.5px;color:var(--ink-muted);margin:0 0 20px;line-height:1.55;">
          In the meantime, you can still <strong>upvote existing requests (▲ Me too)</strong> or <strong>add a family clue</strong> on any open request or frontier.
        </p>
        <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn-light-pill" id="rd-paused-refresh">Check Again</button>
          <button type="button" class="btn-dark-pill" id="rd-paused-board">Browse Open Queue</button>
          <button type="button" class="btn-light-pill" id="rd-paused-close">Close</button>
        </div>
      </div>
    `;

    modal.querySelector("#rd-paused-close")?.addEventListener("click", closeModal);
    modal.querySelector("#rd-paused-board")?.addEventListener("click", () => {
      closeModal();
      state.subView = "requests";
      state.callbacks?.switchView?.("research");
      render();
    });
    modal.querySelector("#rd-paused-refresh")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = "Checking…";
      await fetchLive(true);
      const nextLim = getEffectiveLimits();
      if (!nextLim || nextLim.acceptingRequests) {
        openRequestModal(prefill);
      } else {
        renderModalQuotaPaused(modal, nextLim, prefill);
        showToast("Still full for now — check back soon");
      }
    });
    modal.classList.add("open");
  }

  function openRequestModal(prefill = {}) {
    const modal = document.getElementById("research-modal");
    if (!modal) return;

    const currentLimits = getEffectiveLimits();
    if (currentLimits && !currentLimits.acceptingRequests) {
      renderModalQuotaPaused(modal, currentLimits, prefill);
      return;
    }

    modal.setAttribute("aria-label", "Submit a Research Request");

    const category = CATEGORY_META[prefill.category] ? prefill.category : "person";
    const familySide = SIDE_META[prefill.familySide] ? prefill.familySide : "unsure";
    const attached =
      prefill.targetId && prefill.targetLabel
        ? {
            type: prefill.targetType || (category === "place" ? "place" : "person"),
            id: prefill.targetId,
            label: prefill.targetLabel,
          }
        : null;

    state.modalFormState = { category, attached, openedAt: Date.now() };
    const catMeta = CATEGORY_META[category];

    modal.innerHTML = `
      <div class="editor-box rd-modal-box">
        <div class="rd-modal-head">
          <div>
            <div class="rd-modal-eyebrow">Wilson &amp; Garfield Research Desk</div>
            <h2 class="editor-title" style="margin:2px 0 0;">Submit a Research Request</h2>
          </div>
          <button type="button" class="drawer-close" id="rd-modal-close" style="position:static;" title="Close">✕</button>
        </div>

        <form id="rd-submit-form" novalidate>
          <!-- Invisible spam honeypot -->
          <div class="rd-hp-wrap" aria-hidden="true">
            <label for="rd-hp-input">Website</label>
            <input id="rd-hp-input" name="website_url" type="text" tabindex="-1" autocomplete="off" />
          </div>

          <div class="form-field">
            <label>What kind of request is this?</label>
            <div class="rd-cat-pills" role="radiogroup" aria-label="Request category">
              ${Object.entries(CATEGORY_META)
                .map(
                  ([key, meta]) => `
                <button type="button" class="rd-cat-pill ${key === category ? "active" : ""}" data-pick-cat="${key}">${esc(meta.label)}</button>
              `
                )
                .join("")}
            </div>
            <input type="hidden" name="category" id="rd-cat-input" value="${esc(category)}" />
          </div>

          <div class="form-field">
            <label for="rd-archive-search">Link to an ancestor or place already in the archive <span class="rd-opt-tag">(Optional)</span></label>
            <div id="rd-attached-wrap"></div>
            <div class="rd-smart-search-wrap" id="rd-search-wrap">
              <input id="rd-archive-search" type="text" placeholder="Type a name or parish (e.g. Stanley Wilson, Cervaro, Bridlington)…" autocomplete="off" />
              <div id="rd-archive-matches" class="rd-archive-matches" style="display:none;"></div>
            </div>
          </div>

          <div class="form-grid">
            <div class="form-field full">
              <label for="rd-title-input">Short Title / Question *</label>
              <input id="rd-title-input" name="title" required maxlength="140" placeholder="${esc(catMeta.titlePlaceholder)}" value="${esc(prefill.title || "")}" />
              <div id="rd-dup-hint" class="rd-dup-hint" style="display:none;"></div>
            </div>

            <div class="form-field full">
              <label for="rd-side-select">Which side of the family?</label>
              <select id="rd-side-select" name="familySide">
                <option value="unsure" ${familySide === "unsure" ? "selected" : ""}>Not sure / General</option>
                <option value="nathan" ${familySide === "nathan" ? "selected" : ""}>Nathan’s Side (Wilson, Thomas, Allison, Webb)</option>
                <option value="megan" ${familySide === "megan" ? "selected" : ""}>Megan’s Side (Garfield, Canale, Clarke, Jarvis)</option>
                <option value="both" ${familySide === "both" ? "selected" : ""}>Both Families</option>
              </select>
            </div>

            <div class="form-field full">
              <label for="rd-details-input">What would you like Nathan to look into? *</label>
              <textarea id="rd-details-input" name="details" rows="3" required maxlength="1400" placeholder="${esc(catMeta.detailsPlaceholder)}">${esc(prefill.details || "")}</textarea>
            </div>

            <div class="form-field full">
              <label for="rd-clues-input">Any clues, dates, or family stories you already know? <span class="rd-opt-tag">(Optional)</span></label>
              <textarea id="rd-clues-input" name="knownClues" rows="2" maxlength="900" placeholder="e.g. Roughly when they lived, a street name, sibling’s name, workplace, or old family rumour…"></textarea>
            </div>

            <div class="form-field">
              <label for="rd-name-input">Your Name <span class="rd-opt-tag">(Shown on card)</span></label>
              <input id="rd-name-input" name="requesterName" maxlength="70" placeholder="e.g. Auntie Sue (optional)" />
            </div>

            <div class="form-field">
              <label for="rd-email-input">Your Email <span class="rd-private-tag">🔒 Private to Nathan</span></label>
              <input id="rd-email-input" name="requesterEmail" type="email" maxlength="140" placeholder="Optional — never shown publicly" />
            </div>

            <div class="form-field full" id="rd-passcode-field" style="${state.config?.passcodeRequired ? "" : "display:none;"}">
              <label for="rd-passcode-input">Family Passcode * <span class="rd-opt-tag">${loadSavedPasscode() ? "(Saved on this device)" : "(Remembered after first use)"}</span></label>
              <input id="rd-passcode-input" name="passcode" type="text" maxlength="60" autocomplete="off" placeholder="Enter the family codeword (ask Nathan if needed)" value="${esc(loadSavedPasscode())}" />
            </div>
          </div>

          <div class="rd-privacy-note">
            <strong>Privacy reminder:</strong> Please don’t include home addresses, phone numbers, or full birthdates of living people — clean requests appear live on the Research Desk straight away (items with personal contact details are held automatically for privacy).
          </div>

          ${buildModalQuotaBarHtml()}

          <div id="rd-form-error" class="rd-form-error" style="display:none;"></div>

          <div class="rd-modal-footer">
            <button type="button" class="btn-light-pill" id="rd-modal-cancel">Cancel</button>
            <button type="submit" class="btn-dark-pill" id="rd-submit-btn">Submit Research Request</button>
          </div>
        </form>
      </div>
    `;

    const renderAttachedChip = () => {
      const wrap = modal.querySelector("#rd-attached-wrap");
      const searchWrap = modal.querySelector("#rd-search-wrap");
      const att = state.modalFormState?.attached;
      if (!wrap || !searchWrap) return;
      if (att) {
        wrap.innerHTML = `
          <div class="rd-attached-pill">
            <span>Linked ${esc(att.type === "place" ? "Place" : "Ancestor")}: <strong>${esc(att.label)}</strong></span>
            <button type="button" class="rd-attached-clear" id="rd-clear-attached" title="Remove link">✕</button>
          </div>
        `;
        searchWrap.style.display = "none";
        wrap.querySelector("#rd-clear-attached")?.addEventListener("click", () => {
          state.modalFormState.attached = null;
          renderAttachedChip();
          modal.querySelector("#rd-archive-search")?.focus();
        });
      } else {
        wrap.innerHTML = "";
        searchWrap.style.display = "block";
      }
    };

    renderAttachedChip();

    modal.querySelector("#rd-modal-close")?.addEventListener("click", closeModal);
    modal.querySelector("#rd-modal-cancel")?.addEventListener("click", closeModal);

    modal.querySelectorAll("[data-pick-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextCat = btn.getAttribute("data-pick-cat");
        state.modalFormState.category = nextCat;
        modal.querySelector("#rd-cat-input").value = nextCat;
        modal.querySelectorAll("[data-pick-cat]").forEach((b) => b.classList.toggle("active", b === btn));
        const meta = CATEGORY_META[nextCat] || CATEGORY_META.person;
        const ti = modal.querySelector("#rd-title-input");
        const di = modal.querySelector("#rd-details-input");
        if (ti) ti.placeholder = meta.titlePlaceholder;
        if (di) di.placeholder = meta.detailsPlaceholder;
      });
    });

    // Smart "Already in Archive" search
    const searchInput = modal.querySelector("#rd-archive-search");
    const matchesBox = modal.querySelector("#rd-archive-matches");
    const renderArchiveMatches = () => {
      const matches = searchArchiveMatches(searchInput?.value || "", state.modalFormState?.category || "person");
      if (!matches.length) {
        matchesBox.style.display = "none";
        matchesBox.innerHTML = "";
        return;
      }
      matchesBox.style.display = "block";
      matchesBox.innerHTML = `
        <div class="rd-matches-header">Already in the archive — view now or link to your request:</div>
        ${matches
          .map(
            (m, idx) => `
          <div class="rd-match-row">
            <div style="min-width:0;flex:1;">
              <div class="rd-match-title">${esc(m.label)}</div>
              <div class="rd-match-sub">${esc(m.type === "place" ? "Place" : "Ancestor")}${m.sub ? ` · ${esc(m.sub)}` : ""}</div>
            </div>
            <div class="rd-match-btns">
              <button type="button" class="rd-mini-btn" data-match-view="${idx}">View</button>
              <button type="button" class="rd-mini-btn primary" data-match-attach="${idx}">Attach</button>
            </div>
          </div>
        `
          )
          .join("")}
      `;
      matchesBox.querySelectorAll("[data-match-attach]").forEach((b) => {
        b.addEventListener("click", () => {
          const item = matches[Number(b.getAttribute("data-match-attach"))];
          if (!item) return;
          state.modalFormState.attached = { type: item.type, id: item.id, label: item.label };
          const sideSel = modal.querySelector("#rd-side-select");
          if (sideSel && sideSel.value === "unsure" && SIDE_META[item.side]) {
            sideSel.value = item.side;
          }
          searchInput.value = "";
          matchesBox.style.display = "none";
          renderAttachedChip();
        });
      });
      matchesBox.querySelectorAll("[data-match-view]").forEach((b) => {
        b.addEventListener("click", () => {
          const item = matches[Number(b.getAttribute("data-match-view"))];
          if (!item) return;
          closeModal();
          const jump = resolveArchiveJump(item.type, item.id);
          jump?.action?.();
        });
      });
    };
    searchInput?.addEventListener("input", renderArchiveMatches);
    modal.querySelectorAll("[data-pick-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (searchInput?.value?.trim()) renderArchiveMatches();
      });
    });

    // Duplicate-request soft hint while typing title
    const titleInput = modal.querySelector("#rd-title-input");
    const dupBox = modal.querySelector("#rd-dup-hint");
    titleInput?.addEventListener("input", () => {
      const dups = findSimilarExistingRequests(titleInput.value);
      if (!dups.length) {
        dupBox.style.display = "none";
        return;
      }
      dupBox.style.display = "block";
      dupBox.innerHTML = `
        <span>Similar request already open:</span>
        ${dups
          .map(
            (d) =>
              `<button type="button" class="rd-dup-link" data-jump-req="${esc(d.id)}">${esc(d.id)}: ${esc(d.title)}</button>`
          )
          .join(" ")}
      `;
      dupBox.querySelectorAll("[data-jump-req]").forEach((b) => {
        b.addEventListener("click", () => {
          const rid = b.getAttribute("data-jump-req");
          closeModal();
          state.callbacks?.switchView?.("research");
          focusRequest(rid);
        });
      });
    });

    // Form submit
    modal.querySelector("#rd-submit-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = modal.querySelector("#rd-form-error");
      const btn = modal.querySelector("#rd-submit-btn");
      const fd = new FormData(e.target);

      const title = String(fd.get("title") || "").trim();
      const details = String(fd.get("details") || "").trim();
      if (!title || !details) {
        errBox.textContent = "Please add a short title and a brief note on what you’d like researched.";
        errBox.style.display = "block";
        return;
      }
      errBox.style.display = "none";

      const att = state.modalFormState?.attached;
      const enteredPasscode = String(fd.get("passcode") || "").trim();
      const payload = {
        action: "submit_request",
        website_url: String(fd.get("website_url") || ""),
        passcode: enteredPasscode || loadSavedPasscode(),
        category: String(fd.get("category") || "person"),
        familySide: String(fd.get("familySide") || "unsure"),
        title,
        details,
        knownClues: String(fd.get("knownClues") || "").trim(),
        targetType: att?.type || "",
        targetId: att?.id || "",
        targetLabel: att?.label || "",
        requesterName: String(fd.get("requesterName") || "").trim() || "Family Member",
        requesterEmail: String(fd.get("requesterEmail") || "").trim(),
      };

      btn.disabled = true;
      btn.textContent = "Sending…";
      const res = await postToApi(payload);

      if (res.ok) {
        if (payload.passcode) savePasscode(payload.passcode);
        if (res.limits && typeof res.limits === "object") {
          state.limits = { ...res.limits };
        }
        const assignedId = res.id || `LOCAL-${Date.now().toString().slice(-4)}`;
        const isLiveNow = res.moderated === false;
        if (isLiveNow) {
          const liveReq = res.request || {
            id: assignedId,
            status: "pending",
            familySide: payload.familySide,
            category: payload.category,
            title: payload.title,
            details: payload.details,
            knownClues: payload.knownClues,
            targetType: payload.targetType,
            targetId: payload.targetId,
            targetLabel: payload.targetLabel,
            requesterName: payload.requesterName,
            votes: 1,
            nathanNote: "",
            resolvedLinkType: "",
            resolvedLinkId: "",
            resolvedLinkLabel: "",
            submittedAt: res.submittedAt || new Date().toISOString(),
            updatedAt: res.submittedAt || new Date().toISOString(),
            clues: [],
          };
          state.requests = [liveReq, ...state.requests.filter((r) => r.id !== liveReq.id)];
          render();
          fetchLive(true);
          renderModalSuccess(modal, {
            eyebrow: `Queued Live · ${assignedId}`,
            headline: "Added to the Research Queue",
            body: "Your request is now live on the Research Desk and queued for automatic primary-source research.",
            onViewBoard: () => {
              closeModal();
              state.subView = "requests";
              state.callbacks?.switchView?.("research");
              focusRequest(assignedId);
            },
          });
          return;
        }
        addMySubmission({
          kind: "request",
          id: assignedId,
          title: payload.title,
          targetLabel: payload.targetLabel,
          submittedAt: res.submittedAt || new Date().toISOString(),
        });
        render();
        renderModalSuccess(modal, {
          eyebrow: `Held for Quick Privacy Check · ${assignedId}`,
          headline: "Safely Logged for Nathan",
          body: "Your request was safely received and held privately for a quick privacy check before appearing publicly (you can already see it under Your Recent Submissions on this device).",
          onViewBoard: () => {
            closeModal();
            state.subView = "requests";
            state.callbacks?.switchView?.("research");
            render();
          },
        });
        return;
      }

      if (res.code === "passcode_required") {
        state.config.passcodeRequired = true;
        const pField = modal.querySelector("#rd-passcode-field");
        if (pField) pField.style.display = "";
        btn.disabled = false;
        btn.textContent = "Submit Research Request";
        errBox.textContent = res.error || "Please enter the family passcode to submit (ask Nathan if needed).";
        errBox.style.display = "block";
        modal.querySelector("#rd-passcode-input")?.focus();
        return;
      }

      const copyBlob = [
        `Family Tree Research Request`,
        `Category: ${CATEGORY_META[payload.category]?.label || payload.category}`,
        `Family Side: ${SIDE_META[payload.familySide]?.label || payload.familySide}`,
        payload.targetLabel ? `Linked to: ${payload.targetLabel}` : "",
        `Title: ${payload.title}`,
        `Details: ${payload.details}`,
        payload.knownClues ? `Known Clues: ${payload.knownClues}` : "",
        `From: ${payload.requesterName}`,
      ]
        .filter(Boolean)
        .join("\n");

      if (
        res.code === "queue_full" ||
        res.code === "daily_limit_reached" ||
        res.code === "submissions_paused"
      ) {
        if (res.limits && typeof res.limits === "object") {
          state.limits = { ...res.limits };
        }
        render();
        btn.disabled = true;
        btn.textContent =
          res.code === "daily_limit_reached"
            ? "Today’s Slots Full"
            : res.code === "submissions_paused"
            ? "Requests Paused"
            : "Queue Currently Full";
        errBox.innerHTML = `
          <div>${esc(res.error || "New research request slots are currently full.")}</div>
          <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="rd-mini-btn primary" id="rd-copy-draft-later">Copy Your Draft for Later</button>
          </div>
        `;
        errBox.style.display = "block";
        errBox.querySelector("#rd-copy-draft-later")?.addEventListener("click", () => {
          fallbackCopy(copyBlob);
        });
        return;
      }

      // Offline or not-yet-configured graceful fallback
      btn.disabled = false;
      btn.textContent = "Submit Research Request";

      errBox.innerHTML = `
        <div>${esc(res.error || "Could not submit automatically right now.")}</div>
        <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="rd-mini-btn primary" id="rd-copy-fallback">Copy Request to Send via Message</button>
        </div>
      `;
      errBox.style.display = "block";
      errBox.querySelector("#rd-copy-fallback")?.addEventListener("click", () => {
        fallbackCopy(copyBlob);
      });
    });

    modal.classList.add("open");
    setTimeout(() => {
      if (!prefill.title) modal.querySelector("#rd-title-input")?.focus();
      else modal.querySelector("#rd-details-input")?.focus();
    }, 30);
  }

  // =========================================================================
  // Compact "Share a Clue" Modal (for Existing Requests OR Open Frontiers)
  // =========================================================================

  function openClueModal(parentType, parentId, parentTitle) {
    const modal = document.getElementById("research-modal");
    if (!modal) return;
    modal.setAttribute("aria-label", "Share a Family Clue");

    modal.innerHTML = `
      <div class="editor-box rd-modal-box" style="max-width:480px;">
        <div class="rd-modal-head">
          <div>
            <div class="rd-modal-eyebrow">${parentType === "frontier" ? "Open Archival Frontier" : `Research Request · ${esc(parentId)}`}</div>
            <h2 class="editor-title" style="margin:2px 0 0;font-size:21px;">Share a Family Clue</h2>
          </div>
          <button type="button" class="drawer-close" id="rd-modal-close" style="position:static;" title="Close">✕</button>
        </div>

        <div class="rd-attached-pill" style="margin-bottom:14px;">
          <span>About: <strong>${esc(parentTitle || parentId)}</strong></span>
        </div>

        <form id="rd-clue-form" novalidate>
          <div class="rd-hp-wrap" aria-hidden="true">
            <input name="website_url" type="text" tabindex="-1" autocomplete="off" />
          </div>

          <div class="form-field">
            <label for="rd-clue-text">What do you know or remember? *</label>
            <textarea id="rd-clue-text" name="clueText" rows="4" required maxlength="900" placeholder="A street name, workplace, nickname, sibling, marriage story, or old family photo you have…"></textarea>
          </div>

          <div class="form-grid">
            <div class="form-field">
              <label for="rd-clue-name">Your Name <span class="rd-opt-tag">(Optional)</span></label>
              <input id="rd-clue-name" name="authorName" maxlength="70" placeholder="e.g. Cousin Mark" />
            </div>
            <div class="form-field">
              <label for="rd-clue-email">Your Email <span class="rd-private-tag">🔒 Private</span></label>
              <input id="rd-clue-email" name="authorEmail" type="email" maxlength="140" placeholder="Optional — never shown" />
            </div>
            <div class="form-field full" id="rd-clue-passcode-field" style="${state.config?.passcodeRequired ? "" : "display:none;"}">
              <label for="rd-clue-passcode-input">Family Passcode * <span class="rd-opt-tag">${loadSavedPasscode() ? "(Saved on this device)" : "(Remembered after first use)"}</span></label>
              <input id="rd-clue-passcode-input" name="passcode" type="text" maxlength="60" autocomplete="off" placeholder="Enter the family codeword (ask Nathan if needed)" value="${esc(loadSavedPasscode())}" />
            </div>
          </div>

          <div class="rd-privacy-note">
            Please avoid home addresses, phone numbers, or full birthdates of living people — clean clues appear on the research card straight away (items with personal details are held automatically for privacy).
          </div>

          <div id="rd-form-error" class="rd-form-error" style="display:none;"></div>

          <div class="rd-modal-footer">
            <button type="button" class="btn-light-pill" id="rd-modal-cancel">Cancel</button>
            <button type="submit" class="btn-dark-pill" id="rd-submit-btn">Send Clue</button>
          </div>
        </form>
      </div>
    `;

    modal.querySelector("#rd-modal-close")?.addEventListener("click", closeModal);
    modal.querySelector("#rd-modal-cancel")?.addEventListener("click", closeModal);

    modal.querySelector("#rd-clue-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = modal.querySelector("#rd-form-error");
      const btn = modal.querySelector("#rd-submit-btn");
      const fd = new FormData(e.target);
      const clueText = String(fd.get("clueText") || "").trim();
      if (!clueText) {
        errBox.textContent = "Please write your clue before sending.";
        errBox.style.display = "block";
        return;
      }
      errBox.style.display = "none";

      const enteredPasscode = String(fd.get("passcode") || "").trim();
      const payload = {
        action: "submit_clue",
        website_url: String(fd.get("website_url") || ""),
        passcode: enteredPasscode || loadSavedPasscode(),
        parentType,
        parentId,
        parentTitle: parentTitle || parentId,
        clueText,
        authorName: String(fd.get("authorName") || "").trim() || "Family Member",
        authorEmail: String(fd.get("authorEmail") || "").trim(),
      };

      btn.disabled = true;
      btn.textContent = "Sending…";
      const res = await postToApi(payload);
      if (res.ok) {
        if (payload.passcode) savePasscode(payload.passcode);
        const clueId = res.id || `CLUE-${Date.now().toString().slice(-4)}`;
        const isLiveNow = res.moderated === false;
        if (isLiveNow) {
          const liveClue = res.clue || {
            id: clueId,
            authorName: payload.authorName,
            text: payload.clueText,
            submittedAt: res.submittedAt || new Date().toISOString(),
          };
          if (parentType === "request") {
            const targetReq = state.requests.find((r) => r.id === parentId);
            if (targetReq) {
              targetReq.clues = [...(targetReq.clues || []).filter((c) => c.id !== liveClue.id), liveClue];
            }
          } else if (parentType === "frontier") {
            const existing = state.frontierClues[parentId] || [];
            state.frontierClues[parentId] = [...existing.filter((c) => c.id !== liveClue.id), liveClue];
          }
          render();
          fetchLive(true);
          renderModalSuccess(modal, {
            eyebrow: "Clue Added Live",
            headline: "Thank you for sharing!",
            body: "Your clue is now live on the research card for everyone to see.",
            onViewBoard: () => {
              closeModal();
              state.callbacks?.switchView?.("research");
            },
          });
          return;
        }
        addMySubmission({
          kind: "clue",
          id: clueId,
          parentId,
          parentTitle: parentTitle || parentId,
          submittedAt: res.submittedAt || new Date().toISOString(),
        });
        render();
        renderModalSuccess(modal, {
          eyebrow: "Held for Quick Privacy Check",
          headline: "Thank you for sharing!",
          body: "Your clue was safely logged for Nathan and held privately for a quick privacy check before appearing publicly.",
          onViewBoard: () => {
            closeModal();
            state.callbacks?.switchView?.("research");
          },
        });
        return;
      }

      if (res.code === "passcode_required") {
        state.config.passcodeRequired = true;
        const pField = modal.querySelector("#rd-clue-passcode-field");
        if (pField) pField.style.display = "";
        btn.disabled = false;
        btn.textContent = "Send Clue";
        errBox.textContent = res.error || "Please enter the family passcode to submit (ask Nathan if needed).";
        errBox.style.display = "block";
        modal.querySelector("#rd-clue-passcode-input")?.focus();
        return;
      }

      btn.disabled = false;
      btn.textContent = "Send Clue";
      const copyBlob = `Family Tree Clue for ${parentTitle || parentId}:\n${clueText}\nFrom: ${payload.authorName}`;
      errBox.innerHTML = `
        <div>${esc(res.error || "Could not send clue right now.")}</div>
        <div style="margin-top:8px;">
          <button type="button" class="rd-mini-btn primary" id="rd-copy-fallback">Copy Clue to Send via Message</button>
        </div>
      `;
      errBox.style.display = "block";
      errBox.querySelector("#rd-copy-fallback")?.addEventListener("click", () => fallbackCopy(copyBlob));
    });

    modal.classList.add("open");
    setTimeout(() => modal.querySelector("#rd-clue-text")?.focus(), 30);
  }

  function renderModalSuccess(modal, { eyebrow, headline, body, onViewBoard }) {
    modal.innerHTML = `
      <div class="editor-box rd-modal-box rd-success-box" style="max-width:440px;text-align:center;">
        <div class="rd-success-icon">✓</div>
        <div class="rd-modal-eyebrow">${esc(eyebrow)}</div>
        <h2 class="editor-title" style="margin:6px 0 10px;">${esc(headline)}</h2>
        <p style="font-size:13.5px;color:var(--ink-soft);margin:0 0 20px;line-height:1.6;">${esc(body)}</p>
        <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn-light-pill" id="rd-success-close">Done</button>
          <button type="button" class="btn-dark-pill" id="rd-success-board">Open Research Desk</button>
        </div>
      </div>
    `;
    modal.querySelector("#rd-success-close")?.addEventListener("click", closeModal);
    modal.querySelector("#rd-success-board")?.addEventListener("click", () => onViewBoard?.());
  }

  function closeModal() {
    document.getElementById("research-modal")?.classList.remove("open");
  }

  // =========================================================================
  // Focusing, Sub-View Switching & Global Search Integration
  // =========================================================================

  function setSubView(mode) {
    state.subView = mode === "frontiers" ? "frontiers" : "requests";
    render();
  }

  function flashElement(el) {
    if (!el) return;
    const root = document.getElementById("research-root");
    root?.querySelectorAll(".hl-card-flash").forEach((n) => n.classList.remove("hl-card-flash"));
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    void el.offsetWidth;
    el.classList.add("hl-card-flash");
    if (state.flashTimer) clearTimeout(state.flashTimer);
    state.flashTimer = setTimeout(() => el.classList.remove("hl-card-flash"), 2200);
  }

  function focusRequest(reqId) {
    if (!reqId) return;
    state.subView = "requests";
    state.statusFilter = "all";
    state.sideFilter = "all";
    render();
    setTimeout(() => {
      const target = document.querySelector(`[data-request-id="${CSS.escape(reqId)}"]`);
      flashElement(target);
    }, 60);
  }

  function focusFrontier(personId) {
    if (!personId) return;
    state.subView = "frontiers";
    state.sideFilter = "all";
    render();
    setTimeout(() => {
      const target = document.querySelector(`[data-frontier-id="${CSS.escape(personId)}"]`);
      flashElement(target);
    }, 60);
  }

  function getSearchableItems() {
    return (state.requests || []).map((r) => ({
      id: r.id,
      title: r.title,
      status: STATUS_META[r.status]?.label || r.status,
      haystack: `${r.id} ${r.title} ${r.details || ""} ${r.knownClues || ""} ${r.targetLabel || ""} ${r.nathanNote || ""} ${r.requesterName || ""} ${r.status || ""}`.toLowerCase(),
      sub: `${STATUS_META[r.status]?.label || r.status}${r.targetLabel ? ` · ${r.targetLabel}` : ""} · ▲${Number(r.votes) || 1}`,
    }));
  }

  function syncMaps(data, peopleById, artifactsById, placesById) {
    state.data = data;
    state.peopleById = peopleById || {};
    state.artifactsById = artifactsById || {};
    state.placesById = placesById || {};
    state.highlightsById = {};
    (data?.highlights || []).forEach((h) => {
      if (h.id) state.highlightsById[h.id] = h;
    });
  }

  function bindStaticChrome() {
    document.querySelectorAll("[data-research-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setSubView(btn.getAttribute("data-research-mode"));
      });
    });

    const modal = document.getElementById("research-modal");
    modal?.addEventListener("click", (e) => {
      if (e.target === modal) closeModal();
    });
  }

  return {
    init(data, peopleById, artifactsById, placesById, callbacks = {}) {
      syncMaps(data, peopleById, artifactsById, placesById);
      state.callbacks = callbacks || {};

      // 1. Instant hydrate from static snapshot (data/research-requests.js)
      if (window.RESEARCH_REQUESTS_DATA) {
        applySnapshot(window.RESEARCH_REQUESTS_DATA, false);
      }
      // 2. Overlay recent 5-minute live cache if available
      const cached = loadLiveCache();
      if (cached) {
        applySnapshot(cached, true);
      }

      bindStaticChrome();
      render();

      // 3. Background live fetch if Apps Script URL is configured
      if (getApiUrl()) {
        fetchLive(false);
      }
    },
    refresh(data, peopleById, artifactsById, placesById) {
      syncMaps(data, peopleById, artifactsById, placesById);
      render();
    },
    onViewActivated() {
      if (getApiUrl() && !state.hasFetchedOnce) {
        fetchLive(false);
      }
    },
    setSubView,
    openRequestModal,
    openClueModal,
    closeModal,
    voteFrontier,
    getFrontierVoteCount,
    hasVotedFrontier,
    focusRequest,
    focusFrontier,
    getSearchableItems,
    getQueueLimits: getEffectiveLimits,
    fetchLive,
  };
})();
