import { getReactProps, installFakeDom } from "@hikoo-core/ai-weaver-ui/testing/dom";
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

  const { doc, restore } = installFakeDom();
  t.after(restore);

  const reactProps = getReactProps;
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
