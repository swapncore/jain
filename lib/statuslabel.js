/**
 * statuslabel.js — Short text for a verdict status and a mode, used next to
 * the coloured dots in Recent scans and Saved products so the status is never
 * conveyed by colour alone (WCAG 1.4.1).
 */
import { PROFILES } from "../config/shared-config.js";

export const SHORT_STATUS = {
  GREEN: "Jain-friendly",
  YELLOW: "Restricted",
  ORANGE: "Uncertain",
  RED: "Not Jain-friendly",
  UNKNOWN: "Not enough data",
};

export function shortStatus(status) {
  return SHORT_STATUS[String(status || "").toUpperCase()] || SHORT_STATUS.UNKNOWN;
}

/** "Everyday mode", or "" for an unknown/legacy profile id. */
export function modeLabel(profileId) {
  const p = PROFILES.find(x => x.id === profileId);
  return p ? `${p.label} mode` : "";
}
