/**
 * consentBanner.js — the consent prompt that fronts consent.js.
 *
 * WHY THIS EXISTS
 * ---------------
 * consent.js is the state machine; this module is its UI. Jaini judges food
 * against the user's Jain dietary MODE, which reflects religious observance and
 * is special-category data under GDPR Article 9. Processing it requires an
 * EXPLICIT, affirmative choice: a real button press, never a pre-tick or "by
 * continuing to use the site".
 *
 * WHEN IT SHOWS
 * -------------
 * Not on first paint. A first-time visitor sees the page; the prompt opens at
 * the moment they first try to check something (scan, typed barcode, example,
 * shared link), and the thing they asked for runs as soon as they allow it
 * (app.js ensureScanConsent). A full-screen legal sheet before the product was
 * the first thing every new visitor met.
 *
 * WHAT IT SAYS
 * ------------
 * Only things that are true: what is sent, why we ask, and that Google's
 * sign-in service loads only once the user taps Sign in. Under 60 words.
 *
 * This module:
 *   - offers Allow scanning / Not now. While the question is open it can only
 *     be closed by answering it (Escape and backdrop clicks do not leave the
 *     decision undone: declining is itself a valid, recorded choice);
 *   - wires the footer "Privacy choices" control so consent can be WITHDRAWN
 *     as easily as it was given (GDPR Art. 7(3)). That opens the same prompt
 *     with the current choice left in place until a button is pressed, and a
 *     way to close it without changing anything.
 *
 * It builds its own DOM (no markup required in index.html) and talks only to
 * consent.js: it never touches the network.
 */

import {
  getConsent,
  hasDecided,
  canScan,
  recordConsent,
} from "./consent.js";

let _modal = null;
let _onDecision = null;
let _lastFocus = null;
let _keydownHandler = null;
// True while the prompt was opened from "Privacy choices" over an existing
// decision: that one may be closed without choosing again.
let _dismissible = false;

const FOCUSABLE =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** Build the modal element once and cache it. Content is entirely hardcoded. */
function buildModal() {
  const backdrop = document.createElement("div");
  backdrop.id = "consentModal";
  backdrop.className = "modal-backdrop consent-modal hidden";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-labelledby", "consent-modal-title");
  backdrop.setAttribute("aria-describedby", "consent-modal-body");

  // No close (X) button on the first ask: the only ways out are the choices,
  // so the decision can never be left undone.
  backdrop.innerHTML = `
    <div class="modal-box modal-box--sm consent-box">
      <h2 class="modal-title consent-title" id="consent-modal-title" tabindex="-1">Before your first check</h2>
      <div class="consent-body" id="consent-modal-body">
        <p>To check a product, Jaini sends its <strong>barcode</strong> and your
        <strong>Jain mode</strong> to our server. Your mode says something about
        your religious practice, so we ask first.</p>
        <p>Signing in is optional. Google's sign-in service loads only once you
        tap Sign in.</p>
        <p class="consent-foot">Read the <a href="./privacy.html" class="consent-link">Privacy Policy</a>.
        Change this any time under Privacy choices at the bottom of the page.</p>
        <p class="consent-state hidden" id="consentState"></p>
      </div>
      <div class="consent-actions">
        <button type="button" class="btn btn-primary consent-btn" data-consent="essential">
          Allow scanning
        </button>
        <button type="button" class="btn btn-ghost consent-btn consent-btn--decline" data-consent="decline">
          Not now
        </button>
        <button type="button" class="btn-link consent-btn consent-btn--close hidden" data-consent="close">
          Close without changing
        </button>
      </div>
    </div>
  `;

  backdrop.querySelectorAll("[data-consent]").forEach((btn) => {
    btn.addEventListener("click", () => decide(btn.getAttribute("data-consent")));
  });

  // Backdrop clicks must NOT dismiss an open question.
  backdrop.addEventListener("click", (e) => {
    if (e.target !== backdrop) return;
    if (_dismissible) closeConsentPrompt();
    else backdrop.querySelector(".consent-btn")?.focus();
  });

  document.body.appendChild(backdrop);
  return backdrop;
}

/** Record the choice, close the prompt, and notify the app. */
function decide(choice) {
  if (choice === "close") { closeConsentPrompt(); return; }
  let rec;
  if (choice === "essential" || choice === "accept") {
    // Scanning only. Whether sign-in scripts may load at page open is a
    // separate fact (set when the user signs in) and is left as it was.
    rec = recordConsent({ essential: true, thirdParty: getConsent()?.thirdParty === true });
  } else {
    // decline: a real, recorded decision that blocks scanning.
    rec = recordConsent({ essential: false, thirdParty: false });
  }
  closeConsentPrompt();
  if (typeof _onDecision === "function") {
    try { _onDecision(rec); } catch { /* app callback must not break the gate */ }
  }
}

function onKeydown(e) {
  if (!_modal || _modal.classList.contains("hidden")) return;
  if (e.key === "Tab") {
    const items = Array.from(_modal.querySelectorAll(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null || el === document.activeElement
    );
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first) { e.preventDefault(); last.focus(); }
    } else {
      if (document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  } else if (e.key === "Escape") {
    // Escape must NOT silently dismiss an open question: a required, explicit
    // choice cannot be escaped away. Reviewing an existing choice can be.
    e.preventDefault();
    e.stopPropagation();
    if (_dismissible) closeConsentPrompt();
  }
}

/**
 * Show the consent prompt (creating it if needed).
 * @param {object} [opts]
 * @param {boolean} [opts.manage] opened from "Privacy choices": show the
 *        current choice and allow closing without changing it.
 */
export function openConsentPrompt({ manage = false } = {}) {
  if (!_modal) _modal = buildModal();
  // Already showing (e.g. a shared link arrived while the prompt is open):
  // don't steal focus or re-register handlers.
  if (!_modal.classList.contains("hidden")) return;

  _dismissible = manage && hasDecided();
  const title = _modal.querySelector("#consent-modal-title");
  const state = _modal.querySelector("#consentState");
  const decline = _modal.querySelector('[data-consent="decline"]');
  const close = _modal.querySelector('[data-consent="close"]');
  if (title) title.textContent = manage ? "Privacy choices" : "Before your first check";
  if (state) {
    state.textContent = _dismissible
      ? (canScan() ? "Right now: scanning is allowed." : "Right now: scanning is off.")
      : "";
    state.classList.toggle("hidden", !_dismissible);
  }
  const allow = _modal.querySelector('[data-consent="essential"]');
  if (allow) allow.textContent = _dismissible && canScan() ? "Keep scanning on" : "Allow scanning";
  if (decline) decline.textContent = _dismissible && canScan() ? "Turn scanning off" : "Not now";
  close?.classList.toggle("hidden", !_dismissible);

  _lastFocus = document.activeElement;
  _modal.classList.remove("hidden");
  document.body.classList.add("modal-open");
  if (!_keydownHandler) {
    _keydownHandler = onKeydown;
    // Capture phase so we intercept Escape before other global handlers.
    document.addEventListener("keydown", _keydownHandler, true);
  }
  // Land keyboard and screen-reader users on the title, at the top of the
  // sheet. Focusing the first button used to scroll a small screen past the
  // title and the explanation, straight to the buttons.
  setTimeout(() => {
    const box = _modal.querySelector(".consent-box");
    try { title?.focus({ preventScroll: true }); } catch { title?.focus(); }
    if (box) box.scrollTop = 0;
  }, 30);
}

/** Hide the consent prompt and restore focus. */
export function closeConsentPrompt() {
  if (!_modal) return;
  _modal.classList.add("hidden");
  if (_keydownHandler) {
    document.removeEventListener("keydown", _keydownHandler, true);
    _keydownHandler = null;
  }
  const anyOpen = document.querySelector(".modal-backdrop:not(.hidden)");
  if (!anyOpen) document.body.classList.remove("modal-open");
  try { _lastFocus?.focus?.(); } catch { /* element may be gone */ }
}

/**
 * Wire up the consent flow. Call once on app load.
 *  - does NOT open the prompt: the app opens it at the first scan attempt;
 *  - binds the footer "Privacy choices" control to review / withdraw.
 * @param {{ onDecision?: (rec:any)=>void }} opts
 */
export function initConsentBanner({ onDecision } = {}) {
  _onDecision = onDecision || null;

  // Footer control(s): as easy to withdraw as to grant (GDPR Art. 7(3)). The
  // stored choice stays until a button is pressed: opening this used to erase
  // it on the spot, with no way to back out.
  document.querySelectorAll("[data-consent-manage]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      openConsentPrompt({ manage: true });
    });
  });
}
