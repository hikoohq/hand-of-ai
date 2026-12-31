import { test, type TestContext } from "node:test";
import { fromJsonRpcError, toJsonRpcError } from "@hikoo-core/ai-law-contracts";
import { configDigest } from "@hikoo-core/ai-scroll-spec";
import { strict as assert } from "node:assert";
import { promises as fs, realpathSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DETAIL_CODES, failedPrecondition, MARKET_CAPABILITY, unavailable, type BuiltinMcpListResult, type InlineToolCombinationDetail,
  type InlineToolMcpDetail, type InlineToolSkillDetail, type UserTagKind, type UserTagsStoreFile } from "@hikoo-core/ai-law-contracts";
import { harnessNativeLinksPath, removeResource, resolveResourceUserTags, userTagKey, writeGroup, writeResource, writeWorkspaceFile, type Selection } from "@hikoo-core/ai-scroll-spec";
import { usesTool } from "./consumers.js";
import { OpenLibrary } from "./library.js";
import { COLLECTIONS, PLUGIN_ID, type ConsumerFindResult,
  type ConsumerLayersResult, type ConsumerTargetsResult,
  type HarnessAssetSource, type ListResult, type ResolveResult } from "./contract.js";
import { createHandOfAiPlugin } from "./plugin.js";
const ownUi = { callerKind: "ui" as const, callerId: PLUGIN_ID };
const coreCaller = { callerKind: "plugin" as const, callerId: "vortex.core" };
const externalPlugin = { callerKind: "plugin" as const, callerId: "hikoo.other" };
const member = { callerKind: "member" as const, callerId: "agent" };
type Params = Record<string, unknown>;
type CoreCall = { method: string; params: Params };

async function setup(t: TestContext, core: (call: CoreCall, home: string) => unknown = () => true,
  forgetMarket: (params: Params) => unknown = () => undefined) {
  const home = await mkdtemp(join(tmpdir(), "hand-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const calls: CoreCall[] = [], tagWrites: CoreCall[] = [];
  const tagStore: UserTagsStoreFile = { specVersion: "1", items: {} };
  const change = new Set<(payload: unknown) => void>();
  const { methods } = await createHandOfAiPlugin().activate({
    pluginId: PLUGIN_ID, homeDir: home,
    dataDir: join(home, ".data"), cacheDir: join(home, ".cache"), configDir: join(home, ".config"),
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    host: {
      async callCapability<T>(capability: string, method: string, params: Params = {}, options?: { pluginId?: string }) {
        if (capability === MARKET_CAPABILITY && method === "market.adopted.forget") return await forgetMarket(params) as T;
        assert.deepEqual(
          [capability, options?.pluginId],
          ["hikoo.core", "vortex.core"],
        );
        const call = { method, params };
        const result = await core(call, home);
        if (method.startsWith("tags.")) {
          if (method === "tags.list") return tagStore as T;
          const kind = params.kind as UserTagKind, id = String(params.id), key = userTagKey(kind, id);
          if (method === "tags.get") return resolveResourceUserTags(tagStore, kind, id) as T;
          tagWrites.push(call);
          if (method === "tags.set") return (tagStore.items[key] = params.tags as string[]) as T;
          return (delete tagStore.items[key]) as T;
        }
        calls.push(call);
        return result as T;
      },
      listCapabilities: () => [], listCapabilityProviders: () => [],
      emitEvent() {}, onEvent(topic, listener) {
        if (topic === "opendata.changed") change.add(listener);
        return () => { change.delete(listener); };
      },
    },
  });
  const ui = async <T = unknown>(method: string, params: Params) => (await methods!["ui." + method](params, ownUi)) as T;
  const list = (collection: string, tagIds?: string[]) => methods!["tooling.items.list"]({ collection, tagIds }, externalPlugin) as Promise<ListResult>;
  return { home, methods: methods!, ui, list, calls, tagStore, tagWrites, notify: (kind?: string) => {
    for (const listener of change) listener({ kind });
  } };
}

test("501 tools reuse one catalog scan across three pages and invalidate old tokens", async t => {
  let reads = 0, now = 0;
  const f = await setup(t, ({ method }) => { if (method === "tags.list") reads++; return true; });
  t.mock.method(performance, "now", () => now);
  const directory = join(f.home, "mcp");
  await mkdir(directory);
  const ids = Array.from({ length: 501 }, (_, i) => `tool-${String(i).padStart(3, "0")}`);
  for (let start = 0; start < ids.length; start += 32) await Promise.all(ids.slice(start, start + 32).map(id =>
    writeFile(join(directory, id + ".json"), JSON.stringify({ specVersion: "1", id, name: id, command: "fixture" }))));
  const page = (input: Params = {}) => f.methods["tooling.items.list"]({ collection: COLLECTIONS.MCP, ...input }, externalPlugin) as Promise<ListResult>;
  let cursor: string | null = null;
  do { ({ nextCursor: cursor } = await page({ cursor })); } while (cursor !== null);
  assert.equal(reads, 6);
  t.diagnostic(`without token, catalog reads for 501 entries: ${reads}`);
  reads = 0;
  const first = await page({ limit: 200 });
  assert.ok(first.snapshotToken);
  const next = (previous: ListResult) => page({ cursor: previous.nextCursor, snapshotToken: previous.snapshotToken, limit: 200 });
  const second = await next(first), third = await next(second);
  assert.deepEqual([first, second, third].flatMap(row => row.items.map(item => item.id)), ids);
  assert.deepEqual([first.nextCursor, second.nextCursor, third.nextCursor], ["200", "400", null]);
  assert.equal(third.snapshotToken, first.snapshotToken);
  assert.equal(reads, 1);
  t.diagnostic(`with token, catalog reads for 501 entries: ${reads}`);

  const [retained] = first.items;
  retained.title = "caller mutation";
  assert.equal((await page({ cursor: "1", snapshotToken: first.snapshotToken })).items[0].title, ids[1]);
  await f.ui("tags.save", { collection: COLLECTIONS.MCP, id: ids[200], tags: ["changed"] });
  const afterTag = await next(first);
  assert.notEqual(afterTag.snapshotToken, first.snapshotToken);
  assert.deepEqual(afterTag.items[0].userTags, ["changed"]);
  await writeResource(f.home, "mcp", ids[400], { name: "External update", command: "fixture" });
  f.notify("mcp");
  const afterEvent = await next(afterTag);
  assert.equal(afterEvent.items[0].title, "External update");
  assert.notEqual(afterEvent.snapshotToken, first.snapshotToken);

  const beforeRefresh = await page({ limit: 200 });
  f.notify();
  const timed = await next(beforeRefresh);
  assert.notEqual(timed.snapshotToken, beforeRefresh.snapshotToken);
  now = 10_000;
  assert.notEqual((await next(timed)).snapshotToken, timed.snapshotToken);
  const pinned = await page({ limit: 200 });
  for (let i = 0; i < 8; i++) await page({ limit: 200 });
  assert.notEqual((await next(pinned)).snapshotToken, pinned.snapshotToken);
});

test("tool pages only publish a token from a stable scan and reject an unfinished write", { timeout: 5_000 }, async t => {
  let scanned!: () => void, releaseScan!: () => void, writing!: () => void, releaseWrite!: () => void;
  const scanEntered = new Promise<void>(resolve => { scanned = resolve; });
  const scanWaiting = new Promise<void>(resolve => { releaseScan = resolve; });
  const writeEntered = new Promise<void>(resolve => { writing = resolve; });
  const writeWaiting = new Promise<void>(resolve => { releaseWrite = resolve; });
  let scans = 0, afterRead: (() => void) | undefined;
  const f = await setup(t, async ({ method }) => {
    if (method === "tags.list") {
      if (++scans === 1) { scanned(); await scanWaiting; }
      afterRead?.();
    }
    if (method === "tags.set") { writing(); await writeWaiting; }
    return true;
  });
  t.after(() => { releaseScan(); releaseWrite(); });
  const collection = COLLECTIONS.MCP, install = (id: string) => writeResource(f.home, "mcp", id, { name: id, command: "fixture" });
  const page = (input: Params = {}) => f.methods["tooling.items.list"]({ collection, limit: 1, ...input }, externalPlugin) as Promise<ListResult>;
  await Promise.all([install("alpha"), install("charlie")]);
  const reading = page();
  await scanEntered;
  try {
    await install("bravo");
    f.notify("mcp");
  } finally { releaseScan(); }
  const first = await reading;
  const next = (prior: ListResult) => page({ cursor: prior.nextCursor, snapshotToken: prior.snapshotToken });
  const second = await next(first), last = await next(second);
  assert.ok(first.nextCursor && first.snapshotToken);
  assert.deepEqual([second.snapshotToken, last.snapshotToken, last.nextCursor], [first.snapshotToken, first.snapshotToken, null]);
  assert.deepEqual([first, second, last].flatMap(response => response.items.map(item => item.id)), ["alpha", "bravo", "charlie"]);
  assert.equal(scans, 2);
  t.diagnostic("One mid-scan invalidation, two scans, one token across all three pages");

  const saved = f.ui("tags.save", { collection, id: "alpha", tags: ["updated"] });
  const conflict = { code: "CONFLICT", details: { code: "TOOL_CATALOG_CHANGED" } };
  try {
    await writeEntered;
    await assert.rejects(() => next(first), conflict);
    assert.equal(scans, 2);
  } finally { releaseWrite(); await saved; }
  const updated = await page();
  assert.ok(updated.snapshotToken);
  assert.notEqual(updated.snapshotToken, first.snapshotToken);
  assert.deepEqual(updated.items[0].userTags, ["updated"]);
  afterRead = () => f.notify("mcp");
  await assert.rejects(() => page(), conflict);
  assert.equal(scans, 6);
});

test("market tool existence stays outside a blocked write and checks only resource locations", { timeout: 2_000 }, async t => {
  let entered!: () => void, release!: () => void;
  const blocked = new Promise<void>(resolve => { entered = resolve; });
  const waiting = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  const f = await setup(t, async ({ method }) => {
    if (method === "tags.set") { entered(); await waiting; }
    return true;
  });
  await mkdir(join(f.home, "skills", ".hikoo-previous-previous"), { recursive: true });
  await mkdir(join(f.home, "native"));
  await symlink(join(f.home, "native"), join(f.home, "skills", "linked"), "dir");
  await writeResource(f.home, "mcp", "present", { command: "fixture" });
  const market = { callerKind: "plugin", callerId: "hikoo.market", callerPrivileges: ["market"] } as const;
  const skills = f.methods["market.skills.exists"], mcps = f.methods["market.mcps.exists"];
  const saving = f.ui("skills.import", { id: "pending", content: "New tool", userTags: ["label"] });
  try {
    await blocked;
    assert.deepEqual(await skills({ ids: ["linked", "previous", "missing", "linked"] }, market),
      { exists: { linked: true, previous: true, missing: false } });
    assert.deepEqual(await mcps({ ids: ["present", "missing"] }, market), { exists: { present: true, missing: false } });
  } finally { release(); await saving; }
  await assert.rejects(async () => skills({ ids: ["../outside"] }, market), { code: "INVALID_ARGUMENT" });
  await assert.rejects(async () => skills({ ids: Array(501).fill("linked") }, market), { code: "INVALID_ARGUMENT" });
  await assert.rejects(async () => skills({ ids: ["linked"] }, externalPlugin), { code: "FORBIDDEN" });
  await assert.rejects(async () => f.methods["market.skills.export"]({ id: "linked" }, market), { code: "INVALID_ARGUMENT" });

  const installed = ["market-a", "market-b"];
  for (const id of installed) await f.ui("skills.import", {
    id, files: { "SKILL.md": `---\nname: ${id}\n---\nInstructions.\n`, "notes.txt": "payload".repeat(64) },
  });
  let base64Bytes = 0;
  for (const id of installed) {
    const exported = await f.methods["market.skills.export"]({ id }, market) as { document: { files: Record<string, { contentBase64: string }> } };
    base64Bytes += Object.values(exported.document.files).reduce((total, file) => total + Buffer.byteLength(file.contentBase64), 0);
  }
  const present = await skills({ ids: installed }, market);
  assert.deepEqual(present, { exists: { "market-a": true, "market-b": true } });
  assert.ok(base64Bytes > 0);
  t.diagnostic(`two multi-file Skill exports vs existence lookup, Base64 bytes: ${base64Bytes}/0`);
});

test("market existence distinguishes missing resources from paths of the wrong type", async t => {
  const f = await setup(t), skills = join(f.home, "skills"), mcps = join(f.home, "mcp");
  const market = { callerKind: "plugin", callerId: "hikoo.market", callerPrivileges: ["market"] } as const;
  const check = (kind: "skills" | "mcps", ids: string[]) => f.methods[`market.${kind}.exists`]({ ids }, market);
  const file = join(skills, "file");
  await Promise.all([mkdir(skills), mkdir(mcps)]);
  await Promise.all([writeFile(file, ""), mkdir(join(mcps, "directory.json")), writeFile(join(skills, ".hikoo-previous-backup"), "")]);
  await Promise.all([
    symlink(file, join(mcps, "link.json"), "file"),
    symlink(file, join(skills, "file-link"), "file"),
    symlink(join(f.home, "unavailable-native"), join(skills, "dangling"), "dir"),
  ]);
  for (const [kind, ids] of [["skills", ["file", "file-link", "dangling", "backup"]], ["mcps", ["directory", "link"]]] as const) {
    for (const id of ids) await assert.rejects(async () => check(kind, ["missing", id]), { code: "FAILED_PRECONDITION" });
    assert.deepEqual(await check(kind, ["missing"]), { exists: { missing: false } });
  }
});

test("Skills, MCPs and combinations support CRUD, tags and resolution", async (t) => {
  const { home, methods, ui, list, calls, tagWrites } = await setup(t, ({ method }) => method === "harnesses.unlinkNativeAsset" ? { removed: true } : true);
  const skill = { collection: COLLECTIONS.SKILLS, id: "review-skill" };
  const mcp = { collection: COLLECTIONS.MCP, id: "gh-mcp" };
  const review = { name: "Review", targetId: skill.id, content: "# Review", userTags: [" initial ", "initial"] };
  await assert.rejects(async () => methods["ui.skills.import"](review, externalPlugin), { code: "FORBIDDEN" });
  await assert.rejects(() => ui("tags.save", { ...skill, id: "Bad ID!", tags: ["dev"] }), { code: "INVALID_ARGUMENT" });
  assert.equal((await ui<{ id: string }>("skills.import", review)).id, skill.id);
  const source = { harnessId: "local", targetId: "codex-cli", displayName: "Codex", sourcePath: join(home, "skills", skill.id) };
  await mkdir(join(home, "local"));
  await writeFile(harnessNativeLinksPath(home), JSON.stringify({ links: { skills: { [skill.id]: source } } }));
  const sidecar = join(source.sourcePath, ".hikoo-skill.json"), beforeTags = await readFile(sidecar, "utf8");
  await ui("tags.save", { ...skill, tags: ["dev", "qa"] });
  const [listed] = (await list(skill.collection)).items;
  assert.deepEqual([tagWrites[0]?.params.tags, listed.harnessSource, listed.tags.map(tag => tag.id)], [["initial"], source, ["dev", "qa"]]);
  assert.equal(await readFile(sidecar, "utf8"), beforeTags);
  const config = { name: "GitHub", targetId: mcp.id, transport: "stdio", command: "npx" };
  const document = { specVersion: "1", name: config.name, type: "stdio", command: config.command, "x-hikoo-harness-source": source };
  assert.deepEqual(await ui("mcp.save", { id: mcp.id, document }), { id: mcp.id });
  const detail = await ui<{ env: unknown[]; harnessSource?: HarnessAssetSource }>("mcp.get", { id: mcp.id });
  assert.deepEqual([detail.env, detail.harnessSource], [[], source]);
  const nativeMcpFile = join(home, "mcp", mcp.id + ".json"), nativeMcpBefore = await readFile(nativeMcpFile, "utf8");
  await ui("skills.save", { id: skill.id, userTags: ["skill-tag"] });
  await ui("mcp.save", { id: mcp.id, userTags: ["mcp-tag"] });
  assert.deepEqual((await ui<{ userTags: string[] }>("skills.get", { id: skill.id })).userTags, ["skill-tag"]);
  assert.deepEqual((await ui<{ userTags: string[] }>("mcp.get", { id: mcp.id })).userTags, ["mcp-tag"]);
  assert.equal(await readFile(sidecar, "utf8"), beforeTags);
  assert.equal(await readFile(nativeMcpFile, "utf8"), nativeMcpBefore);
  const combo = await ui<{ id: string; revision: string; userTags: string[] }>("combinations.save", { name: "Core Kit", items: [skill, mcp], userTags: ["kit"] });
  await assert.rejects(() => ui("combinations.save", { ...combo, expectedRevision: "stale", name: "Updated Kit", items: [skill] }), { code: "CONFLICT" });
  const updated = await ui<{ name: string; userTags: string[] }>("combinations.save", {
    id: combo.id, expectedRevision: combo.revision, name: "Updated Kit", items: [skill, mcp], userTags: ["updated"],
  });
  assert.deepEqual([updated.name, updated.userTags], ["Updated Kit", ["updated"]]);
  const layer = { label: "identity", refs: [{ collection: COLLECTIONS.COMBINATIONS, id: combo.id }] };
  const result = await methods["tooling.resolve"]({ layers: [layer] }, externalPlugin) as ResolveResult;
  assert.deepEqual([combo.userTags, result.issues, result.tools.map(tool => tool.targetKey).sort()], [["kit"], [], ["mcp:gh-mcp", "skill:review-skill"]]);
  const blocked = { code: "FAILED_PRECONDITION", details: { code: "HARNESS_ASSET_READONLY" } };
  await assert.rejects(() => ui("skills.update", { ...review, id: skill.id }), blocked);
  await assert.rejects(() => ui("skills.save", { id: skill.id, name: "Changed", userTags: [] }), blocked);
  await assert.rejects(() => ui("mcp.save", { ...config, id: mcp.id, clearSecretKeys: [], userTags: [] }), blocked);
  for (const input of [{ kind: "skill", id: skill.id, content: review.content },
    { kind: "mcp", id: mcp.id, name: config.name, transport: config.transport, command: config.command }]) {
    const detail = await methods["core.tool.get"]({ kind: input.kind, id: input.id }, coreCaller) as { readOnly: boolean };
    assert.equal(detail.readOnly, true);
    await assert.rejects(async () => methods["core.tool.save"](input, coreCaller), blocked);
  }
  assert.equal(await ui("mcp.delete", { id: mcp.id }), true);
  assert.deepEqual(tagWrites.at(-1), { method: "tags.remove", params: { kind: "mcp", id: mcp.id } });
  assert.deepEqual(calls, [{ method: "harnesses.unlinkNativeAsset", params: { kind: "mcp", id: mcp.id } }]);
});

test("W18-D4-01 combination save rejects a divergent Skill target before writing", async t => {
  const { ui, methods } = await setup(t);
  const items = ["first", "same", "other"].map(id => ({ collection: COLLECTIONS.SKILLS, id }));
  for (const { id } of items) await ui("skills.import", { id, name: "Review", targetId: "shared", content: id === "other" ? "B" : "A" });
  const { id, revision } = await ui<{ id: string; revision: string }>("combinations.save", { name: "Kit", items: items.slice(0, 2) });
  await assert.rejects(ui("combinations.save", { id, name: "Kit", items: [items[0], items[2]] }), {
    code: "INVALID_ARGUMENT", details: { code: "TOOL_CONFLICT", target: "skill:shared", sources: ["skill:first", "skill:other"] },
  });
  assert.equal((await methods["tooling.combinations.get"]({ id }, externalPlugin) as { revision: string }).revision, revision);
});

test("inline Skill saves reject a draft made before a library edit", async t => {
  const { ui, methods } = await setup(t);
  const skill = { kind: "skill", id: "notes" };
  const header = "---\nname: Notes\ndescription: Notes\n---\n";
  await ui("skills.import", { id: skill.id, content: header + "old" });
  const get = async () => await methods["core.tool.get"](skill, coreCaller) as InlineToolSkillDetail;
  const save = async (expectedContentRevision?: string) => methods["core.tool.save"]({
    ...skill, content: header + "draft", ...(expectedContentRevision && { expectedContentRevision }),
  }, coreCaller);
  const draft = await get();
  const content = header + "latest";
  await ui("skills.update", { id: skill.id, content });
  await assert.rejects(save(draft.contentRevision), { code: "CONFLICT",
    details: { code: "SKILL_CONTENT_CONFLICT", id: skill.id, content, contentRevision: configDigest(content) } });
  const latest = await get();
  assert.equal(latest.content, content);
  await save(latest.contentRevision);
  assert.equal((await get()).content, header + "draft");
});

test("inline Skill metadata preserves a newer library edit", async t => {
  const { ui, methods } = await setup(t);
  const skill = { kind: "skill", id: "notes" };
  await ui("skills.import", { id: skill.id, content: "old" });
  const content = "---\nname: Notes\ndescription: latest\n---\n# New\n";
  await ui("skills.update", { id: skill.id, content });
  await methods["core.tool.save"]({ ...skill, userTags: ["keep"] }, coreCaller);
  const saved = await methods["core.tool.get"](skill, coreCaller) as InlineToolSkillDetail;
  assert.deepEqual([saved.content, saved.userTags], [content, ["keep"]]);
});

test("inline tooling accepts only Core, updates existing Skill and combination, and checks revision", async t => {
  const { ui, methods } = await setup(t);
  const get = async <T>(params: Params) => await methods["core.tool.get"](params, coreCaller) as T;
  const save = async (params: Params) => methods["core.tool.save"](params, coreCaller);
  const skill = { kind: "skill", id: "review-v2" };
  const content = "---\nname: Review\ndescription: From frontmatter\n---\n# Review";
  const skillEdit = { ...skill, content };
  const forbidden = { code: "FORBIDDEN" };
  for (const caller of [ownUi, externalPlugin, member, { callerKind: "host" as const, callerId: "host" }]) {
    await assert.rejects(async () => methods["core.tool.get"](skill, caller), forbidden);
    await assert.rejects(async () => methods["core.tool.save"](skillEdit, caller), forbidden);
  }
  const mcpEdit = { kind: "mcp", id: "missing-mcp", name: "Missing", transport: "stdio", command: "fixture" };
  const comboEdit = { kind: "combination", id: "missing-combination", name: "Kit", items: [skill] };
  for (const input of [skillEdit, mcpEdit, { ...comboEdit, expectedRevision: "stale" }]) {
    await assert.rejects(() => save(input), { code: "NOT_FOUND" });
    await assert.rejects(() => get({ kind: input.kind, id: input.id }), { code: "NOT_FOUND" });
  }

  await ui("skills.import", { id: skill.id, targetId: "review", content, description: "  Local description  " });
  assert.deepEqual(await save({ ...skillEdit, content: content + "\nUpdated" }), skill);
  const edited = await get<InlineToolSkillDetail>(skill);
  assert.equal(edited.targetId, "review");
  assert.equal(edited.description, "Local description");
  assert.ok(edited.content.endsWith("Updated"));
  await save({ ...skillEdit, description: "  " });
  assert.equal((await get<InlineToolSkillDetail>(skill)).description, "From frontmatter");

  const { id, revision } = await ui<{ id: string; revision: string }>("combinations.save", {
    name: "Kit", description: "Existing combination", items: [{ collection: COLLECTIONS.SKILLS, id: skill.id, version: "old" }],
  });
  const input = { ...comboEdit, id };
  const previous = await get<InlineToolCombinationDetail>({ kind: input.kind, id });
  assert.deepEqual(previous.items, [{ ...skill, version: "old" }]);
  await assert.rejects(() => save(input), { code: "INVALID_ARGUMENT" });
  await assert.rejects(() => save({ ...input, expectedRevision: "stale" }), { code: "CONFLICT" });
  const result = await save({ ...input, name: "Updated kit", expectedRevision: revision }) as { revision: string };
  const updated = await get<InlineToolCombinationDetail>({ kind: input.kind, id });
  assert.equal(updated.revision, result.revision);
  assert.equal(updated.name, "Updated kit");
  assert.equal(updated.description, "Existing combination");
  assert.deepEqual(updated.items.map(({ kind, id, version }) => [kind, id, version]), [["skill", skill.id, undefined]]);
});

test("tool deletion separates Market requests from best-effort native receipt cleanup", { timeout: 5000 }, async t => {
  const receipts: Params[] = [];
  let onForget: (() => Promise<unknown>) | undefined;
  const { home, methods, ui, list } = await setup(t, ({ method, params }, dir) =>
    method === "mcp.remove" ? removeResource(dir, "mcp", String(params.mcpId)) : true, async params => {
    receipts.push(params);
    await onForget?.();
    throw unavailable("Market receipt cleanup failed.");
  });
  const market = { callerKind: "plugin" as const, callerId: "hikoo.market", callerPrivileges: ["market"] as const };
  const skill = { id: "review-skill" }, mcp = { id: "notes-mcp" };
  const seedSkill = ({ id }: { id: string }) => ui("skills.import", { targetId: id, name: id, content: "# Review" });
  const seedMcp = () => writeResource(home, "mcp", mcp.id, { type: "stdio", command: "fixture" });
  await seedSkill(skill);
  await seedMcp();
  await assert.rejects(async () => methods["market.skills.delete"](skill, ownUi), { code: "FORBIDDEN" });
  await assert.rejects(async () => methods["market.mcp.delete"](mcp, externalPlugin), { code: "FORBIDDEN" });
  assert.equal(await methods["market.skills.delete"](skill, market), true);
  assert.equal(await methods["market.mcp.delete"](mcp, market), true);
  assert.deepEqual(receipts, []);
  assert.deepEqual((await list(COLLECTIONS.SKILLS)).items, []);
  assert.deepEqual((await list(COLLECTIONS.MCP)).items, []);
  assert.equal(await ui("skills.delete", skill), false);
  assert.deepEqual(receipts, []);

  await seedSkill(skill);
  await seedMcp();
  // Market can make a serialized call back to Tooling while the native delete awaits its receipt.
  onForget = async () => methods["market.mcp.delete"](mcp, market);
  assert.equal(await ui("skills.delete", skill), true);
  assert.deepEqual((await list(COLLECTIONS.MCP)).items, []);
  onForget = undefined;
  await seedMcp();
  assert.equal(await ui("mcp.delete", mcp), true);
  assert.deepEqual(receipts, [{ type: "skill", localId: skill.id }, { type: "mcp", localId: mcp.id }]);
});

test("MCP credentials stay in Vault and obsolete keys are deleted", async (t) => {
  const id = "test-mcp", value = "vault-only-fixture";
  const vaultError = unavailable("Vault write failed.");
  const vault = new Map<string, string>();
  let rejectNextWrite = false, rejectRemoval = false;
  const { home, methods, ui, list, calls, tagStore } = await setup(t, async ({ method, params }, home) => {
    const key = String(params.key);
    if (method === "mcp.secrets.set") {
      const mcpId = String(params.mcpId);
      const persisted = await readFile(join(home, "mcp", mcpId + ".json"), "utf8");
      assert.ok(persisted.includes("mcp/" + mcpId + "/" + key));
      assert.ok(!persisted.includes(String(params.value)) && !Object.hasOwn(JSON.parse(persisted), "secretValues"));
      if (rejectNextWrite) { rejectNextWrite = false; throw vaultError; }
      vault.set(key, String(params.value));
    }
    if (method === "mcp.secrets.read") assert.fail("Saving must not read plaintext credentials.");
    if (method === "mcp.remove" && rejectRemoval) throw failedPrecondition("Tool cleanup failed.");
    if (method === "mcp.secrets.delete") vault.delete(key);
    if (method === "mcp.secrets.status") return (params.keys as string[]).map(key => ({ key, configured: vault.has(key) }));
    return true;
  });
  const config = { name: "Example", transport: "stdio", command: "npx", args: ["-y", "", "mcp"] };
  await ui("mcp.save", { ...config, targetId: id, cwd: "~/mcp-work", env: ["TOKEN", "OLD"], secretValues: { TOKEN: value }, userTags: ["vault"] });
  const file = join(home, "mcp", id + ".json");
  const before = await readFile(file, "utf8"), document = JSON.parse(before);
  assert.equal(document.cwd, join(homedir(), "mcp-work"));
  for (const [bad, pattern] of [[{ secretValues: { OTHER: value } }], [{ clearSecretKeys: ["OTHER"] }],
    [{ clearSecretKeys: ["TOKEN"], secretValues: { TOKEN: value } }], [{ cwd: "./rel", env: [] }, /绝对路径/],
    [{ cwd: "~other/dir", env: [] }, /绝对路径/]] as const)
    await assert.rejects(() => ui("mcp.save", { ...config, id, ...bad }), { code: "INVALID_ARGUMENT", ...(pattern ? { message: pattern } : {}) });
  assert.equal(await readFile(file, "utf8"), before);
  document.env.REGION = "local";
  const adopted = { ...document, targetId: "shared-target", description: "Existing MCP", "x-hikoo-market": true, categories: ["工程"] };
  await writeFile(file, JSON.stringify(adopted));
  const [mcp] = (await list(COLLECTIONS.MCP, ["vault"])).items;
  const { transport, endpoint, bindingCount, secretCount } = Object.fromEntries(mcp.fields.map(({ id, value }) => [id, value]));
  assert.deepEqual({ transport, endpoint, bindingCount, secretCount }, {
    transport: "stdio", endpoint: "npx -y mcp", bindingCount: "3", secretCount: "2",
  });
  assert.deepEqual(calls, [{ method: "mcp.secrets.set", params: { mcpId: id, key: "TOKEN", value } }]);
  assert.deepEqual((await ui<{ env: unknown[] }>("mcp.get", { id })).env, [
    { key: "TOKEN", secret: true, configured: true, hint: "已配置" },
    { key: "OLD", secret: true, configured: false, hint: "已配置" },
    { key: "REGION", secret: false, configured: true, hint: "公开值", publicValue: "local" },
  ]);
  assert.deepEqual(calls.at(-1), { method: "mcp.secrets.status", params: { mcpId: id, keys: ["TOKEN", "OLD"] } });
  const draft = { ...config, id, name: "Updated", cwd: "  ", env: ["TOKEN", "NEW"], clearSecretKeys: ["TOKEN"],
    secretValues: { NEW: "replacement-secret" }, userTags: ["updated"] };
  const getInline = async () => await methods["core.tool.get"]({ kind: "mcp", id }, coreCaller) as InlineToolMcpDetail;
  const saveInline = async (params: Params) => methods["core.tool.save"]({ kind: "mcp", ...params }, coreCaller);
  assert.deepEqual((await getInline()).env, [
    { key: "TOKEN", secret: true, configured: true },
    { key: "OLD", secret: true, configured: false },
    { key: "REGION", secret: false, configured: true, publicValue: "local" },
  ]);
  rejectNextWrite = true;
  await assert.rejects(() => saveInline(draft), error => error === vaultError);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), adopted);
  assert.deepEqual(resolveResourceUserTags(tagStore, "mcp", id), ["vault"]);
  assert.equal(vault.size, 0);
  assert.deepEqual(await saveInline(draft), { kind: "mcp", id });
  assert.equal(JSON.parse(await readFile(file, "utf8")).cwd, undefined);
  const saved = await getInline();
  assert.equal(saved.targetId, "shared-target");
  assert.equal(saved.description, "Existing MCP");
  assert.deepEqual([saved.env.filter(row => row.key !== "REGION").map(row => [row.key, row.configured]), saved.userTags],
    [[["TOKEN", false], ["NEW", true]], ["updated"]]);
  await saveInline({ ...config, id, description: "  " });
  assert.equal((await getInline()).description, undefined);
  await ui("mcp.save", { id, name: config.name, transport: "http", url: "https://example.invalid/mcp", cwd: "./ignored",
    confirmedCombinationIds: [] });
  await assert.rejects(() => ui("mcp.save", { ...config, targetId: id, confirmedCombinationIds: [] }), {
    code: "CONFLICT", details: { code: "MCP_ID_EXISTS", id },
  });
  assert.deepEqual([...vault], []);
  assert.deepEqual((await ui<{ marketCategories: string[] }>("mcp.get", { id })).marketCategories, ["工程"]);
  assert.equal(await ui("mcp.delete", { id }), true);
  assert.deepEqual(calls.at(-1)?.method, "mcp.remove");
  const failedId = "failed-mcp";
  rejectNextWrite = rejectRemoval = true;
  await assert.rejects(() => ui("mcp.save", {
    ...config, targetId: failedId, env: ["TOKEN"], secretValues: { TOKEN: value }, userTags: ["temporary"],
  }), error => error === vaultError);
  assert.deepEqual(resolveResourceUserTags(tagStore, "mcp", failedId), []);
});

test("a metadata-only identity rename retains the latest shared MCP working directory", async t => {
  const { ui, methods } = await setup(t);
  const id = "shared", config = { name: "Local", transport: "stdio", command: "tool", args: ["serve"] };
  await ui("mcp.save", { ...config, id, create: true, cwd: "~/first" });
  const get = async () => await methods["core.tool.get"]({ kind: "mcp", id }, coreCaller) as InlineToolMcpDetail;
  const original = await get();
  await ui("mcp.save", { ...config, id, cwd: "~/second" });
  const latest = await get();
  assert.notEqual(original.cwd, latest.cwd);
  await methods["core.tool.save"]({ kind: "mcp", id, name: "Renamed", metadataOnly: true }, coreCaller);
  const saved = await get();
  assert.deepEqual([saved.name, saved.cwd, saved.command, saved.args], ["Renamed", latest.cwd, config.command, config.args]);
});

test("W16-M11 Skill and MCP save return the reset target and persist it", async t => {
  const { ui } = await setup(t);
  for (const [kind, fields] of [["skills", { content: "# Review" }],
    ["mcp", { name: "Review", transport: "stdio", command: "review" }]] as const) {
    const id = "review";
    const save = (targetId?: string) => ui<{ targetId: string }>(kind + ".save", { id, ...fields, targetId });
    await ui(kind + ".save", { create: true, id, ...fields, targetId: "custom" });
    const read = async () => (await ui<{ targetId: string }>(kind + ".get", { id })).targetId;
    await save();
    assert.equal(await read(), "custom");
    assert.equal((await save(id)).targetId, id);
    assert.equal(await read(), id);
  }
});

test("the combined Skill save stages content and tags together", async t => {
  let rejectTags = false;
  const tagError = unavailable("Tag store unavailable.");
  const { ui, methods } = await setup(t, ({ method }) => {
    if (rejectTags && method === "tags.set") throw tagError;
  });
  const id = "review", create = { create: true, id, content: "First", userTags: ["initial"] };
  await assert.rejects(async () => methods["ui.skills.save"](create, externalPlugin), { code: "FORBIDDEN" });
  await ui("skills.save", create);
  const get = () => ui<{ content: string; userTags: string[] }>("skills.get", { id });
  rejectTags = true;
  await assert.rejects(() => ui("skills.save", { id, content: "Later", userTags: ["changed"] }), error => error === tagError);
  const previous = await get();
  assert.deepEqual([previous.content.endsWith("First"), previous.userTags], [true, ["initial"]]);
  rejectTags = false;
  await ui("skills.save", { id, content: "Later", userTags: ["changed"] });
  const saved = await get();
  assert.deepEqual([saved.content.endsWith("Later"), saved.userTags], [true, ["changed"]]);
});
test("MCP management is own-UI only and an unconfigured secret returns null", async (t) => {
  const { methods, ui, calls } = await setup(t, () => { throw failedPrecondition("Credential not configured."); });
  const input = { id: "test-mcp", key: "TOKEN", value: "fixture", harnessId: "test-harness", digest: "digest" };
  for (const method of ["ui.mcp.secrets.set", "ui.mcp.secrets.delete", "ui.userTags.save"]) {
    assert.equal(methods[method], undefined, method);
  }
  const suffixes = ["secrets.read", "harnesses", "preview", "confirm", "check"];
  for (const suffix of suffixes) for (const caller of [externalPlugin, member])
    await assert.rejects(async () => methods["ui.mcp." + suffix](input, caller), { code: "FORBIDDEN" });
  assert.deepEqual(calls, []);
  assert.deepEqual(await ui("mcp.secrets.read", input), { mcpId: input.id, key: input.key, configured: false, value: null });
});
test("MCP preview adds command detail codes and preserves unrelated Core errors", async t => {
  const executableError = failedPrecondition("MCP executable not found.");
  const enoent = Object.assign(new Error("spawn fixture ENOENT"), { code: "ENOENT" });
  const alreadyMapped = failedPrecondition("MCP executable not found.", { code: "FIXTURE_DETAIL" });
  const harnessId = "test-harness", preview = { digest: "preview-digest" };
  let failure: Error | undefined = executableError;
  const { home, ui } = await setup(t, ({ method, params }) => {
    assert.equal(method, "mcp.preview");
    assert.equal(params.harnessId, harnessId);
    if (failure) throw failure;
    return preview;
  });
  const request = (id: string) => ui("mcp.preview", { id, harnessId });
  const command = "npx\t--yes fixture";
  await writeResource(home, "mcp", "command-line", { type: "stdio", command });
  await writeResource(home, "mcp", "command-name", { type: "stdio", command: "fixture", cwd: home });
  await writeResource(home, "mcp", "missing-cwd", { type: "stdio", command: "fixture", cwd: join(home, "absent") });
  await writeResource(home, "mcp", "remote", { type: "http", url: "https://example.invalid/mcp" });
  await assert.rejects(request("command-line"), {
    code: "FAILED_PRECONDITION", message: executableError.message,
    details: { code: DETAIL_CODES.MCP_PREVIEW_INVALID_COMMAND, command },
  });
  failure = enoent;
  await assert.rejects(request("command-name"), {
    code: "FAILED_PRECONDITION", message: enoent.message,
    details: { code: DETAIL_CODES.MCP_COMMAND_NOT_FOUND, command: "fixture" },
  });
  for (const id of ["missing-cwd", "remote", "missing-config"]) {
    await assert.rejects(request(id), error => error === enoent);
  }
  for (const error of [
    alreadyMapped,
    failedPrecondition("MCP cwd does not exist (ENOENT)."),
    new Error("ENOENT: no such file or directory, chdir '/absent'"),
    unavailable("Preview unavailable."),
  ]) {
    failure = error;
    await assert.rejects(request("command-line"), received => received === error);
  }
  failure = undefined;
  assert.deepEqual(await request("command-name"), preview);
});
test("built-in MCP display reads host metadata, restricts callers and tolerates older Core", async (t) => {
  const result: BuiltinMcpListResult = { items: [{
    name: "hikoo-secretary", scope: "secretary", providerPluginId: "hikoo.fixture", providerVersion: "1.5.2",
    tools: [{ name: "current_tool", description: "A tool supplied by the test provider.", readOnly: true }],
  }] };
  let ready = true;
  const { ui, methods, calls } = await setup(t, () => {
    if (!ready) throw unavailable("Unavailable.");
    return result;
  });
  await assert.rejects(async () => methods["ui.mcp.builtin.list"]({}, externalPlugin), { code: "FORBIDDEN" });
  assert.deepEqual(await ui("mcp.builtin.list", {}), result);
  assert.deepEqual(calls, [{ method: "hostMcp.builtin.list", params: {} }]);
  ready = false;
  assert.deepEqual(await ui("mcp.builtin.list", {}), { items: [] });
});
test("Skill imports seed sidecar tags and later edits keep them", async (t) => {
  const { home, ui, list, tagWrites } = await setup(t), id = "writer", userTags = ["旧标签", "首签", "研发", "文档写作"];
  const files = { "SKILL.md": "---\nname: Writer\ndescription: Docs\ntags: [首签]\ncategories: [文档写作]\n---\n# Doc",
    ".hikoo-skill.json": JSON.stringify({ specVersion: "1", tags: ["旧标签"], categories: ["研发"] }) };
  await ui("skills.import", { id, files });
  assert.deepEqual(tagWrites.map(({ params }) => params.tags), [userTags]);
  await ui("skills.update", { id, content: "Updated" });
  assert.deepEqual([(await ui<{ userTags: string[] }>("skills.get", { id })).userTags, (await list(COLLECTIONS.SKILLS, userTags)).items[0].userTags], [userTags, userTags]);
  const doc = JSON.parse(await readFile(join(home, "skills", id, ".hikoo-skill.json"), "utf8"));
  assert.deepEqual([tagWrites.length, doc.tags, doc.userTags, doc.categories], [1, undefined, undefined, undefined]);
});
test("Skill import resolves a symlinked parent and rejects links outside the real source", async t => {
  const { home, ui } = await setup(t);
  const parent = join(home, "source"), alias = join(home, "source-link");
  const source = join(parent, "review"), outside = join(parent, "review-neighbor");
  await mkdir(source, { recursive: true });
  await mkdir(outside);
  await symlink(realpathSync(parent), alias, "junction");
  const markdown = "---\nname: Review\ndescription: Review notes\n---\n";
  await writeFile(join(source, "SKILL.md"), markdown);
  await writeFile(join(outside, "note.txt"), "outside");

  const path = join(alias, "review");
  assert.equal(realpathSync(path), realpathSync(source));
  const importSkill = (id: string) => ui("skills.import", { id, source: "directory", path });
  await importSkill("review");
  assert.equal(await readFile(join(home, "skills", "review", "SKILL.md"), "utf8"), markdown);

  await symlink(realpathSync(outside), join(source, "references"), "junction");
  await assert.rejects(importSkill("escaped"), { code: "INVALID_ARGUMENT" });
  await assert.rejects(lstat(join(home, "skills", "escaped")), { code: "ENOENT" });
});

test("Skill content revision rejects a stale draft after a market update without touching files or tags", async t => {
  const { home, methods, ui, tagWrites } = await setup(t);
  const id = "review", market = { callerKind: "plugin", callerId: "hikoo.market", callerPrivileges: ["market"] } as const;
  const file = (content: string) => ({ contentBase64: Buffer.from(content).toString("base64"), mode: "100644" });
  const body = "---\nname: Review\ndescription: Review notes\n---\n";
  const apply = (version: string, expectedRevision: string | null) => methods["market.skills.apply"]({
    id, expectedRevision, document: { files: { "SKILL.md": file(body + version), "guide.txt": file(version) } },
  }, market) as Promise<{ revision: string }>;
  const get = () => ui<{ contentRevision: string; content: string; userTags: string[] }>("skills.get", { id });
  const first = await apply("v1", null);
  await ui("skills.save", { id, userTags: ["mine"] });
  const draft = await get();
  await apply("v2", first.revision);
  const before = tagWrites.length;
  const content = body + "v2", contentRevision = configDigest(content);
  for (const method of ["skills.update", "skills.save"]) {
    const error = await ui(method, { id, content: body + "local", expectedContentRevision: configDigest(draft.content),
      userTags: ["stale"] }).then(() => undefined, e => fromJsonRpcError(toJsonRpcError(e)));
    const current = await get();
    assert.deepEqual([current.content, current.userTags, tagWrites.length], [content, ["mine"], before]);
    assert.equal(error?.code, "CONFLICT");
    assert.deepEqual(error?.details, { code: "SKILL_CONTENT_CONFLICT", id, content, contentRevision });
    assert.equal(current.contentRevision, contentRevision);
  }
  assert.equal(await readFile(join(home, "skills", id, "guide.txt"), "utf8"), "v2");
  assert.equal(draft.contentRevision, configDigest(draft.content));
  const saved = await ui<{ contentRevision: string }>("skills.save", { id, content: "merged", expectedContentRevision: contentRevision });
  const merged = await get();
  assert.match(merged.content, /^---\n[\s\S]*\n---\nmerged$/);
  assert.equal(saved.contentRevision, configDigest(merged.content));
  await writeFile(join(home, "skills", id, "guide.txt"), "extra");
  const again = await ui<{ contentRevision: string }>("skills.update", { id, content: "next", expectedContentRevision: saved.contentRevision });
  assert.equal(again.contentRevision, configDigest((await get()).content));
  assert.equal(await readFile(join(home, "skills", id, "guide.txt"), "utf8"), "extra");
});

test("Market Skill updates preserve nested private sidecars", async t => {
  const { home, methods, ui } = await setup(t);
  const id = "review", market = { callerKind: "plugin", callerId: "hikoo.market", callerPrivileges: ["market"] } as const;
  const sidecar = "references/.hikoo-skill.json", local = '{"note":"local"}';
  await ui("skills.import", { id, files: { "SKILL.md": "---\nname: Review\ndescription: Review notes\n---\n", [sidecar]: local } });
  const { revision, document } = await methods["market.skills.export"]({ id }, market) as { revision: string; document: { files: Params } };
  const config = join(home, "skills", id, "config"), env = join(config, ".env.local");
  await mkdir(config);
  await writeFile(env, "LOCAL=keep");
  const files = { ...document.files, config: { contentBase64: "YQ==", mode: "100644" } };
  await assert.rejects(async () => methods["market.skills.apply"]({ id, document: { files }, expectedRevision: revision }, market),
    { code: "FAILED_PRECONDITION", message: /本地文件/ });
  assert.equal(await readFile(env, "utf8"), "LOCAL=keep");
  await methods["market.skills.apply"]({ id, document, expectedRevision: revision, metadata: { name: "Updated" } }, market);
  assert.equal(await readFile(join(home, "skills", id, sidecar), "utf8"), local);
});

test("Market restores only the exact combination IDs reviewed for a missing tool", async t => {
  const { home, methods } = await setup(t), id = "notes";
  const market = { callerKind: "plugin", callerId: "hikoo.market", callerPrivileges: ["market"] } as const;
  const kit = (key: string) => writeResource(home, "combination", key, { name: key, items: [{ kind: "mcp", id }] });
  await kit("first");
  const preview = await methods["market.mcps.export"]({ id }, market) as Params;
  assert.deepEqual(preview.danglingCombinations, [{ id: "first", name: "first" }]);
  await kit("second");
  const apply = (confirmedCombinationIds: string[]) => methods["market.mcps.apply"]({ id, expectedRevision: null,
    document: { specVersion: "1", name: id, type: "stdio", command: "node" }, confirmedCombinationIds }, market);
  await assert.rejects(async () => apply(["first"]), { code: "CONFLICT" });
  await apply(["second", "first"]);
});

test("renaming a receipt-backed MCP preserves public labels separately from personal tags", async t => {
  const { home, methods, ui, tagWrites } = await setup(t), id = "playwright";
  const market = { callerKind: "plugin", callerId: "hikoo.market", callerPrivileges: ["market"] } as const;
  const labels = { categories: ["研发"], tags: ["Playwright", "MCP"] };
  await methods["market.mcps.apply"]({ id, expectedRevision: null, document: {
    specVersion: "1", name: id, command: "npx", type: "stdio", ...labels } }, market);
  await mkdir(join(home, "market"), { recursive: true });
  await writeFile(join(home, "market/installations.json"), JSON.stringify({ schemaVersion: 2, packages: {},
    mcpInstances: { [id]: { localId: id, marketId: "mcps/playwright" } } }));
  await ui("mcp.save", { id, transport: "stdio", command: "npx", name: "Renamed", userTags: ["local"] });
  const { document } = await methods["market.mcps.export"]({ id }, market) as { document: Params };
  assert.deepEqual([document.name, document.tags, document.categories, tagWrites.at(-1)?.params.tags],
    ["Renamed", labels.tags, labels.categories, ["local"]]);
});

test("Market installs reject dangling references and unreadable combination files", async t => {
  const { home, methods } = await setup(t);
  const id = "review", kit = "review-kit";
  const market = { callerKind: "plugin", callerId: "hikoo.market", callerPrivileges: ["market"] } as const;
  const skillFile = { contentBase64: Buffer.from("---\nname: Review\ndescription: Review notes\n---\n").toString("base64"), mode: "100644" };
  const skill = { files: { "SKILL.md": skillFile } };
  const mcp = { specVersion: "1", name: "Review", type: "stdio", command: "node" };
  await writeResource(home, "combination", kit, { specVersion: "1", name: "Review kit", items: [{ kind: "skill", id }, { kind: "mcp", id }] });
  for (const [collection, document] of [["skills", skill], ["mcps", mcp]] as const) {
    await assert.rejects(async () => methods[`market.${collection}.apply`]({ id, document, expectedRevision: null }, market), {
      code: "CONFLICT", details: { code: "TOOL_DANGLING_COMBINATIONS", id, combinations: [{ id: kit, name: "Review kit" }] },
    });
  }
  const file = kit + ".json";
  await writeFile(join(home, "combinations", file), "{");
  await assert.rejects(async () => methods["market.mcps.apply"]({ id, document: mcp, expectedRevision: null }, market), {
    code: "FAILED_PRECONDITION", details: { files: [file] },
  });
  await assert.rejects(lstat(join(home, "skills", id)), { code: "ENOENT" });
  await assert.rejects(lstat(join(home, "mcp", id + ".json")), { code: "ENOENT" });
});

test("CA-01 saving Skill text and metadata preserves local excluded files byte for byte", async t => {
  const { home, ui } = await setup(t);
  const id = "skill-local", active = join(home, "skills", id);
  await ui("skills.save", { id, create: true, name: "Original", content: "Original body" });
  const files = [
    [".git/HEAD", Buffer.from("ref: refs/heads/main\n")],
    ["node_modules/pkg/index.js", Buffer.from("export {};\r\n")],
    ["helpers/__pycache__/helper.pyc", Buffer.from([0, 1, 255, 10])],
    ["helpers/.DS_Store", Buffer.from([255, 254, 0, 12])],
    [".env.local", Buffer.from("KEY=fixture\r\n")],
    ["helpers/.draft.tmp", Buffer.from("Local draft\n")],
  ] as const;
  for (const [file, bytes] of files) {
    const path = join(active, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }
  await ui("skills.save", { id, name: "Edited", description: "Updated summary", content: "Updated body" });
  const detail = await ui<InlineToolSkillDetail>("skills.get", { id });
  assert.deepEqual([detail.name, detail.description], ["Edited", "Updated summary"]);
  assert.match(detail.content, /Updated body$/);
  for (const [file, bytes] of files) assert.deepEqual(await readFile(join(active, file)), bytes, file);
});

test("B02 a Skill save preserves Git writes made while the tags RPC is waiting", { timeout: 5_000 }, async t => {
  let entered!: () => void, release!: () => void;
  const tagging = new Promise<void>(resolve => { entered = resolve; });
  const blocked = new Promise<void>(resolve => { release = resolve; });
  t.signal.addEventListener("abort", release, { once: true });
  const { home, ui } = await setup(t, async ({ method }) => {
    if (method === "tags.set") { entered(); await blocked; }
  });
  const id = "skill-git", git = join(home, "skills", id, ".git");
  await ui("skills.save", { id, create: true, name: "Original", content: "Original body" });
  await mkdir(git);
  await writeFile(join(git, "HEAD"), "ref: refs/heads/original\n");
  const saving = ui("skills.save", { id, content: "Edited body", userTags: ["edited"] });
  try {
    await Promise.race([tagging, saving.then(() => assert.fail("Save returned before the tags RPC"))]);
    await writeFile(join(git, "HEAD"), "ref: refs/heads/updated\n");
    await writeFile(join(git, "ORIG_HEAD"), "original-head\n");
  } finally {
    release();
    await saving;
  }
  const head = await readFile(join(git, "HEAD"), "utf8");
  const original = await readFile(join(git, "ORIG_HEAD"), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  t.diagnostic(`Git after save: HEAD=${head.trim()}, ORIG_HEAD=${original?.trim() ?? "missing"}`);
  assert.deepEqual([head, original], ["ref: refs/heads/updated\n", "original-head\n"]);
  assert.match(await readFile(join(git, "..", "SKILL.md"), "utf8"), /Edited body$/);
});

test("B03 saving a Skill preserves in-root links to locally excluded files", async t => {
  const { home, ui } = await setup(t);
  const id = "skill-local-links", active = join(home, "skills", id);
  await ui("skills.save", { id, create: true, name: "Original", content: "Original body" });
  const target = join(active, ".env.local"), settings = join(active, "local-settings");
  const nested = join(active, "helpers", "settings");
  const bytes = Buffer.from("LOCAL=fixture\r\n");
  await mkdir(dirname(nested));
  await writeFile(target, bytes);
  await symlink(".env.local", settings, "file");
  await symlink(target, nested, "file");

  await ui("skills.save", { id, content: "Edited body" });
  assert.equal(await readlink(settings), ".env.local");
  assert.equal((await lstat(nested)).isSymbolicLink(), true);
  assert.equal(await realpath(nested), await realpath(target));
  assert.deepEqual(await readFile(settings), bytes);
  assert.deepEqual(await readFile(nested), bytes);
});

test("B03 an escaping link added during the tags RPC aborts the Skill exchange", async t => {
  const id = "skill-link-escape";
  const { home, ui, tagStore } = await setup(t, async ({ method, params }, home) => {
    if (method === "tags.set" && Array.isArray(params.tags) && params.tags.includes("edited")) {
      await symlink(join(home, ".env.outside"), join(home, "skills", id, "local-settings"), "file");
    }
  });
  await ui("skills.save", { id, create: true, name: "Original", content: "Original body", userTags: ["original"] });
  const entry = join(home, "skills", id, "SKILL.md"), outside = join(home, ".env.outside");
  const original = await readFile(entry);
  await writeFile(outside, "LOCAL=outside\n");
  await assert.rejects(ui("skills.save", { id, content: "Edited body", userTags: ["edited"] }), {
    code: "INVALID_ARGUMENT", details: { code: "SKILL_SYMLINK_ESCAPE", name: "local-settings" },
  });
  assert.deepEqual(await readFile(entry), original);
  assert.equal(await readFile(outside, "utf8"), "LOCAL=outside\n");
  assert.deepEqual(resolveResourceUserTags(tagStore, "skill", id), ["original"]);
});

test("B-2 replacing a Skill keeps new same-name files and preserves absent local entries", async t => {
  const { home, ui } = await setup(t);
  const id = "skill-reimport", active = join(home, "skills", id), source = join(home, "incoming");
  await ui("skills.save", { id, create: true, name: "Original", content: "Original body" });
  await writeFile(join(active, ".env.example"), "KEY=old\n");
  await writeFile(join(active, ".env.local"), "LOCAL=keep\r\n");
  await mkdir(source);
  const content = "---\nname: Imported\ndescription: New body\n---\nImported body\n";
  await writeFile(join(source, "SKILL.md"), content);
  await writeFile(join(source, ".env.example"), "KEY=imported\n");
  await ui("skills.update", { id, source: "directory", path: source });
  assert.equal(await readFile(join(active, ".env.example"), "utf8"), "KEY=imported\n");
  assert.equal(await readFile(join(active, ".env.local"), "utf8"), "LOCAL=keep\r\n");

  await ui("skills.update", { id, files: { "SKILL.md": content, ".env.example": "KEY=from-files\n" } });
  assert.equal(await readFile(join(active, ".env.example"), "utf8"), "KEY=from-files\n");
  assert.equal(await readFile(join(active, ".env.local"), "utf8"), "LOCAL=keep\r\n");
});

test("CA-01 a preservation error restores Skill tags and aborts the swap", async t => {
  const { home, ui, tagWrites } = await setup(t);
  const id = "skill-retry", active = join(home, "skills", id), privateFile = join(active, "node_modules", "pkg", "index.js");
  await ui("skills.save", { id, create: true, name: "Original", content: "Original body", userTags: ["original"] });
  await mkdir(dirname(privateFile), { recursive: true });
  const bytes = Buffer.from([0, 42, 128, 10]);
  await writeFile(privateFile, bytes);
  const original = await readFile(join(active, "SKILL.md"));
  const metadata = await readFile(join(active, ".hikoo-skill.json"));
  const tagsBefore = tagWrites.length;
  const fail = Object.assign(new Error("fixture preservation failure"), { code: "EIO" });
  const copy = fs.cp;
  const from = join(realpathSync(active), "node_modules");
  const mock = t.mock.method(fs, "cp", async (...args: Parameters<typeof copy>) => {
    if (args[0] === from) throw fail;
    return copy(...args);
  });
  syncBuiltinESMExports();
  const save = () => ui("skills.save", { id, name: "Edited", content: "Edited body", userTags: ["edited"] });
  try {
    await assert.rejects(save(), error => error === fail);
    assert.deepEqual(tagWrites.slice(tagsBefore), [
      { method: "tags.set", params: { kind: "skill", id, tags: ["edited"] } },
      { method: "tags.set", params: { kind: "skill", id, tags: ["original"] } },
    ]);
    assert.deepEqual((await ui<InlineToolSkillDetail>("skills.get", { id })).userTags, ["original"]);
    assert.deepEqual(await readFile(join(active, "SKILL.md")), original);
    assert.deepEqual(await readFile(join(active, ".hikoo-skill.json")), metadata);
    assert.deepEqual(await readFile(privateFile), bytes);
    assert.deepEqual(await readdir(join(home, "skills")), [id]);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  await save();
  assert.deepEqual(await readFile(privateFile), bytes);
  assert.match(await readFile(join(active, "SKILL.md"), "utf8"), /Edited body$/);
  assert.deepEqual((await ui<InlineToolSkillDetail>("skills.get", { id })).userTags, ["edited"]);
});

test("Market Skill uninstall archives private files and retains the active Skill when archiving fails", async t => {
  const { home, methods, ui } = await setup(t);
  const id = "review", market = { callerKind: "plugin", callerId: "hikoo.market", callerPrivileges: ["market"] } as const;
  const archive = join(home, "skills-archived"), active = join(home, "skills", id);
  const file = { contentBase64: Buffer.from("---\nname: Review\ndescription: Review notes\n---\n").toString("base64"), mode: "100644" };
  const install = async () => methods["market.skills.apply"]({ id, expectedRevision: null, document: { files: { "SKILL.md": file } } }, market);
  const uninstall = async () => methods["market.skills.delete"]({ id }, market);
  const sidecar = "references/.hikoo-skill.json", note = '{"note":"local"}';
  await install();
  await mkdir(join(active, "references"));
  await writeFile(join(active, sidecar), note);
  await writeFile(join(active, ".env.local"), "setting=local");
  await ui("skills.save", { id, userTags: ["local"] });

  await writeFile(archive, "Archive path unavailable");
  await assert.rejects(uninstall(), { code: "FAILED_PRECONDITION" });
  assert.equal(await readFile(join(active, sidecar), "utf8"), note);
  assert.deepEqual((await ui<{ userTags: string[] }>("skills.get", { id })).userTags, ["local"]);
  await unlink(archive);

  assert.equal(await uninstall(), true);
  await assert.rejects(lstat(active), { code: "ENOENT" });
  const entry = (await readdir(archive)).find(name => name.startsWith(id + "-"));
  assert.ok(entry);
  const saved = join(archive, entry);
  assert.equal(await readFile(join(saved, sidecar), "utf8"), note);
  assert.equal(await readFile(join(saved, ".env.local"), "utf8"), "setting=local");
  await install();
  await assert.rejects(lstat(join(active, sidecar)), { code: "ENOENT" });
  assert.equal(await readFile(join(saved, sidecar), "utf8"), note);

  const linked = join(home, "skills", "linked");
  await symlink(saved, linked, "junction");
  assert.equal(await methods["market.skills.delete"]({ id: "linked" }, market), true);
  await assert.rejects(lstat(linked), { code: "ENOENT" });
  assert.equal(await readFile(join(saved, sidecar), "utf8"), note);
});

test("W18-D4-04 market uninstall requires releasing known tool users and unmounted combinations", async t => {
  const { home, ui, methods } = await setup(t);
  const tool = { kind: "skill", id: "read" }, market = { callerKind: "plugin", callerId: "hikoo.market", callerPrivileges: ["market"] } as const;
  const remove = async () => methods["market.skills.delete"]({ id: tool.id }, market);
  await ui("skills.import", { targetId: tool.id, name: "Read", content: "# Read" });
  await writeResource(home, "identity", "writer", { name: "Writer", harness: "local", tools: [tool] });
  await writeResource(home, "combination", "kit", { name: "Kit", items: [tool] });
  await writeResource(home, "workspace", "gone", { name: "Gone", rootPath: join(home, "gone"), repos: [] });
  await assert.rejects(remove(), { code: "FAILED_PRECONDITION", details: { code: "TOOL_IN_USE", ...tool, complete: false,
    users: [{ ref: "identity:writer", label: "身份", name: "Writer" }], combinations: [{ id: "kit", name: "Kit" }] } });
  await removeResource(home, "identity", "writer");
  await removeResource(home, "combination", "kit");
  assert.equal(await remove(), true);
});

test("Consumers include enabled local seats and expand combinations", async (t) => {
  const leaf = { kind: "skill", id: "read" } as const, ref = { collection: COLLECTIONS.SKILLS, id: leaf.id };
  const shared = { kind: "mcp", id: "shared" } as const, personal = { kind: "mcp", id: "personal" } as const;
  const combo = { kind: "combination", id: "kit" } as const, comboRef = { collection: COLLECTIONS.COMBINATIONS, id: combo.id };
  const writer = { label: "身份", name: "Writer", ref: "identity:writer" };
  const { home, methods, ui } = await setup(t);
  await ui("skills.import", { name: "Read", targetId: leaf.id, content: "# Read" });
  for (const { id } of [shared, personal]) {
    await writeResource(home, "mcp", id, { specVersion: "1", name: id, type: "stdio", command: "node" });
  }
  await writeResource(home, "combination", combo.id, { specVersion: "1", name: "Kit", items: [leaf, shared] });
  for (const id of ["writer", "writer2"]) await writeResource(home, "identity", id, { specVersion: "1", name: writer.name, harness: "local", tools: [combo] });
  const root = join(home, "project"), seat = { id: "on", name: "Seat", overrideName: "Lead", identity: "writer", role: "", tools: [personal] };
  await writeResource(home, "workspace", "ws", { specVersion: "1", name: "Workspace", rootPath: root });
  const workspace = { specVersion: "1", id: "ws", name: "Workspace", repos: [] };
  await writeWorkspaceFile(root, workspace);
  await writeGroup(root, { specVersion: "1", name: "Group", leadMemberId: seat.id, rules: "", lifecycle: "completed", sharedTools: [shared],
    members: [seat, { ...seat, id: "off", disabled: true }] });
  const call = async <T>(method: string, input: Params = {}) => await methods["tooling.consumers." + method](input, externalPlugin) as T;
  const { complete, targets } = await call<ConsumerTargetsResult>("targets");
  assert.deepEqual([complete, targets.map(target => target.ref)], [true, ["identity:writer", "identity:writer2", "member:ws:on"]]);
  const mount = ({ targetType, identityId, groupId, memberId, skillCount, mcpCount, toolCount }:
    ConsumerTargetsResult["targets"][number] | ConsumerLayersResult) =>
    [targetType, identityId, groupId, memberId, skillCount, mcpCount, toolCount];
  const { issueCount, groupName, archived, layerLabels } = targets[2];
  assert.deepEqual({ issueCount, groupName, archived, layerLabels }, {
    issueCount: 0, groupName: "Group", archived: true,
    layerLabels: ["身份：Writer", "项目组共享：Group", "席位专属：Lead"],
  });
  assert.deepEqual(mount(targets[0]), ["identity", "writer", undefined, undefined, 1, 1, 2]);
  assert.deepEqual(mount(targets[2]), ["group-member", "writer", "ws", "on", 1, 2, 3]);
  for (const target of targets) {
    assert.deepEqual(mount(await call<ConsumerLayersResult>("layers", { routeId: target.routeId })), mount(target));
  }
  const { layers } = await call<ConsumerLayersResult>("layers", { routeId: targets[2].routeId });
  assert.deepEqual(layers.map(layer => layer.label), ["身份：Writer", "项目组共享：Group", "席位专属：Lead"]);
  assert.deepEqual(await call<ConsumerFindResult>("find", { ref }), { complete: true, users: [
    writer, { ...writer, ref: "identity:writer2" }, { ref: "member:ws:on", label: "项目组席位", name: "Group · Lead" }] });
  const cycle = new Map<string, Selection[]>([[combo.id, [{ kind: "combination", id: "nested" }]], ["nested", [combo, leaf]]]);
  assert.ok(usesTool(layers, ref, cycle) && usesTool(layers, { ...comboRef, id: "nested" }, cycle));
  await writeWorkspaceFile(root, { ...workspace, archived: false });
  const reopened = (await call<ConsumerTargetsResult>("targets")).targets.find(target => target.ref === "member:ws:on");
  assert.ok(reopened);
  assert.equal(reopened.archived, undefined);
  await writeWorkspaceFile(root, { ...workspace, id: "other" });
  const replaced = await call<ConsumerTargetsResult>("targets");
  assert.deepEqual([replaced.complete, replaced.targets.some(target => target.ref === "member:ws:on")], [false, false]);
});

test("consumer lookup reports each saved group template once and keeps matches on partial reads", async t => {
  const { home, methods } = await setup(t);
  const dir = join(home, "templates", "groups"), file = join(dir, "team.json");
  const kit = { kind: "combination", id: "kit" }, skill = { kind: "skill", id: "read" };
  const lead = { id: "lead", name: "Lead", role: "", harness: "local" };
  const template = { specVersion: "1", updatedAt: new Date().toISOString(), name: "Team", leadMemberId: lead.id, rules: "" };
  const users = [{ ref: "template:team", label: "项目组模板", name: template.name }];
  const find = (collection: string, id: string) => methods["tooling.consumers.find"]({ ref: { collection, id } }, externalPlugin);
  await writeResource(home, "combination", kit.id, { specVersion: "1", name: "Kit", items: [skill] });
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "team.json.tmp"), "{");
  await writeFile(file, JSON.stringify({ ...template, sharedTools: [kit], members: [lead] }));
  assert.deepEqual(await find(COLLECTIONS.COMBINATIONS, kit.id), { complete: true, users });

  const seat = { ...lead, id: "writer", tools: [kit] };
  await writeFile(file, JSON.stringify({ ...template, members: [{ ...lead, tools: [kit] }, seat] }));
  await writeFile(join(dir, "inactive.json"), JSON.stringify({ ...template, members: [lead, { ...seat, disabled: true }] }));
  assert.deepEqual(await find(COLLECTIONS.SKILLS, skill.id), { complete: true, users });
  await writeFile(join(dir, "broken.json"), "{");
  assert.deepEqual(await find(COLLECTIONS.SKILLS, skill.id), { complete: false, users });
});

test("consumer targets skip empty settings and report resolver problems once", async (t) => {
  const { home, methods } = await setup(t);
  const resolve = t.mock.method(OpenLibrary.prototype, "resolve");
  const identity = (id: string, tools: Selection[]) =>
    writeResource(home, "identity", id, { specVersion: "1", name: id, harness: "local", tools });
  const targets = () => methods["tooling.consumers.targets"]({}, externalPlugin) as Promise<ConsumerTargetsResult>;
  await identity("empty", []);
  const [empty] = (await targets()).targets;
  assert.deepEqual([empty.ref, empty.skillCount, empty.mcpCount, empty.toolCount, empty.issueCount], ["identity:empty", 0, 0, 0, 0]);
  assert.equal(resolve.mock.calls.length, 0);
  for (const [id, command] of [["server-a", "node"], ["server-b", "deno"]]) {
    await writeResource(home, "mcp", id, { specVersion: "1", name: id, targetId: "shared", type: "stdio", command });
  }
  await identity("problem", ["server-a", "server-b", "missing"].map(id => ({ kind: "mcp", id })));
  const { targets: entries } = await targets();
  const problem = entries.find(target => target.ref === "identity:problem")!;
  assert.deepEqual([problem.toolCount, problem.issueCount, problem.hasError], [0, 2, true]);
  assert.equal(resolve.mock.calls.length, 1);
  const details = await methods["tooling.consumers.layers"]({ routeId: empty.routeId }, externalPlugin) as ConsumerLayersResult;
  assert.deepEqual([details.skillCount, details.mcpCount, details.toolCount], [0, 0, 0]);
});

for (const transport of ["http", "sse"]) test("W4-01 " + transport + " header edits preserve the original Vault binding", async t => {
  const vault = new Map<string, string>();
  const { home, calls, ui } = await setup(t, ({ method, params }) => {
    if (method === "mcp.secrets.status") return (params.keys as string[]).map(key => ({ key, configured: vault.has(key) }));
    if (method === "mcp.secrets.set") vault.set(String(params.key), String(params.value));
    if (method === "mcp.secrets.delete") vault.delete(String(params.key));
    if (method === "mcp.secrets.read") assert.fail("Never read credential values");
  });
  const config = { name: "Remote", transport, url: "https://example.test/mcp" };
  const { id } = await ui<{ id: string }>("mcp.save", { ...config, headers: ["Authorization"], secretValues: { Authorization: "first" } });
  const path = join(home, "mcp", id + ".json"), doc = async () => JSON.parse(await readFile(path, "utf8"));
  const save = (patch: Params) => ui("mcp.save", { ...config, id, headers: ["authorization"], ...patch });
  calls.length = 0;
  await save({});
  assert.deepEqual(calls, []);
  assert.deepEqual((await doc()).headers, { Authorization: { $secret: "mcp/" + id + "/Authorization" } });
  assert.deepEqual((await ui<{ headers: unknown[] }>("mcp.get", { id })).headers,
    [{ key: "Authorization", secret: true, configured: true, hint: "已配置" }]);
  await save({ secretValues: { AUTHORIZATION: "second" } });
  assert.deepEqual([...vault], [["Authorization", "second"]]);
  const before = await doc();
  for (const input of [{ headers: ["Authorization", "authorization"] },
    { secretValues: { authorization: "third" }, clearSecretKeys: ["AUTHORIZATION"] }]) {
    await assert.rejects(save(input), { code: "INVALID_ARGUMENT" });
  }
  assert.deepEqual(await doc(), before);
  assert.deepEqual([...vault], [["Authorization", "second"]]);
  await save({ clearSecretKeys: ["authorization"] });
  assert.equal(vault.size, 0);
  await save({ secretValues: { authorization: "last" } });
  await save({ headers: [] });
  assert.equal(vault.size, 0);
  assert.deepEqual((await doc()).headers, {});
  await writeFile(path, JSON.stringify({ ...await doc(), headers: { "X-Token": "plain", Accept: "text/plain" } }));
  await save({ headers: ["x-token"], secretValues: { "x-token": "new" } });
  const headers = (await doc()).headers;
  assert.equal(headers.Accept, "text/plain");
  assert.equal(Object.keys(headers).filter(key => key.toLowerCase() === "x-token").length, 1);
  assert.ok(!Object.values(headers).includes("plain"));
});

for (const secretFirst of [true, false]) test("R5 W4-01 a legacy public alias cannot displace a secret, secret first: " + secretFirst, async t => {
  const { home, calls, ui } = await setup(t, ({ method, params }) => {
    if (method === "mcp.secrets.status") return (params.keys as string[]).map(key => ({ key, configured: key === "Authorization" }));
  });
  const id = "mixed", url = "https://example.test/mcp";
  const secret = { Authorization: { $secret: "mcp/mixed/Authorization" } }, plain = { authorization: "plain" };
  const headers = { ...(secretFirst ? { ...secret, ...plain } : { ...plain, ...secret }), Accept: "application/json" };
  await writeResource(home, "mcp", id, { specVersion: "1", name: "Remote", type: "http", url, headers });
  await ui("mcp.save", { id, name: "Remote", transport: "http", url, headers: ["authorization"] });
  assert.deepEqual(calls, []);
  const saved = JSON.parse(await readFile(join(home, "mcp", id + ".json"), "utf8"));
  assert.deepEqual(saved.headers, { ...secret, Accept: "application/json" });
  const reopened = await ui<{ headers: { key: string }[] }>("mcp.get", { id });
  assert.deepEqual(reopened.headers.filter(row => row.key.toLowerCase() === "authorization"),
    [{ key: "Authorization", secret: true, configured: true, hint: "已配置" }]);
});

test("R5 W4-01 ambiguous legacy secret aliases fail before any deletion", async t => {
  const { home, calls, ui } = await setup(t);
  const id = "ambiguous", url = "https://example.test/mcp";
  const headers = { Authorization: { $secret: "mcp/ambiguous/Authorization" }, authorization: { $secret: "mcp/ambiguous/authorization" } };
  await writeResource(home, "mcp", id, { specVersion: "1", name: "Remote", type: "sse", url, headers });
  await assert.rejects(ui("mcp.save", { id, name: "Remote", transport: "sse", url, headers: ["AUTHORIZATION"] }),
    { code: "INVALID_ARGUMENT" });
  assert.deepEqual(calls, []);
  assert.deepEqual(JSON.parse(await readFile(join(home, "mcp", id + ".json"), "utf8")).headers, headers);
});

test("W4-01 stdio env names still distinguish case", async t => {
  const { calls, ui } = await setup(t);
  const input = { name: "Local", transport: "stdio", command: "example" };
  const { id } = await ui<{ id: string }>("mcp.save", { ...input, env: ["TOKEN"], secretValues: { TOKEN: "test" } });
  await ui("mcp.save", { ...input, id, env: ["token"] });
  assert.deepEqual(calls.at(-1), { method: "mcp.secrets.delete", params: { mcpId: id, key: "TOKEN" } });
});
