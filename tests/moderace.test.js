/**
 * moderace.test.js — P0 regression: a verdict is always labelled with the mode
 * it was computed for.
 *
 * The bug: fetchVerdict() put the active mode in the request, then read the
 * active mode AGAIN to build the cache key and label the card. Tapping a mode
 * pill while a lookup was loading therefore showed the old mode's answer under
 * the new mode's name ("Twix / Jain-friendly / Temple mode", when Twix in
 * Temple mode is restricted for alcohol), cached it under the new mode's key
 * and wrote it to Recent scans.
 *
 * These tests drive the REAL src/verdict.js against a fake page and a fetch
 * that the test holds in flight, then change the mode mid-flight.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { installFakeDom, deferred, jsonResponse } from "./helpers/fakedom.js";

const page = installFakeDom();

const { initVerdict, fetchVerdict, clearVerdictCache, shareDetailsFor } = await import("../src/verdict.js");
const { CONSENT_VERSION } = await import("../src/consent.js");
const { FREE_SCAN_KEY, todayKey } = await import("../src/freescan.js");

const TWIX = "5000159459228";
const BASE = {
  barcode: TWIX, religion: "jain", confidence: "HIGH", exactness: "exact",
  product_name: "Twix Twin Chocolate Caramel Biscuit Bar", brand: "Mars Wrigley",
  ingredients_text: "sugar, wheat flour, natural vanilla extract",
  community: null, data_source: "curated", verified: true,
};
// Trimmed from the real /v1/verdict responses (2026-12-09).
const TWIX_EVERYDAY = {
  ...BASE, profile: "everyday_jain", status: "GREEN", reasons: [],
  ingredient_categories: { RED: [], ORANGE: [], YELLOW: [], UNKNOWN: [], GREEN: ["sugar", "wheat flour", "natural vanilla extract"] },
};
const TWIX_TEMPLE = {
  ...BASE, profile: "temple_mode", status: "YELLOW", reasons: ["ALCOHOL"],
  ingredient_categories: { RED: [], ORANGE: [], UNKNOWN: [], YELLOW: ["natural vanilla extract. may contain hazelnuts and almonds"], GREEN: ["sugar", "wheat flour"] },
};

let state;
let openAuthModal;
let verdictRequests;   // [{ url, profile, respond(body, status) }]

function setMode(id) { page.localStorage.setItem("JAIN_PROFILE", id); }
function history() { return JSON.parse(page.store.JAIN_HISTORY || "[]"); }
function shown() {
  return {
    status: page.el("statusLabel").textContent,
    mode: page.el("modeChip").textContent,
    sentence: page.el("explainText").textContent,
    profile: state.displayedProfile,
  };
}
/** Let queued microtasks (awaits inside fetchVerdict) run. */
async function settle() { for (let i = 0; i < 12; i++) await Promise.resolve(); }

beforeEach(() => {
  page.localStorage.clear();
  page.localStorage.setItem("JAIN_CONSENT", JSON.stringify({
    version: CONSENT_VERSION, ts: "2026-12-09T00:00:00Z", essential: true, thirdParty: false,
  }));
  clearVerdictCache();
  state = {
    inFlight: false, scanLocked: false, requestId: 0, verdictFailsafeTimer: null,
    currentBarcode: "", displayedSource: "", displayedProfile: "", displayedData: null,
    displayedOpts: null, lastLookup: null,
  };
  openAuthModal = vi.fn();
  initVerdict({ state, openAuthModal, renderHistory: () => {}, onNeedConsent: () => {} });
  page.el("resultSection").classList.add("hidden");
  page.el("messageBox").replaceChildren();

  verdictRequests = [];
  vi.stubGlobal("fetch", vi.fn((url) => {
    const u = new URL(String(url));
    if (u.pathname === "/v1/verdict") {
      const d = deferred();
      verdictRequests.push({
        url: u, profile: u.searchParams.get("profile"),
        respond: (body, status = 200) => d.resolve(jsonResponse(body, status)),
      });
      return d.promise;
    }
    if (u.pathname === "/v1/alternatives") {
      altRequests.push(u.searchParams.get("profile"));
      return Promise.resolve(jsonResponse({ alternatives: [], based_on: null }));
    }
    return Promise.resolve(jsonResponse({}));
  }));
  altRequests = [];
});
let altRequests = [];

describe("a mode change while a lookup is loading", () => {
  it("never shows the old mode's answer under the new mode's name", async () => {
    setMode("everyday_jain");
    const lookup = fetchVerdict(TWIX);
    await settle();
    expect(verdictRequests).toHaveLength(1);
    expect(verdictRequests[0].profile).toBe("everyday_jain");

    // The user taps Temple while the Everyday request is still out.
    setMode("temple_mode");
    verdictRequests[0].respond(TWIX_EVERYDAY);
    await settle();

    // The Everyday answer is NOT on screen under any name, and is not saved.
    expect(page.el("statusLabel").textContent).not.toBe("Jain-friendly");
    expect(history()).toEqual([]);

    // A check in the new mode was sent by itself.
    expect(verdictRequests).toHaveLength(2);
    expect(verdictRequests[1].profile).toBe("temple_mode");
    verdictRequests[1].respond(TWIX_TEMPLE);
    await lookup;
    await settle();

    expect(shown()).toEqual({
      status: "Jain-restricted",
      mode: "Temple mode",
      sentence: "Contains vanilla extract, which is made with alcohol, not allowed in Temple mode.",
      profile: "temple_mode",
    });
  });

  it("saves the history entry under the mode that was actually checked", async () => {
    setMode("everyday_jain");
    const lookup = fetchVerdict(TWIX);
    await settle();
    setMode("temple_mode");
    verdictRequests[0].respond(TWIX_EVERYDAY);
    await settle();
    verdictRequests[1].respond(TWIX_TEMPLE);
    await lookup;
    await settle();

    const rows = history();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ barcode: TWIX, profile: "temple_mode", status: "YELLOW" });
    expect(rows[0].verdictData.profile).toBe("temple_mode");
    // The fake green that used to be stored: GREEN filed under Temple.
    expect(rows.some(r => r.status === "GREEN" && r.profile === "temple_mode")).toBe(false);
  });

  it("caches each answer under its own mode, so neither can come back mislabelled", async () => {
    setMode("everyday_jain");
    const lookup = fetchVerdict(TWIX);
    await settle();
    setMode("temple_mode");
    verdictRequests[0].respond(TWIX_EVERYDAY);
    await settle();
    verdictRequests[1].respond(TWIX_TEMPLE);
    await lookup;
    await settle();

    // Temple again: from the session cache, still restricted.
    await fetchVerdict(TWIX);
    expect(verdictRequests).toHaveLength(2);
    expect(shown().status).toBe("Jain-restricted");
    expect(shown().mode).toBe("Temple mode");

    // Back to Everyday: the Everyday answer, labelled Everyday.
    setMode("everyday_jain");
    await fetchVerdict(TWIX);
    expect(verdictRequests).toHaveLength(2);
    expect(shown()).toMatchObject({ status: "Jain-friendly", mode: "Everyday mode", profile: "everyday_jain" });
  });

  it("asks for alternatives in the mode of the verdict on screen", async () => {
    setMode("everyday_jain");
    const lookup = fetchVerdict(TWIX);
    await settle();
    setMode("temple_mode");
    verdictRequests[0].respond(TWIX_EVERYDAY);
    await settle();
    verdictRequests[1].respond(TWIX_TEMPLE);
    await lookup;
    await settle();
    expect(altRequests).toEqual(["temple_mode"]);
  });

  it("follows two quick mode taps to the last one", async () => {
    setMode("everyday_jain");
    const lookup = fetchVerdict(TWIX);
    await settle();
    setMode("paryushan_mode");
    setMode("temple_mode");
    verdictRequests[0].respond(TWIX_EVERYDAY);
    await settle();
    expect(verdictRequests.map(r => r.profile)).toEqual(["everyday_jain", "temple_mode"]);
    verdictRequests[1].respond(TWIX_TEMPLE);
    await lookup;
    await settle();
    expect(shown().mode).toBe("Temple mode");
    expect(shown().status).toBe("Jain-restricted");
  });

  it("refuses an answer the server computed for a different mode than asked", async () => {
    setMode("temple_mode");
    const lookup = fetchVerdict(TWIX);
    await settle();
    verdictRequests[0].respond(TWIX_EVERYDAY); // says profile: everyday_jain
    await lookup;
    await settle();
    expect(page.el("statusLabel").textContent).not.toBe("Jain-friendly");
    expect(history()).toEqual([]);
    expect(page.el("messageBox").textContent).toMatch(/Something went wrong/);
  });
});

describe("the mode is read once per lookup", () => {
  it("an ordinary lookup is labelled with the mode it asked for", async () => {
    setMode("temple_mode");
    const lookup = fetchVerdict(TWIX);
    await settle();
    verdictRequests[0].respond(TWIX_TEMPLE);
    await lookup;
    expect(verdictRequests[0].profile).toBe("temple_mode");
    expect(shown()).toMatchObject({ status: "Jain-restricted", mode: "Temple mode", profile: "temple_mode" });
    expect(shareDetailsFor(state.displayedData, state.displayedProfile, state.currentBarcode)).toMatchObject({
      statusLabel: "Jain-restricted", modeLabel: "Temple", profileId: "temple_mode",
      summary: "Contains vanilla extract, which is made with alcohol, not allowed in Temple mode.",
    });
  });
});

describe("a shared link", () => {
  it("is shown in the link's mode without changing the reader's saved mode", async () => {
    setMode("everyday_jain");
    const lookup = fetchVerdict(TWIX, null, { profile: "temple_mode", shared: true });
    await settle();
    expect(verdictRequests[0].profile).toBe("temple_mode");
    verdictRequests[0].respond(TWIX_TEMPLE);
    await lookup;
    await settle();

    expect(shown()).toMatchObject({ status: "Jain-restricted", mode: "Temple mode", profile: "temple_mode" });
    expect(page.store.JAIN_PROFILE).toBe("everyday_jain");
    const notes = page.el("verdictNotes").textContent;
    expect(notes).toContain("Shown in Temple mode, from the link. Your mode is Everyday.");
    expect(notes).toContain("Show in Everyday mode");
    // Only one request: a pinned view is not "corrected" to the saved mode.
    expect(verdictRequests).toHaveLength(1);
  });

  it("is put to the server even when the local count says no free scans are left", async () => {
    setMode("everyday_jain");
    page.localStorage.setItem(FREE_SCAN_KEY, JSON.stringify({ date: todayKey(), count: 3 }));
    const lookup = fetchVerdict(TWIX, null, { profile: "temple_mode", shared: true });
    await settle();
    expect(verdictRequests).toHaveLength(1);
    verdictRequests[0].respond(TWIX_TEMPLE);
    await lookup;
    expect(shown().status).toBe("Jain-restricted");
    expect(openAuthModal).not.toHaveBeenCalled();
  });

  it("shows an inline wall naming the barcode when the server refuses, and opens no sign-in sheet", async () => {
    setMode("everyday_jain");
    const lookup = fetchVerdict(TWIX, null, { profile: "temple_mode", shared: true });
    await settle();
    verdictRequests[0].respond({
      error: "AUTH_REQUIRED",
      message: "You've used today's 3 free scans. Sign in to keep scanning, or come back tomorrow.",
    }, 401);
    await lookup;
    await settle();
    const wall = page.el("messageBox").textContent;
    expect(wall).toContain(`Someone shared a product with you (barcode ${TWIX}).`);
    expect(wall).toContain("You've used today's 3 free scans.");
    expect(wall).toContain("Sign in");
    expect(openAuthModal).not.toHaveBeenCalled();
    expect(page.store.JAIN_PROFILE).toBe("everyday_jain");
  });
});

describe("the free-scan wall", () => {
  it("is inline, opens no sign-in sheet, and keeps the result that was on screen", async () => {
    setMode("everyday_jain");
    const first = fetchVerdict(TWIX);
    await settle();
    verdictRequests[0].respond({ ...TWIX_EVERYDAY, scans_remaining: 0 });
    await first;
    await settle();
    expect(shown().status).toBe("Jain-friendly");
    expect(page.el("scanAllowanceNote").textContent).toContain("That was your last free scan today. Sign in to keep scanning.");

    // A fourth product: refused before any request is made.
    await fetchVerdict("8906010501570");
    expect(verdictRequests).toHaveLength(1);
    expect(openAuthModal).not.toHaveBeenCalled();
    expect(page.el("messageBox").textContent).toContain("You've used today's 3 free scans.");
    // The Twix result is still there.
    expect(shown().status).toBe("Jain-friendly");
    expect(state.currentBarcode).toBe(TWIX);
    expect(page.el("resultSection").classList.contains("hidden")).toBe(false);

    // The Sign in button in the wall is what opens the sheet.
    const btn = page.el("messageBox").descendants().find(e => e.tagName === "BUTTON");
    btn.click();
    expect(openAuthModal).toHaveBeenCalledTimes(1);
  });

  it("puts the previous result back when the server refuses a new lookup", async () => {
    setMode("everyday_jain");
    const first = fetchVerdict(TWIX);
    await settle();
    verdictRequests[0].respond({ ...TWIX_EVERYDAY, scans_remaining: 2 });
    await first;
    await settle();

    const second = fetchVerdict("8906010501570");
    await settle();
    verdictRequests[1].respond({ error: "AUTH_REQUIRED", message: "You've used today's 3 free scans. Sign in to keep scanning, or come back tomorrow." }, 401);
    await second;
    await settle();

    expect(openAuthModal).not.toHaveBeenCalled();
    expect(state.currentBarcode).toBe(TWIX);
    expect(shown()).toMatchObject({ status: "Jain-friendly", mode: "Everyday mode" });
    // Restoring is not a new scan: still one history row.
    expect(history()).toHaveLength(1);
  });
});
