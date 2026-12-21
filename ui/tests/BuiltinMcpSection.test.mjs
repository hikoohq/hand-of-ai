import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build, stop } from "esbuild";

test("BuiltinMcpSection & BuiltinMcpDetail render compact selectable list and wide right-pane read-only detail (#41)", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "hand-builtin-mcp-"));
  t.after(async () => {
    await stop();
    await rm(tmp, { recursive: true, force: true });
  });
  const outfile = join(tmp, "builtin.cjs");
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
      import { UiBridgeProvider } from "@hikoo-core/ai-weaver-ui/react";
      import { BuiltinMcpDetail, BuiltinMcpSection, filterBuiltinMcps } from "../src/components/BuiltinMcpSection.tsx";
      import { t } from "../src/i18n.ts";
      import { i18n } from "@hikoo-core/ai-weaver-ui";
      const bridge = {
        platform: "darwin",
        invoke: async () => ({}),
        onEvent: () => () => undefined,
        getPreferences: async () => ({ locale: "zh-CN", theme: "day", density: "compact", motion: "system" }),
        setPreferences: async (p) => p,
        onPreferencesChange: () => () => undefined,
      };
      export const sample = [
        {
          name: "hikoo-group-chat",
          scope: "member",
          providerPluginId: "hikoo.as-ai-has-written",
          providerVersion: "0.4.16",
          tools: [
            { name: "send_message", description: "Publish a group message." },
            { name: "list_members", description: "List group members.", readOnly: true },
          ],
        },
        {
          name: "hikoo-secretary",
          scope: "secretary",
          providerPluginId: "hikoo.as-ai-has-written",
          providerVersion: "0.4.16",
          tools: [
            { name: "read_previous_context", description: "Read previous secretary session.", readOnly: true },
          ],
        },
      ];
      export function renderList(items, query = "", selectedName = null) {
        return renderToStaticMarkup(
          <UiBridgeProvider bridge={bridge} scrollbars="native">
            <BuiltinMcpSection items={items} filterQuery={query} selectedName={selectedName} />
          </UiBridgeProvider>,
        );
      }
      export function renderDetail(item) {
        return renderToStaticMarkup(
          <UiBridgeProvider bridge={bridge} scrollbars="native">
            <BuiltinMcpDetail item={item} />
          </UiBridgeProvider>,
        );
      }
      export { filterBuiltinMcps, t, i18n };
    `,
    },
  });
  const { sample, renderList, renderDetail, filterBuiltinMcps, t: tr, i18n } = require(outfile);

  const html = renderList(sample, "", "hikoo-secretary");
  assert.match(html, /系统内置 MCP/);
  assert.match(html, /系统按角色自动注入 · 不可删改/);
  assert.match(html, /hikoo-group-chat/);
  assert.match(html, /hikoo-secretary/);
  assert.match(html, /v0\.4\.16/);
  assert.match(html, /2 个工具/);
  assert.match(html, /1 个工具/);
  assert.match(html, /aria-pressed="true"/);
  assert.doesNotMatch(html, /data-collapsible-doc-block="true"/, "no narrow left-pane inline accordion");
  assert.doesNotMatch(html, /read_previous_context/, "tools render in wide right detail pane instead of narrow list");
  assert.doesNotMatch(html, /删除|编辑|保存/);

  const detailHtml = renderDetail(sample[1]);
  assert.match(detailHtml, /data-builtin-mcp-detail="hikoo-secretary"/);
  assert.match(detailHtml, /read_previous_context/);
  assert.match(detailHtml, /只读/);
  assert.match(detailHtml, /v0\.4\.16/);
  assert.doesNotMatch(detailHtml, /删除|编辑|保存/);

  assert.equal(filterBuiltinMcps(sample, "read_previous_context").length, 1);
  assert.equal(filterBuiltinMcps(sample, "read_previous_context")[0].name, "hikoo-secretary");
  assert.equal(filterBuiltinMcps(sample, "nonexistent-tool").length, 0);
  assert.equal(renderList([]), "");

  i18n.set("zh-CN");
  assert.equal(tr("hand.mcp.listCountWithBuiltin", "", { custom: 0, builtin: 3 }), "自定义 0 · 内置 3");
  assert.equal(tr("hand.status.mcpWithBuiltin", "", { custom: 0, builtin: 3 }), "MCP 0（内置 3）");
  i18n.set("en");
  assert.equal(tr("hand.mcp.listCountWithBuiltin", "", { custom: 0, builtin: 3 }), "Custom 0 · Built-in 3");
  assert.equal(tr("hand.status.mcpWithBuiltin", "", { custom: 0, builtin: 3 }), "0 MCP (3 built-in)");
});
