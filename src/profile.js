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
  // Update pill UI
  document.querySelectorAll(".mode-pill").forEach(btn => {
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
      if (prev !== p.id && onProfileChange) {
        onProfileChange(p.id, prev);
      }
    });
    pills.appendChild(btn);
  });
  bar.appendChild(pills);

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
  bar.appendChild(desc);

  const help = document.createElement("a");
  help.className = "mode-help-link";
  help.href = "./modes.html";
  help.textContent = "What do the modes mean?";
  bar.appendChild(help);

  renderModeDesc(current);
}

// Re-export for convenience
export { PROFILES, PROFILE_DEFAULT };
