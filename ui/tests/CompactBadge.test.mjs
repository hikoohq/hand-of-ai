import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

test("compactHarnessBadgeName shortens verbose harness display names cleanly for card badges", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "hand-compact-badge-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const outfile = join(tmp, "compact-badge.cjs");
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
      import { i18n } from "@hikoo-core/ai-weaver-ui";
      import { PaperToastProvider, UiBridgeProvider } from "@hikoo-core/ai-weaver-ui/react";
      import { compactHarnessBadgeName } from "../src/catalog-model.ts";
      import { ResourceTabView } from "../src/components/ResourceTabView.tsx";

      export { compactHarnessBadgeName, i18n };

      const bridge = {
        platform: "darwin",
        invoke: async () => ({}),
        onEvent: () => () => undefined,
        getPreferences: async () => ({ locale: "zh-CN", theme: "day", density: "compact", motion: "system" }),
        setPreferences: async (p) => p,
        onPreferencesChange: () => () => undefined,
      };

      export function renderCards(kind, items, locale = "zh-CN") {
        i18n.set(locale);
        return renderToStaticMarkup(
          <UiBridgeProvider bridge={bridge} scrollbars="native">
            <PaperToastProvider>
              <ResourceTabView
                kind={kind}
                skills={kind === "skill" ? items : []}
                mcp={kind === "mcp" ? items : []}
                combinations={[]}
                builtinMcps={[]}
                catalogErrors={[]}
                loading={false}
                selectedId={null}
                onSelect={() => {}}
                onDirtyChange={() => {}}
                onReloadResources={async () => {}}
                onOpenPublish={() => {}}
                onJump={() => {}}
              />
            </PaperToastProvider>
          </UiBridgeProvider>,
        );
      }
      `,
    },
  });

  const { compactHarnessBadgeName, renderCards, i18n } = require(outfile);
  const prevLocale = i18n.get();
  t.after(() => i18n.set(prevLocale));

  assert.equal(compactHarnessBadgeName("Antigravity (Desktop)"), "Antigravity");
  assert.equal(compactHarnessBadgeName("Codex (Desktop / CLI)"), "Codex");
  assert.equal(compactHarnessBadgeName("Claude (CLI / Desktop)"), "Claude");
  assert.equal(compactHarnessBadgeName("Cursor Agent CLI"), "Cursor");
  assert.equal(compactHarnessBadgeName("OpenCode CLI"), "OpenCode");
  assert.equal(compactHarnessBadgeName("Claude Code"), "Claude Code");

  const skillHtml = renderCards(
    "skill",
    [
      {
        id: "sk-1",
        title: "novel-lore-bible",
        targetId: "native-antigravity-novel-lore-bible",
        summary: "Lore consistency guide",
        userTags: [],
        harnessSource: {
          harnessId: "ag",
          displayName: "Antigravity (Desktop)",
          sourcePath: "/Users/example/.gemini/antigravity/skills/novel-lore-bible",
        },
      },
    ],
    "zh-CN",
  );
  assert.match(skillHtml, /paper-card-badge-tip/);
  assert.match(skillHtml, /paper-card-badge-icon/);
  assert.match(skillHtml, />Antigravity</);
  assert.match(skillHtml, /aria-label="来自 Antigravity \(Desktop\) · 软链"/);
  assert.doesNotMatch(skillHtml, />来自 Antigravity \(Desktop\) · 软链</);

  const mcpHtml = renderCards(
    "mcp",
    [
      {
        id: "mcp-1",
        title: "filesystem-bridge",
        targetId: "native-claude-filesystem",
        transport: "stdio",
        summary: "Local workspace access",
        userTags: [],
        harnessSource: {
          harnessId: "claude",
          displayName: "Claude Code",
          sourcePath: "/Users/example/.claude/mcp.json",
        },
      },
    ],
    "en",
  );
  assert.match(mcpHtml, /paper-card-badge-tip/);
  assert.match(mcpHtml, /paper-card-badge-icon/);
  assert.match(mcpHtml, />Claude Code</);
  assert.match(mcpHtml, /aria-label="From Claude Code · Mapped"/);
});
