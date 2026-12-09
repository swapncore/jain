/**
 * alternatives.js — Alternatives fetching and display.
 *
 * When a product is RED, ORANGE, or YELLOW, fetches verified alternative
 * products and renders each as a link OUT to that exact product on
 * Amazon (a verified product page when available, otherwise a precise search
 * that lands on that specific product). Alternatives never re-scan inside the
 * app, and every rendered item has a working outbound link — items the backend
 * could not build a real Amazon link for are dropped, never shown as dead links.
 */

import { show, hide } from "./ui.js";
import { fetchWithTimeout, getApiBase, getClientId, REQUEST_TIMEOUT_MS, ENDPOINTS } from "./api.js";
import { getActiveProfile } from "./profile.js";
import { PROFILE_DEFAULT } from "./config.js";
import { profileLabelFor } from "./verdictcopy.js";
import { sanitizeText } from "./sanitize.js";

// The disclosure has to be true of the links actually shown: only a link that
// carries an Amazon Associates tag can earn anything.
const DISCLOSURE_AFFILIATE =
  "Affiliate links. We may earn a commission, which never affects the verdict.";
const DISCLOSURE_PLAIN =
  "These links open the product on Amazon. They never affect the verdict.";

/** True when the URL carries an Amazon Associates tag. */
export function isAffiliateUrl(url) {
  try { return !!new URL(url).searchParams.get("tag"); } catch { return false; }
}

export function disclosureFor(alts) {
  return (alts || []).some(a => isAffiliateUrl(a.affiliate_url)) ? DISCLOSURE_AFFILIATE : DISCLOSURE_PLAIN;
}

/**
 * The badge on each alternative. The catalogue is verified, but today the
 * server returns the same items whatever mode was asked for, so the badge
 * must not say "Jain-friendly" (a claim about the reader's mode). It will,
 * once the response says which mode the items were checked in: the server
 * signals that with `checked_profile` equal to the profile requested.
 */
export function alternativeBadge(data, profile) {
  return data?.checked_profile && data.checked_profile === profile
    ? `Jain-friendly in ${profileLabelFor(profile)} mode`
    : "Verified alternative";
}

/** A line for stricter modes, where the items have not been checked. */
export function alternativesModeNote(data, profile) {
  if (data?.checked_profile && data.checked_profile === profile) return "";
  if (!profile || profile === PROFILE_DEFAULT) return "";
  return `Not yet checked for ${profileLabelFor(profile)} mode. Read the label first.`;
}

// Tiny external-link glyph (opens on Amazon). Hardcoded path data only.
const EXTERNAL_ICON =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>';

/**
 * Fetch and render alternatives for the given barcode/status.
 *
 * Only fires on a rejected verdict (RED/ORANGE/YELLOW). Each alternative links
 * out to Amazon in a new tab; nothing is rendered on a GREEN/UNKNOWN verdict.
 *
 * @param {string} barcode
 * @param {string} status
 * @param {number} requestId - current request ID for stale-check
 * @param {Function} getRequestId - returns current state.requestId
 * @param {string} [profileId] - the mode the verdict on screen was checked in.
 *        Always passed by the result card: re-reading the active mode here
 *        could ask for alternatives in a different mode than the verdict.
 */
export async function fetchAndRenderAlternatives(barcode, status, requestId, getRequestId, profileId) {
  const section = document.getElementById("alternativesSection");
  const list = document.getElementById("alternativesList");
  const brandEl = document.getElementById("alternativesBrand");
  const disclosureEl = document.getElementById("alternativesDisclosure");

  if (status !== "RED" && status !== "ORANGE" && status !== "YELLOW") {
    hideAlternatives();
    return;
  }
  if (!section || !list) return;

  const profile = profileId || getActiveProfile();
  const url = new URL(`${getApiBase()}${ENDPOINTS.alternatives}`);
  url.searchParams.set("barcode", barcode);
  url.searchParams.set("profile", profile);

  try {
    const resp = await fetchWithTimeout(url.toString(), {
      headers: { "X-Client-Id": getClientId() }
    }, REQUEST_TIMEOUT_MS);
    if (!resp.ok) return;
    const data = await resp.json();

    // Only alternatives with a real, safe outbound Amazon link are shown. No
    // dead "#" hrefs, no in-app re-scan links.
    const alts = (data.alternatives || []).filter(
      a => typeof a.affiliate_url === "string" && a.affiliate_url.startsWith("https://")
    );
    if (!alts.length) return;

    if (requestId !== getRequestId()) return;

    list.replaceChildren();
    const label = alternativeBadge(data, profile);
    alts.forEach(a => {

      const li = document.createElement("li");
      li.className = "alternatives-item";

      // Anchor OUT to the exact product on Amazon — never an in-app re-scan.
      const link = document.createElement("a");
      link.className = "alt-link";
      // click_url (our domain) logs the tap, then redirects to the tagged product
      // page; fall back to the direct link for any response that lacks it.
      link.href = (typeof a.click_url === "string" && a.click_url.startsWith("https://")) ? a.click_url : a.affiliate_url;
      link.target = "_blank";
      link.rel = "noopener noreferrer sponsored";
      link.setAttribute("aria-label", `Shop ${sanitizeText(a.product_name)} on Amazon (opens in a new tab)`);

      // Product thumbnail (or a neutral placeholder tile when we have no image
      // for this item, so every row is the same shape). A broken image URL
      // falls back to the placeholder rather than showing a torn-image glyph.
      const thumb = document.createElement("span");
      thumb.className = "alt-thumb";
      if (a.image_url && /^https:\/\//.test(a.image_url)) {
        const im = document.createElement("img");
        im.className = "alt-thumb-img";
        im.src = a.image_url;
        im.alt = "";
        im.loading = "lazy";
        im.referrerPolicy = "no-referrer";
        im.addEventListener("error", () => { thumb.classList.add("alt-thumb--empty"); im.remove(); });
        thumb.appendChild(im);
      } else {
        thumb.classList.add("alt-thumb--empty");
      }

      // Full name on top (wraps to two lines: the end of the name is the part
      // that says what the product is); a meta line pairs the badge with the brand.
      const body = document.createElement("span");
      body.className = "alt-body";

      const name = document.createElement("span");
      name.className = "alt-name";
      name.textContent = sanitizeText(a.product_name) || "View on Amazon";
      body.appendChild(name);

      const meta = document.createElement("span");
      meta.className = "alt-meta";
      const badge = document.createElement("span");
      badge.className = "alt-badge alt-badge--verified";
      badge.textContent = label;
      meta.appendChild(badge);
      if (a.brand) {
        const brandSpan = document.createElement("span");
        brandSpan.className = "alt-brand";
        brandSpan.textContent = sanitizeText(a.brand);
        meta.appendChild(brandSpan);
      }
      body.appendChild(meta);

      link.appendChild(thumb);
      link.appendChild(body);

      const cta = document.createElement("span");
      cta.className = "alt-cta";
      cta.innerHTML = EXTERNAL_ICON; // hardcoded glyph only
      const ctaText = document.createElement("span");
      ctaText.className = "alt-cta-text";
      ctaText.textContent = "Amazon";
      cta.appendChild(ctaText);
      link.appendChild(cta);

      li.appendChild(link);
      list.appendChild(li);
    });

    if (disclosureEl) {
      disclosureEl.textContent = [disclosureFor(alts), alternativesModeNote(data, profile)]
        .filter(Boolean).join(" ");
    }

    if (brandEl) {
      brandEl.textContent = (data.based_on === "brand" && alts[0]?.brand)
        ? `from ${sanitizeText(alts[0].brand)}`
        : "";
    }
    show(section);
  } catch { /* fire-and-forget: alternatives are non-critical */ }
}

export function hideAlternatives() {
  const section = document.getElementById("alternativesSection");
  const list = document.getElementById("alternativesList");
  const brandEl = document.getElementById("alternativesBrand");
  hide(section);
  if (list) list.replaceChildren();
  if (brandEl) brandEl.textContent = "";
}
