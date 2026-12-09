/**
 * manualhelp.js — Plain-language helper text for the typed-barcode field.
 *
 * DOM-free so it can be unit-tested. The text is derived from the SAME
 * validity flag that enables the Check button, so the helper and the button
 * can never contradict each other.
 */

import { validateChecksum, validateEan8Checksum } from "../barcode.js";

/** Shown instead of a lookup when a typed code fails its check digit. */
export const WRONG_CHECK_DIGIT_MSG =
  "That number doesn't look like a complete barcode. Check the digits and try again.";

/**
 * True when a typed EAN-13 / UPC-A / EAN-8 has a check digit that does not
 * match its other digits: almost always a typo or a digit left off, and
 * looking it up can only return the wrong product or a confusing not-found.
 *
 * 8 digits are ambiguous (EAN-8 or compressed UPC-E, with different check
 * rules), so they count as wrong only when NEITHER reading passes. 11-digit
 * legacy codes carry no check digit we can trust and are never flagged here.
 */
export function hasWrongCheckDigit(raw) {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length === 8) {
    return validateEan8Checksum(digits) !== true && validateChecksum(digits) !== true;
  }
  if (digits.length === 12 || digits.length === 13) {
    return validateChecksum(digits) === false;
  }
  return false;
}

/**
 * @param {string} raw        what the user typed (before cleaning)
 * @param {object} result     normalizeBarcode(raw)
 * @param {boolean} valid     isValidBarcode(raw): the Check-button rule
 * @param {object} [opts]
 * @param {boolean} [opts.rejected] this exact code was just submitted and
 *        failed its check digit: keep saying so until the user edits it.
 * @returns {{text: string, isError: boolean}}
 */
export function describeManualBarcode(raw, result, valid, { rejected = false } = {}) {
  const cleaned = result?.cleaned || "";
  const len = cleaned.length;
  const hadNonNumeric = (raw || "").length > 0 && raw !== cleaned;
  const prefix = hadNonNumeric ? "Spaces and other characters were removed. " : "";

  if (len === 0) {
    return { text: hadNonNumeric ? "Barcodes contain numbers only." : "", isError: hadNonNumeric };
  }

  if (valid) {
    if (rejected) return { text: WRONG_CHECK_DIGIT_MSG, isError: true };
    if (hasWrongCheckDigit(cleaned)) {
      // Neutral while typing: a 12-digit prefix of a real 13-digit code
      // usually fails the check too, so an error here would flash at nearly
      // everyone mid-number. The friendly message appears on Check instead.
      return { text: `${prefix}${len} digits.`, isError: false };
    }
    return { text: `${prefix}${len}-digit barcode, looks good.`, isError: false };
  }

  if (len < 8) {
    const need = 8 - len;
    return { text: `${prefix}Enter ${need} more digit${need === 1 ? "" : "s"}. Barcodes have 8, 12 or 13 digits.`, isError: false };
  }
  if (len > 8 && len < 12) {
    const need = 12 - len;
    return { text: `${prefix}Enter ${need} more digit${need === 1 ? "" : "s"}. Barcodes have 8, 12 or 13 digits.`, isError: false };
  }
  if (len > 13) {
    return { text: `${prefix}Too many digits (${len}). Barcodes have 8, 12 or 13 digits.`, isError: true };
  }
  // Right length but rejected (e.g. all zeros).
  return { text: `${prefix}This doesn't look like a real barcode. Please check the number.`, isError: true };
}
