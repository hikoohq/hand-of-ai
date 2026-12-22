import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";

async function loadHandHarness() {
  const resolveDir = fileURLToPath(new URL("../src", import.meta.url));
  const stubPlugin = {
    name: "virtual-hand-test-stubs",
    setup(b) {
      b.onResolve({ filter: /^react(?:-dom)?(?:\/.*)?$/ }, (args) => ({
        path: args.path,
        namespace: "react-stub",
      }));
      b.onLoad({ filter: /.*/, namespace: "react-stub" }, () => ({
        contents: [
          "let slots = [];",
          "let idx = 0;",
          "let pendingEffects = [];",
          "let cleanups = new Map();",
          "export function __reset() {",
          "  for (const fn of cleanups.values()) fn?.();",
          "  slots = []; idx = 0; pendingEffects = []; cleanups.clear();",
          "}",
          "export function __beginRender() { idx = 0; pendingEffects = []; }",
          "export function __flushEffects() {",
          "  for (const eff of pendingEffects) {",
          "    const prev = cleanups.get(eff.slot);",
          "    if (prev) prev();",
          "    const next = eff.fn();",
          "    cleanups.set(eff.slot, typeof next === 'function' ? next : null);",
          "  }",
          "  pendingEffects = [];",
          "}",
          "const depsChanged = (a, b) => !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));",
          "export const createElement = (type, props, ...children) => ({ type, props: props ?? {}, children });",
          "export const createPortal = (c) => c;",
          "export const Fragment = Symbol.for('react.fragment');",
          "export function useState(init) {",
          "  const i = idx++;",
          "  if (!(i in slots)) {",
          "    const entry = { value: typeof init === 'function' ? init() : init, set: null };",
          "    entry.set = (v) => { entry.value = typeof v === 'function' ? v(entry.value) : v; };",
          "    slots[i] = entry;",
          "  }",
          "  return [slots[i].value, slots[i].set];",
          "}",
          "export function useRef(init) {",
          "  const i = idx++;",
          "  if (!(i in slots)) slots[i] = { current: init };",
          "  return slots[i];",
          "}",
          "export function useEffect(fn, deps) {",
          "  const i = idx++;",
          "  const prev = slots[i];",
          "  if (!prev || depsChanged(prev.deps, deps)) {",
          "    slots[i] = { deps };",
          "    pendingEffects.push({ slot: i, fn });",
          "  }",
          "}",
          "export const useLayoutEffect = useEffect;",
          "export function useMemo(fn, deps) {",
          "  const i = idx++;",
          "  const prev = slots[i];",
          "  if (!prev || depsChanged(prev.deps, deps)) slots[i] = { deps, value: fn() };",
          "  return slots[i].value;",
          "}",
          "export function useCallback(fn, deps) {",
          "  const i = idx++;",
          "  const prev = slots[i];",
          "  if (!prev || depsChanged(prev.deps, deps)) slots[i] = { deps, value: fn };",
          "  return slots[i].value;",
          "}",
          "export const useId = () => 'id';",
          "export const useContext = () => null;",
          "export const createContext = () => ({ Provider: () => null });",
          "export const useSyncExternalStore = (_s, snap) => snap();",
          "export const forwardRef = (fn) => fn;",
          "export const memo = (fn) => fn;",
          "export const jsx = createElement;",
          "export const jsxs = createElement;",
          "export default { createElement, Fragment, useState, useEffect, useMemo, useCallback, useRef };",
        ].join("\n"),
        loader: "js",
      }));
      b.onResolve({ filter: /^@hikoo-core\/ai-weaver-ui\/react$/ }, () => ({
        path: "weaver-react-stub",
        namespace: "weaver-stub",
      }));
      b.onLoad({ filter: /.*/, namespace: "weaver-stub" }, () => ({
        contents: [
          "import { useState } from 'react';",
          "let activeBridge = null;",
          "const listeners = new Map();",
          "export function __setBridge(b) { activeBridge = b; }",
          "export function __clearEvents() { listeners.clear(); }",
          "export function __emitEvent(topic, payload) {",
          "  const set = listeners.get(topic);",
          "  if (!set) return;",
          "  for (const fn of [...set]) fn(payload);",
          "}",
          "const noop = () => null;",
          "export const Button = noop;",
          "export const ConfirmDialog = noop;",
          "export const MarketPanel = noop;",
          "export const GuideTriggerButton = noop;",
          "export const IdentityQuickLaunchDialog = noop;",
          "export const IdentityWorkbench = noop;",
          "export const openMarketPublishOverlay = async () => undefined;",
          "export const PaperTabs = (props) => props;",
          "export const PaperToastProvider = ({ children }) => children;",
          "export const ProgressiveGuidePanel = noop;",
          "export const StandaloneSettingsPanel = noop;",
          "export const SubPageShell = noop;",
          "const stableToast = { push() {} };",
          "const stableGuide = { open: false, setOpen() {}, toggle() {} };",
          "const stablePrefs = { preferences: { locale: 'zh-CN', theme: 'day' } };",
          "export const useHostSurface = () => 'embedded';",
          "export const usePaperToast = () => stableToast;",
          "export const usePersistedSubView = (_key, _list, def) => useState(def);",
          "export const useProgressiveGuideState = () => stableGuide;",
          "export const useUiBridge = () => activeBridge;",
          "export const useUiLocale = () => 'zh-CN';",
          "export const useUiPreferences = () => stablePrefs;",
          "export const extractMarketCategories = () => [];",
          "export const formatMarketSourceLabel = () => '';",
          "export const formatVortexError = (err) => String(err ?? '');",
          "export function useUiEvent(topic, handler) {",
          "  let set = listeners.get(topic);",
          "  if (!set) listeners.set(topic, (set = new Set()));",
          "  set.clear();",
          "  set.add(handler);",
          "}",
        ].join("\n"),
        loader: "js",
      }));
      b.onResolve({ filter: /^\.\/components\/(?:ConsumersView|ResourceTabView)\.js$/ }, (args) => ({
        path: args.path,
        namespace: "hand-component-stub",
      }));
      b.onLoad({ filter: /.*/, namespace: "hand-component-stub" }, () => ({
        contents: "export const ConsumersView = () => null; export const ResourceTabView = () => null;",
        loader: "js",
      }));
      b.onResolve({ filter: /^@hikoo-core\/ai-weaver-ui\/terminal$/ }, () => ({
        path: "weaver-terminal-stub",
        namespace: "terminal-stub",
      }));
      b.onLoad({ filter: /.*/, namespace: "terminal-stub" }, () => ({
        contents: "export const CliWorkbench = () => null;",
        loader: "js",
      }));
    },
  };
  const built = await esbuild({
    stdin: {
      contents:
        'export { __reset, __beginRender, __flushEffects } from "react";\n' +
        'export { __setBridge, __clearEvents, __emitEvent } from "@hikoo-core/ai-weaver-ui/react";\n' +
        'export { classifyHandOpenDataChange, HandApp } from "./HandApp.tsx";\n',
      resolveDir,
      loader: "tsx",
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    plugins: [stubPlugin],
  });
  const code = built.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
}

function findPaperTabsProps(node) {
  if (!node || typeof node !== "object") return null;
  if (typeof node.type === "function" && node.props?.tabs) return node.props;
  if (node.props?.children) {
    const kids = Array.isArray(node.props.children) ? node.props.children : [node.props.children];
    for (const child of kids) {
      const hit = findPaperTabsProps(child);
      if (hit) return hit;
    }
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const hit = findPaperTabsProps(child);
      if (hit) return hit;
    }
  }
  return null;
}

describe("Hand of AI opendata.changed filtering and visibility-gated dirty flush (P6b)", () => {
  it("ignores gateway, network-routing, and non-hand user-tags while classifying hand resource kinds", async () => {
    const { classifyHandOpenDataChange } = await loadHandHarness();
    assert.deepEqual(classifyHandOpenDataChange(undefined), { resources: true, harness: true, consumers: true });
    assert.deepEqual(classifyHandOpenDataChange({ kind: "harness" }), { resources: true, harness: true, consumers: true });
    assert.deepEqual(classifyHandOpenDataChange({ kind: "skill" }), { resources: true, harness: false, consumers: true });
    assert.deepEqual(classifyHandOpenDataChange({ kind: "mcp" }), { resources: true, harness: false, consumers: true });
    assert.deepEqual(classifyHandOpenDataChange({ kind: "combination" }), { resources: true, harness: false, consumers: true });
    assert.deepEqual(classifyHandOpenDataChange({ kind: "identity" }), { resources: false, harness: false, consumers: true });
    assert.deepEqual(classifyHandOpenDataChange({ kind: "workspace" }), { resources: false, harness: false, consumers: true });
    assert.deepEqual(classifyHandOpenDataChange({ kind: "user-tags", resourceKind: "skill" }), { resources: true, harness: false, consumers: false });
    assert.deepEqual(classifyHandOpenDataChange({ kind: "user-tags", resourceKind: "mcp" }), { resources: true, harness: false, consumers: false });
    assert.deepEqual(classifyHandOpenDataChange({ kind: "user-tags", resourceKind: "combination" }), { resources: true, harness: false, consumers: false });
    assert.deepEqual(classifyHandOpenDataChange({ kind: "user-tags" }), { resources: true, harness: false, consumers: false });

    for (const ignored of [
      { kind: "gateway" },
      { kind: "network-routing" },
      { kind: "user-tags", resourceKind: "gateway" },
      { kind: "user-tags", resourceKind: "session" },
      { kind: "echoes" },
      { kind: "historian" },
    ]) {
      assert.deepEqual(
        classifyHandOpenDataChange(ignored),
        { resources: false, harness: false, consumers: false },
        JSON.stringify(ignored),
      );
    }
  });

  it("performs 0 RPCs when hidden or returning without dirty state, and coalesces background resource changes into 1 refresh on return", async () => {
    const mod = await loadHandHarness();
    mod.__reset();
    mod.__clearEvents();

    const docListeners = new Map();
    const fakeDocument = {
      hidden: false,
      documentElement: { lang: "zh-CN", dataset: {} },
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        docListeners.get(type)?.delete(fn);
      },
      querySelector() {
        return null;
      },
    };
    const prevDocument = globalThis.document;
    globalThis.document = fakeDocument;
    try {
      const calls = [];
      mod.__setBridge({
        invoke: async (method, params) => {
          calls.push([method, params?.collection ?? ""]);
          if (method === "tooling.items.list") return { items: [], errors: [] };
          if (method === "tooling.combinations.list") return { combinations: [], errors: [] };
          if (method === "ui.mcp.builtin.list") return { items: [] };
          return {};
        },
      });

      const wrapper = mod.HandApp();
      const Inner = wrapper.props.children.type;
      const render = () => {
        mod.__beginRender();
        const tree = Inner();
        mod.__flushEffects();
        return tree;
      };

      // 1. Initial mount loads resources once (4 RPCs).
      render();
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(calls.length, 4);
      calls.length = 0;

      // 2. Irrelevant opendata.changed while visible => 0 RPCs.
      mod.__emitEvent("opendata.changed", { kind: "gateway" });
      mod.__emitEvent("opendata.changed", { kind: "network-routing" });
      mod.__emitEvent("opendata.changed", { kind: "user-tags", resourceKind: "gateway" });
      await new Promise((r) => setTimeout(r, 0));
      assert.deepEqual(calls, []);

      // 3. Hide -> return to visible with NO relevant changes => 0 RPCs (fixes unconditional shell.visibility refresh).
      mod.__emitEvent("shell.visibility", { visible: false });
      mod.__emitEvent("opendata.changed", { kind: "gateway" });
      mod.__emitEvent("opendata.changed", { kind: "network-routing" });
      mod.__emitEvent("shell.visibility", { visible: true });
      await new Promise((r) => setTimeout(r, 0));
      assert.deepEqual(calls, []);

      // 4. Hide via shell.visibility -> multiple relevant skill/mcp/harness changes => 0 RPCs while hidden, 1 coalesced loadResources on return.
      mod.__emitEvent("shell.visibility", { visible: false });
      mod.__emitEvent("opendata.changed", { kind: "skill" });
      mod.__emitEvent("opendata.changed", { kind: "mcp" });
      mod.__emitEvent("opendata.changed", { kind: "harness" });
      await new Promise((r) => setTimeout(r, 0));
      assert.deepEqual(calls, []);

      mod.__emitEvent("shell.visibility", { visible: true });
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(calls.length, 4);
      calls.length = 0;

      // 5. T3-5: Hide via document.hidden (occluded window) -> relevant change -> 0 RPCs while hidden,
      //    and shell.visibility=true flushes dirty immediately even while document.hidden remains true!
      fakeDocument.hidden = true;
      for (const fn of docListeners.get("visibilitychange") ?? []) fn();
      mod.__emitEvent("opendata.changed", { kind: "combination" });
      await new Promise((r) => setTimeout(r, 0));
      assert.deepEqual(calls, []);

      mod.__emitEvent("shell.visibility", { visible: true });
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(calls.length, 4);
      calls.length = 0;

      // Returning document.hidden=false after already flushed fires 0 duplicate RPCs.
      fakeDocument.hidden = false;
      for (const fn of docListeners.get("visibilitychange") ?? []) fn();
      await new Promise((r) => setTimeout(r, 0));
      assert.deepEqual(calls, []);

      // 6. Switch to consumers tab, hide, receive identity change => 0 loadResources on return, consumers refreshTick increments.
      const treeBefore = render();
      const tabsBefore = findPaperTabsProps(treeBefore);
      assert.ok(tabsBefore);
      tabsBefore.onChange("consumers");
      const treeConsumersBefore = render();
      const consumersTabBefore = findPaperTabsProps(treeConsumersBefore).tabs.find((t) => t.id === "consumers");
      const tickBefore = consumersTabBefore.content.props.children[1].props.refreshTick;
      calls.length = 0;

      mod.__emitEvent("shell.visibility", { visible: false });
      mod.__emitEvent("opendata.changed", { kind: "identity" });
      mod.__emitEvent("shell.visibility", { visible: true });
      await new Promise((r) => setTimeout(r, 0));
      assert.deepEqual(calls, []);
      const treeConsumersAfter = render();
      const consumersTabAfter = findPaperTabsProps(treeConsumersAfter).tabs.find((t) => t.id === "consumers");
      assert.equal(consumersTabAfter.content.props.children[1].props.refreshTick, tickBefore + 1);

      // 7. S-1: On skill tab with a selected skill, identity change bumps detailRefreshTick without calling loadResources.
      tabsBefore.onChange("skill");
      const treeSkill0 = render();
      const skillTab0 = findPaperTabsProps(treeSkill0).tabs.find((t) => t.id === "skill");
      const resourceView0 = skillTab0.content.props.children[1];
      resourceView0.props.onSelectId("s1");
      const treeSkill1 = render();
      const detailTickBefore = findPaperTabsProps(treeSkill1).tabs.find((t) => t.id === "skill").content.props.children[1].props.detailRefreshTick;
      calls.length = 0;

      mod.__emitEvent("shell.visibility", { visible: false });
      mod.__emitEvent("opendata.changed", { kind: "identity" });
      mod.__emitEvent("shell.visibility", { visible: true });
      await new Promise((r) => setTimeout(r, 0));
      assert.deepEqual(calls, []);
      const treeSkill2 = render();
      const detailTickAfter = findPaperTabsProps(treeSkill2).tabs.find((t) => t.id === "skill").content.props.children[1].props.detailRefreshTick;
      assert.equal(detailTickAfter, detailTickBefore + 1);
    } finally {
      mod.__reset();
      globalThis.document = prevDocument;
    }
  });
});
