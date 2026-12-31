import { stat } from "node:fs/promises";
import { DETAIL_CODES, failedPrecondition, invalidArgument, isVortexError, MARKET_CAPABILITY, registerErrorRefs, type BuiltinMcpListResult, type PluginModule,
  type RpcCallContext, type RpcHandler } from "@hikoo-core/ai-law-contracts";
import { resolveHikooHome } from "@hikoo-core/ai-scroll-spec";
import { nonEmptyStringSchema, hikooIdSchema, z } from "@hikoo-core/ai-tide-core";
import { definePlugin, rpcMethod } from "@hikoo-core/ai-tide-core/plugin";
import { COLLECTIONS, PLUGIN_MANIFEST, type ResolveLayer, type ToolRef } from "./contract.js";
import { PLUGIN_ERROR_REGISTRY } from "./error-registry.js";
import { ConsumersDirectory } from "./consumers.js";
import { OpenLibrary } from "./library.js";

registerErrorRefs(PLUGIN_ERROR_REGISTRY);

const leafCollectionSchema = z.enum([COLLECTIONS.SKILLS, COLLECTIONS.MCP]);
const resourceCollectionSchema = z.enum([COLLECTIONS.SKILLS, COLLECTIONS.MCP, COLLECTIONS.COMBINATIONS]);
const listCollectionSchema = z.enum([COLLECTIONS.SKILLS, COLLECTIONS.MCP, COLLECTIONS.COMBINATIONS, COLLECTIONS.TOOLS]);

const toolRefSchema = z.object({
  collection: resourceCollectionSchema,
  id: hikooIdSchema,
  version: z.string().optional(),
});

const listItemsSchema = z.object({
  collection: listCollectionSchema,
  tagIds: z.array(nonEmptyStringSchema).optional(),
  cursor: z.union([z.string(), z.number()]).nullish(),
  limit: z.union([z.string(), z.number()]).optional(),
  snapshotToken: z.string().optional(),
});

const getItemSchema = z.object({
  collection: leafCollectionSchema,
  id: hikooIdSchema,
});

const listCombosSchema = z.object({
  tagIds: z.array(nonEmptyStringSchema).optional(),
});

const idVersionSchema = z.object({
  id: hikooIdSchema,
  version: z.string().optional(),
});

const idOnlySchema = z.object({ id: hikooIdSchema });
const coreOnlyAccess = (caller?: RpcCallContext) => caller?.callerKind === "plugin" && caller.callerId === "vortex.core";
const marketExportAccess = { kind: "plugin", allowPrivileges: ["market", "evaluation"] } as const;
const marketWriteAccess = { kind: "plugin", allowPrivileges: ["market"] } as const;
const marketId = z.strictObject({ id: hikooIdSchema });
const marketIds = z.strictObject({ ids: z.array(hikooIdSchema).max(500) });
const confirmedCombinationIds = z.array(hikooIdSchema).optional();
const marketRevision = marketId.extend({ expectedRevision: z.string().regex(/^[0-9a-f]{64}$/).nullable(), confirmedCombinationIds });
const marketSkillApply = marketRevision.extend({
  document: z.strictObject({ files: z.record(z.string(), z.strictObject({
    contentBase64: z.string(), mode: z.enum(["100644", "100755"]),
  })) }),
  metadata: z.strictObject({ name: z.string().optional(), description: z.string().optional(), targetId: hikooIdSchema.optional() }).optional(),
});
const marketMcpApply = marketRevision.extend({
  document: z.record(z.string(), z.unknown()), workspace: nonEmptyStringSchema.optional(),
});
const mcpSecretSchema = idOnlySchema.extend({ key: nonEmptyStringSchema });
const mcpHarnessSchema = idOnlySchema.extend({ harnessId: hikooIdSchema });

const resolveSchema = z.object({
  layers: z.array(
    z.object({
      label: z.string(),
      refs: z.array(toolRefSchema),
    }),
  ),
});

const userTags = z.array(nonEmptyStringSchema).max(32);
const userTagsSchema = userTags.optional();
const tagsOnlySaveSchema = z.strictObject({ id: hikooIdSchema, userTags });

const skillSaveSchema = z.object({
  id: hikooIdSchema.optional(),
  source: z.enum(["directory", "content"]).optional(),
  path: nonEmptyStringSchema.optional(),
  name: z.string().optional(),
  targetId: hikooIdSchema.optional(),
  userTags: userTagsSchema,
  description: z.string().optional(),
  content: z.string().optional(),
  files: z.record(z.string(), z.string()).optional(),
  confirmedCombinationIds,
});

const mcpSaveSchema = z.object({
  id: hikooIdSchema.optional(),
  name: nonEmptyStringSchema,
  description: z.string().optional(),
  targetId: hikooIdSchema.optional(),
  userTags: userTagsSchema,
  transport: z.enum(["stdio", "http", "sse"]),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  cwd: z.string().optional(),
  url: z.string().optional(),
  env: z.array(z.string()).optional(),
  headers: z.array(z.string()).optional(),
  secretValues: z.record(nonEmptyStringSchema, nonEmptyStringSchema).optional(),
  clearSecretKeys: z.array(nonEmptyStringSchema).optional(),
});

const comboSaveSchema = z.object({
  id: hikooIdSchema.optional(),
  expectedRevision: z.string().optional(),
  name: nonEmptyStringSchema,
  userTags: userTagsSchema,
  description: z.string().optional(),
  items: z.array(toolRefSchema),
});

const inlineToolGetSchema = idOnlySchema.extend({ kind: z.enum(["skill", "mcp", "combination"]) }).strict();
const inlineToolSaveSchema = z.discriminatedUnion("kind", [
  skillSaveSchema.pick({ name: true, description: true, userTags: true }).extend({
    kind: z.literal("skill"), id: hikooIdSchema, content: nonEmptyStringSchema.optional(),
    expectedContentRevision: nonEmptyStringSchema.optional(),
  }).strict(),
  mcpSaveSchema.omit({ targetId: true }).extend({ kind: z.literal("mcp"), id: hikooIdSchema }).strict(),
  comboSaveSchema.extend({
    kind: z.literal("combination"), id: hikooIdSchema, expectedRevision: nonEmptyStringSchema,
    items: z.array(idVersionSchema.extend({ kind: z.enum(["skill", "mcp"]) }).strict()),
  }).strict(),
]).or(mcpSaveSchema.pick({ name: true, description: true, userTags: true }).extend({
  kind: z.literal("mcp"), id: hikooIdSchema, metadataOnly: z.literal(true),
}).strict());

const tagsSaveSchema = z.object({
  collection: resourceCollectionSchema,
  id: hikooIdSchema,
  tags: z.array(nonEmptyStringSchema),
});

export function createHandOfAiPlugin(): PluginModule {
  return definePlugin(PLUGIN_MANIFEST, (context, kit) => {
    const lib = new OpenLibrary(resolveHikooHome(context.homeDir), context.host, context.logger);
    if (typeof context.host.onEvent === "function") {
      kit.events.onTopic("opendata.changed", payload => {
        const { kind } = (payload ?? {}) as { kind?: string };
        if (!kind || ["skill", "mcp", "combination", "user-tags"].includes(kind)) lib.invalidateCatalog();
      });
    }
    const consumers = new ConsumersDirectory(lib.home, (layers, resources) => lib.resolve(layers, resources));
    const uninstallTool = (kind: "skill" | "mcp", id: string) => lib.updateCatalog(async () => {
      if ((await lib.marketExists(kind, [id])).exists[id]) {
        const usage = await consumers.toolUsage({ collection: kind === "skill" ? COLLECTIONS.SKILLS : COLLECTIONS.MCP, id });
        if (usage.users.length || usage.combinations.length)
          throw failedPrecondition("该工具仍在使用中，请先解除引用。", { code: "TOOL_IN_USE", kind, id, ...usage });
      }
      return lib.remove(kind, id, { archiveSkill: kind === "skill" });
    });
    const callCore = <T = unknown>(method: string, params: Record<string, unknown>) =>
      context.host.callCapability<T>("hikoo.core", method, params, { pluginId: "vortex.core" });

    const instance = {
      methods: kit.rpc({
        "tooling.items.list": rpcMethod({
          access: "public",
          input: listItemsSchema,
          handler: (p) => lib.list(p),
        }),
        "tooling.items.get": rpcMethod({
          access: "public",
          input: getItemSchema,
          handler: (p) => lib.detail(p),
        }),
        "tooling.combinations.list": rpcMethod({
          access: "public",
          input: listCombosSchema,
          handler: (p) => lib.listCombinations(p),
        }),
        "tooling.combinations.get": rpcMethod({
          access: "public",
          input: idVersionSchema,
          handler: (p) => lib.getCombination(p),
        }),
        "tooling.resolve": rpcMethod({
          access: "public",
          input: resolveSchema,
          handler: (p) => lib.resolve(p.layers as ResolveLayer[]),
        }),
        "core.tool.get": rpcMethod({
          access: coreOnlyAccess,
          serialize: true,
          input: inlineToolGetSchema,
          handler: (p) => lib.getInlineTool(p),
        }),
        "core.tool.save": rpcMethod({
          access: coreOnlyAccess,
          serialize: true,
          input: inlineToolSaveSchema,
          handler: (p) => lib.updateCatalog(() => lib.saveInlineTool(p)),
        }),
        "tooling.consumers.targets": rpcMethod({
          access: "public",
          handler: () => consumers.listTargets(),
        }),
        "tooling.consumers.layers": rpcMethod({
          access: "public",
          input: z.object({ routeId: nonEmptyStringSchema }),
          handler: (p) => consumers.readLayers(p.routeId),
        }),
        "tooling.consumers.find": rpcMethod({
          access: "public",
          input: z.object({ ref: toolRefSchema }),
          handler: (p) => consumers.findUsers(p.ref as ToolRef),
        }),
        "ui.skills.inspect": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: z.object({ path: nonEmptyStringSchema }),
          handler: (p) => lib.inspect(p.path),
        }),
        "ui.skills.get": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: idVersionSchema,
          handler: (p) => lib.getSkill(p),
        }),
        "ui.skills.save": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: skillSaveSchema.extend({ create: z.boolean().optional(), expectedContentRevision: nonEmptyStringSchema.optional() }).strict(),
          handler: ({ id, userTags, create = id === undefined, expectedContentRevision, ...fields }) => {
            if (!create && id === undefined) throw invalidArgument("Skill ID is required when updating.");
            if (!create && id !== undefined && userTags !== undefined && Object.values(fields).every(value => value === undefined)) {
              return lib.updateCatalog(() => lib.saveUserTags({ collection: COLLECTIONS.SKILLS, id, tags: userTags }));
            }
            return lib.updateCatalog(() => lib.saveSkill({ ...fields, id, userTags, expectedContentRevision }, !create));
          },
        }),
        "ui.skills.import": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: skillSaveSchema,
          handler: (p) => lib.updateCatalog(() => lib.saveSkill(p)),
        }),
        "ui.skills.update": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: skillSaveSchema.extend({ id: hikooIdSchema, expectedContentRevision: nonEmptyStringSchema.optional() }),
          handler: (p) => lib.updateCatalog(() => lib.saveSkill(p, true)),
        }),
        "ui.skills.delete": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: idOnlySchema,
          handler: (p) => lib.updateCatalog(() => lib.remove("skill", p.id)),
        }),
        "ui.mcp.get": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: idOnlySchema,
          handler: (p) => lib.getMcp(p),
        }),
        "ui.mcp.builtin.list": rpcMethod({
          access: "ownUi",
          handler: () => callCore<BuiltinMcpListResult>("hostMcp.builtin.list", {}).catch(() => ({ items: [] })),
        }),
        "ui.mcp.save": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: z.union([tagsOnlySaveSchema, z.object({ id: hikooIdSchema, document: z.unknown(), confirmedCombinationIds }),
            mcpSaveSchema.extend({ confirmedCombinationIds })]),
          handler: (p) => {
            if ("document" in p) return lib.updateCatalog(() => lib.importMcp(p.id, p.document, p.confirmedCombinationIds));
            if ("transport" in p) return lib.updateCatalog(() => lib.saveMcp(p));
            return lib.updateCatalog(() => lib.saveUserTags({ collection: COLLECTIONS.MCP, id: p.id, tags: p.userTags }));
          },
        }),
        "ui.mcp.delete": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: idOnlySchema,
          handler: (p) => lib.updateCatalog(() => lib.remove("mcp", p.id)),
        }),
        "ui.mcp.secrets.read": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: mcpSecretSchema,
          handler: async (p) => {
            const address = { mcpId: p.id, key: p.key };
            try {
              const { value } = await callCore<{ value: string }>("mcp.secrets.read", address);
              return { ...address, configured: true, value };
            } catch (error) {
              if (!isVortexError(error) || error.code !== "FAILED_PRECONDITION") throw error;
              return { ...address, configured: false, value: null };
            }
          },
        }),
        "ui.mcp.harnesses": rpcMethod({
          access: "ownUi",
          handler: () => callCore("harnesses.list", {}),
        }),
        "ui.mcp.preview": rpcMethod({
          access: "ownUi",
          input: mcpHarnessSchema,
          handler: async (p) => {
            try {
              return await callCore("mcp.preview", { mcpId: p.id, harnessId: p.harnessId });
            } catch (error) {
              const failure = error as (NodeJS.ErrnoException & { details?: { code?: unknown; sysCode?: unknown } }) | undefined;
              if (typeof failure?.message !== "string" || failure.details?.code !== undefined) throw error;
              const { message, syscall, code, details } = failure;
              const enoent = code === "ENOENT" || details?.sysCode === "ENOENT" || /\bENOENT\b/i.test(message);
              if (!enoent && !/^MCP executable not found\.?$/i.test(message)) throw error;
              if (syscall === "chdir" || /(?:^|[:,]\s*)(?:MCP )?(?:chdir|cwd|working directory)\b/i.test(message)) throw error;
              const config = (await lib.readMcp(p.id).catch(() => undefined))?.config;
              if (config?.type !== "stdio") throw error;
              // A failed spawn reports ENOENT for a missing cwd as well as for a missing executable.
              if (enoent && config.cwd && !(await stat(config.cwd).catch(() => undefined))?.isDirectory()) throw error;
              throw failedPrecondition(message, {
                code: /\s/.test(config.command.trim()) ? DETAIL_CODES.MCP_PREVIEW_INVALID_COMMAND : DETAIL_CODES.MCP_COMMAND_NOT_FOUND,
                command: config.command,
              });
            }
          },
        }),
        "ui.mcp.confirm": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: mcpHarnessSchema.extend({
            digest: nonEmptyStringSchema,
            values: z.record(z.string(), z.string()).optional(),
          }),
          handler: (p) => callCore("mcp.confirm", {
            mcpId: p.id, harnessId: p.harnessId, digest: p.digest, ...(p.values ? { values: p.values } : {}),
          }),
        }),
        "ui.mcp.check": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: mcpHarnessSchema,
          handler: (p) => callCore("mcp.check", { mcpId: p.id, harnessId: p.harnessId }),
        }),
        "ui.combinations.save": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: comboSaveSchema,
          handler: (p) => lib.updateCatalog(() => lib.saveCombination(p)),
        }),
        "ui.combinations.delete": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: idOnlySchema,
          handler: (p) => lib.updateCatalog(() => lib.remove("combination", p.id)),
        }),
        "ui.tags.save": rpcMethod({
          access: "ownUi",
          serialize: true,
          input: tagsSaveSchema,
          handler: (p) => lib.updateCatalog(() => lib.saveUserTags(p)),
        }),
        "market.skills.exists": rpcMethod({
          access: marketExportAccess, input: marketIds, handler: ({ ids }) => lib.marketExists("skill", ids),
        }),
        "market.skills.export": rpcMethod({
          access: marketExportAccess, serialize: true, input: marketId, handler: ({ id }) => lib.marketExportSkill(id),
        }),
        "market.skills.apply": rpcMethod({
          access: marketWriteAccess, serialize: true, input: marketSkillApply, handler: p => lib.updateCatalog(() => lib.marketApplySkill(p)),
        }),
        "market.skills.delete": rpcMethod({
          access: marketWriteAccess, serialize: true, input: marketId, handler: ({ id }) => uninstallTool("skill", id),
        }),
        "market.mcps.exists": rpcMethod({
          access: marketExportAccess, input: marketIds, handler: ({ ids }) => lib.marketExists("mcp", ids),
        }),
        "market.mcps.export": rpcMethod({
          access: marketExportAccess, input: marketId, handler: ({ id }) => lib.marketExportMcp(id),
        }),
        "market.mcps.apply": rpcMethod({
          access: marketWriteAccess, serialize: true, input: marketMcpApply, handler: p => lib.updateCatalog(() => lib.marketApplyMcp(p)),
        }),
        "market.mcp.delete": rpcMethod({
          access: marketWriteAccess, serialize: true, input: marketId, handler: ({ id }) => uninstallTool("mcp", id),
        }),
      }),
    };
    // Market may be waiting for a Tooling write while we wait for its receipt queue.
    const forgetAfterDelete = (remove: RpcHandler, type: "skill" | "mcp"): RpcHandler => async (params, caller) => {
      const removed = await remove(params, caller);
      if (removed) {
        await context.host.callCapability(MARKET_CAPABILITY, "market.adopted.forget", { type, localId: params.id }).catch(() => undefined);
      }
      return removed;
    };
    instance.methods["ui.skills.delete"] = forgetAfterDelete(instance.methods["ui.skills.delete"], "skill");
    instance.methods["ui.mcp.delete"] = forgetAfterDelete(instance.methods["ui.mcp.delete"], "mcp");
    return instance;
  });
}

export const handOfAiPlugin = createHandOfAiPlugin();
export default handOfAiPlugin;
