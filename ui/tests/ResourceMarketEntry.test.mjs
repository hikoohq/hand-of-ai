import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const CJK_RE = /[\u4e00-\u9fff]/;

test("ResourceTabView renders persistent single-category market button for Skill and MCP in 0-item and N-item states", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "hand-market-entry-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const outfile = join(tmp, "resource-tab.cjs");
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
        import { ResourceTabView } from "../src/components/ResourceTabView.tsx";
        import { t } from "../src/i18n.ts";

        const bridge = {
          platform: "darwin",
          invoke: async () => ({}),
          onEvent: () => () => undefined,
          getPreferences: async () => ({ locale: "zh-CN", theme: "day", density: "compact", motion: "system" }),
          setPreferences: async (p) => p,
          onPreferencesChange: () => () => undefined,
        };

        export function renderResourceTab(kind, items, withMarket = true) {
          return renderToStaticMarkup(
            <UiBridgeProvider bridge={bridge} scrollbars="native">
              <PaperToastProvider>
                <ResourceTabView
                  kind={kind}
                  active={true}
                  skills={kind === "skill" ? items : []}
                  mcp={kind === "mcp" ? items : []}
                  combinations={[]}
                  allTags={[]}
                  catalogErrors={[]}
                  resourceError=""
                  lastSync={new Date()}
                  selectedId={null}
                  detailRefreshTick={0}
                  harnessRefreshTick={0}
                  createRequestSeq={0}
                  discardSignal={0}
                  onSelectId={() => {}}
                  onJump={() => {}}
                  onReloadResources={async () => {}}
                  onDirtyChange={() => {}}
                  onOpenMarket={withMarket ? () => {} : undefined}
                  onRequestConfirm={() => {}}
                />
              </PaperToastProvider>
            </UiBridgeProvider>,
          );
        }
        export { i18n, t };
      `,
    },
  });

  const { renderResourceTab, i18n, t: tr } = require(outfile);

  const sampleSkill = {
    id: "review",
    name: "Review",
    description: "Code review helper",
    userTags: [],
  };
  const sampleMcp = {
    id: "context7",
    name: "Context7",
    description: "Docs MCP",
    userTags: [],
  };

  assert.match(renderResourceTab("skill", []), /data-action="open-skill-market"/);
  assert.match(renderResourceTab("skill", [sampleSkill]), /data-action="open-skill-market"/);
  assert.match(renderResourceTab("mcp", []), /data-action="open-mcp-market"/);
  assert.match(renderResourceTab("mcp", [sampleMcp]), /data-action="open-mcp-market"/);
  assert.doesNotMatch(renderResourceTab("combination", [], false), /data-action="open-.*-market"/);

  const prev = i18n.get();
  try {
    for (const locale of ["zh-CN", "en"]) {
      i18n.set(locale);
      for (const [key, vars] of [
        ["hand.market.installFromMarket", undefined],
        ["hand.market.backToSkill", undefined],
        ["hand.market.backToMcp", undefined],
        ["hand.market.installRefreshWarnTitle", undefined],
        ["hand.market.installRefreshWarnText", undefined],
        ["hand.market.uninstallRefreshWarnTitle", undefined],
        ["hand.market.uninstallRefreshWarnText", { id: "review" }],
      ]) {
        const text = tr(key, "__MISSING__", vars);
        assert.notEqual(text, "__MISSING__");
        assert.equal(/\{[a-zA-Z0-9_]+\}/.test(text), false);
        if (locale === "en") assert.equal(CJK_RE.test(text), false, `English leaked Chinese in ${key}: ${text}`);
      }
    }
  } finally {
    i18n.set(prev);
  }
});
