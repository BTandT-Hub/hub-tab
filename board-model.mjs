// The Teams board (Evan, 28 Nov 2026 12:19pm): "put in front of me the very next thing I need to do. And if I want to,
// I can go through and have a bit of a look at what's coming up." Pure functions: no DOM, no network.
// Cards come from the Microsoft List "Hub Board", kept by PlexBoxHome's jobs/teams_board/run.py.

// Section order is the order of importance on the page. Anything unknown goes into Other, near the end.
export const SECTIONS = Object.freeze([
  {area:"Needs you", hint:"Decisions only you can make."},
  {area:"Callbacks", hint:"People waiting on you to ring them back."},
  {area:"Emails", hint:"People waiting on a reply."},
  {area:"Orders", hint:"Trailers, towbars and parts to order, chase or receive."},
  {area:"Bookings", hint:"Jobs to book into the workshop."},
  {area:"Estimates", hint:"Estimates to send or follow up."},
  {area:"Banking & Daily Take", hint:"Takings, deposits and the bank."},
  {area:"Staff & pay", hint:"Pay, timesheets, rosters and leave."},
  {area:"Money", hint:"Invoices, statements, bills and debtors."},
  {area:"Tax & accountant", hint:"ATO, BAS and the accountant."},
  {area:"Due soon", hint:"Dated things coming due."},
  {area:"Waiting on others", hint:"You're waiting on someone. Chased automatically where the rules allow."},
  {area:"Other", hint:"Everything else that's open."},
  {area:"Coming up", hint:"The next 30 days. Nothing to do yet."}
]);
const ORDER = new Map(SECTIONS.map((s, i) => [s.area, i]));
const text = (v, cap) => typeof v === "string" ? v.slice(0, cap) : "";
const num = v => Number.isFinite(Number(v)) ? Number(v) : 9;
const KEY = /^(ops|ob):[A-Za-z0-9_.:-]{1,90}$|^sys:gpu$/;
const ITEM = /^[0-9]{1,9}$/;

// Graph list items -> clean cards. Only the board's own columns are kept; nothing else from the item is trusted.
export function cardsFrom(items) {
  const out = [];
  for (const it of Array.isArray(items) ? items : []) {
    const f = it?.fields ?? {};
    if (!ITEM.test(String(it?.id ?? "")) || !KEY.test(String(f.CardKey ?? ""))) continue;
    out.push({
      id:String(it.id), key:f.CardKey, title:text(f.Title, 200) || f.CardKey, area:ORDER.has(f.Area) ? f.Area : "Other",
      lane:text(f.Lane, 20), priority:num(f.Priority), due:text(f.Due, 10), detail:text(f.Detail, 600),
      ask:text(f.Ask, 400), owner:text(f.Owner, 20), source:text(f.Source, 30), state:text(f.State, 12) || "open",
      action:text(f.Action, 12).toLowerCase(), snoozeUntil:text(f.SnoozeUntil, 16), hiddenUntil:text(f.HiddenUntil, 16),
      firstSeen:text(f.FirstSeen, 16),
      checked:text(f.Checked, 16)
    });
  }
  return out;
}

// What is on the board now (Codex HOLD 4bfface7f45e point 2): hidden only on what the feeder has checked came from
// Evan: State done (it verified his Done) or HiddenUntil in the future (it verified his snooze). A raw Action from
// anyone else changes nothing here. pending: keys Evan tapped in this session, hidden until the feeder catches up.
export function visible(cards, now, pending = new Set()) {
  const stamp = localStamp(now);
  return cards.filter(c => !c.key.startsWith("sys:") && c.state === "open" && !(c.hiddenUntil && c.hiddenUntil > stamp) &&
    !pending.has(c.key));
}

// The 3090's mode (Evan, 29 Nov 2026: see it and switch work/gaming from anywhere). Shown as a strip, never a card.
export function gpuStrip(cards) {
  const c = cards.find(x => x.key === "sys:gpu" && x.state === "open");
  if (!c) return null;
  const gaming = /gaming mode/i.test(c.title);
  return {card:c, title:c.title, detail:c.detail, switchTo:gaming ? "work" : "gaming"};
}

// Most important first: priority, then the earliest due date, then the oldest.
export function rank(a, b) {
  return a.priority - b.priority || (a.due || "9999") .localeCompare(b.due || "9999") ||
    (a.firstSeen || "9999").localeCompare(b.firstSeen || "9999") || a.key.localeCompare(b.key);
}

// The very next thing: the top-ranked card that is Evan's to do (Codex HOLD fa3ccb3237f6): it needs his input, or he
// owns it. Someone else's job never takes the top slot, however urgent; it stays in its own section below.
export const forEvan = c => c.area === "Needs you" || c.lane === "needs" || c.owner.toUpperCase() === "EVAN";
export function nextThing(cards) {
  return [...cards].filter(c => c.area !== "Coming up" && c.area !== "Waiting on others" && forEvan(c)).sort(rank)[0] ?? null;
}

export function grouped(cards) {
  const by = new Map();
  for (const c of [...cards].sort(rank)) {
    if (!by.has(c.area)) by.set(c.area, []);
    by.get(c.area).push(c);
  }
  return SECTIONS.filter(s => by.has(s.area)).map(s => ({...s, cards:by.get(s.area)}));
}

// "Open 3 days", "Open 2 hours": how long it has been on the board (accountability).
// A stamp written in Ballarat local time (no offset) -> epoch ms, using Melbourne's real offset on that date
// (Codex HOLD fdd4356c5126 point 2: +10 in winter, +11 in daylight saving).
export function melbourneEpoch(stamp) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(stamp || "")) return NaN;
  const asUtc = Date.parse(stamp + ":00Z");
  const shown = Date.parse(localStamp(asUtc) + ":00Z");   // what Melbourne's clock read at that UTC instant
  const guess = asUtc - (shown - asUtc);
  const shown2 = Date.parse(localStamp(guess) + ":00Z");  // second pass settles a guess across a DST change
  return asUtc - (shown2 - guess);
}

export function age(firstSeen, now) {
  const t = melbourneEpoch(firstSeen);
  if (!firstSeen || !Number.isFinite(t)) return "";
  const mins = Math.max(0, Math.round((now - t) / 60000));
  if (mins < 60) return "Open " + mins + " min";
  const hours = Math.round(mins / 60);
  if (hours < 48) return "Open " + hours + (hours === 1 ? " hour" : " hours");
  return "Open " + Math.round(hours / 24) + " days";
}

export function dueLabel(due, now) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return "";
  const today = localStamp(now).slice(0, 10);
  if (due < today) return "Overdue (" + due + ")";
  if (due === today) return "Due today";
  const days = Math.round((Date.parse(due) - Date.parse(today)) / 86400000);
  return days === 1 ? "Due tomorrow" : "Due in " + days + " days";
}

// Ballarat local time as YYYY-MM-DDTHH:MM, the stamp the feeder and the List use.
export function localStamp(now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {timeZone:"Australia/Melbourne", year:"numeric",
    month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hourCycle:"h23"}).formatToParts(new Date(now))
    .map(x => [x.type, x.value]));
  return p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute;
}

// Snooze choices: back in two hours, tomorrow 8:30am, or next week 8:30am (Ballarat time).
export function snoozeUntil(choice, now) {
  if (choice === "2h") return localStamp(now + 2 * 3600000);
  // calendar days on Ballarat's own date, not 24-hour steps (Codex note on fa3ccb3237f6: the April changeover)
  const plusDays = n => new Date(Date.parse(localStamp(now).slice(0, 10) + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10) + "T08:30";
  if (choice === "tomorrow") return plusDays(1);
  if (choice === "week") return plusDays(7);
  return "";
}
