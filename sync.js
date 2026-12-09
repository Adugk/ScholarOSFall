/* ============================================================
   DESK — sync.js
   Optional cross-device sync via Supabase. If the person never
   sets this up, the app works exactly as before (local-only).
   Loaded after app.js, so it can use store, KEYS, toast, uid,
   and refreshAllViews from there.
   ============================================================ */

const SYNC_KEYS = {
  url: "desk.sync.url",
  anon: "desk.sync.anon",
  code: "desk.sync.code",
  lastSync: "desk.sync.lastSyncedAt",
};
const SYNC_TABLE = "desk_sync";

let supabaseClient = null;
let syncDebounceTimer = null;
let isApplyingRemote = false;

function getSyncConfig() {
  return {
    url: localStorage.getItem(SYNC_KEYS.url) || "",
    anon: localStorage.getItem(SYNC_KEYS.anon) || "",
    code: localStorage.getItem(SYNC_KEYS.code) || "",
  };
}
function isSyncConfigured() {
  const c = getSyncConfig();
  return !!(c.url && c.anon && c.code);
}
function getClient() {
  const c = getSyncConfig();
  if (!c.url || !c.anon || typeof window.supabase === "undefined") return null;
  if (!supabaseClient || supabaseClient.__deskUrl !== c.url) {
    supabaseClient = window.supabase.createClient(c.url, c.anon);
    supabaseClient.__deskUrl = c.url;
  }
  return supabaseClient;
}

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
    if (payload[name] !== undefined) store.set(key, payload[name]);
  });
  normalizeTermData();
  isApplyingRemote = false;
  if (oldFormat) scheduleSyncPush(); // upload the tabbed version
}

async function pushSync(showFeedback) {
  const client = getClient();
  const c = getSyncConfig();
  if (!client || !c.code) return;
  const now = new Date().toISOString();
  try {
    const { error } = await client.from(SYNC_TABLE).upsert({ sync_code: c.code, data: collectSyncPayload(), updated_at: now });
    if (error) throw error;
    localStorage.setItem(SYNC_KEYS.lastSync, now);
    updateSyncStatusUI();
    if (showFeedback) toast("Synced to cloud");
  } catch (err) {
    console.error("push sync failed", err);
    if (showFeedback) toast("Sync push failed — check your Supabase URL/key");
  }
}

async function pullSync(showFeedback) {
  const client = getClient();
  const c = getSyncConfig();
  if (!client || !c.code) return;
  try {
    const { data, error } = await client.from(SYNC_TABLE).select("data, updated_at").eq("sync_code", c.code).maybeSingle();
    if (error) throw error;
    if (!data) {
      if (showFeedback) toast("No cloud data for this code yet — try Push now first");
      return;
    }
    const lastLocalSync = localStorage.getItem(SYNC_KEYS.lastSync);
    if (!lastLocalSync || data.updated_at > lastLocalSync) {
      applySyncPayload(data.data);
      localStorage.setItem(SYNC_KEYS.lastSync, data.updated_at);
      refreshAllViews();
      updateSyncStatusUI();
      if (showFeedback) toast("Pulled latest data");
    } else if (showFeedback) {
      toast("Already up to date");
    }
  } catch (err) {
    console.error("pull sync failed", err);
    if (showFeedback) toast("Sync pull failed — check your Supabase URL/key");
  }
}

function scheduleSyncPush() {
  if (isApplyingRemote || !isSyncConfigured()) return;
  clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(() => pushSync(false), 2500);
}

function updateSyncStatusUI() {
  const statusEl = document.getElementById("sync-status");
  if (!statusEl) return;
  if (!isSyncConfigured()) {
    statusEl.textContent = "Not connected.";
    return;
  }
  const last = localStorage.getItem(SYNC_KEYS.lastSync);
  statusEl.textContent = last
    ? `Connected — last synced ${new Date(last).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
    : "Connected — not synced yet. Click Push now (first device) or Pull now (linking a second device).";
}

function renderSyncSettings() {
  const c = getSyncConfig();
  document.getElementById("sync-url").value = c.url;
  document.getElementById("sync-anon").value = c.anon;
  document.getElementById("sync-code").value = c.code;
  updateSyncStatusUI();
}

document.getElementById("btn-gen-code").addEventListener("click", () => {
  document.getElementById("sync-code").value = "desk-" + uid();
});
document.getElementById("btn-sync-save").addEventListener("click", () => {
  const url = document.getElementById("sync-url").value.trim();
  const anon = document.getElementById("sync-anon").value.trim();
  const code = document.getElementById("sync-code").value.trim();
  if (!url || !anon || !code) { toast("Fill in all three fields"); return; }
  localStorage.setItem(SYNC_KEYS.url, url);
  localStorage.setItem(SYNC_KEYS.anon, anon);
  localStorage.setItem(SYNC_KEYS.code, code);
  supabaseClient = null; // force reconnect with new config
  toast("Connected — pulling any existing data…");
  pullSync(true);
});
document.getElementById("btn-sync-push").addEventListener("click", () => pushSync(true));
document.getElementById("btn-sync-pull").addEventListener("click", () => pullSync(true));

// Catch changes made on the other device while this one was in the background.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && isSyncConfigured()) pullSync(false);
});
window.addEventListener("load", () => {
  if (isSyncConfigured()) pullSync(false);
});
