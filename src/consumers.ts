import { invalidArgument, notFound } from "@hikoo-core/ai-law-contracts";
import { readCatalog, readGroup, readWorkspaceFile, type Identity, type Resource, type Selection } from "@hikoo-core/ai-scroll-spec";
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
type GroupLocation = Pick<ConsumerTargetEntry, "groupId" | "groupName" | "archived">;
type LocalConsumer = Pick<ConsumerTargetEntry, "routeId" | "ref" | "kindLabel" | "name"> & GroupLocation & { layers: ResolveLayer[] };

function toolRef({ kind, id, version }: Selection): ToolRef {
  return { collection: collections[kind], id, ...(version !== undefined && { version }) };
}

function toolLayer(label: string, tools: readonly Selection[]): ResolveLayer {
  return { label, refs: tools.map(toolRef) };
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
    const { resources, errors } = await readCatalog(this.home, ["identity", "workspace"]);
    const identities = new Map<string, Identity>();
    const consumers: LocalConsumer[] = [];
    let complete = errors.length === 0;
    const add = (ref: string, kindLabel: string, name: string, layers: ResolveLayer[], location?: GroupLocation) => {
      consumers.push({ routeId: encodeRoute(ref), ref, kindLabel, name, layers, ...location });
    };
    for (const resource of resources) {
      if (resource.kind !== "identity") continue;
      identities.set(resource.id, resource);
      add("identity:" + resource.id, "身份", resource.name, [toolLayer("身份：" + resource.name, resource.tools)]);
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
        const location = { groupId: workspace.id, groupName: group.name, ...(group.lifecycle === "completed" && { archived: true }) };
        for (const member of group.members.filter(member => member.disabled !== true)) {
          const name = member.overrideName?.trim() || member.name;
          const identity = member.identity ? identities.get(member.identity) : undefined;
          const layers: ResolveLayer[] = [];
          if (identity?.tools.length) layers.push(toolLayer("身份：" + identity.name, identity.tools));
          if (group.sharedTools?.length) layers.push(toolLayer("项目组共享：" + group.name, group.sharedTools));
          if (member.tools?.length) layers.push(toolLayer("席位专属：" + name, member.tools));
          add(`member:${workspace.id}:${member.id}`, "项目组席位", `${group.name} · ${name}`, layers, location);
        }
      } catch {
        complete = false;
      }
    }
    return { consumers, complete };
  }

  async findUsers(ref: ToolRef): Promise<ConsumerFindResult> {
    const [{ complete, consumers }, { resources, errors }] = await Promise.all([
      this.localConsumers(), readCatalog(this.home, ["combination"]),
    ]);
    const combinations = new Map(resources.flatMap(resource => resource.kind === "combination" ? [[resource.id, resource.items] as const] : []));
    const users = consumers.filter(consumer => usesTool(consumer.layers, ref, combinations))
      .map(({ kindLabel: label, name, ref }) => ({ label, name, ref }));
    return { complete: complete && !errors.length, users };
  }

  async listTargets(): Promise<ConsumerTargetsResult> {
    const { complete, consumers } = await this.localConsumers();
    const mounted = (layers: ResolveLayer[]) => layers.some(layer => layer.refs.length > 0);
    const catalog = consumers.some(({ layers }) => mounted(layers)) ? await readCatalog(this.home, ["skill", "mcp", "combination"]) : undefined;
    const targets = await Promise.all(consumers.map(async ({ layers, ...target }) => {
      if (!mounted(layers)) return { ...target, toolCount: 0, issueCount: 0 };
      const { tools, issues } = await this.resolve(layers, catalog?.resources);
      return {
        ...target, toolCount: tools.length, issueCount: issues.length,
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
    const { name, layers } = consumer;
    return { name, layers, issues: [], resolved: await this.resolve(layers) };
  }
}
