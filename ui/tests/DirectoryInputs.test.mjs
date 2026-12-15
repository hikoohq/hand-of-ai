import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

test("ResourceFormPane and McpCwdField render single editable DirectoryPickerField with browse button (#A1)", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "hand-dir-inputs-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const outfile = join(tmp, "inputs.cjs");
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
      import { McpCwdField } from "../src/components/McpCwdField.tsx";
      import { SkillFormPane } from "../src/components/ResourceFormPane.tsx";
      const bridge = {
        platform: "darwin",
        homeDir: "/Users/tester",
        invoke: async () => ({}),
        onEvent: () => () => undefined,
        getPreferences: async () => ({ locale: "zh-CN", theme: "day", density: "compact", motion: "system" }),
        setPreferences: async (p) => p,
        onPreferencesChange: () => () => undefined,
        chooseDirectory: async () => "/Users/tester/picked",
      };
      export function renderSkillCreate() {
        return renderToStaticMarkup(
          <UiBridgeProvider bridge={bridge} scrollbars="native">
            <SkillFormPane allTags={[]} onCancel={() => {}} onDirtyChange={() => {}} onSaved={async () => {}} />
          </UiBridgeProvider>,
        );
      }
      export function renderMcpCwd() {
        return renderToStaticMarkup(
          <UiBridgeProvider bridge={bridge} scrollbars="native">
            <McpCwdField id="mcp-cwd" name="cwd" value="/Users/tester/work" onChange={() => {}} />
          </UiBridgeProvider>,
        );
      }
    `,
    },
  });
  const { renderSkillCreate, renderMcpCwd } = require(outfile);

  const skillHtml = renderSkillCreate();
  const pathInputs = skillHtml.match(/name="path"/g) ?? [];
  assert.equal(pathInputs.length, 1, "Skill form must render exactly one editable path input (no duplicate input)");
  assert.match(skillHtml, /class="sp-directory-input"/);
  assert.match(skillHtml, /选择目录…/);
  assert.match(skillHtml, /预检/);

  const cwdHtml = renderMcpCwd();
  assert.match(cwdHtml, /class="sp-directory-input"/);
  assert.match(cwdHtml, /name="cwd"/);
  assert.match(cwdHtml, /value="\/Users\/tester\/work"/);
  assert.match(cwdHtml, /选择文件夹/);
});
