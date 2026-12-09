// Hand an emailed sign-in link to the iPhone app.
//
// Someone who asked for a link inside the app taps it in Mail and lands on the
// website, which then asks them to retype their email: a dead end. The website
// cannot tell whether the app is installed, but it can tell WHERE the link was
// asked for: the website remembers the email it sent a link to, the app does
// not. So an iPhone visitor with a sign-in link and no remembered web email
// almost certainly started in the app, and is offered it first.
//
// The app already finishes a sign-in from any URL that carries Firebase's
// sign-in parameters (apiKey, oobCode, mode=signIn), so we pass it the same
// query string on its own scheme. Nothing else about the link changes.

export function isIosBrowser(ua) {
  return /iPhone|iPad|iPod/.test(ua || "");
}

/** jaini://auth?<the link's own query string>, or null if there is nothing to pass. */
export function appSignInUrl(href) {
  const q = String(href || "").split("#")[0].split("?")[1];
  if (!q || !/(^|&)oobCode=/.test(q)) return null;
  const params = q.split("&").filter((p) => p && !/^web=/.test(p)).join("&");
  return `jaini://auth?${params}`;
}

/**
 * Offer the app when: an iPhone, a sign-in link, no email remembered by the
 * website (so the link was not asked for here), and the visitor has not
 * already chosen to finish on the web (?web=1).
 */
export function shouldOfferApp({ ua, href, hasWebEmail }) {
  if (!isIosBrowser(ua)) return false;
  if (hasWebEmail) return false;
  if (/[?&]web=1(&|$)/.test(String(href || "").split("#")[0])) return false;
  return appSignInUrl(href) !== null;
}

/** The same link with ?web=1, so "finish here instead" skips the handover. */
export function webFinishUrl(href) {
  const base = String(href || "").split("#")[0];
  return base + (base.includes("?") ? "&" : "?") + "web=1";
}
