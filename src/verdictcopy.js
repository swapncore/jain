/**
 * verdictcopy.js — The words on the result card, DOM-free so they can be
 * unit-tested.
 *
 * Ported from the iOS app (JainiApp/src/components/VerdictCard.tsx) so both
 * apps say exactly the same thing about the same product. If you change a
 * sentence here, change it there too.
 *
 * The card answers, in order:
 *   1. ANSWER   - what was scanned and can I eat it (one word, one sentence).
 *   2. FINDINGS - the actual ingredients behind the answer, grouped by why.
 *   3. DETAIL   - the full label as printed, on demand.
 *
 * Copy rules:
 *   - One sentence per idea, never the server's stacked reason strings (they
 *     said "Jain-restricted" three times in a row).
 *   - Nothing states or implies the verdict is guaranteed.
 *   - No em dashes in anything a user reads.
 */

import { PROFILES } from "../config/shared-config.js";

/**
 * Evidence notes under the findings. HIGH confidence says nothing.
 *
 * MED used to read "part of the ingredient list was incomplete or hard to
 * match", which was false beside "All N ingredients checked" (the server's MED
 * does not track unidentified ingredients). The card now speaks from what it
 * can see: unidentified ingredients are counted (unidentifiedNote), and MED is
 * only a generic fallback, never shown on a GREEN or ORANGE card whose every
 * ingredient was classified (see verdictCaveat in confidence.js).
 */
export const CONFIDENCE_NOTE = {
  MED: "Medium confidence: some of the ingredient data was unclear. Check the label if it matters to you.",
  LOW: "Low confidence: the ingredient text was sparse or unclear. Check the label before relying on this.",
};

/** LOW confidence with no ingredient list at all: say what actually happened. */
export const CONFIDENCE_NOTE_NO_LIST =
  "No ingredient list was available, so this could not be checked against one. Please read the label.";

/** "We couldn't identify N ingredients." Shown whenever the card lists any. */
export function unidentifiedNote(count) {
  return count === 1
    ? "We couldn't identify 1 ingredient. Check it on the label."
    : `We couldn't identify ${count} ingredients. Check them on the label.`;
}

export const NEXT_STEP_UNCLEAR =
  "Look for a vegetarian or vegan mark on the pack, or ask the maker.";

// Fallback one-liners (iOS VERDICT_TONE headlines) when no reason code maps.
const HEADLINE = {
  GREEN: "No Jain dietary conflict found in the ingredient data we have.",
  YELLOW: "Contains ingredients restricted in the mode you selected.",
  ORANGE: "Contains ingredients whose source is not declared.",
  RED: "Contains ingredients that are animal-derived.",
  UNKNOWN: "We could not determine this one. That is the honest answer.",
};

// Reason codes as the noun phrase that finishes "Contains ...".
const CONTAINS_NOUN = {
  MEAT: "meat or fish",
  ANIMAL_FAT: "animal fat",
  ANIMAL_DERIVED: "animal-derived ingredients",
  GELATIN: "gelatin",
  RENNET: "animal rennet",
  CARMINE_E120: "carmine (E120, from insects)",
  SHELLAC_E904: "shellac (E904, from insects)",
  INSECT_DERIVED: "insect-derived ingredients",
  HONEY: "honey",
  EGG: "egg",
  DAIRY: "dairy",
  ONION_GARLIC: "onion or garlic",
  ROOT_VEG: "root vegetables",
  LEAFY_GREEN: "leafy greens",
  GREEN_VEG: "green vegetables",
  SPROUT: "sprouts",
  FUNGI: "mushrooms or yeast",
  FERMENTATION: "fermented ingredients",
  ALCOHOL: "alcohol",
};

// Undeclared-source codes as "the source of the ...".
const UNCLEAR_NOUN = {
  AMBIGUOUS_FLAVOR: "flavouring",
  AMBIGUOUS_ADDITIVE: "additives",
  AMBIGUOUS_ENZYME: "enzymes",
  AMBIGUOUS_EMULSIFIER: "emulsifier",
  AMBIGUOUS_CULTURE: "cultures",
};

export function joinList(items) {
  if (items.length <= 1) return items[0] || "";
  // "onion and garlic, and root vegetables": a comma keeps a compound item whole.
  const glue = items.some(i => / (?:or|and) |,/.test(i)) ? ", and " : " and ";
  return `${items.slice(0, -1).join(", ")}${glue}${items[items.length - 1]}`;
}

function cap(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** "Everyday", "Temple", ... (falls back to the raw id for a legacy profile). */
export function profileLabelFor(profile) {
  return PROFILES.find(p => p.id === profile)?.label || profile || "";
}

function normStatus(verdict) {
  const s = String(verdict?.status || "UNKNOWN").toUpperCase();
  return HEADLINE[s] ? s : "UNKNOWN";
}

function rawItems(verdict, level) {
  const raw = verdict?.ingredient_categories?.[level];
  return (Array.isArray(raw) ? raw : []).filter(r => r != null && String(r).trim()).map(String);
}

// ── Onion / garlic precision ────────────────────────────────────────────────
// The reason code ONION_GARLIC covers the whole allium family. The sentence
// should name what the label actually lists, in English, including the common
// label languages in the catalogue (German, Spanish, French, Italian, Hindi).
const ALLIUMS = [
  ["onion", /\b(?:onions?|zwiebeln?|cebollas?|oignons?|cipoll[ae]|pyaa?z|kanda)\b/i],
  ["garlic", /\b(?:garlic|knoblauch|ajos?|ail|aglio|la[hs]s?[ua]n|lehsun)\b/i],
  ["shallot", /\b(?:shallots?|schalotten?|[eé]chalotes?)\b/i],
  ["leek", /\b(?:leeks?|lauch|porree|poireaux?|puerros?)\b/i],
  ["chives", /\b(?:chives?|schnittlauch|ciboulette|cebollino)\b/i],
];
// "No onion, no garlic" on a label is a claim, not an ingredient.
const ALLIUM_NEGATION = /\b(?:no|without|free\s+(?:from|of))\s+(?:added\s+)?(?:onions?|garlic)(?:\s*(?:,|and|or|&|\/)\s*(?:no\s+)?(?:onions?|garlic))?|\b(?:onions?|garlic)[- ]free\b/gi;

function alliumsIn(text) {
  const t = String(text ?? "").replace(ALLIUM_NEGATION, " ");
  return ALLIUMS.filter(([, re]) => re.test(t)).map(([name]) => name);
}

/**
 * What "Contains onion or garlic" should really say for this product:
 * "onion", "garlic", "onion and garlic" (or another named allium such as
 * "leek") when the ingredient list shows which; "onion or garlic" when it
 * does not. Looks at the flagged ingredients first, then the full list.
 *
 * Pure and DOM-free so the iOS app can mirror it (alliumPhrase).
 */
export function alliumPhrase(verdict) {
  const flagged = [...rawItems(verdict, "YELLOW"), ...rawItems(verdict, "RED")].join("; ");
  let found = alliumsIn(flagged);
  if (!found.length) found = alliumsIn(verdict?.ingredients_text);
  return found.length ? joinList(found) : "onion or garlic";
}

// ── Alcohol precision ───────────────────────────────────────────────────────
// Ingredients the engine treats as alcohol by name. Vanilla extract is the one
// that surprises people: the label shows no alcohol, the extract is made with it.
const ALCOHOL_NAMED = /\b(?:alcohol|ethanol|wine|beer|ale|lager|sake|mirin|kombucha|rum|brandy|whiske?y|vodka|liqueur|bourbon|cognac|sherry)\b/i;
const VANILLA_EXTRACT = /\bvanilla\s+extract\b/i;

/**
 * How to name the alcohol finding: "alcohol", or, when the only flagged
 * ingredient behind it is vanilla extract, the extract itself with the reason.
 * `short` is the form used inside a longer list.
 */
export function alcoholPhrase(verdict, { short = false } = {}) {
  const flagged = rawItems(verdict, "YELLOW");
  const vanilla = flagged.some(i => VANILLA_EXTRACT.test(i));
  const named = flagged.some(i => ALCOHOL_NAMED.test(i.replace(VANILLA_EXTRACT, " ")));
  if (!vanilla || named) return "alcohol";
  return short ? "vanilla extract (made with alcohol)" : "vanilla extract, which is made with alcohol";
}

/** The answer as one or two short sentences, built from the reason codes. */
export function buildSummary(verdict, profile) {
  const status = normStatus(verdict);
  const reasons = (Array.isArray(verdict?.reasons) ? verdict.reasons : []).filter(Boolean);
  const mode = profileLabelFor(profile);
  const codes = [...new Set(reasons.filter(r => CONTAINS_NOUN[r]))];
  const contains = [...new Set(codes.map(r => {
    if (r === "ONION_GARLIC") return alliumPhrase(verdict);
    if (r === "ALCOHOL") return alcoholPhrase(verdict, { short: codes.length > 1 });
    return CONTAINS_NOUN[r];
  }))];
  const unclear = [...new Set(reasons.map(r => UNCLEAR_NOUN[r]).filter(Boolean))];
  const maybeRoot = reasons.includes("AMBIGUOUS_ROOT");

  const out = [];
  if (status === "GREEN") {
    out.push(`Nothing in the ingredient list conflicts with ${mode} mode.`);
  } else if (status === "UNKNOWN") {
    out.push("We don't have enough ingredient data to judge this one.");
  } else if (status === "RED" || status === "YELLOW") {
    if (contains.length) {
      out.push(
        status === "RED"
          ? `Contains ${joinList(contains)}, which ${contains.length > 1 ? "are" : "is"} not Jain-friendly.`
          : `Contains ${joinList(contains)}, not allowed in ${mode} mode.`,
      );
    } else {
      out.push(HEADLINE[status]);
    }
    if (unclear.length || maybeRoot) {
      // Count what the card will list under "Source not declared".
      const n = itemsAt(verdict, "ORANGE").length;
      out.push(
        n === 1 ? "One other ingredient has an undeclared source."
          : n === 2 ? "Two other ingredients have an undeclared source."
            : "A few other ingredients have an undeclared source.",
      );
    }
  } else if (status === "ORANGE") {
    if (unclear.length) {
      out.push(`We couldn't confirm the source of the ${joinList(unclear)}. It may be animal-derived.`);
    } else {
      out.push(HEADLINE.ORANGE);
    }
    if (maybeRoot) out.push("One ingredient may also come from a root vegetable.");
  }
  return out.filter(Boolean);
}

// Words that explain WHY a long compound ingredient was flagged, so
// "Seasoning [sugar, salt, ... onion, garlic ...]" reads "Seasoning (with onion
// and garlic)" instead of a truncated wall of text.
const WHY_TERMS = {
  RED: ["gelatin", "gelatine", "beef", "pork", "chicken", "fish", "anchovy", "shrimp", "meat",
    "lard", "tallow", "rennet", "carmine", "cochineal", "shellac", "egg", "collagen", "bone"],
  YELLOW: ["onion", "garlic", "leek", "shallot", "chive", "scallion", "potato", "carrot",
    "beetroot", "beet", "radish", "ginger", "yam", "cassava", "taro", "mushroom", "yeast",
    "honey", "wine", "alcohol", "rum", "vanilla extract"],
  // ORANGE chunks keep their own name ("Flavour enhancer (INS 627, INS 631)"):
  // the name already says what is unclear.
};

// Allergen and factory statements glued to the last ingredient by the source
// data ("natural vanilla extract. may contain hazelnuts"). They are not part
// of the ingredient, so the findings show the ingredient alone. The full list
// keeps them.
const ALLERGEN_TAIL = /[\s.;:,(\[-]*\b(?:may\s+contain|contains?\s*:|contains\s+traces|allergens?\b|allergy\s+advice|for\s+allergens|produced\s+in|manufactured\s+(?:in|on)|made\s+in\s+a|packed\s+in)\b[\s\S]*$/i;
// "vit. C", "no. 5": a full stop that is not the end of the ingredient.
const ABBREVIATION_END = /\b(?:vit|no|nos|approx|min|max|conc|var|sp|st|e\.g|i\.e)$/i;

function isShouting(text) {
  const letters = (String(text).match(/\p{L}/gu) || []).join("");
  return letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase();
}

/** Codes that are written in capitals even in a lower-cased list. */
function restoreCodes(s) {
  return s
    .replace(/\bins\s?(\d)/gi, "INS $1")
    .replace(/\be(\d{3})/gi, "E$1")
    .replace(/\bvitamin ([a-z])(\d{0,2})\b/gi, (_m, l, d) => `vitamin ${l.toUpperCase()}${d}`);
}

function stripMarkup(s) {
  return String(s ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/[*`#]+/g, "")
    .replace(/(^|[\s(\[,;:])_+([^_]+?)_+(?=$|[\s)\],;:.])/g, "$1$2")
    .replace(/\s+/g, " ");
}

/** Remove bracket characters that have no partner, at either end. */
function balanceBrackets(s) {
  const pairs = { ")": "(", "]": "[", "}": "{" };
  const closeOf = { "(": ")", "[": "]", "{": "}" };
  let out = s;
  // Stray closers at the end: "Emulsifier (INS 470)]" -> "Emulsifier (INS 470)".
  for (;;) {
    const last = out[out.length - 1];
    if (!pairs[last]) break;
    const opens = out.split(pairs[last]).length - 1;
    const closes = out.split(last).length - 1;
    if (closes <= opens) break;
    out = out.slice(0, -1).trimEnd();
  }
  // An opener left hanging: drop it when nothing follows ("Seasoning ["),
  // close it when the content is there ("Emulsifier (soy lecithin").
  const stack = [];
  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    if (closeOf[ch]) stack.push(i);
    else if (pairs[ch] && stack.length && out[stack[stack.length - 1]] === pairs[ch]) stack.pop();
  }
  while (stack.length) {
    const i = stack.pop();
    const after = out.slice(i + 1).trim();
    out = after ? `${out}${closeOf[out[i]]}` : out.slice(0, i).trimEnd();
  }
  return out;
}

/**
 * Tidy one ingredient chunk for display: no stray markup, no SHOUTING, no
 * glued-on allergen sentence, short. The ingredient itself is never reworded.
 */
export function tidyIngredient(raw, level) {
  let s = stripMarkup(raw).replace(/^[\s:\-•·,;.\])}]+/, "").replace(/[\s.,;:•·\-]+$/, "").trim();

  // Cut a trailing allergen / factory statement, and anything after the first
  // sentence break. Keep the original when that would leave nothing.
  const cutAllergen = s.replace(ALLERGEN_TAIL, "").trim();
  if (cutAllergen) s = cutAllergen;
  const stop = s.search(/\.\s+\S/);
  if (stop >= 3 && !ABBREVIATION_END.test(s.slice(0, stop))) s = s.slice(0, stop);

  s = balanceBrackets(s.replace(/[\s.,;:•·\-]+$/, "").trim());
  if (isShouting(s)) s = s.toLowerCase();
  s = restoreCodes(cap(s));
  if (s.length <= 48) return s;

  const head = s.split(/[[({]/)[0].trim();
  const found = (WHY_TERMS[level] || [])
    .filter(t => new RegExp(`\\b${t}`, "i").test(s))
    .filter((t, _i, all) => !all.some(o => o !== t && o.startsWith(t)));
  if (found.length && head && head.length <= 40 && head.length < s.length) {
    return `${cap(head)} (with ${joinList([...new Set(found)].slice(0, 4))})`;
  }
  // The first complete "Name (detail)" when the rest is more of the same.
  const firstParen = s.match(/^[^[(]{1,40}\([^)]{0,40}\)/);
  if (firstParen && firstParen[0].length <= 64) {
    return firstParen[0].length < s.length ? `${firstParen[0]}…` : firstParen[0];
  }
  // Otherwise cut on a word, never inside an open bracket or on punctuation.
  let cut = s.slice(0, 46);
  cut = cut.slice(0, Math.max(cut.lastIndexOf(" "), 30));
  const open = Math.max(cut.lastIndexOf("("), cut.lastIndexOf("["), cut.lastIndexOf("{"));
  const closed = Math.max(cut.lastIndexOf(")"), cut.lastIndexOf("]"), cut.lastIndexOf("}"));
  if (open > closed && open >= 12) cut = cut.slice(0, open);
  return `${cut.replace(/[\s,;:&(\[{\-]+$/, "")}…`;
}

/**
 * The full ingredient list as we hold it, made readable: no markup characters,
 * and sentence case when the source is ALL CAPS. Nothing is removed or
 * reordered, so it still reads against the pack.
 */
export function tidyIngredientsText(raw) {
  let s = stripMarkup(raw).replace(/\s+([,;.])/g, "$1").trim();
  if (!s) return "";
  const letters = (s.match(/\p{L}/gu) || []).join("");
  const upper = (s.match(/\p{Lu}/gu) || []).length;
  if (letters.length >= 12 && upper / letters.length >= 0.7) {
    s = s.toLowerCase().replace(/(^|[.!?]\s+)(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());
    s = restoreCodes(s);
  }
  return s;
}

/** Tidied, de-duplicated ingredient names at one level. */
export function itemsAt(verdict, level) {
  const raw = verdict?.ingredient_categories?.[level];
  const seen = new Set();
  const out = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    if (r == null || !String(r).trim()) continue;
    const t = tidyIngredient(r, level);
    if (!t) continue;
    const k = t.toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(t); }
  }
  return out;
}

/**
 * "What we found": the concerning groups only, plus a count of the clean
 * ingredients (counted, not listed, so the eye lands on what matters).
 */
export function findingGroups(verdict, profile) {
  const mode = profileLabelFor(profile);
  const groups = [
    // The card headline already says "Not Jain-friendly"; the group says why.
    { level: "RED", title: "Animal-derived", items: itemsAt(verdict, "RED") },
    { level: "YELLOW", title: `Not allowed in ${mode} mode`, items: itemsAt(verdict, "YELLOW") },
    { level: "ORANGE", title: "Source not declared", items: itemsAt(verdict, "ORANGE") },
    { level: "UNKNOWN", title: "Couldn't identify", items: itemsAt(verdict, "UNKNOWN") },
  ].filter(g => g.items.length > 0);
  return { groups, cleanCount: itemsAt(verdict, "GREEN").length };
}

/** "3 other ingredients with no concern" / "All 3 ingredients checked, none of concern". */
export function cleanLine(cleanCount, hasGroups) {
  const s = cleanCount === 1 ? "" : "s";
  return hasGroups
    ? `${cleanCount} other ingredient${s} with no concern`
    : `All ${cleanCount} ingredient${s} checked, none of concern`;
}

/**
 * The verdict as one spoken sentence, announced to screen readers the moment
 * a result loads. statusLabel is the visible status word (STATUS_META label);
 * caveat is the evidence note shown on the card, if any (verdictCaveat), so
 * the ear hears the same qualification the eye reads.
 */
export function buildSpokenVerdict(verdict, profile, statusLabel, caveat = "") {
  const status = normStatus(verdict);
  const name = String(verdict?.product_name ?? "").replace(/<[^>]*>/g, "").trim();
  const summary = buildSummary(verdict, profile).join(" ");
  return (
    `${name ? `${name}. ` : ""}${statusLabel}. ${summary}` +
    (status === "ORANGE" ? ` ${NEXT_STEP_UNCLEAR}` : "") +
    (caveat ? ` ${caveat}` : "") +
    ` Judged against ${profileLabelFor(profile)} mode.`
  );
}
