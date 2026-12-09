/* ============================================================
   DESK — sync.js  (Desk Cloud)
   One built-in Supabase backend ("Desk" project) gives:
     • cross-device sync (iPhone ⇄ PC) using a private sync code
     • D2L / DC Connect calendar → Desk tasks (checked every 30 min)
     • push notifications (class soon, due dates, new D2L items…)
     • Study Room inbox: notes, flashcard decks and quizzes that
       Claude sends from your Study Room chats land here.
   Loaded after app.js, so it can use store, KEYS, toast, uid,
   escapeHtml, refreshAllViews from there.
   ============================================================ */

const CLOUD = {
  url: "https://xybdxvkfxmuqlyqkaeft.supabase.co",
  // Publishable key: safe to ship in a public site. Every call also
  // needs your private sync code, which never leaves your devices.
  key: "sb_publishable_EirdXdJ_yuD35mLn39dNTg_kcQOzIZJ",
};
const SYNC_KEYS = {
  code: "desk.sync.code",
  lastSync: "desk.sync.lastSyncedAt",
};
const NOTIFY_TYPES = [
  ["newD2L", "New D2L items", "When a professor posts a new assignment, quiz or event, or moves a due date"],
  ["due24", "Due within 24 hours", "One reminder the day before"],
  ["due2", "Due in 2 hours", "Last call before the deadline"],
  ["exam3", "Exam in 3 days", "Heads-up to start reviewing flashcards"],
  ["classSoon", "Class starting soon", "About 15 minutes before each class (current term)"],
  ["morning", "Morning summary", "7:30 AM: today's classes and what's due"],
  ["overdue", "Overdue nudge", "6 PM, only if something is overdue"],
  ["weekly", "Weekly preview", "Sunday 6 PM: what's due this week"],
  ["habits", "Habit check-in", "9 PM, only if a habit is still open"],
];

let syncDebounceTimer = null;
let isApplyingRemote = false;

function getSyncCode() { return localStorage.getItem(SYNC_KEYS.code) || ""; }
function isSyncConfigured() { return getSyncCode().length >= 20; }

async function rpc(name, args) {
  const res = await fetch(`${CLOUD.url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: CLOUD.key, Authorization: `Bearer ${CLOUD.key}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error((data && data.message) || `Cloud error ${res.status}`);
  return data;
}
async function worker(action) {
  const res = await fetch(`${CLOUD.url}/functions/v1/desk-cron`, {
    method: "POST",
    headers: { apikey: CLOUD.key, "Content-Type": "application/json" },
    body: JSON.stringify({ action, code: getSyncCode() }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Worker error ${res.status}`);
  return data;
}

/* ---------- state sync ---------- */
function collectSyncPayload() {
  const payload = {};
  Object.entries(KEYS).forEach(([name, key]) => (payload[name] = store.get(key, null)));
  return payload;
}
function applySyncPayload(payload) {
  isApplyingRemote = true;
  // Cloud data saved by an older version has no term tabs, so its class
  // list would wipe one term. Keep this device's terms + classes instead.
  const oldFormat = !Array.isArray(payload.terms);
  Object.entries(KEYS).forEach(([name, key]) => {
    if (oldFormat && (name === "courses" || name === "terms")) return;
    if (payload[name] !== undefined && payload[name] !== null) store.set(key, payload[name]);
  });
  normalizeTermData();
  isApplyingRemote = false;
  if (oldFormat) scheduleSyncPush();
}

async function pushSync(showFeedback) {
  if (!isSyncConfigured()) return;
  try {
    const t = await rpc("desk_push", { p_code: getSyncCode(), p_state: collectSyncPayload() });
    localStorage.setItem(SYNC_KEYS.lastSync, t);
    updateSyncStatusUI();
    if (showFeedback) toast("Synced to cloud");
  } catch (err) {
    console.error("push sync failed", err);
    if (showFeedback) toast("Sync failed — " + err.message);
  }
}

async function pullSync(showFeedback) {
  if (!isSyncConfigured()) return;
  try {
    const data = await rpc("desk_pull", { p_code: getSyncCode() });
    if (data && data.state && data.updated_at) {
      const last = localStorage.getItem(SYNC_KEYS.lastSync);
      if (!last || new Date(data.updated_at) > new Date(last)) {
        applySyncPayload(data.state);
        localStorage.setItem(SYNC_KEYS.lastSync, data.updated_at);
        refreshAllViews();
        if (showFeedback) toast("Pulled latest data");
      } else if (showFeedback) toast("Already up to date");
    } else if (data && !data.state) {
      await pushSync(false); // cloud is empty: seed it from this device
    }
    await pullInbox();
    updateSyncStatusUI();
  } catch (err) {
    console.error("pull sync failed", err);
    if (showFeedback) toast("Sync failed — " + err.message);
  }
}

function scheduleSyncPush() {
  if (isApplyingRemote || !isSyncConfigured()) return;
  clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(() => pushSync(false), 2500);
}

/* ---------- inbox: D2L tasks + Study Room notes/decks/quizzes ---------- */
// Very small Markdown → HTML (headings, lists, bold/italic, code, paragraphs).
function mdToHtml(md) {
  const inline = (s) => escapeHtml(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<i>$2</i>");
  const out = [];
  let list = null;
  let code = null;
  for (const line of String(md || "").split(/\r?\n/)) {
    if (line.startsWith("```")) {
      if (code) { out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`); code = null; } else code = [];
      continue;
    }
    if (code) { code.push(line); continue; }
    const li = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)$/);
    if (li) { if (!list) { list = []; } list.push(`<li>${inline(li[1])}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join("")}</ul>`); list = null; }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) { out.push(`<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`); continue; }
    if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`<ul>${list.join("")}</ul>`);
  if (code) out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
  return out.join("");
}

function importInboxItem(item) {
  const p = item.payload || {};
  const course = item.course_code || p.courseCode || "";
  const title = item.title || p.title || "Untitled";
  const now = new Date().toISOString();

  if (item.kind === "task") {
    const list = store.get(KEYS.assignments, []);
    const existing = p.d2lUid && list.find((a) => a.d2lUid === p.d2lUid);
    if (existing) {
      Object.assign(existing, { title, courseCode: course || existing.courseCode, dueDate: p.dueDate, dueTime: p.dueTime || "", url: p.url || existing.url });
    } else {
      list.push({
        id: uid(), title, courseCode: course, type: p.type === "exam" ? "exam" : "assignment",
        dueDate: p.dueDate || todayISO(), dueTime: p.dueTime || "", priority: p.priority || "medium",
        completed: false, d2lUid: p.d2lUid || undefined, url: p.url || "", source: item.source,
      });
    }
    store.set(KEYS.assignments, list);
    return;
  }
  if (item.kind === "note") {
    const notes = store.get(KEYS.notes, []);
    const bodyHtml = p.bodyHtml || mdToHtml(p.markdown || p.body || "");
    notes.push({ id: uid(), title, bodyHtml, courseCode: course, updatedAt: now, source: item.source, topic: p.topic || "" });
    store.set(KEYS.notes, notes);
    return;
  }
  if (item.kind === "deck") {
    const decks = store.get(KEYS.decks, []);
    let deck = decks.find((d) => d.name === title && (d.courseCode || "") === course);
    if (!deck) { deck = { id: uid(), name: title, courseCode: course, source: item.source }; decks.push(deck); }
    const cards = store.get(KEYS.cards, []);
    (p.cards || []).forEach((c) => {
      if (!c || !c.front || !c.back) return;
      if (cards.some((x) => x.deckId === deck.id && x.front === c.front)) return;
      cards.push({ id: uid(), deckId: deck.id, front: String(c.front), back: String(c.back), box: 1, nextReview: todayISO() });
    });
    store.set(KEYS.decks, decks);
    store.set(KEYS.cards, cards);
    return;
  }
  if (item.kind === "quiz") {
    const quizzes = store.get(KEYS.quizzes, []);
    const questions = (p.questions || []).map((q) => ({
      q: String(q.q || q.question || ""),
      options: (q.options || q.choices || []).map(String),
      answer: Number(q.answer ?? q.correct ?? 0),
      explanation: String(q.explanation || ""),
    })).filter((q) => q.q && q.options.length >= 2);
    if (questions.length) {
      quizzes.push({ id: uid(), title, courseCode: course, questions, attempts: [], createdAt: now, source: item.source });
      store.set(KEYS.quizzes, quizzes);
    }
  }
}

let inboxBusy = false;
async function pullInbox() {
  if (!isSyncConfigured() || inboxBusy) return;
  inboxBusy = true;
  try {
    const items = await rpc("desk_inbox", { p_code: getSyncCode() });
    if (!items || !items.length) return;
    const done = [];
    const counts = { d2l: 0, study_room: 0 };
    for (const it of items) {
      try { importInboxItem(it); done.push(it.id); counts[it.source === "d2l" ? "d2l" : "study_room"]++; }
      catch (e) { console.error("inbox item failed", it, e); }
    }
    if (done.length) await rpc("desk_inbox_ack", { p_code: getSyncCode(), p_ids: done });
    const parts = [];
    if (counts.d2l) parts.push(`${counts.d2l} from D2L`);
    if (counts.study_room) parts.push(`${counts.study_room} from Study Room`);
    if (parts.length) toast(`Added ${parts.join(" and ")}`);
    refreshAllViews();
  } catch (err) {
    console.error("inbox pull failed", err);
  } finally {
    inboxBusy = false;
  }
}

/* ---------- push notifications ---------- */
function urlB64ToUint8Array(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}
function isIos() { return /iphone|ipad|ipod/i.test(navigator.userAgent); }
function isStandalone() { return window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; }
function deviceLabel() {
  if (isIos()) return "iPhone";
  if (/windows/i.test(navigator.userAgent)) return "Windows PC";
  if (/android/i.test(navigator.userAgent)) return "Android";
  if (/mac os/i.test(navigator.userAgent)) return "Mac";
  return "Browser";
}

async function enableNotifications() {
  if (!isSyncConfigured()) { toast("Set up Desk Cloud first"); return; }
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    toast(isIos() && !isStandalone() ? "On iPhone: Share → Add to Home Screen, then open Desk from there" : "This browser can't do push notifications");
    return;
  }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") { toast("Notifications were blocked — allow them in browser settings"); return; }
  try {
    const { publicKey } = await worker("vapid");
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(publicKey) });
    const j = sub.toJSON();
    await rpc("desk_subscribe", { p_code: getSyncCode(), p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_label: deviceLabel() });
    toast("Notifications on for this device");
    renderCloudSettings();
  } catch (err) {
    console.error(err);
    toast("Couldn't turn on notifications — " + err.message);
  }
}
async function disableNotifications() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      if (isSyncConfigured()) await rpc("desk_unsubscribe", { p_code: getSyncCode(), p_endpoint: sub.endpoint }).catch(() => {});
      await sub.unsubscribe();
    }
    toast("Notifications off for this device");
    renderCloudSettings();
  } catch (err) { toast("Couldn't turn off — " + err.message); }
}
async function thisDeviceSubscribed() {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return false;
    const reg = await navigator.serviceWorker.getRegistration();
    return !!(reg && (await reg.pushManager.getSubscription()));
  } catch { return false; }
}

/* ---------- Settings UI ---------- */
function updateSyncStatusUI() {
  const el = document.getElementById("sync-status");
  if (!el) return;
  if (!isSyncConfigured()) { el.textContent = "Not connected. Everything is only on this device."; return; }
  const last = localStorage.getItem(SYNC_KEYS.lastSync);
  el.textContent = last
    ? `Connected — last synced ${new Date(last).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`
    : "Connected — syncing…";
}

async function renderCloudSettings() {
  const wrap = document.getElementById("cloud-settings");
  if (!wrap) return;
  const code = getSyncCode();

  if (!isSyncConfigured()) {
    wrap.innerHTML = `
      <p class="muted">Turn this on to sync your iPhone and PC, pull assignments from D2L, get notifications, and receive notes, flashcards and quizzes from your Study Room.</p>
      <div class="settings-row"><button class="btn-primary btn-sm" id="btn-cloud-new">Set up on this device (first time)</button></div>
      <div class="form-field"><label>Already set up on another device? Paste its sync code</label>
        <div style="display:flex;gap:8px;"><input id="cloud-code" placeholder="desk-…" style="flex:1" autocomplete="off" />
        <button class="btn-secondary btn-sm" id="btn-cloud-link">Link</button></div></div>
      <p class="muted" id="sync-status"></p>`;
    updateSyncStatusUI();
    document.getElementById("btn-cloud-new").addEventListener("click", async () => {
      const newCode = "desk-" + Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, "0")).join("");
      try {
        await rpc("desk_register", { p_code: newCode });
        localStorage.setItem(SYNC_KEYS.code, newCode);
        await pushSync(false);
        toast("Desk Cloud is on");
        renderCloudSettings();
      } catch (err) { toast(err.message); }
    });
    document.getElementById("btn-cloud-link").addEventListener("click", async () => {
      const c = document.getElementById("cloud-code").value.trim();
      if (c.length < 20) { toast("That code is too short"); return; }
      try {
        const st = await rpc("desk_status", { p_code: c });
        if (!st) { toast("No Desk Cloud found for that code"); return; }
        localStorage.setItem(SYNC_KEYS.code, c);
        localStorage.removeItem(SYNC_KEYS.lastSync);
        await pullSync(true);
        renderCloudSettings();
      } catch (err) { toast(err.message); }
    });
    return;
  }

  wrap.innerHTML = `<p class="muted">Loading…</p>`;
  let st = {};
  try { st = (await rpc("desk_status", { p_code: code })) || {}; } catch (err) { st = { error: err.message }; }
  const subscribed = await thisDeviceSubscribed();
  const notify = (store.get(KEYS.settings, {}).notify) || {};
  const iosHint = isIos() && !isStandalone()
    ? `<p class="hint-box">On iPhone, notifications only work from the Home Screen app: tap <b>Share → Add to Home Screen</b>, open Desk from there, then turn them on.</p>` : "";
  const d2lLine = st.d2l_connected
    ? (st.d2l_last_error
        ? `<span class="status-dot bad"></span>Problem: ${escapeHtml(st.d2l_last_error)}`
        : `<span class="status-dot ok"></span>Connected · ${st.d2l_items || 0} upcoming items · checked ${st.d2l_last_sync ? new Date(st.d2l_last_sync).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "soon"}`)
    : `<span class="status-dot"></span>Not connected`;

  wrap.innerHTML = `
    <p class="muted" id="sync-status"></p>
    <div class="form-field"><label>Your sync code (paste it on your other device to link it — keep it private)</label>
      <div style="display:flex;gap:8px;"><input id="cloud-code-show" type="password" value="${escapeHtml(code)}" readonly style="flex:1" />
      <button class="btn-secondary btn-sm" id="btn-code-show">Show</button><button class="btn-secondary btn-sm" id="btn-code-copy">Copy</button></div></div>
    <div class="settings-row">
      <button class="btn-secondary btn-sm" id="btn-sync-pull">Sync now</button>
      <button class="btn-secondary btn-sm" id="btn-cloud-off">Disconnect this device</button>
    </div>

    <h3 class="settings-sub">D2L / DC Connect</h3>
    <p class="muted">${d2lLine}</p>
    <details class="howto"><summary>Where do I get the link?</summary>
      <ol>
        <li>Open <b>DC Connect</b> (durhamcollege.desire2learn.com) and go to <b>Calendar</b>.</li>
        <li>If you don't see <b>Subscribe</b>: Settings → tick <b>Enable Calendar Feeds</b> → Save.</li>
        <li>Click <b>Subscribe</b>, choose <b>All Calendars and Tasks</b>, and copy the link.</li>
        <li>Paste it below. Desk checks it every 30 minutes. Treat it like a password.</li>
      </ol></details>
    <div class="form-field"><label>DC Connect calendar link</label>
      <div style="display:flex;gap:8px;"><input id="d2l-url" type="password" placeholder="${st.d2l_connected ? "Saved — paste a new link to replace it" : "https://durhamcollege.desire2learn.com/d2l/le/calendar/feed/…"}" style="flex:1" autocomplete="off" />
      <button class="btn-primary btn-sm" id="btn-d2l-save">Save</button></div></div>
    <div class="settings-row">
      <button class="btn-secondary btn-sm" id="btn-d2l-sync" ${st.d2l_connected ? "" : "disabled"}>Check D2L now</button>
      ${st.d2l_connected ? `<button class="btn-secondary btn-sm" id="btn-d2l-remove">Disconnect D2L</button>` : ""}
    </div>

    <h3 class="settings-sub">Notifications</h3>
    ${iosHint}
    <p class="muted">${subscribed ? `<span class="status-dot ok"></span>On for this device` : `<span class="status-dot"></span>Off for this device`} · ${st.push_devices || 0} device(s) total</p>
    <div class="settings-row">
      ${subscribed
        ? `<button class="btn-secondary btn-sm" id="btn-push-test">Send a test</button><button class="btn-secondary btn-sm" id="btn-push-off">Turn off here</button>`
        : `<button class="btn-primary btn-sm" id="btn-push-on">Turn on for this device</button>`}
    </div>
    <div class="notify-list">
      ${NOTIFY_TYPES.map(([k, label, sub]) => `
        <label class="notify-row"><input type="checkbox" data-notify="${k}" ${notify[k] === false ? "" : "checked"} />
          <span><b>${label}</b><br/><span class="muted">${sub}</span></span></label>`).join("")}
    </div>

    <h3 class="settings-sub">Study Room</h3>
    <p class="muted">In any Study Room chat, ask Claude to <b>"send this to Desk"</b> — notes, flashcard decks and quizzes show up here, filed under their course.</p>
  `;
  updateSyncStatusUI();

  const codeInput = document.getElementById("cloud-code-show");
  document.getElementById("btn-code-show").addEventListener("click", (e) => {
    codeInput.type = codeInput.type === "password" ? "text" : "password";
    e.target.textContent = codeInput.type === "password" ? "Show" : "Hide";
  });
  document.getElementById("btn-code-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(code); toast("Sync code copied"); } catch { codeInput.type = "text"; codeInput.select(); }
  });
  document.getElementById("btn-sync-pull").addEventListener("click", async () => { await pushSync(false); await pullSync(true); });
  document.getElementById("btn-cloud-off").addEventListener("click", () => {
    if (!confirm("Disconnect this device from Desk Cloud? Your data stays on this device and in the cloud.")) return;
    localStorage.removeItem(SYNC_KEYS.code);
    localStorage.removeItem(SYNC_KEYS.lastSync);
    renderCloudSettings();
  });
  document.getElementById("btn-d2l-save").addEventListener("click", async () => {
    const url = document.getElementById("d2l-url").value.trim();
    if (!url) { toast("Paste the calendar link first"); return; }
    try {
      await rpc("desk_set_d2l", { p_code: code, p_url: url });
      toast("D2L link saved — checking now…");
      const r = await worker("sync");
      if (r.result && r.result.error) toast("D2L: " + r.result.error);
      await pullInbox();
      renderCloudSettings();
    } catch (err) { toast(err.message); }
  });
  const syncBtn = document.getElementById("btn-d2l-sync");
  if (syncBtn) syncBtn.addEventListener("click", async () => {
    syncBtn.disabled = true;
    try {
      const r = await worker("sync");
      const res = r.result || {};
      toast(r.throttled ? "Just checked — try again in a moment" : res.error ? "D2L: " + res.error : `D2L checked · ${res.new || 0} new`);
      await pullInbox();
    } catch (err) { toast(err.message); }
    renderCloudSettings();
  });
  const rm = document.getElementById("btn-d2l-remove");
  if (rm) rm.addEventListener("click", async () => {
    if (!confirm("Stop syncing from D2L? Tasks already in Desk stay.")) return;
    await rpc("desk_set_d2l", { p_code: code, p_url: "" });
    renderCloudSettings();
  });
  const on = document.getElementById("btn-push-on");
  if (on) on.addEventListener("click", enableNotifications);
  const off = document.getElementById("btn-push-off");
  if (off) off.addEventListener("click", disableNotifications);
  const test = document.getElementById("btn-push-test");
  if (test) test.addEventListener("click", async () => {
    try { const r = await worker("test"); toast(r.ok ? "Test sent — check your notifications" : r.message); } catch (err) { toast(err.message); }
  });
  document.querySelectorAll("[data-notify]").forEach((box) => box.addEventListener("change", () => {
    const s = store.get(KEYS.settings, {});
    s.notify = { ...(s.notify || {}), [box.dataset.notify]: box.checked };
    store.set(KEYS.settings, s);
  }));
}
// app.js calls this when Settings opens.
function renderSyncSettings() { renderCloudSettings(); }

/* ---------- background refresh ---------- */
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && isSyncConfigured()) pullSync(false);
});
window.addEventListener("load", () => { if (isSyncConfigured()) pullSync(false); });
setInterval(() => { if (isSyncConfigured() && document.visibilityState === "visible") pullSync(false); }, 5 * 60 * 1000);
