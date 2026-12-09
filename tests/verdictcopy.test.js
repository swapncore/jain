/**
 * verdictcopy.test.js — the answer-first result card wording. Must match the
 * iOS VerdictCard (JainiApp/src/components/VerdictCard.tsx) sentence for
 * sentence, and never stack status words or use em dashes.
 */
import { describe, it, expect } from "vitest";
import {
  buildSummary, buildSpokenVerdict, tidyIngredient, tidyIngredientsText, itemsAt, findingGroups,
  cleanLine, joinList, profileLabelFor, alliumPhrase, alcoholPhrase, unidentifiedNote,
  CONFIDENCE_NOTE, CONFIDENCE_NOTE_NO_LIST, NEXT_STEP_UNCLEAR,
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
// The real Temple response: the only flagged ingredient is vanilla extract,
// with the pack's allergen sentence glued to it by the source data.
const TWIX_TEMPLE_REAL = {
  ...TWIX, status: "YELLOW", reasons: ["ALCOHOL"],
  ingredient_categories: {
    RED: [], ORANGE: [], UNKNOWN: [],
    YELLOW: ["natural vanilla extract. may contain hazelnuts and almonds"],
    GREEN: ["sugar", "wheat flour", "palm fat"],
  },
};
const MAGGI = {
  status: "YELLOW", confidence: "HIGH", reasons: ["ONION_GARLIC"],
  ingredients_text: "Tomato paste, sugar, lodized salt, dehydrated onion, dried garlic, thickeners (1422 & 415)",
  ingredient_categories: {
    RED: [], ORANGE: [], YELLOW: ["Dehydrated onion", "Dried garlic"],
    GREEN: ["Tomato paste", "Sugar"], UNKNOWN: ["Thickeners (1422 & 415)"],
  },
};
const POMMES = {
  status: "YELLOW", confidence: "HIGH", reasons: ["ONION_GARLIC", "AMBIGUOUS_FLAVOR"],
  ingredients_text: "Speisesalz, Paprika edelsüß, Zucker, Zwiebeln, Aroma, Trennmittel, Siliciumdioxid.",
  ingredient_categories: {
    RED: [], ORANGE: ["Aroma"], YELLOW: ["Zwiebeln"],
    GREEN: ["Speisesalz", "Paprika edelsüß", "Zucker"], UNKNOWN: ["Trennmittel", "Siliciumdioxid"],
  },
};
const UNKNOWN = { status: "UNKNOWN", confidence: "LOW", reasons: [], ingredients_text: "", ingredient_categories: null };

describe("buildSummary (same sentences as iOS)", () => {
  it("YELLOW names what is not allowed, in which mode, then the undeclared note", () => {
    expect(buildSummary(BALAJI, "temple_mode")).toEqual([
      "Contains onion and garlic, and root vegetables, not allowed in Temple mode.",
      "Two other ingredients have an undeclared source.",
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

describe("alliumPhrase (what 'onion or garlic' should really say)", () => {
  it("names onion, garlic or both from the flagged ingredients", () => {
    expect(alliumPhrase(MAGGI)).toBe("onion and garlic");
    expect(alliumPhrase({ ingredient_categories: { YELLOW: ["Onion powder"] } })).toBe("onion");
    expect(alliumPhrase({ ingredient_categories: { YELLOW: ["dried garlic"] } })).toBe("garlic");
    expect(alliumPhrase(BALAJI)).toBe("onion and garlic");
  });

  it("reads the common label languages", () => {
    expect(alliumPhrase(POMMES)).toBe("onion");
    expect(alliumPhrase({ ingredient_categories: { YELLOW: ["Knoblauch"] } })).toBe("garlic");
    expect(alliumPhrase({ ingredient_categories: { YELLOW: ["cebolla", "ajo"] } })).toBe("onion and garlic");
  });

  it("names another allium when that is what the label lists", () => {
    expect(alliumPhrase({ ingredient_categories: { YELLOW: ["Leek (4%)"] } })).toBe("leek");
  });

  it("falls back to the full list, then to 'onion or garlic' when unclear", () => {
    expect(alliumPhrase({ ingredients_text: "rice, garlic salt" })).toBe("garlic");
    expect(alliumPhrase({ ingredient_categories: { YELLOW: ["Spice mix"] }, ingredients_text: "rice, spice mix" }))
      .toBe("onion or garlic");
    expect(alliumPhrase({})).toBe("onion or garlic");
    expect(alliumPhrase(null)).toBe("onion or garlic");
  });

  it("does not read 'no onion, no garlic' as an ingredient", () => {
    expect(alliumPhrase({ ingredients_text: "No onion, no garlic. Rice flour, salt, spices" })).toBe("onion or garlic");
    expect(alliumPhrase({ ingredients_text: "onion-free seasoning, garlic powder" })).toBe("garlic");
  });

  it("is used by the summary sentence", () => {
    expect(buildSummary(MAGGI, "everyday_jain")).toEqual([
      "Contains onion and garlic, not allowed in Everyday mode.",
    ]);
    expect(buildSummary(POMMES, "everyday_jain")).toEqual([
      "Contains onion, not allowed in Everyday mode.",
      "One other ingredient has an undeclared source.",
    ]);
    expect(buildSummary({ status: "YELLOW", reasons: ["ONION_GARLIC"] }, "everyday_jain")).toEqual([
      "Contains onion or garlic, not allowed in Everyday mode.",
    ]);
  });
});

describe("alcoholPhrase (vanilla extract is named, with the reason)", () => {
  it("says vanilla extract when that is the only alcohol finding", () => {
    expect(alcoholPhrase(TWIX_TEMPLE_REAL)).toBe("vanilla extract, which is made with alcohol");
    expect(alcoholPhrase(TWIX_TEMPLE_REAL, { short: true })).toBe("vanilla extract (made with alcohol)");
    expect(buildSummary(TWIX_TEMPLE_REAL, "temple_mode")).toEqual([
      "Contains vanilla extract, which is made with alcohol, not allowed in Temple mode.",
    ]);
  });

  it("stays 'alcohol' when alcohol is named, or the ingredient cannot be identified", () => {
    expect(alcoholPhrase({ ingredient_categories: { YELLOW: ["vanilla extract", "rum"] } })).toBe("alcohol");
    expect(alcoholPhrase({ ingredient_categories: { YELLOW: ["white wine"] } })).toBe("alcohol");
    expect(alcoholPhrase(TWIX_TEMPLE)).toBe("alcohol");
    expect(alcoholPhrase(null)).toBe("alcohol");
  });

  it("uses the short form inside a longer list", () => {
    expect(buildSummary({
      status: "YELLOW", reasons: ["ONION_GARLIC", "ALCOHOL"],
      ingredient_categories: { YELLOW: ["onion", "vanilla extract"] },
    }, "temple_mode")).toEqual([
      "Contains onion and vanilla extract (made with alcohol), not allowed in Temple mode.",
    ]);
  });
});

describe("tidyIngredient: display tidying never changes the ingredient", () => {
  it("drops an allergen sentence glued to the ingredient", () => {
    expect(tidyIngredient("natural vanilla extract. may contain hazelnuts and almonds", "YELLOW"))
      .toBe("Natural vanilla extract");
    expect(tidyIngredient("natural flavor. contains: wheat", "ORANGE")).toBe("Natural flavor");
    expect(tidyIngredient("milk chocolate (may contain soy)", "GREEN")).toBe("Milk chocolate");
    expect(itemsAt(TWIX_TEMPLE_REAL, "YELLOW")).toEqual(["Natural vanilla extract"]);
  });

  it("keeps ingredients that merely use the word 'contains'", () => {
    expect(tidyIngredient("contains less than 2% of natural flavor", "GREEN"))
      .toBe("Contains less than 2% of natural flavor");
    expect(tidyIngredient("Vit. C", "GREEN")).toBe("Vit. C");
  });

  it("keeps the text when the whole chunk is an allergen statement", () => {
    expect(tidyIngredient("may contain traces of egg", "RED")).toBe("May contain traces of egg");
  });

  it("removes markup, asterisks and hanging brackets, and SHOUTING", () => {
    expect(tidyIngredient("**SEASONING [", "YELLOW")).toBe("Seasoning");
    expect(tidyIngredient("_milk_ powder*", "GREEN")).toBe("Milk powder");
    expect(tidyIngredient("<b>WHEAT</b> FLOUR", "GREEN")).toBe("Wheat flour");
    expect(tidyIngredient("Emulsifier (soy lecithin", "GREEN")).toBe("Emulsifier (soy lecithin)");
    expect(tidyIngredient("ÜBERZUGSMITTEL BIENENWACHS", "RED")).toBe("Überzugsmittel bienenwachs");
  });

  it("adds an ellipsis only when something was cut, and never mid-bracket", () => {
    const whole = "Acidity regulator blend (INS 330, INS 296, INS 334)";
    expect(whole.length).toBeGreaterThan(48);
    expect(tidyIngredient(whole, "GREEN")).toBe(whole);
    const cut = tidyIngredient("Hydrolysed vegetable protein from several sources (soya, maize, wheat, rapeseed)", "GREEN");
    expect(cut.endsWith("…")).toBe(true);
    expect(cut).not.toMatch(/[(\[,;:]\s*…$/);
  });
});

describe("tidyIngredientsText (the full list on file)", () => {
  it("lowers an ALL CAPS list and drops markup, keeping every ingredient", () => {
    expect(tidyIngredientsText("POTATO (84%), EDIBLE VEGETABLE OIL, **SEASONING [SUGAR, SALT], STABILIZER (INS 340)"))
      .toBe("Potato (84%), edible vegetable oil, seasoning [sugar, salt], stabilizer (INS 340)");
  });

  it("leaves a normally cased list alone, apart from markup", () => {
    expect(tidyIngredientsText("Sugar, wheat flour, _milk_ solids. May contain nuts."))
      .toBe("Sugar, wheat flour, milk solids. May contain nuts.");
    expect(tidyIngredientsText("")).toBe("");
    expect(tidyIngredientsText(null)).toBe("");
  });
});

describe("unidentifiedNote", () => {
  it("counts in plain words, singular and plural, with no em dash", () => {
    expect(unidentifiedNote(1)).toBe("We couldn't identify 1 ingredient. Check it on the label.");
    expect(unidentifiedNote(6)).toBe("We couldn't identify 6 ingredients. Check them on the label.");
    expect(unidentifiedNote(2)).not.toMatch(/—/);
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
      ["Animal-derived", ["Gelatine"]],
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
    // Coca-Cola: MED, six ingredients, every one classified. The verdict is
    // already "we couldn't confirm the source", so no second note.
    expect(verdictCaveat("ORANGE", COKE)).toBeNull();
    expect(verdictCaveat("YELLOW", BALAJI)).toBeNull();
    expect(verdictCaveat("GREEN", { status: "GREEN", confidence: "LOW" }).text).toBe(CONFIDENCE_NOTE_NO_LIST);
  });
});

describe("buildSpokenVerdict", () => {
  it("reads product, status, summary, next step and mode once each", () => {
    expect(buildSpokenVerdict(COKE, "everyday_jain", "Uncertain")).toBe(
      "Coca-Cola Original Cola Soda, 12 oz Can. Uncertain. " +
      "We couldn't confirm the source of the flavouring. It may be animal-derived. " +
      `${NEXT_STEP_UNCLEAR} Judged against Everyday mode.`
    );
  });

  it("speaks the evidence note shown on the card, not a bare confidence level", () => {
    const note = verdictCaveat("YELLOW", MAGGI).text;
    const spoken = buildSpokenVerdict(MAGGI, "everyday_jain", "Jain-restricted", note);
    expect(spoken).toContain("We couldn't identify 1 ingredient.");
    expect(spoken).not.toMatch(/Confidence:/);
  });
});

describe("helpers and copy hygiene", () => {
  it("joins lists the way iOS does", () => {
    expect(joinList(["a"])).toBe("a");
    expect(joinList(["a", "b", "c"])).toBe("a, b and c");
    expect(joinList(["onion or garlic", "honey"])).toBe("onion or garlic, and honey");
    expect(joinList(["onion and garlic", "root vegetables"])).toBe("onion and garlic, and root vegetables");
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
