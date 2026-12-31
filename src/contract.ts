import {
  PLUGIN_MANIFEST_VERSION,
  PLUGIN_PROTOCOL_MAJOR,
  type PluginManifest,
} from "@hikoo-core/ai-law-contracts";
import type { HarnessAssetSource, Issue } from "@hikoo-core/ai-scroll-spec";

export type { HarnessAssetSource };

export const PLUGIN_ID = "hikoo.hand-of-ai" as const;
export const PLUGIN_NAME = "工具 · Tools" as const;
export const PLUGIN_VERSION = "0.1.12" as const;

export const TOOLING_CAPABILITY = "tooling" as const;
export const TOOLING_CAPABILITY_VERSION = 2 as const;

export const COLLECTIONS = Object.freeze({
  SKILLS: "tool-manager.skills",
  MCP: "tool-manager.mcp",
  COMBINATIONS: "tool-manager.combinations",
  TOOLS: "tool-manager.tools",
} as const);

export type CollectionName = (typeof COLLECTIONS)[keyof typeof COLLECTIONS];
export type LeafCollection = typeof COLLECTIONS.SKILLS | typeof COLLECTIONS.MCP;
export type ToolRefCollection = LeafCollection | typeof COLLECTIONS.COMBINATIONS;

export const PLUGIN_MANIFEST: PluginManifest = {
  manifestVersion: PLUGIN_MANIFEST_VERSION,
  protocolMajor: PLUGIN_PROTOCOL_MAJOR,
  id: PLUGIN_ID,
  name: PLUGIN_NAME,
  version: PLUGIN_VERSION,
  description: "Manage open Skills, MCP servers and combinations.",
  kind: "composite",
  privileges: ["tooling", "harness", "avatar"],
  capabilities: [
    {
      name: TOOLING_CAPABILITY,
      version: TOOLING_CAPABILITY_VERSION,
    },
  ],
  entry: {
    module: "./dist/index.js",
  },
  ui: {
    entry: "ui/index.html",
    title: PLUGIN_NAME,
    modes: ["embedded", "standalone"],
  },
};

export interface TagRecord {
  id: string;
  name: string;
}

export interface GroupRecord {
  id: string;
  name: string;
}

export interface RecordRef {
  collection: string;
  id: string;
  title: string;
}

export type ScalarValue = string | number | boolean | null;

export interface DisplayField {
  id: string;
  label?: string;
  value: ScalarValue | ScalarValue[] | RecordRef | RecordRef[];
}

export interface DisplayItem {
  id: string;
  title: string;
  group: GroupRecord | null;
  marketCategories?: string[];
  fromMarket?: boolean;
  harnessSource?: HarnessAssetSource;
  tags: TagRecord[];
  userTags: string[];
  fields: DisplayField[];
  removed?: boolean;
}

export interface ListResult {
  collection: string;
  items: CatalogItem[];
  availableTags: TagRecord[];
  availableUserTags: string[];
  nextCursor: string | null;
  snapshotToken?: string;
  errors?: CatalogErrorEntry[];
}

export interface DetailSection {
  id: string;
  title: string;
  fields: DisplayField[];
}

export interface ToolRef {
  collection: ToolRefCollection;
  id: string;
  version?: string;
}

export interface ResolveLayer {
  label: string;
  refs: ToolRef[];
}

export interface ResolveResult {
  tools: {kind:"skill"|"mcp";id:string;name:string;targetKey:string;digest:string;layers:string[]}[];
  conflicts:{targetKey:string;sources:string[]}[];
  issues: Issue[];
}
export interface ConsumerTargetItem {
  ref: string;
  kindLabel: string;
  name: string;
}

interface ConsumerMountTarget {
  targetType: "identity" | "group-member" | "secretary";
  identityId?: string;
  groupId?: string;
  memberId?: string;
  secretaryId?: string;
  skillCount: number;
  mcpCount: number;
  toolCount: number;
}

export interface ConsumerUserItem {
  label: string;
  name: string;
  ref?: string;
}

export interface ConsumerFindResult {
  complete: boolean;
  users: ConsumerUserItem[];
}

export interface ConsumerTargetEntry extends ConsumerTargetItem, ConsumerMountTarget {
  routeId: string;
  issueCount: number;
  hasError?: boolean;
  layerLabels?: string[];
  groupName?: string;
  archived?: boolean;
}

export interface ConsumerTargetsResult {
  complete: boolean;
  targets: ConsumerTargetEntry[];
}

export interface ConsumerLayersResult extends ConsumerMountTarget {
  name: string;
  layers: ResolveLayer[];
  issues: Array<{ code: string; message?: string; severity?: "error" | "warning"; details?: Record<string, unknown> }>;
  resolved: ResolveResult;
}

export type ResourceKind = "skill" | "mcp" | "combination";
export type ResourceSelection = { kind: ResourceKind; id: string };

export interface CatalogItem {
  id: string;
  title: string;
  marketCategories?: string[];
  tags: TagRecord[];
  userTags?: string[];
  fromMarket?: boolean;
  harnessSource?: HarnessAssetSource;
  fields: { id: string; value: string }[];
}

export interface CombinationItem {
  collection: string;
  id: string;
  version?: string;
}

export interface CombinationRecord {
  id: string;
  name: string;
  description?: string;
  marketCategories?: string[];
  tags: string[];
  userTags?: string[];
  fromMarket?: boolean;
  revision: string;
  items: CombinationItem[];
}

export interface SkillDetail {
  id: string;
  name: string;
  targetId: string;
  digest: string;
  marketCategories?: string[];
  userTags?: string[];
  fromMarket?: boolean;
  harnessSource?: HarnessAssetSource;
  entryFile: string;
  content: string;
  contentRevision: string;
  warnings?: string[];
}

export interface McpBindingRow {
  key: string;
  secret?: boolean;
  configured?: boolean;
  hint: string;
  publicValue?: string;
}

export interface McpDetail {
  id: string;
  name: string;
  targetId: string;
  digest: string;
  marketCategories?: string[];
  userTags?: string[];
  fromMarket?: boolean;
  harnessSource?: HarnessAssetSource;
  transport: "stdio" | "http" | "sse";
  command?: string;
  args?: string[];
  cwd?: string;
  url?: string;
  env: McpBindingRow[];
  headers: McpBindingRow[];
}

export interface McpSecretReadResult {
  mcpId: string;
  key: string;
  configured: boolean;
  value: string | null;
}

export interface HarnessSummary {
  id: string;
  name: string;
  label?: string;
  targetId: string;
  entryPath: string;
  available: boolean;
  granted: boolean;
}

export interface McpPreviewResult {
  digest: string;
  key: string;
  granted: boolean;
  target: {
    command?: string;
    cwd?: string;
    entryPath: string;
    resolvedEntry: string;
    targetId: string;
    provider: string;
    config:
      | { type: "stdio"; command: string; args?: string[]; cwd?: string; env?: Record<string, string | { $secret: string }> }
      | { type: "http" | "sse"; url: string; headers?: Record<string, string | { $secret: string }> };
  };
}

export interface McpCheckResult {
  status: string;
  tools?: unknown[];
  diagnostic?: string;
}

export interface CatalogErrorEntry {
  kind: string;
  file: string;
  message: string;
}
