import {
  OFFICIAL_MARKET_CATEGORIES,
  type BuiltinMcpListResult,
  type BuiltinMcpServerInfo,
  type BuiltinMcpToolInfo,
  type MarketProvenance,
} from "@hikoo-core/ai-law-contracts";
import {
  extractMarketCategories,
  formatMarketSourceLabel,
  formatVortexError,
  type VortexErrorOverrides,
} from "@hikoo-core/ai-weaver-ui/react";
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

export function handErrorOverrides(): VortexErrorOverrides {
  return {
    HARNESS_ASSET_READONLY: () =>
      t("hand.err.harnessReadonly", "Harness 原生资源为只读，请在来源引擎中编辑，无法直接修改或发布。"),
    UPSTREAM_CHANGED: () =>
      t("hand.err.upstreamChanged", "上游已在预览后更新，请重新打开对比后再确认。"),
    INVALID_MCP_CWD: () =>
      t("hand.err.invalidMcpCwd", "工作目录必须是绝对路径（例如 /path/to/dir 或 ~/path/to/dir）。"),
    MCP_ID_EXISTS: (e) => {
      const id = typeof e?.details?.id === "string" ? e.details.id.trim() : "";
      return id
        ? t("hand.err.mcpIdExistsNamed", "MCP 没能保存，ID「{id}」已经被占用了。请换一个 ID，或回到列表编辑原有的这一项。", { id })
        : t("hand.err.mcpIdExists", "MCP 没能保存，该 ID 已经被占用了。请换一个 ID，或回到列表编辑原有的这一项。");
    },
    COMBINATION_CONFLICT: () =>
      t("hand.err.combinationConflict", "组合没能保存，因为它在别处刚被修改过。请刷新并核对最新内容后再保存。"),
    TOOL_CONFLICT: (e) => {
      const rawTarget = typeof e?.details?.target === "string" ? e.details.target.trim() : "";
      const target = rawTarget.startsWith("skill:")
        ? t("hand.err.skillTarget", "Skill「{id}」", { id: rawTarget.slice("skill:".length) })
        : rawTarget.startsWith("mcp:")
          ? t("hand.err.mcpTarget", "MCP「{id}」", { id: rawTarget.slice("mcp:".length) })
          : rawTarget;
      const rawSources = e?.details?.sources;
      const sources = Array.isArray(rawSources)
        ? rawSources.filter((s): s is string => typeof s === "string" && s.trim().length > 0).map((s) => s.trim())
        : typeof rawSources === "string" && rawSources.trim()
          ? rawSources.split(/[,，、]+/).map((s) => s.trim()).filter(Boolean)
          : [];
      if (target && sources.length > 0) {
        return t(
          "hand.err.toolConflictNamed",
          "组合没能保存：{sources} 共用同一工具标识 {target} 且内容不同。请取消勾选其中一项或修改目标标识后再保存。",
          { target, sources: sources.join(t("hand.err.listSep", "、")) },
        );
      }
      if (target) {
        return t(
          "hand.err.toolConflictTarget",
          "组合没能保存：工具标识 {target} 存在多个内容不同的冲突项。请取消勾选其中一项或修改目标标识后再保存。",
          { target },
        );
      }
      return t(
        "hand.err.toolConflict",
        "组合没能保存：所选工具中存在共用同一工具标识且内容不同的冲突项。请取消勾选其中一项或修改目标标识后再保存。",
      );
    },
    SKILL_CONTENT_CONFLICT: () =>
      t("hand.err.skillContentConflict", "SKILL.md 磁盘正文已被更新，已保留你的草稿。请核对下方差异后合并保存或采用最新版。"),
    UNRECOGNIZED_MCP_CREDENTIAL_KEY: () =>
      t("hand.err.unrecognizedCredKey", "密钥名称未在当前 MCP 配置中声明，请核对名称拼写后再保存。"),
    SKILL_SYMLINK_ESCAPE: (e) => {
      const name = typeof e?.details?.name === "string" ? e.details.name.trim() : "";
      return name
        ? t("hand.err.skillSymlinkEscapeNamed", "Skill 导入失败，文件「{name}」链接到了 Skill 目录之外。请移除该快捷方式/软链接，或把真实文件放进目录后重试。", { name })
        : t("hand.err.skillSymlinkEscape", "Skill 导入失败，目录中存在指向外部的快捷方式/软链接。请移除该软链接，或把真实文件放进目录后重试。",);
    },
    TOOL_DANGLING_COMBINATIONS: () =>
      t("hand.err.danglingCombinations", "资源 ID 命中已有工具组合的缺失引用，请确认是否接管或更换资源 ID。"),
  };
}

export function errorText(err: unknown): string {
  return formatVortexError(err, handErrorOverrides());
}

export function mcpUrlErrorMessage(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return t("hand.val.urlRequired", "请输入服务地址 URL。");
  if (/\s/.test(trimmed)) return t("hand.val.urlWhitespace", "服务地址不能包含空格或换行。");
  if (!/^https?:\/\//i.test(trimmed)) {
    return t("hand.val.urlProtocol", "服务地址必须以 http:// 或 https:// 开头。");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return t("hand.val.urlInvalid", "请输入合法的服务地址 URL（例如 https://example.com/mcp）。");
  }
  if (!parsed.hostname) {
    return t("hand.val.urlInvalid", "请输入合法的服务地址 URL（例如 https://example.com/mcp）。");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return t("hand.val.urlProtocol", "服务地址必须以 http:// 或 https:// 开头。");
  }
  if (parsed.username || parsed.password || /^https?:\/\/[^/?#]*@/i.test(trimmed)) {
    return t(
      "hand.val.urlEmbeddedCreds",
      "请勿在 URL 中嵌入用户名或密码，请改用下方「请求头凭据」通过本机 Vault 安全注入。",
    );
  }
  return undefined;
}

export function credentialKeys(raw: string, options?: { caseInsensitive?: boolean }): string[] {
  const keys = raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (keys.some((k) => /[=/\s]/.test(k))) {
    throw new Error(t("hand.err.badSecretKey", "每行只填一个密钥键名（如 GITHUB_TOKEN），密钥值请在下方或详情页就地录入。"));
  }
  const unique = [...new Set(keys)];
  if (options?.caseInsensitive) {
    const seenLower = new Map<string, string>();
    for (const key of unique) {
      const lower = key.toLowerCase();
      const prev = seenLower.get(lower);
      if (prev !== undefined) {
        throw new Error(
          t("hand.err.dupHeaderKey", "请求头名称不区分大小写，不能重复填写「{first}」与「{second}」。", {
            first: prev,
            second: key,
          }),
        );
      }
      seenLower.set(lower, key);
    }
  }
  return unique;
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

export function isTemplateConsumerRef(ref: string | undefined): boolean {
  return Boolean(ref?.startsWith("template:"));
}

export function consumerKindLabel(ref: string | undefined, fallback: string): string {
  if (ref?.startsWith("identity:")) return t("hand.consumer.identity", "身份");
  if (ref?.startsWith("member:")) return t("hand.consumer.member", "项目组席位");
  if (ref?.startsWith("secretary:")) return t("hand.consumer.secretary", "秘书");
  if (ref?.startsWith("template:")) return t("hand.consumer.template", "项目组模板");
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
