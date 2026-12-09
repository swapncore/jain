import { describe, it, expect } from "vitest";
import { appSignInUrl, shouldOfferApp, webFinishUrl, isIosBrowser } from "../src/applink.js";

const LINK = "https://jaini.shallweai.com/?apiKey=AIza&oobCode=abc123&mode=signIn&lang=en";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15";

describe("handing a sign-in link to the app", () => {
  it("passes the link's own parameters to the app scheme", () => {
    expect(appSignInUrl(LINK)).toBe("jaini://auth?apiKey=AIza&oobCode=abc123&mode=signIn&lang=en");
  });
  it("returns null when the page is not a sign-in link", () => {
    expect(appSignInUrl("https://jaini.shallweai.com/")).toBeNull();
    expect(appSignInUrl("https://jaini.shallweai.com/?b=0049000006346")).toBeNull();
    expect(appSignInUrl("")).toBeNull();
  });
  it("never forwards the web=1 flag or a fragment", () => {
    expect(appSignInUrl(LINK + "&web=1#x")).not.toMatch(/web=1/);
  });
  it("offers the app on an iPhone when the website did not send the link", () => {
    expect(shouldOfferApp({ ua: IPHONE, href: LINK, hasWebEmail: false })).toBe(true);
  });
  it("finishes on the web when the website sent the link (it remembers the email)", () => {
    expect(shouldOfferApp({ ua: IPHONE, href: LINK, hasWebEmail: true })).toBe(false);
  });
  it("does not offer the app on desktop, Android or when the visitor chose the web", () => {
    expect(shouldOfferApp({ ua: MAC, href: LINK, hasWebEmail: false })).toBe(false);
    expect(shouldOfferApp({ ua: "Mozilla/5.0 (Linux; Android 14)", href: LINK, hasWebEmail: false })).toBe(false);
    expect(shouldOfferApp({ ua: IPHONE, href: webFinishUrl(LINK), hasWebEmail: false })).toBe(false);
  });
  it("detects iOS browsers", () => {
    expect(isIosBrowser(IPHONE)).toBe(true);
    expect(isIosBrowser(MAC)).toBe(false);
  });
  it("builds the finish-on-web link", () => {
    expect(webFinishUrl(LINK)).toBe(LINK + "&web=1");
    expect(webFinishUrl("https://jaini.shallweai.com/")).toBe("https://jaini.shallweai.com/?web=1");
  });
});
