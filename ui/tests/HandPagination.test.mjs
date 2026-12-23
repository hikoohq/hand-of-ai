import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";

async function loadHandPaginationModule() {
  const resolveDir = fileURLToPath(new URL("../src", import.meta.url));
  const stubPlugin = {
    name: "hand-pagination-stubs",
    setup(b) {
      b.onResolve({ filter: /^react(?:-dom)?(?:\/.*)?$/ }, (args) => ({
        path: args.path,
        namespace: "react-stub",
      }));
      b.onLoad({ filter: /.*/, namespace: "react-stub" }, () => ({
        contents:
          "export const useCallback = (f) => f; export const useEffect = () => {}; export const useMemo = (f) => f(); export const useRef = (v) => ({ current: v }); export const useState = (v) => [v, () => {}]; export const jsx = () => null; export const jsxs = () => null; export const Fragment = Symbol.for('react.fragment');",
        loader: "js",
      }));
      b.onResolve({ filter: /^@hikoo-core\/ai-weaver-ui\/react$/ }, () => ({
        path: "weaver-stub",
        namespace: "weaver-stub",
      }));
      b.onLoad({ filter: /.*/, namespace: "weaver-stub" }, () => ({
        contents: [
          "const noop = () => null;",
          "export const Button = noop;",
          "export const ConfirmDialog = noop;",
          "export const MarketPanel = noop;",
          "export const GuideTriggerButton = noop;",
          "export const IdentityQuickLaunchDialog = noop;",
          "export const IdentityWorkbench = noop;",
          "export const openMarketPublishOverlay = async () => undefined;",
          "export const PaperTabs = noop;",
          "export const PaperToastProvider = noop;",
          "export const ProgressiveGuidePanel = noop;",
          "export const StandaloneSettingsPanel = noop;",
          "export const SubPageShell = noop;",
          "export const useHostSurface = () => 'embedded';",
          "export const usePaperToast = () => ({ push() {} });",
          "export const usePersistedSubView = (_k, _l, d) => [d, () => {}];",
          "export const useProgressiveGuideState = () => ({ open: false, setOpen() {}, toggle() {} });",
          "export const useUiBridge = () => null;",
          "export const useUiEvent = () => {};",
          "export const useUiLocale = () => 'zh-CN';",
          "export const useUiPreferences = () => ({ preferences: { locale: 'zh-CN', theme: 'day' } });",
          "export const extractMarketCategories = () => [];",
          "export const formatMarketSourceLabel = () => '';",
          "export const formatVortexError = (err) => String(err ?? '');",
        ].join("\n"),
        loader: "js",
      }));
      b.onResolve({ filter: /^@hikoo-core\/ai-weaver-ui\/terminal$/ }, () => ({
        path: "terminal-stub",
        namespace: "terminal-stub",
      }));
      b.onLoad({ filter: /.*/, namespace: "terminal-stub" }, () => ({
        contents: "export const CliWorkbench = () => null;",
        loader: "js",
      }));
      b.onResolve({ filter: /^\.\/components\/(?:ConsumersView|ResourceTabView)\.js$/ }, (args) => ({
        path: args.path,
        namespace: "comp-stub",
      }));
      b.onLoad({ filter: /.*/, namespace: "comp-stub" }, () => ({
        contents: "export const ConsumersView = () => null; export const ResourceTabView = () => null;",
        loader: "js",
      }));
    },
  };
  const built = await esbuild({
    stdin: {
      contents:
        'export { fetchAllItems, HAND_LIST_PAGE_LIMIT, HAND_LIST_MAX_PAGES, HAND_LIST_MAX_SNAPSHOT_RETRIES } from "./HandApp.tsx";\n',
      resolveDir,
      loader: "tsx",
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    plugins: [stubPlugin],
  });
  const code = built.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
}

describe("Item 5: Hand of AI pagination limit=200, snapshotToken forwarding, invalidation restart, and cap warning", () => {
  it("fetches 501 items in 3 RPCs (down from 6), forwards snapshotToken on page > 0, and sets truncated=false", async () => {
    const { fetchAllItems, HAND_LIST_PAGE_LIMIT } = await loadHandPaginationModule();
    assert.equal(HAND_LIST_PAGE_LIMIT, 200);

    const all = Array.from({ length: 501 }, (_, i) => ({ id: `skill-${i}`, name: `Skill ${i}` }));
    const calls = [];
    const res = await fetchAllItems(async (method, params) => {
      calls.push({ method, params: { ...params } });
      const offset = params?.cursor ? Number(params.cursor) : 0;
      const limit = Number(params?.limit ?? 100);
      const slice = all.slice(offset, offset + limit);
      const next = offset + limit < all.length ? String(offset + limit) : undefined;
      return { items: slice, nextCursor: next, snapshotToken: "snap-v1", errors: offset === 0 ? [] : undefined };
    }, "tool-manager.skills");

    assert.equal(calls.length, 3);
    assert.equal(calls[0].params.limit, 200);
    assert.equal(calls[0].params.snapshotToken, undefined);
    assert.equal(calls[1].params.cursor, "200");
    assert.equal(calls[1].params.snapshotToken, "snap-v1");
    assert.equal(calls[2].params.cursor, "400");
    assert.equal(calls[2].params.snapshotToken, "snap-v1");
    assert.equal(res.items.length, 501);
    assert.equal(res.truncated, false);
  });

  it("restarts from page 0 when snapshotToken changes mid-pagination to prevent cross-version splicing", async () => {
    const { fetchAllItems } = await loadHandPaginationModule();
    let version = 1;
    const calls = [];
    const res = await fetchAllItems(async (_method, params) => {
      calls.push({ ...params });
      const offset = params?.cursor ? Number(params.cursor) : 0;
      // Simulate catalog mutation arriving right before page 1 of v1 is read:
      if (version === 1 && offset === 200 && params?.snapshotToken === "tok-v1") {
        version = 2;
        return {
          items: [{ id: "v2-stale-page1" }],
          nextCursor: "400",
          snapshotToken: "tok-v2",
        };
      }
      if (version === 1) {
        return {
          items: [{ id: "v1-p0-a" }, { id: "v1-p0-b" }],
          nextCursor: "200",
          snapshotToken: "tok-v1",
        };
      }
      // Consistent version 2 snapshot (2 pages):
      if (offset === 0) {
        return {
          items: [{ id: "v2-p0-a" }, { id: "v2-p0-b" }],
          nextCursor: "200",
          snapshotToken: "tok-v2",
        };
      }
      return {
        items: [{ id: "v2-p1-c" }],
        snapshotToken: "tok-v2",
      };
    }, "tool-manager.skills");

    assert.equal(calls.length, 4);
    assert.equal(calls[2].cursor, undefined);
    assert.equal(calls[2].snapshotToken, undefined);
    assert.equal(calls[3].snapshotToken, "tok-v2");
    assert.deepEqual(
      res.items.map((x) => x.id),
      ["v2-p0-a", "v2-p0-b", "v2-p1-c"],
    );
    assert.equal(res.truncated, false);
  });

  it("restarts from page 0 when invalidated snapshot shrinks to a single page and omits snapshotToken", async () => {
    const { fetchAllItems } = await loadHandPaginationModule();
    let mutated = false;
    const calls = [];
    const res = await fetchAllItems(async (_method, params) => {
      calls.push({ ...params });
      if (!mutated && !params?.cursor) {
        return { items: [{ id: "old-p0" }], nextCursor: "200", snapshotToken: "tok-1" };
      }
      if (!mutated && params?.cursor === "200") {
        mutated = true;
        // Recomputed shrunk snapshot fits in 1 page -> snapshotToken omitted.
        return { items: [], nextCursor: undefined };
      }
      return { items: [{ id: "fresh-only-item" }] };
    }, "tool-manager.mcp");

    assert.equal(calls.length, 3);
    assert.equal(calls[2].cursor, undefined);
    assert.deepEqual(res.items.map((x) => x.id), ["fresh-only-item"]);
    assert.equal(res.truncated, false);
  });

  it("caps pagination at HAND_LIST_MAX_PAGES (50) and reports truncated=true when nextCursor persists", async () => {
    const { fetchAllItems, HAND_LIST_MAX_PAGES } = await loadHandPaginationModule();
    assert.equal(HAND_LIST_MAX_PAGES, 50);
    let count = 0;
    const res = await fetchAllItems(async (_method, params) => {
      count += 1;
      return {
        items: [{ id: `item-${count}` }],
        nextCursor: `cursor-${count}`,
        snapshotToken: params?.snapshotToken ?? "tok-cap",
      };
    }, "tool-manager.skills");

    assert.equal(count, 50);
    assert.equal(res.items.length, 50);
    assert.equal(res.truncated, true);
  });

  it("BULL/B-04: rejects multi-page page-0 without snapshotToken instead of splicing mixed pages, and retries cleanly", async () => {
    const { fetchAllItems } = await loadHandPaginationModule();
    let attempt = 0;
    const calls = [];
    const res = await fetchAllItems(async (_method, params) => {
      calls.push({ ...params });
      if (!params?.cursor) {
        attempt += 1;
        if (attempt === 1) {
          // Concurrent write on page 0 -> nextCursor present but snapshotToken missing.
          return { items: [{ id: "mixed-0" }], nextCursor: "1" };
        }
        return { items: [{ id: "clean-0" }], nextCursor: "1", snapshotToken: "tok-clean" };
      }
      return { items: [{ id: "clean-1" }], nextCursor: null, snapshotToken: "tok-clean" };
    }, "tool-manager.skills");

    assert.equal(calls.length, 3);
    assert.equal(calls[1].cursor, undefined, "must restart at page 0 when page 0 has nextCursor without snapshotToken");
    assert.deepEqual(
      res.items.map((x) => x.id),
      ["clean-0", "clean-1"],
    );
    assert.equal(res.truncated, false);
  });

  it("BULL/B-04: throws explicitly when snapshot retries are exhausted instead of delivering spliced duplicate rows", async () => {
    const { fetchAllItems, HAND_LIST_MAX_SNAPSHOT_RETRIES } = await loadHandPaginationModule();
    let round = 0;
    let totalCalls = 0;
    await assert.rejects(
      () =>
        fetchAllItems(async (_method, params) => {
          totalCalls += 1;
          if (!params?.cursor) {
            round += 1;
            return {
              items: [{ id: `row-a-${round}` }, { id: "overlap-item" }],
              nextCursor: "2",
              snapshotToken: `tok-${round}`,
            };
          }
          // Every page 1 changes snapshotToken, simulating continuous mutation across all retries.
          return {
            items: [{ id: "overlap-item" }, { id: `row-b-${round}` }],
            nextCursor: null,
            snapshotToken: `tok-${round}-changed`,
          };
        }, "tool-manager.skills"),
      /consistent snapshot/i,
    );
    assert.equal(round, HAND_LIST_MAX_SNAPSHOT_RETRIES + 1);
    assert.equal(totalCalls, (HAND_LIST_MAX_SNAPSHOT_RETRIES + 1) * 2);
  });

  it("BULL/B-04: retries on backend CONFLICT/TOOL_CATALOG_CHANGED and succeeds once catalog stabilizes", async () => {
    const { fetchAllItems } = await loadHandPaginationModule();
    let calls = 0;
    const res = await fetchAllItems(async (_method, params) => {
      calls += 1;
      if (calls === 1) {
        const err = new Error("Catalog changed");
        err.code = "CONFLICT";
        err.details = { code: "TOOL_CATALOG_CHANGED" };
        throw err;
      }
      if (!params?.cursor) {
        return { items: [{ id: "ok-1" }], nextCursor: "1", snapshotToken: "tok-stable" };
      }
      return { items: [{ id: "ok-2" }], nextCursor: null, snapshotToken: "tok-stable" };
    }, "tool-manager.skills");

    assert.equal(calls, 3);
    assert.deepEqual(
      res.items.map((x) => x.id),
      ["ok-1", "ok-2"],
    );
    assert.equal(res.truncated, false);
  });
});
