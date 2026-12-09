/**
 * share.test.js — what gets shared says what the card says: product, status
 * word, the mode it was judged in, the card's summary sentence. No reason
 * codes, no second status word, never a status without its mode.
 */
import { describe, it, expect, vi } from "vitest";

vi.stubGlobal("window", { location: { origin: "https://jaini.shallweai.com", pathname: "/" } });

const { buildShareText, wrapText, getShareUrl } = await import("../lib/share.js");

// One "pixel" per character keeps the arithmetic readable.
const measure = (s) => s.length;

describe("buildShareText", () => {
  it("carries the status, the mode and the card's sentence", () => {
    expect(buildShareText({
      productName: "Maggi Rich Tomato Ketchup", statusLabel: "Jain-restricted", modeLabel: "Everyday",
      summary: "Contains onion and garlic, not allowed in Everyday mode.",
    })).toBe(
      "Maggi Rich Tomato Ketchup: Jain-restricted in Everyday mode. " +
      "Contains onion and garlic, not allowed in Everyday mode. Checked with Jaini."
    );
  });

  it("never emits reason codes, a doubled status word or an em dash", () => {
    const text = buildShareText({
      productName: "Gold Bears", statusLabel: "Not Jain-friendly", modeLabel: "Temple",
      summary: "Contains gelatin and insect-derived ingredients, which are not Jain-friendly.",
    });
    expect(text).not.toMatch(/ONION_GARLIC|GELATIN|RESTRICTED|NOT SUITABLE|AMBIGUOUS|—/);
    expect(text).toContain("in Temple mode");
  });

  it("works without a product name", () => {
    expect(buildShareText({ statusLabel: "Uncertain", modeLabel: "Paryushan", summary: "" }))
      .toBe("Uncertain in Paryushan mode. Checked with Jaini.");
  });
});

describe("wrapText", () => {
  it("wraps on words within the width", () => {
    expect(wrapText(measure, "Lindt Classic Recipe Oat Milk Chocolate Bar", 20, 3))
      .toEqual(["Lindt Classic Recipe", "Oat Milk Chocolate", "Bar"]);
  });

  it("ends a cut-off last line with an ellipsis and stays inside the width", () => {
    const lines = wrapText(measure, "one two three four five six seven eight nine ten", 12, 2);
    expect(lines).toHaveLength(2);
    expect(lines[1].endsWith("…")).toBe(true);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(12);
  });

  it("adds no ellipsis when everything fits, and handles empty input", () => {
    expect(wrapText(measure, "Twix", 20, 2)).toEqual(["Twix"]);
    expect(wrapText(measure, "", 20, 2)).toEqual([]);
  });

  it("shortens a single word that is wider than the line", () => {
    const [line] = wrapText(measure, "Supercalifragilisticexpialidocious", 10, 2);
    expect(line.length).toBeLessThanOrEqual(10);
    expect(line.endsWith("…")).toBe(true);
  });
});

describe("getShareUrl", () => {
  it("puts the mode in the link unless it is the default", () => {
    expect(getShareUrl("5000159459228", "everyday_jain")).toBe("https://jaini.shallweai.com/?b=5000159459228");
    expect(getShareUrl("5000159459228", "temple_mode")).toBe("https://jaini.shallweai.com/?b=5000159459228&p=temple_mode");
  });
});
