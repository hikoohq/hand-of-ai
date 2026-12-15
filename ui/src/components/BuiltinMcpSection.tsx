import { useId, useMemo, useState } from "react";
import { useUiLocale } from "@hikoo-core/ai-weaver-ui/react";
import type { BuiltinMcpServerInfo } from "../hand-types.js";
import { t } from "../i18n.js";

function localizedMeta(item: BuiltinMcpServerInfo): { title: string; role: string; desc: string } {
  if (item.scope === "member") {
    return {
      title: t("hand.builtinMcp.scope.member.title", "项目组群聊内置 MCP"),
      role: t("hand.builtinMcp.scope.member.role", "项目组成员会话"),
      desc: t(
        "hand.builtinMcp.scope.member.desc",
        "启动项目组成员时按席位自动注入，提供群聊协作、文档、实时进展与负责人管理能力。",
      ),
    };
  }
  if (item.scope === "secretary") {
    return {
      title: t("hand.builtinMcp.scope.secretary.title", "秘书调度内置 MCP"),
      role: t("hand.builtinMcp.scope.secretary.role", "秘书会话"),
      desc: t(
        "hand.builtinMcp.scope.secretary.desc",
        "启动秘书会话时自动注入，按当前秘书权限域暴露记忆、项目组只读巡检、提案审批与历史回查能力。",
      ),
    };
  }
  return {
    title: t("hand.builtinMcp.scope.subagent.title", "子 Agent 接力内置 MCP"),
    role: t("hand.builtinMcp.scope.subagent.role", "多身份接力子 Agent"),
    desc: t(
      "hand.builtinMcp.scope.subagent.desc",
      "在多身份工作台委派子 Agent 时自动注入，负责读取任务范围、回报结果与状态同步。",
    ),
  };
}

export function filterBuiltinMcps(
  items: readonly BuiltinMcpServerInfo[],
  filterQuery: string,
): readonly BuiltinMcpServerInfo[] {
  const query = filterQuery.trim().toLowerCase();
  if (!query) return items;
  return items.filter((item) => {
    const meta = localizedMeta(item);
    if (
      item.name.toLowerCase().includes(query) ||
      meta.title.toLowerCase().includes(query) ||
      meta.role.toLowerCase().includes(query) ||
      item.providerPluginId.toLowerCase().includes(query)
    ) {
      return true;
    }
    return item.tools.some(
      (tool) =>
        tool.name.toLowerCase().includes(query) ||
        tool.description.toLowerCase().includes(query),
    );
  });
}

export interface BuiltinMcpSectionProps {
  items: readonly BuiltinMcpServerInfo[];
  filterQuery?: string;
}

export function BuiltinMcpSection({ items, filterQuery = "" }: BuiltinMcpSectionProps) {
  useUiLocale();
  const baseId = useId();
  const [expandedNames, setExpandedNames] = useState<ReadonlySet<string>>(() => new Set());

  const visibleItems = useMemo(
    () => filterBuiltinMcps(items, filterQuery),
    [items, filterQuery],
  );

  if (visibleItems.length === 0) return null;

  const toggleItem = (name: string) => {
    setExpandedNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  return (
    <section
      className="hand-builtin-section"
      aria-label={t("hand.builtinMcp.sectionTitle", "系统内置 MCP")}
    >
      <header className="hand-builtin-head">
        <div className="hand-builtin-head-title">
          <span className="hand-builtin-heading">
            {t("hand.builtinMcp.sectionTitle", "系统内置 MCP")}
          </span>
          <span className="hand-builtin-count">{visibleItems.length}</span>
        </div>
        <span className="hand-builtin-lock-note">
          {t("hand.builtinMcp.readonlyBadge", "系统按角色自动注入 · 不可删改")}
        </span>
      </header>

      <div className="hand-builtin-list" role="list">
        {visibleItems.map((item) => {
          const meta = localizedMeta(item);
          const open = expandedNames.has(item.name);
          const panelId = `${baseId}-${item.name}`;
          return (
            <article
              key={item.name}
              className="hand-builtin-card"
              role="listitem"
              data-open={open ? "true" : "false"}
            >
              <button
                type="button"
                className="hand-builtin-trigger"
                aria-expanded={open}
                aria-controls={panelId}
                aria-label={
                  open
                    ? t("hand.builtinMcp.toggleCollapse", "收起 {name} 工具清单", { name: item.name })
                    : t("hand.builtinMcp.toggleExpand", "展开 {name} 工具清单", { name: item.name })
                }
                onClick={() => toggleItem(item.name)}
              >
                <span className="hand-builtin-row-main">
                  <span className="hand-builtin-row-top">
                    <code className="hand-builtin-name">{item.name}</code>
                    <span className="hand-builtin-role-pill">{meta.role}</span>
                  </span>
                  <span className="hand-builtin-row-sub">
                    <span className="hand-builtin-title">{meta.title}</span>
                    <span className="hand-builtin-provider">
                      {t("hand.builtinMcp.providerMeta", "来源：{plugin} v{version}", {
                        plugin: item.providerPluginId,
                        version: item.providerVersion,
                      })}
                    </span>
                  </span>
                </span>
                <span className="hand-builtin-row-end">
                  <span className="hand-builtin-tool-count">
                    {t("hand.builtinMcp.toolCount", "{count} 个工具", { count: item.tools.length })}
                  </span>
                  <span className="hand-builtin-chev" aria-hidden="true">
                    <svg viewBox="0 0 16 16">
                      <path d="M4 6L8 10L12 6" vectorEffect="non-scaling-stroke" />
                    </svg>
                  </span>
                </span>
              </button>

              <div
                id={panelId}
                className="hand-builtin-acc-panel"
                data-open={open ? "true" : "false"}
                inert={!open}
              >
                <div className="hand-builtin-acc-inner">
                  <div className="hand-builtin-acc-content">
                    <p className="hand-builtin-desc">{meta.desc}</p>
                    {item.tools.length === 0 ? (
                      <p className="hand-builtin-empty">
                        {t("hand.builtinMcp.emptyTools", "当前未声明工具。")}
                      </p>
                    ) : (
                      <ul className="hand-builtin-tool-list">
                        {item.tools.map((tool) => (
                          <li key={tool.name} className="hand-builtin-tool-item">
                            <div className="hand-builtin-tool-head">
                              <code className="hand-builtin-tool-name">{tool.name}</code>
                              {tool.readOnly && (
                                <span className="hand-builtin-ro-tag">
                                  {t("hand.builtinMcp.toolReadOnly", "只读")}
                                </span>
                              )}
                            </div>
                            {tool.description && (
                              <p className="hand-builtin-tool-desc">{tool.description}</p>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
