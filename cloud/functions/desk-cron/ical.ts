// Tiny iCalendar (.ics) reader for D2L Brightspace calendar feeds.
// Handles line folding, escaped text, UTC / TZID / all-day times.

export type IcsEvent = {
  uid: string;
  summary: string;
  description: string;
  location: string;
  url: string;
  start: Date | null;
  end: Date | null;
  allDay: boolean;
};

const DEFAULT_TZ = "America/Toronto";

function unfold(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function unescapeText(v: string): string {
  return v.replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\").trim();
}

// Offset (ms) of `tz` from UTC at the given instant.
function tzOffsetMs(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
  return asUtc - at.getTime();
}

// Wall-clock time in a zone -> real instant.
export function zonedToDate(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): Date {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let off = tzOffsetMs(tz, new Date(guess));
  let t = guess - off;
  const off2 = tzOffsetMs(tz, new Date(t));
  if (off2 !== off) t = guess - off2;
  return new Date(t);
}

function parseDate(value: string, params: Record<string, string>): { date: Date | null; allDay: boolean } {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return { date: null, allDay: false };
  const [, y, mo, d, h, mi, s, z] = m;
  if (h === undefined) {
    // All-day: treat as due at 11:59 PM local time.
    return { date: zonedToDate(+y, +mo, +d, 23, 59, 0, DEFAULT_TZ), allDay: true };
  }
  if (z) return { date: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)), allDay: false };
  let tz = params.TZID || DEFAULT_TZ;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); } catch { tz = DEFAULT_TZ; }
  return { date: zonedToDate(+y, +mo, +d, +h, +mi, +s, tz), allDay: false };
}

export function parseIcs(text: string): IcsEvent[] {
  const events: IcsEvent[] = [];
  let cur: IcsEvent | null = null;
  for (const line of unfold(text)) {
    if (line === "BEGIN:VEVENT") {
      cur = { uid: "", summary: "", description: "", location: "", url: "", start: null, end: null, allDay: false };
      continue;
    }
    if (line === "END:VEVENT") {
      if (cur && cur.uid) events.push(cur);
      cur = null;
      continue;
    }
    if (!cur) continue;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const left = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const [name, ...paramParts] = left.split(";");
    const params: Record<string, string> = {};
    for (const p of paramParts) {
      const i = p.indexOf("=");
      if (i > 0) params[p.slice(0, i).toUpperCase()] = p.slice(i + 1).replace(/^"|"$/g, "");
    }
    switch (name.toUpperCase()) {
      case "UID": cur.uid = value.trim(); break;
      case "SUMMARY": cur.summary = unescapeText(value); break;
      case "DESCRIPTION": cur.description = unescapeText(value); break;
      case "LOCATION": cur.location = unescapeText(value); break;
      case "URL": cur.url = value.trim(); break;
      case "DTSTART": { const r = parseDate(value.trim(), params); cur.start = r.date; cur.allDay = r.allDay; break; }
      case "DTEND": cur.end = parseDate(value.trim(), params).date; break;
    }
  }
  return events;
}

// "COSC2100", "COSC-2100", "COSC 2100" -> "COSC 2100"
export function findCourseCode(...texts: string[]): string {
  for (const t of texts) {
    const m = (t || "").match(/\b([A-Z]{4})[\s_-]?(\d{4})\b/);
    if (m) return `${m[1]} ${m[2]}`;
  }
  return "";
}

export function classify(summary: string): "quiz" | "exam" | "assignment" | "event" {
  const s = summary.toLowerCase();
  if (/\bquiz/.test(s)) return "quiz";
  if (/\b(exam|midterm|final|test)\b/.test(s)) return "exam";
  if (/\b(due|assignment|submission|dropbox|lab|project)\b/.test(s)) return "assignment";
  return "event";
}

export function firstLink(text: string): string {
  const m = (text || "").match(/https:\/\/[^\s<>"')]+/);
  return m ? m[0] : "";
}

// Date/time parts in Toronto for display + Desk's dueDate/dueTime fields.
export function torontoParts(d: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: DEFAULT_TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", weekday: "short",
  }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)!.value;
  return { date: `${g("year")}-${g("month")}-${g("day")}`, time: `${g("hour")}:${g("minute")}`, weekday: g("weekday") };
}
