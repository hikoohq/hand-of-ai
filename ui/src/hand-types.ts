import {
  OFFICIAL_MARKET_CATEGORIES,
  type BuiltinMcpListResult,
  type BuiltinMcpServerInfo,
  type BuiltinMcpToolInfo,
  type MarketProvenance,
} from "@hikoo-core/ai-law-contracts";
import { extractMarketCategories, formatMarketSourceLabel, formatVortexError } from "@hikoo-core/ai-weaver-ui/react";
import type {
  CatalogErrorEntry,
  CatalogItem,
  CombinationItem,
  CombinationRecord,
  ConsumerFindResult,
  ConsumerLayersResult,
  ConsumerTargetEntry,
  HarnessAssetSource,
  HarnessSummary,
  ListResult,
  McpBindingRow,
  McpCheckResult,
  McpDetail,
  McpPreviewResult,
  McpSecretReadResult,
  ResourceKind,
  ResourceSelection,
  SkillDetail,
  TagRecord,
} from "../../src/contract.js";
import { t } from "./i18n.js";

export { OFFICIAL_MARKET_CATEGORIES };
export type {
  BuiltinMcpListResult,
  BuiltinMcpServerInfo,
  BuiltinMcpToolInfo,
  CatalogErrorEntry,
  CatalogItem,
  CombinationItem,
  CombinationRecord,
  ConsumerFindResult as ConsumerUsage,
  ConsumerLayersResult as ConsumerLayers,
  ConsumerTargetEntry as ConsumerTarget,
  HarnessAssetSource as HarnessAssetSourceInfo,
  HarnessSummary,
  ListResult,
  MarketProvenance,
  McpBindingRow,
  McpCheckResult,
  McpDetail,
  McpPreviewResult,
  McpSecretReadResult,
  ResourceKind,
  ResourceSelection,
  SkillDetail,
  TagRecord as TagItem,
};

export interface ConfirmRequest {
  title: string;
  text: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
}

export function errorText(err: unknown): string {
  const details = (err as { details?: Record<string, unknown> } | null | undefined)?.details;
  const detailCode = typeof details?.code === "string" ? details.code : "";
  if (detailCode === "HARNESS_ASSET_READONLY") return t("hand.err.harnessReadonly", "Harness 原生资源为只读，请在来源引擎中编辑，无法直接修改或发布。");
  if (detailCode === "UPSTREAM_CHANGED") return t("hand.err.upstreamChanged", "上游已在预览后更新，请重新打开对比后再确认。");
  if (detailCode === "BINARY_CONFLICT") {
    const name = typeof details?.name === "string" && details.name.trim() ? details.name.trim() : "";
    return name
      ? `Skill 没能更新，因为新版和本机目录里都有名为「${name}」的文件且格式不同。请先将本机的这个文件改名或移出 Skill 目录，再重新更新。`
      : t("hand.err.binaryConflict", "Skill 没能更新，因为新版和本机目录里有同名文件且格式不同。请先将本机的冲突文件改名或移出 Skill 目录，再重新更新。");
  }
  if (detailCode === "INVALID_MCP_CWD") return t("hand.err.invalidMcpCwd", "工作目录必须是绝对路径（例如 /path/to/dir 或 ~/path/to/dir）。");
  return formatVortexError(err, {
    MCP_ID_EXISTS: (e) => {
      const id = typeof e?.details?.id === "string" && e.details.id.trim() ? e.details.id.trim() : "";
      return id
        ? `MCP 没能保存，ID「${id}」已经被占用了。请换一个 ID，或回到列表编辑原有的这一项。`
        : "MCP 没能保存，该 ID 已经被占用了。请换一个 ID，或回到列表编辑原有的这一项。";
    },
    COMBINATION_CONFLICT: "组合没能保存，因为它在别处刚被修改过。请刷新并核对最新内容后再保存。",
    UNRECOGNIZED_MCP_CREDENTIAL_KEY: "密钥名称未在当前 MCP 配置中声明，请核对名称拼写后再保存。",
    SKILL_SYMLINK_ESCAPE: (e) => {
      const name = typeof e?.details?.name === "string" && e.details.name.trim() ? e.details.name.trim() : "";
      return name
        ? `Skill 导入失败，文件「${name}」链接到了 Skill 目录之外。请移除该快捷方式/软链接，或把真实文件放进目录后重试。`
        : "Skill 导入失败，目录中存在指向外部的快捷方式/软链接。请移除该软链接，或把真实文件放进目录后重试。";
    },
  });
}

export function credentialKeys(raw: string): string[] {
  const keys = raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (keys.some((k) => /[=/\s]/.test(k))) {
    throw new Error(t("hand.err.badSecretKey", "每行只填一个密钥键名（如 GITHUB_TOKEN），密钥值请在下方或详情页就地录入。"));
  }
  return [...new Set(keys)];
}

export function fieldOf(item: CatalogItem, id: string): string {
  return item.fields?.find((f) => f.id === id)?.value ?? "";
}

export function badgeClassForKind(kind: ResourceKind): string {
  if (kind === "skill") return "hand-badge hand-badge--skill";
  if (kind === "mcp") return "hand-badge hand-badge--mcp";
  return "hand-badge hand-badge--combo";
}

export function readItemMarketCategories(item?: {
  fromMarket?: boolean;
  marketCategories?: string[];
}): string[] {
  return [...new Set(extractMarketCategories(item))].slice(0, 16);
}

export function marketSourceLabel(provenance?: MarketProvenance): string {
  return formatMarketSourceLabel(provenance);
}

export function resourceKindLabel(kind: ResourceKind): string {
  if (kind === "skill") return t("hand.kind.skill", "Skill");
  if (kind === "mcp") return t("hand.kind.mcp", "MCP");
  return t("hand.kind.combination", "工具组合");
}

export function consumerKindLabel(ref: string | undefined, fallback: string): string {
  if (ref?.startsWith("identity:")) return t("hand.consumer.identity", "身份");
  if (ref?.startsWith("member:")) return t("hand.consumer.member", "项目组席位");
  return fallback;
}

export function readItemUserTags(item?: { userTags?: string[]; tags?: Array<string | TagRecord> }): string[] {
  if (!item) return [];
  if (Array.isArray(item.userTags)) {
    return [...new Set(item.userTags.map((t) => t.trim()).filter(Boolean))];
  }
  const raw = item.tags ?? [];
  return [
    ...new Set(
      raw
        .map((t) => (typeof t === "string" ? t : (t.name ?? t.id)))
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ];
}

export function collectAllTags(
  skills: CatalogItem[],
  mcp: CatalogItem[],
  combinations: CombinationRecord[],
): string[] {
  const set = new Set<string>();
  for (const s of skills) for (const tag of readItemUserTags(s)) set.add(tag);
  for (const m of mcp) for (const tag of readItemUserTags(m)) set.add(tag);
  for (const c of combinations) for (const tag of readItemUserTags(c)) set.add(tag);
  return Array.from(set).sort();
}
