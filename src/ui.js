/**
 * ui.js — DOM helpers, modal management, loading states, and error display.
 *
 * Provides shared UI primitives used across all modules. DOM elements are
 * accessed via querySelector — no global refs.
 */

// ── Show / Hide / Toggle ────────────────────────────────────────────────────

export function show(el) { el?.classList.remove("hidden"); }
export function hide(el) { el?.classList.add("hidden"); }
export function toggle(el, on) { el?.classList.toggle("hidden", !on); }

// ── Loading state ───────────────────────────────────────────────────────────

export function setLoading(active, text = "Looking up product\u2026", isManualValidFn) {
  const progressWrap = document.getElementById("progressWrap");
  const progressText = document.getElementById("progressText");
  const checkBtn = document.getElementById("checkBtn");

  toggle(progressWrap, active);
  if (progressText) progressText.textContent = text;
  if (checkBtn) checkBtn.disabled = active || (isManualValidFn ? !isManualValidFn() : false);
}

// ── Message box ─────────────────────────────────────────────────────────────

export function clearMessage() {
  const messageBox = document.getElementById("messageBox");
  if (messageBox) {
    messageBox.className = "notice hidden";
    messageBox.replaceChildren();
  }
}

export function showMessage({ message, variant = "info", domContent = null }) {
  const messageBox = document.getElementById("messageBox");
  if (!messageBox) return;

  messageBox.className = `notice notice-${variant}`;

  const iconSvgs = {
    error: '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',
    warn:  '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    info:  '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
  };

  // Build icon via DOM (no innerHTML for untrusted content)
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "notice-icon");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  // SVG inner content is hardcoded (safe)
  svg.innerHTML = iconSvgs[variant] || iconSvgs.info;

  const wrapper = document.createElement("div");

  if (domContent) {
    wrapper.appendChild(domContent);
  } else {
    const p = document.createElement("p");
    p.textContent = message;
    wrapper.appendChild(p);
  }

  messageBox.replaceChildren(svg, wrapper);
  show(messageBox);
}

// ── Modal management ────────────────────────────────────────────────────────

function trapFocus(modal, e) {
  if (e.key !== "Tab") return;
  const focusable = modal.querySelectorAll(
    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
  );
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (e.shiftKey) {
    if (document.activeElement === first) { e.preventDefault(); last.focus(); }
  } else {
    if (document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
}

export function openModal(modal) {
  // Remember what had focus so closing the sheet puts the reader back where
  // they were (it used to drop focus on <body>).
  const active = document.activeElement;
  if (active && active !== document.body && !modal.contains(active)) modal._returnFocus = active;
  show(modal);
  document.body.classList.add("modal-open");
  const first = modal.querySelector("button, input, textarea, select, a[href]");
  first?.focus();
  modal._trapFocusHandler = (e) => trapFocus(modal, e);
  modal.addEventListener("keydown", modal._trapFocusHandler);
}

export function closeModal(modal) {
  if (modal._trapFocusHandler) {
    modal.removeEventListener("keydown", modal._trapFocusHandler);
    modal._trapFocusHandler = null;
  }
  const wasOpen = !modal.classList.contains("hidden");
  hide(modal);
  clearFormMsg(modal);
  const anyOpen = document.querySelector('.modal-backdrop:not(.hidden)');
  if (!anyOpen) document.body.classList.remove("modal-open");
  const back = modal._returnFocus;
  modal._returnFocus = null;
  if (wasOpen && back && document.contains(back)) {
    try { back.focus({ preventScroll: true }); } catch { /* element may be gone */ }
  }
}

export function clearFormMsg(modal) {
  const msg = modal.querySelector(".form-msg");
  if (msg) { msg.className = "form-msg hidden"; msg.textContent = ""; }
}

export function showFormMsg(modal, message, type = "success") {
  const msg = modal.querySelector(".form-msg");
  if (!msg) return;
  msg.className = `form-msg ${type}`;
  msg.textContent = message;
  show(msg);
}

// ── Free scan note ──────────────────────────────────────────────────────────

/**
 * "2 free scans left today" / "That was your last free scan today", shown
 * inside the result card directly under the answer (#scanAllowanceNote) and
 * left there until the next result. It used to be appended below the card,
 * off-screen, and removed itself after 8 seconds, so the last free scan
 * passed with no visible warning.
 */
export function freeScanNoteText(remaining, { justUsed = true } = {}) {
  if (remaining <= 0) {
    return justUsed
      ? "That was your last free scan today. Sign in to keep scanning."
      : "No free scans left today. Sign in to keep scanning.";
  }
  return remaining === 1 ? "1 free scan left today." : `${remaining} free scans left today.`;
}

/**
 * @param {number} remaining free scans left today
 * @param {Function} openAuthModalFn opens the sign-in sheet (on the tap only)
 * @param {object} [opts]
 * @param {boolean} [opts.justUsed] this result used a free scan (false for an
 *        example or a re-check, which cost nothing)
 */
export function showFreeScanBanner(remaining, openAuthModalFn, { justUsed = true } = {}) {
  const slot = document.getElementById("scanAllowanceNote");
  if (!slot) return;

  const text = document.createElement("span");
  text.textContent = freeScanNoteText(remaining, { justUsed });

  const link = document.createElement("button");
  link.type = "button";
  link.className = "free-scan-signin";
  link.textContent = "Sign in";
  link.setAttribute("aria-label", "Sign in to keep scanning");
  link.addEventListener("click", () => openAuthModalFn?.("Sign in to keep scanning"));

  slot.replaceChildren(text, link);
  slot.classList.toggle("scan-allowance-note--last", remaining <= 0);
  show(slot);
}

export function clearFreeScanBanner() {
  const slot = document.getElementById("scanAllowanceNote");
  if (!slot) return;
  slot.replaceChildren();
  hide(slot);
}
