import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

test("SkillDetailView renders a lightweight copy-ID button next to targetId for both editable and read-only skills", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "hand-skill-copy-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const outfile = join(tmp, "skill-detail.cjs");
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
      import { PaperToastProvider, UiBridgeProvider } from "@hikoo-core/ai-weaver-ui/react";
      import { ResourceDetail } from "../src/components/ResourceDetail.tsx";
      const bridge = {
        platform: "darwin",
        invoke: async () => ({}),
        onEvent: () => () => undefined,
        getPreferences: async () => ({ locale: "zh-CN", theme: "day", density: "compact", motion: "system" }),
        setPreferences: async (p) => p,
        onPreferencesChange: () => () => undefined,
      };
      export function renderSkill(skill) {
        return renderToStaticMarkup(
          <UiBridgeProvider bridge={bridge} scrollbars="native">
            <PaperToastProvider>
              <ResourceDetail
                detail={{ kind: "skill", data: skill, usage: { complete: true, users: [] } }}
                active={true}
                skills={[]}
                mcp={[]}
                combinations={[]}
                allTags={[]}
                actionError={null}
                harnessRefreshTick={0}
                onSaved={() => {}}
                onJump={() => {}}
                onRefreshCurrentMcp={async () => {}}
                onOpenMerge={() => {}}
                onOpenPublish={() => {}}
                onDeleteSkill={() => {}}
                onDeleteMcp={() => {}}
                onDeleteCombo={() => {}}
              />
            </PaperToastProvider>
          </UiBridgeProvider>,
        );
      }
    `,
    },
  });
  const { renderSkill } = require(outfile);

  const editableHtml = renderSkill({
    id: "skill-1",
    name: "UI Polish Kit",
    targetId: "ui-polish-kit",
    entryFile: "SKILL.md",
    digest: "abcdef0123456789abcdef0123456789",
    content: "# UI Polish Kit",
    userTags: [],
  });
  assert.match(editableHtml, /data-action="copy-skill-id"/);
  assert.match(editableHtml, /复制标识/);
  assert.match(editableHtml, /value="ui-polish-kit"/);
  assert.doesNotMatch(editableHtml, /data-page-save-bar="true"/, "clean edit state hides PageSaveBar by default");
  assert.doesNotMatch(editableHtml, /spc-save-bar|spc-pill/);

  const readonlyHtml = renderSkill({
    id: "skill-2",
    name: "Native Skill",
    targetId: "claude-native-skill",
    entryFile: "SKILL.md",
    digest: "1234567890abcdef1234567890abcdef",
    content: "# Native",
    userTags: [],
    harnessSource: {
      harnessId: "claude",
      displayName: "Claude Code",
      sourcePath: "/Users/example/.claude/skills/native",
    },
  });
  assert.match(readonlyHtml, /data-action="copy-skill-id"/);
  assert.match(readonlyHtml, /复制标识/);
  assert.match(readonlyHtml, /claude-native-skill/);
  assert.match(readonlyHtml, /data-collapsible-doc-block="true"/);
  assert.doesNotMatch(readonlyHtml, /data-page-save-bar="true"/, "clean read-only state hides PageSaveBar by default");
  assert.doesNotMatch(readonlyHtml, /spc-save-bar|spc-pill/);
});
