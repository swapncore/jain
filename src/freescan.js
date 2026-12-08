/**
 * freescan.js — Anonymous free-scan accounting.
 *
 * Kept DOM-free and side-effect-free apart from localStorage so the policy can
 * be unit-tested directly.
 *
 * THE RULE: only a real server lookup costs a free scan. Rendering a verdict is
 * NOT the same thing as fetching one — cached session hits, Recent-scans
 * clicks and community submissions all render without a lookup, and used to
 * burn the allowance. An anonymous user who scanned one product and re-opened
 * it twice was locked out after a single scan.
 *
 * The server's own count is authoritative when it sends one; local counting is
 * a fallback for when it does not.
 */

export const FREE_SCAN_KEY = "JAINI_FREE_SCANS";
// Business rule: 3 free lookups per day for anonymous users. Do not change
// here without a product decision (the backend enforces the same number).
export const FREE_SCAN_LIMIT = 3;

/** Local calendar day, "YYYY-MM-DD". Injectable clock for tests. */
export function todayKey(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * The counter is stored WITH the day it belongs to: {"date":"2026-12-08","count":2}.
 *
 * It used to be a bare number that nothing ever reset, so the "3 free scans a
 * day" allowance became a permanent lockout after the third scan: the
 * pre-flight gate in verdict.js blocked before the server (which does reset
 * daily) was even asked. A record from an earlier day, or a legacy bare
 * number with no date, now reads as zero.
 */
function readRecord(now) {
  try {
    const raw = localStorage.getItem(FREE_SCAN_KEY);
    if (!raw) return { date: todayKey(now), count: 0 };
    const rec = JSON.parse(raw);
    if (!rec || typeof rec !== "object" || rec.date !== todayKey(now)) {
      return { date: todayKey(now), count: 0 };
    }
    const n = parseInt(rec.count, 10);
    return { date: rec.date, count: Number.isFinite(n) && n > 0 ? n : 0 };
  } catch { return { date: todayKey(now), count: 0 }; }
}

export function getFreeScanCount(now = new Date()) {
  return readRecord(now).count;
}

export function setFreeScanCount(count, now = new Date()) {
  const c = Math.max(0, Number.isFinite(count) ? count : 0);
  try {
    localStorage.setItem(FREE_SCAN_KEY, JSON.stringify({ date: todayKey(now), count: c }));
  } catch { /* storage disabled */ }
  return c;
}

export function incrementFreeScanCount(now = new Date()) {
  return setFreeScanCount(getFreeScanCount(now) + 1, now);
}

/** Free scans left today, from the local mirror of the server's count. */
export function freeScansRemaining(now = new Date()) {
  return Math.max(0, FREE_SCAN_LIMIT - getFreeScanCount(now));
}

/**
 * Read the server's authoritative remaining-scan signal from a /v1/verdict
 * response.
 *
 * The X-RateLimit-Remaining header is checked first (that is what the mobile
 * clients read), but the header is not currently emitted by the backend and
 * would additionally need Access-Control-Expose-Headers to be readable
 * cross-origin — so the JSON body's `scans_remaining` is the field that
 * actually carries the number today. Both are supported; null means the
 * server said nothing and local counting should take over.
 *
 * @returns {number|null}
 */
export function readServerScansRemaining(resp, data) {
  const raw = resp?.headers?.get?.("X-RateLimit-Remaining");
  if (raw != null && String(raw).trim() !== "") {
    const n = parseInt(raw, 10);
    if (Number.isFinite(n)) return Math.max(0, n);
  }
  if (typeof data?.scans_remaining === "number" && Number.isFinite(data.scans_remaining)) {
    return Math.max(0, data.scans_remaining);
  }
  return null;
}

/**
 * Record that one real server lookup happened and return how many free scans
 * remain. Call this ONLY after the network actually answered with a verdict.
 *
 * @param {number|null} serverRemaining - from readServerScansRemaining()
 * @returns {number} remaining free scans
 */
export function recordServerLookup(serverRemaining = null) {
  if (serverRemaining != null) {
    const remaining = Math.max(0, Math.min(FREE_SCAN_LIMIT, serverRemaining));
    // Mirror the server's number locally so the pre-flight gate agrees with
    // the backend instead of drifting from it.
    setFreeScanCount(FREE_SCAN_LIMIT - remaining);
    return remaining;
  }
  return Math.max(0, FREE_SCAN_LIMIT - incrementFreeScanCount());
}

/** True when an anonymous user has no free scans left TODAY. */
export function isFreeScanExhausted(now = new Date()) {
  return getFreeScanCount(now) >= FREE_SCAN_LIMIT;
}
