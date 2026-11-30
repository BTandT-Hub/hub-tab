// Fixed Graph transport for the Hub Board list (owner-only, delegated). Reads the board's items and writes only Evan's
// two columns (Action, SnoozeUntil) on one item. Never another list, field or site.
const ORIGIN = "https://graph.microsoft.com/v1.0";
const GUID = "[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}";
const SITE = new RegExp("^[a-zA-Z0-9.-]+[.]sharepoint[.]com," + GUID + "," + GUID + "$");
const LIST = new RegExp("^" + GUID + "$");
const ACTIONS = new Set(["done", "snooze", "work", "gaming", ""]);   // work/gaming: the 3090 switch only
const STAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})?$/;

export function createBoardTransport({siteId, listName, acquireToken, fetchPage, stillCurrent} = {}) {
  if (typeof siteId !== "string" || !SITE.test(siteId) || typeof listName !== "string" || !/^[A-Za-z ]{1,40}$/.test(listName) ||
      typeof acquireToken !== "function" || typeof fetchPage !== "function" || typeof stillCurrent !== "function") {
    throw new Error("Board transport is not configured");
  }
  const lists = ORIGIN + "/sites/" + siteId + "/lists";
  let listId = null;
  async function call(url, init = {}) {
    if (!stillCurrent()) throw new Error("Board session ended");
    const token = await acquireToken();
    if (!stillCurrent() || typeof token !== "string" || !token || /\s/.test(token)) throw new Error("Board session could not be verified");
    const res = await fetchPage(url, {method:"GET", credentials:"omit", cache:"no-store", redirect:"error", ...init,
      headers:{Authorization:"Bearer " + token, Accept:"application/json", ...(init.body ? {"Content-Type":"application/json"} : {})}});
    if (!res?.ok || !stillCurrent()) throw new Error("Board source could not be read");
    return res.json();
  }
  async function resolve() {
    if (listId) return listId;
    const data = await call(lists + "?$filter=" + encodeURIComponent("displayName eq '" + listName + "'") + "&$select=id,displayName");
    const hit = Array.isArray(data?.value) ? data.value.find(l => l?.displayName === listName && LIST.test(String(l?.id))) : null;
    if (!hit) throw new Error("The board list isn't there yet");
    listId = hit.id;
    return listId;
  }
  return {
    async load() {
      const id = await resolve();
      const base = lists + "/" + id + "/items";
      let url = base + "?$expand=fields&$top=500";
      const items = [];
      // Codex HOLD 64da3f78f447 point 5: read every page, or say the read is incomplete (never a short board as if whole)
      for (let pages = 0; url; pages++) {
        if (pages >= 50) throw new Error("The board list is too long to read whole");
        const data = await call(url);
        if (!Array.isArray(data?.value)) throw new Error("Board response could not be verified");
        items.push(...data.value);
        const next = data["@odata.nextLink"];
        if (next !== undefined && next !== null && !(typeof next === "string" && next.startsWith(base + "?"))) {
          throw new Error("Board continuation is outside the list");
        }
        url = next ?? null;
      }
      return items;
    },
    async act(itemId, action, until = "") {
      if (!/^[0-9]{1,9}$/.test(String(itemId)) || !ACTIONS.has(action) || !STAMP.test(until)) throw new Error("Not a board action");
      const id = await resolve();
      return call(lists + "/" + id + "/items/" + itemId + "/fields",
        // a 3090 switch carries the time of the tap in SnoozeUntil, so every tap is a new value the feeder can tell
        // apart from an earlier one with the same mode (Codex HOLD 94241e6bc57a)
        {method:"PATCH", body:JSON.stringify({Action:action,
          SnoozeUntil:action === "snooze" || action === "work" || action === "gaming" ? until : ""})});
    }
  };
}
