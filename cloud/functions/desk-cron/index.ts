// DESK cloud worker
//  - Called every 5 minutes by pg_cron (header x-desk-cron = desk.config.cron_secret)
//  - Called by the Desk app with { action: "test" | "sync" | "vapid", code }
// Reads the D2L (DC Connect) calendar feed, drops new items into Desk's inbox,
// and sends web-push notifications (new D2L items, due reminders, class soon,
// morning summary, weekly preview, overdue nudge, exam heads-up, habit check).

import postgres from "npm:postgres@3.4.5";
import webpush from "npm:web-push@3.6.7";
import { classify, findCourseCode, firstLink, parseIcs, torontoParts, zonedToDate } from "./ical.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2 });
const APP_URL = "https://adugk.github.io/ScholarOSFall/";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Acct = {
  id: string; sync_code: string; state: any; d2l_feed_url: string | null;
  d2l_last_sync: Date | null; d2l_item_count: number;
};

// ---------------- config + VAPID ----------------
async function cfg(key: string): Promise<string | null> {
  const r = await sql`select value from desk.config where key = ${key}`;
  return r.length ? r[0].value : null;
}
let vapidReady = false;
async function ensureVapid() {
  if (vapidReady) return;
  let pub = await cfg("vapid_public");
  let priv = await cfg("vapid_private");
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    await sql`insert into desk.config (key, value) values ('vapid_public', ${k.publicKey}), ('vapid_private', ${k.privateKey})
              on conflict (key) do nothing`;
    pub = await cfg("vapid_public");
    priv = await cfg("vapid_private");
  }
  webpush.setVapidDetails((await cfg("vapid_subject")) || "mailto:desk@example.com", pub!, priv!);
  vapidReady = true;
}

// ---------------- push ----------------
type Note = { title: string; body: string; view?: string; tag?: string };

async function send(acct: Acct, key: string | null, note: Note): Promise<boolean> {
  const subs = await sql`select id, endpoint, p256dh, auth, fail_count from desk.push_subscriptions where account_id = ${acct.id}`;
  if (!subs.length) return false;
  if (key) {
    const ins = await sql`insert into desk.push_log (account_id, key) values (${acct.id}, ${key})
                          on conflict do nothing returning key`;
    if (!ins.length) return false; // already sent
  }
  await ensureVapid();
  const payload = JSON.stringify({ ...note, url: APP_URL + (note.view ? `#${note.view}` : "") });
  let ok = false;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 6 * 3600 });
      await sql`update desk.push_subscriptions set last_ok = now(), fail_count = 0 where id = ${s.id}`;
      ok = true;
    } catch (e: any) {
      const code = e?.statusCode;
      if (code === 404 || code === 410 || s.fail_count >= 10) {
        await sql`delete from desk.push_subscriptions where id = ${s.id}`;
      } else {
        await sql`update desk.push_subscriptions set fail_count = fail_count + 1 where id = ${s.id}`;
      }
      console.error("push failed", code, e?.body || e?.message);
    }
  }
  return ok;
}

// ---------------- helpers ----------------
const fmtWhen = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
const fmtTime = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};
const minutesOf = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
function notifyOn(state: any, kind: string): boolean {
  const n = state?.settings?.notify;
  return !n || n[kind] !== false;
}

// ---------------- D2L sync ----------------
async function syncD2L(acct: Acct) {
  if (!acct.d2l_feed_url) return { skipped: "no feed" };
  let text = "";
  try {
    const res = await fetch(acct.d2l_feed_url, { signal: AbortSignal.timeout(20000), headers: { "User-Agent": "Desk/1.3 (calendar sync)" } });
    if (!res.ok) throw new Error(`D2L answered ${res.status}`);
    text = await res.text();
    if (!text.includes("BEGIN:VCALENDAR")) throw new Error("The link did not return a calendar. Copy the Subscribe link again from DC Connect.");
  } catch (e: any) {
    const msg = String(e?.message || e).slice(0, 300);
    await sql`update desk.accounts set d2l_last_error = ${msg}, d2l_last_sync = now() where id = ${acct.id}`;
    const fails = await sql`select count(*)::int as n from desk.push_log where account_id = ${acct.id} and key like 'd2lfail:%' and sent_at > now() - interval '1 day'`;
    if (fails[0].n === 0) await send(acct, `d2lfail:${new Date().toISOString().slice(0, 10)}`, { title: "D2L sync stopped working", body: msg, view: "settings" });
    return { error: msg };
  }

  const now = Date.now();
  const syncStart = new Date();
  const events = parseIcs(text).filter((ev) => {
    const due = ev.start || ev.end;
    return due && due.getTime() >= now - 7 * 86400e3 && due.getTime() <= now + 200 * 86400e3;
  });
  const existing = new Map<string, number>();
  for (const r of await sql`select uid, due_at from desk.d2l_items where account_id = ${acct.id}`) {
    existing.set(r.uid, r.due_at ? new Date(r.due_at).getTime() : 0);
  }
  const firstSync = existing.size === 0;
  const fresh: any[] = [];
  const moved: any[] = [];

  for (const ev of events) {
    const due = (ev.start || ev.end)!;
    const course = findCourseCode(ev.location, ev.summary, ev.description);
    const kind = classify(ev.summary);
    const url = ev.url || firstLink(ev.description);
    const title = ev.summary || "D2L item";
    await sql`insert into desk.d2l_items (account_id, uid, title, course_code, kind, starts_at, due_at, url, location, last_seen)
      values (${acct.id}, ${ev.uid}, ${title}, ${course}, ${kind}, ${ev.start}, ${due}, ${url}, ${ev.location}, now())
      on conflict (account_id, uid) do update set title = excluded.title, course_code = excluded.course_code, kind = excluded.kind,
        starts_at = excluded.starts_at, due_at = excluded.due_at, url = excluded.url, location = excluded.location, last_seen = now()`;
    const prior = existing.get(ev.uid);
    const isNew = prior === undefined;
    const isMoved = !isNew && prior !== due.getTime();
    if (!isNew && !isMoved) continue;
    const p = torontoParts(due);
    const payload = {
      d2lUid: ev.uid, title, courseCode: course, dueDate: p.date, dueTime: ev.allDay ? "" : p.time,
      type: kind === "exam" || kind === "quiz" ? "exam" : "assignment", kind, url, location: ev.location,
    };
    await sql`insert into desk.inbox (account_id, kind, source, external_id, course_code, title, payload)
      values (${acct.id}, 'task', 'd2l', ${ev.uid + "@" + due.toISOString()}, ${course}, ${title}, ${sql.json(payload)})
      on conflict do nothing`;
    (isNew ? fresh : moved).push({ ...payload, due });
  }
  // Items the professor removed from D2L stop sending reminders.
  await sql`delete from desk.d2l_items where account_id = ${acct.id} and last_seen < ${syncStart} and due_at >= ${new Date(now - 7 * 86400e3)}`;
  const count = (await sql`select count(*)::int as n from desk.d2l_items where account_id = ${acct.id} and due_at > now()`)[0].n;
  await sql`update desk.accounts set d2l_last_sync = now(), d2l_last_error = null, d2l_item_count = ${count} where id = ${acct.id}`;

  if (notifyOn(acct.state, "newD2L")) {
    if (firstSync && fresh.length) {
      await send(acct, null, { title: "D2L connected", body: `${fresh.length} upcoming items from DC Connect are now in Desk.`, view: "work" });
    } else {
      for (const it of fresh.slice(0, 4)) {
        await send(acct, `new:${it.d2lUid}`, {
          title: `New in ${it.courseCode || "DC Connect"}: ${it.title}`,
          body: `Due ${fmtWhen(it.due)}`, view: "work", tag: `d2l-${it.d2lUid}`,
        });
      }
      if (fresh.length > 4) await send(acct, null, { title: "New on DC Connect", body: `${fresh.length - 4} more new items added to Desk.`, view: "work" });
      for (const it of moved.slice(0, 4)) {
        await send(acct, `moved:${it.d2lUid}:${it.due.toISOString()}`, {
          title: `Due date changed: ${it.title}`, body: `${it.courseCode ? it.courseCode + " · " : ""}now due ${fmtWhen(it.due)}`, view: "work",
        });
      }
    }
  }
  return { events: events.length, new: fresh.length, moved: moved.length, upcoming: count };
}

// ---------------- scheduled notifications ----------------
type Task = { id: string; title: string; course: string; due: Date; type: string };

async function collectTasks(acct: Acct): Promise<Task[]> {
  const st = acct.state || {};
  const list: Task[] = [];
  const d2lInState = new Set<string>();
  for (const a of st.assignments || []) {
    if (a.d2lUid) d2lInState.add(a.d2lUid);
    if (a.completed || !a.dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(a.dueDate)) continue;
    const [y, m, d] = a.dueDate.split("-").map(Number);
    const [h, mi] = (a.dueTime || "23:59").split(":").map(Number);
    list.push({ id: a.id, title: a.title, course: a.courseCode || "", due: zonedToDate(y, m, d, h, mi, 0, "America/Toronto"), type: a.type || "assignment" });
  }
  // D2L items Desk hasn't pulled into its task list yet
  for (const r of await sql`select uid, title, course_code, kind, due_at from desk.d2l_items where account_id = ${acct.id} and due_at > now() - interval '3 days'`) {
    if (d2lInState.has(r.uid)) continue;
    list.push({ id: r.uid, title: r.title, course: r.course_code || "", due: new Date(r.due_at), type: r.kind === "exam" || r.kind === "quiz" ? "exam" : "assignment" });
  }
  return list;
}

function currentTermCourses(st: any, todayISO: string): any[] {
  const terms = st.terms || [];
  const term = terms.find((t: any) => t.start <= todayISO && todayISO <= t.end);
  if (!term) return [];
  return (st.courses || []).filter((c: any) => c.term === term.id);
}

async function scheduled(acct: Acct) {
  const subs = await sql`select 1 from desk.push_subscriptions where account_id = ${acct.id} limit 1`;
  if (!subs.length) return { skipped: "no devices" };
  const st = acct.state || {};
  const now = new Date();
  const t = torontoParts(now);
  const nowMin = minutesOf(t.time);
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(t.weekday);
  const sent: string[] = [];
  const tasks = await collectTasks(acct);
  const label = (k: Task) => `${k.course ? k.course + " · " : ""}${k.title}`;

  // Due reminders
  for (const k of tasks) {
    const left = (k.due.getTime() - now.getTime()) / 60000;
    if (left <= 0) continue;
    const dueKey = k.due.toISOString();
    if (left <= 120 && notifyOn(st, "due2")) {
      const title = left >= 60 ? `Due in about ${Math.round(left / 60)} h` : `Due in ${Math.max(1, Math.round(left))} min`;
      if (await send(acct, `due2:${k.id}:${dueKey}`, { title, body: label(k), view: "work" })) sent.push("due2");
    } else if (left <= 24 * 60 && notifyOn(st, "due24")) {
      if (await send(acct, `due24:${k.id}:${dueKey}`, { title: "Due within 24 hours", body: `${label(k)} — ${fmtWhen(k.due)}`, view: "work" })) sent.push("due24");
    } else if (k.type === "exam" && left <= 3 * 24 * 60 && notifyOn(st, "exam3")) {
      if (await send(acct, `exam3:${k.id}:${dueKey}`, { title: "Exam in 3 days", body: `${label(k)} — ${fmtWhen(k.due)}. Time to review your flashcards.`, view: "cards" })) sent.push("exam3");
    }
  }

  // Class starting soon (current term only, weekdays)
  const courses = currentTermCourses(st, t.date);
  if (notifyOn(st, "classSoon") && wd >= 1 && wd <= 5) {
    for (const c of courses) for (const m of c.meetings || []) {
      if (m.day !== wd) continue;
      const until = minutesOf(m.start) - nowMin;
      if (until > 0 && until <= 16) {
        if (await send(acct, `class:${t.date}:${c.code}:${m.start}`, { title: `${c.code} in ${until} min`, body: `${m.type || "Class"} · ${m.room || ""} · ${fmtTime(m.start)}`, view: "schedule" })) sent.push("class");
      }
    }
  }

  // Morning summary 7:30
  if (notifyOn(st, "morning") && nowMin >= 450 && nowMin < 510) {
    const today = courses.flatMap((c: any) => (c.meetings || []).filter((m: any) => m.day === wd).map((m: any) => ({ code: c.code, start: m.start })))
      .sort((a: any, b: any) => a.start.localeCompare(b.start));
    const soon = tasks.filter((k) => k.due.getTime() > now.getTime() && k.due.getTime() - now.getTime() <= 48 * 3600e3);
    const classes = today.length ? `${today.length} class${today.length > 1 ? "es" : ""}, first ${today[0].code} at ${fmtTime(today[0].start)}` : "No classes today";
    const due = soon.length ? `${soon.length} due in the next 2 days` : "nothing due in the next 2 days";
    if (await send(acct, `morning:${t.date}`, { title: "Good morning ☀️", body: `${classes} · ${due}.`, view: "dashboard" })) sent.push("morning");
  }

  // Overdue nudge 6:00 PM
  if (notifyOn(st, "overdue") && nowMin >= 1080 && nowMin < 1110) {
    const overdue = tasks.filter((k) => k.due.getTime() < now.getTime() && now.getTime() - k.due.getTime() < 14 * 86400e3);
    if (overdue.length) {
      if (await send(acct, `overdue:${t.date}`, { title: `${overdue.length} overdue`, body: overdue.slice(0, 3).map(label).join(" · ") + ". Done already? Tick it off in Desk.", view: "work" })) sent.push("overdue");
    }
  }

  // Weekly preview Sunday 6:00 PM
  if (notifyOn(st, "weekly") && wd === 0 && nowMin >= 1080 && nowMin < 1140) {
    const week = tasks.filter((k) => k.due.getTime() > now.getTime() && k.due.getTime() - now.getTime() <= 7 * 86400e3);
    const byDay: Record<string, number> = {};
    week.forEach((k) => { const d = torontoParts(k.due).weekday; byDay[d] = (byDay[d] || 0) + 1; });
    const busiest = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];
    const body = week.length ? `${week.length} things due this week${busiest ? `, busiest day ${busiest[0]} (${busiest[1]})` : ""}.` : "Nothing due this week. Good time to get ahead.";
    if (await send(acct, `weekly:${t.date}`, { title: "Your week ahead", body, view: "work" })) sent.push("weekly");
  }

  // Habit check-in 9:00 PM
  if (notifyOn(st, "habits") && nowMin >= 1260 && nowMin < 1290) {
    const habits = st.habits || [];
    const left = habits.filter((h: any) => !(h.completions && h.completions[t.date]));
    if (habits.length && left.length) {
      if (await send(acct, `habits:${t.date}`, { title: "Habit check-in", body: `Still open today: ${left.slice(0, 3).map((h: any) => h.name).join(", ")}`, view: "life" })) sent.push("habits");
    }
  }
  return { sent };
}

// ---------------- entry ----------------
async function loadAccounts(where?: string): Promise<Acct[]> {
  return where
    ? await sql`select id, sync_code, state, d2l_feed_url, d2l_last_sync, d2l_item_count from desk.accounts where sync_code = ${where}`
    : await sql`select id, sync_code, state, d2l_feed_url, d2l_last_sync, d2l_item_count from desk.accounts`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const cronHeader = req.headers.get("x-desk-cron");
    if (cronHeader) {
      if (cronHeader !== (await cfg("cron_secret"))) return json({ error: "unauthorized" }, 401);
      const out: any[] = [];
      for (const acct of await loadAccounts()) {
        const r: any = {};
        const stale = !acct.d2l_last_sync || Date.now() - new Date(acct.d2l_last_sync).getTime() > 25 * 60e3;
        if (acct.d2l_feed_url && stale) r.d2l = await syncD2L(acct);
        r.notify = await scheduled(acct);
        out.push(r);
      }
      await sql`delete from desk.push_log where sent_at < now() - interval '60 days'`;
      return json({ ok: true, accounts: out });
    }

    const body = await req.json().catch(() => ({}));
    const code = typeof body.code === "string" ? body.code : "";
    if (body.action === "vapid") { await ensureVapid(); return json({ publicKey: await cfg("vapid_public") }); }
    const [acct] = code.length >= 20 ? await loadAccounts(code) : [];
    if (!acct) return json({ error: "unknown sync code" }, 403);

    if (body.action === "test") {
      const ok = await send(acct, null, { title: "Desk notifications are on ✅", body: "You'll get reminders for classes, due dates and new D2L items here.", view: "settings" });
      return json({ ok, message: ok ? "Sent" : "No device is subscribed yet" });
    }
    if (body.action === "sync") {
      if (acct.d2l_last_sync && Date.now() - new Date(acct.d2l_last_sync).getTime() < 30e3) return json({ ok: true, throttled: true });
      return json({ ok: true, result: await syncD2L(acct) });
    }
    return json({ error: "unknown action" }, 400);
  } catch (e: any) {
    console.error(e);
    return json({ error: String(e?.message || e) }, 500);
  }
});
