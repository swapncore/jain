/**
 * domain.test.js — the move from jain.swapncore.com to jaini.shallweai.com.
 * Static guards on the files Pages serves, plus the share-link builder.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(join(ROOT, f), "utf8");
const NEW = "https://jaini.shallweai.com";

describe("static files name the new host", () => {
  it("CNAME is exactly the new host", () => {
    expect(read("CNAME").trim()).toBe("jaini.shallweai.com");
  });
  it("every page's canonical and og:url is on the new host", () => {
    const pages = readdirSync(ROOT).filter((f) => f.endsWith(".html") && f !== "404.html");
    expect(pages.length).toBeGreaterThan(5);
    for (const f of pages) {
      const html = read(f);
      const canon = html.match(/rel="canonical" href="([^"]+)"/)?.[1];
      expect(canon, f).toMatch(new RegExp("^" + NEW));
      const ogUrl = html.match(/property="og:url"\s+content="([^"]+)"/)?.[1];
      expect(ogUrl, f).toBe(canon);
      expect(html.match(/og:image"\s+content="([^"]+)"/)?.[1], f).toBe(NEW + "/logo.png");
    }
  });
  it("sitemap and robots are on the new host only", () => {
    const sm = read("sitemap.xml");
    expect([...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].every((m) => m[1].startsWith(NEW + "/"))).toBe(true);
    expect(read("robots.txt")).toContain(`Sitemap: ${NEW}/sitemap.xml`);
  });
  it("no page still points at the old host or the old mailbox", () => {
    for (const f of readdirSync(ROOT).filter((f) => /\.(html|js|json|xml|txt)$/.test(f) && !/package/.test(f))) {
      const t = read(f);
      expect(t, f).not.toContain("jain.swapncore.com");
      expect(t, f).not.toContain("hello@swapncore.com");
    }
  });
  it("universal link files still parse and keep the app identity", () => {
    const aasa = JSON.parse(read(".well-known/apple-app-site-association"));
    expect(aasa.applinks.details[0].appIDs).toEqual(["XVD66LAV3K.com.swapncore.jaini"]);
    const al = JSON.parse(read(".well-known/assetlinks.json"));
    expect(al[0].target.package_name).toBe("com.swapncore.jaini");
  });
  it("service worker cache name was bumped past v22", () => {
    const n = Number(read("sw.js").match(/CACHE_NAME = "jaini-v(\d+)"/)[1]);
    expect(n).toBeGreaterThanOrEqual(23);
  });
});

describe("getShareUrl", () => {
  const build = async (origin) => {
    vi.resetModules();
    vi.stubGlobal("window", { location: { origin, pathname: "/" } });
    return (await import("../lib/share.js")).getShareUrl;
  };
  it("uses the new host on the new host", async () => {
    expect((await build(NEW))("5000159459228", "temple_mode")).toBe(`${NEW}/?b=5000159459228&p=temple_mode`);
  });
  it("rewrites the old host to the new one", async () => {
    expect((await build("https://jain.swapncore.com"))("5000159459228")).toBe(`${NEW}/?b=5000159459228`);
  });
  it("keeps localhost for development", async () => {
    expect((await build("http://localhost:5173"))("5000159459228")).toBe("http://localhost:5173/?b=5000159459228");
  });
});
