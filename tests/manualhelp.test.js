/**
 * manualhelp.test.js — typed-barcode helper text must agree with the Check
 * button (same validator) and use plain language.
 */
import { describe, it, expect } from "vitest";
import { normalizeBarcode, isValidBarcode } from "../barcode.js";
import { describeManualBarcode, hasWrongCheckDigit, WRONG_CHECK_DIGIT_MSG } from "../src/manualhelp.js";

const help = (raw) => describeManualBarcode(raw, normalizeBarcode(raw), isValidBarcode(raw));

describe("describeManualBarcode", () => {
  it("is empty for an empty field", () => {
    expect(help("")).toEqual({ text: "", isError: false });
  });

  it("says a valid 13-digit code looks good, with no jargon", () => {
    const h = help("0049000006346");
    expect(h.text).toBe("13-digit barcode, looks good.");
    expect(h.text).not.toMatch(/EAN|UPC|detected/);
  });

  it("never calls a wrong check digit good, but stays neutral while typing", () => {
    // A 12-digit prefix of a real 13-digit code usually fails the check too,
    // so no error may flash mid-number. The friendly message comes on Check.
    const h = help("0049000006347");
    expect(h.text).not.toMatch(/✓|looks good/);
    expect(h.isError).toBe(false);
    expect(help("004900000634").isError).toBe(false);
  });

  it("shows the friendly message once that exact code was refused on Check", () => {
    const raw = "0049000006347";
    const h = describeManualBarcode(raw, normalizeBarcode(raw), isValidBarcode(raw), { rejected: true });
    expect(h).toEqual({ text: WRONG_CHECK_DIGIT_MSG, isError: true });
    expect(WRONG_CHECK_DIGIT_MSG).toBe(
      "That number doesn't look like a complete barcode. Check the digits and try again."
    );
  });

  it("counts digits still needed", () => {
    expect(help("12345").text).toMatch(/Enter 3 more digits/);
    expect(help("1234567890").text).toMatch(/Enter 2 more digits/);
  });

  it("flags too many digits as an error, matching the disabled button", () => {
    const raw = "12345678901234";
    expect(isValidBarcode(raw)).toBe(false);
    expect(help(raw).isError).toBe(true);
  });

  it("flags an all-zero code", () => {
    expect(help("0000000000000").isError).toBe(true);
  });

  it("text agrees with the Check-button validator for every length", () => {
    for (const raw of ["1", "1234567", "96385074", "049000006346", "0049000006346", "12345678901234"]) {
      const valid = isValidBarcode(raw);
      const h = help(raw);
      if (valid) expect(h.isError).toBe(false);
      if (h.isError) expect(valid).toBe(false);
    }
  });
});

describe("hasWrongCheckDigit", () => {
  it("accepts real EAN-13, UPC-A and EAN-8 codes", () => {
    for (const ok of ["0049000006346", "5000159459228", "7622201747107", "8906010501570",
      "049000006346", "96385074", "40170725", "73513537"]) {
      expect(hasWrongCheckDigit(ok)).toBe(false);
    }
  });

  it("flags a typo in the last digit of EAN-13 and UPC-A", () => {
    expect(hasWrongCheckDigit("0049000006347")).toBe(true);
    expect(hasWrongCheckDigit("5000159459229")).toBe(true);
    expect(hasWrongCheckDigit("049000006347")).toBe(true);
  });

  it("flags 8 digits only when neither the EAN-8 nor the UPC-E reading passes", () => {
    expect(hasWrongCheckDigit("96385075")).toBe(true);
    expect(hasWrongCheckDigit("40170726")).toBe(true);
    // 01234565 is a valid UPC-E (expands to 012345000065).
    expect(hasWrongCheckDigit("01234565")).toBe(false);
  });

  it("ignores spaces and dashes, and leaves other lengths to the length rules", () => {
    expect(hasWrongCheckDigit("0 049000 00634-6")).toBe(false);
    expect(hasWrongCheckDigit("0 049000 00634-7")).toBe(true);
    expect(hasWrongCheckDigit("12345")).toBe(false);
    expect(hasWrongCheckDigit("12345678901")).toBe(false); // 11-digit legacy: no trusted check digit
    expect(hasWrongCheckDigit("")).toBe(false);
  });

  it("never refuses a demo barcode", async () => {
    const { DEMO_BARCODES } = await import("../src/config.js");
    for (const d of DEMO_BARCODES) expect(hasWrongCheckDigit(d.barcode)).toBe(false);
  });
});
