/**
 * config.js — Re-exports shared configuration constants for the ES module tree.
 *
 * All modules should import config values from here (or directly from
 * config/shared-config.js). This file also defines web-only constants
 * such as SVG status icons.
 */

export {
  API_BASE_PROD,
  API_BASE_DEV,
  REQUEST_TIMEOUT_MS,
  VERDICT_FAILSAFE_MS,
  ENDPOINTS,
  PROFILE_DEFAULT,
  PROFILE_KEY,
  HISTORY_KEY,
  HISTORY_MAX,
  STATUS_META as STATUS_META_BASE,
  INGREDIENT_GROUP_META,
  REASON_LABELS,
  MESSAGES,
} from "../config/shared-config.js";

// ── Web-only: SVG icons merged into STATUS_META ──────────────────────────────
// Labels, descriptions, and ariaPrefix come from shared/verdicts.json via shared-config.js.
// Icons are SVG strings and are web-specific — kept here, not in shared config.

import {
  STATUS_META as _STATUS_META_BASE,
  PROFILES as _PROFILES_BASE,
} from "../config/shared-config.js";

const STATUS_ICONS = {
  GREEN:   `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`,
  YELLOW:  `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
  ORANGE:  `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
  RED:     `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>`,
  // A magnifying glass reads as "we looked and found nothing" — that is the
  // NOT FOUND story, and the not-found panel still uses it. A real UNKNOWN
  // verdict is a different claim: the product IS known, the evidence is not
  // good enough to rule either way. It gets its own mark.
  // The dashed ring says "the answer is open", the centred dash says "nothing
  // recorded". Deliberately NOT the ORANGE question-mark (that means "we read
  // the ingredients and some are ambiguous") and NOT the magnifier (that is the
  // not-found panel's mark, "we searched and this product is not in the set").
  UNKNOWN: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.25" stroke-dasharray="3.2 3.4"/><line x1="8.5" y1="12" x2="15.5" y2="12"/></svg>`,
};

// ── Web wording that differs from the generated shared config ───────────────
// config/shared-config.js is generated from compliance_core/shared and must
// not be hand-edited. Until the shared JSON carries the same words (and the
// iOS app with it), the web sets them here:
//
//   RED is a verdict about the product, parallel to "Jain-friendly /
//   Jain-restricted / Uncertain". "Animal-derived ingredient" named a cause,
//   not an answer, and was the weakest label on the worst verdict.
const STATUS_WORDING = {
  RED: { label: "Not Jain-friendly", ariaPrefix: "Not Jain-friendly:" },
};

export const STATUS_META = Object.fromEntries(
  Object.entries(_STATUS_META_BASE).map(([k, v]) => [
    k, { ...v, ...(STATUS_WORDING[k] || {}), icon: STATUS_ICONS[k] },
  ])
);

// One line per mode, matching what the engine applies (profile tag actions in
// compliance_core/data/jaini_ingredient_ontology_v1.json): Temple adds fungi,
// fermentation and alcohol; Paryushan and Greens+ both add leafy greens, green
// vegetables and sprouts on top of Temple, and apply the same checks as each
// other. The generated descriptions said fungi arrived with Paryushan.
const MODE_DESC = {
  everyday_jain: "Avoids meat, fish, eggs, onion, garlic, root vegetables and honey",
  temple_mode: "Everyday rules, plus yeast, mushrooms, fermented foods and alcohol",
  paryushan_mode: "Temple rules, plus leafy greens, green vegetables and sprouts",
  greens_sensitive_mode: "The same checks as Paryushan, for other days of the year",
};

export const PROFILES = _PROFILES_BASE.map(p => ({ ...p, desc: MODE_DESC[p.id] || p.desc }));

// ── Endpoints missing from the generated shared config ───────────────────────
// config/shared-config.js is AUTO-GENERATED from shared/*.json and must not be
// hand-edited, but the web surface calls two live endpoints it does not list.
// The mobile app hardcodes these paths for the same reason.
export const WEB_ENDPOINTS = {
  report_classification: "/v1/report-classification",
  account: "/v1/account",
};

// ── Demo barcodes ────────────────────────────────────────────────────────────
// Always available (under Recent scans once there are any) so a new user has
// something to tap. Kept byte-identical to JainiApp/src/screens/ScanScreen.tsx
// DEMO_BARCODES and to _DEMO_BARCODES in the backend, which is what makes them
// free: a barcode added here alone would cost a scan.
export const DEMO_BARCODES = [
  { barcode: "0049000006346", label: "Coca-Cola" },
  { barcode: "0012000171079", label: "Starbucks Cold Brew" },
  { barcode: "5000159459228", label: "Twix" },
  { barcode: "7622201747107", label: "Oreo" },
  { barcode: "8901058001181", label: "Maggi" },
];
