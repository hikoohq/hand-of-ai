import { getReactProps, installFakeDom } from "@hikoo-core/ai-weaver-ui/testing/dom";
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

  const { doc, restore } = installFakeDom();
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = origCreate(tag);
    if (tag.toLowerCase() === "textarea" || tag.toLowerCase() === "input") {
      let dirtyValue = false;
      let val = "";
      let defVal = "";
      Object.defineProperties(el, {
        value: { get: () => val, set: (v) => { val = String(v ?? ""); dirtyValue = true; } },
        defaultValue: { get: () => defVal, set: (v) => { defVal = String(v ?? ""); if (!dirtyValue) val = defVal; } },
      });
    }
    return el;
  };
  t.after(restore);

  const reactProps = getReactProps;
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
