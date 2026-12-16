import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { i18n, slugifyHikooId, validateHikooIdInput } from "@hikoo-core/ai-weaver-ui";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("../src/hand-types.ts", import.meta.url))],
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
const { errorText, credentialKeys } = await import(handModelUrl);

test("Hand explains save conflicts and invalid working directories in the selected language", (t) => {
  const initialLocale = i18n.get();
  t.after(() => i18n.set(initialLocale));
  const occupied = { code: "CONFLICT", details: { code: "MCP_ID_EXISTS", id: "git-mcp" } };
  const changed = { code: "CONFLICT", details: { code: "COMBINATION_CONFLICT" } };
  const directory = { code: "INVALID_ARGUMENT", details: { code: "INVALID_MCP_CWD" } };
  const key = { code: "INVALID_ARGUMENT", details: { code: "UNRECOGNIZED_MCP_CREDENTIAL_KEY" } };
  const link = { code: "INVALID_ARGUMENT", details: { code: "SKILL_SYMLINK_ESCAPE", name: "notes.md" } };
  const binary = { code: "CONFLICT", details: { code: "BINARY_CONFLICT", name: "asset.bin" } };

  i18n.set("zh-CN");
  assert.match(errorText(occupied), /git-mcp.*被占用/);
  assert.match(errorText(changed), /刷新/);
  assert.match(errorText(directory), /绝对路径/);
  assert.match(errorText(key), /密钥名称/);
  assert.match(errorText(link), /notes\.md.*目录之外/);
  assert.match(errorText(binary), /asset\.bin.*格式不同/);

  i18n.set("en");
  assert.match(errorText(occupied), /git-mcp.*already in use/i);
  assert.match(errorText(changed), /refresh/i);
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
