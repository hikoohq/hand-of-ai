import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ActionableErrorNotice,
  Button,
  EMPTY_FILTER_STATE,
  EmptyState,
  FilterBar,
  ListDetailLayout,
  Notice,
  originBadgeLabel,
  PaperDraftCard,
  PopoverPortal,
  WorkbenchList,
  useCardDensity,
  usePaperToast,
  useUiBridge,
  useUiLocale,
  useViewportTier,
  type FilterState,
  type ListDetailMode,
  type WorkbenchCardProps,
} from "@hikoo-core/ai-weaver-ui/react";
import {
  buildCatalogFilterFields,
  compactHarnessBadgeName,
  filterAndSortCatalogItems,
  getSortsByKind,
  getTabMeta,
  normalizeCatalogItems,
  type NormalizedCardItem,
} from "../catalog-model.js";
import {
  isReducedMotionActive,
  measureCardTargetRect,
  type ActiveFlipGhost,
  type DraftPreview,
  type PendingFlip,
} from "../draft-motion.js";
import {
  errorText,
  handErrorOverrides,
  resourceKindLabel,
  type BuiltinMcpServerInfo,
  type CatalogErrorEntry,
  type CatalogItem,
  type CombinationRecord,
  type ConfirmRequest,
  type ConsumerUsage,
  type McpDetail,
  type ResourceKind,
  type ResourceSelection,
  type SkillDetail,
} from "../hand-types.js";
import { t } from "../i18n.js";
import { findParentCombinations } from "../resource-identity-model.js";
import { BuiltinMcpDetail, BuiltinMcpSection, filterBuiltinMcps } from "./BuiltinMcpSection.js";
import { ResourceDetail, type InlineSavedMeta, type LoadedResourceDetail } from "./ResourceDetail.js";
import {
  CombinationFormPane,
  McpFormPane,
  SkillFormPane,
  type FormSavedMeta,
} from "./ResourceFormPane.js";

function defaultDraftPreview(kind: ResourceKind): DraftPreview {
  if (kind === "skill") {
    return {
      title: t("hand.draft.skillTitle", "未命名 Skill"),
      meta: t("hand.draft.skillMetaDir", "目录导入 · 待保存"),
    };
  }
  if (kind === "mcp") {
    return {
      title: t("hand.draft.mcpTitle", "未命名 MCP"),
      meta: t("hand.draft.mcpMeta", "{transport} · {target}", {
        transport: "STDIO",
        target: t("hand.draft.pending", "待保存"),
      }),
    };
  }
  return {
    title: t("hand.draft.comboTitle", "未命名组合"),
    meta: t("hand.draft.comboMeta", "{count} 项工具 · 待保存", { count: 0 }),
  };
}

const SYMLINK_BADGE_ICON = (
  <span className="paper-card-badge-icon" aria-hidden="true">
    <svg viewBox="0 0 16 16">
      <path d="M6.7 9.3 9.3 6.7" />
      <path d="M8.6 10.6 7.2 12a2.6 2.6 0 1 1-3.7-3.7l1.4-1.4" />
      <path d="M7.4 5.4 8.8 4a2.6 2.6 0 0 1 3.7 3.7l-1.4 1.4" />
    </svg>
  </span>
);

const MAPPED_BADGE_ICON = (
  <span className="paper-card-badge-icon" aria-hidden="true">
    <svg viewBox="0 0 16 16">
      <circle cx="3.5" cy="8" r="1.75" />
      <circle cx="12.5" cy="8" r="1.75" />
      <path d="M5.5 8h5" />
      <path d="M8.8 6.1 10.7 8l-1.9 1.9" />
    </svg>
  </span>
);

export interface ResourceTabViewProps {
  kind: ResourceKind;
  builtinMcps?: readonly BuiltinMcpServerInfo[];
  active: boolean;
  skills: CatalogItem[];
  mcp: CatalogItem[];
  combinations: CombinationRecord[];
  allTags: string[];
  catalogErrors: CatalogErrorEntry[];
  resourceError?: unknown;
  resourcesLoading?: boolean;
  selectedId: string | null;
  detailRefreshTick: number;
  harnessRefreshTick: number;
  mcpSecretsResetTick?: number;
  createRequestSeq: number;
  discardSignal: number;
  onSelectId: (id: string | null) => void;
  onJump: (sel: ResourceSelection) => void;
  onJumpHarnessTab?: () => void;
  onReloadResources: (options?: {
    keepDetail?: boolean;
    nextSelected?: ResourceSelection | null;
    canSelectNext?: () => boolean;
  }) => Promise<void>;
  onMcpSaved?: () => void;
  onDirtyChange: (kind: ResourceKind, dirty: boolean, label: string) => void;
  onOpenMarket?: () => void;
  onOpenPublish?: (kind: "skill" | "mcp", id: string) => void;
  onRequestConfirm: (req: ConfirmRequest) => void;
  onLaunchCombo?: (combo: { id: string; name: string }) => void;
}

export function ResourceTabView({
  kind,
  builtinMcps,
  active,
  skills,
  mcp,
  combinations,
  allTags,
  catalogErrors,
  resourceError = null,
  resourcesLoading = false,
  selectedId,
  detailRefreshTick,
  harnessRefreshTick,
  mcpSecretsResetTick,
  createRequestSeq,
  discardSignal,
  onSelectId,
  onJump,
  onJumpHarnessTab,
  onReloadResources,
  onMcpSaved,
  onDirtyChange,
  onOpenMarket,
  onOpenPublish,
  onRequestConfirm,
  onLaunchCombo,
}: ResourceTabViewProps) {
  const locale = useUiLocale();
  const bridge = useUiBridge();
  const toast = usePaperToast();
  const tier = useViewportTier();
  const meta = getTabMeta(kind);
  const kindLabel = resourceKindLabel(kind);

  const [filter, setFilter] = useState<FilterState>(() => ({ ...EMPTY_FILTER_STATE, sort: "name" }));
  const [desktopMode, setDesktopMode] = useState<ListDetailMode>("split");
  const [mobileView, setMobileView] = useState<"list" | "detail">("list");
  const [detail, setDetail] = useState<LoadedResourceDetail | null>(null);
  const [detailError, setDetailError] = useState<unknown>(null);
  const [selectedBuiltinName, setSelectedBuiltinName] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createExiting, setCreateExiting] = useState(false);
  const [createToken, setCreateToken] = useState(0);
  const [draftPreview, setDraftPreview] = useState<DraftPreview>(() => defaultDraftPreview(kind));
  const [justCreatedId, setJustCreatedId] = useState<string | null>(null);
  const [flipGhost, setFlipGhost] = useState<ActiveFlipGhost | null>(null);

  const view: ListDetailMode = tier === "mobile" ? mobileView : desktopMode;
  const { density, setDensity } = useCardDensity(view);

  const detailSeqRef = useRef(0);
  const createSeqRef = useRef(0);
  const createOpenRef = useRef(createOpen);
  createOpenRef.current = createOpen;
  const formDirtyRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);
  const justCreatedTimerRef = useRef<number | null>(null);
  const pendingFlipRef = useRef<PendingFlip | null>(null);
  const listWrapRef = useRef<HTMLDivElement | null>(null);
  const flipGhostRef = useRef<HTMLDivElement | null>(null);
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;
  const lastSelectedRef = useRef<string | null>(null);
  const prevLoadedIdRef = useRef<string | null>(null);
  const prevFilterSelectedRef = useRef<string | null>(selectedId);
  const lastCreateReqRef = useRef(createRequestSeq);
  const lastDiscardSigRef = useRef(discardSignal);

  useEffect(
    () => () => {
      createSeqRef.current += 1;
      pendingFlipRef.current = null;
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
      if (justCreatedTimerRef.current !== null) window.clearTimeout(justCreatedTimerRef.current);
    },
    [],
  );

  const handleCreateDirtyChange = useCallback(
    (dirty: boolean) => {
      if (createSeqRef.current !== createToken || !createOpenRef.current) return;
      formDirtyRef.current = dirty;
      onDirtyChange(kind, dirty, meta.createLabel);
    },
    [createToken, kind, meta.createLabel, onDirtyChange],
  );

  const handleEditDirtyChange = useCallback(
    (dirty: boolean) => {
      if (createOpenRef.current) return;
      formDirtyRef.current = dirty;
      onDirtyChange(kind, dirty, `${t("hand.action.edit", "编辑")} ${kindLabel}`);
    },
    [kind, kindLabel, onDirtyChange],
  );

  const closeCreatePane = useCallback(
    (after?: () => void) => {
      createSeqRef.current += 1;
      pendingFlipRef.current = null;
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      const finish = () => {
        setCreateOpen(false);
        setCreateExiting(false);
        formDirtyRef.current = false;
        onDirtyChange(kind, false, "");
        after?.();
      };
      if (isReducedMotionActive()) {
        finish();
        return;
      }
      setCreateExiting(true);
      exitTimerRef.current = window.setTimeout(() => {
        exitTimerRef.current = null;
        finish();
      }, 150);
    },
    [kind, onDirtyChange],
  );

  const guardUnsavedThen = useCallback(
    (action: () => void) => {
      if (createOpen && formDirtyRef.current) {
        onRequestConfirm({
          title: t("hand.confirm.discardCreateTitle", "放弃{label}草稿？", { label: meta.createLabel }),
          text: t("hand.confirm.discardCreateText", "当前表单中已有未保存内容，离开将放弃草稿并清空临时输入，确定继续吗？"),
          confirmLabel: t("hand.action.discardLeave", "放弃并离开"),
          danger: true,
          onConfirm: action,
        });
        return;
      }
      if (!createOpen && formDirtyRef.current) {
        onRequestConfirm({
          title: t("hand.confirm.discardEditTitle", "放弃对「{name}」的修改？", { name: detail?.data.name ?? kindLabel }),
          text: t("hand.confirm.discardEditText", "当前编辑表单存在未保存改动，离开将放弃修改，确定继续吗？"),
          confirmLabel: t("hand.action.discardLeave", "放弃并离开"),
          danger: true,
          onConfirm: action,
        });
        return;
      }
      action();
    },
    [createOpen, detail?.data.name, kindLabel, meta.createLabel, onRequestConfirm],
  );

  useEffect(() => {
    if (discardSignal === lastDiscardSigRef.current) return;
    lastDiscardSigRef.current = discardSignal;
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    createSeqRef.current += 1;
    pendingFlipRef.current = null;
    setCreateOpen(false);
    setCreateExiting(false);
    setFlipGhost(null);
    formDirtyRef.current = false;
    onDirtyChange(kind, false, "");
  }, [discardSignal, kind, onDirtyChange]);

  const openCreatePane = useCallback(() => {
    if (createOpen && !createExiting) {
      setDesktopMode((prev) => (prev === "list" ? "split" : prev));
      setMobileView("detail");
      return;
    }
    guardUnsavedThen(() => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      const nextToken = ++createSeqRef.current;
      setCreateToken(nextToken);
      pendingFlipRef.current = null;
      setJustCreatedId(null);
      setSelectedBuiltinName(null);
      setDraftPreview(defaultDraftPreview(kind));
      setCreateExiting(false);
      setCreateOpen(true);
      setDesktopMode((prev) => (prev === "list" ? "split" : prev));
      setMobileView("detail");
    });
  }, [createExiting, createOpen, guardUnsavedThen, kind]);

  useEffect(() => {
    if (createRequestSeq === lastCreateReqRef.current) return;
    lastCreateReqRef.current = createRequestSeq;
    openCreatePane();
  }, [createRequestSeq, openCreatePane]);

  const requestCancelCreate = useCallback(() => {
    if (!createOpen || createExiting) return;
    guardUnsavedThen(() => {
      closeCreatePane(() => {
        if (tier === "mobile") setMobileView("list");
      });
    });
  }, [closeCreatePane, createExiting, createOpen, guardUnsavedThen, tier]);

  useEffect(() => {
    if (selectedId && selectedId !== lastSelectedRef.current) {
      setSelectedBuiltinName(null);
      setMobileView("detail");
      setDesktopMode((prev) => (prev === "list" ? "split" : prev));
    } else if (!selectedId && !createOpen && !selectedBuiltinName) {
      setMobileView("list");
    }
    lastSelectedRef.current = selectedId;
  }, [createOpen, selectedBuiltinName, selectedId]);

  useEffect(() => {
    if (kind !== "mcp") setSelectedBuiltinName(null);
  }, [kind]);

  const items = useMemo(
    () => normalizeCatalogItems(kind, skills, mcp, combinations),
    [combinations, kind, locale, mcp, skills],
  );
  const filterFields = useMemo(() => buildCatalogFilterFields(kind, items), [items, kind, locale]);
  const sorts = useMemo(() => getSortsByKind(kind), [kind, locale]);
  const visibleItems = useMemo(() => filterAndSortCatalogItems(items, filter), [filter, items]);

  const visibleBuiltinMcps = useMemo(
    () => (kind === "mcp" && builtinMcps?.length ? filterBuiltinMcps(builtinMcps, filter.query) : []),
    [builtinMcps, filter.query, kind, locale],
  );
  const selectedBuiltin = useMemo(
    () =>
      kind === "mcp" && !createOpen && !selectedId && selectedBuiltinName
        ? (visibleBuiltinMcps.find((item) => item.name === selectedBuiltinName) ?? null)
        : null,
    [createOpen, kind, selectedBuiltinName, selectedId, visibleBuiltinMcps],
  );

  useEffect(() => {
    if (selectedBuiltinName && !visibleBuiltinMcps.some((item) => item.name === selectedBuiltinName)) {
      setSelectedBuiltinName(null);
    }
  }, [selectedBuiltinName, visibleBuiltinMcps]);

  const isSelectedVisible =
    !selectedId ||
    items.length === 0 ||
    formDirtyRef.current ||
    visibleItems.some((item) => item.id === selectedId);
  const effectiveSelectedId = isSelectedVisible ? selectedId : null;

  useEffect(() => {
    const selectionChanged = selectedId !== prevFilterSelectedRef.current;
    prevFilterSelectedRef.current = selectedId;
    if (!selectedId || items.length === 0) return;
    if (formDirtyRef.current) return;
    if (visibleItems.some((item) => item.id === selectedId)) return;
    if (selectionChanged && items.some((item) => item.id === selectedId)) {
      setFilter((prev) => ({ ...EMPTY_FILTER_STATE, sort: prev.sort ?? "name" }));
      return;
    }
    onSelectId(null);
  }, [items, visibleItems, selectedId, onSelectId]);

  useLayoutEffect(() => {
    const pending = pendingFlipRef.current;
    if (!pending || createOpen) return;
    if (selectedId !== pending.id) {
      pendingFlipRef.current = null;
      return;
    }
    if (!visibleItems.some((item) => item.id === pending.id)) return;
    pendingFlipRef.current = null;
    if (isReducedMotionActive()) return;
    const to = measureCardTargetRect(listWrapRef.current, pending.id);
    if (!to) return;
    setFlipGhost({ title: pending.title, meta: pending.meta, from: pending.from, to });
  }, [createOpen, selectedId, visibleItems]);

  useLayoutEffect(() => {
    if (!flipGhost) return;
    const el = flipGhostRef.current;
    if (!el || typeof el.animate !== "function") {
      setFlipGhost(null);
      return;
    }
    const dx = flipGhost.to.left - flipGhost.from.left;
    const dy = flipGhost.to.top - flipGhost.from.top;
    const sx = Math.max(0.25, flipGhost.to.width / Math.max(1, flipGhost.from.width));
    const sy = Math.max(0.4, flipGhost.to.height / Math.max(1, flipGhost.from.height));
    const anim = el.animate(
      [
        { transform: "translate3d(0, 0, 0) scale(1, 1)", opacity: 0.96 },
        { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`, opacity: 0.14 },
      ],
      { duration: 300, easing: "cubic-bezier(0.23, 1, 0.32, 1)", fill: "forwards" },
    );
    let cancelled = false;
    void anim.finished.catch(() => undefined).finally(() => {
      if (!cancelled) setFlipGhost(null);
    });
    return () => {
      cancelled = true;
      anim.cancel();
      setFlipGhost(null);
    };
  }, [flipGhost]);

  const detailRef = useRef<LoadedResourceDetail | null>(null);
  detailRef.current = detail;

  const existingSkillIds = useMemo(() => new Set(skills.map((item) => item.id)), [skills]);
  const existingMcpIds = useMemo(() => new Set(mcp.map((item) => item.id)), [mcp]);

  const loadDetail = useCallback(async (id: string) => {
    if (!bridge) return;
    const seq = ++detailSeqRef.current;
    setDetailError(null);
    try {
      const findUsage = (collection: string) =>
        bridge
          .invoke<ConsumerUsage>("tooling.consumers.find", { ref: { collection, id } })
          .catch<ConsumerUsage>(() => ({ complete: false, users: [] }));
      if (kind === "skill") {
        const [data, usage] = await Promise.all([
          bridge.invoke<SkillDetail>("ui.skills.get", { id }),
          findUsage("tool-manager.skills"),
        ]);
        if (seq !== detailSeqRef.current || selectedIdRef.current !== id) return;
        setDetail({ kind: "skill", data, usage });
      } else if (kind === "mcp") {
        const [data, usage] = await Promise.all([
          bridge.invoke<McpDetail>("ui.mcp.get", { id }),
          findUsage("tool-manager.mcp"),
        ]);
        if (seq !== detailSeqRef.current || selectedIdRef.current !== id) return;
        setDetail({ kind: "mcp", data, usage });
      } else {
        const [data, usage] = await Promise.all([
          bridge.invoke<CombinationRecord>("tooling.combinations.get", { id }),
          findUsage("tool-manager.combinations"),
        ]);
        if (seq !== detailSeqRef.current || selectedIdRef.current !== id) return;
        setDetail({ kind: "combination", data, usage });
      }
    } catch (err) {
      if (seq !== detailSeqRef.current || selectedIdRef.current !== id) return;
      const errCode =
        err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : "";
      const isSameLoadedItem =
        Boolean(detailRef.current && detailRef.current.data.id === id) && errCode !== "NOT_FOUND";
      const msg = errorText(err);
      if (isSameLoadedItem) {
        toast.push({ tone: "error", text: msg });
        return;
      }
      setDetail(null);
      setDetailError(err);
    }
  }, [bridge, kind, toast]);

  useEffect(() => {
    const idChanged = selectedId !== prevLoadedIdRef.current;
    prevLoadedIdRef.current = selectedId;
    if (!selectedId) {
      detailSeqRef.current += 1;
      setDetail(null);
      setDetailError(null);
      return;
    }
    if (idChanged) {
      setDetail(null);
      setDetailError(null);
    }
    void loadDetail(selectedId);
  }, [detailRefreshTick, loadDetail, selectedId]);

  const executeDelete = useCallback(
    async (id: string) => {
      if (!bridge) return;
      const method = kind === "skill" ? "ui.skills.delete" : kind === "mcp" ? "ui.mcp.delete" : "ui.combinations.delete";
      try {
        await bridge.invoke(method, { id });
        if (selectedId === id) {
          setMobileView("list");
          onSelectId(null);
        }
        await onReloadResources({ keepDetail: selectedId !== id });
        toast.push({ tone: "ok", text: t("hand.status.deleted", "已删除。") });
      } catch (err) {
        toast.push({ tone: "error", text: errorText(err) });
      }
    },
    [bridge, kind, onReloadResources, onSelectId, selectedId, toast],
  );

  const deleteReqSeqRef = useRef(0);
  useEffect(() => {
    deleteReqSeqRef.current += 1;
    return () => {
      deleteReqSeqRef.current += 1;
    };
  }, [kind]);

  const requestDeleteWithDialog = useCallback(
    async (id: string, name: string) => {
      if (!bridge) return;
      const reqSeq = ++deleteReqSeqRef.current;
      const collection =
        kind === "skill"
          ? "tool-manager.skills"
          : kind === "combination"
            ? "tool-manager.combinations"
            : "tool-manager.mcp";
      const usage: ConsumerUsage = await bridge
        .invoke<ConsumerUsage>("tooling.consumers.find", { ref: { collection, id } })
        .catch(() => ({ complete: false, users: [] }));
      if (reqSeq !== deleteReqSeqRef.current) return;

      const consumerParts = [
        usage.users.length > 0
          ? t("hand.confirm.affectedConsumers", "当前在用方（{count}）：{users}", {
              count: usage.users.length,
              users: usage.users.map((u) => u.name).join("、"),
            })
          : "",
        !usage.complete ? t("hand.detail.incompleteConsumers", "未能完整读取本地使用方，引用列表可能不完整。") : "",
      ];
      const source = (kind === "skill" ? skills : kind === "mcp" ? mcp : []).find((it) => it.id === id)?.harnessSource;
      if (kind === "skill") {
        const affectedCombos = findParentCombinations("skill", id, combinations);
        const parts = [
          affectedCombos.length > 0
            ? t("hand.confirm.affectedCombos", "受影响的工具组合（{count}）：{combos}", {
                count: affectedCombos.length,
                combos: affectedCombos.map((c) => c.name).join("、"),
              })
            : "",
          ...consumerParts,
          source
            ? t("hand.detail.skillNativeText", "源文件保留在原 AI 引擎目录，断开关联仅移除软链。")
            : t("hand.confirm.deleteSkillText", "删除后不可恢复，已引用它的工具组合将标记缺失。"),
        ].filter(Boolean);
        onRequestConfirm({
          title: source
            ? t("hand.confirm.unlinkSkillTitle", "断开关联 Skill「{name}」？", { name })
            : t("hand.confirm.deleteSkillTitle", "删除 Skill「{name}」？", { name }),
          text: parts.join("\n"),
          confirmLabel: source ? t("hand.action.unlink", "断开关联") : t("hand.action.confirmDelete", "确认删除"),
          danger: true,
          onConfirm: () => executeDelete(id),
        });
        return;
      }
      if (kind === "combination") {
        const parts = [
          ...consumerParts,
          t("hand.confirm.deleteComboText", "不会删除其中的 Skill 和 MCP，仅移除组合定义。"),
        ].filter(Boolean);
        onRequestConfirm({
          title: t("hand.confirm.deleteComboTitle", "删除工具组合「{name}」？", { name }),
          text: parts.join("\n"),
          confirmLabel: t("hand.action.confirmDelete", "确认删除"),
          danger: true,
          onConfirm: () => executeDelete(id),
        });
        return;
      }
      const affectedCombos = findParentCombinations("mcp", id, combinations);
      const parts = [
        affectedCombos.length > 0
          ? t("hand.confirm.affectedCombos", "受影响的工具组合（{count}）：{combos}", {
              count: affectedCombos.length,
              combos: affectedCombos.map((c) => c.name).join("、"),
            })
          : "",
        ...consumerParts,
        source
          ? t("hand.detail.mcpNativeText", "配置由原 AI 引擎只读映射，断开关联绝不修改原文件。")
          : t("hand.confirm.deleteMcpText", "删除后会同时吊销 Vault 中的加密凭据。"),
      ].filter(Boolean);
      onRequestConfirm({
        title: source
          ? t("hand.confirm.unlinkMcpTitle", "断开关联 MCP「{name}」？", { name })
          : t("hand.confirm.deleteMcpTitle", "删除 MCP「{name}」？", { name }),
        text: parts.join("\n"),
        confirmLabel: source ? t("hand.action.unlink", "断开关联") : t("hand.action.confirmDelete", "确认删除"),
        danger: true,
        onConfirm: () => executeDelete(id),
      });
    },
    [bridge, combinations, executeDelete, kind, mcp, onRequestConfirm, skills],
  );

  const handleCreateSaved = useCallback(
    async (saved: FormSavedMeta) => {
      const stillActive = () => createSeqRef.current === createToken && createOpenRef.current;
      if (kind === "mcp") onMcpSaved?.();
      if (!stillActive()) {
        await onReloadResources({ keepDetail: true });
        return;
      }
      if (!isReducedMotionActive() && saved.sourceRect && saved.sourceRect.width > 0) {
        pendingFlipRef.current = {
          id: saved.id,
          title: saved.title,
          meta: saved.meta,
          from: {
            left: saved.sourceRect.left,
            top: saved.sourceRect.top,
            width: saved.sourceRect.width,
            height: Math.min(saved.sourceRect.height, 84),
          },
        };
      }
      if (filter.query.trim() || Object.keys(filter.values).length > 0) {
        setFilter((prev) => ({ query: "", values: {}, sort: prev.sort ?? "name" }));
      }
      await onReloadResources({
        nextSelected: { kind, id: saved.id },
        canSelectNext: stillActive,
      });
      if (!stillActive()) {
        if (pendingFlipRef.current?.id === saved.id) pendingFlipRef.current = null;
        return;
      }
      formDirtyRef.current = false;
      onDirtyChange(kind, false, "");
      setCreateExiting(false);
      setCreateOpen(false);
      setJustCreatedId(saved.id);
      if (justCreatedTimerRef.current !== null) window.clearTimeout(justCreatedTimerRef.current);
      justCreatedTimerRef.current = window.setTimeout(() => {
        justCreatedTimerRef.current = null;
        if (pendingFlipRef.current?.id === saved.id) pendingFlipRef.current = null;
        setJustCreatedId(null);
      }, 550);
      setDesktopMode((prev) => (prev === "list" ? "split" : prev));
      setMobileView("detail");
      toast.push({
        tone: "ok",
        title: t("hand.toast.createdTitle", "{kind}已创建", { kind: kindLabel }),
        text: t("hand.toast.createdText", "「{title}」已保存并选中，可随时维护我的标签与配置。", { title: saved.title }),
        sound: "stamp",
      });
    },
    [createToken, filter.query, filter.values, kind, kindLabel, onDirtyChange, onMcpSaved, onReloadResources, toast],
  );

  const handleEditSaved = useCallback(
    async (saved: InlineSavedMeta) => {
      if (kind === "mcp") onMcpSaved?.();
      await onReloadResources({ keepDetail: true });
      if (selectedIdRef.current === saved.id) {
        await loadDetail(saved.id);
      }
      toast.push({
        tone: "ok",
        title: t("hand.toast.updatedTitle", "{kind}已更新", { kind: kindLabel }),
        text: t("hand.toast.updatedText", "「{title}」修改已保存。", { title: saved.title }),
        sound: "knock",
      });
    },
    [kind, kindLabel, loadDetail, onMcpSaved, onReloadResources, toast],
  );

  const toCard = (item: NormalizedCardItem): WorkbenchCardProps => {
    const tags = item.userTags;

    if (kind === "skill") {
      const sourceName = item.harnessSource?.displayName;
      const shortName = sourceName ? compactHarnessBadgeName(sourceName) : "";
      const symlinkAria = sourceName
        ? t("hand.card.symlinkFrom", "来自 {name} · 软链", { name: sourceName })
        : undefined;
      return {
        title: item.title,
        meta: item.targetId,
        status: item.warningCount
          ? { tone: "waiting", label: t("hand.card.warnings", "{count} 提示", { count: item.warningCount }) }
          : { tone: "ok", label: t("hand.card.ready", "就绪") },
        badge: sourceName ? (
          <>
            {SYMLINK_BADGE_ICON}
            <span className="paper-card-badge-text" aria-label={symlinkAria}>
              {shortName}
            </span>
          </>
        ) : (
          originBadgeLabel({ fromMarket: item.fromMarket })
        ),
        badgeTooltip: sourceName
          ? t("hand.card.symlinkTooltip", "来自 {name} · 软链，跟随原目录实时同步", { name: sourceName })
          : undefined,
        summary: item.summary,
        tags,
        metrics: [
          { label: t("hand.card.metricCombos", "所属组合"), value: item.parentCount },
          { label: t("hand.card.metricId", "标识"), value: item.targetId },
        ],
      };
    }

    if (kind === "mcp") {
      const sourceName = item.harnessSource?.displayName;
      const shortName = sourceName ? compactHarnessBadgeName(sourceName) : "";
      const mappedAria = sourceName
        ? t("hand.card.mappedFrom", "来自 {name} · 映射", { name: sourceName })
        : undefined;
      return {
        title: item.title,
        meta: `${(item.transport ?? "stdio").toUpperCase()} · ${item.targetId}`,
        status: { tone: "working", label: (item.transport ?? "stdio").toUpperCase() },
        badge: sourceName ? (
          <>
            {MAPPED_BADGE_ICON}
            <span className="paper-card-badge-text" aria-label={mappedAria}>
              {shortName}
            </span>
          </>
        ) : (
          originBadgeLabel({ fromMarket: item.fromMarket })
        ),
        badgeTooltip: sourceName
          ? t("hand.card.mappedTooltip", "来自 {name} · 映射，只读跟随原引擎配置", { name: sourceName })
          : undefined,
        summary: item.summary,
        tags,
        metrics: [
          { label: t("hand.card.metricSecrets", "凭据键"), value: item.secretCount ?? 0 },
          { label: t("hand.card.metricCombos", "所属组合"), value: item.parentCount },
        ],
      };
    }

    return {
      title: item.title,
      meta: t("hand.card.toolsCount", "{count} 项工具", { count: item.itemCount ?? 0 }),
      status: item.missingCount
        ? { tone: "waiting", label: t("hand.card.missingCount", "缺 {count} 项", { count: item.missingCount }) }
        : { tone: "ok", label: t("hand.card.itemsCount", "{count} 项", { count: item.itemCount ?? 0 }) },
      badge: originBadgeLabel({ fromMarket: item.fromMarket }),
      summary: item.summary,
      tags,
      metrics: [
        { label: "Skill", value: item.skillCount ?? 0 },
        { label: "MCP", value: item.mcpCount ?? 0 },
      ],
    };
  };

  const kindErrors = useMemo(
    () => catalogErrors.filter((e) => e.kind === kind),
    [catalogErrors, kind],
  );
  const activeDetail =
    effectiveSelectedId && detail && detail.data.id === effectiveSelectedId ? detail : null;

  const detailSwapKey = createOpen
    ? `${kind}:create:${createToken}`
    : effectiveSelectedId
      ? `${kind}:${effectiveSelectedId}`
      : selectedBuiltin
        ? `mcp:builtin:${selectedBuiltin.name}`
        : "empty";

  const renderDetailPane = () => {
    if (createOpen) {
      if (kind === "skill") {
        return (
          <SkillFormPane
            key={`create-skill:${createToken}`}
            allTags={allTags}
            existingIds={existingSkillIds}
            exiting={createExiting}
            onBack={tier === "mobile" ? requestCancelCreate : undefined}
            onCancel={requestCancelCreate}
            onDirtyChange={handleCreateDirtyChange}
            onPreviewChange={setDraftPreview}
            onSaved={handleCreateSaved}
          />
        );
      }
      if (kind === "mcp") {
        return (
          <McpFormPane
            key={`create-mcp:${createToken}`}
            allTags={allTags}
            existingIds={existingMcpIds}
            exiting={createExiting}
            onBack={tier === "mobile" ? requestCancelCreate : undefined}
            onCancel={requestCancelCreate}
            onDirtyChange={handleCreateDirtyChange}
            onPreviewChange={setDraftPreview}
            onSaved={handleCreateSaved}
          />
        );
      }
      return (
        <CombinationFormPane
          key={`create-combo:${createToken}`}
          allTags={allTags}
          skills={skills}
          mcp={mcp}
          resourcesLoading={resourcesLoading}
          exiting={createExiting}
          onBack={tier === "mobile" ? requestCancelCreate : undefined}
          onCancel={requestCancelCreate}
          onDirtyChange={handleCreateDirtyChange}
          onPreviewChange={setDraftPreview}
          onSaved={handleCreateSaved}
        />
      );
    }

    if (effectiveSelectedId) {
      if (detailError != null && detailError !== "") {
        return (
          <div style={{ padding: 20 }}>
            <ActionableErrorNotice
              error={detailError}
              overrides={handErrorOverrides()}
              onRetry={() => void loadDetail(effectiveSelectedId)}
            />
          </div>
        );
      }
      if (!activeDetail) {
        return resourcesLoading ? (
          <div className="hand-empty-center">
            <EmptyState center loading loadingText={t("hand.status.loadingDetail", "正在读取资源详情…")} />
          </div>
        ) : null;
      }
      return (
        <ResourceDetail
          key={`${activeDetail.kind}:${activeDetail.data.id}:${discardSignal}`}
          detail={activeDetail}
          active={active}
          justCreated={justCreatedId === activeDetail.data.id}
          skills={skills}
          mcp={mcp}
          combinations={combinations}
          resourcesLoading={resourcesLoading}
          allTags={allTags}
          detailRefreshTick={detailRefreshTick}
          harnessRefreshTick={harnessRefreshTick}
          mcpSecretsResetTick={mcpSecretsResetTick}
          onBack={tier === "mobile" ? () => setMobileView("list") : undefined}
          onDirtyChange={handleEditDirtyChange}
          onSaved={handleEditSaved}
          onJump={onJump}
          onJumpHarnessTab={onJumpHarnessTab}
          onRefreshCurrentMcp={async (mcpId) => {
            if (selectedIdRef.current === mcpId) await loadDetail(mcpId);
          }}
          onOpenPublish={onOpenPublish}
          onDeleteSkill={(id, name) => void requestDeleteWithDialog(id, name)}
          onDeleteMcp={(id, name) => void requestDeleteWithDialog(id, name)}
          onDeleteCombo={(id, name) => void requestDeleteWithDialog(id, name)}
          onLaunchCombo={onLaunchCombo}
        />
      );
    }

    if (selectedBuiltin) {
      return (
        <BuiltinMcpDetail
          item={selectedBuiltin}
          onBack={
            tier === "mobile"
              ? () => {
                  setSelectedBuiltinName(null);
                  setMobileView("list");
                }
              : undefined
          }
        />
      );
    }

    if (resourcesLoading) {
      return (
        <div className="hand-empty-center">
          <EmptyState center loading loadingText={t("hand.status.loadingResources", "正在读取资源…")} />
        </div>
      );
    }
    return (
      <div className="hand-empty-center">
        <EmptyState
          center
          title={meta.emptyTitle}
          text={meta.emptyText}
          actions={
            <>
              <Button size="small" variant="primary" onClick={openCreatePane}>
                {meta.createLabel}
              </Button>
              {onOpenMarket && (
                <Button size="small" data-action={`open-${kind}-market`} onClick={() => guardUnsavedThen(onOpenMarket)}>
                  {t("hand.market.installFromMarket", "从市场安装")}
                </Button>
              )}
            </>
          }
        />
      </div>
    );
  };

  const builtinMcpCount = builtinMcps?.length ?? 0;
  const listCountLabel =
    kind === "mcp" && builtinMcpCount > 0
      ? visibleItems.length === items.length
        ? `${items.length}+${builtinMcpCount}`
        : `${visibleItems.length}/${items.length}+${builtinMcpCount}`
      : visibleItems.length === items.length
        ? String(items.length)
        : `${visibleItems.length}/${items.length}`;

  return (
    <>
      <div className="paper-scroll-body hand-panel-body hand-panel-body--workbench">
        <div className="sp-instrument hand-instrument">
          <ListDetailLayout
            workbench
            persistKey={`hikoo.split.hand.${kind}`}
            resizable
            snapDistance={120}
            splitShare={tier === "tablet" ? 41 : 34}
            mode={desktopMode}
            onModeChange={setDesktopMode}
            mobileView={mobileView}
            detailSwapKey={detailSwapKey}
            detailLoading={resourcesLoading}
            detailLoadingLabel={t("hand.status.loadingDetail", "正在读取资源详情…")}
            listTitle={meta.title}
            listCount={listCountLabel}
            listActions={
              <>
                <Button
                  size="small"
                  variant="quiet"
                  iconOnly
                  data-action={`refresh-${kind}`}
                  aria-label={t("hand.action.refreshList", "刷新{title}", { title: meta.title })}
                  title={t("hand.action.refreshList", "刷新{title}", { title: meta.title })}
                  onClick={() => void onReloadResources({ keepDetail: true })}
                >
                  <svg className="icon" aria-hidden="true"><use href="#i-refresh" /></svg>
                </Button>
                {onOpenMarket && (
                  <Button size="small" data-action={`open-${kind}-market`} onClick={() => guardUnsavedThen(onOpenMarket)}>
                    {t("hand.market.installFromMarket", "从市场安装")}
                  </Button>
                )}
                <Button
                  size="small"
                  variant={items.length === 0 && visibleBuiltinMcps.length === 0 ? "quiet" : "primary"}
                  data-action={`create-${kind}`}
                  onClick={openCreatePane}
                >
                  {meta.createLabel}
                </Button>
              </>
            }
            listToolbar={
              <FilterBar
                state={filter}
                onChange={setFilter}
                fields={filterFields}
                sorts={sorts}
                resultCount={visibleItems.length + visibleBuiltinMcps.length}
                searchPlaceholder={meta.searchPlaceholder}
                density={density}
                onDensityChange={setDensity}
              />
            }
            list={
              resourceError != null && resourceError !== "" ? (
                <div className="hand-list-notice">
                  <ActionableErrorNotice
                    error={resourceError}
                    overrides={handErrorOverrides()}
                    onRetry={() => void onReloadResources({ keepDetail: true })}
                  />
                </div>
              ) : (
                <div ref={listWrapRef} className="hand-list-wrap">
                  {kindErrors.length > 0 && (
                    <div className="hand-list-notice">
                      <Notice
                        tone="warn"
                        title={t("hand.status.catalogErrors", "有 {count} 个资源文件读取异常", { count: kindErrors.length })}
                        text={kindErrors.map((e) => `${e.file}: ${e.message}`).join("；")}
                      />
                    </div>
                  )}
                  {visibleBuiltinMcps.length > 0 && (
                    <>
                      <BuiltinMcpSection
                        items={visibleBuiltinMcps}
                        selectedName={selectedBuiltin?.name ?? null}
                        onSelect={(item) => {
                          if (!createOpen && !selectedId && selectedBuiltinName === item.name) {
                            setMobileView("detail");
                            setDesktopMode((prev) => (prev === "list" ? "split" : prev));
                            return;
                          }
                          guardUnsavedThen(() => {
                            const openBuiltin = () => {
                              setJustCreatedId(null);
                              if (selectedId) onSelectId(null);
                              setSelectedBuiltinName(item.name);
                              setMobileView("detail");
                              setDesktopMode((prev) => (prev === "list" ? "split" : prev));
                            };
                            if (createOpen) closeCreatePane(openBuiltin);
                            else openBuiltin();
                          });
                        }}
                      />
                      <div className="hand-custom-section-head">
                        <span className="hand-custom-section-title">
                          {t("hand.builtinMcp.customSectionTitle", "自定义 MCP")}
                        </span>
                        <span className="hand-builtin-count">{visibleItems.length}</span>
                      </div>
                    </>
                  )}
                  <WorkbenchList
                    items={visibleItems}
                    loading={resourcesLoading}
                    loadingLabel={t("hand.status.loadingResources", "正在读取资源…")}
                    getKey={(item) => item.id}
                    card={toCard}
                    selectedKey={createOpen ? null : effectiveSelectedId}
                    justCreatedKey={justCreatedId}
                    density={density}
                    ariaLabel={meta.title}
                    draft={
                      createOpen ? (
                        <PaperDraftCard
                          title={draftPreview.title}
                          meta={draftPreview.meta}
                          exiting={createExiting}
                          onClick={() => {
                            setDesktopMode((prev) => (prev === "list" ? "split" : prev));
                            setMobileView("detail");
                          }}
                        />
                      ) : undefined
                    }
                    onOpen={(item) => {
                      if (!createOpen && selectedId === item.id) {
                        setMobileView("detail");
                        setDesktopMode((prev) => (prev === "list" ? "split" : prev));
                        return;
                      }
                      guardUnsavedThen(() => {
                        const openTarget = () => {
                          setJustCreatedId(null);
                          setSelectedBuiltinName(null);
                          setMobileView("detail");
                          setDesktopMode((prev) => (prev === "list" ? "split" : prev));
                          if (selectedId !== item.id) onSelectId(item.id);
                        };
                        if (createOpen) closeCreatePane(openTarget);
                        else openTarget();
                      });
                    }}
                    empty={
                      resourcesLoading ? (
                        <EmptyState
                          center
                          loading
                          loadingText={t("hand.status.loadingResources", "正在读取资源…")}
                        />
                      ) : items.length > 0 ? (
                        <EmptyState
                          center
                          title={t("hand.status.emptyMatch", "没有匹配的 {title}", { title: meta.title })}
                          text={t("hand.status.emptyMatchText", "试试清空搜索词或调整筛选条件。")}
                        />
                      ) : (
                        <EmptyState
                          center
                          title={t("hand.status.emptyNone", "暂无 {title}", { title: meta.title })}
                          text={t("hand.status.emptyNoneText", "点击上方「{action}」添加第一项资源。", { action: meta.createLabel })}
                          actions={
                            onOpenMarket ? (
                              <Button size="small" data-action={`open-${kind}-market`} onClick={() => guardUnsavedThen(onOpenMarket)}>
                                {t("hand.market.installFromMarket", "从市场安装")}
                              </Button>
                            ) : undefined
                          }
                        />
                      )
                    }
                  />
                </div>
              )
            }
            detail={renderDetailPane()}
          />
        </div>
      </div>
      {flipGhost && (
        <PopoverPortal>
          <div
            ref={flipGhostRef}
            className="hand-flip-ghost"
            style={{
              left: `${flipGhost.from.left}px`,
              top: `${flipGhost.from.top}px`,
              width: `${flipGhost.from.width}px`,
              height: `${flipGhost.from.height}px`,
            }}
          >
            <PaperDraftCard
              ghost
              variant={density}
              title={flipGhost.title}
              meta={flipGhost.meta}
              style={{ position: "static", width: "100%", height: "100%" }}
            />
          </div>
        </PopoverPortal>
      )}
    </>
  );
}
