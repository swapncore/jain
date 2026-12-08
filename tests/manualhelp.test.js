/**
 * manualhelp.test.js — typed-barcode helper text must agree with the Check
 * button (same validator) and use plain language.
 */
import { describe, it, expect } from "vitest";
import { normalizeBarcode, isValidBarcode } from "../barcode.js";
import { describeManualBarcode } from "../src/manualhelp.js";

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

  it("never pairs a tick with an invalid check digit", () => {
    const h = help("0049000006347");
    expect(h.text).not.toMatch(/✓/);
    expect(h.text).toMatch(/double-check/);
    expect(h.isError).toBe(false); // still allowed to look up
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
