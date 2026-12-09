/**
 * verdict.js — Verdict fetching and the answer-first result card (answer,
 * what we found, full label on demand). The card's words live in
 * verdictcopy.js, shared with the iOS app.
 */

import { show, hide, toggle, setLoading, clearMessage, showMessage, showFreeScanBanner, clearFreeScanBanner } from "./ui.js";
import { fetchWithTimeout, getApiBase, getClientId, reportClientEvent, REQUEST_TIMEOUT_MS, ENDPOINTS } from "./api.js";
import { getActiveProfile, setResultModeSelected, isProfileId, PROFILES } from "./profile.js";
import { STATUS_META, REASON_LABELS, MESSAGES, VERDICT_FAILSAFE_MS } from "./config.js";
import { normalizeBarcode, pickLookupBarcode, isValidBarcode as isValidBarcodeUtil } from "../barcode.js";
// Anonymous free-scan accounting — DOM-free policy module, unit-tested.
import {
  FREE_SCAN_KEY, FREE_SCAN_LIMIT,
  isFreeScanExhausted, readServerScansRemaining, recordServerLookup,
  setFreeScanCount, getFreeScanCount, freeScansRemaining,
} from "./freescan.js";
import { verdictCaveat, hasIngredientEvidence } from "./confidence.js";
// The words on the card: shared wording with the iOS VerdictCard.
import {
  buildSummary, buildSpokenVerdict, findingGroups, cleanLine, profileLabelFor, tidyIngredientsText,
  NEXT_STEP_UNCLEAR,
} from "./verdictcopy.js";
import { describeManualBarcode, hasWrongCheckDigit } from "./manualhelp.js";
import { showCommunitySection, hideCommunitySection } from "./community.js";
import { fetchAndRenderAlternatives, hideAlternatives } from "./alternatives.js";
import { historyPush } from "./history.js";
import { stopScanning } from "./scanner.js";
import { sanitizeText } from "./sanitize.js";
// Article 9 consent gate — no verdict may be requested without essential consent.
import { canScan } from "./consent.js";
import * as Auth from "../auth.js";
import * as Favorites from "../favorites.js";
import * as Monetization from "../monetization.js";
import { handleShare as _handleShare } from "../lib/share.js";

/**
 * Bring the verdict into view AFTER layout settles.
 *
 * The old code scrolled the instant the result was shown -- but on a scan the
 * tall camera/scan panel ABOVE the result collapses at the same moment, which
 * shifts the result upward. Scrolling in that same frame targeted the taller
 * pre-collapse offset and left the user parked BELOW the verdict, looking at the
 * ingredient table. Two rAFs let the collapse + content population finish, then
 * we scroll to the verdict CARD itself (not the whole section) so its header
 * sits at the top of the viewport.
 */
function scrollVerdictIntoView() {
  const target = document.getElementById("verdictCard")
    || document.getElementById("resultSection");
  if (!target) return;
  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    target.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
  }));
}

// ── Verdict session cache ───────────────────────────────────────────────────
const _verdictCache = new Map();

// ── State ───────────────────────────────────────────────────────────────────
// App state is passed from the main entry point
let _state = null;
let _openAuthModalFn = null;
let _renderHistoryFn = null;
let _onNeedConsentFn = null;
let _onRecheckInModeFn = null;

export function initVerdict({ state, openAuthModal, renderHistory, onNeedConsent, onRecheckInMode }) {
  _state = state;
  _openAuthModalFn = openAuthModal;
  _renderHistoryFn = renderHistory;
  _onNeedConsentFn = onNeedConsent || null;
  // Re-check the product on screen in a given mode (app.js owns that flow).
  _onRecheckInModeFn = onRecheckInMode || null;
  // The static answer-card markup from index.html, captured before anything
  // renders into it, so it can be put back after the loading skeleton.
  const card = document.getElementById("verdictCard");
  if (card && !_verdictCardTemplate) _verdictCardTemplate = card.innerHTML;
}

let _verdictCardTemplate = "";

export function clearVerdictCache() {
  _verdictCache.clear();
}

// ── Share ───────────────────────────────────────────────────────────────────

let _shareToastTimer = null;
function showShareToast(msg, ms = 3000) {
  const shareToast = document.getElementById("shareToast");
  if (!shareToast) return;
  shareToast.textContent = msg;
  shareToast.classList.add("share-toast--visible");
  clearTimeout(_shareToastTimer);
  _shareToastTimer = setTimeout(() => {
    if (shareToast) {
      shareToast.classList.remove("share-toast--visible");
      shareToast.textContent = "";
    }
  }, ms);
}

/**
 * Share what the card says: product, status word, the mode the verdict was
 * checked in, and the card's own summary sentence. Built from the verdict on
 * screen, never from the server's stacked "explain" strings or the mode that
 * happens to be selected in the header.
 */
export function shareDetailsFor(data, profileId, barcode) {
  const status = STATUS_META[data?.status] ? data.status : "UNKNOWN";
  return {
    barcode,
    status,
    statusLabel: STATUS_META[status].label,
    profileId,
    modeLabel: profileLabelFor(profileId),
    summary: buildSummary(data, profileId)[0] || "",
    productName: sanitizeText(data?.product_name) || "",
    brand: sanitizeText(data?.brand) || "",
  };
}

async function handleShare() {
  if (!_state.displayedData || !_state.currentBarcode) return;
  return _handleShare(
    shareDetailsFor(_state.displayedData, _state.displayedProfile, _state.currentBarcode),
    { onToast: showShareToast },
  );
}

// ── Manual input validation ─────────────────────────────────────────────────

export function isManualValid() {
  const input = document.getElementById("manualBarcode");
  return isValidBarcodeUtil(input?.value);
}

// The typed code most recently refused for a wrong check digit. The friendly
// message stays up (through blur, re-renders) until the digits change.
let _rejectedManualCode = "";

/**
 * Called on submit of the typed-barcode form. When the check digit is wrong,
 * show the friendly inline message instead of looking the number up and
 * return true; otherwise return false and let the lookup proceed.
 */
export function rejectIfWrongCheckDigit() {
  const manualInput = document.getElementById("manualBarcode");
  const cleaned = normalizeBarcode(manualInput?.value).cleaned;
  if (!hasWrongCheckDigit(cleaned)) return false;
  _rejectedManualCode = cleaned;
  updateManualState();
  manualInput?.focus();
  return true;
}

export function updateManualState() {
  const manualInput = document.getElementById("manualBarcode");
  const manualHelp = document.getElementById("manualHelp");
  const checkBtn = document.getElementById("checkBtn");

  const raw = manualInput.value;
  const result = normalizeBarcode(raw);
  manualInput.value = result.cleaned;

  // One source of truth: the helper text is derived from the SAME validator
  // that enables the Check button, so the two can never disagree (the old
  // copy could say "13 digits \u2713 (invalid check digit)" next to a dead
  // button).
  const valid = isManualValid();
  if (_rejectedManualCode && result.cleaned !== _rejectedManualCode) _rejectedManualCode = "";
  const { text, isError } = describeManualBarcode(raw, result, valid, {
    rejected: !!_rejectedManualCode,
  });

  manualHelp.textContent = text;
  manualHelp.classList.toggle("field-help-error", isError);
  // Green only for "looks good": never for a wrong check digit.
  manualHelp.classList.toggle("field-help-ok", valid && !isError && !hasWrongCheckDigit(result.cleaned));
  manualInput.setAttribute("aria-invalid", isError ? "true" : "false");
  // Offline there is nothing to check a typed number against.
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (checkBtn) checkBtn.disabled = !valid || _state.inFlight || offline;

  return valid;
}

// ── Verdict failsafe ────────────────────────────────────────────────────────

function clearFailsafe() {
  if (_state.verdictFailsafeTimer) { clearTimeout(_state.verdictFailsafeTimer); _state.verdictFailsafeTimer = null; }
}

function startFailsafe(reqId) {
  clearFailsafe();
  _state.verdictFailsafeTimer = setTimeout(() => {
    if (reqId !== _state.requestId || !_state.inFlight) return;
    _state.inFlight = false;
    renderError(MESSAGES.scannerStalled);
    const scanStatus = document.getElementById("scanStatus");
    if (scanStatus) scanStatus.textContent = "Lookup stalled. Please try again.";
    reportClientEvent("scan_timeout", { response_ms: VERDICT_FAILSAFE_MS });
  }, VERDICT_FAILSAFE_MS);
}

// ── Skeleton loading ────────────────────────────────────────────────────────

function showVerdictSkeleton() {
  const resultSection = document.getElementById("resultSection");
  const verdictCard = document.getElementById("verdictCard");
  const ingredientSection = document.getElementById("ingredientSection");
  const notFoundState = document.getElementById("notFoundState");
  const reasonChips = document.getElementById("reasonChips");
  const shareBtn = document.getElementById("shareBtn");

  show(resultSection);
  verdictCard.className = "verdict verdict-skeleton-wrap";
  verdictCard.innerHTML = `
    <div class="verdict-skeleton">
      <div class="skeleton skeleton-product-name"></div>
      <div class="skeleton skeleton-product-brand"></div>
      <div class="skeleton skeleton-verdict-badge"></div>
      <div class="skeleton skeleton-verdict-explain"></div>
    </div>
  `;
  hide(ingredientSection);
  hide(notFoundState);
  hide(document.getElementById("ingredientRawDetails"));
  hide(document.getElementById("unknownGuidance"));
  document.getElementById("verdictNotes")?.replaceChildren();
  reasonChips.innerHTML = "";
  hideCommunitySection();
  hideAlternatives();
  Favorites.hideButton();
  hide(shareBtn);
  Monetization.hide();
}

function restoreVerdictCard() {
  const verdictCard = document.getElementById("verdictCard");
  verdictCard.className = "verdict verdict-UNKNOWN";
  // Trusted static markup captured from index.html in initVerdict().
  verdictCard.innerHTML = _verdictCardTemplate;
}

// ── Evidence quality: confidence chip, caveat, UNKNOWN guidance ─────────────

// The magnifier belongs to "we searched and this barcode is not in the set".
// It is deliberately no longer the UNKNOWN status icon.
const NOT_FOUND_ICON = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`;

/** Small inline SVG built via DOM (never innerHTML with untrusted input). */
function makeIcon(paths, size = 14) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = paths; // hardcoded path data only
  return svg;
}

/**
 * The evidence caveat (no ingredient list / medium or low confidence) under
 * the findings. HIGH confidence says nothing. Returns the element, if any.
 */
function renderVerdictCaveat(container, status, data) {
  if (!container) return null;
  const caveat = verdictCaveat(status, data);
  if (!caveat) return null;

  const box = document.createElement("div");
  box.className = `verdict-caveat verdict-caveat--${caveat.tone}`;
  // role="note" not "alert": this is a standing qualification on the verdict,
  // not an error that just occurred. "alert" would interrupt screen readers
  // mid-verdict and frame thin evidence as a failure.
  box.setAttribute("role", "note");
  box.appendChild(makeIcon(
    caveat.tone === "warn"
      ? '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>'
      : '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>'
  ));
  const text = document.createElement("span");
  text.textContent = caveat.text;
  box.appendChild(text);
  container.appendChild(box);
  return box;
}

/**
 * The UNKNOWN panel: a first-class, explained outcome with the one action
 * that helps (add the ingredient list from the label). Not an error.
 */
function renderUnknownGuidance(show_) {
  toggle(document.getElementById("unknownGuidance"), !!show_);
}

// ── Result rendering ────────────────────────────────────────────────────────

/**
 * "What we found": the concerning ingredient groups (tidied, de-duplicated),
 * then a count of the clean ones. Older saved results that hold reason codes
 * but no per-ingredient breakdown fall back to reason chips under "Why".
 * Returns true when anything was drawn.
 */
function renderFindings(data, profileId, status) {
  const heading = document.getElementById("ingredients-heading");
  const rows = document.getElementById("ingredientRows");
  const reasonChips = document.getElementById("reasonChips");
  rows.replaceChildren();
  reasonChips.replaceChildren();

  const { groups, cleanCount } = findingGroups(data, profileId);
  const hasCategories = !!(data?.ingredient_categories && typeof data.ingredient_categories === "object");
  const reasons = (Array.isArray(data?.reasons) ? data.reasons : []).filter(r => r != null);

  const cleanRow = (text) => {
    const p = document.createElement("p");
    p.className = "finding-clean";
    const dot = document.createElement("span");
    dot.className = "finding-dot finding-dot--GREEN";
    dot.setAttribute("aria-hidden", "true");
    p.append(dot, document.createTextNode(text));
    return p;
  };

  if (groups.length) {
    heading.textContent = "What we found";
    show(heading);
    groups.forEach(g => {
      const group = document.createElement("div");
      group.className = `finding-group finding-group--${g.level}`;
      const title = document.createElement("p");
      title.className = "finding-title";
      const dot = document.createElement("span");
      dot.className = `finding-dot finding-dot--${g.level}`;
      dot.setAttribute("aria-hidden", "true");
      title.append(dot, document.createTextNode(g.title));
      const list = document.createElement("ul");
      list.className = "finding-items";
      list.setAttribute("aria-label", g.title);
      g.items.forEach(name => {
        const li = document.createElement("li");
        li.textContent = name;
        list.appendChild(li);
      });
      group.append(title, list);
      rows.appendChild(group);
    });
    if (cleanCount > 0) rows.appendChild(cleanRow(cleanLine(cleanCount, true)));
    return true;
  }

  if (!hasCategories && reasons.length) {
    heading.textContent = "Why";
    show(heading);
    reasons.forEach(r => {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.setAttribute("role", "listitem");
      chip.textContent = REASON_LABELS[r] || String(r).replace(/_/g, " ").toLowerCase()
        .replace(/\b\w/g, c => c.toUpperCase());
      reasonChips.appendChild(chip);
    });
    return true;
  }

  hide(heading);
  if (status === "GREEN" && cleanCount > 0) {
    rows.appendChild(cleanRow(cleanLine(cleanCount, false)));
    return true;
  }
  return false;
}

// ── Small helpers ───────────────────────────────────────────────────────────

// Error copy kept here (config/shared-config.js is auto-generated). A server
// fault is not the user's connection, so it must not say "check your connection".
const SERVER_ERROR_MSG = "Our server had a problem checking this product. Please try again in a moment.";
const REQUEST_ERROR_MSG = "We couldn't check this barcode. Please check the number and try again.";
const BUSY_ERROR_MSG = "Too many requests right now. Please wait a moment and try again.";

/**
 * Screen-reader announcement of the outcome. One always-present, visually
 * hidden live region (index.html #verdictAnnouncer) instead of making the
 * whole result card live, which read out every chip and row.
 */
function announce(text) {
  const el = document.getElementById("verdictAnnouncer");
  if (!el) return;
  el.textContent = "";
  // Set on the next tick so an identical repeat announcement is re-read.
  setTimeout(() => { el.textContent = text; }, 60);
}

function profileLabel(id) {
  return PROFILES.find(p => p.id === id)?.label || "";
}

function formatSavedDate(ts) {
  const d = new Date(ts || "");
  if (!ts || Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Drop the loading skeleton (if any) and hide every result surface. */
function clearSkeletonAndResult() {
  const verdictCard = document.getElementById("verdictCard");
  if (verdictCard?.classList.contains("verdict-skeleton-wrap")) restoreVerdictCard();
  hideResult();
}

export function hideResult() {
  const resultSection = document.getElementById("resultSection");
  const notFoundState = document.getElementById("notFoundState");
  const ingredientSection = document.getElementById("ingredientSection");
  const productDetails = document.getElementById("productDetails");
  const shareBtn = document.getElementById("shareBtn");
  const reasonChips = document.getElementById("reasonChips");
  const savedNote = document.getElementById("savedNote");
  const dataSourceBadge = document.getElementById("dataSourceBadge");

  hide(resultSection);
  hide(notFoundState);
  hide(ingredientSection);
  hide(productDetails);
  hide(shareBtn);
  hide(dataSourceBadge);
  hide(document.getElementById("unknownGuidance"));
  const rawDetails = document.getElementById("ingredientRawDetails");
  hide(rawDetails);
  if (rawDetails) rawDetails.open = false;
  document.getElementById("verdictNotes")?.replaceChildren();
  document.getElementById("confidenceNote")?.replaceChildren();
  document.getElementById("summaryMore")?.replaceChildren();
  clearFreeScanBanner();
  hide(document.getElementById("resultModeBar"));
  const compareNote = document.getElementById("modeCompareNote");
  if (compareNote) compareNote.textContent = "";
  document.getElementById("ingredientRows")?.replaceChildren();
  if (dataSourceBadge) dataSourceBadge.textContent = "";
  const metaLine = document.getElementById("productMetaText");
  if (metaLine) metaLine.textContent = "";
  hideCommunitySection();
  hideAlternatives();
  Favorites.hideButton();
  Monetization.hide();
  reasonChips?.replaceChildren();
  if (savedNote) savedNote.textContent = "";
  _state.currentBarcode = "";
  _state.displayedSource = "";
  _state.displayedProfile = "";
  _state.displayedData = null;
  _state.displayedOpts = null;
}

// UI cleanup shared by every outcome (success, not-found, error, rate-limit).
// Must be idempotent-safe: it does NOT touch the free-scan counter.
function presentOutcome() {
  const cameraArea = document.getElementById("cameraArea");
  const scanTriggerArea = document.getElementById("scanTriggerArea");
  const newScanBtn = document.getElementById("newScanBtn");

  stopScanning(_state);
  clearFailsafe();
  setLoading(false, "Looking up product…", isManualValid);
  hide(cameraArea);
  hide(scanTriggerArea);
  show(newScanBtn);
  updateManualState();
}

// ── Anonymous free-scan allowance (3 a day) ─────────────────────────────────

/** True when an anonymous user has used today's free scans (local mirror). */
export function isFreeScanBlocked() {
  return !Auth.isSignedIn() && isFreeScanExhausted();
}

/**
 * The always-visible line in the scan card that tells an anonymous user about
 * the daily allowance BEFORE they run out, then how many are left.
 */
export function updateFreeScanHint() {
  const el = document.getElementById("freeScanHint");
  if (!el) return;
  if (Auth.isSignedIn()) { el.textContent = ""; hide(el); return; }
  const used = getFreeScanCount();
  const left = freeScansRemaining();
  if (used === 0) {
    el.textContent = `${FREE_SCAN_LIMIT} free scans a day. Sign in to keep scanning after that.`;
  } else if (left === 0) {
    // Hidden by CSS while the wall notice is showing: one message, not two.
    el.textContent = "No free scans left today. Sign in to keep scanning, or come back tomorrow.";
  } else {
    el.textContent = `${left} free scan${left === 1 ? "" : "s"} left today.`;
  }
  show(el);
}

/** The verdict on screen right now, so it can be put back if a lookup is refused. */
function snapshotResult() {
  if (!_state.displayedData || !_state.currentBarcode) return null;
  if (_state.displayedSource === "notfound") return null;
  return {
    data: _state.displayedData,
    opts: {
      ...(_state.displayedOpts || {}),
      barcode: _state.currentBarcode,
      profile: _state.displayedProfile,
      source: _state.displayedSource,
    },
  };
}

export const FREE_LIMIT_MSG =
  `You've used today's ${FREE_SCAN_LIMIT} free scans. Sign in to keep scanning, or come back tomorrow.`;
const FREE_LIMIT_STILL_FREE = "The examples and anything you checked today still open for free.";

/**
 * The daily limit was hit. Stop the camera FIRST: it used to keep decoding
 * and re-open the sign-in sheet every ~1.2s.
 *
 * This is an inline wall, in the scan card where the person just acted: one
 * plain message with a Sign in button. It does NOT open the sign-in sheet by
 * itself. Opening that sheet loads Google's sign-in scripts, which may only
 * happen when the user taps a Sign in control (privacy.html says so). And it
 * does NOT clear the result the person was reading: a lookup that never
 * reached the screen leaves the screen as it was.
 *
 * @param {object} [opts]
 * @param {string} [opts.message]   the server's own wording, when it sent one
 * @param {string} [opts.sharedBarcode] set when a shared link was refused, so
 *        the wall can say what it is standing in front of (the server sends
 *        no product name with a refusal)
 * @param {object} [opts.previous]  snapshotResult() taken before the lookup
 */
export function renderFreeLimitReached({ message = "", sharedBarcode = "", previous = null } = {}) {
  stopScanning(_state);
  clearFailsafe();
  _state.scanLocked = false;
  _state.inFlight = false;
  setLoading(false, "Looking up product…", isManualValid);
  hide(document.getElementById("cameraArea"));

  // Only a loading skeleton is removed. If the lookup had already replaced a
  // result with the skeleton, that result is put back.
  const verdictCard = document.getElementById("verdictCard");
  if (verdictCard?.classList.contains("verdict-skeleton-wrap")) {
    if (previous) renderResult(previous.data, { ...previous.opts, restore: true });
    else clearSkeletonAndResult();
  }
  clearMessage();
  const resultShowing = !document.getElementById("resultSection")?.classList.contains("hidden");
  if (!resultShowing) {
    hide(document.getElementById("newScanBtn"));
    show(document.getElementById("scanTriggerArea"));
  }

  const core = message || FREE_LIMIT_MSG;
  const text = [
    sharedBarcode ? `Someone shared a product with you (barcode ${sharedBarcode}).` : "",
    core,
    FREE_LIMIT_STILL_FREE,
  ].filter(Boolean).join(" ");

  const box = document.createElement("div");
  box.className = "limit-notice";
  const p = document.createElement("p");
  p.textContent = text;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn-primary btn-sm limit-signin-btn";
  btn.textContent = "Sign in";
  // This tap is the user's intent to sign in: the one place the sheet opens.
  btn.addEventListener("click", () => _openAuthModalFn?.("Sign in to keep scanning"));
  box.append(p, btn);
  showMessage({ variant: "warn", domContent: box });
  const messageBox = document.getElementById("messageBox");
  try { messageBox?.scrollIntoView({ block: "center", behavior: "auto" }); } catch { /* older browsers */ }

  const scanStatus = document.getElementById("scanStatus");
  if (scanStatus) scanStatus.textContent = "Today's free scans are used up.";
  updateFreeScanHint();
  updateManualState();
  announce(text);
}

// Count one scan against the anonymous free-scan allowance.
//
// Called ONLY after a real server lookup returned a verdict. Cached renders
// (session cache, Recent-scans clicks, community submissions), not-found,
// network errors and rate-limits must never burn a free scan. Exempt lookups
// (demo examples, mode re-checks, Recent-scans refreshes) never count locally;
// if the server sends its own number we still mirror it, since the server is
// the source of truth.
export function countFreeScan(serverRemaining = null, { exempt = false, quiet = false } = {}) {
  if (Auth.isSignedIn()) return;
  // An exempt lookup with no number from the server changes nothing; it still
  // shows where the allowance stands, so the warning does not vanish when the
  // same product is re-checked in another mode.
  const remaining = exempt && serverRemaining == null
    ? freeScansRemaining()
    : recordServerLookup(serverRemaining);
  // quiet: the count is recorded but there is no result on screen to put the
  // note under (the lookup is being re-run in another mode).
  if (!quiet && remaining < FREE_SCAN_LIMIT) {
    showFreeScanBanner(remaining, _openAuthModalFn, { justUsed: !exempt });
  }
  updateFreeScanHint();
}

// ── Rendering ───────────────────────────────────────────────────────────────

/**
 * Render an already-fetched verdict (session cache, Recent scans, typed
 * ingredients). opts may be a boolean (legacy "fromCache") or
 * { fromCache, source: "live"|"cache"|"typed"|"saved", savedAt, profile, savedReason }.
 */
export function displayVerdictData(data, barcode, opts = {}) {
  if (typeof opts === "boolean") opts = { fromCache: opts };
  const source = opts.source || (opts.fromCache ? "cache" : "live");
  // renderResult runs presentOutcome() exactly once. Do NOT call
  // presentOutcome() again here: that double-counted the scan.
  // No free scan is counted: this path renders an already-fetched verdict.
  renderResult(data, { ...opts, barcode, source });
  if (source === "cache") {
    const savedNote = document.getElementById("savedNote");
    if (savedNote) savedNote.textContent = "↻ From your recent scan";
  }
  _state.scanLocked = false;
  _state.inFlight = false;
}

/** The answer's extra lines: second summary sentence, then the ORANGE next step. */
function renderSummaryMore(lines, status) {
  const box = document.getElementById("summaryMore");
  if (!box) return;
  box.replaceChildren();
  const all = [...lines];
  if (status === "ORANGE") all.push(NEXT_STEP_UNCLEAR);
  all.forEach(line => {
    const p = document.createElement("p");
    p.textContent = line;
    box.appendChild(p);
  });
}

export function renderResult(data, opts = {}) {
  clearMessage();
  setLoading(false, "Looking up product…", isManualValid);

  const verdictCard = document.getElementById("verdictCard");
  if (verdictCard.classList.contains("verdict-skeleton-wrap")) {
    restoreVerdictCard();
  }

  hideResult();

  const source = opts.source || "live";
  // The mode this verdict was CHECKED in. Every caller passes it; falling
  // back to the active mode is only for a caller that has none to give.
  // Re-reading the active mode here is how an Everyday answer once rendered
  // (and was cached and saved) as "Jain-friendly, Temple mode".
  const profileId = isProfileId(opts.profile) ? opts.profile : getActiveProfile();
  const status = STATUS_META[data.status] ? data.status : "UNKNOWN";
  const meta = STATUS_META[status];
  const barcode = String(data.barcode || opts.barcode || "");
  // restore: putting back a result that a refused lookup had replaced with the
  // loading skeleton. Not a new result: no buzz, no scroll, no history row.
  const restore = opts.restore === true;
  _state.currentBarcode = barcode;
  _state.displayedSource = source;
  _state.displayedProfile = profileId;
  _state.displayedData = data;
  _state.displayedOpts = {
    savedAt: opts.savedAt, savedReason: opts.savedReason,
    linkProfile: opts.linkProfile, enteredBarcode: opts.enteredBarcode,
  };

  // Haptic feedback
  if (navigator.vibrate && !restore) {
    const haptics = { GREEN: [30], YELLOW: [30, 50, 30], ORANGE: [30, 50, 30], RED: [80] };
    const pattern = haptics[status];
    if (pattern) try { navigator.vibrate(pattern); } catch {}
  }

  const resultSection = document.getElementById("resultSection");
  const verdictIcon = document.getElementById("verdictIcon");
  const statusLabel = document.getElementById("statusLabel");
  const explainText = document.getElementById("explainText");
  const modeChip = document.getElementById("modeChip");
  const productDetails = document.getElementById("productDetails");
  const productNameText = document.getElementById("productNameText");
  const productMetaText = document.getElementById("productMetaText");
  const savedNote = document.getElementById("savedNote");
  const shareBtn = document.getElementById("shareBtn");
  const ingredientSection = document.getElementById("ingredientSection");
  const ingredientsText = document.getElementById("ingredientsText");
  const ingredientRaw = document.getElementById("ingredientRawDetails");
  const verdictNotes = document.getElementById("verdictNotes");
  const confidenceNoteEl = document.getElementById("confidenceNote");

  show(resultSection);
  if (!restore) scrollVerdictIntoView();
  verdictCard.className = `verdict verdict-${status}`;
  verdictCard.removeAttribute("aria-label");

  // ── 1. Answer: product, status word, one plain sentence ──────────────────
  show(productDetails);
  productNameText.textContent = sanitizeText(data.product_name) || "Unnamed product";
  // Show the number the person typed or scanned. The server may hold the same
  // product under a shorter form (a 13-digit entry stored as 12 digits), and
  // a different number on the card reads as a different product.
  const shownBarcode = sameBarcode(opts.enteredBarcode, barcode) ? String(opts.enteredBarcode) : barcode;
  productMetaText.textContent = [sanitizeText(data.brand), shownBarcode].filter(Boolean).join(" · ");

  verdictIcon.innerHTML = meta.icon; // hardcoded SVG from config.js
  statusLabel.textContent = meta.label;
  const mode = profileLabelFor(profileId);
  modeChip.textContent = mode ? `${mode} mode` : "";

  const summary = buildSummary(data, profileId);
  explainText.textContent = summary[0] || "";
  renderSummaryMore(summary.slice(1), status);

  // The four modes again, right under the answer, with this verdict's mode
  // selected, and a line that says how the answer compares after a switch.
  setResultModeSelected(profileId);
  show(document.getElementById("resultModeBar"));
  renderModeCompare(opts.compare, barcode, status, profileId);
  renderLinkModeNote(verdictNotes, opts.linkProfile, profileId);

  const hasEvidence = hasIngredientEvidence(data);

  if (source === "saved") {
    // A Recent-scans entry shown because we could not check again (offline
    // or out of free scans). Say so, with its date.
    const box = document.createElement("div");
    box.className = "verdict-caveat verdict-caveat--info";
    box.setAttribute("role", "note");
    box.appendChild(makeIcon('<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>'));
    const t = document.createElement("span");
    const when = formatSavedDate(opts.savedAt);
    const why = opts.savedReason === "limit"
      ? "Today's free scans are used up, so we couldn't check it again."
      : "You're offline, so we couldn't check it again.";
    t.textContent = `Saved result${when ? ` from ${when}` : ""}. ${why} It may be out of date.`;
    box.appendChild(t);
    verdictNotes.appendChild(box);
  }

  // ── 2. Findings ───────────────────────────────────────────────────────────
  // An older saved entry holds no ingredient list: that is NOT "this product
  // has no ingredient data", so the no-evidence caveat must not fire for it.
  // Its reason codes still show, as chips under "Why".
  const savedWithoutList = source === "saved" && !hasEvidence;
  const drewFindings = renderFindings(data, profileId, status);
  // Confidence is shown only when it is MEDIUM or LOW (or there was no list).
  const caveat = savedWithoutList ? null : renderVerdictCaveat(confidenceNoteEl, status, data);
  toggle(ingredientSection, drewFindings || !!caveat);

  // UNKNOWN gets a dedicated explanation panel, not an error message.
  renderUnknownGuidance(status === "UNKNOWN");

  // ── 3. Detail: the ingredient list we hold, behind a toggle ──────────────
  // Readable, not rewritten: markup characters removed, ALL CAPS lowered.
  const rawText = tidyIngredientsText(sanitizeText(data.ingredients_text));
  ingredientsText.textContent = rawText;
  ingredientRaw.open = false;
  toggle(ingredientRaw, rawText !== "");

  // Data source provenance badge (community-submitted vs curated).
  // Curated products show no badge. Built via textContent (never innerHTML).
  const dataSourceBadge = document.getElementById("dataSourceBadge");
  if (dataSourceBadge) {
    if (data.data_source === "community") {
      if (data.verified === true) {
        dataSourceBadge.textContent = "Community-verified";
        dataSourceBadge.className = "data-source-badge data-source-badge--verified";
      } else {
        dataSourceBadge.textContent = "Community-submitted · unverified";
        dataSourceBadge.className = "data-source-badge data-source-badge--unverified";
      }
      show(dataSourceBadge);
    } else {
      dataSourceBadge.textContent = "";
      dataSourceBadge.className = "data-source-badge hidden";
    }
  }

  // Community verification
  showCommunitySection(_state.currentBarcode, data.community || null, status, profileId);

  // Alternatives: a SINGLE surface. Fires only on a RED/ORANGE/YELLOW reject;
  // on GREEN/UNKNOWN it renders nothing. Not for an offline saved result.
  if (source !== "saved") {
    fetchAndRenderAlternatives(
      _state.currentBarcode, data.status, _state.requestId,
      () => _state.requestId, profileId,
    );
  }
  Monetization.hide();

  // Favorites
  Favorites.onResultDisplayed(_state.currentBarcode);

  // History push. A saved entry being re-shown is not a new scan: pushing it
  // would stamp it "just now" and lose what we stored.
  if (source !== "saved" && !restore && _state.currentBarcode) {
    historyPush({
      barcode: _state.currentBarcode,
      status: status,
      product_name: data.product_name || "",
      brand: data.brand || "",
      profile: profileId,
      ts: new Date().toISOString(),
      verdictData: {
        status: data.status, explain: data.explain, product_name: data.product_name,
        brand: data.brand, reasons: data.reasons, barcode: data.barcode || _state.currentBarcode,
        confidence: data.confidence, exactness: data.exactness,
        data_source: data.data_source, verified: data.verified,
        // The mode this answer was checked in, stored WITH the answer.
        profile: profileId,
        // Kept so an offline replay can show the real breakdown instead of a
        // false "no ingredient data" warning.
        ingredient_categories: data.ingredient_categories || null,
        ingredients_text: String(data.ingredients_text ?? "").slice(0, 4000),
      },
    }, _renderHistoryFn);
  }

  // Saved banner
  savedNote.textContent = data.saved ? "✓ Saved for future scans" : "";

  // Share button: what is shared is built from the verdict on screen at the
  // moment of the tap (see handleShare), not stashed here.
  if (shareBtn && _state.currentBarcode) show(shareBtn);

  presentOutcome();
  // NOTE: free scans are NOT counted here. Rendering is also how cached
  // history entries and community submissions reach the screen; only a real
  // server lookup in fetchVerdict() counts (see countFreeScan).

  // One spoken sentence: product, status, the same summary and evidence note
  // the eye reads.
  if (!restore) {
    announce(
      buildSpokenVerdict(data, profileId, meta.label, caveat?.textContent || "") +
      (source === "saved" ? " Saved result, may be out of date." : "")
    );
  }
}

/** True when two barcodes are the same number apart from leading zeros. */
function sameBarcode(a, b) {
  const strip = (v) => String(v ?? "").replace(/\D/g, "").replace(/^0+/, "");
  return !!strip(a) && strip(a) === strip(b);
}

/**
 * After a mode switch on the same product: say whether the answer changed.
 * When it did not, only the small mode line differs and nothing else says the
 * re-check happened.
 */
function renderModeCompare(compare, barcode, status, profileId) {
  const el = document.getElementById("modeCompareNote");
  if (!el) return;
  el.textContent = "";
  if (!compare || !sameBarcode(compare.barcode, barcode)) return;
  if (!compare.profile || compare.profile === profileId || !STATUS_META[compare.status]) return;
  const prevMode = profileLabelFor(compare.profile);
  el.textContent = compare.status === status
    ? `Same result as in ${prevMode} mode.`
    : `In ${prevMode} mode this was: ${STATUS_META[compare.status].label}.`;
}

/**
 * A shared link is shown in the SENDER'S mode for that view only; the
 * reader's saved mode is left alone. Say so, with one tap to see it in theirs.
 */
function renderLinkModeNote(container, linkProfile, profileId) {
  if (!container || !linkProfile || linkProfile !== profileId) return;
  const mine = getActiveProfile();
  if (mine === profileId) return;
  const box = document.createElement("div");
  box.className = "verdict-caveat verdict-caveat--info link-mode-note";
  box.setAttribute("role", "note");
  const t = document.createElement("span");
  t.textContent = `Shown in ${profileLabelFor(profileId)} mode, from the link. Your mode is ${profileLabelFor(mine)}.`;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn-ghost btn-sm link-mode-btn";
  btn.textContent = `Show in ${profileLabelFor(mine)} mode`;
  btn.addEventListener("click", () => _onRecheckInModeFn?.(mine));
  box.append(t, btn);
  container.appendChild(box);
}

export function renderNotFound(barcode) {
  clearMessage();
  setLoading(false, "Looking up product…", isManualValid);
  const verdictCard = document.getElementById("verdictCard");
  if (verdictCard.classList.contains("verdict-skeleton-wrap")) {
    restoreVerdictCard();
  }
  hideResult();

  _state.currentBarcode = barcode;
  _state.displayedSource = "notfound";
  const resultSection = document.getElementById("resultSection");
  const verdictIcon = document.getElementById("verdictIcon");
  const statusLabel = document.getElementById("statusLabel");
  const explainText = document.getElementById("explainText");
  const notFoundState = document.getElementById("notFoundState");
  const missingBarcode = document.getElementById("missingBarcode");

  show(resultSection);
  scrollVerdictIntoView();
  // Not-found and UNKNOWN are different claims and must not look identical.
  // Not-found: this barcode is not in the data set at all.
  // UNKNOWN:   we hold the product but the evidence will not support a verdict.
  verdictCard.className = "verdict verdict-UNKNOWN";
  verdictCard.removeAttribute("aria-label");
  verdictIcon.innerHTML = NOT_FOUND_ICON;
  statusLabel.textContent = "Product not found";
  explainText.textContent = barcode ? `Barcode ${barcode}` : "";

  // Nothing is known about the product, so the product block stays hidden
  // rather than showing blank lines.
  hide(document.getElementById("productDetails"));
  document.getElementById("productNameText").textContent = "";
  const modeChipEl = document.getElementById("modeChip");
  if (modeChipEl) modeChipEl.textContent = "";
  renderUnknownGuidance(false);

  show(notFoundState);
  if (missingBarcode) missingBarcode.value = barcode;

  presentOutcome();
  announce(`Product not found. Barcode ${barcode}.`);
}

function renderRateLimit(data) {
  clearMessage();
  setLoading(false, "Looking up product…", isManualValid);
  clearSkeletonAndResult();
  const count = String(data?.count ?? "?");
  const limit = String(data?.limit ?? "?");
  const reset = String(data?.reset ?? "unknown");

  const p = document.createElement("p");
  p.appendChild(document.createTextNode(`You've used ${count} of ${limit} free lookups today. Your limit resets on ${reset}. Contact `));
  const a = document.createElement("a");
  a.href = "mailto:hello@shallweai.com";
  a.textContent = "hello@shallweai.com";
  p.appendChild(a);
  p.appendChild(document.createTextNode(" to request an increase."));

  showMessage({ variant: "warn", domContent: p });
  presentOutcome();
}

export function renderError(message) {
  // The barcode being looked up is remembered separately from the one on
  // screen: hideResult() clears currentBarcode before every lookup, which is
  // why "Try again" never used to appear.
  const retry = _state.lastLookup;
  clearMessage();
  setLoading(false, "Looking up product…", isManualValid);
  clearSkeletonAndResult();

  const text = message || MESSAGES.genericError;
  if (retry?.barcode) {
    const container = document.createElement("div");
    const span = document.createElement("span");
    span.textContent = text;
    container.appendChild(span);

    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "btn-link retry-btn";
    retryBtn.textContent = "Try again";
    retryBtn.style.marginLeft = "0.5em";
    retryBtn.addEventListener("click", () => {
      fetchVerdict(retry.barcode, retry.symbologyHint, retry.opts)
        .catch(() => renderError(MESSAGES.genericError));
    });
    container.appendChild(retryBtn);

    showMessage({ variant: "error", domContent: container });
  } else {
    showMessage({ variant: "error", message: text });
  }

  presentOutcome();
  announce(text);
}

function showSavedEntry(entry, reason) {
  // A lookup that falls back to a saved entry is over: nothing still in
  // flight may replace it.
  ++_state.requestId;
  clearFailsafe();
  displayVerdictData(entry.verdictData, entry.barcode, {
    source: "saved", savedAt: entry.ts, profile: entry.profile, savedReason: reason,
  });
}

// ── Trigger manual barcode scan ─────────────────────────────────────────────

export function triggerManualBarcode(barcode) {
  const manualInput = document.getElementById("manualBarcode");
  if (manualInput) {
    manualInput.value = barcode;
    fetchVerdict(barcode).catch(() => renderError(MESSAGES.genericError));
  }
}

// ── Main fetch verdict ──────────────────────────────────────────────────────

/**
 * Look a barcode up and show the answer.
 *
 * THE MODE IS READ ONCE. `profile` is captured at the top and is the only
 * mode this lookup knows: it goes in the request, both cache keys, the card,
 * the history entry, the alternatives request and the share link. Nothing
 * below may call getActiveProfile() to label a response. It used to, so a
 * mode tap while a lookup was loading showed (and cached, and saved) the old
 * mode's answer under the new mode's name: a reproducible fake green.
 *
 * If the active mode has changed by the time the answer arrives, the answer
 * is not shown. The lookup is run again in the new mode (free: same product).
 *
 * @param {string} rawBarcode
 * @param {string|null} symbologyHint
 * @param {object} [opts]
 * @param {boolean} [opts.exempt]   demo example / mode re-check / Recent-scans
 *        refresh: never blocked by, or counted against, the LOCAL free-scan
 *        mirror (the backend exempts these too and stays the source of truth).
 * @param {object} [opts.savedEntry] Recent-scans entry to fall back to when we
 *        can't check live (offline / out of free scans), shown labelled.
 * @param {Function} [opts.onNotFound] handle a 404 instead of the not-found panel.
 * @param {string} [opts.profile]   check in THIS mode for this view only,
 *        whatever mode is active (a shared link carries the sender's mode).
 * @param {boolean} [opts.shared]   opened from a shared link: ask the server
 *        even when the local mirror says today's free scans are used, and if
 *        the server refuses, say what the wall is standing in front of.
 * @param {object} [opts.compare]   {barcode, status, profile} of the verdict
 *        this one replaces after a mode switch, for the "Same result" line.
 */
export async function fetchVerdict(rawBarcode, symbologyHint = null, opts = {}) {
  opts = opts || {};
  const { exempt = false, savedEntry = null, onNotFound = null, shared = false, compare = null } = opts;

  // Article 9 gate: judging a product against the user's dietary mode is
  // special-category processing. Without essential consent, no verdict request
  // may fire. The pending lookup is handed over so it can run once the user
  // allows scanning. Single choke point for every scan path.
  if (!canScan()) {
    _state.scanLocked = false;
    _state.inFlight = false;
    if (typeof _onNeedConsentFn === "function") {
      _onNeedConsentFn(() => fetchVerdict(rawBarcode, symbologyHint, opts));
    }
    return;
  }

  const { barcode, symbology, valid } = pickLookupBarcode(rawBarcode, symbologyHint);
  if (!valid) {
    _state.scanLocked = false;
    _state.inFlight = false;
    updateManualState();
    showMessage({ variant: "error", message: MESSAGES.invalidBarcode });
    return;
  }
  _state.lastLookup = { barcode: rawBarcode, symbologyHint, opts };

  // The one and only read of the mode for this lookup.
  const pinned = isProfileId(opts.profile);
  const profile = pinned ? opts.profile : getActiveProfile();
  // What every render of this lookup carries.
  const view = {
    profile,
    linkProfile: pinned ? profile : undefined,
    enteredBarcode: String(rawBarcode ?? "").replace(/\D/g, ""),
    compare,
  };

  const savedUsable = !!(savedEntry?.verdictData && savedEntry.profile === profile);

  // Instant re-scan: check session cache (costs nothing, so before the gate).
  const cacheKey = `${barcode}:${profile}`;
  const cached = _verdictCache.get(cacheKey);
  if (cached && (Date.now() - cached._cachedAt) < 86400000) {
    _verdictCache.delete(cacheKey);
    _verdictCache.set(cacheKey, { ...cached, _cachedAt: Date.now() });
    // A cache hit answers at once and supersedes any lookup still in flight.
    ++_state.requestId;
    clearFailsafe();
    _state.scanLocked = true;
    clearMessage();
    displayVerdictData(cached, barcode, { ...view, source: "cache" });
    return;
  }

  // Offline: the saved Recent-scans entry is the best answer we have.
  if (savedUsable && typeof navigator !== "undefined" && navigator.onLine === false) {
    _state.scanLocked = true;
    clearMessage();
    showSavedEntry(savedEntry, "offline");
    return;
  }

  // A shared link is always put to the server: the local mirror must not wall
  // off a product someone was sent before it has even been asked for.
  if (!exempt && !shared && isFreeScanBlocked()) {
    renderFreeLimitReached();
    return;
  }

  // Kept so a refused lookup can put back what the reader was looking at.
  const previous = snapshotResult();

  const reqId = ++_state.requestId;
  _state.inFlight = true;
  _state.scanLocked = true;

  clearMessage();
  hideResult();
  setLoading(true, `Looking up barcode ${barcode}…`, isManualValid);
  showVerdictSkeleton();
  const scanStatus = document.getElementById("scanStatus");
  if (scanStatus) scanStatus.textContent = `Looking up ${barcode}…`;
  startFailsafe(reqId);

  const tStart = Date.now();

  try {
    const url = new URL(`${getApiBase()}${ENDPOINTS.verdict}`);
    url.searchParams.set("barcode", barcode);
    url.searchParams.set("profile", profile);
    // Optional symbology hint: lets the backend tell a genuine EAN-8 from a
    // compressed UPC-E. A backend that does not know the parameter ignores it.
    if (symbology && symbology !== "unknown") {
      url.searchParams.set("symbology", symbology);
    }

    let resp;
    try {
      const hdrs = { "X-Client-Id": getClientId() };
      // Fresh token every time: Firebase ID tokens expire after ~1h, and a
      // stale cached one silently turned signed-in users anonymous.
      const tok = await Auth.getFreshAccessToken();
      if (tok) hdrs["Authorization"] = `Bearer ${tok}`;
      resp = await fetchWithTimeout(url.toString(), {
        method: "GET",
        headers: hdrs,
      }, REQUEST_TIMEOUT_MS);
    } catch (err) {
      if (reqId !== _state.requestId) return;
      if (savedUsable) {
        showSavedEntry(savedEntry, "offline");
        return;
      }
      renderError(err?.name === "AbortError" ? MESSAGES.timeout : MESSAGES.network);
      if (scanStatus) scanStatus.textContent = err?.name === "AbortError" ? "Request timed out." : "Network error.";
      reportClientEvent("api_error", {
        error_code: "network",
        error_msg: err?.message || "network",
        response_ms: Date.now() - tStart,
      });
      return;
    }

    if (reqId !== _state.requestId) return;
    const data = await resp.json().catch(() => ({}));
    if (reqId !== _state.requestId) return;

    if (resp.status === 401) {
      if (data.error === "AUTH_REQUIRED" && !Auth.isSignedIn()) {
        setFreeScanCount(FREE_SCAN_LIMIT);
        if (savedUsable) {
          showSavedEntry(savedEntry, "limit");
          updateFreeScanHint();
          return;
        }
        renderFreeLimitReached({
          message: typeof data.message === "string" ? data.message : "",
          sharedBarcode: shared ? barcode : "",
          previous,
        });
        return;
      }
      // An expired session. The sheet is not opened for them: the notice
      // carries a Sign in button, and that tap is what loads sign-in.
      clearSkeletonAndResult();
      presentOutcome();
      const box = document.createElement("div");
      box.className = "limit-notice limit-notice--expired";
      const p = document.createElement("p");
      p.textContent = "Your sign-in has expired. Please sign in again.";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-primary btn-sm limit-signin-btn";
      btn.textContent = "Sign in";
      btn.addEventListener("click", () => _openAuthModalFn?.("Please sign in again to keep scanning"));
      box.append(p, btn);
      showMessage({ variant: "warn", domContent: box });
      return;
    }

    if (resp.ok) {
      // The answer must be for the mode that was asked for.
      if (isProfileId(data.profile) && data.profile !== profile) {
        renderError(MESSAGES.genericError);
        reportClientEvent("api_error", {
          error_code: "profile_mismatch",
          error_msg: `asked ${profile}, got ${data.profile}`,
          response_ms: Date.now() - tStart,
        });
        return;
      }

      const ck = `${barcode}:${profile}`;
      _verdictCache.set(ck, { ...data, _cachedAt: Date.now() });
      if (_verdictCache.size > 50) {
        const oldest = _verdictCache.keys().next().value;
        _verdictCache.delete(oldest);
      }

      // The mode was changed while this was loading. The answer is correct
      // for `profile` and is kept in the cache under that mode, but it is not
      // what the person is now asking, so it is not shown: check again in the
      // mode they chose. Same product, so it costs nothing.
      if (!pinned && getActiveProfile() !== profile) {
        countFreeScan(readServerScansRemaining(resp, data), { exempt, quiet: true });
        clearFailsafe();
        _state.inFlight = false;
        _state.scanLocked = false;
        return fetchVerdict(rawBarcode, symbologyHint, { ...opts, exempt: true, compare: null });
      }

      renderResult(data, { ...view, barcode, source: "live" });
      // A real server lookup: the only thing that costs a free scan.
      countFreeScan(readServerScansRemaining(resp, data), { exempt });
      if (scanStatus) scanStatus.textContent = `Scan complete: ${barcode}`;
      return;
    }

    if (resp.status === 404 && data.error === "NOT_FOUND") {
      if (typeof onNotFound === "function") {
        clearSkeletonAndResult();
        clearFailsafe();
        onNotFound(barcode);
        return;
      }
      renderNotFound(barcode);
      if (scanStatus) scanStatus.textContent = `Barcode ${barcode} not found in dataset.`;
      return;
    }

    if (resp.status === 429 && data.error === "RATE_LIMIT") {
      renderRateLimit(data);
      if (scanStatus) scanStatus.textContent = "Daily lookup limit reached.";
      return;
    }

    // The API's own plain-English message for barcode typos ("That number
    // doesn't look like a complete barcode...") beats a generic error.
    const typo = resp.status === 400
      && (data.error === "INVALID_CHECK_DIGIT" || data.error === "INVALID_BARCODE")
      && typeof data.message === "string" && data.message;
    renderError(typo ? data.message
      : resp.status >= 500 ? SERVER_ERROR_MSG
      : resp.status === 429 ? BUSY_ERROR_MSG
      : REQUEST_ERROR_MSG);
    if (scanStatus) scanStatus.textContent = "Lookup failed.";
    reportClientEvent("api_error", {
      error_code: String(resp?.status || "network"),
      error_msg: data?.error || data?.message || "",
      response_ms: Date.now() - tStart,
    });

  } catch {
    if (reqId !== _state.requestId) return;
    renderError(MESSAGES.genericError);
  } finally {
    if (reqId === _state.requestId) {
      _state.inFlight = false;
      _state.scanLocked = false;
      clearFailsafe();
      setLoading(false, "Looking up product…", isManualValid);
      updateManualState();
    }
  }
}

// ── Bind share button ───────────────────────────────────────────────────────

export function bindShareEvent() {
  document.getElementById("shareBtn")?.addEventListener("click", () => { handleShare(); });
}

// ── Export free scan utilities ───────────────────────────────────────────────

export { FREE_SCAN_KEY, FREE_SCAN_LIMIT };
