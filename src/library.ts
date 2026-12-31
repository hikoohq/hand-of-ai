import { randomUUID } from "node:crypto";
import { lstat, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { conflict, failedPrecondition, invalidArgument, isVortexError, MARKET_MARKER, notFound,
  type InlineToolDetail, type InlineToolGetInput, type InlineToolSaveInput, type InlineToolSaveResult,
  type PluginHostBridge, type PluginLogger } from "@hikoo-core/ai-law-contracts";
import {
  checkId,
  configDigest,
  directories,
  inspectSkill,
  normalizeUserTags,
  object,
  parseJson,
  putSkill,
  readCatalog,
  readHarnessNativeLinks,
  readLenientTags,
  readMarketAdoptedIds,
  readMcpHarnessSource,
  readResource,
  readSkill,
  removeResource,
  resolveTools,
  SKILL_FRONTMATTER_MAX_ALIASES,
  skillContent,
  splitFrontmatter,
  stripPrivateMarketFields,
  string,
  writeResource,
  type Binding,
  type Combination,
  type Document,
  type Kind,
  type MarketAdoptedIdSets,
  type Mcp,
  type Resource,
  type Selection,
  type Skill,
} from "@hikoo-core/ai-scroll-spec";
import {
  COLLECTIONS,
  type ListResult,
  type ResolveLayer,
  type ResolveResult,
  type ToolRef,
} from "./contract.js";
import { preserveSkillEditFiles, putMarketSkill, putSkillEdits, readMarketSkillFiles, removeMarketSkill, skillMarketExclusions, type MarketSkillFiles } from "./skill-files.js";
import { UserTagsClient } from "./user-tags-client.js";

const kinds = {
  [COLLECTIONS.SKILLS]: "skill",
  [COLLECTIONS.MCP]: "mcp",
  [COLLECTIONS.COMBINATIONS]: "combination",
} as const;
function kind(value: unknown) {
  if (typeof value !== "string" || !Object.hasOwn(kinds, value))
    throw invalidArgument("Unknown resource collection.");
  return kinds[value as keyof typeof kinds];
}
function toId(input: unknown, name: string) {
  if (input !== undefined) return checkId(input);
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 63);
  try {
    return checkId(slug);
  } catch {
    return "tool-" + randomUUID().slice(0, 8);
  }
}
type Tool = Skill | Mcp | Combination;
type NativeLinks = Awaited<ReturnType<typeof readHarnessNativeLinks>>;
type CatalogSnapshot = Pick<ListResult, "items" | "availableTags" | "availableUserTags" | "errors"> & {
  version: number;
  query: string;
  expiresAt: number;
};

function missingEntry(error: NodeJS.ErrnoException) {
  if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
}

const privateTagFields = { tags: undefined, userTags: undefined, localCategories: undefined, category: undefined };

function importedSkillTags(meta: Document, markdown: string): string[] | undefined {
  if (meta[MARKET_MARKER]) return;
  let front: Document = {};
  try {
    front = splitFrontmatter(markdown, {
      strict: true, maxAliasCount: SKILL_FRONTMATTER_MAX_ALIASES, stringScalars: true,
    })?.data ?? {};
  } catch { /* An invalid frontmatter does not supply import tags. */ }
  const docs = [meta, front];
  const tags = docs.flatMap(doc => [...readLenientTags(doc.tags), ...readLenientTags(doc.userTags)]);
  const categories = docs.flatMap(doc => {
    const value = doc.categories;
    const explicit = Object.hasOwn(doc, "categories") && (Array.isArray(value) || value == null || value === "");
    return [...readLenientTags(explicit ? value : [doc.category]), ...readLenientTags(doc.localCategories)];
  }).filter(category => category !== "__uncategorized__");
  if (!tags.length && !categories.length) return;
  try { return normalizeUserTags([...tags, ...categories]); }
  catch { /* Historical labels outside the write limits do not block import. */ }
}

function harnessSourceFor(resource: Skill | Mcp, links: NativeLinks) {
  const sources = resource.kind === "skill" ? links.skills : links.mcps;
  const linked = Object.hasOwn(sources, resource.id) ? sources[resource.id] : undefined;
  return resource.kind === "skill" ? linked : readMcpHarnessSource(resource.document) ?? linked;
}

function marketFields(resource: Tool, adopted?: MarketAdoptedIdSets) {
  const fromAdopted = adopted
    ? (resource.kind === "skill" ? adopted.skill.has(resource.id) : resource.kind === "mcp" ? adopted.mcp.has(resource.id) : false)
    : false;
  const fromMarket = Boolean(resource.document[MARKET_MARKER]) || fromAdopted;
  return {
    fromMarket, marketCategories: fromMarket ? resource.categories ?? [] : [],
  };
}

function facets(items: Array<{ userTags: string[] }>) {
  const availableUserTags = [...new Set(items.flatMap((item) => item.userTags))].sort();
  return { availableUserTags, availableTags: availableUserTags.map((name) => ({ id: name, name })) };
}

function tagNames(input: unknown) {
  if (!Array.isArray(input) || input.some((x) => typeof x !== "string" || !x.trim()))
    throw invalidArgument("Expected tag names.");
  return [...new Set(input as string[])];
}
function keys(input: unknown, id: string) {
  if (!Array.isArray(input ?? [])) throw invalidArgument("Expected credential key names.");
  return Object.fromEntries(
    ((input ?? []) as unknown[]).map((row) => {
      if (typeof row !== "string") throw invalidArgument("Enter credential values in Hikoo.");
      return [row, { $secret: "mcp/" + id + "/" + row }];
    }),
  );
}
function mcpBindings(config: Mcp["config"]) {
  return config.type === "stdio" ? config.env : config.headers;
}
function secretKeys(record: Record<string, Binding>) {
  return Object.entries(record).flatMap(([key, value]) => typeof value === "string" ? [] : [key]);
}
function optionalDescription(value: unknown) {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}
function missingTool(error: unknown): never {
  if ((error as NodeJS.ErrnoException)?.code === "ENOENT") throw notFound("Tool not found.");
  throw error;
}
function normalizeMcpCwd(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw invalidArgument("工作目录必须是路径文本。");
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const expanded = trimmed === "~"
    ? homedir()
    : trimmed.startsWith("~/")
      ? join(homedir(), trimmed.slice(2))
      : trimmed;
  if (!isAbsolute(expanded)) {
    throw invalidArgument("工作目录必须是绝对路径（例如 /path/to/dir 或 ~/path/to/dir）。", { code: "INVALID_MCP_CWD" });
  }
  return expanded;
}

const mcpMarketExclusions = ["targetId"] as const;

function portableMcp(document: Document) {
  const { targetId: _targetId, "x-hikoo-harness-source": _source, ...portable } = document;
  return stripPrivateMarketFields(portable);
}

async function bindMarketMcp(raw: Document, id: string, workspace?: string) {
  const document = { ...raw };
  const marker = "${WORKSPACE_DIR}";
  const paths = [document.cwd, ...(Array.isArray(document.args) ? document.args : [])];
  if (paths.some(value => typeof value === "string" && value.includes(marker))) {
    if (!workspace || !isAbsolute(workspace)) throw invalidArgument("Select a workspace directory for this MCP.");
    const root = await realpath(workspace).catch(() => undefined);
    if (!root || !(await stat(root)).isDirectory()) throw invalidArgument("The MCP workspace directory is unavailable.");
    const bind = (value: unknown) => typeof value === "string" ? value.replaceAll(marker, root) : value;
    if (Array.isArray(document.args)) document.args = document.args.map(bind);
    if (document.cwd !== undefined) document.cwd = bind(document.cwd);
  }
  for (const field of ["env", "headers"] as const) {
    if (document[field] === undefined) continue;
    document[field] = Object.fromEntries(Object.entries(object(document[field], field)).map(([key, value]) => [key,
      value && typeof value === "object" && "$secret" in value && Object.keys(value).length === 1 && typeof value.$secret === "string"
        ? { $secret: `mcp/${id}/${key}` } : value,
    ]));
  }
  return portableMcp(document);
}
function combination(c: Combination, userTags: string[]) {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    ...marketFields(c),
    userTags,
    tags: userTags,
    revision: configDigest(c.document),
    items: c.items.map((r) => ({
      collection: r.kind === "skill" ? COLLECTIONS.SKILLS : COLLECTIONS.MCP,
      id: r.id,
      version: r.version,
    })),
  };
}
function item(r: Skill | Mcp, userTags: string[], links: NativeLinks, adopted?: MarketAdoptedIdSets) {
  const fields = [
    { id: "targetId", value: r.targetId },
    { id: "digest", value: r.digest },
  ];
  if (r.kind === "mcp") {
    const config = r.config;
    const record = mcpBindings(config);
    const endpoint = config.type === "stdio"
      ? [config.command, ...config.args].filter(Boolean).join(" ")
      : config.url;
    fields.push(
      { id: "transport", value: config.type },
      { id: "endpoint", value: endpoint },
      { id: "bindingCount", value: String(Object.keys(record).length) },
      { id: "secretCount", value: String(secretKeys(record).length) },
    );
  } else {
    if (r.description) fields.push({ id: "description", value: r.description });
    if (r.warnings.length) fields.push({ id: "warnings", value: String(r.warnings.length) });
  }
  return {
    id: r.id,
    title: r.name,
    group: null,
    ...marketFields(r, adopted),
    harnessSource: harnessSourceFor(r, links),
    userTags,
    tags: userTags.map((name) => ({ id: name, name })),
    fields,
  };
}
export class OpenLibrary {
  private readonly userTags: UserTagsClient;
  private catalogVersion = 0;
  private catalogWrites = 0;
  private readonly snapshots = new Map<string, CatalogSnapshot>();

  constructor(
    readonly home: string,
    private readonly host: PluginHostBridge,
    private readonly logger: Pick<PluginLogger, "warn"> = console,
  ) { this.userTags = new UserTagsClient(host); }

  invalidateCatalog() {
    this.catalogVersion++;
    this.snapshots.clear();
  }

  async updateCatalog<T>(write: () => Promise<T>): Promise<T> {
    this.catalogWrites++;
    this.invalidateCatalog();
    try { return await write(); }
    finally { this.catalogWrites--; this.invalidateCatalog(); }
  }

  private async callCore<T = unknown>(method: string, params: Record<string, unknown>) {
    return this.host.callCapability<T>("hikoo.core", method, params, { pluginId: "vortex.core" });
  }

  private async rollbackCreate(kind: "mcp" | "combination", id: string) {
    const remove = kind === "mcp"
      ? this.callCore("mcp.remove", { mcpId: id })
      : removeResource(this.home, kind, id);
    const results = await Promise.allSettled([remove, this.userTags.remove(kind, id)]);
    for (const result of results) {
      if (result.status === "rejected")
        this.logger.warn("Could not clean up a failed tool creation.", { kind, id, error: String(result.reason) });
    }
  }

  private async restoreDocument({ kind, id, document }: Mcp | Combination) {
    await writeResource(this.home, kind, id, document, { replace: true }).catch(error => {
      this.logger.warn("Could not restore the tool document after a failed save.", { kind, id, error: String(error) });
    });
  }

  private async danglingCombinations(kind: "skill" | "mcp", id: string) {
    const { resources, errors } = await readCatalog(this.home, ["combination"]);
    if (errors.length) throw failedPrecondition("Unable to verify tool combination references.", {
      files: errors.map(({ file }) => file),
    });
    return resources.flatMap(resource => resource.kind === "combination" &&
      resource.items.some(item => item.kind === kind && item.id === id) ? [{ id: resource.id, name: resource.name }] : []);
  }

  private async confirmDanglingCombinations(kind: "skill" | "mcp", id: string, confirmed: readonly string[] = [], exact = false) {
    const combinations = await this.danglingCombinations(kind, id);
    const approved = new Set(confirmed);
    if ((exact && approved.size !== combinations.length) || combinations.some(row => !approved.has(row.id))) {
      throw conflict("此资源 ID 会恢复工具组合中的缺失引用。", { code: "TOOL_DANGLING_COMBINATIONS", id, combinations });
    }
  }

  async list(p: Document): Promise<ListResult> {
    const ks: Kind[] = p.collection === COLLECTIONS.TOOLS ? ["skill", "mcp"] : [kind(p.collection)];
    const collection = p.collection as string;
    const tags = p.tagIds === undefined ? [] : tagNames(p.tagIds).sort();
    const start = Number(p.cursor ?? 0), limit = Math.min(200, Math.max(1, Number(p.limit ?? 100)));
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(limit)) throw invalidArgument("Invalid page.");
    const query = JSON.stringify([collection, tags]);
    const token = start > 0 && typeof p.snapshotToken === "string" ? p.snapshotToken : undefined;
    const page = ({ items, availableTags, availableUserTags, errors }: CatalogSnapshot, snapshotToken?: string): ListResult => ({
      collection, items: structuredClone(items.slice(start, start + limit)),
      availableTags: structuredClone(availableTags), availableUserTags: [...availableUserTags], errors: structuredClone(errors),
      nextCursor: start + limit < items.length ? String(start + limit) : null,
      ...(snapshotToken !== undefined && { snapshotToken }),
    });
    const cached = token === undefined ? undefined : this.snapshots.get(token);
    if (cached?.version === this.catalogVersion && cached.query === query && cached.expiresAt > performance.now()) return page(cached, token);

    for (let attempt = 0; attempt < 3 && !this.catalogWrites; attempt++) {
      const version = this.catalogVersion;
      const [{ resources, errors }, userTags, links, adopted] = await Promise.all([
        readCatalog(this.home, ks), this.userTags.list(), readHarnessNativeLinks(this.home), readMarketAdoptedIds(this.home),
      ]);
      if (version !== this.catalogVersion) continue;
      const tools = resources.filter((r): r is Skill | Mcp => r.kind === "skill" || r.kind === "mcp");
      const all = tools.map((r) => item(r, this.userTags.forResource(r, userTags), links, adopted));
      const now = performance.now();
      const snapshot: CatalogSnapshot = {
        version, query, expiresAt: now + 10_000, ...facets(all), errors,
        items: all.filter((r) => tags.every((tag) => r.userTags.includes(tag))),
      };
      if (start + limit >= snapshot.items.length) return page(snapshot);
      for (const [key, entry] of this.snapshots) if (entry.expiresAt <= now) this.snapshots.delete(key);
      if (this.snapshots.size >= 8) this.snapshots.delete(this.snapshots.keys().next().value!);
      const snapshotToken = randomUUID();
      this.snapshots.set(snapshotToken, snapshot);
      return page(snapshot, snapshotToken);
    }
    throw conflict("工具目录正在变更，请重试。", { code: "TOOL_CATALOG_CHANGED" });
  }
  async detail(p: Document) {
    const r = await readResource(this.home, kind(p.collection), checkId(p.id));
    if (r.kind !== "skill" && r.kind !== "mcp") throw invalidArgument("Expected Skill or MCP.");
    const [tags, links, adopted] = await Promise.all([this.userTags.get(r), readHarnessNativeLinks(this.home), readMarketAdoptedIds(this.home)]);
    const display = item(r, tags, links, adopted);
    return {
      collection: p.collection,
      item: display,
      sections: [{ id: "resource", title: r.name, fields: display.fields }],
    };
  }
  async resolve(layers: ResolveLayer[], resources?: readonly Resource[]): Promise<ResolveResult> {
    if (!Array.isArray(layers)) throw invalidArgument("Expected tool layers.");
    resources ??= (await readCatalog(this.home, ["skill", "mcp", "combination"])).resources;
    const refs = (layer: ResolveLayer): Selection[] =>
      layer.refs.map((r: ToolRef) => ({ kind: kind(r.collection), id: checkId(r.id), version: r.version }));
    const report = resolveTools(resources, layers.flatMap(refs));
    const origins = new Map<string, string[]>();
    for (const layer of layers)
      for (const { tool } of resolveTools(resources, refs(layer)).tools) {
        const k = tool.kind + ":" + tool.targetId;
        origins.set(k, [...new Set([...(origins.get(k) ?? []), layer.label])]);
      }
    return {
      tools: (report.issues.some((issue) => issue.severity === "error") ? [] : report.tools).map(({ tool }) => ({
        kind: tool.kind,
        id: tool.id,
        name: tool.name,
        digest: tool.digest,
        targetKey: tool.kind + ":" + tool.targetId,
        layers: origins.get(tool.kind + ":" + tool.targetId) ?? [],
      })),
      issues: report.issues,
      conflicts: report.issues.filter((issue) => issue.code === "TOOL_CONFLICT").map((issue) => ({
        targetKey: issue.details.target as string, sources: issue.details.sources as string[],
      })),
    };
  }
  inspect(path: unknown) {
    const s = string(path, "path");
    return inspectSkill(s, toId(undefined, basename(s)));
  }
  async getInlineTool({ kind, id }: InlineToolGetInput): Promise<InlineToolDetail> {
    if (kind === "skill") {
      const { name, description, targetId, digest, entryFile, content, contentRevision, userTags, warnings, harnessSource } =
        await this.getSkill({ id }).catch(missingTool);
      return { kind, id, name, description, targetId, digest, entryFile, content, contentRevision, userTags, warnings, harnessSource, readOnly: Boolean(harnessSource) };
    }
    if (kind === "mcp") {
      const detail = await this.getMcp({ id }).catch(missingTool);
      const { name, description, targetId, digest, transport, env, headers, userTags, harnessSource } = detail;
      const connection = "command" in detail ? { command: detail.command, args: detail.args, cwd: detail.cwd } : { url: detail.url };
      return {
        kind, id, name, description, targetId, digest, transport, ...connection, userTags, harnessSource,
        env: env.map(({ hint: _hint, ...binding }) => binding),
        headers: headers.map(({ hint: _hint, ...binding }) => binding),
        readOnly: Boolean(harnessSource),
      };
    }
    const { name, description, revision, items, userTags } = await this.getCombination({ id }).catch(missingTool);
    return { kind, id, name, description, revision, userTags, readOnly: false,
      items: items.map(({ collection, ...ref }) => ({ ...ref, kind: collection === COLLECTIONS.SKILLS ? "skill" : "mcp" })) };
  }

  async saveInlineTool(input: InlineToolSaveInput): Promise<InlineToolSaveResult> {
    const { kind, id } = input;
    if (kind === "skill") {
      await this.saveSkill(input, true).catch(missingTool);
    } else if (kind === "mcp") {
      await this.saveMcp(input, true).catch(missingTool);
    } else {
      const items = input.items.map(({ kind: itemKind, ...ref }) => ({
        ...ref, collection: itemKind === "skill" ? COLLECTIONS.SKILLS : COLLECTIONS.MCP,
      }));
      const { revision } = await this.saveCombination({ ...input, items }, true).catch(missingTool);
      return { kind, id, revision };
    }
    return { kind, id };
  }

  async getSkill(p: Document) {
    if (p.version) throw invalidArgument("Explicit version pinning is not supported in specVersion 1.");
    const r = (await readResource(this.home, "skill", checkId(p.id))) as Skill;
    const [content, links, userTags, adopted] = await Promise.all([skillContent(r), readHarnessNativeLinks(this.home), this.userTags.get(r), readMarketAdoptedIds(this.home)]);
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      targetId: r.targetId,
      digest: r.digest,
      ...marketFields(r, adopted),
      harnessSource: harnessSourceFor(r, links),
      userTags,
      tags: userTags.map((name) => ({ id: name, name })),
      entryFile: "SKILL.md",
      content,
      contentRevision: configDigest(content),
      warnings: r.warnings,
    };
  }
  async saveSkill(p: Document & { confirmedCombinationIds?: string[] }, replace = false) {
    const { skills } = await readHarnessNativeLinks(this.home);
    const assertWritable = (id: string) => {
      if (Object.hasOwn(skills, id))
        throw failedPrecondition("Harness 原生 Skill 为只读，请在来源引擎中编辑。", { code: "HARNESS_ASSET_READONLY" });
    };
    const requestedId = p.id ?? p.targetId;
    if (requestedId !== undefined) assertWritable(checkId(requestedId));
    const prior = replace ? await readResource(this.home, "skill", checkId(p.id)) as Skill : undefined;
    if (prior && p.expectedContentRevision !== undefined) {
      const content = await skillContent(prior);
      const contentRevision = configDigest(content);
      if (p.expectedContentRevision !== contentRevision)
        throw conflict("Skill 正文已更改，请核对当前内容。", { code: "SKILL_CONTENT_CONFLICT", id: prior.id, content, contentRevision });
    }
    const description = optionalDescription(p.description);
    let source: { directory: string } | { files: Record<string, string> }, name: string;
    let imported: Skill | undefined;
    if (p.source === "directory") {
      const dir = string(p.path, "path");
      imported = await readSkill(dir, toId(undefined, basename(dir)));
      name = typeof p.name === "string" && p.name ? p.name : imported.name;
      source = { directory: dir };
    } else {
      name = typeof p.name === "string" && p.name ? p.name : prior?.name ?? "skill";
      let files = prior && p.kind === "skill" && p.content === undefined ? {} : p.files as Record<string, string> | undefined;
      if (!files) {
        const rawContent = string(p.content, "SKILL.md");
        const content = rawContent.startsWith("\uFEFF") ? rawContent.slice(1) : rawContent;
        files = {
          "SKILL.md": content.startsWith("---")
            ? content
            : "---\nname: " +
              JSON.stringify(name) +
              "\ndescription: " +
              JSON.stringify((p.description === undefined ? prior?.description : description) ?? name) +
              "\n---\n" +
              content,
        };
      }
      source = { files };
    }
    const id = toId(requestedId, name);
    if (requestedId === undefined) assertWritable(id);
    const targetId = p.targetId === undefined ? prior?.targetId ?? id : checkId(p.targetId);
    let userTags = p.userTags === undefined ? undefined : normalizeUserTags(p.userTags);
    if (userTags === undefined && !prior) {
      if (imported) userTags = importedSkillTags(imported.document, await skillContent(imported));
      else if ("files" in source) {
        const raw = source.files[".hikoo-skill.json"];
        const meta = raw === undefined ? {} : object(JSON.parse(raw), "Skill metadata");
        userTags = importedSkillTags(meta, source.files["SKILL.md"] ?? "");
      }
    }
    const metadata = {
      [MARKET_MARKER]: prior?.document[MARKET_MARKER],
      ...privateTagFields,
      categories: prior?.document[MARKET_MARKER] ? prior.document.categories : undefined,
      ...(typeof p.name === "string" && p.name.trim() ? { name: p.name.trim() } : {}),
      ...(p.description !== undefined ? { description } : {}),
      targetId,
    };
    const tags = userTags;
    const prepareStage = prior || !replace || tags !== undefined ? async (stage: string) => {
      if (!replace) await this.confirmDanglingCombinations("skill", id, p.confirmedCombinationIds);
      const priorUserTags = prior && tags !== undefined ? await this.userTags.get(prior) : undefined;
      if (tags !== undefined) await this.userTags.set("skill", id, tags);
      if (prior) await preserveSkillEditFiles(prior, stage).catch(async error => {
        if (priorUserTags !== undefined) {
          await this.userTags.set("skill", id, priorUserTags).catch(() => {
            this.logger.warn("Could not restore Skill tags after a failed save.", { id });
          });
        }
        throw error;
      });
    } : undefined;
    const saved = prior && "files" in source && p.files === undefined
      ? await putSkillEdits(this.home, prior, metadata, source.files, prepareStage)
      : await putSkill(this.home, id, source, metadata, replace, prepareStage);
    if (!prior) return saved;
    const content = ("files" in source ? source.files["SKILL.md"] : undefined) ?? await skillContent(saved);
    return { ...saved, contentRevision: configDigest(content) };
  }
  async readMcp(id: unknown): Promise<Mcp> {
    return (await readResource(this.home, "mcp", checkId(id))) as Mcp;
  }
  async getMcp(p: Document) {
    const m = await this.readMcp(p.id), c = m.config;
    const [userTags, links, adopted] = await Promise.all([this.userTags.get(m), readHarnessNativeLinks(this.home), readMarketAdoptedIds(this.home)]);
    const record = mcpBindings(c);
    const keys = secretKeys(record);
    const status = keys.length ? await this.host.callCapability<{ key: string; configured: boolean }[]>(
      "hikoo.core", "mcp.secrets.status", { mcpId: m.id, keys }, { pluginId: "vortex.core" },
    ) : [];
    const rows = Object.entries(record).map(([key, v]) => ({
      key,
      secret: typeof v !== "string",
      configured: typeof v === "string" || status.some((s) => s.key === key && s.configured),
      hint: typeof v === "string" ? "公开值" : "已配置",
      ...(typeof v === "string" ? { publicValue: v } : {}),
    }));
    return {
      id: m.id,
      name: m.name,
      description: m.description,
      targetId: m.targetId,
      digest: m.digest,
      ...marketFields(m, adopted),
      harnessSource: harnessSourceFor(m, links),
      userTags,
      tags: userTags.map((name) => ({ id: name, name })),
      transport: c.type,
      ...(c.type === "stdio"
        ? { command: c.command, args: c.args, cwd: c.cwd, env: rows, headers: [] }
        : { url: c.url, env: [], headers: rows }),
    };
  }
  async importMcp(id: string, document: unknown, confirmedCombinationIds?: string[]) {
    const doc = object(document, "MCP");
    parseJson("mcp", id, doc);
    try {
      const { current } = await this.readToolState("mcp", id);
      if (!current) await this.confirmDanglingCombinations("mcp", id, confirmedCombinationIds);
      await writeResource(this.home, "mcp", id, doc, { createOnly: true });
    } catch (error) {
      if (isVortexError(error) && error.code === "ALREADY_EXISTS") {
        throw conflict(`MCP 没能保存，ID「${id}」已经被占用了。请换一个 ID，或回到列表编辑原有的这一项。`, {
          code: "MCP_ID_EXISTS",
          id,
        });
      }
      throw error;
    }
    return { id };
  }
  async saveMcp(p: Document & { clearSecretKeys?: string[]; confirmedCombinationIds?: string[] }, updateOnly = false) {
    const name = string(p.name, "name"),
      id = toId(p.id ?? p.targetId, name);
    const { current, readOnlyNative } = await this.readToolState("mcp", id);
    if (updateOnly && !current) throw notFound("Tool not found.");
    if (readOnlyNative)
      throw failedPrecondition("Harness 原生 MCP 为只读，请在来源引擎中编辑。", { code: "HARNESS_ASSET_READONLY" });
    if (current && !p.id) {
      throw conflict(`MCP 没能保存，ID「${id}」已经被占用了。请换一个 ID，或回到列表编辑原有的这一项。`, {
        code: "MCP_ID_EXISTS",
        id,
      });
    }
    const prior = p.id ? current : undefined;
    const targetId = checkId(p.targetId ?? prior?.targetId ?? id);
    const previous = prior?.config;
    const metadataOnly = updateOnly && p.metadataOnly === true;
    const transport = metadataOnly ? previous?.type : p.transport;
    const bindings = (input: unknown, old: Record<string, Binding>) =>
      input === undefined
        ? old
        : {
            ...Object.fromEntries(Object.entries(old).filter(([, v]) => typeof v === "string")),
            ...keys(input, id),
          };
    const headers = previous && previous.type !== "stdio" && transport !== "stdio" ? { ...previous.headers } : {};
    const original = new Map<string, string>();
    for (const key of secretKeys(headers)) {
      const lower = key.toLowerCase();
      if (original.has(lower)) throw invalidArgument("存在多个同名请求头密钥，无法确定要保留的绑定。", { key });
      original.set(lower, key);
    }
    for (const [key, value] of Object.entries(headers)) {
      if (typeof value !== "string") continue;
      const lower = key.toLowerCase(), bound = original.get(lower);
      if (bound && typeof headers[bound] !== "string") delete headers[key];
      else original.set(lower, key);
    }
    const resolveKey = (key: string) => transport === "stdio" ? key : original.get(key.toLowerCase()) ?? key;
    let names = p.headers;
    if (transport !== "stdio" && Array.isArray(names)) {
      const seen = new Set<string>();
      names = names.map(key => {
        if (typeof key !== "string") throw invalidArgument("Expected a header name.");
        const lower = key.toLowerCase();
        if (seen.has(lower)) throw invalidArgument("请求头名称重复。", { key });
        seen.add(lower);
        if (!original.has(lower)) original.set(lower, key);
        return resolveKey(key);
      });
    }
    const record = transport === "stdio"
      ? bindings(p.env, previous?.type === "stdio" ? previous.env : {})
      : bindings(names, headers);
    const prevSecretKeys = previous ? secretKeys(mcpBindings(previous)) : [];
    const nextSecretKeys = new Set(secretKeys(record));
    const secretValues = p.secretValues === undefined ? [] : Object.entries(object(p.secretValues, "secretValues"))
      .map(([key, value]) => [resolveKey(key), value] as const);
    if (new Set(secretValues.map(([key]) => key)).size !== secretValues.length)
      throw invalidArgument("同一请求头不能设置多个密钥值。");
    const clearSecretKeys = new Set(p.clearSecretKeys?.map(resolveKey));
    for (const key of [...clearSecretKeys, ...secretValues.map(([key]) => key)]) {
      if (!nextSecretKeys.has(key)) {
        throw invalidArgument("密钥名称未在当前 MCP 配置中声明，请核对名称拼写后再保存。", {
          code: "UNRECOGNIZED_MCP_CREDENTIAL_KEY",
          key,
        });
      }
    }
    for (const [key, value] of secretValues) {
      if (clearSecretKeys.has(key)) throw invalidArgument("不能同时设置和清除同一个 MCP 密钥。", { key });
      string(value, "credential value");
    }
    const cwd = transport === "stdio" ? normalizeMcpCwd(p.cwd) : undefined;
    const config =
      transport === "stdio"
        ? {
            type: transport,
            command: p.command,
            args: p.args ?? [],
            cwd,
            env: record,
            url: undefined,
            headers: undefined,
          }
        : {
            type: transport,
            url: p.url,
            headers: record,
            command: undefined,
            args: undefined,
            cwd: undefined,
            env: undefined,
          };
    const fromMarket = prior && marketFields(prior, await readMarketAdoptedIds(this.home)).fromMarket;
    const patch = {
      ...(metadataOnly ? {} : config),
      [MARKET_MARKER]: prior?.document[MARKET_MARKER],
      ...privateTagFields,
      tags: fromMarket ? prior.document.tags : undefined,
      categories: fromMarket ? prior.document.categories : undefined,
      name,
      ...(p.description !== undefined ? { description: optionalDescription(p.description) } : {}),
      targetId,
    };
    const userTags = p.userTags === undefined ? undefined : normalizeUserTags(p.userTags);
    try { parseJson("mcp", id, { specVersion: "1", ...prior?.document, ...patch }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ERR_INVALID_URL") throw invalidArgument("Expected a valid HTTP(S) URL.");
      throw error;
    }
    const deletedKeys = new Set([...prevSecretKeys.filter(key => !nextSecretKeys.has(key)), ...clearSecretKeys]);
    const priorUserTags = prior && userTags !== undefined ? await this.userTags.get(prior) : undefined;
    if (!prior) await this.confirmDanglingCombinations("mcp", id, p.confirmedCombinationIds);
    await writeResource(this.home, "mcp", id, patch, { createOnly: !prior });
    try {
      if (userTags !== undefined) await this.userTags.set("mcp", id, userTags);
      for (const key of deletedKeys) {
        await this.callCore("mcp.secrets.delete", { mcpId: id, key });
      }
      for (const [key, value] of secretValues) {
        await this.callCore("mcp.secrets.set", { mcpId: id, key, value });
      }
    } catch (error) {
      if (prior) {
        await this.restoreDocument(prior);
        if (priorUserTags !== undefined) {
          await this.userTags.set("mcp", id, priorUserTags).catch(() => {
            this.logger.warn("Could not restore MCP tags after a failed save.", { id });
          });
        }
      } else await this.rollbackCreate("mcp", id);
      throw error;
    }
    return { id, targetId };
  }
  async listCombinations(p: Document) {
    const [catalog, userTags] = await Promise.all([readCatalog(this.home, ["combination"]), this.userTags.list()]);
    const all = (catalog.resources as Combination[]).map((r) => combination(r, this.userTags.forResource(r, userTags)));
    const tags = p.tagIds === undefined ? [] : tagNames(p.tagIds);
    return {
      combinations: all.filter((r) => tags.every((tag) => r.userTags.includes(tag))),
      ...facets(all),
      errors: catalog.errors,
    };
  }
  async getCombination(p: Document) {
    if (p.version) throw invalidArgument("Explicit version pinning is not supported in specVersion 1.");
    const resource = (await readResource(this.home, "combination", checkId(p.id))) as Combination;
    return combination(resource, await this.userTags.get(resource));
  }
  async saveCombination(p: Document, preserveDescription = false) {
    const name = string(p.name, "name"),
      id = p.id ? checkId(p.id) : randomUUID();
    if (!Array.isArray(p.items)) throw invalidArgument("Expected combination items.");
    const prior = p.id || p.expectedRevision !== undefined ? await readResource(this.home, "combination", id).catch((error) => {
      if (p.expectedRevision !== undefined || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return undefined;
    }) as Combination | undefined : undefined;
    if (p.expectedRevision !== undefined && configDigest(prior!.document) !== p.expectedRevision) {
      throw conflict("组合没能保存，因为它在别处刚被修改过。请刷新并核对最新内容后再保存。", {
        code: "COMBINATION_CONFLICT",
      });
    }
    const patch = {
      name,
      description: preserveDescription && p.description === undefined ? prior?.description : optionalDescription(p.description),
      [MARKET_MARKER]: prior?.document[MARKET_MARKER],
      ...privateTagFields,
      categories: prior?.document[MARKET_MARKER] ? prior.document.categories : undefined,
      items: p.items.map((o) => {
        const r = object(o, "tool reference");
        return { kind: kind(r.collection), id: checkId(r.id), version: r.version };
      }),
    };
    const parsed = parseJson("combination", id, { specVersion: "1", ...prior?.document, ...patch }) as Combination;
    const { resources } = await readCatalog(this.home, ["skill", "mcp"]);
    const collision = resolveTools(resources, parsed.items).issues.find(issue => issue.code === "TOOL_CONFLICT");
    if (collision) {
      const { target, sources } = collision.details;
      throw invalidArgument(`工具目标 ${target} 存在内容冲突（来源：${sources}），请调整组合。`,
        { code: "TOOL_CONFLICT", target, sources });
    }
    const userTags = p.userTags === undefined ? undefined : normalizeUserTags(p.userTags);
    await writeResource(this.home, "combination", id, patch);
    try {
      if (userTags !== undefined) await this.userTags.set("combination", id, userTags);
    } catch (error) {
      if (prior) await this.restoreDocument(prior);
      else await this.rollbackCreate("combination", id);
      throw error;
    }
    return this.getCombination({ id });
  }
  async saveUserTags(p: Document) {
    const collection = kind(p.collection);
    const id = checkId(p.id);
    await readResource(this.home, collection, id);
    await this.userTags.set(collection, id, normalizeUserTags(p.tags));
    return { id };
  }

  private async readToolState<K extends "skill" | "mcp">(kind: K, id: string) {
    const [resource, links] = await Promise.all([
      readResource(this.home, kind, id).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      }),
      readHarnessNativeLinks(this.home),
    ]);
    const current = resource as Extract<Tool, { kind: K }> | undefined;
    const readOnlyNative = current ? Boolean(harnessSourceFor(current, links))
      : Object.hasOwn(kind === "skill" ? links.skills : links.mcps, id);
    return { current, readOnlyNative };
  }

  private async marketSkillDocument(skill: Skill) {
    const document = { files: await readMarketSkillFiles(skill) };
    return { document, revision: configDigest({ document, metadata: skill.document }) };
  }

  async marketExists(kind: "skill" | "mcp", ids: readonly string[]) {
    const directory = join(this.home, directories[kind]);
    const dir = await lstat(directory).catch(missingEntry);
    if (dir && !dir.isDirectory()) throw failedPrecondition("Expected a tool resource directory.");
    const exists = async (id: string) => {
      if (!dir) return false;
      if (kind === "mcp") {
        const entry = await lstat(join(directory, id + ".json")).catch(missingEntry);
        if (!entry) return false;
        if (!entry.isFile()) throw failedPrecondition("Expected a regular MCP resource file.", { id });
        return true;
      }
      const hasSkillDirectory = async (name: string) => {
        const path = join(directory, name), entry = await lstat(path).catch(missingEntry);
        if (!entry) return false;
        const resolved = entry.isSymbolicLink() ? await stat(path).catch(missingEntry) : entry;
        if (!resolved?.isDirectory()) throw failedPrecondition("Expected an available Skill resource directory.", { id });
        return true;
      };
      // Skill replacement moves the old directory aside before publishing the new one.
      return await hasSkillDirectory(id) || await hasSkillDirectory(".hikoo-previous-" + id) || await hasSkillDirectory(id);
    };
    return { exists: Object.fromEntries(await Promise.all([...new Set(ids)].map(async id => [id, await exists(id)] as const))) };
  }

  async marketExportSkill(id: string) {
    const { current, readOnlyNative } = await this.readToolState("skill", id);
    const state = current ? await this.marketSkillDocument(current) : { document: null, revision: null };
    return { exists: Boolean(current), ...state, excludedFields: skillMarketExclusions, readOnlyNative,
      ...(!current && { danglingCombinations: await this.danglingCombinations("skill", id) }) };
  }

  async marketApplySkill({ id, document, expectedRevision, metadata, confirmedCombinationIds }: {
    confirmedCombinationIds?: string[];
    id: string; document: { files: MarketSkillFiles }; expectedRevision: string | null;
    metadata?: { name?: string; description?: string; targetId?: string };
  }) {
    const { current, readOnlyNative } = await this.readToolState("skill", id);
    if (readOnlyNative) throw failedPrecondition("Harness 原生 Skill 为只读。", { code: "HARNESS_ASSET_READONLY" });
    const revision = current ? (await this.marketSkillDocument(current)).revision : null;
    if (revision !== expectedRevision) throw conflict("Skill 已更改，请重新预览市场更新。");
    if (!current) await this.confirmDanglingCombinations("skill", id, confirmedCombinationIds, true);
    const saved = await putMarketSkill(this.home, id, document.files, {
      ...metadata, targetId: current?.targetId ?? metadata?.targetId ?? id,
    }, current);
    return { revision: (await this.marketSkillDocument(saved)).revision };
  }

  async marketExportMcp(id: string) {
    const { current, readOnlyNative } = await this.readToolState("mcp", id);
    const localMeta = {
      targetId: current?.targetId, cwd: current?.config.type === "stdio" ? current.config.cwd : undefined,
      secretKeys: current ? secretKeys(mcpBindings(current.config)) : [], readOnlyNative,
    };
    return { exists: Boolean(current), document: current ? portableMcp(current.document) : null,
      ...(!current && { danglingCombinations: await this.danglingCombinations("mcp", id) }),
      revision: current ? configDigest(current.document) : null, excludedFields: mcpMarketExclusions, localMeta };
  }

  async marketApplyMcp({ id, document, expectedRevision, workspace, confirmedCombinationIds }: {
    confirmedCombinationIds?: string[];
    id: string; document: Document; expectedRevision: string | null; workspace?: string;
  }) {
    const { current, readOnlyNative } = await this.readToolState("mcp", id);
    if (readOnlyNative) throw failedPrecondition("Harness 原生 MCP 为只读。", { code: "HARNESS_ASSET_READONLY" });
    if ((current ? configDigest(current.document) : null) !== expectedRevision) throw conflict("MCP 已更改，请重新预览市场更新。");
    if (!current) await this.confirmDanglingCombinations("mcp", id, confirmedCombinationIds, true);
    const next = { ...await bindMarketMcp(document, id, workspace), id, targetId: current?.targetId ?? id,
      [MARKET_MARKER]: current?.document[MARKET_MARKER] };
    const saved = parseJson("mcp", id, next) as Mcp;
    await writeResource(this.home, "mcp", id, saved.document, { createOnly: expectedRevision === null, replace: true });
    return { revision: configDigest(saved.document), secretKeys: secretKeys(mcpBindings(saved.config)) };
  }

  async remove(kind: Tool["kind"], value: unknown, { archiveSkill = false } = {}) {
    const id = checkId(value);
    let managed = false;
    if (kind === "skill" || kind === "mcp") {
      const links = await readHarnessNativeLinks(this.home);
      managed = Object.hasOwn(kind === "skill" ? links.skills : links.mcps, id);
      if (kind === "mcp" && !managed) {
        const mcp = await readResource(this.home, "mcp", id).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        });
        managed = Boolean(readMcpHarnessSource(mcp?.document));
      }
    }
    const removed = managed
      ? (await this.host.callCapability<{ removed: boolean }>("hikoo.core", "harnesses.unlinkNativeAsset", { kind, id }, { pluginId: "vortex.core" })).removed
      : kind === "mcp"
        ? await this.host.callCapability<boolean>("hikoo.core", "mcp.remove", { mcpId: id }, { pluginId: "vortex.core" })
        : await (kind === "skill" && archiveSkill ? removeMarketSkill(this.home, id) : removeResource(this.home, kind, id));
    if (removed) await this.userTags.remove(kind, id).catch(() => undefined);
    return removed;
  }
}
