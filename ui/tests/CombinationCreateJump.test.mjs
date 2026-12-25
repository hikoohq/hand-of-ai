import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

function installMinimalDom(t) {
  const g = globalThis;
  const keys = [
    "window", "document", "Node", "Element", "HTMLElement", "HTMLInputElement",
    "HTMLIFrameElement", "IS_REACT_ACT_ENVIRONMENT", "requestAnimationFrame",
    "cancelAnimationFrame", "localStorage",
  ];
  const saved = new Map(keys.filter((k) => k in g).map((k) => [k, g[k]]));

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
    get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
    get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
    get nextSibling() {
      const siblings = this.parentNode?.childNodes;
      return siblings ? (siblings[siblings.indexOf(this) + 1] ?? null) : null;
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
    constructor(tagName, ownerDocument, ns = "http://www.w3.org/1999/xhtml") {
      super(1, tagName.toUpperCase(), ownerDocument);
      this.tagName = tagName.toUpperCase();
      this.namespaceURI = ns;
      this.attributes = new Map();
      this.dataset = {};
      this.style = { setProperty(k, v) { this[k] = String(v); }, removeProperty(k) { delete this[k]; } };
      this.value = "";
      this.disabled = false;
      this.inert = false;
      this.clientWidth = 1200;
      this.scrollWidth = 1200;
      this.scrollLeft = 0;
      this.classList = {
        contains: (name) => this.className.split(/\s+/).includes(name),
        add: (...names) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const n of names) set.add(n);
          this.className = [...set].join(" ");
        },
        remove: (...names) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const n of names) set.delete(n);
          this.className = [...set].join(" ");
        },
      };
    }
    get id() { return this.attributes.get("id") ?? ""; }
    set id(v) { this.attributes.set("id", String(v ?? "")); }
    get name() { return this.attributes.get("name") ?? ""; }
    set name(v) { this.attributes.set("name", String(v ?? "")); }
    get className() { return this.attributes.get("class") ?? ""; }
    set className(v) { this.attributes.set("class", String(v ?? "")); }
    get hidden() { return this.hasAttribute("hidden"); }
    set hidden(v) { if (v) this.setAttribute("hidden", ""); else this.removeAttribute("hidden"); }
    get isConnected() {
      let cur = this;
      while (cur.parentNode) cur = cur.parentNode;
      return cur === this.ownerDocument;
    }
    setAttribute(name, val) {
      this.attributes.set(name, String(val));
      if (name === "disabled") this.disabled = true;
      if (name.startsWith("data-")) {
        this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(val);
      }
    }
    removeAttribute(name) {
      this.attributes.delete(name);
      if (name === "disabled") this.disabled = false;
    }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    hasAttribute(name) { return this.attributes.has(name); }
    addEventListener() {}
    removeEventListener() {}
    scrollIntoView() {}
    focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
    getBoundingClientRect() { return { top: 40, left: 40, bottom: 540, right: 940, width: 900, height: 500 }; }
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
    matches(selector) {
      return selector.split(",").some((raw) => {
        const part = raw.trim();
        if (!part) return false;
        const attrEq = /^\[([^=\]]+)=['"]?([^'"\]]+)['"]?\]$/.exec(part);
        if (attrEq) return this.getAttribute(attrEq[1]) === attrEq[2];
        const attrOnly = /^\[([^\]]+)\]$/.exec(part);
        if (attrOnly) return this.hasAttribute(attrOnly[1]);
        if (part.startsWith(".")) return this.className.split(/\s+/).includes(part.slice(1));
        return this.tagName === part.toUpperCase();
      });
    }
    closest(selector) {
      for (let cur = this; cur instanceof FakeElement; cur = cur.parentNode) {
        if (cur.matches(selector)) return cur;
      }
      return null;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
    querySelectorAll(sel) { return this.findAll((el) => el.matches(sel)); }
  }

  class FakeInputElement extends FakeElement {}
  class FakeIFrameElement extends FakeElement {}

  class FakeDocument extends FakeNode {
    constructor() {
      super(9, "#document", null);
      this.documentElement = new FakeElement("html", this);
      this.documentElement.dataset.spReducedMotion = "true";
      this.body = new FakeElement("body", this);
      this.documentElement.appendChild(this.body);
      this.appendChild(this.documentElement);
      this.activeElement = this.body;
      this.hidden = false;
    }
    createElement(tag) {
      return tag.toLowerCase() === "input" ? new FakeInputElement(tag, this) : new FakeElement(tag, this);
    }
    createElementNS(ns, tag) { return new FakeElement(tag, this, ns); }
    createTextNode(text) { return new FakeNode(3, "#text", this, String(text)); }
    createComment(text) { return new FakeNode(8, "#comment", this, String(text)); }
    addEventListener() {}
    removeEventListener() {}
    getElementById(id) { return this.documentElement.findAll((el) => el.id === id)[0] ?? null; }
    querySelector(sel) { return this.documentElement.querySelector(sel); }
    querySelectorAll(sel) { return this.documentElement.querySelectorAll(sel); }
  }

  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { storage.set(k, String(v)); },
    removeItem: (k) => { storage.delete(k); },
    clear: () => { storage.clear(); },
  };
  const document = new FakeDocument();
  const win = {
    document,
    innerWidth: 1280,
    innerHeight: 800,
    location: { hash: "#embedded", search: "" },
    localStorage,
    Node: FakeNode,
    Element: FakeElement,
    HTMLElement: FakeElement,
    HTMLInputElement: FakeInputElement,
    HTMLIFrameElement: FakeIFrameElement,
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    requestAnimationFrame: (cb) => { cb(0); return 1; },
    cancelAnimationFrame() {},
  };
  document.defaultView = win;
  g.window = win;
  g.document = document;
  g.localStorage = localStorage;
  g.Node = FakeNode;
  g.Element = FakeElement;
  g.HTMLElement = FakeElement;
  g.HTMLInputElement = FakeInputElement;
  g.HTMLIFrameElement = FakeIFrameElement;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.requestAnimationFrame = win.requestAnimationFrame;
  g.cancelAnimationFrame = win.cancelAnimationFrame;

  t.after(() => {
    for (const k of keys) {
      if (saved.has(k)) g[k] = saved.get(k);
      else delete g[k];
    }
  });
  return { document };
}

function reactProps(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] ?? {} : {};
}

function click(el) {
  const props = reactProps(el);
  if (typeof props.onClick === "function") {
    props.onClick({ target: el, currentTarget: el, button: 0, preventDefault() {}, stopPropagation() {} });
  }
}

function setInput(el, value) {
  el.value = value;
  const props = reactProps(el);
  if (typeof props.onChange === "function") {
    props.onChange({ target: el, currentTarget: el });
  }
}

async function flush() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

test("F-13 (hand-of-ai): cross-tab jump from Skill parent combination closes clean empty create form, while dirty create draft remains guarded", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "hand-f13-"));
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
        import { UiBridgeProvider } from "@hikoo-core/ai-weaver-ui/react";
        import { HandApp } from "../src/HandApp.tsx";
        export { React, act, createRoot, UiBridgeProvider, HandApp };
      `,
    },
  });

  const OrigMessageChannel = globalThis.MessageChannel;
  const channels = [];
  globalThis.MessageChannel = class extends OrigMessageChannel {
    constructor() { super(); channels.push(this); }
  };
  t.after(() => {
    for (const ch of channels) { ch.port1.close(); ch.port2.close(); }
    globalThis.MessageChannel = OrigMessageChannel;
  });

  const { React, act, createRoot, UiBridgeProvider, HandApp } = require(outfile);
  const { document } = installMinimalDom(t);
  const container = document.createElement("div");
  document.body.appendChild(container);

  const listeners = new Map();
  const emitEvent = (topic, payload) => {
    for (const cb of listeners.get(topic) ?? []) cb(payload);
  };

  const SKILL_CATALOG = {
    id: "skill-a",
    title: "Skill Alpha",
    group: null,
    tags: [],
    userTags: [],
    fields: [{ id: "targetId", value: "skill-alpha" }],
  };
  const SKILL_DETAIL = {
    id: "skill-a",
    name: "Skill Alpha",
    targetId: "skill-alpha",
    description: "Alpha skill description",
    content: "# Skill Alpha\nHello",
    entryFile: "SKILL.md",
    digest: "0123456789abcdef0123456789abcdef",
    tags: [],
    userTags: [],
    updatedAt: "2026-12-20T00:00:00.000Z",
    path: "/tmp/skills/skill-a",
  };
  const COMBO_C = {
    id: "combo-c",
    name: "Combo Charlie",
    description: "Target combination detail",
    tags: [],
    userTags: [],
    items: [{ collection: "tool-manager.skills", id: "skill-a" }],
    updatedAt: "2026-12-20T00:00:00.000Z",
    revision: "rev0123456789abcdef",
  };

  const bridge = {
    pluginId: "hikoo.hand-of-ai",
    homeDir: "/Users/alice",
    platform: "darwin",
    getPreferences: async () => ({ locale: "zh-CN", theme: "day", density: "compact", motion: "reduced", sound: false }),
    onPreferencesChange: () => () => {},
    onEvent: (topic, cb) => {
      let set = listeners.get(topic);
      if (!set) { set = new Set(); listeners.set(topic, set); }
      set.add(cb);
      return () => set.delete(cb);
    },
    invoke: async (method, params) => {
      if (method === "tooling.items.list") {
        if (params?.collection === "tool-manager.skills") return { items: [SKILL_CATALOG], errors: [] };
        return { items: [], errors: [] };
      }
      if (method === "tooling.combinations.list") return { combinations: [COMBO_C], errors: [] };
      if (method === "ui.mcp.builtin.list") return { servers: [] };
      if (method === "ui.skills.get") return SKILL_DETAIL;
      if (method === "tooling.combinations.get") return COMBO_C;
      if (method === "tooling.consumers.find") return { complete: true, users: [] };
      if (method === "harnesses.list") return { harnesses: [] };
      if (method === "market.list") return { items: [] };
      return {};
    },
  };

  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        React.createElement(
          UiBridgeProvider,
          { bridge, scrollbars: "native" },
          React.createElement(HandApp, null),
        ),
      );
      await flush();
    });

    const getTabBtn = (label) =>
      container.findAll((el) => el.getAttribute("role") === "tab" && el.textContent.includes(label))[0];
    const getActivePanel = () =>
      container.findAll((el) => el.className.includes("paper-tabpanel") && !el.hidden)[0];

    // 1. Go to Combinations tab, select Combo Charlie, then open empty Create Combination form
    await act(async () => { click(getTabBtn("工具组合")); await flush(); });
    const comboPanel = getActivePanel();
    const comboCard = comboPanel.findAll((el) => el.getAttribute("data-card-key") === "combo-c")[0]
      ?.findAll((el) => el.tagName === "BUTTON")[0]
      ?? comboPanel.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("Combo Charlie"))[0];
    assert.ok(comboCard, "expected Combo Charlie list card");
    await act(async () => { click(comboCard); await flush(); });
    assert.ok(comboPanel.textContent.includes("Target combination detail"), "expected Combo Charlie detail initially");

    const createComboBtn = comboPanel.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("新建组合"))[0];
    assert.ok(createComboBtn, "expected 新建组合 button");
    await act(async () => { click(createComboBtn); await flush(); });
    assert.ok(
      comboPanel.findAll((el) => el.className.includes("paper-create-shell")).length === 1,
      "empty create combination form should be open",
    );

    // 2. Switch to Skill tab (empty create form is NOT dirty -> no confirm dialog), select Skill Alpha
    await act(async () => { click(getTabBtn("Skill")); await flush(); });
    const skillPanel = getActivePanel();
    const skillCard = skillPanel.findAll((el) => el.getAttribute("data-card-key") === "skill-a")[0]
      ?.findAll((el) => el.tagName === "BUTTON")[0]
      ?? skillPanel.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("Skill Alpha"))[0];
    assert.ok(skillCard, "expected Skill Alpha list card");
    await act(async () => { click(skillCard); await flush(); });
    assert.ok(skillPanel.textContent.includes("Skill Alpha"), "expected Skill Alpha selected on Skill tab");

    // Open Skill's "引用关系" sub-tab and click "Combo Charlie" in "所属组合"
    const refsSubTab = skillPanel.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("引用关系"))[0];
    assert.ok(refsSubTab, "expected 引用关系 sub-tab button");
    await act(async () => { click(refsSubTab); await flush(); });
    const jumpComboBtn = skillPanel.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("Combo Charlie"))[0];
    assert.ok(jumpComboBtn, "expected Combo Charlie link in ParentCombinationsCard");
    await act(async () => { click(jumpComboBtn); await flush(); });

    // ORIGINAL BUG: empty create form stayed open and blocked Combo Charlie detail
    const activeAfterJump = getActivePanel();
    assert.equal(
      activeAfterJump.findAll((el) => el.className.includes("paper-create-shell")).length,
      0,
      "empty create combination form must close automatically after explicit jump to Combo Charlie",
    );
    assert.ok(
      activeAfterJump.textContent.includes("Target combination detail"),
      "Combo Charlie detail must be rendered after cross-tab jump",
    );

    // 3. Anti-case A: Dirty create form guards tab switch and keeps draft when cancelled
    const createComboBtn2 = activeAfterJump.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("新建组合"))[0];
    await act(async () => { click(createComboBtn2); await flush(); });
    const createShell = activeAfterJump.findAll((el) => el.className.includes("paper-create-shell"))[0];
    assert.ok(createShell, "create shell should reopen");
    const comboNameInput = createShell.findAll((el) => el.tagName === "INPUT" && el.type !== "search" && el.type !== "checkbox")[0];
    assert.ok(comboNameInput, "expected combination name input");
    await act(async () => { setInput(comboNameInput, "Unsaved Draft Combo"); await flush(); });

    // Attempting to switch to Skill tab opens dirty confirm dialog
    await act(async () => { click(getTabBtn("Skill")); await flush(); });
    const confirmActions1 = document.body.findAll((el) => el.className.includes("sp-confirm-actions"))[0];
    assert.ok(confirmActions1, "dirty create form must prompt discard confirmation dialog on tab switch");
    const cancelConfirm = confirmActions1.findAll((el) => el.tagName === "BUTTON" && el.textContent.trim() === "取消")[0];
    assert.ok(cancelConfirm, "confirm dialog must expose a Cancel button inside .sp-confirm-actions");
    await act(async () => { click(cancelConfirm); await flush(); });
    assert.equal(
      document.body.findAll((el) => el.className.includes("sp-confirm-actions")).length,
      0,
      "confirm dialog must close after clicking cancel",
    );
    assert.equal(
      getActivePanel().findAll((el) => el.className.includes("paper-create-shell")).length,
      1,
      "cancelling discard confirmation must keep dirty create form open",
    );
    assert.ok(
      getActivePanel().textContent.includes("新建工具组合"),
      "active panel must remain on combination tab after cancelling discard confirmation",
    );
    const nameInputAfterCancel1 = getActivePanel().findAll((el) => el.tagName === "INPUT" && el.type !== "search" && el.type !== "checkbox")[0];
    assert.equal(
      nameInputAfterCancel1?.value,
      "Unsaved Draft Combo",
      "cancelling tab-switch confirm dialog must preserve draft title",
    );

    // 4. Anti-case B: shell.focus jumping to Combo Charlie while combination create form is dirty must also trigger confirm guard
    await act(async () => {
      emitEvent("shell.focus", { tab: "combination", itemId: "combo-c" });
      await flush();
    });
    const confirmActions2 = document.body.findAll((el) => el.className.includes("sp-confirm-actions"))[0];
    assert.ok(confirmActions2, "shell.focus onto Combo Charlie while create form is dirty must prompt discard confirmation dialog");
    const confirmCancel2 = confirmActions2.findAll((el) => el.tagName === "BUTTON" && el.textContent.trim() === "取消")[0];
    assert.ok(confirmCancel2, "confirm dialog for shell.focus must expose a Cancel button inside .sp-confirm-actions");
    await act(async () => { click(confirmCancel2); await flush(); });
    assert.equal(
      document.body.findAll((el) => el.className.includes("sp-confirm-actions")).length,
      0,
      "shell.focus confirm dialog must close after clicking cancel",
    );
    assert.equal(
      getActivePanel().findAll((el) => el.className.includes("paper-create-shell")).length,
      1,
      "unconfirmed shell.focus must not destroy dirty user draft",
    );
    assert.ok(
      getActivePanel().textContent.includes("新建工具组合"),
      "active panel must stay on combination tab after cancelling shell.focus confirm dialog",
    );
    const nameInputAfterCancel2 = getActivePanel().findAll((el) => el.tagName === "INPUT" && el.type !== "search" && el.type !== "checkbox")[0];
    assert.equal(
      nameInputAfterCancel2?.value,
      "Unsaved Draft Combo",
      "cancelling shell.focus confirm dialog must preserve draft title",
    );
  } finally {
    await act(async () => { root.unmount(); });
    document.body.removeChild(container);
  }
});
