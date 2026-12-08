/**
 * verdictcopy.test.js — the answer-first result card wording. Must match the
 * iOS VerdictCard (JainiApp/src/components/VerdictCard.tsx) sentence for
 * sentence, and never stack status words or use em dashes.
 */
import { describe, it, expect } from "vitest";
import {
  buildSummary, buildSpokenVerdict, tidyIngredient, itemsAt, findingGroups, cleanLine,
  joinList, profileLabelFor, CONFIDENCE_NOTE, CONFIDENCE_NOTE_NO_LIST, NEXT_STEP_UNCLEAR,
} from "../src/verdictcopy.js";
import { verdictCaveat } from "../src/confidence.js";

// Trimmed from real /v1/verdict responses (2026-12-08).
const BALAJI = {
  barcode: "8906010501570", status: "YELLOW", confidence: "HIGH",
  reasons: ["ONION_GARLIC", "ROOT_VEG", "AMBIGUOUS_FLAVOR", "AMBIGUOUS_ROOT"],
  product_name: "Balaji Wafers Crunchex", brand: "Balaji",
  ingredients_text: "POTATO (84%), EDIBLE VEGETABLE OIL ...",
  ingredient_categories: {
    RED: [],
    ORANGE: [
      "FLAVOUR ENHANCER (INS 627, INS 631) FLAVOUR (NATURAL & NATURE IDENTICAL FLAVOURING SUBSTANCES)",
      "PAPRIKA EXTRACT (INS 160C)",
    ],
    YELLOW: [
      "POTATO (84%)",
      "**SEASONING [SUGAR, MALTODEXTRIN, SALT, SPICES & CONDIMENTS (CHILLI (0.5%), PEPPER), DEHYDRATED VEGETABLE POWDER (ONION, GARLIC, TOMATO), BLACK SALT, ACIDITY REGULATOR (INS 330, INS 296, INS 334), MILK SOLIDS (0.1%), HYDROLYZED VEGETABLE PROTEIN SOYA)",
    ],
    GREEN: [
      "EDIBLE VEGETABLE OIL (CONTAINS ONE OR MORE OF THE FOLLOWINGS: PALMOLEIN, GROUNDNUT)",
      "ANTICAKING AGENT (INS 551)", "STABILIZER (INS 340)", "EMULSIFIER (INS 470)]",
    ],
    UNKNOWN: [],
  },
};
const COKE = {
  status: "ORANGE", confidence: "MED", reasons: ["AMBIGUOUS_FLAVOR"],
  product_name: "Coca-Cola Original Cola Soda, 12 oz Can",
  ingredients_text: "carbonated water, high fructose corn syrup, caramel color, phosphoric acid, natural flavors, caffeine",
  ingredient_categories: {
    RED: [], ORANGE: ["natural flavors"], YELLOW: [],
    GREEN: ["carbonated water", "high fructose corn syrup", "caramel color", "phosphoric acid", "caffeine"],
    UNKNOWN: [],
  },
};
const TWIX = {
  status: "GREEN", confidence: "HIGH", reasons: [],
  ingredients_text: "sugar, wheat flour, palm fat",
  ingredient_categories: { RED: [], ORANGE: [], YELLOW: [], GREEN: ["sugar", "wheat flour", "palm fat"], UNKNOWN: [] },
};
const TWIX_TEMPLE = { ...TWIX, status: "YELLOW", reasons: ["ALCOHOL"] };
const UNKNOWN = { status: "UNKNOWN", confidence: "LOW", reasons: [], ingredients_text: "", ingredient_categories: null };

describe("buildSummary (same sentences as iOS)", () => {
  it("YELLOW names what is not allowed, in which mode, then the undeclared note", () => {
    expect(buildSummary(BALAJI, "temple_mode")).toEqual([
      "Contains onion or garlic, and root vegetables, not allowed in Temple mode.",
      "A few other ingredients have an undeclared source.",
    ]);
    expect(buildSummary(TWIX_TEMPLE, "temple_mode")).toEqual([
      "Contains alcohol, not allowed in Temple mode.",
    ]);
  });

  it("ORANGE says which source could not be confirmed", () => {
    expect(buildSummary(COKE, "everyday_jain")).toEqual([
      "We couldn't confirm the source of the flavouring. It may be animal-derived.",
    ]);
    expect(buildSummary({ status: "ORANGE", reasons: ["AMBIGUOUS_FLAVOR", "AMBIGUOUS_ROOT"] }, "everyday_jain"))
      .toEqual([
        "We couldn't confirm the source of the flavouring. It may be animal-derived.",
        "One ingredient may also come from a root vegetable.",
      ]);
  });

  it("GREEN, RED and UNKNOWN", () => {
    expect(buildSummary(TWIX, "everyday_jain")).toEqual([
      "Nothing in the ingredient list conflicts with Everyday mode.",
    ]);
    expect(buildSummary({ status: "RED", reasons: ["GELATIN"] }, "everyday_jain")).toEqual([
      "Contains gelatin, which is not Jain-friendly.",
    ]);
    expect(buildSummary({ status: "RED", reasons: ["GELATIN", "EGG"] }, "everyday_jain")).toEqual([
      "Contains gelatin and egg, which are not Jain-friendly.",
    ]);
    expect(buildSummary(UNKNOWN, "everyday_jain")).toEqual([
      "We don't have enough ingredient data to judge this one.",
    ]);
  });

  it("falls back to a plain headline when no reason code maps, and treats odd statuses as UNKNOWN", () => {
    expect(buildSummary({ status: "YELLOW", reasons: [] }, "everyday_jain")).toEqual([
      "Contains ingredients restricted in the mode you selected.",
    ]);
    expect(buildSummary({ status: "PENDING_REVIEW" }, "everyday_jain")).toEqual([
      "We don't have enough ingredient data to judge this one.",
    ]);
  });

  it("never repeats a status word or uses an em dash", () => {
    for (const v of [BALAJI, COKE, TWIX, TWIX_TEMPLE, UNKNOWN]) {
      const text = buildSummary(v, "temple_mode").join(" ");
      expect(text).not.toMatch(/Jain-restricted|Uncertain|—/);
    }
  });
});

describe("tidyIngredient", () => {
  it("drops SHOUTING case and stray markup, keeps INS / E numbers upper case", () => {
    expect(tidyIngredient("POTATO (84%)", "YELLOW")).toBe("Potato (84%)");
    expect(tidyIngredient("PAPRIKA EXTRACT (INS 160C)", "ORANGE")).toBe("Paprika extract (INS 160c)");
    expect(tidyIngredient("EMULSIFIER (INS 470)]", "GREEN")).toBe("Emulsifier (INS 470)");
    expect(tidyIngredient("colour e150d", "GREEN")).toBe("Colour E150d");
    expect(tidyIngredient("natural flavors", "ORANGE")).toBe("Natural flavors");
  });

  it("shortens a long compound to its name plus why it was flagged", () => {
    expect(tidyIngredient(BALAJI.ingredient_categories.YELLOW[1], "YELLOW"))
      .toBe("Seasoning (with onion and garlic)");
  });

  it("shortens other long chunks to at most ~48 characters", () => {
    const t = tidyIngredient(BALAJI.ingredient_categories.ORANGE[0], "ORANGE");
    expect(t).toBe("Flavour enhancer (INS 627, INS 631)…");
    expect(t.length).toBeLessThanOrEqual(48);
  });
});

describe("findingGroups", () => {
  it("groups the flagged ingredients and counts the clean ones", () => {
    const { groups, cleanCount } = findingGroups(BALAJI, "temple_mode");
    expect(groups.map(g => g.title)).toEqual(["Not allowed in Temple mode", "Source not declared"]);
    expect(groups[0].items).toEqual(["Potato (84%)", "Seasoning (with onion and garlic)"]);
    expect(cleanCount).toBe(4);
    expect(cleanLine(cleanCount, true)).toBe("4 other ingredients with no concern");
  });

  it("labels RED and UNKNOWN groups", () => {
    const { groups } = findingGroups({
      ingredient_categories: { RED: ["GELATINE"], UNKNOWN: ["xyzzy gum"], GREEN: [] },
    }, "everyday_jain");
    expect(groups.map(g => [g.title, g.items])).toEqual([
      ["Not Jain-friendly", ["Gelatine"]],
      ["Couldn't identify", ["Xyzzy gum"]],
    ]);
  });

  it("has nothing to list for a clean product, and says so in one line", () => {
    const { groups, cleanCount } = findingGroups(TWIX, "everyday_jain");
    expect(groups).toEqual([]);
    expect(cleanLine(cleanCount, false)).toBe("All 3 ingredients checked, none of concern");
    expect(cleanLine(1, true)).toBe("1 other ingredient with no concern");
  });

  it("de-duplicates after tidying and survives missing / malformed categories", () => {
    expect(itemsAt({ ingredient_categories: { ORANGE: ["Flavour", "FLAVOUR", null, "  "] } }, "ORANGE"))
      .toEqual(["Flavour"]);
    expect(findingGroups(UNKNOWN, "everyday_jain")).toEqual({ groups: [], cleanCount: 0 });
    expect(findingGroups({ ingredient_categories: "nope" }, "everyday_jain").groups).toEqual([]);
  });
});

describe("confidence copy", () => {
  it("only MED and LOW have a note, worded as on iOS", () => {
    expect(Object.keys(CONFIDENCE_NOTE)).toEqual(["MED", "LOW"]);
    expect(verdictCaveat("ORANGE", COKE).text).toBe(CONFIDENCE_NOTE.MED);
    expect(verdictCaveat("YELLOW", BALAJI)).toBeNull();
    expect(verdictCaveat("GREEN", { status: "GREEN", confidence: "LOW" }).text).toBe(CONFIDENCE_NOTE_NO_LIST);
  });
});

describe("buildSpokenVerdict", () => {
  it("reads product, status, summary, next step, confidence and mode once each", () => {
    expect(buildSpokenVerdict(COKE, "everyday_jain", "Uncertain")).toBe(
      "Coca-Cola Original Cola Soda, 12 oz Can. Uncertain. " +
      "We couldn't confirm the source of the flavouring. It may be animal-derived. " +
      `${NEXT_STEP_UNCLEAR} Confidence: Medium. Judged against Everyday mode.`
    );
  });
});

describe("helpers and copy hygiene", () => {
  it("joins lists the way iOS does", () => {
    expect(joinList(["a"])).toBe("a");
    expect(joinList(["a", "b", "c"])).toBe("a, b and c");
    expect(joinList(["onion or garlic", "honey"])).toBe("onion or garlic, and honey");
  });

  it("names modes by their short label", () => {
    expect(profileLabelFor("everyday_jain")).toBe("Everyday");
    expect(profileLabelFor("paryushan_mode")).toBe("Paryushan");
  });

  it("no em dash in any fixed sentence", () => {
    for (const t of [...Object.values(CONFIDENCE_NOTE), CONFIDENCE_NOTE_NO_LIST, NEXT_STEP_UNCLEAR]) {
      expect(t).not.toMatch(/—/);
    }
  });
});
