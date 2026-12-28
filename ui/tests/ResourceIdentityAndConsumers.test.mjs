import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const UI_DIR = join(TEST_DIR, "..");

async function bundleAndLoad(contents) {
  const tmp = await mkdtemp(join(tmpdir(), "hand-identity-test-"));
  const outfile = join(tmp, "bundle.cjs");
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
    stdin: { resolveDir: TEST_DIR, loader: "tsx", contents },
  });
  return { mod: require(outfile), cleanup: () => rm(tmp, { recursive: true, force: true }) };
}

test("resource-identity-model parses backend dangling collision errors, suggests safe IDs, and builds consumer jump payloads", async (t) => {
  const { mod, cleanup } = await bundleAndLoad(`
    export * from "../src/resource-identity-model.ts";
    export { consumerKindLabel } from "../src/hand-types.ts";
  `);
  t.after(cleanup);

  const existingSkills = new Set(["existing-skill", "legacy-skill-2"]);

  assert.equal(
    mod.suggestNonCollidingResourceId("legacy-skill", existingSkills, "skill"),
    "legacy-skill-3",
  );
  assert.deepEqual(
    mod.readDanglingCombinationsFromError({
      details: {
        code: "TOOL_DANGLING_COMBINATIONS",
        id: "legacy-mcp",
        combinations: [{ id: "combo-a", name: "研发套件" }],
      },
    }),
    { id: "legacy-mcp", combinations: [{ id: "combo-a", name: "研发套件" }] },
  );

  assert.deepEqual(mod.buildConsumerNavigatePayload({ targetType: "identity", identityId: "neko" }), {
    pageId: "plugin-hikoo-path-of-ai",
    itemId: "neko",
    tab: "tools",
  });
  assert.deepEqual(mod.buildConsumerNavigatePayload({ targetType: "secretary", secretaryId: "sec-1" }), {
    pageId: "written-secretary",
    section: "secretary",
    secretaryId: "sec-1",
  });
  assert.deepEqual(
    mod.buildConsumerNavigatePayload({ targetType: "group-member", groupId: "ws-1", memberId: "lead" }),
    { pageId: "written-groups", tab: "members", workspaceId: "ws-1", itemId: "lead" },
  );
  assert.equal(mod.consumerKindLabel("secretary:sec-1", "秘书"), "秘书");
});

test("Skill and MCP detail views expose immutable resource ID alongside editable targetId with copy actions", async (t) => {
  const { mod, cleanup } = await bundleAndLoad(`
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
    export function renderDetail(detail) {
      return renderToStaticMarkup(
        <UiBridgeProvider bridge={bridge} scrollbars="native">
          <PaperToastProvider>
            <ResourceDetail
              detail={detail}
              active={true}
              skills={[]}
              mcp={[]}
              combinations={[]}
              allTags={[]}
              harnessRefreshTick={0}
              onSaved={() => {}}
              onJump={() => {}}
              onRefreshCurrentMcp={async () => {}}
              onOpenPublish={() => {}}
              onDeleteSkill={() => {}}
              onDeleteMcp={() => {}}
              onDeleteCombo={() => {}}
            />
          </PaperToastProvider>
        </UiBridgeProvider>,
      );
    }
  `);
  t.after(cleanup);

  const skillHtml = mod.renderDetail({
    kind: "skill",
    data: {
      id: "orig-skill-id",
      name: "Skill One",
      targetId: "renamed-skill-target",
      entryFile: "SKILL.md",
      digest: "abcdef0123456789abcdef0123456789",
      content: "# Skill",
      userTags: [],
    },
    usage: { complete: true, users: [] },
  });
  assert.match(skillHtml, /data-action="copy-skill-resource-id"/);
  assert.match(skillHtml, /orig-skill-id/);
  assert.match(skillHtml, /data-action="copy-skill-id"/);
  assert.match(skillHtml, /renamed-skill-target/);

  const mcpHtml = mod.renderDetail({
    kind: "mcp",
    data: {
      id: "orig-mcp-id",
      name: "MCP One",
      targetId: "renamed-mcp-target",
      transport: "stdio",
      command: "npx",
      args: [],
      env: [],
      headers: [],
      digest: "abcdef0123456789abcdef0123456789",
      userTags: [],
    },
    usage: { complete: true, users: [] },
  });
  assert.match(mcpHtml, /data-action="copy-mcp-resource-id"/);
  assert.match(mcpHtml, /orig-mcp-id/);
  assert.match(mcpHtml, /data-action="copy-mcp-id"/);
  assert.match(mcpHtml, /renamed-mcp-target/);
});

test("hand-of-ai title uses Tools branding and clears legacy 原 Harness copy", async () => {
  const html = await readFile(join(UI_DIR, "index.html"), "utf8");
  assert.match(html, /<title>工具 · Tools<\/title>/);
  const i18nSrc = await readFile(join(UI_DIR, "src/i18n.ts"), "utf8");
  assert.doesNotMatch(i18nSrc, /原\s*Harness/);
});

test("W16-M11: clearing custom targetId submits entity id and reconciles saved targetId for Skill and MCP", async (t) => {
  const { mod, cleanup } = await bundleAndLoad(`export * from "../src/resource-identity-model.ts";`);
  t.after(cleanup);

  // Positive: clearing targetId on Skill & MCP explicitly sends targetId=entityId
  const skillPayload = mod.buildSkillUpdatePayload({
    entityId: "skill-orig",
    snap: { name: "Skill A", targetId: "   ", content: "# Doc", userTags: [] },
  });
  assert.equal(skillPayload.targetId, "skill-orig");

  const baseMcp = {
    name: "MCP A", targetId: "custom-mcp", transport: "stdio", command: "npx", cwd: "",
    argsText: "", envText: "", url: "", headersText: "", userTags: [], secretDrafts: {}, clearSecretKeys: [],
  };
  const clearedMcp = { ...baseMcp, targetId: "" };
  const { payload: mcpPayload } = mod.buildMcpUpdatePayload({
    entityId: "mcp-orig", snap: clearedMcp, base: baseMcp, declaredKeys: [],
  });
  assert.equal(mcpPayload.targetId, "mcp-orig");

  // Boundary: post-save reconcile adopts server targetId when user did not type again, preserves custom edits
  const reconciled = mod.reconcileMcpDraftAfterSave(clearedMcp, clearedMcp, baseMcp, false, false, "mcp-orig");
  assert.equal(reconciled.targetId, "mcp-orig");
  const customPayload = mod.buildSkillUpdatePayload({
    entityId: "skill-orig",
    snap: { name: "Skill A", targetId: "custom-v2", content: "# Doc", userTags: [] },
  });
  assert.equal(customPayload.targetId, "custom-v2");
});
