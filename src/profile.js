/**
 * profile.js — Profile/mode selector, persistence, and UI rendering.
 *
 * Manages the strictness mode pills (Everyday, Temple, Paryushan, Greens+)
 * and persists the active profile to localStorage.
 */

import { PROFILES, PROFILE_DEFAULT, PROFILE_KEY } from "./config.js";

// ── Active profile management ───────────────────────────────────────────────

export function getActiveProfile() {
  const stored = localStorage.getItem(PROFILE_KEY);
  return PROFILES.some(p => p.id === stored) ? stored : PROFILE_DEFAULT;
}

export function setActiveProfile(profileId) {
  if (!PROFILES.some(p => p.id === profileId)) return;
  localStorage.setItem(PROFILE_KEY, profileId);
  // Update the header pills. The pills inside the result card follow the
  // mode of the verdict ON SCREEN instead (setResultModeSelected), which can
  // differ from the saved mode when a shared link is being viewed.
  document.querySelectorAll("#modeBar .mode-pill").forEach(btn => {
    const active = btn.dataset.profile === profileId;
    btn.classList.toggle("mode-pill--active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
  renderModeDesc(profileId);
}

/**
 * The active mode's one-line description, shown under the pills. Tooltips
 * (title=) are invisible on touch screens, so this is the only way most
 * people ever learn what a mode means.
 */
function renderModeDesc(profileId) {
  const name = document.getElementById("modeDescName");
  const text = document.getElementById("modeDescText");
  const p = PROFILES.find(x => x.id === profileId);
  if (!p) return;
  if (name) name.textContent = `${p.label} mode`;
  if (text) text.textContent = p.desc;
  const toggleName = document.getElementById("modeToggleName");
  if (toggleName) toggleName.textContent = `${p.label} mode`;
}

// ── Phones: the bar folds into the check block as a one-line row ────────────
// On a phone the four segments, the description and the help link cost about
// 130px above the fold. Below this width the bar moves into the check block
// and shows only "Everyday mode / Change"; tapping it opens the same
// four-segment control. Wider than this the bar stays in the header, as is.
const PHONE_QUERY = "(max-width: 819px)";

function setMode_open(bar, open) {
  bar.classList.toggle("mode-open", open);
  bar.querySelector("#modeToggle")?.setAttribute("aria-expanded", open ? "true" : "false");
}

function initPhoneFold(bar) {
  const mq = typeof window !== "undefined" && window.matchMedia ? window.matchMedia(PHONE_QUERY) : null;
  const home = bar.parentElement; // the site header
  if (!mq || !home) return;
  const place = () => {
    const heading = document.getElementById("scan-heading");
    if (mq.matches && heading) {
      heading.after(bar);
      bar.classList.add("mode-fold");
    } else {
      home.appendChild(bar);
      bar.classList.remove("mode-fold");
      setMode_open(bar, false);
    }
  };
  place();
  if (mq.addEventListener) mq.addEventListener("change", place);
}

// ── Profile selector initialization ─────────────────────────────────────────

/**
 * Initialize the mode selector bar with profile pills.
 * @param {Object} opts
 * @param {Function} opts.onProfileChange - callback(newProfileId, prevProfileId)
 */
export function initProfileSelector({ onProfileChange } = {}) {
  const bar = document.getElementById("modeBar");
  if (!bar) return;

  const pills = document.createElement("div");
  pills.className = "mode-pills";

  const current = getActiveProfile();
  PROFILES.forEach(p => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mode-pill";
    btn.dataset.profile = p.id;
    btn.textContent = p.label;
    btn.setAttribute("aria-describedby", "modeDesc");
    const active = p.id === current;
    btn.classList.toggle("mode-pill--active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
    btn.addEventListener("click", () => {
      const prev = getActiveProfile();
      setActiveProfile(p.id);
      setMode_open(bar, false); // phones: fold again once a mode is picked
      if (prev !== p.id && onProfileChange) {
        onProfileChange(p.id, prev);
      }
    });
    pills.appendChild(btn);
  });
  const body = document.createElement("div");
  body.id = "modeBarBody";
  body.className = "mode-body";
  body.appendChild(pills);

  // Active mode's description + link to the full explanation.
  const desc = document.createElement("p");
  desc.id = "modeDesc";
  desc.className = "mode-desc";
  desc.setAttribute("aria-live", "polite");
  const name = document.createElement("strong");
  name.id = "modeDescName";
  name.className = "mode-desc-name";
  const sep = document.createTextNode(" \u00B7 ");
  const text = document.createElement("span");
  text.id = "modeDescText";
  desc.append(name, sep, text);
  body.appendChild(desc);

  const help = document.createElement("a");
  help.className = "mode-help-link";
  help.href = "./modes.html";
  help.textContent = "What do the modes mean?";
  body.appendChild(help);

  // One-line summary row, shown on phones only (see initPhoneFold and CSS).
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.id = "modeToggle";
  toggle.className = "mode-toggle";
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-controls", "modeBarBody");
  const toggleName = document.createElement("span");
  toggleName.id = "modeToggleName";
  toggleName.className = "mode-toggle-name";
  const toggleAct = document.createElement("span");
  toggleAct.className = "mode-toggle-act";
  toggleAct.textContent = "Change";
  toggle.append(toggleName, toggleAct);
  toggle.addEventListener("click", () => setMode_open(bar, !bar.classList.contains("mode-open")));
  bar.append(toggle, body);
  initPhoneFold(bar);

  renderModeDesc(current);
}

// ── Mode switch inside the result card ──────────────────────────────────────

/**
 * A compact copy of the four mode pills directly under the answer, so a
 * product can be re-checked in another mode without scrolling back up to the
 * header (about 660px away on a phone with a result open).
 *
 * The selected pill is the mode the verdict on screen was CHECKED in.
 * @param {Object} opts
 * @param {Function} opts.onPick - callback(profileId) when a pill is tapped
 */
export function initResultModeSwitch({ onPick } = {}) {
  const wrap = document.getElementById("resultModePills");
  if (!wrap || wrap.childElementCount) return;
  PROFILES.forEach(p => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mode-pill mode-pill--result";
    btn.dataset.profile = p.id;
    btn.textContent = p.label;
    btn.title = p.desc;
    btn.setAttribute("aria-pressed", "false");
    btn.addEventListener("click", () => { if (onPick) onPick(p.id); });
    wrap.appendChild(btn);
  });
}

/** Mark the mode the verdict on screen was checked in. */
export function setResultModeSelected(profileId) {
  document.querySelectorAll("#resultModePills .mode-pill").forEach(btn => {
    const on = btn.dataset.profile === profileId;
    btn.classList.toggle("mode-pill--active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

/** True for a known mode id. */
export function isProfileId(id) {
  return PROFILES.some(p => p.id === id);
}

// Re-export for convenience
export { PROFILES, PROFILE_DEFAULT };
