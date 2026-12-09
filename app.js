/* ============================================================
   DESK — app.js
   Vanilla JS, no build step, no framework. Everything persists
   to localStorage. Designed to run identically on iPhone Safari
   (as an installed PWA) and on Windows in any modern browser.
   ============================================================ */

const APP_VERSION = "1.3.1";

const KEYS = {
  courses: "desk.courses",
  assignments: "desk.assignments",
  notes: "desk.notes",
  decks: "desk.decks",
  cards: "desk.cards",
  habits: "desk.habits",
  goals: "desk.goals",
  focusLog: "desk.focusLog",
  settings: "desk.settings",
  terms: "desk.terms",
  quizzes: "desk.quizzes",
};
const LEGACY_TERM_KEY = "desk.term";   // set by v1.1 when it swapped Fall for Winter
const TERM_TAB_KEY = "desk.ui.termTab"; // which term tab is open (this device only)

const DAY_NAMES = ["", "Mon", "Tue", "Wed", "Thu", "Fri"];
const DAY_NAMES_FULL = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

/* ---------- tiny storage layer ---------- */
const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      console.error("store.get failed for", key, e);
      return fallback;
    }
  },
  set(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
    if (typeof scheduleSyncPush === "function") scheduleSyncPush();
  },
};

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}
function todayISO() {
  return new Date().toISOString().slice(0, 10);
}
function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
function daysUntil(iso) {
  const today = new Date(todayISO() + "T00:00:00");
  const target = new Date(iso + "T00:00:00");
  return Math.round((target - today) / 86400000);
}
function timeLabel(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}
function escapeHtml(str) {
  return (str || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}
function sourceBadge(source) {
  if (source === "d2l") return ` <span class="src-badge src-d2l">D2L</span>`;
  if (source === "study_room") return ` <span class="src-badge src-sr">Study Room</span>`;
  return "";
}
// Course filter <select> options: every course code that appears in the given items.
function courseFilterOptions(items, selected) {
  const codes = [...new Set(items.map((x) => x.courseCode || ""))].sort();
  return `<option value="*">All courses</option>` + codes.map((c) =>
    `<option value="${escapeHtml(c)}"${c === selected ? " selected" : ""}>${escapeHtml(c || "General")}</option>`).join("");
}
function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("is-visible");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("is-visible"), 2200);
}

/* ---------- first-run init ---------- */
function initData() {
  if (store.get(KEYS.assignments, null) === null) store.set(KEYS.assignments, SEED_ASSIGNMENTS);
  if (store.get(KEYS.notes, null) === null) store.set(KEYS.notes, SEED_NOTES);
  if (store.get(KEYS.decks, null) === null) store.set(KEYS.decks, SEED_DECKS);
  if (store.get(KEYS.cards, null) === null) store.set(KEYS.cards, SEED_FLASHCARDS);
  if (store.get(KEYS.habits, null) === null) store.set(KEYS.habits, SEED_HABITS);
  if (store.get(KEYS.goals, null) === null) store.set(KEYS.goals, SEED_GOALS);
  if (store.get(KEYS.focusLog, null) === null) store.set(KEYS.focusLog, []);
  if (store.get(KEYS.quizzes, null) === null) store.set(KEYS.quizzes, []);
  if (store.get(KEYS.settings, null) === null) {
    store.set(KEYS.settings, { theme: "system", focusLen: 25, breakLen: 5 });
  }
  normalizeTermData();
}

/* ============================================================
   TERMS
   Every course carries a `term` id. Terms live in KEYS.terms.
   ============================================================ */
function getTerms() {
  return store.get(KEYS.terms, []).slice().sort((a, b) => a.start.localeCompare(b.start));
}
function termById(id) {
  return getTerms().find((t) => t.id === id);
}
// The term happening today; between terms, the next one; after all, the last one.
function currentTermId() {
  const terms = getTerms();
  if (!terms.length) return null;
  const today = todayISO();
  const now = terms.find((t) => t.start <= today && today <= t.end);
  if (now) return now.id;
  const next = terms.find((t) => t.start > today);
  return (next || terms[terms.length - 1]).id;
}
function coursesForTerm(termId) {
  return store.get(KEYS.courses, []).filter((c) => c.term === termId);
}
function selectedTermId() {
  const saved = localStorage.getItem(TERM_TAB_KEY);
  return saved && termById(saved) ? saved : currentTermId();
}

/* Upgrades older data (no terms) and tags any untagged course.
   - v1.0 stored only the Fall classes  -> they become the Fall tab
   - v1.1 had already swapped in Winter -> they become the Winter tab
   Any seed term left with no classes gets its default classes, so
   nothing from either term is lost. */
function normalizeTermData() {
  let terms = store.get(KEYS.terms, null);
  let courses = store.get(KEYS.courses, null);
  const fresh = !Array.isArray(terms);
  if (!Array.isArray(courses)) courses = [];
  let changed = fresh;
  if (fresh) terms = SEED_TERMS.map(({ courses: _c, ...meta }) => meta);

  const legacy = localStorage.getItem(LEGACY_TERM_KEY) || "";
  const untaggedTerm = legacy.includes("Winter 2027") ? "winter-2027" : "fall-2026";
  courses = courses.map((c) => {
    if (c.term) return c;
    changed = true;
    return { ...c, term: untaggedTerm };
  });

  if (fresh) {
    SEED_TERMS.forEach((t) => {
      if (!courses.some((c) => c.term === t.id)) {
        courses.push(...t.courses.map((c) => ({ ...c, term: t.id })));
      }
    });
  }
  if (changed) {
    store.set(KEYS.terms, terms);
    store.set(KEYS.courses, courses);
  }
  localStorage.removeItem(LEGACY_TERM_KEY);
}

function termOptionGroupsHtml(selectedCode) {
  // Course pickers (tasks, notes): current term first, then the others.
  const cur = currentTermId();
  const terms = getTerms().sort((a, b) => (a.id === cur ? -1 : b.id === cur ? 1 : b.start.localeCompare(a.start)));
  return terms.map((t) => {
    const opts = coursesForTerm(t.id).map((c) =>
      `<option value="${escapeHtml(c.code)}"${c.code === selectedCode ? " selected" : ""}>${escapeHtml(c.code)}</option>`).join("");
    return opts ? `<optgroup label="${escapeHtml(t.name)}">${opts}</optgroup>` : "";
  }).join("");
}

/* ============================================================
   MODAL HELPER
   ============================================================ */
const modal = {
  open(title, bodyHtml, onMount) {
    document.getElementById("modal-title").textContent = title;
    document.getElementById("modal-body").innerHTML = bodyHtml;
    document.getElementById("modal-backdrop").hidden = false;
    if (onMount) onMount(document.getElementById("modal-body"));
  },
  close() {
    document.getElementById("modal-backdrop").hidden = true;
  },
};
document.getElementById("modal-close").addEventListener("click", () => modal.close());
document.getElementById("modal-backdrop").addEventListener("click", (e) => {
  if (e.target.id === "modal-backdrop") modal.close();
});

/* ============================================================
   NAVIGATION / ROUTER
   ============================================================ */
const VIEW_TITLES = {
  dashboard: "Dashboard", schedule: "Schedule", work: "Work",
  notes: "Notes", cards: "Flashcards", focus: "Focus", life: "Life", settings: "Settings",
};

let currentView = "dashboard";
function goto(view) {
  if (!document.getElementById(`view-${view}`)) view = "dashboard";
  currentView = view;
  if (location.hash !== `#${view}`) history.replaceState(null, "", `#${view}`);
  document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("is-active", b.dataset.view === view));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("is-active", v.id === `view-${view}`));
  document.getElementById("view-title").textContent = VIEW_TITLES[view] || view;
  if (view === "dashboard") renderDashboard();
  if (view === "schedule") renderSchedule();
  if (view === "work") renderWork();
  if (view === "notes") renderNotes();
  if (view === "cards") renderCards();
  if (view === "life") renderLife();
  if (view === "settings" && typeof renderSyncSettings === "function") renderSyncSettings();
}
function refreshAllViews() {
  // Called after a remote pull so whatever's currently on screen reflects the new data.
  goto(currentView);
}
document.querySelectorAll(".nav-item").forEach((btn) => {
  btn.addEventListener("click", () => goto(btn.dataset.view));
});
document.querySelectorAll("[data-goto]").forEach((btn) => {
  btn.addEventListener("click", () => goto(btn.dataset.goto));
});

/* ============================================================
   DASHBOARD
   ============================================================ */
function courseByCode(code) {
  const all = store.get(KEYS.courses, []);
  const cur = currentTermId();
  return all.find((c) => c.code === code && c.term === cur) || all.find((c) => c.code === code);
}

function renderDashboard() {
  renderTermPill();
  document.getElementById("today-date").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });

  const courses = coursesForTerm(currentTermId());
  const jsDay = new Date().getDay(); // 0 Sun .. 6 Sat
  const todayClasses = [];
  courses.forEach((c) => (c.meetings || []).forEach((m) => {
    if (m.day === jsDay) todayClasses.push({ ...m, code: c.code, title: c.title, color: c.color });
  }));
  todayClasses.sort((a, b) => a.start.localeCompare(b.start));

  const todayEl = document.getElementById("today-classes");
  todayEl.innerHTML = todayClasses.length
    ? todayClasses.map((m) => `
        <div class="row-item">
          <div class="class-swatch" style="background:${m.color}"></div>
          <div class="row-main">
            <div class="row-title">${escapeHtml(m.code)} — ${escapeHtml(m.title)}</div>
            <div class="row-sub">${timeLabel(m.start)}–${timeLabel(m.end)} · ${escapeHtml(m.room)} · ${escapeHtml(m.type)}</div>
          </div>
        </div>`).join("")
    : `<div class="empty-state">No classes on campus today.</div>`;

  const work = store.get(KEYS.assignments, []).filter((a) => !a.completed).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 5);
  const dueEl = document.getElementById("due-soon");
  dueEl.innerHTML = work.length
    ? work.map((a) => dueRowHtml(a)).join("")
    : `<div class="empty-state">Nothing due — you're clear.</div>`;

  const allWork = store.get(KEYS.assignments, []);
  document.getElementById("stat-open").textContent = allWork.filter((a) => !a.completed).length;
  document.getElementById("stat-overdue").textContent = allWork.filter((a) => !a.completed && daysUntil(a.dueDate) < 0).length;

  const habits = store.get(KEYS.habits, []);
  const bestStreak = habits.reduce((max, h) => Math.max(max, habitStreak(h)), 0);
  document.getElementById("stat-streak").textContent = bestStreak;

  const weekEl = document.getElementById("week-strip");
  weekEl.innerHTML = [1, 2, 3, 4, 5].map((day) => {
    const items = [];
    courses.forEach((c) => (c.meetings || []).forEach((m) => { if (m.day === day) items.push({ ...m, code: c.code, color: c.color }); }));
    items.sort((a, b) => a.start.localeCompare(b.start));
    return `<div class="week-day">
      <span class="week-day-label">${DAY_NAMES[day]}</span>
      ${items.map((m) => `<div class="week-chip" style="background:${m.color}">${escapeHtml(m.code)}</div>`).join("") || `<span class="muted" style="font-size:.72rem">—</span>`}
    </div>`;
  }).join("");
}

function renderTermPill() {
  const t = termById(currentTermId());
  document.getElementById("term-pill").textContent = t ? `${t.name} · ${fmtDate(t.start)}–${fmtDate(t.end)}` : "";
}

function dueRowHtml(a) {
  const d = daysUntil(a.dueDate);
  const overdue = d < 0;
  let when = d === 0 ? "Today" : d === 1 ? "Tomorrow" : overdue ? `${Math.abs(d)}d overdue` : `in ${d}d`;
  const tagBg = a.type === "exam" ? "var(--red-soft)" : "var(--amber-soft)";
  const tagColor = a.type === "exam" ? "var(--red)" : "#946A17";
  return `<div class="row-item ${overdue ? "is-overdue" : ""}">
    <div class="row-main">
      <div class="row-title">${escapeHtml(a.title)}</div>
      <div class="row-sub">${escapeHtml(a.courseCode || "")} · ${when} · ${fmtDate(a.dueDate)}${a.dueTime ? " " + timeLabel(a.dueTime) : ""}</div>
    </div>
    <span class="row-tag" style="background:${tagBg};color:${tagColor}">${a.type === "exam" ? "Exam" : "Task"}</span>
  </div>`;
}

/* ============================================================
   SCHEDULE
   ============================================================ */
function renderTermTabs() {
  const sel = selectedTermId();
  const cur = currentTermId();
  const tabs = getTerms().map((t) =>
    `<button class="chip${t.id === sel ? " is-active" : ""}" data-term-tab="${escapeHtml(t.id)}">${escapeHtml(t.name)}${t.id === cur ? " ·&nbsp;now" : ""}</button>`).join("");
  const el = document.getElementById("term-tabs");
  el.innerHTML = tabs + `<button class="chip chip-add" id="btn-add-term">+ New term</button>`;
  el.querySelectorAll("[data-term-tab]").forEach((btn) => btn.addEventListener("click", () => {
    localStorage.setItem(TERM_TAB_KEY, btn.dataset.termTab);
    renderSchedule();
  }));
  el.querySelector("#btn-add-term").addEventListener("click", openAddTermModal);
  const t = termById(sel);
  document.getElementById("term-dates").textContent = t ? `${fmtDate(t.start)} – ${fmtDate(t.end)} · ${coursesForTerm(t.id).length} classes` : "";
}

function renderSchedule() {
  renderTermTabs();
  renderTermPill();
  const termId = selectedTermId();
  const courses = coursesForTerm(termId);

  // ---- week grid ----
  // Fit the grid to the actual classes (whole hours, 8 AM–6 PM by default).
  let startHour = 8, endHour = 18;
  const allMeetings = courses.flatMap((c) => c.meetings || []);
  if (allMeetings.length) {
    startHour = Math.min(...allMeetings.map((m) => Number(m.start.split(":")[0])));
    endHour = Math.max(...allMeetings.map((m) => { const [h, mm] = m.end.split(":").map(Number); return mm > 0 ? h + 1 : h; }));
  }
  let hourRows = "";
  for (let h = startHour; h < endHour; h++) {
    hourRows += `<div class="wg-hour">${timeLabel(String(h).padStart(2, "0") + ":00")}</div>`;
  }
  let colsHtml = "";
  for (let day = 1; day <= 5; day++) {
    let slots = "";
    courses.forEach((c) => (c.meetings || []).forEach((m) => {
      if (m.day !== day) return;
      const [sh, sm] = m.start.split(":").map(Number);
      const [eh, em] = m.end.split(":").map(Number);
      const top = ((sh + sm / 60) - startHour) * 52;
      const height = ((eh + em / 60) - (sh + sm / 60)) * 52 - 3;
      slots += `<div class="wg-slot" style="top:${top}px;height:${Math.max(height, 22)}px;background:${c.color}">
        <b>${escapeHtml(c.code)}</b>${escapeHtml(m.room)}
      </div>`;
    }));
    colsHtml += `<div class="wg-col" style="height:${(endHour - startHour) * 52}px">${slots}</div>`;
  }
  const grid = `<div class="week-grid">
    <div class="wg-corner"></div>
    ${[1,2,3,4,5].map((d) => `<div class="wg-headcell">${DAY_NAMES[d]}</div>`).join("")}
    <div>${hourRows}</div>
    ${colsHtml}
  </div>`;
  document.getElementById("schedule-week").innerHTML = allMeetings.length
    ? grid
    : `<div class="empty-state">No scheduled classes in this term yet. Use + Add class.</div>`;

  // ---- list view ----
  const listHtml = courses.map((c) => {
    const meetingLines = (c.meetings || []).map((m) => `${DAY_NAMES_FULL[m.day]} ${timeLabel(m.start)}–${timeLabel(m.end)} · ${m.room} (${m.type})`).join("<br/>")
      || (c.unscheduled ? "No scheduled times" : "Online — no scheduled times");
    return `<div class="class-list-item">
      <div class="class-swatch" style="background:${c.color}"></div>
      <div class="row-main">
        <div class="row-title">${escapeHtml(c.code)} — ${escapeHtml(c.title)}</div>
        <div class="row-sub">${escapeHtml(c.instructor || "")}${c.credits ? " · " + c.credits + " credits" : ""}</div>
        <div class="row-sub">${meetingLines}</div>
      </div>
      <button class="icon-btn" data-del-course="${escapeHtml(c.code)}" title="Remove">🗑</button>
    </div>`;
  }).join("");
  document.getElementById("schedule-list").innerHTML = listHtml || `<div class="empty-state">No classes in this term yet.
      <div style="margin-top:10px"><button class="btn-danger btn-sm" id="btn-del-term">Delete this term</button></div></div>`;

  document.querySelectorAll("[data-del-course]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const remaining = store.get(KEYS.courses, []).filter((c) => !(c.code === btn.dataset.delCourse && c.term === termId));
      store.set(KEYS.courses, remaining);
      renderSchedule();
      toast("Class removed");
    });
  });
  const delTerm = document.getElementById("btn-del-term");
  if (delTerm) delTerm.addEventListener("click", () => {
    const t = termById(termId);
    if (!t || !confirm(`Delete the empty term "${t.name}"?`)) return;
    store.set(KEYS.terms, store.get(KEYS.terms, []).filter((x) => x.id !== termId));
    localStorage.removeItem(TERM_TAB_KEY);
    renderSchedule();
    toast("Term deleted");
  });
}

function openAddTermModal() {
  modal.open("New term", `
    <div class="form-field"><label>Name</label><input id="f-term-name" placeholder="e.g. Fall 2027" /></div>
    <div class="form-row">
      <div class="form-field"><label>Starts</label><input id="f-term-start" type="date" /></div>
      <div class="form-field"><label>Ends</label><input id="f-term-end" type="date" /></div>
    </div>
    <div class="modal-actions">
      <button class="btn-secondary" id="f-cancel">Cancel</button>
      <button class="btn-primary" id="f-save">Create term</button>
    </div>
  `, (body) => {
    body.querySelector("#f-cancel").addEventListener("click", () => modal.close());
    body.querySelector("#f-save").addEventListener("click", () => {
      const name = body.querySelector("#f-term-name").value.trim();
      const start = body.querySelector("#f-term-start").value;
      const end = body.querySelector("#f-term-end").value;
      if (!name || !start || !end) { toast("Name, start and end are required"); return; }
      if (end < start) { toast("End date is before the start date"); return; }
      const terms = store.get(KEYS.terms, []);
      let id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "term";
      if (terms.some((t) => t.id === id)) id += "-" + uid().slice(-4);
      terms.push({ id, name, start, end });
      store.set(KEYS.terms, terms);
      localStorage.setItem(TERM_TAB_KEY, id);
      modal.close();
      renderSchedule();
      toast(`${name} created`);
    });
  });
}

document.querySelectorAll("#schedule-mode .chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll("#schedule-mode .chip").forEach((c) => c.classList.remove("is-active"));
    chip.classList.add("is-active");
    const mode = chip.dataset.mode;
    document.getElementById("schedule-week").hidden = mode !== "week";
    document.getElementById("schedule-list").hidden = mode !== "list";
  });
});

document.getElementById("btn-add-course").addEventListener("click", () => {
  const termId = selectedTermId();
  const term = termById(termId);
  if (!term) { toast("Create a term first"); return; }
  modal.open(`Add class to ${term.name}`, `
    <div class="form-row">
      <div class="form-field"><label>Code</label><input id="f-code" placeholder="e.g. COSC 1300" /></div>
      <div class="form-field"><label>Credits</label><input id="f-credits" type="number" step="0.5" value="3" /></div>
    </div>
    <div class="form-field"><label>Title</label><input id="f-title" placeholder="Course title" /></div>
    <div class="form-field"><label>Instructor</label><input id="f-instructor" placeholder="Optional" /></div>
    <div class="form-row">
      <div class="form-field"><label>Day</label>
        <select id="f-day"><option value="1">Monday</option><option value="2">Tuesday</option><option value="3">Wednesday</option><option value="4">Thursday</option><option value="5">Friday</option><option value="0">Online / none</option></select>
      </div>
      <div class="form-field"><label>Type</label><input id="f-type" placeholder="Lecture / Lab" /></div>
    </div>
    <div class="form-row">
      <div class="form-field"><label>Start</label><input id="f-start" type="time" value="09:00" /></div>
      <div class="form-field"><label>End</label><input id="f-end" type="time" value="10:00" /></div>
    </div>
    <div class="form-field"><label>Room</label><input id="f-room" placeholder="e.g. C243" /></div>
    <div class="modal-actions">
      <button class="btn-secondary" id="f-cancel">Cancel</button>
      <button class="btn-primary" id="f-save">Add class</button>
    </div>
  `, (body) => {
    body.querySelector("#f-cancel").addEventListener("click", () => modal.close());
    body.querySelector("#f-save").addEventListener("click", () => {
      const code = body.querySelector("#f-code").value.trim();
      const title = body.querySelector("#f-title").value.trim();
      if (!code || !title) { toast("Code and title are required"); return; }
      const day = Number(body.querySelector("#f-day").value);
      const courses = store.get(KEYS.courses, []);
      if (courses.some((c) => c.code === code && c.term === termId)) { toast(`${code} is already in ${term.name}`); return; }
      const palette = ["#D1495B", "#3D9A83", "#C24E7A", "#3D8FB4", "#E8A33D", "#6FA96F", "#9B6FB4", "#5B7FD6"];
      const color = palette[coursesForTerm(termId).length % palette.length];
      const meetings = day === 0 ? [] : [{
        day, start: body.querySelector("#f-start").value, end: body.querySelector("#f-end").value,
        room: body.querySelector("#f-room").value.trim() || "TBD",
        type: body.querySelector("#f-type").value.trim() || "Lecture",
      }];
      courses.push({
        code, title, instructor: body.querySelector("#f-instructor").value.trim(),
        credits: Number(body.querySelector("#f-credits").value) || 0,
        color, online: day === 0, meetings, term: termId,
      });
      store.set(KEYS.courses, courses);
      modal.close();
      renderSchedule();
      toast(`Class added to ${term.name}`);
    });
  });
});

/* ============================================================
   WORK (assignments + exams)
   ============================================================ */
let workFilter = "open";
document.querySelectorAll("#work-filter .chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll("#work-filter .chip").forEach((c) => c.classList.remove("is-active"));
    chip.classList.add("is-active");
    workFilter = chip.dataset.filter;
    renderWork();
  });
});

function renderWork() {
  let items = store.get(KEYS.assignments, []).slice();
  if (workFilter === "open") items = items.filter((a) => !a.completed);
  if (workFilter === "exam") items = items.filter((a) => a.type === "exam");
  if (workFilter === "done") items = items.filter((a) => a.completed);
  items.sort((a, b) => (a.dueDate + (a.dueTime || "23:59")).localeCompare(b.dueDate + (b.dueTime || "23:59")));

  const html = items.map((a) => {
    const overdue = !a.completed && daysUntil(a.dueDate) < 0;
    return `<div class="row-item ${a.completed ? "is-done" : ""} ${overdue ? "is-overdue" : ""}">
      <button class="row-check ${a.completed ? "checked" : ""}" data-toggle="${a.id}" title="Mark ${a.completed ? "not done" : "done"}"></button>
      <div class="row-main">
        <div class="row-title">${escapeHtml(a.title)}${sourceBadge(a.source)}</div>
        <div class="row-sub">${escapeHtml(a.courseCode || "General")} · Due ${fmtDate(a.dueDate)}${a.dueTime ? " " + timeLabel(a.dueTime) : ""}${a.priority ? " · " + a.priority + " priority" : ""}${a.url ? ` · <a href="${escapeHtml(a.url)}" target="_blank" rel="noopener">Open in DC Connect</a>` : ""}</div>
      </div>
      <span class="row-tag" style="background:${a.type === "exam" ? "var(--red-soft)" : "var(--amber-soft)"};color:${a.type === "exam" ? "var(--red)" : "#946A17"}">${a.type === "exam" ? "Exam" : "Task"}</span>
      <div class="row-actions"><button class="icon-btn" data-del="${a.id}">🗑</button></div>
    </div>`;
  }).join("");
  document.getElementById("work-list").innerHTML = html || `<div class="empty-state">Nothing here.</div>`;

  document.querySelectorAll("[data-toggle]").forEach((btn) => btn.addEventListener("click", () => {
    const list = store.get(KEYS.assignments, []);
    const item = list.find((a) => a.id === btn.dataset.toggle);
    item.completed = !item.completed;
    store.set(KEYS.assignments, list);
    renderWork();
  }));
  document.querySelectorAll("#work-list [data-del]").forEach((btn) => btn.addEventListener("click", () => {
    store.set(KEYS.assignments, store.get(KEYS.assignments, []).filter((a) => a.id !== btn.dataset.del));
    renderWork();
    toast("Removed");
  }));
}

document.getElementById("btn-add-work").addEventListener("click", () => {
  modal.open("Add task or exam", `
    <div class="form-field"><label>Title</label><input id="f-title" placeholder="e.g. Lab 3 report" /></div>
    <div class="form-row">
      <div class="form-field"><label>Course</label>
        <select id="f-course"><option value="">General</option>${termOptionGroupsHtml()}</select>
      </div>
      <div class="form-field"><label>Type</label><select id="f-type"><option value="assignment">Assignment</option><option value="exam">Exam</option></select></div>
    </div>
    <div class="form-row">
      <div class="form-field"><label>Due date</label><input id="f-due" type="date" value="${todayISO()}" /></div>
      <div class="form-field"><label>Priority</label><select id="f-priority"><option value="med">Medium</option><option value="high">High</option><option value="low">Low</option></select></div>
    </div>
    <div class="modal-actions">
      <button class="btn-secondary" id="f-cancel">Cancel</button>
      <button class="btn-primary" id="f-save">Add</button>
    </div>
  `, (body) => {
    body.querySelector("#f-cancel").addEventListener("click", () => modal.close());
    body.querySelector("#f-save").addEventListener("click", () => {
      const title = body.querySelector("#f-title").value.trim();
      if (!title) { toast("Title required"); return; }
      const list = store.get(KEYS.assignments, []);
      list.push({
        id: uid(), title, courseCode: body.querySelector("#f-course").value,
        type: body.querySelector("#f-type").value, dueDate: body.querySelector("#f-due").value,
        priority: body.querySelector("#f-priority").value, completed: false,
      });
      store.set(KEYS.assignments, list);
      modal.close();
      renderWork();
      renderDashboard();
      toast("Added");
    });
  });
});

/* ============================================================
   NOTES — rich text, color-coded by class
   ============================================================ */
let activeNoteId = null;
let noteSaveTimer = null;
const NEUTRAL_NOTE_COLOR = "#9498B8";

function noteColor(courseCode) {
  const c = courseByCode(courseCode);
  return c ? c.color : NEUTRAL_NOTE_COLOR;
}

// Old notes were stored as plain text in `body`. Newer ones store
// rich HTML in `bodyHtml`. This reads either, so nothing is lost.
function noteHtml(note) {
  if (!note) return "";
  if (note.bodyHtml !== undefined) return note.bodyHtml;
  if (note.body) return escapeHtml(note.body).replace(/\n/g, "<br>");
  return "";
}

let notesCourseFilter = "*";
// reloadEditor=false: only redraw the list (used by autosave, so the
// cursor stays where you're typing).
function renderNotes(reloadEditor = true) {
  const allNotes = store.get(KEYS.notes, []);
  const filterEl = document.getElementById("notes-filter");
  filterEl.innerHTML = courseFilterOptions(allNotes, notesCourseFilter);
  filterEl.value = notesCourseFilter;
  const notes = allNotes.filter((n) => notesCourseFilter === "*" || (n.courseCode || "") === notesCourseFilter)
    .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  if (!activeNoteId && notes.length) activeNoteId = notes[0].id;

  document.getElementById("notes-list").innerHTML = notes.map((n) => `
    <div class="note-item ${n.id === activeNoteId ? "is-active" : ""}" data-note="${n.id}">
      <span class="note-item-dot" style="background:${noteColor(n.courseCode)}"></span>
      <span class="note-item-text">
        ${escapeHtml(n.title || "Untitled")}
        <span class="note-item-sub">${escapeHtml(n.courseCode || "General")}${n.source === "study_room" ? " · Study Room" : ""}</span>
      </span>
    </div>`).join("") || `<div class="empty-state">No notes yet.</div>`;

  document.querySelectorAll("[data-note]").forEach((el) => el.addEventListener("click", () => {
    flushNoteSave();
    activeNoteId = el.dataset.note;
    renderNotes();
  }));

  if (!reloadEditor) return;
  // Don't yank the editor out from under you if a background sync redraws the page mid-typing.
  const editing = ["note-body", "note-title"].includes(document.activeElement && document.activeElement.id);
  if (editing && document.getElementById("note-body").dataset.noteId === (activeNoteId || "")) return;

  const courseSelect = document.getElementById("note-course");
  courseSelect.innerHTML = `<option value="">General</option>` + termOptionGroupsHtml();
  loadActiveNote();
}

function flushNoteSave() {
  if (noteSaveTimer) { clearTimeout(noteSaveTimer); noteSaveTimer = null; saveActiveNote(); }
}

function loadActiveNote() {
  const notes = store.get(KEYS.notes, []);
  const note = notes.find((n) => n.id === activeNoteId);
  document.getElementById("note-title").value = note ? note.title : "";
  document.getElementById("note-body").innerHTML = noteHtml(note);
  document.getElementById("note-body").dataset.noteId = note ? note.id : "";
  document.getElementById("btn-del-note").hidden = !note;
  document.getElementById("note-course").value = note ? note.courseCode || "" : "";
  document.getElementById("note-saved-at").textContent = note && note.updatedAt ? `Saved ${new Date(note.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "";
  document.getElementById("notes-editor-card").style.borderLeftColor = note ? noteColor(note.courseCode) : "var(--line)";
}

function scheduleNoteSave() {
  clearTimeout(noteSaveTimer);
  noteSaveTimer = setTimeout(() => { noteSaveTimer = null; saveActiveNote(); }, 400);
}
function saveActiveNote() {
  let notes = store.get(KEYS.notes, []);
  let note = notes.find((n) => n.id === activeNoteId);
  const title = document.getElementById("note-title").value;
  const bodyHtml = document.getElementById("note-body").innerHTML;
  const courseCode = document.getElementById("note-course").value;
  if (!note) {
    note = { id: uid(), title, bodyHtml, courseCode, updatedAt: new Date().toISOString() };
    notes.push(note);
    activeNoteId = note.id;
  } else {
    note.title = title; note.bodyHtml = bodyHtml; delete note.body; note.courseCode = courseCode; note.updatedAt = new Date().toISOString();
  }
  store.set(KEYS.notes, notes);
  document.getElementById("note-saved-at").textContent = `Saved ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  document.getElementById("notes-editor-card").style.borderLeftColor = noteColor(courseCode);
  document.getElementById("note-body").dataset.noteId = activeNoteId;
  document.getElementById("btn-del-note").hidden = false;
  renderNotes(false);
}

document.getElementById("btn-del-note").addEventListener("click", () => {
  const note = store.get(KEYS.notes, []).find((n) => n.id === activeNoteId);
  if (!note || !confirm(`Delete "${note.title || "Untitled"}"? This can't be undone.`)) return;
  clearTimeout(noteSaveTimer); noteSaveTimer = null;
  store.set(KEYS.notes, store.get(KEYS.notes, []).filter((n) => n.id !== activeNoteId));
  activeNoteId = null;
  renderNotes();
  toast("Note deleted");
});
document.getElementById("note-title").addEventListener("input", scheduleNoteSave);
document.getElementById("note-body").addEventListener("input", scheduleNoteSave);
document.getElementById("note-course").addEventListener("change", () => {
  document.getElementById("notes-editor-card").style.borderLeftColor = noteColor(document.getElementById("note-course").value);
  saveActiveNote();
});
document.getElementById("notes-filter").addEventListener("change", (e) => { notesCourseFilter = e.target.value; renderNotes(); });
document.getElementById("btn-add-note").addEventListener("click", () => {
  flushNoteSave();
  const notes = store.get(KEYS.notes, []);
  const note = { id: uid(), title: "Untitled note", bodyHtml: "", courseCode: "", updatedAt: new Date().toISOString() };
  notes.push(note);
  store.set(KEYS.notes, notes);
  activeNoteId = note.id;
  renderNotes();
  document.getElementById("note-title").focus();
});

/* ---- rich text toolbar ---- */
function focusNoteBody() {
  document.getElementById("note-body").focus();
}
document.querySelectorAll("#note-toolbar [data-cmd]").forEach((btn) => {
  btn.addEventListener("click", () => {
    focusNoteBody();
    document.execCommand(btn.dataset.cmd, false, null);
    scheduleNoteSave();
  });
});
document.getElementById("note-font").addEventListener("change", (e) => {
  focusNoteBody();
  document.execCommand("fontName", false, e.target.value);
  scheduleNoteSave();
});
document.getElementById("note-size").addEventListener("change", (e) => {
  focusNoteBody();
  document.execCommand("fontSize", false, e.target.value);
  scheduleNoteSave();
});
document.getElementById("note-color").addEventListener("input", (e) => {
  focusNoteBody();
  document.execCommand("foreColor", false, e.target.value);
  scheduleNoteSave();
});
document.getElementById("note-highlight").addEventListener("input", (e) => {
  focusNoteBody();
  document.execCommand("hiliteColor", false, e.target.value);
  scheduleNoteSave();
});

/* ============================================================
   FLASHCARDS (simplified Leitner spaced repetition)
   ============================================================ */
const LEITNER_INTERVAL_DAYS = { 1: 0, 2: 2, 3: 4, 4: 9, 5: 16 };
let studyQueue = [];
let studyIndex = 0;
let cardFlipped = false;

document.querySelectorAll("#cards-tabs .chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll("#cards-tabs .chip").forEach((c) => c.classList.remove("is-active"));
    chip.classList.add("is-active");
    const view = chip.dataset.cardview;
    document.getElementById("cards-study").hidden = view !== "study";
    document.getElementById("cards-manage").hidden = view !== "manage";
    document.getElementById("cards-quizzes").hidden = view !== "quizzes";
    if (view === "quizzes") renderQuizzes();
    if (view === "manage") renderDeckManager();
  });
});

function renderCards() {
  buildStudyQueue();
  renderStudyCard();
  renderDeckManager();
  if (!document.getElementById("cards-quizzes").hidden) renderQuizzes();
}

/* ============================================================
   QUIZZES (made in Study Room, taken here)
   quiz = { id, title, courseCode, questions:[{q, options[], answer, explanation}], attempts:[{date, score, total}] }
   ============================================================ */
let quizzesCourseFilter = "*";
let activeQuiz = null; // { id, index, answers: [] }

function renderQuizzes() {
  const el = document.getElementById("cards-quizzes");
  if (activeQuiz) { renderQuizQuestion(); return; }
  const all = store.get(KEYS.quizzes, []);
  const quizzes = all.filter((q) => quizzesCourseFilter === "*" || (q.courseCode || "") === quizzesCourseFilter)
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  el.innerHTML = `
    <div class="toolbar toolbar-tight"><h2>Quizzes</h2>
      <select id="quizzes-filter" class="select-course">${courseFilterOptions(all, quizzesCourseFilter)}</select></div>
    <div class="stack">
      ${quizzes.map((q) => {
        const best = (q.attempts || []).reduce((m, a) => Math.max(m, Math.round((a.score / a.total) * 100)), -1);
        return `<div class="deck-row">
          <div>${q.courseCode ? `<span class="course-tag" style="background:${noteColor(q.courseCode)}">${escapeHtml(q.courseCode)}</span> ` : ""}<b>${escapeHtml(q.title)}</b>
            <span class="muted">· ${q.questions.length} questions${best >= 0 ? ` · best ${best}%` : ""}</span></div>
          <div class="row-actions">
            <button class="btn-primary btn-sm" data-start-quiz="${q.id}">${best >= 0 ? "Retake" : "Start"}</button>
            <button class="icon-btn" data-del-quiz="${q.id}">🗑</button>
          </div>
        </div>`;
      }).join("") || `<div class="empty-state">No quizzes yet. In a Study Room chat, ask Claude to "make a quiz and send it to Desk".</div>`}
    </div>`;
  document.getElementById("quizzes-filter").addEventListener("change", (e) => { quizzesCourseFilter = e.target.value; renderQuizzes(); });
  el.querySelectorAll("[data-start-quiz]").forEach((b) => b.addEventListener("click", () => {
    activeQuiz = { id: b.dataset.startQuiz, index: 0, answers: [] };
    renderQuizQuestion();
  }));
  el.querySelectorAll("[data-del-quiz]").forEach((b) => b.addEventListener("click", () => {
    if (!confirm("Delete this quiz?")) return;
    store.set(KEYS.quizzes, store.get(KEYS.quizzes, []).filter((q) => q.id !== b.dataset.delQuiz));
    renderQuizzes();
  }));
}

function renderQuizQuestion() {
  const el = document.getElementById("cards-quizzes");
  const quiz = store.get(KEYS.quizzes, []).find((q) => q.id === activeQuiz.id);
  if (!quiz) { activeQuiz = null; renderQuizzes(); return; }
  const i = activeQuiz.index;
  if (i >= quiz.questions.length) {
    const score = activeQuiz.answers.filter((a, k) => a === quiz.questions[k].answer).length;
    const total = quiz.questions.length;
    const list = store.get(KEYS.quizzes, []);
    const stored = list.find((q) => q.id === quiz.id);
    stored.attempts = [...(stored.attempts || []), { date: todayISO(), score, total }];
    store.set(KEYS.quizzes, list);
    const missed = quiz.questions.map((q, k) => ({ q, k })).filter(({ q, k }) => activeQuiz.answers[k] !== q.answer);
    el.innerHTML = `
      <div class="quiz-result"><div class="quiz-score">${Math.round((score / total) * 100)}%</div>
        <div class="muted">${score} of ${total} correct · ${escapeHtml(quiz.title)}</div></div>
      ${missed.length ? `<h3 class="settings-sub">Review what you missed</h3>${missed.map(({ q, k }) => `
        <div class="quiz-review"><b>${escapeHtml(q.q)}</b><br/>
          <span class="bad-text">Your answer: ${escapeHtml(q.options[activeQuiz.answers[k]] ?? "—")}</span><br/>
          <span class="good-text">Correct: ${escapeHtml(q.options[q.answer])}</span>
          ${q.explanation ? `<div class="muted">${escapeHtml(q.explanation)}</div>` : ""}</div>`).join("")}` : `<p class="muted">Perfect score.</p>`}
      <div class="modal-actions"><button class="btn-secondary" id="quiz-back">Back to quizzes</button><button class="btn-primary" id="quiz-again">Retake</button></div>`;
    document.getElementById("quiz-back").addEventListener("click", () => { activeQuiz = null; renderQuizzes(); });
    document.getElementById("quiz-again").addEventListener("click", () => { activeQuiz = { id: quiz.id, index: 0, answers: [] }; renderQuizQuestion(); });
    return;
  }
  const q = quiz.questions[i];
  const picked = activeQuiz.answers[i];
  const answered = picked !== undefined;
  el.innerHTML = `
    <span class="deck-pill">${escapeHtml(quiz.title)} · ${i + 1} / ${quiz.questions.length}</span>
    <div class="quiz-q">${escapeHtml(q.q)}</div>
    <div class="quiz-options">
      ${q.options.map((o, k) => {
        let cls = "";
        if (answered && k === q.answer) cls = "is-correct";
        else if (answered && k === picked) cls = "is-wrong";
        return `<button class="quiz-opt ${cls}" data-opt="${k}" ${answered ? "disabled" : ""}>${escapeHtml(o)}</button>`;
      }).join("")}
    </div>
    ${answered ? `<div class="quiz-expl ${picked === q.answer ? "good-text" : "bad-text"}">${picked === q.answer ? "Correct." : "Not quite."} ${escapeHtml(q.explanation || "")}</div>
      <div class="modal-actions"><button class="btn-secondary" id="quiz-quit">Quit</button><button class="btn-primary" id="quiz-next">${i + 1 < quiz.questions.length ? "Next" : "See score"}</button></div>`
      : `<div class="modal-actions"><button class="btn-secondary" id="quiz-quit">Quit</button></div>`}`;
  el.querySelectorAll("[data-opt]").forEach((b) => b.addEventListener("click", () => {
    activeQuiz.answers[i] = Number(b.dataset.opt);
    renderQuizQuestion();
  }));
  document.getElementById("quiz-quit").addEventListener("click", () => { activeQuiz = null; renderQuizzes(); });
  const next = document.getElementById("quiz-next");
  if (next) next.addEventListener("click", () => { activeQuiz.index += 1; renderQuizQuestion(); });
}

function buildStudyQueue() {
  const cards = store.get(KEYS.cards, []);
  const today = todayISO();
  studyQueue = cards.filter((c) => !c.nextReview || c.nextReview <= today);
  studyIndex = 0;
  cardFlipped = false;
}

function renderStudyCard() {
  const el = document.getElementById("cards-study");
  const decks = store.get(KEYS.decks, []);
  if (!studyQueue.length) {
    el.innerHTML = `<div class="empty-state">No cards due right now. Add some in "Manage decks", or check back later.</div>`;
    return;
  }
  const card = studyQueue[studyIndex];
  const deck = decks.find((d) => d.id === card.deckId);
  el.innerHTML = `
    <span class="deck-pill">${escapeHtml(deck ? deck.name : "Deck")} · ${studyIndex + 1} / ${studyQueue.length}</span>
    <div class="flip-card" id="flip-card">${escapeHtml(cardFlipped ? card.back : card.front)}</div>
    <div class="muted">${cardFlipped ? "Rate yourself" : "Tap the card to reveal the answer"}</div>
    ${cardFlipped ? `
      <div class="grade-row">
        <button class="grade-btn" style="background:var(--red)" id="grade-again">Didn't know</button>
        <button class="grade-btn" style="background:var(--green)" id="grade-good">Knew it</button>
      </div>` : ""}
  `;
  document.getElementById("flip-card").addEventListener("click", () => { cardFlipped = !cardFlipped; renderStudyCard(); });
  if (cardFlipped) {
    document.getElementById("grade-again").addEventListener("click", () => gradeCard(card, false));
    document.getElementById("grade-good").addEventListener("click", () => gradeCard(card, true));
  }
}

function gradeCard(card, knew) {
  const cards = store.get(KEYS.cards, []);
  const stored = cards.find((c) => c.id === card.id);
  stored.box = knew ? Math.min((stored.box || 1) + 1, 5) : 1;
  const interval = LEITNER_INTERVAL_DAYS[stored.box];
  const next = new Date();
  next.setDate(next.getDate() + interval);
  stored.nextReview = next.toISOString().slice(0, 10);
  stored.lastReviewed = todayISO();
  store.set(KEYS.cards, cards);
  studyIndex += 1;
  cardFlipped = false;
  if (studyIndex >= studyQueue.length) buildStudyQueue();
  renderStudyCard();
}

let decksCourseFilter = "*";
function renderDeckManager() {
  const allDecks = store.get(KEYS.decks, []);
  const decks = allDecks.filter((d) => decksCourseFilter === "*" || (d.courseCode || "") === decksCourseFilter)
    .sort((a, b) => (a.courseCode || "~").localeCompare(b.courseCode || "~") || a.name.localeCompare(b.name));
  const cards = store.get(KEYS.cards, []);
  const el = document.getElementById("cards-manage");
  el.innerHTML = `
    <div class="toolbar toolbar-tight"><h2>Decks</h2>
      <div class="row-actions"><select id="decks-filter" class="select-course">${courseFilterOptions(allDecks, decksCourseFilter)}</select>
      <button class="btn-primary btn-sm" id="btn-add-deck">+ New deck</button></div></div>
    <div class="stack" id="deck-rows">
      ${decks.map((d) => {
        const count = cards.filter((c) => c.deckId === d.id).length;
        return `<div class="deck-row">
          <div>${d.courseCode ? `<span class="course-tag" style="background:${noteColor(d.courseCode)}">${escapeHtml(d.courseCode)}</span> ` : ""}<b>${escapeHtml(d.name)}</b> <span class="muted">· ${count} cards</span>${sourceBadge(d.source)}</div>
          <div class="row-actions">
            <button class="btn-secondary btn-sm" data-add-card="${d.id}">+ Card</button>
            <button class="icon-btn" data-del-deck="${d.id}">🗑</button>
          </div>
        </div>`;
      }).join("") || `<div class="empty-state">No decks yet — add one to start.</div>`}
    </div>
  `;
  document.getElementById("decks-filter").addEventListener("change", (e) => { decksCourseFilter = e.target.value; renderDeckManager(); });
  document.getElementById("btn-add-deck").addEventListener("click", () => {
    modal.open("New deck", `
      <div class="form-field"><label>Deck name</label><input id="f-name" placeholder="e.g. Chapter 3 — Inheritance" /></div>
      <div class="form-field"><label>Course</label><select id="f-course"><option value="">General</option>${termOptionGroupsHtml()}</select></div>
      <div class="modal-actions"><button class="btn-secondary" id="f-cancel">Cancel</button><button class="btn-primary" id="f-save">Create</button></div>
    `, (body) => {
      body.querySelector("#f-cancel").addEventListener("click", () => modal.close());
      body.querySelector("#f-save").addEventListener("click", () => {
        const name = body.querySelector("#f-name").value.trim();
        if (!name) return;
        const list = store.get(KEYS.decks, []);
        list.push({ id: uid(), name, courseCode: body.querySelector("#f-course").value });
        store.set(KEYS.decks, list);
        modal.close();
        renderDeckManager();
      });
    });
  });
  document.querySelectorAll("[data-add-card]").forEach((btn) => btn.addEventListener("click", () => {
    const deckId = btn.dataset.addCard;
    modal.open("New flashcard", `
      <div class="form-field"><label>Front</label><textarea id="f-front" rows="2" placeholder="Question / term"></textarea></div>
      <div class="form-field"><label>Back</label><textarea id="f-back" rows="2" placeholder="Answer / definition"></textarea></div>
      <div class="modal-actions"><button class="btn-secondary" id="f-cancel">Cancel</button><button class="btn-primary" id="f-save">Add card</button></div>
    `, (body) => {
      body.querySelector("#f-cancel").addEventListener("click", () => modal.close());
      body.querySelector("#f-save").addEventListener("click", () => {
        const front = body.querySelector("#f-front").value.trim();
        const back = body.querySelector("#f-back").value.trim();
        if (!front || !back) { toast("Both sides are required"); return; }
        const list = store.get(KEYS.cards, []);
        list.push({ id: uid(), deckId, front, back, box: 1, nextReview: todayISO() });
        store.set(KEYS.cards, list);
        modal.close();
        renderDeckManager();
        toast("Card added");
      });
    });
  }));
  document.querySelectorAll("[data-del-deck]").forEach((btn) => btn.addEventListener("click", () => {
    const deckId = btn.dataset.delDeck;
    store.set(KEYS.decks, store.get(KEYS.decks, []).filter((d) => d.id !== deckId));
    store.set(KEYS.cards, store.get(KEYS.cards, []).filter((c) => c.deckId !== deckId));
    renderDeckManager();
    toast("Deck removed");
  }));
}

/* ============================================================
   FOCUS / POMODORO
   ============================================================ */
let timerState = { running: false, mode: "focus", remaining: 25 * 60, intervalId: null };

function refreshTimerSettingsFromStore() {
  const s = store.get(KEYS.settings, { focusLen: 25, breakLen: 5 });
  document.getElementById("focus-len").value = s.focusLen;
  document.getElementById("break-len").value = s.breakLen;
  if (!timerState.running) timerState.remaining = s.focusLen * 60;
  renderTimer();
}

function renderTimer() {
  const m = Math.floor(timerState.remaining / 60).toString().padStart(2, "0");
  const s = (timerState.remaining % 60).toString().padStart(2, "0");
  document.getElementById("timer-display").textContent = `${m}:${s}`;
  document.getElementById("timer-mode-label").textContent = timerState.mode === "focus" ? "Focus" : "Break";
  document.getElementById("timer-toggle").textContent = timerState.running ? "Pause" : "Start";
}

function tickTimer() {
  timerState.remaining -= 1;
  if (timerState.remaining <= 0) {
    if (timerState.mode === "focus") logFocusSession(Number(document.getElementById("focus-len").value) || 25);
    switchTimerMode();
  }
  renderTimer();
}

function switchTimerMode() {
  const s = store.get(KEYS.settings, { focusLen: 25, breakLen: 5 });
  timerState.mode = timerState.mode === "focus" ? "break" : "focus";
  timerState.remaining = (timerState.mode === "focus" ? s.focusLen : s.breakLen) * 60;
  toast(timerState.mode === "focus" ? "Break's over — back to focus" : "Nice work — take a break");
}

function logFocusSession(minutes) {
  const log = store.get(KEYS.focusLog, []);
  log.unshift({ id: uid(), date: todayISO(), minutes });
  store.set(KEYS.focusLog, log.slice(0, 50));
  renderFocusLog();
}
function renderFocusLog() {
  const log = store.get(KEYS.focusLog, []);
  document.getElementById("focus-log").innerHTML = log.length
    ? log.map((l) => `<div class="row-item"><div class="row-main"><div class="row-title">${l.minutes} min focus session</div><div class="row-sub">${fmtDate(l.date)}</div></div></div>`).join("")
    : `<div class="empty-state">No sessions logged yet.</div>`;
}

document.getElementById("timer-toggle").addEventListener("click", () => {
  timerState.running = !timerState.running;
  if (timerState.running) {
    timerState.intervalId = setInterval(tickTimer, 1000);
  } else {
    clearInterval(timerState.intervalId);
  }
  renderTimer();
});
document.getElementById("timer-reset").addEventListener("click", () => {
  clearInterval(timerState.intervalId);
  timerState.running = false;
  const s = store.get(KEYS.settings, { focusLen: 25 });
  timerState.remaining = (timerState.mode === "focus" ? s.focusLen : s.breakLen) * 60;
  renderTimer();
});
document.getElementById("timer-skip").addEventListener("click", () => {
  clearInterval(timerState.intervalId);
  timerState.running = false;
  switchTimerMode();
  renderTimer();
});
["focus-len", "break-len"].forEach((id) => {
  document.getElementById(id).addEventListener("change", () => {
    const settings = store.get(KEYS.settings, {});
    settings.focusLen = Number(document.getElementById("focus-len").value) || 25;
    settings.breakLen = Number(document.getElementById("break-len").value) || 5;
    store.set(KEYS.settings, settings);
    if (!timerState.running) {
      timerState.remaining = (timerState.mode === "focus" ? settings.focusLen : settings.breakLen) * 60;
      renderTimer();
    }
  });
});

/* ============================================================
   LIFE (habits + goals)
   ============================================================ */
function habitStreak(habit) {
  let streak = 0;
  let d = new Date();
  while (true) {
    const iso = d.toISOString().slice(0, 10);
    if (habit.completions && habit.completions[iso]) {
      streak += 1;
      d.setDate(d.getDate() - 1);
    } else break;
  }
  return streak;
}

function renderLife() {
  const habits = store.get(KEYS.habits, []);
  const today = todayISO();
  document.getElementById("habits-list").innerHTML = habits.map((h) => {
    const done = !!(h.completions && h.completions[today]);
    return `<div class="row-item ${done ? "is-done" : ""}">
      <button class="row-check ${done ? "checked" : ""}" data-habit-toggle="${h.id}"></button>
      <div class="row-main"><div class="row-title">${escapeHtml(h.name)}</div><div class="row-sub">${habitStreak(h)} day streak</div></div>
      <div class="row-actions"><button class="icon-btn" data-del-habit="${h.id}">🗑</button></div>
    </div>`;
  }).join("") || `<div class="empty-state">No habits yet.</div>`;

  document.querySelectorAll("[data-habit-toggle]").forEach((btn) => btn.addEventListener("click", () => {
    const list = store.get(KEYS.habits, []);
    const h = list.find((x) => x.id === btn.dataset.habitToggle);
    h.completions = h.completions || {};
    if (h.completions[today]) delete h.completions[today]; else h.completions[today] = true;
    store.set(KEYS.habits, list);
    renderLife();
  }));
  document.querySelectorAll("[data-del-habit]").forEach((btn) => btn.addEventListener("click", () => {
    store.set(KEYS.habits, store.get(KEYS.habits, []).filter((h) => h.id !== btn.dataset.delHabit));
    renderLife();
  }));

  const goals = store.get(KEYS.goals, []);
  document.getElementById("goals-list").innerHTML = goals.map((g) => `
    <div class="row-item ${g.completed ? "is-done" : ""}">
      <button class="row-check ${g.completed ? "checked" : ""}" data-goal-toggle="${g.id}"></button>
      <div class="row-main"><div class="row-title">${escapeHtml(g.title)}</div><div class="row-sub">${g.targetDate ? "By " + fmtDate(g.targetDate) : "No target date"}</div></div>
      <div class="row-actions"><button class="icon-btn" data-del-goal="${g.id}">🗑</button></div>
    </div>`).join("") || `<div class="empty-state">No goals yet.</div>`;

  document.querySelectorAll("[data-goal-toggle]").forEach((btn) => btn.addEventListener("click", () => {
    const list = store.get(KEYS.goals, []);
    const g = list.find((x) => x.id === btn.dataset.goalToggle);
    g.completed = !g.completed;
    store.set(KEYS.goals, list);
    renderLife();
  }));
  document.querySelectorAll("[data-del-goal]").forEach((btn) => btn.addEventListener("click", () => {
    store.set(KEYS.goals, store.get(KEYS.goals, []).filter((g) => g.id !== btn.dataset.delGoal));
    renderLife();
  }));
}

document.getElementById("btn-add-habit").addEventListener("click", () => {
  modal.open("New habit", `
    <div class="form-field"><label>Habit</label><input id="f-name" placeholder="e.g. Read for 20 minutes" /></div>
    <div class="modal-actions"><button class="btn-secondary" id="f-cancel">Cancel</button><button class="btn-primary" id="f-save">Add</button></div>
  `, (body) => {
    body.querySelector("#f-cancel").addEventListener("click", () => modal.close());
    body.querySelector("#f-save").addEventListener("click", () => {
      const name = body.querySelector("#f-name").value.trim();
      if (!name) return;
      const list = store.get(KEYS.habits, []);
      list.push({ id: uid(), name, completions: {} });
      store.set(KEYS.habits, list);
      modal.close();
      renderLife();
    });
  });
});

document.getElementById("btn-add-goal").addEventListener("click", () => {
  modal.open("New goal", `
    <div class="form-field"><label>Goal</label><input id="f-title" placeholder="e.g. Land a Q1 co-op interview" /></div>
    <div class="form-field"><label>Target date</label><input id="f-date" type="date" /></div>
    <div class="modal-actions"><button class="btn-secondary" id="f-cancel">Cancel</button><button class="btn-primary" id="f-save">Add</button></div>
  `, (body) => {
    body.querySelector("#f-cancel").addEventListener("click", () => modal.close());
    body.querySelector("#f-save").addEventListener("click", () => {
      const title = body.querySelector("#f-title").value.trim();
      if (!title) return;
      const list = store.get(KEYS.goals, []);
      list.push({ id: uid(), title, targetDate: body.querySelector("#f-date").value, completed: false });
      store.set(KEYS.goals, list);
      modal.close();
      renderLife();
    });
  });
});

/* ============================================================
   SETTINGS
   ============================================================ */
function applyTheme() {
  const s = store.get(KEYS.settings, { theme: "system" });
  document.documentElement.setAttribute("data-theme", s.theme === "system" ? "" : s.theme);
  document.getElementById("theme-select").value = s.theme;
}
document.getElementById("theme-select").addEventListener("change", (e) => {
  const s = store.get(KEYS.settings, {});
  s.theme = e.target.value;
  store.set(KEYS.settings, s);
  applyTheme();
});

document.getElementById("btn-export").addEventListener("click", () => {
  const backup = {};
  Object.entries(KEYS).forEach(([name, key]) => (backup[name] = store.get(key, null)));
  backup._exportedAt = new Date().toISOString();
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `desk-backup-${todayISO()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});
document.getElementById("btn-import").addEventListener("click", () => document.getElementById("import-file").click());
document.getElementById("import-file").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      Object.entries(KEYS).forEach(([name, key]) => {
        if (data[name] !== undefined) store.set(key, data[name]);
      });
      normalizeTermData();
      toast("Backup imported");
      goto("dashboard");
      applyTheme();
    } catch (err) {
      toast("That file couldn't be read");
    }
  };
  reader.readAsText(file);
});
document.getElementById("btn-reset-schedule").addEventListener("click", () => {
  const names = SEED_TERMS.map((t) => t.name).join(" and ");
  if (confirm(`Restore the ${names} class lists to their defaults? Terms you created yourself, and your tasks, notes and flashcards, aren't touched.`)) {
    const seedIds = SEED_TERMS.map((t) => t.id);
    const terms = store.get(KEYS.terms, []).filter((t) => !seedIds.includes(t.id));
    terms.push(...SEED_TERMS.map(({ courses: _c, ...meta }) => meta));
    const kept = store.get(KEYS.courses, []).filter((c) => !seedIds.includes(c.term));
    SEED_TERMS.forEach((t) => kept.push(...t.courses.map((c) => ({ ...c, term: t.id }))));
    store.set(KEYS.terms, terms);
    store.set(KEYS.courses, kept);
    toast("Default schedules restored");
    renderSchedule();
  }
});
document.getElementById("app-version").textContent = `Desk — version ${APP_VERSION}`;

/* ============================================================
   BOOT
   ============================================================ */
initData();
applyTheme();
refreshTimerSettingsFromStore();
renderFocusLog();
goto((location.hash || "#dashboard").slice(1));
window.addEventListener("hashchange", () => { const v = location.hash.slice(1); if (v && v !== currentView) goto(v); });

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((err) => console.warn("SW registration failed", err));
  });
}
