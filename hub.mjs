import { routeFromHash, stateFor } from "./hub-model.mjs";
import { appendJobEvidence, createJobViews } from "./hub-job-views.mjs";
import { createHubJobsTransport } from "./hub-jobs-graph.mjs";
import { createOwnerJobsSource, JOBS_SITE } from "./hub-jobs-auth.mjs";
import { createBoardTransport } from "./board-graph.mjs";
import { cardsFrom, gpuShown, gpuStrip, localStamp, visible } from "./board-model.mjs";
import { renderBoard } from "./board-view.mjs";

const view = document.querySelector("#view");
const status = document.querySelector("#session");
const refresh = document.querySelector("#refresh");
const nav = [...document.querySelectorAll("nav a")];
const jobs = createJobViews({onChange:render});
const labels = {
  "not-connected":"Open this tab inside Microsoft Teams.",
  "not-owner":"This preview is only available to the owner.",
  "access-unavailable":"Microsoft access to Hub Jobs is unavailable. Check the app and list permissions.",
  connected:"Connected to your board and Hub Jobs."
};
let revision = 0, timer = null, hostReady = false;
let board = null, boardCards = null, boardStatus = "Board not loaded yet.", gpu = null;
let gpuWant = null, gpuPoll = null;   // Evan's switch on its way: {to, at}; the board is re-read every 10 s until it lands
const pending = new Map();   // card key -> time of Evan's own tap this session: hidden until the feeder confirms (5 min)
const line = (tag, text) => { const el = document.createElement(tag); el.textContent = text; return el; };
async function act(card, action, until) {
  if (!board) return;
  const mine = revision;
  const mode = action === "work" || action === "gaming";
  if (mode) until = localStamp(Date.now());   // the tap's own time: a repeat switch is still a new tap
  boardStatus = mode ? "Asking the 3090 to switch to " + action + " mode." :
    action === "done" ? "Marking done: " + card.title : "Snoozing: " + card.title;
  if (mode) {
    gpuWant = {to:action, at:Date.now()};
    gpu = gpuShown(gpu, gpuWant, Date.now()).strip;   // "switching" at once, not the old mode
  }
  else if (boardCards) boardCards = boardCards.filter(c => c.key !== card.key);   // off the page at once; re-read confirms
  render();
  let failed = "";
  try {
    await board.act(card.id, action, until);
    if (!mode) pending.set(card.key, Date.now());
  } catch {
    if (mode) gpuWant = null;
    failed = mode ? "That switch didn't save. Try again." :
      "That didn't save: \u201c" + card.title + "\u201d is still open. Try again.";
  }
  if (mine === revision) await loadBoard(failed);   // keeps a failed tap's message through the reload (Codex point 7)
}
async function loadBoard(keep = "") {
  if (!board) return;
  const mine = revision, source = board;
  let cards = null, strip = null, status;   // the 3090 strip is per read: a failed read shows none (Codex fe9b385e28aa)
  try {
    const items = await source.load();
    for (const [k, t] of pending) if (Date.now() - t > 5 * 60000) pending.delete(k);
    const all = cardsFrom(items);
    cards = visible(all, Date.now(), new Set(pending.keys()));
    strip = gpuStrip(all);
    status = "Board read " + new Date().toLocaleString("en-AU", {timeZone:"Australia/Melbourne"}) + " Ballarat time.";
  } catch {
    status = "Couldn't read the board list. No old results are shown.";
  }
  if (mine !== revision || source !== board) return;   // a read from an earlier session is thrown away (Codex point 6)
  boardCards = cards;
  const shown = gpuShown(strip, gpuWant, Date.now());
  gpuWant = shown.want;
  gpu = shown.strip;
  if (shown.note) keep = keep ? keep + " " + shown.note : shown.note;
  clearTimeout(gpuPoll);
  gpuPoll = gpuWant && !gpuWant.timedOut ? setTimeout(() => { if (board) void loadBoard(); }, 10000) : null;
  boardStatus = keep ? keep + " " + status : status;
  render();
}
function render() {
  const requested = location.hash === "#today" || location.hash === "#needs" ? routeFromHash(location.hash) : "board";
  for (const a of nav) {
    if (a.hash === "#" + requested || (requested === "board" && a.hash === "#board")) a.setAttribute("aria-current","page");
    else a.removeAttribute("aria-current");
  }
  if (requested === "board") {
    renderBoard(view, document, {cards:boardCards ?? [], loaded:Array.isArray(boardCards), now:Date.now(), onAct:act,
      status:boardStatus, gpu});
    return;
  }
  const route = requested === "needs" ? "needs" : "today";
  const page = {...stateFor(route), ...jobs.view(route)};
  for (const a of nav) {
    if (a.hash === "#" + route) a.setAttribute("aria-current","page");
    else a.removeAttribute("aria-current");
  }
  const title = line("h2",page.title);
  title.id = "view-title";
  view.replaceChildren(line("p",page.label), title, line("p",page.explanation));
  appendJobEvidence(view, document, page);
}
function clear() {
  revision++;
  clearTimeout(timer);
  timer = null;
  board = null;            // board data goes first: jobs.clear() redraws the page (Codex point 6)
  boardCards = null;
  gpu = null;
  // gpuWant stays (Codex HOLD 046e81ec401a): only the mode he asked for and when, no data. A switch on its way carries
  // on through a refresh, a lost focus or the tab being hidden, and ends at its confirmation or four-minute timeout.
  clearTimeout(gpuPoll);
  gpuPoll = null;
  pending.clear();
  boardStatus = "Board not loaded.";
  jobs.clear();
  refresh.hidden = true;
}
async function check() {
  clear();   // a 3090 switch on its way survives this (see clear())
  const expected = revision;
  const active = () => expected === revision && document.visibilityState === "visible";
  if (!active() || window.self === window.top) {
    status.textContent = labels["not-connected"];
    return;
  }
  status.textContent = "Checking Microsoft access…";
  const acquired = await createOwnerJobsSource({
    teams:globalThis.microsoftTeams,
    createNestablePublicClientApplication:globalThis.msal?.createNestablePublicClientApplication,
    createTransport:createHubJobsTransport,
    fetchPage:(url, options) => fetch(url, {...options, signal:AbortSignal.timeout(20000)}),
    active
  });
  if (!active()) return;
  hostReady = ["connected","access-unavailable"].includes(acquired.state);
  status.textContent = labels[acquired.state];
  refresh.hidden = !hostReady;
  if (acquired.state !== "connected") return;
  try {
    board = createBoardTransport({siteId:JOBS_SITE, listName:"Hub Board", stillCurrent:active,
      acquireToken:acquired.source.token,
      fetchPage:async (url, options) => {
        if (!await acquired.source.validateContext()) return null;
        return fetch(url, {...options, signal:AbortSignal.timeout(20000)});
      }});
  } catch { board = null; }
  void loadBoard();
  let verified = false;
  try {
    verified = await jobs.refresh(acquired.source);
  } catch {}
  if (!active()) return;
  if (!verified) {
    jobs.clear();
    status.textContent = "Could not read Hub Jobs. No old results are shown.";
  }
  timer = setTimeout(check, 2 * 60 * 1000);   // the feeder runs every 2 minutes
}
window.addEventListener("hashchange", render);
window.addEventListener("focus", () => { if (hostReady) void check(); });
window.addEventListener("pagehide", clear);
window.addEventListener("pageshow", event => { if (event.persisted) void check(); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void check();
  else clear();
});
refresh.addEventListener("click", () => { if (hostReady) void check(); });
render();
void check();
