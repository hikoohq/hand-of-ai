import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

test("Hand unified save bar regressions: MCP secrets/in-flight/args, Combo revision, Skill tags-only, and ConfirmDialog cancel inert", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "hand-unified-reg-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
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
    stdin: {
      resolveDir: fileURLToPath(new URL(".", import.meta.url)),
      loader: "tsx",
      contents: `
        import React, { act } from "react";
        import { createRoot } from "react-dom/client";
        import {
          ConfirmDialog,
          PaperToastProvider,
          UiBridgeProvider,
        } from "@hikoo-core/ai-weaver-ui/react";
        import { ResourceDetail } from "../src/components/ResourceDetail.tsx";
        export { React, act, createRoot, ConfirmDialog, PaperToastProvider, UiBridgeProvider, ResourceDetail };
      `,
    },
  });

  const OrigMessageChannel = globalThis.MessageChannel;
  const openChannels = [];
  globalThis.MessageChannel = class TrackedMessageChannel extends OrigMessageChannel {
    constructor() {
      super();
      openChannels.push(this);
    }
  };
  t.after(() => {
    for (const ch of openChannels) {
      ch.port1.close();
      ch.port2.close();
    }
    globalThis.MessageChannel = OrigMessageChannel;
  });
  const { React, act, createRoot, ConfirmDialog, PaperToastProvider, UiBridgeProvider, ResourceDetail } = require(outfile);

  // Minimal fake DOM supporting React 19 createRoot, portals, inputs, buttons, inert & dialogStack
  class FakeNode {
    constructor(nodeType, nodeName, ownerDocument, text = "") {
      this.nodeType = nodeType;
      this.nodeName = nodeName;
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.childNodes = [];
      this._text = text;
    }
    get firstChild() { return this.childNodes[0] ?? null; }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
    }
    get previousSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx > 0 ? (this.parentNode.childNodes[idx - 1] ?? null) : null;
    }
    get nodeValue() { return this._text; }
    set nodeValue(v) { this._text = String(v ?? ""); }
    get textContent() {
      if (this.nodeType === 3 || this.nodeType === 8) return this._text;
      return this.childNodes.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      if (this.nodeType === 3 || this.nodeType === 8) { this._text = String(v ?? ""); return; }
      for (const c of this.childNodes) c.parentNode = null;
      this.childNodes = [];
      if (v) this.appendChild(new FakeNode(3, "#text", this.ownerDocument, String(v)));
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child, ref) {
      if (!ref) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = this.childNodes.indexOf(ref);
      child.parentNode = this;
      if (idx < 0) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    contains(other) {
      let cur = other;
      while (cur) { if (cur === this) return true; cur = cur.parentNode; }
      return false;
    }
  }

  class FakeElement extends FakeNode {
    constructor(tagName, ownerDocument, namespaceURI) {
      super(1, tagName.toUpperCase(), ownerDocument);
      this.tagName = tagName.toUpperCase();
      this.namespaceURI = namespaceURI || "http://www.w3.org/1999/xhtml";
      this.attributes = new Map();
      this.style = {
        setProperty(k, v) { this[k] = String(v); },
        removeProperty(k) { delete this[k]; },
      };
      this.dataset = {};
      this._value = "";
      this.checked = false;
      this.disabled = false;
      this.inert = false;
      this.tabIndex = 0;
      this.scrollTop = 0;
      this._listeners = new Map();
    }
    get value() { return this._value; }
    set value(v) { this._value = String(v ?? ""); }
    get children() { return this.childNodes.filter((n) => n instanceof FakeElement); }
    get isConnected() {
      let cur = this;
      while (cur) { if (cur === this.ownerDocument) return true; cur = cur.parentNode; }
      return false;
    }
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
    setAttribute(name, val) {
      this.attributes.set(name, String(val));
      if (name === "disabled") this.disabled = true;
      if (name === "inert") this.inert = true;
      if (name === "hidden") this.hidden = true;
      if (name.startsWith("data-")) {
        const camel = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = String(val);
      }
    }
    removeAttribute(name) {
      this.attributes.delete(name);
      if (name === "disabled") this.disabled = false;
      if (name === "inert") this.inert = false;
      if (name === "hidden") this.hidden = false;
      if (name.startsWith("data-")) {
        const camel = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        delete this.dataset[camel];
      }
    }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    hasAttribute(name) {
      if (name === "inert") return Boolean(this.inert) || this.attributes.has(name);
      if (name === "hidden") return Boolean(this.hidden) || this.attributes.has(name);
      return this.attributes.has(name);
    }
    closest(selector) {
      let cur = this;
      while (cur instanceof FakeElement) {
        if (selector.includes("hidden") && cur.hasAttribute("hidden")) return cur;
        if (selector.includes("inert") && cur.hasAttribute("inert")) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    addEventListener(type, fn) {
      let s = this._listeners.get(type);
      if (!s) { s = new Set(); this._listeners.set(type, s); }
      s.add(fn);
    }
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
    dispatchEvent(ev) {
      const type = String(ev.type ?? "");
      const target = ev.target ?? this;
      const enriched = {
        bubbles: true, cancelable: true, defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() {}, stopImmediatePropagation() {},
        ...ev, target, currentTarget: this,
      };
      for (const fn of [...(this._listeners.get(type) ?? [])]) fn(enriched);
      if (enriched.bubbles && this.parentNode instanceof FakeElement) this.parentNode.dispatchEvent(enriched);
      else if (enriched.bubbles && this.ownerDocument) this.ownerDocument.dispatchEvent(enriched);
      return !enriched.defaultPrevented;
    }
    focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
    blur() {}
    scrollIntoView() {}
    getBoundingClientRect() { return { top: 0, left: 0, bottom: 20, right: 100, width: 100, height: 20 }; }
    findAll(pred) {
      const out = [];
      const walk = (n) => {
        for (const c of n.childNodes) {
          if (c instanceof FakeElement) { if (pred(c)) out.push(c); walk(c); }
        }
      };
      walk(this);
      return out;
    }
    querySelectorAll(sel) {
      if (sel === "[data-dialog-inert-root]") return this.findAll((el) => el.hasAttribute("data-dialog-inert-root"));
      if (sel.includes("button")) return this.findAll((el) => el.tagName === "BUTTON" && !el.disabled);
      return this.findAll((el) => el.tagName === sel.toUpperCase());
    }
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
      this.defaultView = null;
      this._listeners = new Map();
    }
    createElement(tag) { return new FakeElement(tag, this); }
    createElementNS(ns, tag) { return new FakeElement(tag, this, ns); }
    createTextNode(text) { return new FakeNode(3, "#text", this, String(text)); }
    createComment(text) { return new FakeNode(8, "#comment", this, String(text)); }
    addEventListener(type, fn) {
      let s = this._listeners.get(type);
      if (!s) { s = new Set(); this._listeners.set(type, s); }
      s.add(fn);
    }
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
    dispatchEvent(ev) {
      for (const fn of [...(this._listeners.get(String(ev.type ?? "")) ?? [])]) fn(ev);
      return !ev.defaultPrevented;
    }
    querySelectorAll(sel) { return this.documentElement.querySelectorAll(sel); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  }

  const prevGlobals = new Map();
  const doc = new FakeDocument();
  const win = {
    document: doc,
    Node: FakeNode,
    Element: FakeElement,
    HTMLElement: FakeElement,
    HTMLInputElement: FakeElement,
    HTMLTextAreaElement: FakeElement,
    HTMLSelectElement: FakeElement,
    HTMLButtonElement: FakeElement,
    HTMLIFrameElement: FakeElement,
    SVGElement: FakeElement,
    Event: class FakeEvent { constructor(type, init = {}) { Object.assign(this, { type, bubbles: false, cancelable: false, ...init }); } },
    KeyboardEvent: class FakeKeyEvent { constructor(type, init = {}) { Object.assign(this, { type, bubbles: true, cancelable: true, ...init }); } },
    MouseEvent: class FakeMouseEvent { constructor(type, init = {}) { Object.assign(this, { type, bubbles: true, cancelable: true, ...init }); } },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (cb) => { const h = setTimeout(() => cb(Date.now()), 0); h.unref?.(); return h; },
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms, ...args) => { const h = setTimeout(fn, ms, ...args); h.unref?.(); return h; },
    clearTimeout,
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    innerWidth: 1280,
    innerHeight: 860,
  };
  doc.defaultView = win;
  const assignGlobals = {
    window: win,
    document: doc,
    Node: FakeNode,
    Element: FakeElement,
    HTMLElement: FakeElement,
    HTMLInputElement: FakeElement,
    HTMLTextAreaElement: FakeElement,
    HTMLSelectElement: FakeElement,
    HTMLButtonElement: FakeElement,
    HTMLIFrameElement: FakeElement,
    SVGElement: FakeElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: win.requestAnimationFrame,
    cancelAnimationFrame: win.cancelAnimationFrame,
    matchMedia: win.matchMedia,
  };
  for (const [k, v] of Object.entries(assignGlobals)) {
    prevGlobals.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
    Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });
  }
  t.after(() => {
    for (const [k, desc] of prevGlobals.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  const reactProps = (el) => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    return key ? el[key] : null;
  };
  const clickBtn = async (btn) => {
    assert.ok(btn, "expected button to exist");
    await act(async () => {
      reactProps(btn)?.onClick?.({
        preventDefault() {},
        stopPropagation() {},
        target: btn,
        currentTarget: btn,
      });
    });
  };
  const typeValue = async (input, nextVal) => {
    assert.ok(input, "expected input/textarea to exist");
    await act(async () => {
      input.value = nextVal;
      reactProps(input)?.onChange?.({
        target: input,
        currentTarget: input,
      });
    });
  };
  const findSaveBtn = (rootEl) => rootEl.findAll((el) => el.tagName === "BUTTON" && el.getAttribute("data-action") === "page-save")[0];
  const findResetBtn = (rootEl) => rootEl.findAll((el) => el.tagName === "BUTTON" && el.getAttribute("data-action") === "page-reset")[0];

  // --- Test 1: M1 (B01 + Bear P1-2) & M8 (B07) on McpDetailView ---
  {
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container);
    try {
    const rpcCalls = [];
    let releaseSave = null;
    const bridge = {
      invoke: async (method, params) => {
        rpcCalls.push({ method, params });
        if (method === "ui.mcp.harnesses") return { harnesses: [] };
        if (method === "ui.mcp.save") {
          if (releaseSave) {
            await new Promise((resolve) => {
              const prev = releaseSave;
              releaseSave = () => { prev(); resolve(); };
            });
          }
          return { id: params.id };
        }
        return {};
      },
      onEvent: () => () => {},
      getPreferences: async () => ({ theme: "day", locale: "zh-CN", requireSaveConfirm: false }),
      onPreferencesChange: () => () => {},
    };
    const mcpData = {
      id: "mcp-1",
      name: "Demo MCP",
      targetId: "demo-mcp",
      transport: "stdio",
      command: "npx",
      args: ["-y", "", "line1\nline2"],
      cwd: "",
      env: [{ key: "API_TOKEN", secret: true, configured: true, hint: "sk-***" }],
      headers: [],
      userTags: ["alpha"],
    };
    const renderMcp = async (extra = {}) => {
      await act(async () => {
        root.render(
          React.createElement(
            UiBridgeProvider,
            { bridge, scrollbars: "native" },
            React.createElement(
              PaperToastProvider,
              null,
              React.createElement(ResourceDetail, {
                detail: { kind: "mcp", data: mcpData, usage: { complete: true, users: [] } },
                active: true,
                skills: [],
                mcp: [],
                combinations: [],
                allTags: ["alpha", "beta"],
                harnessRefreshTick: 0,
                mcpSecretsResetTick: 2, // post-first-save tick >= 1
                onSaved: async () => {},
                onJump: () => {},
                onRefreshCurrentMcp: async () => {},
                onDeleteSkill: () => {},
                onDeleteMcp: () => {},
                onDeleteCombo: () => {},
                ...extra,
              }),
            ),
          ),
        );
      });
    };
    await renderMcp();

    // Switch to Secrets subtab and mark API_TOKEN for clear while mcpSecretsResetTick = 2
    const secretsTab = container.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("凭据"))[0];
    await clickBtn(secretsTab);
    const clearBtn = container.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("清除"))[0];
    await clickBtn(clearBtn);

    // M1: Must STAY dirty (NOT wiped by bogus mcpSecretsResetTick effect!)
    const saveBar = container.findAll((el) => el.getAttribute("data-page-save-bar") === "true")[0];
    assert.equal(saveBar.getAttribute("data-dirty"), "true", "M1: marking clear with mcpSecretsResetTick=2 must keep PageSaveBar dirty");

    // Start delayed save, then edit name while save is in flight
    let holdDone = false;
    releaseSave = () => { holdDone = true; };
    const saveBtn = findSaveBtn(container);
    let savePromise;
    await act(async () => {
      savePromise = reactProps(saveBtn).onClick({ preventDefault() {}, stopPropagation() {}, target: saveBtn, currentTarget: saveBtn });
    });
    // Click again if requireSaveConfirm defaulted to true
    if (!rpcCalls.some((c) => c.method === "ui.mcp.save")) {
      await act(async () => {
        savePromise = reactProps(saveBtn).onClick({ preventDefault() {}, stopPropagation() {}, target: saveBtn, currentTarget: saveBtn });
      });
    }
    const mcpSaveCall = rpcCalls.find((c) => c.method === "ui.mcp.save");
    assert.ok(mcpSaveCall, "ui.mcp.save should have been invoked");
    // M8 (B07): args must preserve empty string and embedded newline verbatim!
    assert.deepEqual(mcpSaveCall.params.args, ["-y", "", "line1\nline2"], "M8: untouched args must preserve empty/newline entries verbatim");
    assert.deepEqual(mcpSaveCall.params.clearSecretKeys, ["API_TOKEN"]);

    // While in flight, switch to conn tab and edit envText (new in-flight edit)
    const connTab = container.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("连接"))[0];
    await clickBtn(connTab);
    const envTa = container.findAll((el) => el.tagName === "TEXTAREA" && el.value === "API_TOKEN")[0];
    await typeValue(envTa, "API_TOKEN\nEXTRA_KEY");

    // Release delayed save ack
    await act(async () => {
      releaseSave();
      await savePromise;
    });
    assert.equal(holdDone, true);
    // M1: In-flight envText edit MUST be preserved and PageSaveBar must stay dirty!
    const envTaAfter = container.findAll((el) => el.tagName === "TEXTAREA" && el.value.includes("EXTRA_KEY"))[0];
    assert.ok(envTaAfter, "M1: in-flight envText edit must survive delayed save ack");
    assert.equal(saveBar.getAttribute("data-dirty"), "true", "M1: PageSaveBar must stay dirty for in-flight edit");
    } finally {
      await act(async () => { root.unmount(); });
      doc.body.removeChild(container);
    }
  }

  // --- Test 2: M5 (B05) CombinationDetailView revision pinning across external rename & consecutive saves ---
  {
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container);
    try {
    const saveCalls = [];
    let serverRev = "rev-1";
    const bridge = {
      invoke: async (method, params) => {
        if (method === "ui.combinations.save") {
          saveCalls.push(params);
          if (params.expectedRevision !== serverRev) {
            throw Object.assign(new Error("COMBINATION_CONFLICT"), { code: "CONFLICT" });
          }
          serverRev = serverRev === "rev-1" ? "rev-2" : "rev-3";
          return { id: params.id, revision: serverRev };
        }
        return {};
      },
      onEvent: () => () => {},
      getPreferences: async () => ({ theme: "day", locale: "zh-CN", requireSaveConfirm: false }),
      onPreferencesChange: () => () => {},
    };
    const makeCombo = (name, revision, userTags = []) => ({
      id: "combo-1",
      name,
      description: "desc",
      revision,
      items: [{ collection: "tool-manager.skills", id: "skill-1" }],
      userTags,
    });
    const renderCombo = async (combo) => {
      await act(async () => {
        root.render(
          React.createElement(
            UiBridgeProvider,
            { bridge, scrollbars: "native" },
            React.createElement(
              PaperToastProvider,
              null,
              React.createElement(ResourceDetail, {
                detail: { kind: "combination", data: combo, usage: { complete: true, users: [] } },
                active: true,
                skills: [{ id: "skill-1", title: "Skill 1", digest: "d1" }],
                mcp: [],
                combinations: [combo],
                allTags: ["ops", "prod"],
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
    };
    await renderCombo(makeCombo("Original Name", "rev-1", []));

    // Edit ONLY tags (switch to tags subtab and enter "ops" into the visible UserTagEditor input)
    const tagsTab = container.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("标签"))[0];
    await clickBtn(tagsTab);
    const findVisibleTagInput = () =>
      container.findAll((el) => el.tagName === "INPUT" && !el.closest("[hidden]"))[0];
    const tagInput = findVisibleTagInput();
    await typeValue(tagInput, "ops");
    await act(async () => {
      reactProps(tagInput)?.onKeyDown?.({ key: "Enter", nativeEvent: { isComposing: false }, preventDefault() {}, stopPropagation() {} });
    });

    // External rename arrives with rev-2 while tags are dirty!
    serverRev = "rev-2";
    await renderCombo(makeCombo("Renamed Externally", "rev-2", []));

    // Attempt save -> MUST send pinned rev-1 (so server rejects with conflict instead of overwriting "Renamed Externally")!
    const saveBtn = findSaveBtn(container);
    await clickBtn(saveBtn);
    if (saveCalls.length === 0) await clickBtn(saveBtn);
    assert.equal(saveCalls.length, 1);
    assert.equal(saveCalls[0].expectedRevision, "rev-1", "M5: must send pinned draft revision rev-1, not external rev-2");

    // Discard/reset -> must open ConfirmDialog in Wave A PageSaveBar; confirm to adopt rev-2 and "Renamed Externally"
    const resetBtn = findResetBtn(container);
    await clickBtn(resetBtn);
    const confirmResetBtn = doc.body.findAll(
      (el) => el.tagName === "BUTTON" && el.classList.contains("sp-button--danger"),
    )[0];
    assert.ok(confirmResetBtn, "reset must open ConfirmDialog with danger confirm button");
    await clickBtn(confirmResetBtn);

    // Now edit tag again and perform 2 consecutive saves (rev-2 -> rev-3) without prop refresh in between!
    const tagInput2 = findVisibleTagInput();
    await typeValue(tagInput2, "ops");
    await act(async () => {
      reactProps(tagInput2)?.onKeyDown?.({ key: "Enter", nativeEvent: { isComposing: false }, preventDefault() {}, stopPropagation() {} });
    });
    await clickBtn(findSaveBtn(container));
    if (saveCalls.length === 1) await clickBtn(findSaveBtn(container));
    assert.equal(saveCalls.length, 2);
    assert.equal(saveCalls[1].expectedRevision, "rev-2", "M5: post-discard save must use rev-2");
    assert.equal(saveCalls[1].name, "Renamed Externally", "M5: post-discard save preserves external name");

    // Second consecutive save immediately (before parent updates data.revision prop) -> must use returned rev-3!
    const tagInput3 = findVisibleTagInput();
    await typeValue(tagInput3, "prod");
    await act(async () => {
      reactProps(tagInput3)?.onKeyDown?.({ key: "Enter", nativeEvent: { isComposing: false }, preventDefault() {}, stopPropagation() {} });
    });
    await clickBtn(findSaveBtn(container));
    if (saveCalls.length === 2) await clickBtn(findSaveBtn(container));
    assert.equal(saveCalls.length, 3);
    assert.equal(saveCalls[2].expectedRevision, "rev-3", "M5: consecutive save must use returned revision rev-3");
    } finally {
      await act(async () => { root.unmount(); });
      doc.body.removeChild(container);
    }
  }

  // --- Test 3: M8 (B07) SkillDetailView editable tags-only sends { id, userTags } without rewriting content ---
  {
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container);
    try {
    const skillSaves = [];
    const bridge = {
      invoke: async (method, params) => {
        if (method === "ui.skills.save") { skillSaves.push(params); return { id: params.id }; }
        return {};
      },
      onEvent: () => () => {},
      getPreferences: async () => ({ theme: "day", locale: "zh-CN", requireSaveConfirm: false }),
      onPreferencesChange: () => () => {},
    };
    const skillData = {
      id: "skill-1",
      name: "My Skill",
      targetId: "my-skill",
      entryFile: "SKILL.md",
      digest: "abc",
      content: "# Original Body\nDo not rewrite",
      userTags: [],
    };
    await act(async () => {
      root.render(
        React.createElement(
          UiBridgeProvider,
          { bridge, scrollbars: "native" },
          React.createElement(
            PaperToastProvider,
            null,
            React.createElement(ResourceDetail, {
              detail: { kind: "skill", data: skillData, usage: { complete: true, users: [] } },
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
    const tagsTab = container.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("标签"))[0];
    await clickBtn(tagsTab);
    const tagInput = container.findAll((el) => el.tagName === "INPUT" && !el.closest("[hidden]"))[0];
    await typeValue(tagInput, "pinned");
    await act(async () => {
      reactProps(tagInput)?.onKeyDown?.({ key: "Enter", nativeEvent: { isComposing: false }, preventDefault() {}, stopPropagation() {} });
    });
    const saveBtn = findSaveBtn(container);
    await clickBtn(saveBtn);
    if (skillSaves.length === 0) await clickBtn(saveBtn);
    assert.equal(skillSaves.length, 1);
    assert.deepEqual(skillSaves[0], { id: "skill-1", userTags: ["pinned"] }, "M8: editable skill tags-only save must not rewrite content");
    } finally {
      await act(async () => { root.unmount(); });
      doc.body.removeChild(container);
    }
  }

  // --- Test 3b: W12-M21 SkillDetailView prefers detail.userTags (including explicit []) and omits userTags on rename-only save ---
  {
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container);
    try {
    const skillSaves = [];
    const bridge = {
      invoke: async (method, params) => {
        if (method === "ui.skills.save") { skillSaves.push(params); return { id: params.id }; }
        return {};
      },
      onEvent: () => () => {},
      getPreferences: async () => ({ theme: "day", locale: "zh-CN", requireSaveConfirm: false }),
      onPreferencesChange: () => () => {},
    };
    const renderSkill = (detailTags) =>
      React.createElement(
        UiBridgeProvider,
        { bridge, scrollbars: "native" },
        React.createElement(
          PaperToastProvider,
          null,
          React.createElement(ResourceDetail, {
            detail: {
              kind: "skill",
              data: {
                id: "skill-m21",
                name: "Old Name",
                targetId: "skill-m21",
                entryFile: "SKILL.md",
                digest: "abc",
                content: "# Body",
                userTags: detailTags,
              },
              usage: { complete: true, users: [] },
            },
            active: true,
            skills: [{ id: "skill-m21", name: "Old Name", userTags: ["tag-stale-alpha"] }],
            mcp: [],
            combinations: [],
            allTags: ["tag-fresh-beta"],
            harnessRefreshTick: 0,
            onSaved: async () => {},
            onJump: () => {},
            onRefreshCurrentMcp: async () => {},
            onDeleteSkill: () => {},
            onDeleteMcp: () => {},
            onDeleteCombo: () => {},
          }),
        ),
      );
    await act(async () => { root.render(renderSkill(["tag-fresh-beta"])); });
    const nameInput = container.findAll((el) => el.tagName === "INPUT" && el.value === "Old Name")[0];
    await typeValue(nameInput, "Renamed Skill");
    const saveBtn = findSaveBtn(container);
    await clickBtn(saveBtn);
    if (skillSaves.length === 0) await clickBtn(saveBtn);
    assert.equal(skillSaves.length, 1);
    assert.equal(skillSaves[0].name, "Renamed Skill");
    assert.equal("userTags" in skillSaves[0], false, "W12-M21: rename-only save must omit userTags");

    // Boundary: explicit empty detail.userTags must not resurrect stale catalog summary tags.
    await act(async () => { root.render(renderSkill([])); });
    const tagsTab = container.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("标签"))[0];
    await clickBtn(tagsTab);
    assert.equal(container.textContent.includes("tag-stale-alpha"), false, "W12-M21: empty detail.userTags must not fall back to stale summary");
    } finally {
      await act(async () => { root.unmount(); });
      doc.body.removeChild(container);
    }
  }

  // --- Test 4: M7 (UX-1) ConfirmDialog cancel on [data-dialog-inert-root] without duplicate inert={modalOpen} ---
  {
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container);
    try {
    function Harness() {
      const [open, setOpen] = React.useState(false);
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(
          "main",
          { id: "hand-page", "data-dialog-inert-root": "" },
          React.createElement("button", { type: "button", id: "open-btn", onClick: () => setOpen(true) }, "Open"),
        ),
        React.createElement(ConfirmDialog, {
          open,
          title: "Discard?",
          text: "Discard edits?",
          confirmLabel: "Discard",
          onCancel: () => setOpen(false),
          onConfirm: () => setOpen(false),
        }),
      );
    }
    await act(async () => { root.render(React.createElement(Harness)); });
    const mainEl = doc.body.findAll((el) => el.id === "hand-page")[0];
    assert.equal(mainEl.inert, false);
    const openBtn = doc.body.findAll((el) => el.id === "open-btn")[0];
    await clickBtn(openBtn);
    assert.equal(mainEl.inert, true, "dialogStack locks [data-dialog-inert-root] while open");
    const cancelBtn = doc.body.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("取消"))[0];
    await clickBtn(cancelBtn);
    await act(async () => { await new Promise((r) => setTimeout(r, 250)); });
    assert.equal(mainEl.inert, false, "M7: cancelling ConfirmDialog must restore inert=false on [data-dialog-inert-root]");
    } finally {
      await act(async () => { root.unmount(); });
      doc.body.removeChild(container);
    }
  }
});
