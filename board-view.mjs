// Draws the board: the very next thing on top, then each section in order of importance, Coming up last and folded.
// Every card shows where it came from, who owns it, how long it has been open and when it was last checked.
import { age, dueLabel, grouped, nextThing, snoozeUntil } from "./board-model.mjs";

function el(doc, tag, cls, txt) {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (txt !== undefined && txt !== null && txt !== "") e.textContent = txt;
  return e;
}

function card(doc, c, now, onAct, big = false) {
  const box = el(doc, "article", big ? "card next" : "card");
  box.dataset.key = c.key;
  const top = el(doc, "div", "card-top");
  top.append(el(doc, "h3", "", c.title));
  const due = dueLabel(c.due, now);
  if (due) top.append(el(doc, "span", due.startsWith("Overdue") || due === "Due today" ? "tag hot" : "tag", due));
  if (c.lane === "needs") top.append(el(doc, "span", "tag hot", "Needs you"));
  box.append(top);
  if (c.ask) box.append(el(doc, "p", "ask", c.ask));
  if (c.detail) box.append(el(doc, "p", "detail", c.detail));
  const meta = [c.owner && ("Owner " + c.owner), c.source === "obligations" ? "Recurring" : "Ops Desk",
    age(c.firstSeen, now), c.checked && ("Last changed " + c.checked.replace("T", " "))].filter(Boolean).join(" · ");
  box.append(el(doc, "p", "meta", meta));
  const row = el(doc, "div", "actions");
  const done = el(doc, "button", "act", "Done");
  done.type = "button";
  done.addEventListener("click", () => onAct(c, "done", ""));
  row.append(done);
  for (const [choice, label] of [["2h", "In 2 hours"], ["tomorrow", "Tomorrow"], ["week", "Next week"]]) {
    const b = el(doc, "button", "act quiet", label);
    b.type = "button";
    b.addEventListener("click", () => onAct(c, "snooze", snoozeUntil(choice, Date.now())));
    row.append(b);
  }
  box.append(row);
  return box;
}

export function renderBoard(container, doc, {cards, loaded = false, now, onAct, status, gpu = null}) {
  const out = [];
  out.push(el(doc, "p", "overline", "LIVE OPERATIONS"));
  const h = el(doc, "h2", "", "Board");
  h.id = "view-title";
  out.push(h);
  out.push(el(doc, "p", "lede", status));
  if (gpu) {   // the 3090's mode and its switch, on top
    const strip = el(doc, "div", "gpu-strip");
    strip.append(el(doc, "b", "", gpu.title), el(doc, "span", "", " · " + gpu.detail));
    if (gpu.switchTo && gpu.card) {   // no button while a switch is on its way (a second tap only stacks up)
      const b = el(doc, "button", "act quiet", "Switch to " + gpu.switchTo);
      b.type = "button";
      b.addEventListener("click", () => onAct(gpu.card, gpu.switchTo, ""));
      strip.append(b);
    }
    out.push(strip);
  }
  const next = nextThing(cards);
  if (next) {
    out.push(el(doc, "p", "label", "Next thing to do"));
    out.push(card(doc, next, now, onAct, true));
  } else if (loaded) {   // only after a successful read (Codex point 7): a failed or denied read never looks calm
    out.push(el(doc, "p", "calm", "Nothing needs you right now."));
  }
  for (const s of grouped(cards.filter(c => c !== next))) {
    const sec = el(doc, s.area === "Coming up" ? "details" : "section", "board-section");
    const head = el(doc, s.area === "Coming up" ? "summary" : "h3", "section-head", s.area + " (" + s.cards.length + ")");
    sec.append(head, el(doc, "p", "hint", s.hint));
    for (const c of s.cards) sec.append(card(doc, c, now, onAct));
    out.push(sec);
  }
  container.replaceChildren(...out);
}
