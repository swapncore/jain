/**
 * manualhelp.js — Plain-language helper text for the typed-barcode field.
 *
 * DOM-free so it can be unit-tested. The text is derived from the SAME
 * validity flag that enables the Check button, so the helper and the button
 * can never contradict each other.
 */

/**
 * @param {string} raw        what the user typed (before cleaning)
 * @param {object} result     normalizeBarcode(raw)
 * @param {boolean} valid     isValidBarcode(raw): the Check-button rule
 * @returns {{text: string, isError: boolean}}
 */
export function describeManualBarcode(raw, result, valid) {
  const cleaned = result?.cleaned || "";
  const len = cleaned.length;
  const hadNonNumeric = (raw || "").length > 0 && raw !== cleaned;
  const prefix = hadNonNumeric ? "Spaces and other characters were removed. " : "";

  if (len === 0) {
    return { text: hadNonNumeric ? "Barcodes contain numbers only." : "", isError: hadNonNumeric };
  }

  if (valid) {
    if (result?.checksumValid === false && len !== 8) {
      // Still looked up (the server may hold it), but warn gently.
      return {
        text: `${prefix}${len}-digit barcode. Please double-check the number: it may have a typo.`,
        isError: false,
      };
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
