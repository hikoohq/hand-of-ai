import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  clearStaleAutoFilledSkillFields,
  hasCommandWhitespace,
  splitStdioCommandLine,
  validateMcpUrl,
} from "../src/hand-validation.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const LEGACY_TERMS =
  /友AI之馆|万径通|AI之手|命途|AI的回响|忆庭|AI 市集|AI市集|云石市集|星河阁|Library of AI|Gate of AI|Hand of AI|Path of AI|Echoes of AI|Market of AI/;

function collectFiles(dir, exts) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

describe("hand-of-ai Wave 1 polish guards & validation helpers", () => {
  it("#49 stdio command whitespace detection and one-click argument splitting work cleanly", () => {
    assert.equal(hasCommandWhitespace("npx"), false);
    assert.equal(hasCommandWhitespace("   npx  "), false);
    assert.equal(hasCommandWhitespace("npx -y @modelcontextprotocol/server-filesystem"), true);

    assert.equal(splitStdioCommandLine("npx"), null);
    assert.deepEqual(
      splitStdioCommandLine("npx -y @modelcontextprotocol/server-filesystem /tmp/dir", "--verbose\n"),
      {
        command: "npx",
        argsText: "-y\n@modelcontextprotocol/server-filesystem\n/tmp/dir\n--verbose",
      },
    );
    // Any command containing quotes or backslashes returns null (UI prompts manual input) (#49)
    assert.equal(splitStdioCommandLine('node "my script.js" --flag=\'a b\''), null);
    assert.equal(splitStdioCommandLine('"C:\\Program Files\\node.exe" "C:\\My Docs\\app.js"'), null);
    assert.equal(splitStdioCommandLine("node C:\\Users\\demo\\app.js"), null);
    assert.equal(splitStdioCommandLine('node "unclosed arg'), null);
    assert.equal(splitStdioCommandLine('node app.js --label ""'), null);
  });

  it("#90 changing Skill directory immediately clears stale auto-filled fields while keeping manual edits", () => {
    // 1) Switch directory without re-inspecting: both auto-filled name and targetId clear immediately
    const case1 = clearStaleAutoFilledSkillFields(
      { name: "amber", targetId: "amber" },
      { name: "amber", targetId: "amber" },
    );
    assert.deepEqual(case1.patch, { name: "", targetId: "" });
    assert.deepEqual(case1.nextAutoFilled, { name: "", targetId: "" });

    // 2) Second directory switch while inspect is in-flight (already cleared): stays clean no-op
    const case2 = clearStaleAutoFilledSkillFields(
      { name: "", targetId: "" },
      case1.nextAutoFilled,
    );
    assert.deepEqual(case2.patch, {});
    assert.deepEqual(case2.nextAutoFilled, { name: "", targetId: "" });

    // 3) User manually edited name but left auto-filled targetId untouched: only targetId clears
    const case3 = clearStaleAutoFilledSkillFields(
      { name: "my-custom-skill", targetId: "amber" },
      { name: "amber", targetId: "amber" },
    );
    assert.deepEqual(case3.patch, { targetId: "" });
    assert.equal("name" in case3.patch, false);

    // 4) User manually edited targetId only: only auto-filled name clears
    const case4 = clearStaleAutoFilledSkillFields(
      { name: "amber", targetId: "custom-id" },
      { name: "amber", targetId: "amber" },
    );
    assert.deepEqual(case4.patch, { name: "" });
    assert.equal("targetId" in case4.patch, false);
  });

  it("#54 remote MCP URL validator enforces http/https, valid host, and forbids embedded credentials", () => {
    assert.equal(validateMcpUrl(""), "empty");
    assert.equal(validateMcpUrl("   "), "empty");
    assert.equal(validateMcpUrl("https://mcp.example.com/sse"), null);
    assert.equal(validateMcpUrl("http://127.0.0.1:8080/mcp"), null);
    assert.equal(validateMcpUrl("https://mcp.example.com /sse"), "whitespace");
    assert.equal(validateMcpUrl("ws://mcp.example.com/ws"), "invalid_protocol");
    assert.equal(validateMcpUrl("file:///etc/passwd"), "invalid_protocol");
    assert.equal(validateMcpUrl("https://user:secret@mcp.example.com/mcp"), "embedded_credentials");
    assert.equal(validateMcpUrl("https://token@mcp.example.com/mcp"), "embedded_credentials");
    assert.equal(validateMcpUrl("not-a-url"), "invalid_url");
  });

  it("#17/#79/#50 static terminology, EN table, and i18n key completeness guard", () => {
    const uiFiles = [
      resolve(REPO_ROOT, "ui/index.html"),
      ...collectFiles(resolve(REPO_ROOT, "ui/src"), [".ts", ".tsx"]),
    ];
    for (const file of uiFiles) {
      const content = readFileSync(file, "utf8");
      const match = content.match(LEGACY_TERMS);
      assert.equal(match, null, `Legacy term "${match?.[0]}" found in ${file}`);
    }
    const contractContent = readFileSync(resolve(REPO_ROOT, "src/contract.ts"), "utf8");
    assert.equal(contractContent.match(LEGACY_TERMS), null, "Legacy term found in src/contract.ts");
    const manifest = JSON.parse(readFileSync(resolve(REPO_ROOT, "plugin.json"), "utf8"));
    for (const field of [manifest.name ?? "", manifest.ui?.title ?? ""]) {
      const match = field.match(LEGACY_TERMS);
      assert.equal(match, null, `Legacy term "${match?.[0]}" found in plugin.json`);
    }

    const i18nText = readFileSync(resolve(REPO_ROOT, "ui/src/i18n.ts"), "utf8");
    const keys = new Set();
    for (const m of i18nText.matchAll(/"([a-zA-Z0-9_.-]+)"\s*:\s*\{/g)) {
      keys.add(m[1]);
    }

    // Zero Han characters in EN i18n values
    for (const m of i18nText.matchAll(/\ben\s*:\s*"((?:\\.|[^"\\])*)"/g)) {
      assert.equal(
        /\p{Script=Han}/u.test(m[1]),
        false,
        `Unexpected CJK character in EN i18n string: "${m[1]}"`,
      );
    }

    // #50 Verify dedicated delete titles end with full-width Chinese question mark
    assert.match(i18nText, /"hand\.confirm\.deleteSkillTitle":\s*\{\s*"zh-CN":\s*"[^"]*？"/);
    assert.match(i18nText, /"hand\.confirm\.deleteComboTitle":\s*\{\s*"zh-CN":\s*"[^"]*？"/);
    assert.match(i18nText, /"hand\.confirm\.deleteMcpTitle":\s*\{\s*"zh-CN":\s*"[^"]*？"/);

    // Every literal t("hand....") call in UI must exist in i18n.ts
    for (const file of uiFiles) {
      if ((!file.endsWith(".ts") && !file.endsWith(".tsx")) || file.endsWith("/i18n.ts")) continue;
      const content = readFileSync(file, "utf8");
      for (const m of content.matchAll(/\bt\(\s*"(hand\.[a-zA-Z0-9_.-]+)"/g)) {
        assert.ok(keys.has(m[1]), `Missing i18n key "${m[1]}" referenced in ${file}`);
      }
    }
  });
});
