import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { i18n } from "@hikoo-core/ai-weaver-ui";
import {
  clearStaleAutoFilledSkillFields,
  hasCommandWhitespace,
  splitStdioCommandLine,
} from "../src/hand-validation.ts";
import { t } from "../src/i18n.ts";

const HAND_UI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("hand-of-ai command and Skill form behavior", () => {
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

  it("V18-57: resource load failure prefixes and separator localize cleanly in English without Chinese leaks", () => {
    const prev = i18n.get();
    try {
      i18n.set("en");
      const msg = [
        t("hand.list.loadFailedItem", "{kind}：{error}", { kind: t("hand.kind.skill", "Skill"), error: "timeout" }),
        t("hand.list.loadFailedItem", "{kind}：{error}", { kind: t("hand.kind.comboShort", "组合"), error: "boom" }),
      ].join(t("hand.list.loadFailedSep", "；"));
      assert.equal(msg, "Skill: timeout; Combo: boom");
      assert.doesNotMatch(msg, /[\u4e00-\u9fff：；]/);

      i18n.set("zh-CN");
      const zhMsg = t("hand.list.loadFailedItem", "{kind}：{error}", {
        kind: t("hand.kind.comboShort", "组合"),
        error: "网络超时",
      });
      assert.equal(zhMsg, "组合：网络超时");

      const handAppSrc = readFileSync(resolve(HAND_UI_ROOT, "src/HandApp.tsx"), "utf8");
      assert.doesNotMatch(handAppSrc, /`组合：/);
      assert.doesNotMatch(handAppSrc, /loadFailures\.join\("；"\)/);
    } finally {
      i18n.set(prev);
    }
  });
});
