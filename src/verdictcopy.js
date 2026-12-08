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

/** Shown only for MED/LOW. HIGH confidence says nothing: it is the default. */
export const CONFIDENCE_NOTE = {
  MED: "Medium confidence: part of the ingredient list was incomplete or hard to match.",
  LOW: "Low confidence: the ingredient text was sparse or unclear. Check the label before relying on this.",
};

/** LOW confidence with no ingredient list at all: say what actually happened. */
export const CONFIDENCE_NOTE_NO_LIST =
  "No ingredient list was available, so this could not be checked against one. Please read the label.";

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
  // "onion or garlic, and root vegetables": a comma keeps an "or" item whole.
  const glue = items.some(i => i.includes(" or ")) ? ", and " : " and ";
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

/** The answer as one or two short sentences, built from the reason codes. */
export function buildSummary(verdict, profile) {
  const status = normStatus(verdict);
  const reasons = (Array.isArray(verdict?.reasons) ? verdict.reasons : []).filter(Boolean);
  const mode = profileLabelFor(profile);
  const contains = [...new Set(reasons.map(r => CONTAINS_NOUN[r]).filter(Boolean))];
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
      out.push("A few other ingredients have an undeclared source.");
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

/** The confidence line to show, or "" for HIGH / unstated confidence. */
export function confidenceNote(verdict) {
  const raw = String(verdict?.confidence ?? "").trim().toUpperCase();
  const key = raw === "MEDIUM" ? "MED" : raw;
  if (!CONFIDENCE_NOTE[key]) return "";
  if (key === "LOW" && !String(verdict?.ingredients_text ?? "").trim()) return CONFIDENCE_NOTE_NO_LIST;
  return CONFIDENCE_NOTE[key];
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

/** Tidy one ingredient chunk for display: no stray markup, no SHOUTING, short. */
export function tidyIngredient(raw, level) {
  let s = String(raw ?? "").replace(/<[^>]*>/g, "")
    .replace(/^[\s*:\-•]+/, "").replace(/[\s\][*.]+$/, "").replace(/\s+/g, " ").trim();
  const letters = s.replace(/[^A-Za-z]/g, "");
  if (letters && letters === letters.toUpperCase()) s = s.toLowerCase();
  s = cap(s).replace(/\bins\s?(\d)/gi, "INS $1").replace(/\be(\d{3})/gi, "E$1");
  if (s.length <= 48) return s;

  const head = s.split(/[[(]/)[0].trim();
  const found = (WHY_TERMS[level] || [])
    .filter(t => new RegExp(`\\b${t}`, "i").test(s))
    .filter((t, _i, all) => !all.some(o => o !== t && o.startsWith(t)));
  if (found.length && head && head.length <= 40 && head.length < s.length) {
    return `${cap(head)} (with ${joinList([...new Set(found)].slice(0, 4))})`;
  }
  const firstParen = s.match(/^[^[(]{1,40}\([^)]{0,24}\)/);
  if (firstParen) return `${firstParen[0]}…`;
  const cut = s.slice(0, 46);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 30))}…`;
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
    { level: "RED", title: "Not Jain-friendly", items: itemsAt(verdict, "RED") },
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
 * a result loads. statusLabel is the visible status word (STATUS_META label).
 */
export function buildSpokenVerdict(verdict, profile, statusLabel) {
  const status = normStatus(verdict);
  const name = String(verdict?.product_name ?? "").replace(/<[^>]*>/g, "").trim();
  const summary = buildSummary(verdict, profile).join(" ");
  const raw = String(verdict?.confidence ?? "").trim().toUpperCase();
  const conf = raw === "MED" || raw === "MEDIUM" ? "Medium" : raw === "LOW" ? "Low" : raw === "HIGH" ? "High" : "";
  return (
    `${name ? `${name}. ` : ""}${statusLabel}. ${summary}` +
    (status === "ORANGE" ? ` ${NEXT_STEP_UNCLEAR}` : "") +
    (conf ? ` Confidence: ${conf}.` : "") +
    ` Judged against ${profileLabelFor(profile)} mode.`
  );
}
