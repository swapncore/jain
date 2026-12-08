/**
 * verdict.js — Verdict fetching, result card rendering, ingredient display,
 * and reason chips rendering.
 */

import { show, hide, toggle, setLoading, clearMessage, showMessage, showFreeScanBanner } from "./ui.js";
import { fetchWithTimeout, getApiBase, getClientId, reportClientEvent, REQUEST_TIMEOUT_MS, ENDPOINTS } from "./api.js";
import { getActiveProfile, PROFILES } from "./profile.js";
import { STATUS_META, INGREDIENT_GROUP_META, REASON_LABELS, MESSAGES, VERDICT_FAILSAFE_MS } from "./config.js";
import { normalizeBarcode, pickLookupBarcode, isValidBarcode as isValidBarcodeUtil } from "../barcode.js";
// Anonymous free-scan accounting — DOM-free policy module, unit-tested.
import {
  FREE_SCAN_KEY, FREE_SCAN_LIMIT,
  isFreeScanExhausted, readServerScansRemaining, recordServerLookup,
  setFreeScanCount, getFreeScanCount, freeScansRemaining,
} from "./freescan.js";
import {
  getConfidenceMeta, verdictCaveat, hasIngredientEvidence, UNKNOWN_CAUSES,
} from "./confidence.js";
import { describeManualBarcode } from "./manualhelp.js";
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

export function initVerdict({ state, openAuthModal, renderHistory, onNeedConsent }) {
  _state = state;
  _openAuthModalFn = openAuthModal;
  _renderHistoryFn = renderHistory;
  _onNeedConsentFn = onNeedConsent || null;
}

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

async function handleShare(barcode, status, productName, brand, reasons, explain) {
  return _handleShare(barcode, status, productName, brand, reasons, {
    statusMeta: STATUS_META,
    profileId: getActiveProfile(),
    onToast: showShareToast,
    explain: explain || "",
  });
}

// ── Manual input validation ─────────────────────────────────────────────────

export function isManualValid() {
  const input = document.getElementById("manualBarcode");
  return isValidBarcodeUtil(input?.value);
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
  const { text, isError } = describeManualBarcode(raw, result, valid);

  manualHelp.textContent = text;
  manualHelp.classList.toggle("field-help-error", isError);
  manualHelp.classList.toggle("field-help-ok", valid);
  manualInput.setAttribute("aria-invalid", isError ? "true" : "false");
  if (checkBtn) checkBtn.disabled = !valid || _state.inFlight;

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
  const productDetails = document.getElementById("productDetails");
  const ingredientSection = document.getElementById("ingredientSection");
  const notFoundState = document.getElementById("notFoundState");
  const reasonChips = document.getElementById("reasonChips");
  const shareBtn = document.getElementById("shareBtn");

  show(resultSection);
  verdictCard.className = "verdict verdict-skeleton-wrap";
  verdictCard.innerHTML = `
    <div class="verdict-skeleton">
      <div class="skeleton skeleton-verdict-badge"></div>
      <div class="skeleton skeleton-verdict-explain"></div>
      <div class="skeleton-verdict-meta">
        <span class="skeleton skeleton-verdict-chip"></span>
        <span class="skeleton skeleton-verdict-chip"></span>
      </div>
      <div class="skeleton skeleton-product-name"></div>
      <div class="skeleton skeleton-product-brand"></div>
    </div>
  `;
  hide(productDetails);
  hide(ingredientSection);
  hide(notFoundState);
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
  verdictCard.innerHTML = "";

  const badge = document.createElement("div");
  badge.className = "verdict-badge";
  badge.id = "verdictBadge";
  const icon = document.createElement("span");
  icon.id = "verdictIcon";
  icon.className = "verdict-icon";
  icon.setAttribute("aria-hidden", "true");
  const label = document.createElement("span");
  label.id = "statusLabel";
  label.className = "verdict-label";
  badge.appendChild(icon);
  badge.appendChild(label);

  const explain = document.createElement("p");
  explain.id = "explainText";
  explain.className = "verdict-explain";

  const metaRow = document.createElement("div");
  metaRow.className = "verdict-meta-row";
  const conf = document.createElement("span");
  conf.id = "confidenceText";
  conf.className = "confidence-chip";
  const modeChip = document.createElement("span");
  modeChip.id = "modeChip";
  modeChip.className = "mode-result-chip";
  modeChip.title = "Strictness mode used for this scan";
  metaRow.appendChild(conf);
  metaRow.appendChild(modeChip);

  verdictCard.appendChild(badge);
  verdictCard.appendChild(explain);
  verdictCard.appendChild(metaRow);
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
 * Render the confidence chip as an evidence-strength meter plus a label.
 *
 * The meter carries the level; the chip stays visually neutral. Colouring this
 * chip red/amber/green would put a second traffic light next to the verdict's
 * own, and a green "Jain-friendly" card wearing a red chip reads as a
 * contradiction instead of as "friendly, thinly evidenced".
 */
function renderConfidenceChip(el, rawConfidence) {
  if (!el) return;
  el.replaceChildren();
  const meta = getConfidenceMeta(rawConfidence);
  if (!meta) {
    // Nothing stated by the server. Say nothing rather than invent a level.
    el.className = "confidence-chip";
    el.removeAttribute("title");
    return;
  }

  el.className = `confidence-chip confidence-chip--${meta.key.toLowerCase()}`;
  el.title = meta.detail;

  const meter = document.createElement("span");
  meter.className = "confidence-meter";
  meter.setAttribute("aria-hidden", "true");
  for (let i = 1; i <= 3; i++) {
    const bar = document.createElement("span");
    bar.className = i <= meta.level ? "confidence-bar confidence-bar--on" : "confidence-bar";
    meter.appendChild(bar);
  }

  const label = document.createElement("span");
  label.className = "confidence-chip-label";
  label.textContent = meta.label;

  // Screen readers get the explanation, not just the level name.
  const sr = document.createElement("span");
  sr.className = "sr-only";
  sr.textContent = `: ${meta.detail}`;

  el.append(meter, label, sr);
}

/**
 * Show or clear the evidence caveat under the verdict badge.
 * Returns the element it created, if any.
 */
function renderVerdictCaveat(verdictCard, status, data) {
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
  verdictCard.appendChild(box);
  return box;
}

/**
 * The UNKNOWN panel: a first-class, explained outcome.
 *
 * UNKNOWN is not an error and not a near-miss of a verdict — it is the honest
 * answer when the evidence will not support one. It therefore gets the same
 * structural weight as any other result: what it means, why it happened, and
 * what the user can do next.
 */
function renderUnknownGuidance(show_) {
  const panel = document.getElementById("unknownGuidance");
  if (!panel) return;
  if (!show_) { hide(panel); return; }

  const list = document.getElementById("unknownCauses");
  if (list && !list.childElementCount) {
    UNKNOWN_CAUSES.forEach(cause => {
      const li = document.createElement("li");
      li.textContent = cause;
      list.appendChild(li);
    });
  }
  show(panel);
}

// ── Result rendering ────────────────────────────────────────────────────────

function renderIngredientRows(categories) {
  const ingredientRows = document.getElementById("ingredientRows");
  ingredientRows.innerHTML = "";
  const order = ["RED", "ORANGE", "YELLOW", "GREEN"];

  order.forEach(level => {
    const rawItems = Array.isArray(categories?.[level]) ? categories[level] : [];
    const meta = INGREDIENT_GROUP_META[level];

    const seenClean = new Set();
    // Strip stray split artifacts (whitespace, commas, semicolons) but KEEP
    // parentheses — the API returns balanced parens like "colour (caramel e150d)".
    const items = rawItems.filter(n => n != null).map(n => String(n).replace(/^[\s,;]+|[\s,;]+$/g, "").trim()).filter(n => {
      if (!n || seenClean.has(n)) return false;
      seenClean.add(n);
      return true;
    });

    const group = document.createElement("div");
    group.className = "ingredient-group";
    group.setAttribute("role", "listitem");

    const header = document.createElement("div");
    header.className = "ingredient-group-header";

    const badge = document.createElement("span");
    badge.className = `ingredient-group-badge badge-${level}`;
    badge.textContent = meta.label;
    badge.setAttribute("aria-label", `${meta.label}: ${items.length} ingredient${items.length === 1 ? "" : "s"}`);

    const count = document.createElement("span");
    count.className = "ingredient-group-count";
    count.textContent = items.length > 0 ? `${items.length} found` : "None";

    header.appendChild(badge);
    header.appendChild(count);
    group.appendChild(header);

    if (items.length > 0) {
      const itemsEl = document.createElement("div");
      itemsEl.className = "ingredient-items";
      items.forEach(name => {
        const row = document.createElement("div");
        row.className = "ingredient-item";
        const nameEl = document.createElement("span");
        nameEl.className = "ingredient-name";
        nameEl.textContent = sanitizeText(name);
        const reasonEl = document.createElement("span");
        reasonEl.className = "ingredient-reason";
        reasonEl.textContent = meta.reason;
        row.appendChild(nameEl);
        row.appendChild(reasonEl);
        itemsEl.appendChild(row);
      });
      group.appendChild(itemsEl);
    }

    ingredientRows.appendChild(group);
  });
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
  const barcodeInfo = document.getElementById("barcodeInfo");

  hide(resultSection);
  hide(notFoundState);
  hide(ingredientSection);
  hide(productDetails);
  hide(shareBtn);
  hide(dataSourceBadge);
  hide(document.getElementById("unknownGuidance"));
  hide(document.getElementById("ingredientEmpty"));
  document.getElementById("verdictCard")
    ?.querySelectorAll(".verdict-caveat, .verdict-next-step")
    .forEach(el => el.remove());
  if (dataSourceBadge) dataSourceBadge.textContent = "";
  if (barcodeInfo) barcodeInfo.textContent = "";
  hideCommunitySection();
  hideAlternatives();
  Favorites.hideButton();
  Monetization.hide();
  reasonChips.replaceChildren();
  savedNote.textContent = "";
  _state.currentBarcode = "";
  _state.displayedSource = "";
  _state.displayedProfile = "";
  _state.displayedData = null;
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
    el.textContent = "No free scans left today. Sign in to keep scanning, or come back tomorrow.";
  } else {
    el.textContent = `${left} free scan${left === 1 ? "" : "s"} left today.`;
  }
  show(el);
}

/**
 * The daily limit was hit. Stop the camera FIRST: it used to keep decoding
 * and re-open the sign-in sheet every ~1.2s. Then clear the previous
 * product's verdict so it can't be mistaken for the new scan, and leave a
 * plain inline explanation with a Sign in button in the scan card.
 */
export function renderFreeLimitReached({ openAuth = true } = {}) {
  stopScanning(_state);
  clearFailsafe();
  _state.scanLocked = false;
  _state.inFlight = false;
  clearSkeletonAndResult();
  clearMessage();
  setLoading(false, "Looking up product…", isManualValid);
  hide(document.getElementById("cameraArea"));
  hide(document.getElementById("newScanBtn"));
  show(document.getElementById("scanTriggerArea"));

  const box = document.createElement("div");
  box.className = "limit-notice";
  const p = document.createElement("p");
  p.textContent = `You've used today's ${FREE_SCAN_LIMIT} free scans. Sign in to keep scanning, or come back tomorrow.`;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn-primary btn-sm limit-signin-btn";
  btn.textContent = "Sign in";
  btn.addEventListener("click", () => _openAuthModalFn?.("Sign in to keep scanning"));
  box.append(p, btn);
  showMessage({ variant: "warn", domContent: box });

  const scanStatus = document.getElementById("scanStatus");
  if (scanStatus) scanStatus.textContent = "Today's free scans are used up.";
  updateFreeScanHint();
  updateManualState();
  announce(`You've used today's ${FREE_SCAN_LIMIT} free scans. Sign in to keep scanning, or come back tomorrow.`);
  if (openAuth) _openAuthModalFn?.("Sign in to keep scanning");
}

// Count one scan against the anonymous free-scan allowance.
//
// Called ONLY after a real server lookup returned a verdict. Cached renders
// (session cache, Recent-scans clicks, community submissions), not-found,
// network errors and rate-limits must never burn a free scan. Exempt lookups
// (demo examples, mode re-checks, Recent-scans refreshes) never count locally;
// if the server sends its own number we still mirror it, since the server is
// the source of truth.
export function countFreeScan(serverRemaining = null, { exempt = false } = {}) {
  if (Auth.isSignedIn()) return;
  if (exempt && serverRemaining == null) { updateFreeScanHint(); return; }
  const remaining = recordServerLookup(serverRemaining);
  if (!exempt && remaining < FREE_SCAN_LIMIT) {
    showFreeScanBanner(remaining, _openAuthModalFn);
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

/**
 * ORANGE means "we read the ingredients and some have an unclear source". Tell
 * the reader WHICH ones and what to do, instead of leaving them at a shrug.
 */
function renderNextStep(verdictCard, status, data) {
  verdictCard.querySelector(".verdict-next-step")?.remove();
  if (status !== "ORANGE") return;

  const raw = Array.isArray(data?.ingredient_categories?.ORANGE) ? data.ingredient_categories.ORANGE : [];
  const names = [...new Set(
    raw.map(n => sanitizeText(String(n ?? "")).replace(/^[\s,;]+|[\s,;]+$/g, "").trim()).filter(Boolean)
  )];

  const box = document.createElement("div");
  box.className = "verdict-next-step";
  box.setAttribute("role", "note");

  const title = document.createElement("p");
  title.className = "verdict-next-step-title";
  title.textContent = "What to do next";
  box.appendChild(title);

  const what = document.createElement("p");
  if (names.length) {
    const shown = names.slice(0, 4);
    const more = names.length - shown.length;
    const list = shown.join(", ") + (more > 0 ? ` and ${more} more` : "");
    what.textContent = `Not clear if plant or animal: ${list}. The pack doesn't say where ${names.length === 1 ? "it comes" : "these come"} from.`;
  } else {
    what.textContent = "Some ingredients could come from plants or animals, and the pack doesn't say which.";
  }
  box.appendChild(what);

  const todo = document.createElement("p");
  todo.textContent = "To be sure, look for a vegetarian, vegan or Jain mark on the pack, or ask the maker.";
  box.appendChild(todo);

  verdictCard.appendChild(box);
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
  const profileId = opts.profile || getActiveProfile();
  const status = STATUS_META[data.status] ? data.status : "UNKNOWN";
  const meta = STATUS_META[status];
  const barcode = String(data.barcode || opts.barcode || "");
  _state.currentBarcode = barcode;
  _state.displayedSource = source;
  _state.displayedProfile = profileId;
  _state.displayedData = data;

  // Haptic feedback
  if (navigator.vibrate) {
    const haptics = { GREEN: [30], YELLOW: [30, 50, 30], ORANGE: [30, 50, 30], RED: [80] };
    const pattern = haptics[status];
    if (pattern) try { navigator.vibrate(pattern); } catch {}
  }

  const resultSection = document.getElementById("resultSection");
  const verdictIcon = document.getElementById("verdictIcon");
  const statusLabel = document.getElementById("statusLabel");
  const explainText = document.getElementById("explainText");
  const confidenceText = document.getElementById("confidenceText");
  const modeChip = document.getElementById("modeChip");
  const productDetails = document.getElementById("productDetails");
  const productNameText = document.getElementById("productNameText");
  const brandText = document.getElementById("brandText");
  const barcodeInfo = document.getElementById("barcodeInfo");
  const reasonChips = document.getElementById("reasonChips");
  const savedNote = document.getElementById("savedNote");
  const shareBtn = document.getElementById("shareBtn");
  const ingredientSection = document.getElementById("ingredientSection");
  const ingredientsText = document.getElementById("ingredientsText");

  show(resultSection);
  scrollVerdictIntoView();
  verdictCard.className = `verdict verdict-${status}`;
  verdictCard.removeAttribute("aria-label");
  verdictIcon.innerHTML = meta.icon;
  statusLabel.textContent = meta.label;
  explainText.textContent = sanitizeText(data.explain) || "No explanation available.";

  // Confidence: evidence quality, shown in its own visual language so it never
  // competes with the verdict's colour. GREEN is no longer always HIGH.
  renderConfidenceChip(confidenceText, data.confidence);

  const hasEvidence = hasIngredientEvidence(data);
  verdictCard.querySelector(".confidence-warning-banner")?.remove();
  verdictCard.querySelectorAll(".verdict-caveat").forEach(el => el.remove());

  if (source === "saved") {
    // A Recent-scans entry shown because we could not check again (offline
    // or out of free scans). Say so, with its date. Older saved entries hold
    // no ingredient list: that is NOT "this product has no ingredient data",
    // so the no-evidence caveat must not fire for them.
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
    verdictCard.appendChild(box);
    if (hasEvidence) renderVerdictCaveat(verdictCard, status, data);
  } else {
    // Evidence caveat (thin data / low or medium confidence).
    renderVerdictCaveat(verdictCard, status, data);
  }

  renderNextStep(verdictCard, status, data);

  // UNKNOWN gets a dedicated explanation panel, not an error message.
  renderUnknownGuidance(status === "UNKNOWN");

  // Mode chip: the mode this verdict was actually computed for.
  if (modeChip) {
    const label = profileLabel(profileId);
    modeChip.textContent = label ? `${label} mode` : "";
  }

  // Product metadata
  if (data.product_name || data.brand || barcode) {
    show(productDetails);
    productNameText.textContent = sanitizeText(data.product_name) || "Product name unknown";
    brandText.textContent = data.brand ? `Brand: ${sanitizeText(data.brand)}` : "";
    barcodeInfo.textContent = barcode ? `Barcode ${barcode}` : "";
  }

  // Reason chips
  const reasons = Array.isArray(data.reasons) ? data.reasons : [];
  reasonChips.replaceChildren();
  reasons.filter(r => r != null).forEach(r => {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.setAttribute("role", "listitem");
    chip.textContent = REASON_LABELS[r] || String(r).replace(/_/g, " ").toLowerCase()
      .replace(/\b\w/g, c => c.toUpperCase());
    chip.setAttribute("title", r);
    reasonChips.appendChild(chip);
  });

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
  showCommunitySection(_state.currentBarcode, data.community || null, status);

  // Alternatives: a SINGLE surface. Fires only on a RED/ORANGE/YELLOW reject;
  // on GREEN/UNKNOWN it renders nothing. Not for an offline saved result.
  if (source !== "saved") {
    fetchAndRenderAlternatives(
      _state.currentBarcode, data.status, _state.requestId,
      () => _state.requestId
    );
  }
  Monetization.hide();

  // Favorites
  Favorites.onResultDisplayed(_state.currentBarcode);

  // History push. A saved entry being re-shown is not a new scan: pushing it
  // would stamp it "just now" and lose what we stored.
  if (source !== "saved" && _state.currentBarcode) {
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
        // Kept so an offline replay can show the real breakdown instead of a
        // false "no ingredient data" warning.
        ingredient_categories: data.ingredient_categories || null,
        ingredients_text: String(data.ingredients_text ?? "").slice(0, 4000),
      },
    }, _renderHistoryFn);
  }

  // Saved banner
  savedNote.textContent = data.saved ? "✓ Saved for future scans" : "";

  // Share button
  if (shareBtn && _state.currentBarcode) {
    shareBtn.dataset.barcode = _state.currentBarcode;
    shareBtn.dataset.status = status;
    shareBtn.dataset.name = data.product_name || "";
    shareBtn.dataset.brand = data.brand || "";
    shareBtn.dataset.reasons = JSON.stringify(data.reasons || []);
    shareBtn.dataset.explain = data.explain || "";
    show(shareBtn);
  }

  // Ingredients.
  //
  // With no evidence at all, the four-row breakdown renders as
  // "Animal-derived: None / Uncertain: None / ..." which looks exactly like a
  // completed check that found nothing wrong. Nothing was checked. Say so.
  const ingredientRaw = document.getElementById("ingredientRawDetails");
  const ingredientRowsEl = document.getElementById("ingredientRows");
  const ingredientEmpty = document.getElementById("ingredientEmpty");

  if (source === "saved" && !hasEvidence) {
    // We simply didn't keep the list for this older saved entry.
    hide(ingredientSection);
  } else if (hasEvidence) {
    show(ingredientSection);
    ingredientsText.textContent = sanitizeText(data.ingredients_text) || "Ingredient text not available.";
    toggle(ingredientRaw, String(data.ingredients_text ?? "").trim() !== "");
    show(ingredientRowsEl);
    hide(ingredientEmpty);
    renderIngredientRows(data.ingredient_categories);
  } else {
    show(ingredientSection);
    ingredientsText.textContent = "";
    hide(ingredientRaw);
    hide(ingredientRowsEl);
    if (ingredientRowsEl) ingredientRowsEl.replaceChildren();
    show(ingredientEmpty);
  }

  presentOutcome();
  // NOTE: free scans are NOT counted here. Rendering is also how cached
  // history entries and community submissions reach the screen; only a real
  // server lookup in fetchVerdict() counts (see countFreeScan).

  const conf = getConfidenceMeta(data.confidence);
  announce([
    `Result: ${meta.label}.`,
    data.product_name ? `${sanitizeText(data.product_name)}.` : "",
    conf ? `${conf.label}.` : "",
    source === "saved" ? "Saved result, may be out of date." : "",
  ].filter(Boolean).join(" "));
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
  const productDetails = document.getElementById("productDetails");
  const productNameText = document.getElementById("productNameText");
  const brandText = document.getElementById("brandText");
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

  // Nothing is known about the product, so the (empty) product-detail block is
  // left hidden rather than shown as three blank lines.
  hide(productDetails);
  productNameText.textContent = "";
  brandText.textContent = "";
  const modeChipEl = document.getElementById("modeChip");
  if (modeChipEl) modeChipEl.textContent = "";
  renderConfidenceChip(document.getElementById("confidenceText"), null);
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
  a.href = "mailto:hello@swapncore.com";
  a.textContent = "hello@swapncore.com";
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
 * @param {string} rawBarcode
 * @param {string|null} symbologyHint
 * @param {object} [opts]
 * @param {boolean} [opts.exempt]   demo example / mode re-check / Recent-scans
 *        refresh: never blocked by, or counted against, the LOCAL free-scan
 *        mirror (the backend exempts these too and stays the source of truth).
 * @param {object} [opts.savedEntry] Recent-scans entry to fall back to when we
 *        can't check live (offline / out of free scans), shown labelled.
 * @param {Function} [opts.onNotFound] handle a 404 instead of the not-found panel.
 */
export async function fetchVerdict(rawBarcode, symbologyHint = null, opts = {}) {
  opts = opts || {};
  const { exempt = false, savedEntry = null, onNotFound = null } = opts;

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

  const savedUsable = !!(savedEntry?.verdictData && savedEntry.profile === getActiveProfile());

  // Instant re-scan: check session cache (costs nothing, so before the gate).
  const cacheKey = `${barcode}:${getActiveProfile()}`;
  const cached = _verdictCache.get(cacheKey);
  if (cached && (Date.now() - cached._cachedAt) < 86400000) {
    _verdictCache.delete(cacheKey);
    _verdictCache.set(cacheKey, { ...cached, _cachedAt: Date.now() });
    _state.scanLocked = true;
    clearMessage();
    displayVerdictData(cached, barcode, { source: "cache" });
    return;
  }

  // Offline: the saved Recent-scans entry is the best answer we have.
  if (savedUsable && typeof navigator !== "undefined" && navigator.onLine === false) {
    _state.scanLocked = true;
    clearMessage();
    showSavedEntry(savedEntry, "offline");
    return;
  }

  if (!exempt && isFreeScanBlocked()) {
    renderFreeLimitReached();
    return;
  }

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
    url.searchParams.set("profile", getActiveProfile());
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
        renderFreeLimitReached();
        return;
      }
      clearSkeletonAndResult();
      presentOutcome();
      showMessage({ variant: "warn", message: "Your sign-in has expired. Please sign in again." });
      _openAuthModalFn?.("Please sign in again to keep scanning");
      return;
    }

    if (resp.ok) {
      const ck = `${barcode}:${getActiveProfile()}`;
      _verdictCache.set(ck, { ...data, _cachedAt: Date.now() });
      if (_verdictCache.size > 50) {
        const oldest = _verdictCache.keys().next().value;
        _verdictCache.delete(oldest);
      }
      renderResult(data, { barcode, source: "live" });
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

    renderError(resp.status >= 500 ? SERVER_ERROR_MSG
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
  const shareBtn = document.getElementById("shareBtn");
  shareBtn?.addEventListener("click", () => {
    const { barcode, status, name, brand, reasons, explain } = shareBtn.dataset;
    if (barcode) handleShare(barcode, status, name, brand, JSON.parse(reasons || "[]"), explain);
  });
}

// ── Export free scan utilities ───────────────────────────────────────────────

export { FREE_SCAN_KEY, FREE_SCAN_LIMIT };
