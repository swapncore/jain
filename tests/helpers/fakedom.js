/**
 * fakedom.js — the smallest stand-in for a browser that lets the real
 * src/verdict.js run under Node, so lookups can be tested end to end
 * (request, cache key, card, history entry) without a DOM library.
 *
 * Elements are created on demand by id and remember what was written to them
 * (textContent, classes, children), which is all the tests read back.
 */
import { vi } from "vitest";

class FakeClassList {
  constructor(el) { this.el = el; this.set = new Set(); }
  _sync() { this.el._className = [...this.set].join(" "); }
  add(...c) { c.forEach(x => this.set.add(x)); this._sync(); }
  remove(...c) { c.forEach(x => this.set.delete(x)); this._sync(); }
  contains(c) { return this.set.has(c); }
  toggle(c, on) {
    const want = on === undefined ? !this.set.has(c) : !!on;
    if (want) this.set.add(c); else this.set.delete(c);
    this._sync();
    return want;
  }
}

export class FakeElement {
  constructor(tag = "div", id = "") {
    this.tagName = String(tag).toUpperCase();
    this.id = id;
    this.children = [];
    this.attrs = {};
    this.dataset = {};
    this.style = {};
    this.listeners = {};
    this._text = "";
    this._className = "";
    this.classList = new FakeClassList(this);
    this.value = "";
    this.disabled = false;
    this.open = false;
    this.parentNode = null;
  }
  get className() { return this._className; }
  set className(v) {
    this.classList.set = new Set(String(v).split(/\s+/).filter(Boolean));
    this._className = String(v);
  }
  get textContent() {
    return this._text + this.children.map(c => (typeof c === "string" ? c : c.textContent)).join("");
  }
  set textContent(v) { this._text = String(v ?? ""); this.children = []; }
  get innerHTML() { return this._html || ""; }
  set innerHTML(v) { this._html = String(v); this.children = []; this._text = ""; }
  get childElementCount() { return this.children.filter(c => typeof c !== "string").length; }
  get nextSibling() { return null; }
  append(...nodes) { nodes.forEach(n => this.appendChild(n)); }
  appendChild(n) {
    if (n && typeof n === "object") n.parentNode = this;
    this.children.push(n?.nodeType === 3 ? n.data : n);
    return n;
  }
  insertBefore(n) { return this.appendChild(n); }
  replaceChildren(...nodes) { this.children = []; this._text = ""; this._html = ""; this.append(...nodes); }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener() {}
  click() { (this.listeners.click || []).forEach(fn => fn({ stopPropagation() {}, preventDefault() {} })); }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  contains() { return false; }
  closest() { return null; }
  focus() {}
  scrollIntoView() {}
  /** Every descendant element, depth first. */
  descendants() {
    const out = [];
    for (const c of this.children) {
      if (typeof c === "string") continue;
      out.push(c, ...c.descendants());
    }
    return out;
  }
}

/** Install globals. Returns handles the tests use to read the page back. */
export function installFakeDom({ hostname = "jaini.shallweai.com" } = {}) {
  const byId = new Map();
  const store = {};
  const localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    clear: () => { Object.keys(store).forEach(k => delete store[k]); },
  };
  const el = (id) => {
    if (!byId.has(id)) byId.set(id, new FakeElement("div", id));
    return byId.get(id);
  };
  const document = {
    body: new FakeElement("body"),
    documentElement: new FakeElement("html"),
    activeElement: null,
    getElementById: (id) => el(id),
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (_ns, tag) => new FakeElement(tag),
    createTextNode: (data) => ({ nodeType: 3, data: String(data) }),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    contains: () => false,
  };
  const window = {
    location: { hostname, origin: `https://${hostname}`, pathname: "/", search: "" },
    matchMedia: () => ({ matches: true }),
    crypto: { randomUUID: () => "00000000-0000-4000-8000-000000000000" },
  };
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", window);
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("requestAnimationFrame", (fn) => { fn(); return 0; });
  return { el, store, localStorage, document, window };
}

/** A promise you resolve by hand: lets a test hold a request "in flight". */
export function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** A fetch Response stand-in. */
export function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
  };
}
