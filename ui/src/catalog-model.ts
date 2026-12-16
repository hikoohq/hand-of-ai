import { stripHarnessDisplaySuffix } from "@hikoo-core/ai-weaver-ui";
import { buildOriginFilterField, type FilterField, type FilterSortOption, type FilterState } from "@hikoo-core/ai-weaver-ui/react";
import {
  fieldOf,
  readItemUserTags,
  type CatalogItem,
  type CombinationRecord,
  type HarnessAssetSourceInfo,
  type ResourceKind,
} from "./hand-types.js";
import { t } from "./i18n.js";

export interface NormalizedCardItem {
  id: string;
  title: string;
  targetId: string;
  userTags: string[];
  fromMarket?: boolean;
  harnessSource?: HarnessAssetSourceInfo;
  summary: string;
  transport?: string;
  secretCount?: number;
  warningCount?: number;
  parentCount: number;
  itemCount?: number;
  skillCount?: number;
  mcpCount?: number;
  missingCount?: number;
  searchText: string;
  combo?: CombinationRecord;
}

const TRAILING_HARNESS_MODE_SUFFIX = /\s*[（(]\s*(?:desktop|cli|app|ide|desktop\s*\/\s*cli|cli\s*\/\s*desktop)\s*[)）]\s*$/i;
const TRAILING_CLI_WORD = /\s+(?:agent\s+cli|cli)$/i;

/**
 * Produces a concise engine display name for compact card origin badges
 * (e.g. "Antigravity (Desktop)" -> "Antigravity", "Cursor Agent CLI" -> "Cursor",
 * "OpenCode CLI" -> "OpenCode", "Claude Code" -> "Claude Code").
 * Full original display name is always shown in the hover PaperTooltip.
 */
export function compactHarnessBadgeName(displayName: string): string {
  const raw = displayName.trim();
  if (!raw) return "";
  let clean = stripHarnessDisplaySuffix(raw);
  clean = clean.replace(TRAILING_HARNESS_MODE_SUFFIX, "").trim();
  const withoutCli = clean.replace(TRAILING_CLI_WORD, "").trim();
  if (withoutCli) clean = withoutCli;
  return clean || raw;
}

export function getSortsByKind(kind: ResourceKind): readonly FilterSortOption[] {
  if (kind === "skill") {
    return [
      { value: "name", label: t("hand.sort.name", "名称 A–Z") },
      { value: "usage", label: t("hand.sort.usage", "所属组合数") },
    ];
  }
  if (kind === "mcp") {
    return [
      { value: "name", label: t("hand.sort.name", "名称 A–Z") },
      { value: "transport", label: t("hand.sort.transport", "按协议") },
      { value: "secrets", label: t("hand.sort.secrets", "凭据键数") },
    ];
  }
  return [
    { value: "name", label: t("hand.sort.name", "名称 A–Z") },
    { value: "count", label: t("hand.sort.count", "包含工具数") },
  ];
}

export function getTabMeta(kind: ResourceKind): {
  title: string;
  createLabel: string;
  searchPlaceholder: string;
  emptyTitle: string;
  emptyText: string;
} {
  if (kind === "skill") {
    return {
      title: t("hand.meta.skill.title", "Skill"),
      createLabel: t("hand.meta.skill.create", "导入 Skill"),
      searchPlaceholder: t("hand.meta.skill.search", "搜索 Skill 名称、标识或我的标签"),
      emptyTitle: t("hand.meta.skill.emptyTitle", "AI之手 · Skill 库"),
      emptyText: t("hand.meta.skill.emptyText", "从左侧选择一项 Skill 查看正文与我的标签，或点击上方按钮从本地目录 / SKILL.md 导入。"),
    };
  }
  if (kind === "mcp") {
    return {
      title: t("hand.meta.mcp.title", "MCP"),
      createLabel: t("hand.meta.mcp.create", "登记 MCP"),
      searchPlaceholder: t("hand.meta.mcp.search", "搜索 MCP 名称、协议或我的标签"),
      emptyTitle: t("hand.meta.mcp.emptyTitle", "AI之手 · MCP 服务"),
      emptyText: t("hand.meta.mcp.emptyText", "从左侧选择一项 MCP 就地录入/查看加密密钥、签认执行目标与测试连通，或登记新的 MCP 服务。"),
    };
  }
  return {
    title: t("hand.meta.combo.title", "工具组合"),
    createLabel: t("hand.meta.combo.create", "新建组合"),
    searchPlaceholder: t("hand.meta.combo.search", "搜索组合名称、说明或我的标签"),
    emptyTitle: t("hand.meta.combo.emptyTitle", "AI之手 · 工具组合"),
    emptyText: t("hand.meta.combo.emptyText", "将常用的 Skill 与 MCP 打包成工具组合，供身份与项目组一键挂载。"),
  };
}

export function normalizeCatalogItems(
  kind: ResourceKind,
  skills: readonly CatalogItem[],
  mcp: readonly CatalogItem[],
  combinations: readonly CombinationRecord[],
): NormalizedCardItem[] {
  if (kind === "skill") {
    return skills.map((s) => {
      const targetId = fieldOf(s, "targetId") || s.id;
      const desc = fieldOf(s, "description");
      const warnings = Number(fieldOf(s, "warnings") || "0");
      const userTags = readItemUserTags(s);
      const parentCount = combinations.filter((c) =>
        c.items.some((it) => it.collection === "tool-manager.skills" && it.id === s.id),
      ).length;
      return {
        id: s.id,
        title: s.title,
        targetId,
        userTags,
        fromMarket: s.fromMarket,
        harnessSource: s.harnessSource,
        summary: desc || t("hand.card.targetSummary", "目标标识 {id}", { id: targetId }),
        warningCount: Number.isFinite(warnings) ? warnings : 0,
        parentCount,
        searchText: `${s.title} ${s.id} ${targetId} ${desc} ${s.harnessSource?.displayName ?? ""} ${userTags.join(" ")}`.toLowerCase(),
      };
    });
  }
  if (kind === "mcp") {
    return mcp.map((m) => {
      const targetId = fieldOf(m, "targetId") || m.id;
      const transport = fieldOf(m, "transport") || "stdio";
      const endpoint = fieldOf(m, "endpoint");
      const secretCount = Number(fieldOf(m, "secretCount") || "0");
      const userTags = readItemUserTags(m);
      const parentCount = combinations.filter((c) =>
        c.items.some((it) => it.collection === "tool-manager.mcp" && it.id === m.id),
      ).length;
      return {
        id: m.id,
        title: m.title,
        targetId,
        userTags,
        fromMarket: m.fromMarket,
        harnessSource: m.harnessSource,
        transport,
        secretCount: Number.isFinite(secretCount) ? secretCount : 0,
        summary: endpoint || t("hand.card.targetSummary", "目标标识 {id}", { id: targetId }),
        parentCount,
        searchText: `${m.title} ${m.id} ${targetId} ${transport} ${endpoint} ${m.harnessSource?.displayName ?? ""} ${userTags.join(" ")}`.toLowerCase(),
      };
    });
  }
  const skillIds = new Set(skills.map((s) => s.id));
  const mcpIds = new Set(mcp.map((m) => m.id));
  const titleByKey = new Map<string, string>([
    ...skills.map((s): [string, string] => [`tool-manager.skills:${s.id}`, s.title]),
    ...mcp.map((m): [string, string] => [`tool-manager.mcp:${m.id}`, m.title]),
  ]);
  return combinations.map((c) => {
    const userTags = readItemUserTags(c);
    let skillCount = 0;
    let mcpCount = 0;
    let missingCount = 0;
    for (const it of c.items) {
      if (it.collection === "tool-manager.skills") {
        skillCount += 1;
        if (!skillIds.has(it.id)) missingCount += 1;
      } else {
        mcpCount += 1;
        if (!mcpIds.has(it.id)) missingCount += 1;
      }
    }
    const preview = c.items
      .slice(0, 3)
      .map((it) => titleByKey.get(`${it.collection}:${it.id}`) ?? it.id)
      .join(", ");
    return {
      id: c.id,
      title: c.name,
      targetId: c.id,
      userTags,
      fromMarket: c.fromMarket,
      summary:
        c.description ||
        (preview
          ? t("hand.card.includes", "包含：{preview}", { preview: `${preview}${c.items.length > 3 ? "…" : ""}` })
          : t("hand.card.noTools", "暂未包含工具条目")),
      parentCount: 0,
      itemCount: c.items.length,
      skillCount,
      mcpCount,
      missingCount,
      combo: c,
      searchText: `${c.name} ${c.id} ${c.description ?? ""} ${userTags.join(" ")}`.toLowerCase(),
    };
  });
}

export function buildCatalogFilterFields(
  kind: ResourceKind,
  items: readonly NormalizedCardItem[],
): FilterField[] {
  const fields: FilterField[] = [];
  let localCount = 0;
  let marketCount = 0;
  let harnessCount = 0;
  for (const item of items) {
    if (item.harnessSource) harnessCount += 1;
    else if (item.fromMarket) marketCount += 1;
    else localCount += 1;
  }
  const originField = buildOriginFilterField(localCount, marketCount, {
    harnessCount,
    harnessLabel: t("hand.filter.originHarness", "引擎关联"),
  });
  if (originField) fields.push(originField);
  if (kind === "mcp") {
    const transportCounts = new Map<string, number>();
    for (const item of items) {
      const trVal = item.transport ?? "stdio";
      transportCounts.set(trVal, (transportCounts.get(trVal) ?? 0) + 1);
    }
    const transportOpts = ["stdio", "http", "sse"]
      .filter((trVal) => (transportCounts.get(trVal) ?? 0) > 0)
      .map((trVal) => ({ value: trVal, label: trVal.toUpperCase(), count: transportCounts.get(trVal) ?? 0 }));
    if (transportOpts.length > 0) {
      fields.push({ id: "transport", label: t("hand.filter.transport", "协议"), quick: true, options: transportOpts });
    }
  }
  const tagCounts = new Map<string, number>();
  for (const item of items) {
    for (const tag of item.userTags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
  }
  const tagOpts = Array.from(tagCounts.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([value, count]) => ({ value, label: value, count }));
  if (tagOpts.length > 0) {
    fields.push({ id: "tag", label: t("hand.filter.myTags", "我的标签"), multiple: true, quick: kind !== "mcp", options: tagOpts });
  }
  return fields;
}

export function filterAndSortCatalogItems(
  items: readonly NormalizedCardItem[],
  filter: FilterState,
): NormalizedCardItem[] {
  const q = filter.query.trim().toLowerCase();
  const origins = filter.values.origin ?? [];
  const transports = filter.values.transport ?? [];
  const tags = filter.values.tag ?? [];
  const filtered = items.filter((item) => {
    if (origins.length > 0) {
      const itemOrigin = item.harnessSource ? "harness" : item.fromMarket ? "market" : "local";
      if (!origins.includes(itemOrigin)) return false;
    }
    if (transports.length > 0 && (!item.transport || !transports.includes(item.transport))) return false;
    if (tags.length > 0 && !tags.every((tag) => item.userTags.includes(tag))) return false;
    if (q && !item.searchText.includes(q)) return false;
    return true;
  });
  const sort = filter.sort ?? "name";
  return [...filtered].sort((a, b) => {
    if (sort === "usage") return b.parentCount - a.parentCount || a.title.localeCompare(b.title);
    if (sort === "transport") return (a.transport ?? "").localeCompare(b.transport ?? "") || a.title.localeCompare(b.title);
    if (sort === "secrets") return (b.secretCount ?? 0) - (a.secretCount ?? 0) || a.title.localeCompare(b.title);
    if (sort === "count") return (b.itemCount ?? 0) - (a.itemCount ?? 0) || a.title.localeCompare(b.title);
    return a.title.localeCompare(b.title);
  });
}
