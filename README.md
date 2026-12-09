# Desk — Academic Hub

A personal student productivity PWA: weekly class schedule, assignment/exam
tracker, notes, flashcards (spaced repetition), a focus timer, and habit/goal
tracking. Vanilla HTML/CSS/JS — no build step, no backend, no dependencies.

Your Fall 2026 and Winter 2027 Durham College schedules are pre-loaded from
your registration PDFs, each in its own term tab. Everything else (tasks, notes, flashcards, habits) starts empty and is
yours to fill in.

## Run it locally

Just open `index.html` in a browser — or, for the service worker to behave
correctly, serve it over a local server:

```bash
python3 -m http.server 8080
# then visit http://localhost:8080
```

## Deploy to GitHub Pages

1. Create a new GitHub repo (e.g. `desk`), and push this folder's contents to
   the `main` branch:
   ```bash
   git init
   git add .
   git commit -m "Initial version of Desk"
   git branch -M main
   git remote add origin https://github.com/<your-username>/desk.git
   git push -u origin main
   ```
2. On GitHub: **Settings → Pages → Build and deployment → Source** → select
   `Deploy from a branch`, branch `main`, folder `/ (root)`. Save.
3. Your app will be live at `https://<your-username>.github.io/desk/` within
   a minute or two.

## Install it

- **iPhone (Safari):** open the GitHub Pages URL → tap Share → **Add to Home
  Screen**. It launches full-screen, like a native app.
- **Windows (Chrome/Edge):** open the URL → click the install icon in the
  address bar, or Menu → **Install Desk**.

## Updating it later

Every time you push a change to `main`, GitHub Pages redeploys automatically.
The service worker (`sw.js`) is network-first, so installed devices pick up
changes the next time they're online — no reinstall needed. If you ever want
to force every device to grab a fresh copy immediately, bump
`CACHE_VERSION` at the top of `sw.js`.

## Moving data between your iPhone and your PC

There are two ways to keep data in sync — pick whichever fits:

### Option A: Automatic sync (recommended) — Settings → Cross-device sync

This uses [Supabase](https://supabase.com) (free tier is plenty for one person) as a
tiny cloud database. One-time setup:

1. Go to [supabase.com](https://supabase.com) → sign up (free) → **New project**.
   Pick any name/password/region — you won't need the password again.
2. Once the project is ready, open the **SQL Editor** (left sidebar) → New query →
   paste this and run it:
   ```sql
   create table if not exists desk_sync (
     sync_code text primary key,
     data jsonb not null,
     updated_at timestamptz not null default now()
   );

   alter table desk_sync enable row level security;

   create policy "allow anon read/write"
   on desk_sync
   for all
   using (true)
   with check (true);
   ```
3. Go to **Project Settings → API**. Copy the **Project URL** and the
   **anon public** key (not the `service_role` one).
4. In the app: **Settings → Cross-device sync** → paste the URL and anon key,
   click **Generate** for a sync code (or make up your own), then
   **Save & connect**. On the *first* device, also click **Push now** to seed
   the cloud with your current data.
5. On your other device: open the app, go to the same section, paste the
   **same** URL, anon key, and sync code, then **Save & connect**. It'll pull
   your data automatically.

From then on, changes on either device push to the cloud a couple seconds
after you make them, and each device pulls automatically when you reopen the
app or bring it back to the foreground. There's no login screen — the sync
code *is* the shared secret, so keep it as private as a password and don't
post it anywhere public.

**Security note:** this setup trades a login flow for simplicity — anyone who
somehow learned your sync code could read or overwrite that data. For a
personal school planner this is a reasonable trade-off, but don't reuse a
guessable code, and don't put anything in Notes you wouldn't want exposed if
the code leaked.

### Option B: Manual export/import (no setup required)

1. On the source device: **Settings → Export backup (.json)**.
2. Get that file onto the other device (AirDrop, email, cloud drive).
3. On the target device: **Settings → Import backup** and select the file.

## Project structure

```
index.html      — app shell + all view markup
styles.css      — design tokens + responsive layout (sidebar on desktop, bottom tab bar on iPhone)
app.js          — all app logic: storage, routing, and each feature module
sync.js         — optional Supabase cross-device sync (safe to ignore if you skip Option A above)
data.js         — seed data (Fall 2026 + Winter 2027 terms); only used on first launch
manifest.json   — PWA metadata (name, icons, colors)
sw.js           — service worker for offline support + update handling
icons/          — home-screen icons
```

## Desk Cloud (v1.3)

Settings → **Desk Cloud** → "Set up on this device". Then on your other device, paste the sync code.

- **D2L / DC Connect:** paste your DC Connect calendar *Subscribe* link (All Calendars and Tasks).
  New assignments, quizzes and due-date changes show up in Work with a D2L badge, checked every 30 min.
- **Notifications:** "Turn on for this device" (on iPhone, open Desk from the Home Screen first).
  New D2L items, due in 24 h / 2 h, exam in 3 days, class in 15 min, 7:30 AM summary,
  6 PM overdue nudge, Sunday weekly preview, 9 PM habit check-in. Each can be switched off.
- **Study Room:** ask Claude in a Study Room chat to "send this to Desk". Notes, flashcard decks
  and quizzes arrive filed under their course (Flashcards → Quizzes for quizzes).

Backend source lives in `cloud/`.

## What's in v1

- **Dashboard** — today's classes, upcoming due items, quick stats, week-at-a-glance
- **Schedule** — one tab per term (Fall 2026, Winter 2027, + New term); week grid or list; classes are added to the open tab. The dashboard follows whichever term is happening now
- **Work** — assignment & exam tracker with due dates, priority, and filters
- **Notes** — per-course notes with autosave
- **Flashcards** — decks + cards with a simplified spaced-repetition (Leitner) review queue
- **Focus** — a Pomodoro-style timer with a session log
- **Life** — daily habit tracker (with streaks) and a goals list
- **Settings** — theme, JSON export/import, schedule reset, install instructions

Not included (the College App Hub from the Notion "Scholar OS" template —
college list, essays, SAT/ACT tracking) since it's aimed at pre-college
applicants rather than someone already enrolled. Say the word if you want any
of that added back in for something like scholarship or co-op tracking.
