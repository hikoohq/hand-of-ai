import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";

async function loadHandHarness(t) {
  const tmp = await mkdtemp(join(tmpdir(), "hand-w7-17-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const outfile = join(tmp, "bundle.cjs");
  const require = createRequire(import.meta.url);
  const reactRoot = dirname(require.resolve("react/package.json"));
  const reactDomRoot = dirname(require.resolve("react-dom/package.json"));

  await esbuild({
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
        import { i18n } from "@hikoo-core/ai-weaver-ui";
        import { PaperToastProvider, UiBridgeProvider } from "@hikoo-core/ai-weaver-ui/react";
        import { ResourceDetail } from "../src/components/ResourceDetail.tsx";
        export { React, act, createRoot, i18n, PaperToastProvider, UiBridgeProvider, ResourceDetail };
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

  return require(outfile);
}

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
    const i = this.parentNode.childNodes.indexOf(this);
    return i >= 0 ? this.parentNode.childNodes[i + 1] ?? null : null;
  }
  get previousSibling() {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i > 0 ? this.parentNode.childNodes[i - 1] ?? null : null;
  }
  get isConnected() {
    let cur = this;
    while (cur.parentNode) cur = cur.parentNode;
    return cur === this.ownerDocument || cur === this.ownerDocument?.documentElement;
  }
  get nodeValue() { return this._text; }
  set nodeValue(v) { this._text = String(v ?? ""); }
  get textContent() {
    return this.nodeType === 3 || this.nodeType === 8 ? this._text : this.childNodes.map((c) => c.textContent).join("");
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
  insertBefore(child, before) {
    if (!before) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(before);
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
  append(...nodes) {
    for (const n of nodes) {
      if (typeof n === "string") this.appendChild(new FakeNode(3, "#text", this.ownerDocument, n));
      else if (n) this.appendChild(n);
    }
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
}

class FakeElement extends FakeNode {
  constructor(tag, ownerDocument, ns = "http://www.w3.org/1999/xhtml") {
    super(1, tag.toUpperCase(), ownerDocument);
    this.tagName = tag.toUpperCase();
    this.namespaceURI = ns;
    this.attrs = new Map();
    this.dataset = {};
    this.style = { setProperty() {}, removeProperty() {} };
    this.disabled = false;
    this.value = "";
    this.checked = false;
    this.inert = false;
    this.clientWidth = 1280;
    this.clientHeight = 800;
  }
  get id() { return this.attrs.get("id") ?? ""; }
  set id(v) { this.attrs.set("id", String(v)); }
  get children() { return this.childNodes.filter((c) => c instanceof FakeElement); }
  get className() { return this.attrs.get("class") ?? ""; }
  set className(v) { this.attrs.set("class", String(v)); }
  setAttribute(k, v) {
    this.attrs.set(k, String(v));
    if (k === "disabled") this.disabled = true;
    if (k === "inert") this.inert = true;
  }
  getAttribute(k) { return this.attrs.get(k) ?? null; }
  hasAttribute(k) { return k === "inert" ? this.inert || this.attrs.has(k) : this.attrs.has(k); }
  removeAttribute(k) {
    this.attrs.delete(k);
    if (k === "disabled") this.disabled = false;
    if (k === "inert") this.inert = false;
  }
  addEventListener() {}
  removeEventListener() {}
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  blur() {}
  getBoundingClientRect() { return { left: 0, top: 40, right: 200, bottom: 72, width: 200, height: 32 }; }
  closest(selector) {
    let cur = this;
    while (cur instanceof FakeElement) {
      if (selector.includes("hidden") && cur.hasAttribute("hidden")) return cur;
      if (selector.includes("inert") && cur.hasAttribute("inert")) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  findAll(pred, out = []) {
    for (const c of this.childNodes) {
      if (c instanceof FakeElement) {
        if (pred(c)) out.push(c);
        c.findAll(pred, out);
      }
    }
    return out;
  }
  querySelector() { return null; }
  querySelectorAll() { return []; }
}

class FakeDocument extends FakeNode {
  constructor() {
    super(9, "#document", null);
    this.activeElement = null;
    this.documentElement = new FakeElement("html", this);
    this.body = new FakeElement("body", this);
    this.documentElement.appendChild(this.body);
    this.appendChild(this.documentElement);
    this.defaultView = null;
  }
  createElement(tag) { return new FakeElement(tag, this); }
  createElementNS(ns, tag) { return new FakeElement(tag, this, ns); }
  createTextNode(text) { return new FakeNode(3, "#text", this, text); }
  createDocumentFragment() { return new FakeNode(11, "#document-fragment", this); }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  addEventListener() {}
  removeEventListener() {}
}

function getReactProps(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] : undefined;
}

async function withFakeDom(fn) {
  const doc = new FakeDocument();
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const raf = (cb) => setTimeout(() => cb(Date.now()), 0);
  const cancelRaf = (id) => clearTimeout(id);
  class FakeIFrame extends FakeElement {}
  const win = {
    document: doc,
    innerWidth: 1280,
    innerHeight: 800,
    Node: FakeNode,
    Element: FakeElement,
    HTMLElement: FakeElement,
    HTMLIFrameElement: FakeIFrame,
    HTMLInputElement: FakeElement,
    HTMLTextAreaElement: FakeElement,
    HTMLSelectElement: FakeElement,
    SVGElement: FakeElement,
    requestAnimationFrame: raf,
    cancelAnimationFrame: cancelRaf,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };
  doc.defaultView = win;
  const keys = [
    "window", "document", "Node", "Element", "HTMLElement", "HTMLIFrameElement",
    "HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement", "SVGElement",
    "requestAnimationFrame", "cancelAnimationFrame", "IS_REACT_ACT_ENVIRONMENT",
  ];
  const saved = new Map();
  for (const k of keys) if (k in globalThis) saved.set(k, globalThis[k]);
  Object.assign(globalThis, {
    window: win,
    document: doc,
    Node: FakeNode,
    Element: FakeElement,
    HTMLElement: FakeElement,
    HTMLIFrameElement: FakeIFrame,
    HTMLInputElement: FakeElement,
    HTMLTextAreaElement: FakeElement,
    HTMLSelectElement: FakeElement,
    SVGElement: FakeElement,
    requestAnimationFrame: raf,
    cancelAnimationFrame: cancelRaf,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  try {
    return await fn({ doc, container });
  } finally {
    for (const k of keys) {
      if (saved.has(k)) globalThis[k] = saved.get(k);
      else delete globalThis[k];
    }
  }
}

const flush = async (ms = 20) => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
  await new Promise((r) => setTimeout(r, ms));
};

function makeSkillDetail(content, contentRevision, name = "Review Skill") {
  return {
    id: "review-skill",
    name,
    targetId: "review-skill",
    digest: "d-" + contentRevision,
    entryFile: "SKILL.md",
    content,
    contentRevision,
    userTags: ["qa"],
  };
}

test("W7-17: SkillDetailView passes expectedContentRevision, preserves draft and renders diff on SKILL_CONTENT_CONFLICT, and supports merge save & adopt latest", async (t) => {
  const { React, act, createRoot, i18n, PaperToastProvider, UiBridgeProvider, ResourceDetail } = await loadHandHarness(t);
  const prevLocale = i18n.get();
  i18n.set("zh-CN");
  t.after(() => i18n.set(prevLocale));

  await withFakeDom(async ({ container }) => {
    const saveCalls = [];
    let currentDiskContent = "# Review Skill\nLine 1\nUpgraded from market v2";
    let currentDiskRevision = "rev-2";

    const bridge = {
      platform: "darwin",
      nodeId: "local",
      invoke: async (method, params) => {
        if (method === "ui.skills.save") {
          saveCalls.push(params);
          if (params.expectedContentRevision !== currentDiskRevision) {
            const err = new Error("Skill 正文已更改，请核对当前内容。");
            err.code = "CONFLICT";
            err.details = {
              code: "SKILL_CONTENT_CONFLICT",
              id: params.id,
              content: currentDiskContent,
              contentRevision: currentDiskRevision,
            };
            throw err;
          }
          currentDiskContent = params.content;
          currentDiskRevision = "rev-3";
          return { id: params.id, contentRevision: currentDiskRevision };
        }
        return {};
      },
      onEvent: () => () => {},
      getPreferences: async () => ({ locale: "zh-CN", theme: "paper", confirmBeforeSave: false }),
      setPreferences: async (patch) => ({ locale: "zh-CN", theme: "paper", confirmBeforeSave: false, ...patch }),
      onPreferencesChange: () => () => {},
    };

    const renderSkill = (root, skillData) => {
      root.render(
        React.createElement(UiBridgeProvider, {
          bridge,
          children: React.createElement(PaperToastProvider, {
            children: React.createElement(ResourceDetail, {
              detail: { kind: "skill", data: skillData, usage: { complete: true, users: [] } },
              active: true,
              skills: [{ id: skillData.id, title: skillData.name, tags: [], userTags: skillData.userTags, fields: [] }],
              mcp: [],
              combinations: [],
              allTags: ["qa"],
              harnessRefreshTick: 0,
              onSaved: async () => {},
              onJump: () => {},
              onRefreshCurrentMcp: async () => {},
              onDeleteSkill: () => {},
              onDeleteMcp: () => {},
              onDeleteCombo: () => {},
            }),
          }),
        }),
      );
    };

    const root = createRoot(container);
    try {
      await act(async () => {
        renderSkill(root, makeSkillDetail("# Review Skill\nLine 1\nOriginal v1", "rev-1"));
        await flush();
      });

      const textarea = container.findAll((el) => el.tagName === "TEXTAREA")[0];
      assert.ok(textarea, "SKILL.md textarea should exist");
      await act(async () => {
        getReactProps(textarea).onChange({ target: { value: "# Review Skill\nLine 1\nLocal custom rule" } });
        await flush();
      });

      // Even if background refresh arrives with upgraded rev-2 while content is dirty,
      // editBaseRevision must stay pinned to rev-1 so save detects the conflict!
      await act(async () => {
        renderSkill(root, makeSkillDetail(currentDiskContent, currentDiskRevision));
        await flush();
      });

      const saveBtn = container.findAll((el) => el.tagName === "BUTTON" && /^保存/.test(el.textContent.trim()))[0];
      assert.ok(saveBtn, "save button should be visible");
      await act(async () => {
        getReactProps(saveBtn).onClick();
        await flush();
      });

      assert.equal(saveCalls.length, 1);
      assert.equal(
        saveCalls[0].expectedContentRevision,
        "rev-1",
        "save must send the pre-edit expectedContentRevision rev-1",
      );

      // Local draft must remain preserved and conflict diff card must render disk vs draft lines
      assert.equal(
        container.findAll((el) => el.tagName === "TEXTAREA")[0].value,
        "# Review Skill\nLine 1\nLocal custom rule",
        "conflict must preserve user draft",
      );
      const conflictCard = container.findAll((el) => el.getAttribute("data-skill-content-conflict") === "true")[0];
      assert.ok(conflictCard, "inline Skill content conflict diff card must appear");
      assert.match(conflictCard.textContent, /Upgraded from market v2/);
      assert.match(conflictCard.textContent, /Local custom rule/);

      // User manually merges both lines in textarea and clicks "保存合并结果"
      await act(async () => {
        getReactProps(container.findAll((el) => el.tagName === "TEXTAREA")[0]).onChange({
          target: { value: "# Review Skill\nLine 1\nUpgraded from market v2\nLocal custom rule" },
        });
        await flush();
      });
      const saveMergedBtn = conflictCard.findAll(
        (el) => el.tagName === "BUTTON" && el.getAttribute("data-action") === "skill-conflict-save-merged",
      )[0];
      assert.ok(saveMergedBtn, "conflict card must provide save-merged button");
      await act(async () => {
        getReactProps(saveMergedBtn).onClick();
        await flush();
      });

      assert.equal(saveCalls.length, 2);
      assert.equal(saveCalls[1].expectedContentRevision, "rev-2", "merged save must send latest disk revision rev-2");
      assert.match(saveCalls[1].content, /Upgraded from market v2/);
      assert.match(saveCalls[1].content, /Local custom rule/);
      assert.equal(
        container.findAll((el) => el.getAttribute("data-skill-content-conflict") === "true").length,
        0,
        "conflict card must dismiss after merged save succeeds",
      );
    } finally {
      await act(async () => { root.unmount(); });
    }
  });
});

test("W7-17: background disk upgrade shows proactive notice, adopt-latest preserves name edit, and EN locale has zero Chinese leakage", async (t) => {
  const { React, act, createRoot, i18n, PaperToastProvider, UiBridgeProvider, ResourceDetail } = await loadHandHarness(t);
  const prevLocale = i18n.get();
  i18n.set("en");
  t.after(() => i18n.set(prevLocale));

  await withFakeDom(async ({ container }) => {
    const saveCalls = [];
    const bridge = {
      platform: "darwin",
      nodeId: "local",
      invoke: async (method, params) => {
        if (method === "ui.skills.save") {
          saveCalls.push(params);
          return { id: params.id, contentRevision: "rev-3" };
        }
        return {};
      },
      onEvent: () => () => {},
      getPreferences: async () => ({ locale: "en", theme: "paper", confirmBeforeSave: false }),
      setPreferences: async (patch) => ({ locale: "en", theme: "paper", confirmBeforeSave: false, ...patch }),
      onPreferencesChange: () => () => {},
    };

    const renderSkill = (root, skillData) => {
      root.render(
        React.createElement(UiBridgeProvider, {
          bridge,
          children: React.createElement(PaperToastProvider, {
            children: React.createElement(ResourceDetail, {
              detail: { kind: "skill", data: skillData, usage: { complete: true, users: [] } },
              active: true,
              skills: [{ id: skillData.id, title: skillData.name, tags: [], userTags: skillData.userTags, fields: [] }],
              mcp: [],
              combinations: [],
              allTags: ["qa"],
              harnessRefreshTick: 0,
              onSaved: async () => {},
              onJump: () => {},
              onRefreshCurrentMcp: async () => {},
              onDeleteSkill: () => {},
              onDeleteMcp: () => {},
              onDeleteCombo: () => {},
            }),
          }),
        }),
      );
    };

    const root = createRoot(container);
    try {
      await act(async () => {
        renderSkill(root, makeSkillDetail("line A\nold v1", "rev-1", "Review Skill"));
        await flush();
      });

      const nameInput = container.findAll((el) => el.tagName === "INPUT")[0];
      const textarea = container.findAll((el) => el.tagName === "TEXTAREA")[0];
      await act(async () => {
        getReactProps(nameInput).onChange({ target: { value: "Review Skill Custom" } });
        getReactProps(textarea).onChange({ target: { value: "line A\nmy local draft" } });
        await flush();
      });

      // Background upgrade updates disk to rev-2 while draft is dirty
      await act(async () => {
        renderSkill(root, makeSkillDetail("line A\nmarket v2", "rev-2", "Review Skill"));
        await flush();
      });

      const openDiffBtn = container.findAll(
        (el) => el.tagName === "BUTTON" && el.getAttribute("data-action") === "skill-open-conflict-diff",
      )[0];
      assert.ok(openDiffBtn, "proactive background disk update notice should expose Review Diff & Merge button");
      await act(async () => {
        getReactProps(openDiffBtn).onClick();
        await flush();
      });

      const conflictCard = container.findAll((el) => el.getAttribute("data-skill-content-conflict") === "true")[0];
      assert.ok(conflictCard, "clicking Review Diff & Merge should open conflict card");
      assert.doesNotMatch(conflictCard.textContent, /[\u4e00-\u9fff]/, "EN conflict card must have zero Chinese leakage");

      // Click Adopt Latest -> adopts market v2 content while preserving custom name edit
      const adoptBtn = conflictCard.findAll(
        (el) => el.tagName === "BUTTON" && el.getAttribute("data-action") === "skill-conflict-adopt-disk",
      )[0];
      assert.ok(adoptBtn);
      await act(async () => {
        getReactProps(adoptBtn).onClick();
        await flush();
      });

      assert.equal(container.findAll((el) => el.tagName === "TEXTAREA")[0].value, "line A\nmarket v2");
      assert.equal(container.findAll((el) => el.tagName === "INPUT")[0].value, "Review Skill Custom");

      // Now saving the renamed Skill passes expectedContentRevision: "rev-2" and succeeds cleanly
      const saveBtn = container.findAll((el) => el.tagName === "BUTTON" && /^Save/.test(el.textContent.trim()))[0];
      assert.ok(saveBtn, "save button should remain visible for custom name edit");
      await act(async () => {
        getReactProps(saveBtn).onClick();
        await flush();
      });
      assert.equal(saveCalls.length, 1);
      assert.equal(saveCalls[0].expectedContentRevision, "rev-2");
      assert.equal(saveCalls[0].name, "Review Skill Custom");
      assert.equal(saveCalls[0].content, "line A\nmarket v2");
    } finally {
      await act(async () => { root.unmount(); });
    }
  });
});
