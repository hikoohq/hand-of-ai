import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { i18n, slugifyHikooId, validateHikooIdInput } from "@hikoo-core/ai-weaver-ui";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src", import.meta.url)),
    loader: "ts",
    contents: `export * from "./hand-types.ts"; export * from "./skill-content-diff.ts";`,
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [{
    name: "resolve-hikoo-packages",
    setup(builder) {
      builder.onResolve({ filter: /^@hikoo-core\// }, ({ path }) => ({
        path: import.meta.resolve(path), external: true,
      }));
    },
  }],
});
const handModelUrl = `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`;
const {
  errorText,
  credentialKeys,
  mcpUrlErrorMessage,
  parseSkillContentConflict,
  computeSkillContentDiff,
  createSkillEditBase,
  syncSkillEditBaseOnServerData,
  adoptSkillConflictDiskContent,
  resolveEffectiveSkillServerContent,
} = await import(handModelUrl);

test("Hand explains save conflicts and invalid working directories in the selected language", (t) => {
  const initialLocale = i18n.get();
  t.after(() => i18n.set(initialLocale));
  const occupied = { code: "CONFLICT", details: { code: "MCP_ID_EXISTS", id: "git-mcp" } };
  const changed = { code: "CONFLICT", details: { code: "COMBINATION_CONFLICT" } };
  const toolConflict = {
    code: "INVALID_ARGUMENT",
    details: { code: "TOOL_CONFLICT", target: "skill:demo-skill", sources: ["skill:demo-a", "skill:demo-b"] },
  };
  const directory = { code: "INVALID_ARGUMENT", details: { code: "INVALID_MCP_CWD" } };
  const key = { code: "INVALID_ARGUMENT", details: { code: "UNRECOGNIZED_MCP_CREDENTIAL_KEY" } };
  const link = { code: "INVALID_ARGUMENT", details: { code: "SKILL_SYMLINK_ESCAPE", name: "notes.md" } };
  const binary = { code: "CONFLICT", details: { code: "BINARY_CONFLICT", name: "asset.bin" } };

  i18n.set("zh-CN");
  assert.match(errorText(occupied), /git-mcp.*被占用/);
  assert.match(errorText(changed), /刷新/);
  assert.match(errorText(toolConflict), /demo-a.*demo-b.*demo-skill/);
  assert.match(errorText(directory), /绝对路径/);
  assert.match(errorText(key), /密钥名称/);
  assert.match(errorText(link), /notes\.md.*目录之外/);
  assert.match(errorText(binary), /asset\.bin.*格式不同/);

  i18n.set("en");
  assert.match(errorText(occupied), /git-mcp.*already in use/i);
  assert.match(errorText(changed), /refresh/i);
  assert.match(errorText(toolConflict), /demo-a.*demo-b.*demo-skill/i);
  assert.doesNotMatch(errorText(toolConflict), /[\u4e00-\u9fff]/);
  assert.match(errorText(directory), /absolute path/i);
  assert.match(errorText(key), /credential key/i);
  assert.match(errorText(link), /notes\.md.*outside the Skill directory/i);
  assert.match(errorText(binary), /asset\.bin.*incompatible formats/i);
});

test("credential keys retain underscores, deduplicate and reject assignments or paths", () => {
  assert.deepEqual(credentialKeys(" GITHUB_TOKEN\r\n\nAUTH_HEADER\nGITHUB_TOKEN\n"), ["GITHUB_TOKEN", "AUTH_HEADER"]);
  for (const invalid of ["TOKEN=value", "TOKEN/PATH", "TWO KEYS"]) {
    assert.throws(() => credentialKeys(invalid));
  }
});

test("optional Hand target IDs accept an empty value and derive a valid ID from a name", () => {
  const options = { required: false };
  assert.equal(validateHikooIdInput("", options).code, "ok");
  assert.equal(validateHikooIdInput(" ", options).code, "invalid_chars");
  const derived = slugifyHikooId("Review Skill", { fallbackPrefix: "skill" });
  assert.equal(derived, "review-skill");
  assert.equal(validateHikooIdInput(derived, options).code, "ok");
});

test("Hand explains invalid target ID issues from RPC using the shared rules", (t) => {
  const initialLocale = i18n.get();
  t.after(() => i18n.set(initialLocale));
  i18n.set("zh-CN");
  const raw = "Invalid Hikoo resource ID.";
  const message = errorText({ code: "INVALID_ARGUMENT", details: { issues: [{ path: "targetId", message: raw }] } });
  assert.match(message, /targetId.*小写字母.*连字符/);
  assert.ok(!message.includes(raw));
});

test("mcpUrlErrorMessage accepts valid HTTP(S) URLs and explains all invalid cases in zh-CN and en", (t) => {
  const initialLocale = i18n.get();
  t.after(() => i18n.set(initialLocale));

  const validUrls = [
    "http://localhost:3000/mcp",
    "https://example.com/mcp",
    "HTTPS://API.EXAMPLE.COM:8443/v1/mcp?token_type=header&v=2#frag",
    "http://127.0.0.1:8080/sse",
    "http://[::1]:8080/mcp",
    "  https://example.com/@org/mcp?ref=a@b  ",
  ];

  for (const locale of ["zh-CN", "en"]) {
    i18n.set(locale);
    for (const url of validUrls) {
      assert.equal(mcpUrlErrorMessage(url), undefined, `Expected valid (${locale}): ${url}`);
    }
  }

  // zh-CN negative cases (5 categories)
  i18n.set("zh-CN");
  for (const blank of ["", "   ", "\n\t"]) {
    assert.match(mcpUrlErrorMessage(blank) ?? "", /请输入服务地址 URL/);
  }
  for (const spaced of [
    "https://example.com/mcp path",
    "https://example.com/\nmcp",
    "https://example.com/\tmcp",
  ]) {
    assert.match(mcpUrlErrorMessage(spaced) ?? "", /空格或换行/);
  }
  for (const badProto of [
    "example.com/mcp",
    "ftp://example.com/mcp",
    "ws://localhost:8080/mcp",
    "javascript:alert(1)",
  ]) {
    assert.match(mcpUrlErrorMessage(badProto) ?? "", /http:\/\/ 或 https:\/\//);
  }
  for (const embedded of [
    "https://user:pass@example.com/mcp",
    "https://token@example.com/mcp",
    "https://:@example.com/mcp",
  ]) {
    assert.match(mcpUrlErrorMessage(embedded) ?? "", /请勿在 URL 中嵌入用户名或密码/);
  }
  for (const malformed of [
    "https://",
    "http://:8080/mcp",
    "https://example.com:99999/mcp",
    "https://[::1/mcp",
  ]) {
    assert.match(mcpUrlErrorMessage(malformed) ?? "", /请输入合法的服务地址 URL/);
  }

  // en negative cases (5 categories)
  i18n.set("en");
  assert.match(mcpUrlErrorMessage("   ") ?? "", /Please enter a service endpoint URL/i);
  assert.match(mcpUrlErrorMessage("https://example.com/my mcp") ?? "", /spaces or line breaks/i);
  assert.match(mcpUrlErrorMessage("ws://example.com/mcp") ?? "", /start with http:\/\/ or https:\/\//i);
  assert.match(mcpUrlErrorMessage("https://user:pass@example.com/mcp") ?? "", /Do not embed credentials/i);
  assert.match(mcpUrlErrorMessage("https://example.com:99999/mcp") ?? "", /Enter a valid endpoint URL/i);
});

test("W7-17: parses SKILL_CONTENT_CONFLICT details, localizes message, and computes normalized line diffs", (t) => {
  const prev = i18n.get();
  t.after(() => i18n.set(prev));
  const conflictErr = {
    code: "CONFLICT",
    details: { code: "SKILL_CONTENT_CONFLICT", id: "review-skill", content: "# Title\nmarket v2", contentRevision: "rev-2" },
  };
  assert.deepEqual(parseSkillContentConflict(conflictErr), {
    id: "review-skill",
    content: "# Title\nmarket v2",
    contentRevision: "rev-2",
  });
  assert.equal(parseSkillContentConflict(new Error("other")), null);

  i18n.set("zh-CN");
  assert.match(errorText(conflictErr), /SKILL\.md.*草稿/);
  i18n.set("en");
  assert.match(errorText(conflictErr), /SKILL\.md.*draft/i);
  assert.doesNotMatch(errorText(conflictErr), /[\u4e00-\u9fff]/);

  const diff = computeSkillContentDiff("# Title\nmarket v2\nshared", "# Title\nlocal rule\nshared");
  assert.equal(diff.equal, false);
  assert.equal(diff.diskOnlyCount, 1);
  assert.equal(diff.draftOnlyCount, 1);
  assert.equal(computeSkillContentDiff("a\r\nb", "a\nb").equal, true);

  // M1 path 1: undoing A -> X -> A while disk is B/revB must NOT advance editBase to revB
  const baseA = createSkillEditBase("review-skill", "rev-a", "A");
  const afterUndo = syncSkillEditBaseOnServerData(baseA, {
    entityId: "review-skill",
    dataRevision: "rev-b",
    dataContent: "B",
    draftContent: "A",
    hasConflict: false,
  });
  assert.equal(afterUndo.revision, "rev-a");
  assert.equal(afterUndo.content, "A");

  // M1 path 2: adopting disk B/revB must NOT let stale A/revA detail read-back pull editBase or server content backwards
  const adoptedB = adoptSkillConflictDiskContent(baseA, { id: "review-skill", content: "B", contentRevision: "rev-b" }, "rev-a");
  assert.equal(adoptedB.revision, "rev-b");
  assert.equal(
    resolveEffectiveSkillServerContent(adoptedB, { id: "review-skill", content: "A", contentRevision: "rev-a" }),
    "B",
  );
  const afterStaleRead = syncSkillEditBaseOnServerData(adoptedB, {
    entityId: "review-skill",
    dataRevision: "rev-a",
    dataContent: "A",
    draftContent: "B2",
    hasConflict: false,
  });
  assert.equal(afterStaleRead.revision, "rev-b");
  // Clean draft actually adopting a fresh revision advances editBase
  const syncedC = syncSkillEditBaseOnServerData(adoptedB, {
    entityId: "review-skill",
    dataRevision: "rev-c",
    dataContent: "C",
    draftContent: "C",
    hasConflict: false,
  });
  assert.equal(syncedC.revision, "rev-c");
});
