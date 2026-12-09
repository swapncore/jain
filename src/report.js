/**
 * report.js — Detailed misclassification report (POST /v1/report-classification).
 *
 * The "Looks right / Something's wrong" vote in community.js is a signal; this is the
 * evidence channel — free-text description of what is wrong, plus the corrected
 * ingredient text and an optional email for follow-up. Ports the mobile
 * ReportModal (JainiApp/src/components/ReportModal.tsx) field-for-field.
 *
 * Anonymous: identified only by X-Client-Id, no Authorization header.
 */

import { show, hide, openModal, closeModal, showFormMsg, clearFormMsg } from "./ui.js";
import { fetchWithTimeout, getApiBase, getClientId, reportClientEvent, REQUEST_TIMEOUT_MS } from "./api.js";
import { getActiveProfile } from "./profile.js";
import { WEB_ENDPOINTS } from "./config.js";
import { profileLabelFor } from "./verdictcopy.js";

let _inFlight = false;
// Set per opening: what to do once a report has actually been sent, and the
// mode the reported verdict was checked in.
let _onSubmitted = null;
let _reportProfile = "";

function els() {
  return {
    modal:     document.getElementById("reportModal"),
    formBody:  document.getElementById("reportFormBody"),
    success:   document.getElementById("reportSuccessBody"),
    barcode:   document.getElementById("reportBarcodeDisplay"),
    whatWrong: document.getElementById("reportWhatWrong"),
    corrected: document.getElementById("reportCorrected"),
    email:     document.getElementById("reportEmail"),
    submitBtn: document.getElementById("reportSubmitBtn"),
    submitLbl: document.getElementById("reportSubmitLabel"),
  };
}

function resetReportModal() {
  const e = els();
  if (e.whatWrong) e.whatWrong.value = "";
  if (e.corrected) e.corrected.value = "";
  if (e.email) e.email.value = "";
  if (e.submitBtn) e.submitBtn.disabled = false;
  if (e.submitLbl) e.submitLbl.textContent = "Submit report";
  show(e.formBody);
  hide(e.success);
  if (e.modal) clearFormMsg(e.modal);
  _inFlight = false;
}

/**
 * Build the POST body. Exported so tests can assert the field names without
 * driving the DOM — the backend rejects anything else (ClassificationReportRequest).
 */
export function buildReportBody({ barcode, profile, whatWrong, corrected, email }) {
  return {
    barcode: String(barcode || ""),
    profile: String(profile || "everyday_jain"),
    what_wrong: String(whatWrong || "").trim(),
    corrected_ingredients: String(corrected || "").trim(),
    reporter_email: String(email || "").trim(),
  };
}

// Detail is optional for the reader; the backend needs a non-empty field.
export const NO_DETAIL_TEXT = "Flagged as incorrect (no details given)";

/**
 * Turn a FastAPI / app error body into readable text. FastAPI validation
 * errors put an ARRAY of {loc, msg} objects in `detail`, which used to render
 * as "[object Object]".
 */
export function errorMessageFrom(data, status) {
  const d = data?.detail;
  if (typeof d === "string" && d.trim()) return d;
  if (Array.isArray(d) && d.length) {
    const msgs = d.map(x => (typeof x === "string" ? x : x?.msg)).filter(m => typeof m === "string" && m.trim());
    if (msgs.length) return `Please check the form: ${msgs.join("; ")}.`;
  }
  if (typeof data?.message === "string" && data.message.trim()) return data.message;
  return status === 429
    ? "Too many reports. Please wait a moment and try again."
    : "Failed to submit report. Please try again.";
}

async function handleSubmit() {
  if (_inFlight) return;
  const e = els();
  const whatWrong = (e.whatWrong?.value || "").trim() || NO_DETAIL_TEXT;

  const body = buildReportBody({
    barcode: e.barcode?.value || "",
    profile: _reportProfile || getActiveProfile(),
    whatWrong,
    corrected: e.corrected?.value,
    email: e.email?.value,
  });

  _inFlight = true;
  if (e.submitBtn) e.submitBtn.disabled = true;
  if (e.submitLbl) e.submitLbl.textContent = "Sending…";
  clearFormMsg(e.modal);

  try {
    const resp = await fetchWithTimeout(
      `${getApiBase()}${WEB_ENDPOINTS.report_classification}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Client-Id": getClientId() },
        body: JSON.stringify(body),
      },
      REQUEST_TIMEOUT_MS,
    );
    const data = await resp.json().catch(() => ({}));

    if (resp.ok) {
      hide(e.formBody);
      show(e.success);
      clearFormMsg(e.modal);
      const done = _onSubmitted;
      _onSubmitted = null;
      if (typeof done === "function") { try { done(); } catch { /* the report itself was sent */ } }
      return;
    }

    showFormMsg(e.modal, errorMessageFrom(data, resp.status), "error");
    reportClientEvent("feedback_failed", {
      barcode: body.barcode,
      error_code: String(resp.status),
      error_msg: data?.error || "",
    });
  } catch (err) {
    showFormMsg(e.modal, "Network error: please check your connection and try again.", "error");
    reportClientEvent("feedback_failed", { barcode: body.barcode, error_msg: err?.message || "network" });
  } finally {
    _inFlight = false;
    if (e.submitBtn) e.submitBtn.disabled = false;
    if (e.submitLbl) e.submitLbl.textContent = "Submit report";
  }
}

/**
 * Open the "Something wrong? Tell us" form for a barcode.
 * @param {string} barcode
 * @param {object} [opts]
 * @param {Function} [opts.onSubmitted] called once after the report is sent.
 * @param {string} [opts.productName] shown above the form so the reader can
 *        see which result they are reporting.
 * @param {string} [opts.profile] mode the reported verdict was checked in.
 */
export function openReportModal(barcode, { onSubmitted = null, productName, profile } = {}) {
  const modal = document.getElementById("reportModal");
  if (!barcode || !modal) return;
  resetReportModal();
  const ctx = typeof _getContext === "function" ? _getContext() : {};
  _onSubmitted = onSubmitted;
  _reportProfile = profile || ctx.profile || "";
  const e = els();
  if (e.barcode) e.barcode.value = barcode;
  const about = document.getElementById("reportAbout");
  if (about) {
    const name = String(productName ?? ctx.productName ?? "").trim();
    const mode = profileLabelFor(_reportProfile || getActiveProfile());
    about.textContent = [name, mode ? `${mode} mode` : ""].filter(Boolean).join(" · ");
    about.classList.toggle("hidden", !about.textContent);
  }
  openModal(modal);
  setTimeout(() => document.getElementById("reportWhatWrong")?.focus(), 80);
}

let _getContext = null;

/**
 * @param {Function} getCurrentBarcode
 * @param {Function} [getContext] returns {productName, profile} of the result on screen
 */
export function bindReportEvents(getCurrentBarcode, getContext) {
  const modal = document.getElementById("reportModal");
  _getContext = getContext || null;

  document.getElementById("reportClassificationBtn")?.addEventListener("click", () => {
    openReportModal(getCurrentBarcode());
  });

  const dismiss = () => { _onSubmitted = null; resetReportModal(); closeModal(modal); };
  document.getElementById("reportCloseBtn")?.addEventListener("click", dismiss);
  document.getElementById("reportCancelBtn")?.addEventListener("click", dismiss);
  document.getElementById("reportSubmitBtn")?.addEventListener("click", handleSubmit);
  modal?.addEventListener("click", (ev) => { if (ev.target === modal) dismiss(); });
}

export { resetReportModal };
