import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

test("BuiltinMcpSection renders read-only system MCP servers, filters by server or tool, and hides when empty", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "hand-builtin-mcp-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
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
      import { BuiltinMcpSection, filterBuiltinMcps } from "../src/components/BuiltinMcpSection.tsx";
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
      export function renderList(items, query = "", defaultOpen = false) {
        return renderToStaticMarkup(
          <UiBridgeProvider bridge={bridge} scrollbars="native">
            <BuiltinMcpSection items={items} filterQuery={query} defaultOpen={defaultOpen} />
          </UiBridgeProvider>,
        );
      }
      export { filterBuiltinMcps, t, i18n };
    `,
    },
  });
  const { sample, renderList, filterBuiltinMcps, t: tr, i18n } = require(outfile);

  const html = renderList(sample);
  assert.match(html, /系统内置 MCP/);
  assert.match(html, /系统按角色自动注入 · 不可删改/);
  assert.match(html, /hikoo-group-chat/);
  assert.match(html, /hikoo-secretary/);
  assert.match(html, /2 个工具/);
  assert.match(html, /1 个工具/);
  assert.match(html, /data-collapsible-doc-block="true"/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /read_previous_context/, "collapsed by default via CollapsibleDocBlock");
  assert.doesNotMatch(html, /删除|编辑|保存/);

  const expandedHtml = renderList(sample, "", true);
  assert.match(expandedHtml, /read_previous_context/);
  assert.match(expandedHtml, /只读/);
  assert.doesNotMatch(expandedHtml, /删除|编辑|保存/);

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
