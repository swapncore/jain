/**
 * Scan history — load, save, push, and render scan history entries.
 */
import { HISTORY_KEY, HISTORY_MAX, PROFILE_DEFAULT } from "../config/shared-config.js";
import * as Auth from "../auth.js";
import { timeAgo } from "./share.js";
import { shortStatus, modeLabel } from "./statuslabel.js";

export function historyLoad() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]"); }
  catch { return []; }
}

export function historySave(entries) {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(entries)); } catch {}
}

/** Entries written by this version carry `v: HISTORY_ENTRY_VERSION`. */
export const HISTORY_ENTRY_VERSION = 2;
const HISTORY_SCHEMA_KEY = "JAIN_HISTORY_V";

/** One row per product: the first (newest) entry for each barcode wins. */
export function dedupeByBarcode(entries) {
  const seen = new Set();
  return (Array.isArray(entries) ? entries : []).filter(e => {
    if (!e || !e.barcode || seen.has(e.barcode)) return false;
    seen.add(e.barcode);
    return true;
  });
}

/**
 * Tidy history written by earlier versions. Pure: returns a new list.
 *
 *  - One row per product (older versions kept one per product per mode).
 *  - Before the mode was captured once per lookup, changing mode while a
 *    lookup was loading could file an Everyday answer under a stricter mode's
 *    name. Every stricter mode only adds restrictions, so the one dangerous
 *    case is a locally saved "Jain-friendly" filed under a non-default mode.
 *    Such rows keep their place but lose the stored answer, and ask to be
 *    checked again instead of repeating a claim we cannot stand behind.
 *    (Rows synced from the server have no stored answer and are left alone:
 *    the server recorded the mode it actually used.)
 */
export function migrateLegacyHistory(entries) {
  return dedupeByBarcode(entries).map(e => {
    const legacyLocal = e.v !== HISTORY_ENTRY_VERSION && e.verdictData;
    if (legacyLocal && e.status === "GREEN" && e.profile !== PROFILE_DEFAULT) {
      return { ...e, status: "", verdictData: null, recheck: true };
    }
    return e;
  });
}

/** Run migrateLegacyHistory once per device. */
export function historyMigrateOnce() {
  try {
    if (localStorage.getItem(HISTORY_SCHEMA_KEY) === String(HISTORY_ENTRY_VERSION)) return;
    historySave(migrateLegacyHistory(historyLoad()));
    localStorage.setItem(HISTORY_SCHEMA_KEY, String(HISTORY_ENTRY_VERSION));
  } catch { /* storage disabled */ }
}

/**
 * Push a new history entry and re-render. One row per product: the new entry
 * replaces any earlier one for the same barcode, whatever its mode, and the
 * row shows the mode of the latest check.
 * @param {Object} entry - {barcode, status, product_name, brand, profile, ts, verdictData}
 * @param {Function} onRender - callback to trigger renderHistory
 */
export function historyPush(entry, onRender) {
  const entries = historyLoad().filter(e => e.barcode !== entry.barcode);
  entries.unshift({ ...entry, v: HISTORY_ENTRY_VERSION });
  historySave(entries.slice(0, HISTORY_MAX));
  if (onRender) onRender();
}

/**
 * Sync server-side scan history for signed-in users.
 * @param {string} apiBase
 * @param {Function} onRender - callback to trigger renderHistory
 */
export async function syncServerHistory(apiBase, onRender) {
  try {
    const resp = await Auth.authFetch(`${apiBase}/v1/scan-history`);
    if (!resp.ok) return;
    const { history } = await resp.json().catch(() => ({}));
    if (!history || !history.length) return;
    const local = historyLoad();
    // One row per product, newest first: the server sends newest first too.
    const seen = new Set(local.map(e => e.barcode));
    let added = 0;
    for (const s of history) {
      const key = s.barcode;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      local.push({
        barcode: s.barcode,
        status: s.status || "UNKNOWN",
        product_name: s.product_name || "",
        brand: s.brand || "",
        profile: s.profile || "jain",
        ts: s.ts || "",
        verdictData: null,
      });
      added++;
    }
    if (added > 0) {
      local.sort((a, b) => (b.ts || "").localeCompare(a.ts || ""));
      historySave(local.slice(0, HISTORY_MAX));
      if (onRender) onRender();
    }
  } catch { /* non-critical */ }
}

/**
 * Render the history list into the DOM.
 * @param {Object} opts
 * @param {HTMLElement} opts.section - history section element
 * @param {HTMLElement} opts.list - history list element (ul)
 * @param {Function} opts.show - show(el) function
 * @param {Function} opts.hide - hide(el) function
 * @param {Function} opts.getActiveProfile
 * @param {Object} opts.state - shared state object
 * @param {Function} opts.onRescan - callback(barcode, verdictData) for re-scanning
 */
export function renderHistory(opts) {
  const entries = historyLoad();
  const { section, list, show, hide } = opts;
  if (!section || !list) return;

  if (entries.length === 0) {
    hide(section);
    return;
  }

  show(section);
  list.innerHTML = "";

  entries.forEach(entry => {
    const li = document.createElement("li");
    li.className = "history-item";
    li.setAttribute("role", "listitem");

    const dot = document.createElement("span");
    dot.className = `history-dot history-dot--${(entry.status || "UNKNOWN").toLowerCase()}`;
    dot.setAttribute("aria-hidden", "true");

    const main = document.createElement("span");
    main.className = "history-main";
    const name = document.createElement("span");
    name.className = "history-name";
    name.textContent = entry.product_name || entry.barcode;
    // Text status + mode next to the dot: never colour alone.
    const meta = document.createElement("span");
    meta.className = "history-meta";
    // A row whose stored answer was withdrawn (see migrateLegacyHistory) makes
    // no claim: it asks to be checked again.
    meta.textContent = entry.recheck
      ? "Tap to check again"
      : [shortStatus(entry.status), modeLabel(entry.profile)].filter(Boolean).join(" · ");
    main.append(name, meta);

    const time = document.createElement("span");
    time.className = "history-time";
    time.textContent = timeAgo(entry.ts);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "history-rescan";
    btn.dataset.barcode = entry.barcode;
    btn.setAttribute("aria-label", `Check ${entry.product_name || entry.barcode} again`);
    btn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 .49-3.62"/></svg>`;

    const showVerdict = () => {
      if (opts.state.inFlight || opts.state.scanLocked) return;
      opts.onRescan(entry.barcode, entry.verdictData, entry.profile, entry);
    };
    btn.addEventListener("click", (e) => { e.stopPropagation(); showVerdict(); });
    li.addEventListener("click", showVerdict);

    li.appendChild(dot);
    li.appendChild(main);
    li.appendChild(time);
    li.appendChild(btn);
    list.appendChild(li);
  });
}
