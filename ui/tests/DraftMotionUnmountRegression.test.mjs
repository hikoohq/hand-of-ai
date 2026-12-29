import { getReactProps, installFakeDom } from "@hikoo-core/ai-weaver-ui/testing/dom";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

function installMinimalDom(t, formShellClass) {
  const { document, container, restore } = installFakeDom();
  container.remove();
  const animateCalls = [];
  const noop = () => {};
  const decorate = (el) => {
    el.hasClass = (name) => el.classList.contains(name);
    el.getBoundingClientRect = () => {
      if (el.hasClass("sld-list-panel")) return { top: 40, left: 10, bottom: 540, right: 330, width: 320, height: 500 };
      if (el.hasClass("paper-cardlist-cell")) return { top: 120, left: 20, bottom: 176, right: 320, width: 300, height: 56 };
      if (el.hasClass(formShellClass)) return { top: 80, left: 360, bottom: 520, right: 960, width: 600, height: 440 };
      return { top: 0, left: 0, bottom: 40, right: 200, width: 200, height: 40 };
    };
    el.animate = (keyframes, options) => {
      let resolve;
      const finished = new Promise((res) => { resolve = res; });
      const entry = { el, keyframes, options, resolve };
      animateCalls.push(entry);
      return { finished, cancel: noop };
    };
    return el;
  };
  const origCreate = document.createElement.bind(document);
  const origCreateNS = document.createElementNS.bind(document);
  document.createElement = (tag) => decorate(origCreate(tag));
  document.createElementNS = (ns, tag) => decorate(origCreateNS(ns, tag));
  t.after(restore);
  return { document, animateCalls };
}

function reactProps(el) {
  return getReactProps(el) ?? {};
}

test("ResourceTabView clears dirtyByKindRef on parent-before-child unmount and animates Beat-3 FLIP ghost on create", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "hand-draft-motion-reg-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const outfile = join(tmp, "bundle.cjs");
  const require = createRequire(import.meta.url);
  await build({
    bundle: true, format: "cjs", platform: "node", outfile, jsx: "automatic", logLevel: "silent",
    alias: {
      react: dirname(require.resolve("react/package.json")),
      "react-dom": dirname(require.resolve("react-dom/package.json")),
    },
    define: { "process.env.NODE_ENV": '"development"' },
    stdin: {
      resolveDir: fileURLToPath(new URL(".", import.meta.url)),
      loader: "tsx",
      contents: `
        import React, { act } from "react";
        import { createRoot } from "react-dom/client";
        import { PaperToastProvider, UiBridgeProvider } from "@hikoo-core/ai-weaver-ui/react";
        import { ResourceTabView } from "../src/components/ResourceTabView.tsx";
        export { React, act, createRoot, PaperToastProvider, UiBridgeProvider, ResourceTabView };
      `,
    },
  });

  const OrigMessageChannel = globalThis.MessageChannel;
  const openChannels = [];
  globalThis.MessageChannel = class extends OrigMessageChannel {
    constructor() { super(); openChannels.push(this); }
  };
  t.after(() => {
    for (const ch of openChannels) { ch.port1.close(); ch.port2.close(); }
    globalThis.MessageChannel = OrigMessageChannel;
  });

  const { document, animateCalls } = installMinimalDom(t, "hand-inline-form-shell");
  const { React, act, createRoot, PaperToastProvider, UiBridgeProvider, ResourceTabView } = require(outfile);

  const dirtyByKind = { skill: { dirty: false, label: "" } };
  const bridge = {
    platform: "darwin",
    homeDir: "/Users/tester",
    invoke: async (method, params) => {
      if (method === "ui.skills.save") return { id: "skill-new-1", ...params };
      if (method === "ui.skills.get") {
        return {
          id: "skill-new-1", name: "New Skill", targetId: "skill-new-1",
          entryFile: "SKILL.md", content: "# hi", digest: "a".repeat(64),
          files: [{ path: "SKILL.md", bytes: 4 }], warnings: [], userTags: [], categories: [],
        };
      }
      if (method === "tooling.consumers.find") return { complete: true, users: [] };
      return {};
    },
    onEvent: () => () => undefined,
    getPreferences: async () => ({ locale: "zh-CN", theme: "day", density: "compact", motion: "system" }),
    setPreferences: async (p) => p,
    onPreferencesChange: () => () => undefined,
  };

  const renderTab = (root, props = {}) =>
    root.render(
      React.createElement(
        UiBridgeProvider, { bridge, scrollbars: "native" },
        React.createElement(
          PaperToastProvider, null,
          React.createElement(ResourceTabView, {
            kind: "skill", active: true, skills: [], mcp: [], combinations: [], allTags: [],
            catalogErrors: [], selectedId: null, detailRefreshTick: 0, harnessRefreshTick: 0,
            createRequestSeq: 0, discardSignal: 0,
            onSelectId: () => {}, onJump: () => {}, onReloadResources: async () => {},
            onDirtyChange: (kind, dirty, label) => { dirtyByKind[kind] = { dirty, label }; },
            onRequestConfirm: () => {},
            ...props,
          }),
        ),
      ),
    );

  // Case 1: Parent-before-child unmount while SkillFormPane create form is dirty must clear dirtyByKind["skill"]
  const container1 = document.createElement("div");
  document.body.appendChild(container1);
  const root1 = createRoot(container1);
  await act(async () => { renderTab(root1, { createRequestSeq: 0 }); });
  await act(async () => { renderTab(root1, { createRequestSeq: 1 }); });

  const nameInput = container1.findAll((el) => el.tagName === "INPUT" && (el.name === "name" || el.getAttribute("name") === "name"))[0];
  assert.ok(nameInput, "expected SkillFormPane name input in create mode");
  await act(async () => {
    nameInput.value = "Draft Unmount Skill";
    reactProps(nameInput).onChange({ target: nameInput, currentTarget: nameInput });
  });
  assert.equal(dirtyByKind.skill.dirty, true, "editing SkillFormPane must mark skill dirty");

  await act(async () => { root1.unmount(); });
  assert.equal(
    dirtyByKind.skill.dirty,
    false,
    "parent-before-child unmount of ResourceTabView must clear dirtyByKindRef.skill (must not leave stale dirty=true)",
  );

  // Case 2: Saving new Skill mounts shared .paper-flip-ghost and unmounts after WAAPI completes
  const container2 = document.createElement("div");
  document.body.appendChild(container2);
  const root2 = createRoot(container2);
  let skillsState = [];
  let selectedState = null;

  const rerenderCase2 = async (extra = {}) => {
    await act(async () => {
      renderTab(root2, {
        skills: skillsState,
        selectedId: selectedState,
        onSelectId: (id) => { selectedState = id; },
        onReloadResources: async (opts) => {
          skillsState = [{ id: "skill-new-1", title: "Flipped Skill", targetId: "skill-new-1", summary: "" }];
          if (opts?.nextSelected?.id) selectedState = opts.nextSelected.id;
          renderTab(root2, {
            skills: skillsState, selectedId: selectedState, createRequestSeq: 1,
            onSelectId: (id) => { selectedState = id; }, onReloadResources: async () => {},
          });
        },
        ...extra,
      });
    });
  };

  try {
    await rerenderCase2({ createRequestSeq: 0 });
    await rerenderCase2({ createRequestSeq: 1 });

    const dirInput = container2.findAll((el) => el.tagName === "INPUT" && (el.name === "path" || el.getAttribute("name") === "path"))[0];
    assert.ok(dirInput, "expected SkillFormPane path input");
    await act(async () => {
      dirInput.value = "/Users/tester/skills/demo";
      reactProps(dirInput).onChange({ target: dirInput, currentTarget: dirInput });
    });

    const saveBtn = container2.findAll((el) => el.tagName === "BUTTON" && el.getAttribute("data-action") === "page-save")[0];
    assert.ok(saveBtn, "expected PageSaveBar save button");
    await act(async () => {
      reactProps(saveBtn).onClick({ preventDefault: () => {}, stopPropagation: () => {} });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const ghostAnim = animateCalls.find((c) => c.el.hasClass("paper-flip-ghost"));
    assert.ok(ghostAnim, "saving create form must mount and animate shared .paper-flip-ghost");
    await act(async () => {
      ghostAnim.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    assert.equal(
      document.body.findAll((el) => el.hasClass("paper-flip-ghost")).length,
      0,
      "ghost must unmount after WAAPI finishes",
    );
  } finally {
    await act(async () => { root2.unmount(); });
  }
});
