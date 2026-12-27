import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function loadResourceTabHarness() {
  const resolveDir = fileURLToPath(new URL("../src", import.meta.url));
  const stubPlugin = {
    name: "resource-tab-delete-stubs",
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
          "let currentBridge = null;",
          "export function __setBridge(bridge) { currentBridge = bridge; }",
          "export const EMPTY_FILTER_STATE = { query: '', values: {}, sort: '' };",
          "export const useUiBridge = () => currentBridge;",
          "export const useUiLocale = () => 'zh-CN';",
          "export const useViewportTier = () => 'desktop';",
          "export const useCardDensity = () => ({ density: 'compact', setDensity: () => {} });",
          "export const usePaperToast = () => ({ push: () => {} });",
          "export const originBadgeLabel = () => null;",
          "export const buildOriginFilterField = () => null;",
          "export const extractMarketCategories = () => [];",
          "export const formatMarketSourceLabel = () => '';",
          "export const formatVortexError = (err) => String(err);",
          "const Passthrough = (props) => ({ type: 'Passthrough', props });",
          "export const ActionableErrorNotice = Passthrough;",
          "export const Button = Passthrough;",
          "export const DraftFlipGhost = Passthrough;",
          "export const EmptyState = Passthrough;",
          "export const FilterBar = Passthrough;",
          "export const ListDetailLayout = (props) => ({ type: 'ListDetailLayout', props });",
          "export const Notice = Passthrough;",
          "export const PaperDraftCard = Passthrough;",
          "export const PopoverPortal = Passthrough;",
          "export const WorkbenchList = Passthrough;",
          "export const isReducedMotionActive = () => true;",
          "export const useDraftFlipMotion = () => ({ flipGhost: null, flipGhostRef: { current: null }, stageFlip: () => {}, clearPendingFlip: () => {}, resetFlip: () => {} });",
        ].join("\n"),
        loader: "js",
      }));

      b.onResolve({ filter: /ResourceDetail(?:\.js|\.tsx)?$/ }, () => ({
        path: "resource-detail-stub",
        namespace: "detail-stub",
      }));
      b.onLoad({ filter: /.*/, namespace: "detail-stub" }, () => ({
        contents: [
          "export let lastDetailProps = null;",
          "export function ResourceDetail(props) { lastDetailProps = props; return { type: 'ResourceDetail', props }; }",
        ].join("\n"),
        loader: "js",
      }));

      b.onResolve({ filter: /ResourceFormPane(?:\.js|\.tsx)?$/ }, () => ({
        path: "resource-form-stub",
        namespace: "form-stub",
      }));
      b.onLoad({ filter: /.*/, namespace: "form-stub" }, () => ({
        contents: [
          "export const CombinationFormPane = () => null;",
          "export const McpFormPane = () => null;",
          "export const SkillFormPane = () => null;",
        ].join("\n"),
        loader: "js",
      }));

      b.onResolve({ filter: /BuiltinMcpSection(?:\.js|\.tsx)?$/ }, () => ({
        path: "builtin-mcp-stub",
        namespace: "builtin-stub",
      }));
      b.onLoad({ filter: /.*/, namespace: "builtin-stub" }, () => ({
        contents: [
          "export const BuiltinMcpDetail = () => null;",
          "export const BuiltinMcpSection = () => null;",
          "export const filterBuiltinMcps = (items) => items ?? [];",
        ].join("\n"),
        loader: "js",
      }));
    },
  };

  const out = await esbuild({
    stdin: {
      contents: [
        "export * as ReactStub from 'react';",
        "export { __setBridge } from '@hikoo-core/ai-weaver-ui/react';",
        "export * as DetailStub from './components/ResourceDetail.js';",
        "export { ResourceTabView } from './components/ResourceTabView.tsx';",
      ].join("\n"),
      resolveDir,
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    plugins: [stubPlugin],
  });
  const url = `data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`;
  return import(url);
}

function findNode(tree, predicate) {
  if (!tree || typeof tree !== "object") return null;
  if (predicate(tree)) return tree;
  const props = tree.props ?? {};
  for (const val of Object.values(props)) {
    if (Array.isArray(val)) {
      for (const item of val) {
        const hit = findNode(item, predicate);
        if (hit) return hit;
      }
    } else if (val && typeof val === "object") {
      const hit = findNode(val, predicate);
      if (hit) return hit;
    }
  }
  if (Array.isArray(tree.children)) {
    for (const child of tree.children) {
      const hit = findNode(child, predicate);
      if (hit) return hit;
    }
  }
  return null;
}

describe("PLG-09: Skill and Combination delete confirmation queries tooling.consumers.find", () => {
  it("queries active consumers for skill delete and includes affectedConsumers, affectedCombos, and incompleteConsumers", async () => {
    const mod = await loadResourceTabHarness();
    mod.ReactStub.__reset();
    const calls = [];
    const confirms = [];
    mod.__setBridge({
      invoke: async (method, params) => {
        calls.push({ method, params });
        if (method === "ui.skills.get") {
          return { id: "skill-1", name: "部署脚本", targetId: "skill-1", entryFile: "SKILL.md", digest: "abc", content: "", userTags: [] };
        }
        if (method === "tooling.consumers.find") {
          return {
            complete: false,
            users: [
              { routeId: "r1", ref: "identity:architect", kindLabel: "身份", name: "架构猫猫" },
              { routeId: "r2", ref: "secretary:main", kindLabel: "秘书", name: "主秘书" },
            ],
          };
        }
        return {};
      },
    });

    const baseProps = {
      kind: "skill",
      active: true,
      skills: [{ id: "skill-1", name: "部署脚本", userTags: [] }],
      mcp: [],
      combinations: [
        {
          id: "combo-1",
          name: "研发套件",
          items: [{ collection: "tool-manager.skills", id: "skill-1" }],
          userTags: [],
        },
      ],
      allTags: [],
      catalogErrors: [],
      selectedId: "skill-1",
      detailRefreshTick: 0,
      onSelectId: () => {},
      onReloadResources: async () => {},
      onJump: () => {},
      onOpenPublish: () => {},
      onDirtyChange: () => {},
      onRequestConfirm: (req) => confirms.push(req),
    };

    mod.ReactStub.__beginRender();
    mod.ResourceTabView(baseProps);
    mod.ReactStub.__flushEffects();
    await new Promise((r) => setTimeout(r, 10));

    mod.ReactStub.__beginRender();
    const tree = mod.ResourceTabView(baseProps);
    mod.ReactStub.__flushEffects();
    await new Promise((r) => setTimeout(r, 10));
    calls.length = 0;

    const detailNode = findNode(tree, (n) => n.type === mod.DetailStub.ResourceDetail);
    assert.ok(detailNode, "expected ResourceDetail element in ResourceTabView");

    detailNode.props.onDeleteSkill("skill-1", "部署脚本");
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      method: "tooling.consumers.find",
      params: { ref: { collection: "tool-manager.skills", id: "skill-1" } },
    });
    assert.equal(confirms.length, 1);
    assert.match(confirms[0].text, /受影响的工具组合（1）：研发套件/);
    assert.match(confirms[0].text, /当前在用方（2）：架构猫猫、主秘书/);
    assert.match(confirms[0].text, /未能完整读取本地使用方/);
  });

  it("queries active consumers for combination delete and ignores stale responses after tab switch", async () => {
    const mod = await loadResourceTabHarness();
    mod.ReactStub.__reset();
    const calls = [];
    const confirms = [];
    let pendingFind = null;
    mod.__setBridge({
      invoke: async (method, params) => {
        calls.push({ method, params });
        if (method === "tooling.combinations.get") {
          return { id: "combo-a", name: "前端套件", items: [], userTags: [] };
        }
        if (method === "tooling.consumers.find") {
          if (pendingFind) return pendingFind.promise;
          return {
            complete: true,
            users: [{ routeId: "r3", ref: "identity:lead", kindLabel: "身份", name: "方向负责猫猫" }],
          };
        }
        return {};
      },
    });

    const makeProps = (kind) => ({
      kind,
      active: true,
      skills: [],
      mcp: [],
      combinations: [{ id: "combo-a", name: "前端套件", items: [], userTags: [] }],
      allTags: [],
      catalogErrors: [],
      selectedId: "combo-a",
      detailRefreshTick: 0,
      onSelectId: () => {},
      onReloadResources: async () => {},
      onJump: () => {},
      onOpenPublish: () => {},
      onDirtyChange: () => {},
      onRequestConfirm: (req) => confirms.push(req),
    });

    mod.ReactStub.__beginRender();
    mod.ResourceTabView(makeProps("combination"));
    mod.ReactStub.__flushEffects();
    await new Promise((r) => setTimeout(r, 10));

    mod.ReactStub.__beginRender();
    const tree = mod.ResourceTabView(makeProps("combination"));
    mod.ReactStub.__flushEffects();
    await new Promise((r) => setTimeout(r, 10));
    calls.length = 0;
    const detailNode = findNode(tree, (n) => n.type === mod.DetailStub.ResourceDetail);
    assert.ok(detailNode);

    detailNode.props.onDeleteCombo("combo-a", "前端套件");
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      method: "tooling.consumers.find",
      params: { ref: { collection: "tool-manager.combinations", id: "combo-a" } },
    });
    assert.equal(confirms.length, 1);
    assert.match(confirms[0].text, /当前在用方（1）：方向负责猫猫/);
    assert.match(confirms[0].text, /不会删除其中引用的单个 Skill 或 MCP/);

    // Async race: trigger delete while tooling.consumers.find is pending, then switch tab kind
    pendingFind = createDeferred();
    detailNode.props.onDeleteCombo("combo-a", "前端套件");
    mod.ReactStub.__beginRender();
    mod.ResourceTabView(makeProps("skill"));
    mod.ReactStub.__flushEffects();
    pendingFind.resolve({ complete: true, users: [{ routeId: "r4", ref: "identity:x", kindLabel: "身份", name: "陈旧方" }] });
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(confirms.length, 1, "stale tooling.consumers.find after kind switch must not open confirm dialog");
  });

  it("W12-M22: lists saved group templates separately in delete confirmation and retains active/incomplete notices", async () => {
    const mod = await loadResourceTabHarness();
    mod.ReactStub.__reset();
    const confirms = [];
    let findResponse = {
      complete: true,
      users: [{ ref: "template:tpl-dev", label: "项目组模板", name: "研发标准组" }],
    };
    mod.__setBridge({
      invoke: async (method) => {
        if (method === "tooling.combinations.get") {
          return { id: "combo-k", name: "组合 K", items: [], userTags: [] };
        }
        if (method === "tooling.consumers.find") return findResponse;
        return {};
      },
    });

    const props = {
      kind: "combination",
      active: true,
      skills: [],
      mcp: [],
      combinations: [{ id: "combo-k", name: "组合 K", items: [], userTags: [] }],
      allTags: [],
      catalogErrors: [],
      selectedId: "combo-k",
      detailRefreshTick: 0,
      onSelectId: () => {},
      onReloadResources: async () => {},
      onJump: () => {},
      onOpenPublish: () => {},
      onDirtyChange: () => {},
      onRequestConfirm: (req) => confirms.push(req),
    };

    mod.ReactStub.__beginRender();
    mod.ResourceTabView(props);
    mod.ReactStub.__flushEffects();
    await new Promise((r) => setTimeout(r, 10));

    mod.ReactStub.__beginRender();
    const tree = mod.ResourceTabView(props);
    mod.ReactStub.__flushEffects();
    await new Promise((r) => setTimeout(r, 10));
    const detailNode = findNode(tree, (n) => n.type === mod.DetailStub.ResourceDetail);
    assert.ok(detailNode);

    // Main case: template-only reference -> template listed separately, no empty active-consumer line.
    detailNode.props.onDeleteCombo("combo-k", "组合 K");
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(confirms.length, 1);
    assert.match(confirms[0].text, /受影响的项目组模板（1）：研发标准组/);
    assert.doesNotMatch(confirms[0].text, /当前在用方/);

    // Boundary: active user + template + incomplete warning coexist cleanly.
    findResponse = {
      complete: false,
      users: [
        { ref: "identity:lead", label: "身份", name: "组长身份" },
        { ref: "template:tpl-dev", label: "项目组模板", name: "研发标准组" },
      ],
    };
    detailNode.props.onDeleteCombo("combo-k", "组合 K");
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(confirms.length, 2);
    assert.match(confirms[1].text, /当前在用方（1）：组长身份/);
    assert.match(confirms[1].text, /受影响的项目组模板（1）：研发标准组/);
    assert.match(confirms[1].text, /未能完整读取本地使用方/);
  });
});
