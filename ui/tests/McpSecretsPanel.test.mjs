import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createHandOfAiPlugin, PLUGIN_ID } from "../../dist/index.js";

test("Authorization and X-API-Key explain exactly what to enter for each secret HTTP header", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "hand-mcp-secrets-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const outfile = join(tmp, "panel.cjs");
  const require = createRequire(import.meta.url);
  const reactRoot = dirname(require.resolve("react/package.json"));
  await build({
    bundle: true,
    format: "cjs",
    platform: "node",
    outfile,
    jsx: "automatic",
    logLevel: "silent",
    alias: { react: reactRoot },
    define: { "process.env.NODE_ENV": '"production"' },
    stdin: {
      resolveDir: fileURLToPath(new URL(".", import.meta.url)),
      loader: "tsx",
      contents: `
      import { renderToStaticMarkup } from "react-dom/server";
      import { McpSecretsPanel } from "../src/components/McpSecretsPanel.tsx";
      export function render(mcp) {
        return renderToStaticMarkup(<McpSecretsPanel mcp={mcp}
          active={true} harnessRefreshTick={0} onRefreshMcp={async()=>{}}/>);
      }
    `,
    },
  });
  const { render } = require(outfile);
  const host = {
    async callCapability(_capability, method, params) {
      switch (method) {
        case "tags.get": return [];
        case "mcp.secrets.status": return params.keys.map(key => ({ key, configured: false }));
        default: throw new Error("Unexpected host call: " + method);
      }
    },
  };
  const { methods } = await createHandOfAiPlugin().activate({
    pluginId: PLUGIN_ID, homeDir: tmp, dataDir: tmp, cacheDir: tmp, configDir: tmp, host,
  });
  const ownUi = { callerKind: "ui", callerId: PLUGIN_ID };
  const id = "docs-work";
  const source = { specVersion: "1", type: "http", url: "https://example.invalid/mcp" };
  const headers = Object.fromEntries(["authorization", "X-API-Key"].map(key => [key, { $secret: `mcp/${id}/${key}` }]));
  const document = { ...source, headers };
  const save = (doc, caller = ownUi) => methods["ui.mcp.save"]({ id, document: doc }, caller);
  await assert.rejects(save(document, { callerKind: "plugin", callerId: "hikoo.other" }), { code: "FORBIDDEN" });
  await assert.rejects(save({ mcpServers: { [id]: source } }), { code: "INVALID_ARGUMENT" });
  await assert.rejects(save({ ...source, headers: { authorization: { $secret: "mcp/other/authorization" } } }), { code: "INVALID_ARGUMENT" });
  const file = join(tmp, "mcp", id + ".json");
  await assert.rejects(readFile(file), { code: "ENOENT" });
  assert.deepEqual(await save(document), { id });
  await assert.rejects(save({ ...document, url: "https://other.invalid" }), { code: "CONFLICT" });
  assert.deepEqual(JSON.parse(await readFile(file)), document);
  const detail = await methods["ui.mcp.get"]({ id }, ownUi);
  const html = render(detail);
  assert.match(html, /Authorization 会原样发送/);
  assert.match(html, /Bearer &lt;your-token&gt;/);
  assert.match(html, /X-API-Key 会原样发送，请输入服务提供的原始密钥/);
  const stdio = {
    specVersion: "1", name: "Local files", type: "stdio", command: "npx", args: ["-y", "fixture-mcp"],
    env: { authorization: { $secret: "mcp/local-files/authorization" } }, "x-hikoo-market": { version: "1.0.0" },
  };
  await methods["ui.mcp.save"]({ id: "local-files", document: stdio }, ownUi);
  const envDetail = await methods["ui.mcp.get"]({ id: "local-files" }, ownUi);
  assert.deepEqual(JSON.parse(await readFile(join(tmp, "mcp", "local-files.json"))), stdio);
  assert.deepEqual([envDetail.fromMarket, envDetail.command, envDetail.args], [true, "npx", stdio.args]);
  assert.doesNotMatch(render(envDetail), /会原样发送/);
  assert.doesNotMatch(render({ ...detail, headers: [{ key: "X-API-Key", publicValue: "fixture", secret: false }] }), /会原样发送/);
});
