import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActionableErrorNotice,
  Button,
  ConfigSectionCard,
  DataTable,
  DetailBar,
  EMPTY_FILTER_STATE,
  EmptyState,
  FilterBar,
  ListDetailLayout,
  Notice,
  PaperSegmented,
  PropList,
  StatusBadge,
  WorkbenchList,
  useCardDensity,
  usePaperToast,
  useUiBridge,
  useUiLocale,
  useViewportTier,
  type DataTableColumn,
  type FilterField,
  type FilterSortOption,
  type FilterState,
  type ListDetailMode,
  type WorkbenchCardProps,
} from "@hikoo-core/ai-weaver-ui/react";
import {
  badgeClassForKind,
  consumerKindLabel,
  errorText,
  handErrorOverrides,
  type ConsumerLayers,
  type ConsumerTarget,
  type ResourceSelection,
} from "../hand-types.js";
import { t } from "../i18n.js";

type ResolvedToolRow = ConsumerLayers["resolved"]["tools"][number];
type ResolvedIssueRow = ConsumerLayers["resolved"]["issues"][number];
type ConsumerStatusScope = "effective" | "mounted" | "issues" | "all";

function issueName(code: string): string {
  return t(`hand.issue.${code}`, code);
}

function readToolCount(target: ConsumerTarget): number {
  return typeof target.toolCount === "number" && Number.isFinite(target.toolCount) ? target.toolCount : 0;
}

function readSkillCount(target: Pick<ConsumerTarget, "skillCount">): number {
  return typeof target.skillCount === "number" && Number.isFinite(target.skillCount) ? target.skillCount : 0;
}

function readMcpCount(target: Pick<ConsumerTarget, "mcpCount">): number {
  return typeof target.mcpCount === "number" && Number.isFinite(target.mcpCount) ? target.mcpCount : 0;
}

function readIssueCount(target: ConsumerTarget): number {
  return typeof target.issueCount === "number" && Number.isFinite(target.issueCount) ? target.issueCount : 0;
}

function hasEffectiveBinding(target: ConsumerTarget): boolean {
  return readToolCount(target) > 0 || readIssueCount(target) > 0;
}

export function ConsumersView({
  refreshTick,
  surface = "embedded",
  onJumpResource,
  onJumpIdentities,
}: {
  refreshTick: number;
  surface?: "embedded" | "standalone";
  onJumpResource?: (sel: ResourceSelection) => void;
  onJumpIdentities?: () => void;
}) {
  const locale = useUiLocale();
  const bridge = useUiBridge();
  const toast = usePaperToast();
  const tier = useViewportTier();

  const [targets, setTargets] = useState<ConsumerTarget[]>([]);
  const [complete, setComplete] = useState(true);
  const [listError, setListError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [statusScope, setStatusScope] = useState<ConsumerStatusScope>("effective");
  const [showArchived, setShowArchived] = useState(false);
  const [filter, setFilter] = useState<FilterState>(() => ({ ...EMPTY_FILTER_STATE, sort: "issues" }));
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [layers, setLayers] = useState<ConsumerLayers | null>(null);
  const [layersError, setLayersError] = useState<unknown>(null);
  const [desktopMode, setDesktopMode] = useState<ListDetailMode>("split");
  const [mobileView, setMobileView] = useState<"list" | "detail">("list");

  const view: ListDetailMode = tier === "mobile" ? mobileView : desktopMode;
  const { density, setDensity } = useCardDensity(view);

  const detailSeqRef = useRef(0);
  const hasLoadedTargetsRef = useRef(false);
  const selectedRef = useRef(selectedRouteId);
  selectedRef.current = selectedRouteId;

  const navigateToMountTarget = useCallback(
    (target?: { targetType?: "identity" | "group-member"; identityId?: string; groupId?: string; memberId?: string } | null) => {
      const isGroupTarget = target?.targetType === "group-member" || Boolean(target?.groupId);
      if (isGroupTarget) {
        if (!bridge || surface === "standalone") {
          toast.push({
            id: "hand-consumers-standalone-group",
            tone: "info",
            text: t(
              "hand.consumers.standaloneGroupHint",
              "独立窗口暂不支持直跳项目组，请在 Hikoo 主应用的「项目组 → 成员」中配置挂载。",
            ),
          });
          return;
        }
        void bridge
          .invoke("shell.navigate", {
            pageId: "written-groups",
            tab: "members",
            ...(target?.groupId ? { workspaceId: target.groupId } : {}),
            ...(target?.memberId ? { itemId: target.memberId } : {}),
          })
          .catch((err) => {
            toast.push({
              tone: "error",
              text: errorText(err) || t("hand.consumers.navFailed", "跳转配置页失败，请手动前往对应页面配置挂载。"),
            });
          });
        return;
      }
      if (surface === "standalone") {
        if (onJumpIdentities) {
          onJumpIdentities();
          return;
        }
        toast.push({
          tone: "info",
          text: t("hand.consumers.navFailed", "跳转配置页失败，请手动前往对应页面配置挂载。"),
        });
        return;
      }
      if (bridge) {
        void bridge
          .invoke("shell.navigate", {
            pageId: "plugin-hikoo-path-of-ai",
            ...(target?.identityId ? { itemId: target.identityId } : {}),
          })
          .catch((err) => {
            if (onJumpIdentities) {
              onJumpIdentities();
              return;
            }
            toast.push({
              tone: "error",
              text: errorText(err) || t("hand.consumers.navFailed", "跳转配置页失败，请手动前往对应页面配置挂载。"),
            });
          });
      }
    },
    [bridge, onJumpIdentities, surface, toast],
  );

  const toolColumns = useMemo<readonly DataTableColumn<ResolvedToolRow>[]>(
    () => [
      {
        key: "name",
        header: t("hand.consumers.colTool", "工具名称"),
        cellClassName: "strong",
        render: (row) =>
          onJumpResource ? (
            <button
              type="button"
              className="hand-consumer-tool-link"
              data-action="consumer-jump-tool"
              title={t("hand.consumers.jumpToolTitle", "查看该工具详情")}
              onClick={() => onJumpResource({ kind: row.kind === "mcp" ? "mcp" : "skill", id: row.id })}
            >
              {row.name}
            </button>
          ) : (
            row.name
          ),
      },
      {
        key: "kind",
        header: t("hand.consumers.colKind", "类型"),
        render: (row) => (
          <span className={badgeClassForKind(row.kind === "mcp" ? "mcp" : "skill")}>{row.kind}</span>
        ),
      },
      { key: "target", header: t("hand.consumers.colTarget", "目标标识"), cellClassName: "mono", render: (row) => row.targetKey },
      { key: "layers", header: t("hand.consumers.colLayers", "生效来源"), cellClassName: "wrap muted", render: (row) => row.layers.join(" / ") },
    ],
    [locale, onJumpResource],
  );

  const issueColumns = useMemo<readonly DataTableColumn<ResolvedIssueRow>[]>(
    () => [
      { key: "code", header: t("hand.consumers.colIssue", "问题"), cellClassName: "strong", render: (i) => issueName(i.code) },
      {
        key: "details",
        header: t("hand.consumers.colDetail", "详情"),
        cellClassName: "wrap",
        render: (issue) => {
          const d = issue.details ?? {};
          return [
            d.target,
            d.kind && `${String(d.kind)}:${String(d.id ?? "")}`,
            d.field,
            Array.isArray(d.sources) ? d.sources.join(" / ") : d.source,
            d.version && `v${String(d.version)}`,
          ]
            .filter(Boolean)
            .join(" · ");
        },
      },
    ],
    [locale],
  );

  const sorts = useMemo<readonly FilterSortOption[]>(
    () => [
      { value: "issues", label: t("hand.consumers.sortIssues", "问题优先") },
      { value: "tools", label: t("hand.consumers.sortTools", "工具数") },
      { value: "name", label: t("hand.consumers.sortName", "名称") },
    ],
    [locale],
  );

  const layersRef = useRef<ConsumerLayers | null>(null);
  layersRef.current = layers;
  const loadedRouteIdRef = useRef<string | null>(null);

  const loadLayers = useCallback(
    async (routeId: string) => {
      if (!bridge) return;
      const seq = ++detailSeqRef.current;
      const switchingRoute = loadedRouteIdRef.current !== routeId;
      setSelectedRouteId(routeId);
      setLayersError(null);
      if (switchingRoute) setLayers(null);
      setMobileView("detail");
      setDesktopMode((prev) => (prev === "list" ? "split" : prev));
      try {
        const res = await bridge.invoke<ConsumerLayers>("tooling.consumers.layers", { routeId });
        if (seq !== detailSeqRef.current) return;
        loadedRouteIdRef.current = routeId;
        setLayers(res);
      } catch (err) {
        if (seq !== detailSeqRef.current) return;
        const msg = errorText(err);
        if (!switchingRoute && layersRef.current) {
          toast.push({ tone: "error", text: msg });
          return;
        }
        loadedRouteIdRef.current = null;
        setLayers(null);
        setLayersError(err);
      }
    },
    [bridge, toast],
  );

  const loadConsumers = useCallback(async () => {
    if (!bridge) {
      setLoading(false);
      return;
    }
    setListError(null);
    if (!hasLoadedTargetsRef.current) setLoading(true);
    try {
      const res = await bridge.invoke<{ targets: ConsumerTarget[]; complete?: boolean }>(
        "tooling.consumers.targets",
        {},
      );
      const nextTargets = res.targets ?? [];
      hasLoadedTargetsRef.current = true;
      setTargets(nextTargets);
      setComplete(res.complete !== false);
      const cur = selectedRef.current;
      if (cur && nextTargets.some((item) => item.routeId === cur)) {
        await loadLayers(cur);
      } else {
        detailSeqRef.current += 1;
        setSelectedRouteId(null);
        setLayers(null);
      }
    } catch (err) {
      const message = errorText(err);
      if (hasLoadedTargetsRef.current) {
        toast.push({ tone: "error", text: message });
      } else {
        setListError(err);
      }
    } finally {
      setLoading(false);
    }
  }, [bridge, loadLayers, toast]);

  useEffect(() => {
    void loadConsumers();
  }, [loadConsumers, refreshTick]);

  const archivedCount = useMemo(() => targets.filter((item) => item.archived === true).length, [targets]);
  const unmountedCount = useMemo(() => targets.filter((item) => !hasEffectiveBinding(item)).length, [targets]);

  const archiveScoped = useMemo(
    () => (showArchived ? targets : targets.filter((item) => item.archived !== true)),
    [showArchived, targets],
  );

  const scopeCounts = useMemo(() => {
    let effective = 0;
    let mounted = 0;
    let issues = 0;
    for (const item of archiveScoped) {
      const tc = readToolCount(item);
      const ic = readIssueCount(item);
      if (tc > 0 || ic > 0) effective += 1;
      if (tc > 0) mounted += 1;
      if (ic > 0) issues += 1;
    }
    return { effective, mounted, issues, all: archiveScoped.length };
  }, [archiveScoped]);

  const statusScoped = useMemo(() => {
    if (statusScope === "all") return archiveScoped;
    if (statusScope === "mounted") return archiveScoped.filter((item) => readToolCount(item) > 0);
    if (statusScope === "issues") return archiveScoped.filter((item) => readIssueCount(item) > 0);
    return archiveScoped.filter(hasEffectiveBinding);
  }, [archiveScoped, statusScope]);

  const filterFields = useMemo<FilterField[]>(() => {
    const kindCounts = new Map<string, { label: string; count: number }>();
    const groupCounts = new Map<string, number>();
    for (const item of statusScoped) {
      const prevKind = kindCounts.get(item.kindLabel);
      kindCounts.set(item.kindLabel, {
        label: consumerKindLabel(item.ref, item.kindLabel),
        count: (prevKind?.count ?? 0) + 1,
      });
      const gName = item.groupName?.trim();
      if (gName) groupCounts.set(gName, (groupCounts.get(gName) ?? 0) + 1);
    }
    for (const selectedKind of filter.values.kind ?? []) {
      if (!kindCounts.has(selectedKind)) {
        kindCounts.set(selectedKind, { label: selectedKind, count: 0 });
      }
    }
    for (const selectedGroup of filter.values.group ?? []) {
      if (!groupCounts.has(selectedGroup)) groupCounts.set(selectedGroup, 0);
    }

    const fields: FilterField[] = [];
    const kindOptions = Array.from(kindCounts.entries())
      .sort(([, a], [, b]) => a.label.localeCompare(b.label))
      .map(([kindKey, info]) => ({ value: kindKey, label: info.label, count: info.count }));
    if (kindOptions.length > 0) {
      fields.push({ id: "kind", label: t("hand.filter.kind", "类型"), quick: true, options: kindOptions });
    }

    const groupOptions = Array.from(groupCounts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([groupName, count]) => ({ value: groupName, label: groupName, count }));
    if (groupOptions.length > 0) {
      fields.push({ id: "group", label: t("hand.consumers.filterGroup", "项目组"), options: groupOptions });
    }
    return fields;
  }, [filter.values.group, filter.values.kind, locale, statusScoped]);

  const visible = useMemo(() => {
    const q = filter.query.trim().toLowerCase();
    const kinds = filter.values.kind ?? [];
    const groupNames = filter.values.group ?? [];
    const matched = statusScoped.filter((item) => {
      if (kinds.length > 0 && !kinds.includes(item.kindLabel)) return false;
      if (groupNames.length > 0 && !groupNames.includes(item.groupName?.trim() ?? "")) return false;
      if (q) {
        const localizedKind = consumerKindLabel(item.ref, item.kindLabel);
        const haystack = [
          item.name,
          localizedKind,
          item.kindLabel,
          item.groupName ?? "",
          ...(item.layerLabels ?? []),
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const sort = filter.sort ?? "issues";
    return [...matched].sort((a, b) => {
      const aErr = a.hasError ? 1 : 0;
      const bErr = b.hasError ? 1 : 0;
      const aIssues = readIssueCount(a);
      const bIssues = readIssueCount(b);
      const aTools = readToolCount(a);
      const bTools = readToolCount(b);
      if (sort === "issues") {
        return bErr - aErr || bIssues - aIssues || bTools - aTools || a.name.localeCompare(b.name);
      }
      if (sort === "tools") {
        return bTools - aTools || bIssues - aIssues || a.name.localeCompare(b.name);
      }
      return a.name.localeCompare(b.name);
    });
  }, [filter, locale, statusScoped]);

  const selectedTarget = useMemo(
    () => targets.find((item) => item.routeId === selectedRouteId) ?? null,
    [selectedRouteId, targets],
  );

  const hasSecondaryFilters =
    filter.query.trim().length > 0 ||
    (filter.values.kind?.length ?? 0) > 0 ||
    (filter.values.group?.length ?? 0) > 0;

  const toCard = (target: ConsumerTarget): WorkbenchCardProps => {
    const kindText = consumerKindLabel(target.ref, target.kindLabel);
    const toolCount = readToolCount(target);
    const skillCount = readSkillCount(target);
    const mcpCount = readMcpCount(target);
    const issueCount = readIssueCount(target);
    const hasError = Boolean(target.hasError);
    const archived = target.archived === true;
    const layerLabels = (target.layerLabels ?? []).filter(Boolean);
    const groupName = target.groupName?.trim();
    const showGroupInMeta = Boolean(groupName && !target.name.startsWith(groupName));
    const breakdownText =
      toolCount > 0
        ? t("hand.consumers.breakdownCount", "{skills} Skill · {mcps} MCP", { skills: skillCount, mcps: mcpCount })
        : t("hand.card.toolsCount", "{count} 项工具", { count: toolCount });

    const status: WorkbenchCardProps["status"] =
      issueCount > 0
        ? {
            tone: hasError ? "error" : "waiting",
            label: t("hand.consumers.statusIssues", "{count} 项问题", { count: issueCount }),
          }
        : toolCount > 0
          ? {
              tone: "ok",
              label: breakdownText,
            }
          : {
              tone: "idle",
              label: t("hand.consumers.statusEmpty", "未挂载工具"),
            };

    const metaTextParts = [
      kindText,
      showGroupInMeta ? groupName : undefined,
      breakdownText,
    ].filter(Boolean);

    const meta = (
      <span className="hand-consumer-card-meta">
        <span>{metaTextParts.join(" · ")}</span>
        {issueCount > 0 && (
          <span className={`hand-consumer-issue-meta${hasError ? " is-error" : " is-warn"}`}>
            {t("hand.consumers.statusIssues", "{count} 项问题", { count: issueCount })}
          </span>
        )}
      </span>
    );

    const summary =
      layerLabels.length > 0
        ? t("hand.consumers.layersSummary", "来源层：{layers}", { layers: layerLabels.join(" · ") })
        : toolCount > 0
          ? t("hand.consumers.mountedSummary", "已解析 {count} 项生效工具，点击查看层级明细。", { count: toolCount })
          : t("hand.consumers.emptySummary", "当前未挂载任何 Skill / MCP / 工具组合。");

    const tags = Array.from(
      new Set([
        kindText,
        ...(groupName ? [groupName] : []),
        ...(archived ? [t("hand.consumers.archivedBadge", "已归档")] : []),
      ]),
    );

    const metrics: WorkbenchCardProps["metrics"] = [
      { label: t("hand.consumers.metricSkills", "Skill"), value: String(skillCount) },
      { label: t("hand.consumers.metricMcps", "MCP"), value: String(mcpCount) },
      { label: t("hand.consumers.metricIssues", "冲突/问题"), value: String(issueCount) },
    ];

    return {
      title: target.name,
      meta,
      status,
      badge: archived ? (
        <span className="hand-consumer-archived-pill">{t("hand.consumers.archivedBadge", "已归档")}</span>
      ) : undefined,
      summary,
      showCompactSummary: true,
      tags,
      metrics,
      className: archived ? "hand-consumer-card--archived" : undefined,
    };
  };

  const issues = layers?.resolved.issues ?? [];
  const hasErrorIssue = issues.some((i) => i.severity === "error");

  const archivedToggleLabel = showArchived
    ? archivedCount > 0
      ? t("hand.consumers.showArchivedOnCount", "已含归档 ({count})", { count: archivedCount })
      : t("hand.consumers.showArchivedOn", "已含归档")
    : archivedCount > 0
      ? t("hand.consumers.hideArchivedCount", "隐藏已归档 ({count})", { count: archivedCount })
      : t("hand.consumers.hideArchived", "隐藏已归档");

  const resetAllFilters = () => {
    setFilter((cur) => ({ ...EMPTY_FILTER_STATE, sort: cur.sort }));
  };

  const showAllConsumers = () => {
    setStatusScope("all");
    setShowArchived(true);
    setFilter((cur) => ({ ...EMPTY_FILTER_STATE, sort: cur.sort }));
  };

  return (
    <div className="paper-scroll-body hand-panel-body hand-panel-body--workbench">
      <div className="sp-instrument hand-instrument">
        <ListDetailLayout
          workbench
          persistKey="hikoo.split.hand.consumers"
          resizable
          snapDistance={120}
          splitShare={tier === "tablet" ? 41 : 34}
          mode={desktopMode}
          onModeChange={setDesktopMode}
          mobileView={mobileView}
          detailSwapKey={selectedRouteId ?? "empty"}
          detailLoading={loading && targets.length === 0}
          detailLoadingLabel={t("hand.consumers.loading", "正在读取使用方…")}
          listTitle={t("hand.consumers.title", "使用方")}
          listCount={visible.length === targets.length ? String(targets.length) : `${visible.length}/${targets.length}`}
          listActions={
            <Button
              size="small"
              variant="quiet"
              iconOnly
              aria-label={t("hand.action.refresh", "刷新")}
              title={t("hand.action.refresh", "刷新")}
              onClick={() => void loadConsumers()}
            >
              <svg className="icon" aria-hidden="true"><use href="#i-refresh" /></svg>
            </Button>
          }
          listToolbar={
            <div className="hand-consumers-toolbar">
              <div className="hand-consumers-scope-bar" data-consumers-scope-bar="">
                <PaperSegmented<ConsumerStatusScope>
                  size="small"
                  role="radiogroup"
                  overflow="wrap"
                  className="hand-consumers-scope-seg"
                  ariaLabel={t("hand.consumers.scopeAria", "使用方状态筛选")}
                  value={statusScope}
                  onChange={setStatusScope}
                  options={[
                    {
                      value: "effective",
                      label: t("hand.consumers.scopeEffective", "已挂载/冲突"),
                      count: scopeCounts.effective,
                      title: t("hand.consumers.scopeEffectiveTitle", "仅看已挂载工具或存在冲突的使用方（默认高信噪比视图）"),
                    },
                    {
                      value: "mounted",
                      label: t("hand.consumers.scopeMounted", "已挂载"),
                      count: scopeCounts.mounted,
                    },
                    {
                      value: "issues",
                      label: t("hand.consumers.scopeIssues", "有冲突"),
                      count: scopeCounts.issues,
                      tone: scopeCounts.issues > 0 ? "danger" : "default",
                    },
                    {
                      value: "all",
                      label: t("hand.consumers.scopeAll", "全部"),
                      count: scopeCounts.all,
                      title: t("hand.consumers.scopeAllTitle", "包含未挂载工具的空使用方"),
                    },
                  ]}
                />
                <Button
                  size="small"
                  variant="quiet"
                  className={`hand-consumers-archived-toggle${showArchived ? " is-active" : ""}`}
                  aria-pressed={showArchived}
                  data-show-archived={showArchived ? "true" : "false"}
                  title={t("hand.consumers.archivedToggleTitle", "切换是否显示已完成/已归档项目组的成员席位")}
                  onClick={() => setShowArchived((prev) => !prev)}
                >
                  {archivedToggleLabel}
                </Button>
              </div>
              <FilterBar
                state={filter}
                onChange={setFilter}
                fields={filterFields}
                sorts={sorts}
                resultCount={visible.length}
                searchPlaceholder={t("hand.consumers.searchPh", "搜索使用方、项目组或来源层…")}
                density={density}
                onDensityChange={setDensity}
              />
            </div>
          }
          list={
            listError != null ? (
              <div className="hand-list-notice">
                <ActionableErrorNotice
                  error={listError}
                  overrides={handErrorOverrides()}
                  onRetry={() => void loadConsumers()}
                />
              </div>
            ) : (
              <>
                {!complete && (
                  <div className="hand-list-notice">
                    <Notice tone="warn" text={t("hand.detail.incompleteConsumers", "未能完整读取本地使用方，引用列表可能不完整。")} />
                  </div>
                )}
                <WorkbenchList
                  items={visible}
                  loading={loading}
                  loadingLabel={t("hand.consumers.loading", "正在读取使用方…")}
                  getKey={(item) => item.routeId}
                  card={toCard}
                  selectedKey={selectedRouteId}
                  density={density}
                  ariaLabel={t("hand.consumers.listAria", "使用方列表")}
                  onOpen={(item) =>
                    selectedRouteId === item.routeId && mobileView === "list"
                      ? setMobileView("detail")
                      : void loadLayers(item.routeId)
                  }
                  empty={
                    loading ? (
                      <EmptyState
                        center
                        loading
                        loadingText={t("hand.consumers.loading", "正在读取使用方…")}
                      />
                    ) : targets.length > 0 ? (
                      <EmptyState
                        center
                        title={
                          hasSecondaryFilters
                            ? t("hand.consumers.emptyMatchTitle", "没有匹配的使用方")
                            : t("hand.consumers.emptyDefaultTitle", "当前范围内无已挂载或冲突使用方")
                        }
                        text={
                          hasSecondaryFilters
                            ? t("hand.consumers.emptyMatchText", "试试清空搜索词或调整类型、项目组与状态筛选。")
                            : t("hand.consumers.emptyDefaultText", "共有 {total} 个使用方（含 {unmounted} 个未挂载空项{archivedPart}），已按高信噪比规则收起。", {
                                total: targets.length,
                                unmounted: unmountedCount,
                                archivedPart:
                                  archivedCount > 0
                                    ? t("hand.consumers.emptyArchivedPart", "、{count} 个已归档席位", { count: archivedCount })
                                    : "",
                              })
                        }
                        actions={
                          <div className="hand-consumers-empty-actions">
                            {(statusScope !== "all" || (!showArchived && archivedCount > 0) || hasSecondaryFilters) && (
                              <Button size="small" variant="primary" onClick={showAllConsumers}>
                                {t("hand.consumers.actionShowAll", "查看全部使用方")}
                              </Button>
                            )}
                            {!showArchived && archivedCount > 0 && (
                              <Button size="small" variant="quiet" onClick={() => setShowArchived(true)}>
                                {t("hand.consumers.actionShowArchived", "显示已归档 ({count})", { count: archivedCount })}
                              </Button>
                            )}
                            {hasSecondaryFilters && (
                              <Button size="small" variant="quiet" onClick={resetAllFilters}>
                                {t("hand.consumers.actionResetFilters", "重置筛选")}
                              </Button>
                            )}
                            {!hasSecondaryFilters && (
                              <Button
                                size="small"
                                variant="quiet"
                                data-action="consumer-list-goto-mount"
                                onClick={() => navigateToMountTarget({ targetType: "identity" })}
                              >
                                {t("hand.consumers.gotoIdentitiesMount", "前往「身份」去挂载 →")}
                              </Button>
                            )}
                          </div>
                        }
                      />
                    ) : (
                      <EmptyState
                        center
                        title={t("hand.consumers.emptyTitle", "暂无已登记的使用方")}
                        text={t("hand.consumers.emptyText", "在「身份」创建身份或在「项目组」配置成员后，可在此查看实际生效的工具层级与冲突。")}
                        actions={
                          <Button
                            size="small"
                            variant="primary"
                            data-action="consumer-list-goto-mount"
                            onClick={() => navigateToMountTarget({ targetType: "identity" })}
                          >
                            {t("hand.consumers.gotoIdentitiesMount", "前往「身份」去挂载 →")}
                          </Button>
                        }
                      />
                    )
                  }
                />
              </>
            )
          }
          detail={
            loading && targets.length === 0 ? null : targets.length === 0 ? (
              <div className="hand-empty-center">
                <EmptyState
                  center
                  title={t("hand.consumers.detailEmptyTitle", "使用方视图")}
                  text={t("hand.consumers.detailEmptyText", "在「身份」或「项目组」挂载工具后，可在此查看每个身份或席位实际生效的工具层级与冲突诊断。")}
                  actions={
                    <Button
                      size="small"
                      variant="primary"
                      data-action="consumer-empty-mount"
                      onClick={() => navigateToMountTarget({ targetType: "identity" })}
                    >
                      {t("hand.consumers.gotoIdentitiesMount", "前往「身份」去挂载 →")}
                    </Button>
                  }
                />
              </div>
            ) : !selectedRouteId ? (
              <div className="hand-empty-center">
                <EmptyState center text={t("hand.consumers.selectHint", "从左侧选择一个使用方，查看其生效的工具层级与冲突检查。")} />
              </div>
            ) : layersError != null ? (
              <div style={{ padding: 20 }}>
                <ActionableErrorNotice
                  error={layersError}
                  overrides={handErrorOverrides()}
                  onRetry={() => void loadLayers(selectedRouteId)}
                />
              </div>
            ) : layers ? (
              <div className="sp-inspector">
                <DetailBar
                  leading={
                    <span className="hand-leading-badge hand-leading-badge--consumer" aria-hidden="true">
                      <svg className="icon"><use href="#i-users" /></svg>
                    </span>
                  }
                  title={layers.name}
                  subtitle={[
                    selectedTarget ? consumerKindLabel(selectedTarget.ref, selectedTarget.kindLabel) : undefined,
                    selectedTarget?.archived ? t("hand.consumers.archivedBadge", "已归档") : undefined,
                    t("hand.card.toolsCount", "{count} 项工具", { count: layers.resolved.tools.length }),
                    issues.length
                      ? t("hand.consumers.statusIssues", "{count} 项问题", { count: issues.length })
                      : t("hand.consumers.statusOk", "无问题"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  onBack={tier === "mobile" ? () => setMobileView("list") : undefined}
                  actions={
                    <div className="hand-consumer-detail-actions">
                      <StatusBadge tone={issues.length ? (hasErrorIssue ? "error" : "waiting") : "ok"}>
                        {issues.length
                          ? t("hand.pill.hasIssues", "{count} 项问题", { count: issues.length })
                          : t("hand.pill.healthy", "无冲突")}
                      </StatusBadge>
                      {surface === "standalone" && (layers.targetType === "group-member" || Boolean(layers.groupId)) ? (
                        <span className="sp-meta" data-standalone-group-hint="">
                          {t("hand.consumers.standaloneGroupHint", "独立窗口暂不支持直跳项目组，请在 Hikoo 主应用的「项目组 → 成员」中配置挂载。")}
                        </span>
                      ) : (
                        <Button
                          size="small"
                          variant={layers.resolved.tools.length === 0 ? "primary" : "quiet"}
                          data-action="consumer-goto-mount"
                          onClick={() => navigateToMountTarget(layers)}
                        >
                          {layers.resolved.tools.length === 0
                            ? t("hand.consumers.gotoMount", "去挂载 →")
                            : t("hand.consumers.gotoConfig", "去配置挂载 →")}
                        </Button>
                      )}
                    </div>
                  }
                />

                <div className="spc-panel hand-detail-cards">
                  <ConfigSectionCard
                    title={t("hand.consumers.resolvedTools", "生效工具清单")}
                    subtitle={t("hand.consumers.resolvedSub", "按身份、项目组共享与席位专属层级合并后的最终工具清单。")}
                    count={layers.resolved.tools.length}
                    badge={
                      <StatusBadge tone={issues.length ? (hasErrorIssue ? "error" : "waiting") : "ok"}>
                        {issues.length
                          ? t("hand.pill.hasIssues", "{count} 项问题", { count: issues.length })
                          : t("hand.pill.healthy", "无冲突")}
                      </StatusBadge>
                    }
                  >
                    <PropList
                      items={[
                        {
                          label: t("hand.consumers.propTools", "已解析工具"),
                          value: `${t("hand.card.itemsCount", "{count} 项", { count: layers.resolved.tools.length })}（${t("hand.consumers.breakdownCount", "{skills} Skill · {mcps} MCP", {
                            skills: typeof layers.skillCount === "number" ? layers.skillCount : layers.resolved.tools.filter((row) => row.kind === "skill").length,
                            mcps: typeof layers.mcpCount === "number" ? layers.mcpCount : layers.resolved.tools.filter((row) => row.kind === "mcp").length,
                          })}）`,
                        },
                        {
                          label: t("hand.consumers.propStatus", "问题状态"),
                          value: issues.length ? (
                            <StatusBadge tone={hasErrorIssue ? "error" : "waiting"}>
                              {t("hand.consumers.statusIssues", "{count} 项问题", { count: issues.length })}
                            </StatusBadge>
                          ) : (
                            <StatusBadge tone="ok">{t("hand.consumers.statusOk", "无问题")}</StatusBadge>
                          ),
                        },
                      ]}
                    />
                    {layers.resolved.tools.length > 0 ? (
                      <DataTable columns={toolColumns} rows={layers.resolved.tools} rowKey={(row) => `${row.kind}:${row.targetKey}`} />
                    ) : (
                      <div className="hand-consumer-zero-mounted">
                        <p className="sp-meta" style={{ margin: 0 }}>
                          {t("hand.consumers.noResolved", "该使用方当前未解析出任何工具。")}
                        </p>
                        {surface === "standalone" && (layers.targetType === "group-member" || Boolean(layers.groupId)) ? (
                          <p className="sp-meta" style={{ margin: 0 }} data-standalone-group-hint="">
                            {t("hand.consumers.standaloneGroupHint", "独立窗口暂不支持直跳项目组，请在 Hikoo 主应用的「项目组 → 成员」中配置挂载。")}
                          </p>
                        ) : (
                          <Button
                            size="small"
                            variant="primary"
                            data-action="consumer-empty-mount"
                            onClick={() => navigateToMountTarget(layers)}
                          >
                            {t("hand.consumers.gotoMount", "去挂载 →")}
                          </Button>
                        )}
                      </div>
                    )}
                  </ConfigSectionCard>

                  {issues.length > 0 && (
                    <ConfigSectionCard
                      tone={hasErrorIssue ? "danger" : "default"}
                      title={t("hand.consumers.issuesTitle", "问题诊断")}
                      count={issues.length}
                    >
                      <Notice
                        tone={hasErrorIssue ? "error" : "warn"}
                        text={t("hand.consumers.issuesWarn", "启动会话前，请先处理以下问题。")}
                      />
                      <DataTable
                        columns={issueColumns}
                        rows={issues}
                        rowKey={(issue, idx) => `${issue.code}-${idx}`}
                      />
                    </ConfigSectionCard>
                  )}
                </div>
              </div>
            ) : null
          }
        />
      </div>
    </div>
  );
}
