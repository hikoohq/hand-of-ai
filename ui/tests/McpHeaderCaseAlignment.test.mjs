import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));

async function bundleMod(contents) {
  const tmp = await mkdtemp(join(tmpdir(), "hand-w401-"));
  const outfile = join(tmp, "bundle.cjs");
  const require = createRequire(import.meta.url);
  const reactRoot = dirname(require.resolve("react/package.json"));
  const reactDomRoot = dirname(require.resolve("react-dom/package.json"));
  await build({
    bundle: true,
    format: "cjs",
    platform: "node",
    outfile,
    jsx: "automatic",
    logLevel: "silent",
    alias: { react: reactRoot, "react-dom": reactDomRoot },
    define: { "process.env.NODE_ENV": '"development"' },
    stdin: { resolveDir: TEST_DIR, loader: "tsx", contents },
  });
  return { mod: require(outfile), cleanup: () => rm(tmp, { recursive: true, force: true }) };
}

test("W4-01 model: HTTP/SSE header keys match case-insensitively, reject case duplicates, and preserve staged secrets/clears while keeping stdio env case-sensitive", async (t) => {
  const { mod, cleanup } = await bundleMod(`
    export { i18n } from "@hikoo-core/ai-weaver-ui";
    export { credentialKeys } from "../src/hand-types.ts";
    export {
      buildMcpDraftBindings,
      buildMcpFormPayload,
      buildMcpUpdatePayload,
      countMissingMcpSecrets,
    } from "../src/resource-identity-model.ts";
  `);
  t.after(cleanup);

  const prevLocale = mod.i18n.get();
  t.after(() => mod.i18n.set(prevLocale));

  // Duplicate case-variant HTTP headers are rejected in both zh-CN and en; stdio env stays case-sensitive.
  assert.deepEqual(mod.credentialKeys("TOKEN\ntoken"), ["TOKEN", "token"]);
  assert.deepEqual(mod.credentialKeys("Authorization\nAuthorization", { caseInsensitive: true }), ["Authorization"]);
  mod.i18n.set("zh-CN");
  assert.throws(() => mod.credentialKeys("Authorization\nauthorization", { caseInsensitive: true }), /不区分大小写/);
  mod.i18n.set("en");
  assert.throws(() => mod.credentialKeys("Authorization\nauthorization", { caseInsensitive: true }), /case-insensitive/i);
  mod.i18n.set("zh-CN");

  // HTTP/SSE case-only rename preserves canonical stored binding, configured state, and 0 missing count.
  const existingHeaders = [
    { key: "Authorization", secret: true, configured: true, hint: "" },
    { key: "X-Custom", secret: false, publicValue: "v1" },
    { key: "X-Keep", secret: false, publicValue: "keep" },
  ];
  const renamedRows = mod.buildMcpDraftBindings(
    [],
    existingHeaders,
    { transport: "http", envText: "", headersText: "authorization\nx-custom" },
    false,
  );
  assert.deepEqual(
    renamedRows.map((r) => [r.key, r.secret, r.configured]),
    [
      ["X-Keep", false, undefined],
      ["Authorization", true, true],
      ["x-custom", true, false],
    ],
  );
  assert.equal(mod.countMissingMcpSecrets(renamedRows, {}, []), 1);
  assert.equal(mod.countMissingMcpSecrets(renamedRows, { "X-CUSTOM": "new-secret" }, []), 0);
  assert.equal(mod.countMissingMcpSecrets(renamedRows, {}, ["authorization"]), 2);

  // SSE also matches case-insensitively.
  const sseRows = mod.buildMcpDraftBindings(
    [],
    [{ key: "X-API-Key", secret: true, configured: true, hint: "" }],
    { transport: "sse", envText: "", headersText: "x-api-key" },
    false,
  );
  assert.deepEqual(sseRows.map((r) => [r.key, r.configured]), [["X-API-Key", true]]);

  // stdio env remains strictly case-sensitive.
  const stdioRows = mod.buildMcpDraftBindings(
    [{ key: "API_TOKEN", secret: true, configured: true, hint: "" }],
    [],
    { transport: "stdio", envText: "api_token", headersText: "" },
    false,
  );
  assert.deepEqual(stdioRows.map((r) => [r.key, r.configured]), [["api_token", false]]);

  // buildMcpUpdatePayload preserves staged secretDrafts & clearSecretKeys across header case changes.
  const baseDraft = {
    name: "Docs MCP",
    targetId: "docs-mcp",
    transport: "http",
    command: "",
    cwd: "",
    argsText: "",
    envText: "",
    url: "https://example.invalid/mcp",
    headersText: "Authorization\nX-API-Key",
    userTags: [],
    secretDrafts: {},
    clearSecretKeys: [],
  };
  const { payload, sentHeaders } = mod.buildMcpUpdatePayload({
    entityId: "docs-mcp",
    snap: {
      ...baseDraft,
      headersText: "authorization\nx-api-key\nx-new",
      secretDrafts: { Authorization: "Bearer updated", "X-NEW": "fresh-val" },
      clearSecretKeys: ["X-API-Key"],
    },
    base: baseDraft,
    declaredKeys: ["authorization", "x-api-key", "x-new"],
  });
  assert.equal(sentHeaders, true);
  assert.deepEqual(payload.headers, ["authorization", "x-api-key", "x-new"]);
  assert.deepEqual(payload.secretValues, { authorization: "Bearer updated", "x-new": "fresh-val" });
  assert.deepEqual(payload.clearSecretKeys, ["x-api-key"]);

  // buildMcpFormPayload rejects duplicate case-variant HTTP headers and resolves staged drafts case-insensitively.
  assert.throws(
    () =>
      mod.buildMcpFormPayload({
        name: "Bad",
        targetId: "",
        userTags: [],
        transport: "http",
        command: "",
        cwd: "",
        argsText: "",
        envText: "",
        url: "https://example.invalid/mcp",
        headersText: "Authorization\nauthorization",
        secretDrafts: {},
      }),
    /不区分大小写/,
  );
  const createPayload = mod.buildMcpFormPayload({
    name: "Good",
    targetId: "",
    userTags: [],
    transport: "sse",
    command: "",
    cwd: "",
    argsText: "",
    envText: "",
    url: "https://example.invalid/sse",
    headersText: "x-api-key",
    secretDrafts: { "X-API-Key": "tok-1" },
  });
  assert.deepEqual(createPayload.headers, ["x-api-key"]);
  assert.deepEqual(createPayload.secretValues, { "x-api-key": "tok-1" });
});

test("W4-01 DOM: McpDetailView keeps configured Vault status, reads canonical key, and submits staged clears across HTTP header case rename", async (t) => {
  const { mod, cleanup } = await bundleMod(`
    import React, { act } from "react";
    import { createRoot } from "react-dom/client";
    import { PaperToastProvider, UiBridgeProvider } from "@hikoo-core/ai-weaver-ui/react";
    import { ResourceDetail } from "../src/components/ResourceDetail.tsx";
    export { React, act, createRoot, PaperToastProvider, UiBridgeProvider, ResourceDetail };
  `);
  t.after(cleanup);

  const OrigMessageChannel = globalThis.MessageChannel;
  const openChannels = [];
  globalThis.MessageChannel = class TrackedMessageChannel extends OrigMessageChannel {
    constructor() {
      super();
      openChannels.push(this);
    }
  };
  t.after(() => {
    for (const ch of openChannels) { ch.port1.close(); ch.port2.close(); }
    globalThis.MessageChannel = OrigMessageChannel;
  });

  class FakeNode {
    constructor(nodeType, nodeName, ownerDocument, text = "") {
      this.nodeType = nodeType; this.nodeName = nodeName; this.ownerDocument = ownerDocument;
      this.parentNode = null; this.childNodes = []; this._text = text;
    }
    get firstChild() { return this.childNodes[0] ?? null; }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
    get nextSibling() { if (!this.parentNode) return null; const i = this.parentNode.childNodes.indexOf(this); return i >= 0 ? (this.parentNode.childNodes[i + 1] ?? null) : null; }
    get previousSibling() { if (!this.parentNode) return null; const i = this.parentNode.childNodes.indexOf(this); return i > 0 ? (this.parentNode.childNodes[i - 1] ?? null) : null; }
    get nodeValue() { return this._text; }
    set nodeValue(v) { this._text = String(v ?? ""); }
    get textContent() { return (this.nodeType === 3 || this.nodeType === 8) ? this._text : this.childNodes.map((c) => c.textContent).join(""); }
    set textContent(v) { if (this.nodeType === 3 || this.nodeType === 8) { this._text = String(v ?? ""); return; } for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; if (v) this.appendChild(new FakeNode(3, "#text", this.ownerDocument, String(v))); }
    appendChild(child) { if (child.parentNode) child.parentNode.removeChild(child); child.parentNode = this; this.childNodes.push(child); return child; }
    insertBefore(child, ref) { if (!ref) return this.appendChild(child); if (child.parentNode) child.parentNode.removeChild(child); const i = this.childNodes.indexOf(ref); child.parentNode = this; if (i < 0) this.childNodes.push(child); else this.childNodes.splice(i, 0, child); return child; }
    removeChild(child) { const i = this.childNodes.indexOf(child); if (i >= 0) this.childNodes.splice(i, 1); child.parentNode = null; return child; }
    contains(other) { let cur = other; while (cur) { if (cur === this) return true; cur = cur.parentNode; } return false; }
  }
  class FakeElement extends FakeNode {
    constructor(tagName, ownerDocument, ns) {
      super(1, tagName.toUpperCase(), ownerDocument);
      this.tagName = tagName.toUpperCase(); this.namespaceURI = ns || "http://www.w3.org/1999/xhtml";
      this.attributes = new Map(); this.style = { setProperty(k, v) { this[k] = String(v); }, removeProperty(k) { delete this[k]; } };
      this.dataset = {}; this._value = ""; this.checked = false; this.disabled = false; this.inert = false; this._listeners = new Map();
    }
    get value() { return this._value; }
    set value(v) { this._value = String(v ?? ""); this._dirtyValue = true; }
    get defaultValue() { return this._defaultValue ?? ""; }
    set defaultValue(v) { this._defaultValue = String(v ?? ""); if (!this._dirtyValue) this._value = this._defaultValue; }
    get children() { return this.childNodes.filter((n) => n instanceof FakeElement); }
    get isConnected() { let cur = this; while (cur) { if (cur === this.ownerDocument) return true; cur = cur.parentNode; } return false; }
    get id() { return this.attributes.get("id") ?? ""; }
    set id(v) { this.attributes.set("id", String(v)); }
    get className() { return this.attributes.get("class") ?? ""; }
    set className(v) { this.attributes.set("class", String(v)); }
    get classList() {
      const read = () => new Set((this.attributes.get("class") ?? "").split(/\s+/).filter(Boolean));
      const write = (s) => { if (!s.size) this.attributes.delete("class"); else this.attributes.set("class", [...s].join(" ")); };
      return {
        contains: (n) => read().has(n),
        add: (...ns) => { const s = read(); ns.forEach((n) => n && s.add(n)); write(s); },
        remove: (...ns) => { const s = read(); ns.forEach((n) => s.delete(n)); write(s); },
      };
    }
    setAttribute(name, val) { this.attributes.set(name, String(val)); if (name === "disabled") this.disabled = true; if (name === "hidden") this.hidden = true; }
    removeAttribute(name) { this.attributes.delete(name); if (name === "disabled") this.disabled = false; if (name === "hidden") this.hidden = false; }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    hasAttribute(name) { return this.attributes.has(name); }
    closest(sel) { let cur = this; while (cur instanceof FakeElement) { if (sel.includes("hidden") && cur.hasAttribute("hidden")) return cur; cur = cur.parentNode; } return null; }
    addEventListener(type, fn) { let s = this._listeners.get(type); if (!s) { s = new Set(); this._listeners.set(type, s); } s.add(fn); }
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
    dispatchEvent() { return true; }
    focus() {}
    blur() {}
    scrollIntoView() {}
    getBoundingClientRect() { return { top: 0, left: 0, bottom: 20, right: 100, width: 100, height: 20 }; }
    findAll(pred) { const out = []; const walk = (n) => { for (const c of n.childNodes) { if (c instanceof FakeElement) { if (pred(c)) out.push(c); walk(c); } } }; walk(this); return out; }
    querySelectorAll(sel) { return this.findAll((el) => el.tagName === sel.toUpperCase()); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  }
  class FakeDocument extends FakeNode {
    constructor() {
      super(9, "#document", null);
      this.documentElement = new FakeElement("html", this);
      this.body = new FakeElement("body", this);
      this.documentElement.appendChild(this.body);
      this.appendChild(this.documentElement);
      this.activeElement = this.body;
    }
    createElement(tag) { return new FakeElement(tag, this); }
    createElementNS(ns, tag) { return new FakeElement(tag, this, ns); }
    createTextNode(t) { return new FakeNode(3, "#text", this, String(t)); }
    createComment(t) { return new FakeNode(8, "#comment", this, String(t)); }
    addEventListener() {}
    removeEventListener() {}
    querySelectorAll(sel) { return this.documentElement.querySelectorAll(sel); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  }

  const doc = new FakeDocument();
  const win = {
    document: doc, Node: FakeNode, Element: FakeElement, HTMLElement: FakeElement,
    HTMLInputElement: FakeElement, HTMLTextAreaElement: FakeElement, HTMLSelectElement: FakeElement,
    HTMLButtonElement: FakeElement, HTMLIFrameElement: FakeElement, SVGElement: FakeElement,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (cb) => { const h = setTimeout(() => cb(Date.now()), 0); h.unref?.(); return h; },
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms, ...args) => { const h = setTimeout(fn, ms, ...args); h.unref?.(); return h; },
    clearTimeout, addEventListener() {}, removeEventListener() {},
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    innerWidth: 1280, innerHeight: 860,
  };
  doc.defaultView = win;
  const prevGlobals = new Map();
  for (const [k, v] of Object.entries({
    window: win, document: doc, Node: FakeNode, Element: FakeElement, HTMLElement: FakeElement,
    HTMLInputElement: FakeElement, HTMLTextAreaElement: FakeElement, HTMLSelectElement: FakeElement,
    HTMLButtonElement: FakeElement, HTMLIFrameElement: FakeElement, SVGElement: FakeElement, IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: win.cancelAnimationFrame, matchMedia: win.matchMedia,
  })) {
    prevGlobals.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
    Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });
  }
  t.after(() => {
    for (const [k, d] of prevGlobals.entries()) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  });

  const reactProps = (el) => {
    const k = Object.keys(el).find((key) => key.startsWith("__reactProps$"));
    return k ? el[k] : null;
  };
  const clickBtn = async (btn) => {
    assert.ok(btn, "expected button");
    await mod.act(async () => {
      reactProps(btn)?.onClick?.({ preventDefault() {}, stopPropagation() {}, target: btn, currentTarget: btn });
    });
  };
  const typeVal = async (el, val) => {
    assert.ok(el, "expected input/textarea");
    await mod.act(async () => {
      el.value = val;
      reactProps(el)?.onChange?.({ target: el, currentTarget: el });
    });
  };

  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = mod.createRoot(container);
  const rpcCalls = [];
  const bridge = {
    invoke: async (method, params) => {
      rpcCalls.push({ method, params });
      if (method === "ui.mcp.harnesses") return { harnesses: [] };
      if (method === "ui.mcp.secrets.read") return { configured: true, value: "Bearer real-token" };
      if (method === "ui.mcp.save") return { id: params.id };
      return {};
    },
    onEvent: () => () => {},
    getPreferences: async () => ({ theme: "day", locale: "zh-CN", requireSaveConfirm: false }),
    onPreferencesChange: () => () => {},
  };
  const mcpData = {
    id: "http-mcp",
    name: "HTTP MCP",
    targetId: "http-mcp",
    transport: "http",
    url: "https://example.invalid/mcp",
    env: [],
    headers: [{ key: "Authorization", secret: true, configured: true, hint: "" }],
    userTags: [],
  };

  try {
    await mod.act(async () => {
      root.render(
        mod.React.createElement(
          mod.UiBridgeProvider,
          { bridge, scrollbars: "native" },
          mod.React.createElement(
            mod.PaperToastProvider,
            null,
            mod.React.createElement(mod.ResourceDetail, {
              detail: { kind: "mcp", data: mcpData, usage: { complete: true, users: [] } },
              active: true,
              skills: [],
              mcp: [],
              combinations: [],
              allTags: [],
              harnessRefreshTick: 0,
              onSaved: async () => {},
              onJump: () => {},
              onRefreshCurrentMcp: async () => {},
              onDeleteSkill: () => {},
              onDeleteMcp: () => {},
              onDeleteCombo: () => {},
            }),
          ),
        ),
      );
    });

    // Change header case from Authorization -> authorization
    const headersTa = container.findAll((el) => el.tagName === "TEXTAREA" && el.id.endsWith("-headers"))[0];
    assert.ok(headersTa, "expected headers textarea");
    assert.equal(headersTa.value, "Authorization");
    await typeVal(headersTa, "authorization");

    // Switch to Secrets tab: must still show Vault已存储 for canonical Authorization (NOT 未录入)
    const secretsTab = container.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("凭据"))[0];
    await clickBtn(secretsTab);
    const row = container.findAll((el) => el.getAttribute("data-secret-key") === "Authorization")[0];
    assert.ok(row, "case-renamed header must still map to stored Authorization binding");
    assert.match(row.textContent, /Vault 已存储/);
    assert.doesNotMatch(row.textContent, /未录入/);

    // Reveal reads canonical stored key "Authorization"
    const revealBtn = row.findAll((el) => el.getAttribute("data-action") === "reveal-secret")[0];
    await clickBtn(revealBtn);
    const readCall = rpcCalls.find((c) => c.method === "ui.mcp.secrets.read");
    assert.deepEqual(readCall?.params, { id: "http-mcp", key: "Authorization" });

    // Mark clear + save sends clearSecretKeys aligned with declared header (never silently dropped)
    const clearBtn = row.findAll((el) => el.getAttribute("data-action") === "delete-secret")[0];
    await clickBtn(clearBtn);
    const saveBtn = container.findAll((el) => el.getAttribute("data-action") === "page-save")[0];
    await clickBtn(saveBtn);
    if (!rpcCalls.some((c) => c.method === "ui.mcp.save")) await clickBtn(saveBtn);
    const saveCall = rpcCalls.find((c) => c.method === "ui.mcp.save");
    assert.ok(saveCall, "expected ui.mcp.save call");
    assert.deepEqual(saveCall.params.headers, ["authorization"]);
    assert.deepEqual(saveCall.params.clearSecretKeys, ["authorization"]);

    // Duplicate case-variant headers block save with inline error
    const connTab = container.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("连接"))[0];
    await clickBtn(connTab);
    const headersTa2 = container.findAll((el) => el.tagName === "TEXTAREA" && el.id.endsWith("-headers"))[0];
    await typeVal(headersTa2, "Authorization\nauthorization");
    assert.equal(headersTa2.getAttribute("aria-invalid"), "true");
    const beforeCount = rpcCalls.filter((c) => c.method === "ui.mcp.save").length;
    await clickBtn(saveBtn);
    assert.equal(rpcCalls.filter((c) => c.method === "ui.mcp.save").length, beforeCount, "duplicate case headers must block save");
  } finally {
    await mod.act(async () => { root.unmount(); });
    doc.body.removeChild(container);
  }
});
