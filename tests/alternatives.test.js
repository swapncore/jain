/**
 * alternatives.test.js — the words around the alternatives must be true:
 * no "Jain-friendly" badge for a mode the item was not checked in, and no
 * "we may earn a commission" on links that carry no affiliate tag.
 */
import { describe, it, expect, vi } from "vitest";

vi.stubGlobal("window", { location: { hostname: "jaini.shallweai.com" } });

const { alternativeBadge, alternativesModeNote, disclosureFor, isAffiliateUrl } =
  await import("../src/alternatives.js");

describe("alternativeBadge", () => {
  it("is neutral while the server does not say which mode the items were checked in", () => {
    expect(alternativeBadge({ alternatives: [], based_on: "verified" }, "everyday_jain")).toBe("Verified alternative");
    expect(alternativeBadge({ based_on: "verified" }, "temple_mode")).toBe("Verified alternative");
    expect(alternativeBadge(null, "temple_mode")).toBe("Verified alternative");
  });

  it("names the mode only when the server confirms that mode", () => {
    expect(alternativeBadge({ checked_profile: "temple_mode" }, "temple_mode")).toBe("Jain-friendly in Temple mode");
    expect(alternativeBadge({ checked_profile: "everyday_jain" }, "temple_mode")).toBe("Verified alternative");
  });
});

describe("alternativesModeNote", () => {
  it("warns in stricter modes, where the items have not been checked", () => {
    expect(alternativesModeNote({}, "temple_mode")).toBe("Not yet checked for Temple mode. Read the label first.");
    expect(alternativesModeNote({}, "everyday_jain")).toBe("");
    expect(alternativesModeNote({ checked_profile: "temple_mode" }, "temple_mode")).toBe("");
  });
});

describe("disclosureFor", () => {
  it("claims a commission only when a link carries an Associates tag", () => {
    expect(isAffiliateUrl("https://www.amazon.com/dp/B0FCYX1PG1")).toBe(false);
    expect(isAffiliateUrl("https://www.amazon.com/dp/B0FCYX1PG1?tag=jaini-20")).toBe(true);
    expect(isAffiliateUrl("not a url")).toBe(false);
    expect(disclosureFor([{ affiliate_url: "https://www.amazon.com/dp/B0FCYX1PG1" }]))
      .toBe("These links open the product on Amazon. They never affect the verdict.");
    expect(disclosureFor([{ affiliate_url: "https://www.amazon.com/dp/B0?tag=jaini-20" }]))
      .toBe("Affiliate links. We may earn a commission, which never affects the verdict.");
  });
});
