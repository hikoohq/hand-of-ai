import { getReactProps, installFakeDom } from "@hikoo-core/ai-weaver-ui/testing/dom";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

function installMinimalDom(t) {
  const { document, window: win, restore } = installFakeDom();
  document.documentElement.dataset.spReducedMotion = "true";
  document.hidden = false;
  win.location = { hash: "#embedded", search: "" };
  win.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  win.requestAnimationFrame = (cb) => { cb(0); return 1; };
  win.cancelAnimationFrame = () => {};
  globalThis.requestAnimationFrame = win.requestAnimationFrame;
  globalThis.cancelAnimationFrame = win.cancelAnimationFrame;
  t.after(restore);
  return { document };
}

function reactProps(el) {
  return getReactProps(el) ?? {};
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
