import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { invalidArgument, notFound, resolveIdentityNameTemplate } from "@hikoo-core/ai-law-contracts";
import { checkId, readCatalog, readGroup, readWorkspaceFile, resolveWorkspaceArchived, validateGroup,
  type Identity, type Resource, type Selection } from "@hikoo-core/ai-scroll-spec";
import { hikooIdSchema, readJsonFile, readJsonValidated, z } from "@hikoo-core/ai-tide-core";
import {
  COLLECTIONS,
  type ConsumerFindResult,
  type ConsumerLayersResult,
  type ConsumerTargetEntry,
  type ConsumerTargetsResult,
  type ResolveLayer,
  type ResolveResult,
  type ToolRef,
} from "./contract.js";

const LOCAL_PROVIDER = "__local__";
const collections = { skill: COLLECTIONS.SKILLS, mcp: COLLECTIONS.MCP, combination: COLLECTIONS.COMBINATIONS };
type ConsumerLocation = Pick<ConsumerTargetEntry, "targetType" | "identityId" | "groupId" | "groupName" | "memberId" | "secretaryId" | "archived">;
type LocalConsumer = Pick<ConsumerTargetEntry, "routeId" | "ref" | "kindLabel" | "name"> & ConsumerLocation & { layers: ResolveLayer[] };

const secretaryFields = z.object({
  enabled: z.boolean().default(false), identity: z.string().optional(), harness: hikooIdSchema.optional(), name: z.string().optional(),
});
const secretaryRegistry = z.object({ items: z.array(secretaryFields.extend({ id: hikooIdSchema })) });

async function readSecretaries(home: string) {
  const directory = join(home, "secretary");
  const registry = await readJsonValidated(join(directory, "secretaries.json"), secretaryRegistry);
  if (registry) return registry.items;
  const legacy = await readJsonValidated(join(directory, "config.json"), secretaryFields);
  return legacy ? [{ ...legacy, id: "default" }] : [];
}

function toolRef({ kind, id, version }: Selection): ToolRef {
  return { collection: collections[kind], id, ...(version !== undefined && { version }) };
}

function toolLayer(label: string, tools: readonly Selection[]): ResolveLayer {
  return { label, refs: tools.map(toolRef) };
}

async function readTemplateConsumers(home: string) {
  const dir = join(home, "templates", "groups");
  const consumers: Pick<LocalConsumer, "ref" | "kindLabel" | "name" | "layers">[] = [];
  let files: string[];
  try {
    files = (await readdir(dir, { withFileTypes: true }))
      .filter(entry => entry.isFile() && entry.name.endsWith(".json"))
      .map(entry => entry.name).sort();
  } catch (error) {
    return { consumers, complete: (error as NodeJS.ErrnoException).code === "ENOENT" };
  }

  let complete = true;
  for (const file of files) {
    try {
      const id = checkId(file.slice(0, -5));
      const { name, sharedTools = [], members } = validateGroup(await readJsonFile(join(dir, file)));
      const seatTools = members.flatMap(member => member.disabled === true ? [] : member.tools ?? []);
      consumers.push({ ref: "template:" + id, kindLabel: "项目组模板", name, layers: [toolLayer(name, [...sharedTools, ...seatTools])] });
    } catch {
      complete = false;
    }
  }
  return { consumers, complete };
}

function countTools(tools: ResolveResult["tools"]) {
  const skillCount = tools.filter(tool => tool.kind === "skill").length;
  return { skillCount, mcpCount: tools.length - skillCount, toolCount: tools.length };
}

export function usesTool(
  layers: readonly ResolveLayer[], target: ToolRef, combinations: ReadonlyMap<string, readonly Selection[]>,
): boolean {
  const visited = new Set<string>();
  function includes(ref: ToolRef): boolean {
    if (ref.collection === target.collection && ref.id === target.id) return true;
    if (ref.collection !== COLLECTIONS.COMBINATIONS || visited.has(ref.id)) return false;
    visited.add(ref.id);
    return combinations.get(ref.id)?.some(child => includes(toolRef(child))) ?? false;
  }
  return layers.some(layer => layer.refs.some(includes));
}

function encodeRoute(ref: string): string {
  return Buffer.from(JSON.stringify([LOCAL_PROVIDER, ref]), "utf8").toString("base64url");
}

function decodeRoute(routeId: string): { pluginId: string; ref: string } {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(routeId, "base64url").toString("utf8"));
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "string" &&
      parsed[0] &&
      parsed[1]
    ) {
      return { pluginId: parsed[0], ref: parsed[1] };
    }
  } catch {
    // fall through
  }
  throw invalidArgument("Invalid consumer route identifier.", { reason: "CONSUMER_ROUTE_INVALID" });
}

export class ConsumersDirectory {
  constructor(
    private readonly home: string,
    private readonly resolve: (layers: ResolveLayer[], resources?: readonly Resource[]) => Promise<ResolveResult>,
  ) {}

  private async localConsumers() {
    const [{ resources, errors }, secretaries] = await Promise.all([
      readCatalog(this.home, ["identity", "workspace"]),
      readSecretaries(this.home).catch(() => undefined),
    ]);
    const identities = new Map<string, Identity>();
    const consumers: LocalConsumer[] = [];
    let complete = errors.length === 0 && secretaries !== undefined;
    const add = (ref: string, kindLabel: string, name: string, layers: ResolveLayer[], location: ConsumerLocation) => {
      consumers.push({ routeId: encodeRoute(ref), ref, kindLabel, name, layers, ...location });
    };
    for (const resource of resources) {
      if (resource.kind !== "identity") continue;
      identities.set(resource.id, resource);
      add("identity:" + resource.id, "身份", resource.name, [toolLayer("身份：" + resource.name, resource.tools)],
        { targetType: "identity", identityId: resource.id });
    }
    for (const secretary of secretaries ?? []) {
      if (!secretary.enabled) continue;
      const { id, identity: identityId, harness } = secretary;
      const identity = identityId ? identities.get(identityId) : undefined;
      const name = resolveIdentityNameTemplate(secretary.name?.trim() || "秘书", identity?.name, [identityId, harness, id]);
      const layers = identity?.tools.length ? [toolLayer("身份：" + identity.name, identity.tools)] : [];
      add("secretary:" + id, "秘书", name, layers, { targetType: "secretary", secretaryId: id, identityId });
    }
    for (const workspace of resources) {
      if (workspace.kind !== "workspace") continue;
      try {
        const declared = await readWorkspaceFile(workspace.rootPath);
        if (!declared || declared.id !== workspace.id) {
          complete = false;
          continue;
        }
        const group = await readGroup(workspace.rootPath);
        if (!group) continue;
        const archived = resolveWorkspaceArchived(declared, typeof group.lifecycle === "string" ? group.lifecycle : undefined);
        const location = { groupId: workspace.id, groupName: group.name, ...(archived && { archived: true }) };
        for (const member of group.members.filter(member => member.disabled !== true)) {
          const name = member.overrideName?.trim() || member.name;
          const identity = member.identity ? identities.get(member.identity) : undefined;
          const layers: ResolveLayer[] = [];
          if (identity?.tools.length) layers.push(toolLayer("身份：" + identity.name, identity.tools));
          if (group.sharedTools?.length) layers.push(toolLayer("项目组共享：" + group.name, group.sharedTools));
          if (member.tools?.length) layers.push(toolLayer("席位专属：" + name, member.tools));
          add(`member:${workspace.id}:${member.id}`, "项目组席位", `${group.name} · ${name}`, layers, {
            ...location, targetType: "group-member", memberId: member.id,
            ...(member.identity && { identityId: member.identity }),
          });
        }
      } catch {
        complete = false;
      }
    }
    return { consumers, complete };
  }

  async findUsers(ref: ToolRef): Promise<ConsumerFindResult> {
    const { users, complete } = await this.toolUsage(ref);
    return { users, complete };
  }

  async toolUsage(ref: ToolRef) {
    const [{ complete, consumers }, { resources, errors }, templates] = await Promise.all([
      this.localConsumers(), readCatalog(this.home, ["combination"]), readTemplateConsumers(this.home),
    ]);
    const combinations = new Map(resources.flatMap(resource => resource.kind === "combination" ? [[resource.id, resource.items] as const] : []));
    const users = [...consumers, ...templates.consumers].filter(consumer => usesTool(consumer.layers, ref, combinations))
      .map(({ kindLabel: label, name, ref }) => ({ label, name, ref }));
    const parents = resources.flatMap(item => item.kind === "combination" &&
      item.items.some(child => child.id === ref.id && collections[child.kind] === ref.collection)
      ? [{ id: item.id, name: item.name }] : []);
    return { complete: complete && !errors.length && templates.complete, users, combinations: parents };
  }

  async listTargets(): Promise<ConsumerTargetsResult> {
    const { complete, consumers } = await this.localConsumers();
    const mounted = (layers: ResolveLayer[]) => layers.some(layer => layer.refs.length > 0);
    const catalog = consumers.some(({ layers }) => mounted(layers)) ? await readCatalog(this.home, ["skill", "mcp", "combination"]) : undefined;
    const targets = await Promise.all(consumers.map(async ({ layers, ...target }) => {
      if (!mounted(layers)) return { ...target, ...countTools([]), issueCount: 0 };
      const { tools, issues } = await this.resolve(layers, catalog?.resources);
      return {
        ...target, ...countTools(tools), issueCount: issues.length,
        ...(issues.some(issue => issue.severity === "error") && { hasError: true }),
        layerLabels: layers.map(layer => layer.label),
      };
    }));
    return { complete: complete && !catalog?.errors.length, targets };
  }

  async readLayers(routeId: string): Promise<ConsumerLayersResult> {
    const { pluginId, ref } = decodeRoute(routeId);
    if (pluginId !== LOCAL_PROVIDER) throw notFound("Consumer not found.");
    const { consumers } = await this.localConsumers();
    const consumer = consumers.find(target => target.ref === ref);
    if (!consumer) throw notFound("Consumer not found.");
    const { name, layers, targetType, identityId, groupId, memberId, secretaryId } = consumer;
    const resolved = await this.resolve(layers);
    return { name, layers, targetType, identityId, groupId, memberId, ...(secretaryId && { secretaryId }),
      ...countTools(resolved.tools), issues: [], resolved };
  }
}
