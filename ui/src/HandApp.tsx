import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  MarketPanel,
  GuideTriggerButton,
  IdentityQuickLaunchDialog,
  IdentityWorkbench,
  openMarketPublishOverlay,
  PaperTabs,
  PaperToastProvider,
  ProgressiveGuidePanel,
  StandaloneSettingsPanel,
  SubPageShell,
  useHostSurface,
  usePaperToast,
  usePersistedSubView,
  useProgressiveGuideState,
  useUiBridge,
  useUiEvent,
  useUiLocale,
  useUiPreferences,
  type GuideStep,
  type IdentityQuickLaunchResult,
  type PaperTabItem,
} from "@hikoo-core/ai-weaver-ui/react";
import { CliWorkbench } from "@hikoo-core/ai-weaver-ui/terminal";
import { t } from "./i18n.js";
import { ConsumersView } from "./components/ConsumersView.js";
import { ResourceTabView } from "./components/ResourceTabView.js";
import {
  collectAllTags,
  errorText,
  resourceKindLabel,
  type BuiltinMcpListResult,
  type BuiltinMcpServerInfo,
  type CatalogErrorEntry,
  type CatalogItem,
  type CombinationRecord,
  type ConfirmRequest,
  type ListResult,
  type ResourceKind,
  type ResourceSelection,
} from "./hand-types.js";

type HandTabId = "skill" | "mcp" | "combinations" | "consumers" | "identities" | "cli-workbench" | "settings";
type HandMarketView = "none" | "skill" | "mcp";
const HAND_TABS: readonly HandTabId[] = ["skill", "mcp", "combinations", "consumers", "identities", "cli-workbench", "settings"];
const HAND_MARKET_VIEWS: readonly HandMarketView[] = ["none", "skill", "mcp"];

const TAB_FOR_KIND: Record<ResourceKind, HandTabId> = {
  skill: "skill",
  mcp: "mcp",
  combination: "combinations",
};

const KIND_FOR_TAB: Partial<Record<HandTabId, ResourceKind>> = {
  skill: "skill",
  mcp: "mcp",
  combinations: "combination",
};

export const HAND_LIST_PAGE_LIMIT = 200;
export const HAND_LIST_MAX_PAGES = 50;
export const HAND_LIST_MAX_SNAPSHOT_RETRIES = 2;

function isToolCatalogChangedConflict(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const rec = err as { code?: unknown; details?: { code?: unknown } | unknown; message?: unknown };
  const detailCode =
    rec.details && typeof rec.details === "object" ? (rec.details as { code?: unknown }).code : undefined;
  if (detailCode === "TOOL_CATALOG_CHANGED") return true;
  if (rec.code === "CONFLICT" && typeof rec.message === "string" && rec.message.includes("TOOL_CATALOG_CHANGED")) {
    return true;
  }
  return false;
}

export async function fetchAllItems(
  invoke: <T>(method: string, params?: Record<string, unknown>) => Promise<T>,
  collection: string,
): Promise<{ items: CatalogItem[]; errors: CatalogErrorEntry[]; truncated: boolean }> {
  for (let attempt = 0; attempt <= HAND_LIST_MAX_SNAPSHOT_RETRIES; attempt += 1) {
    const items: CatalogItem[] = [];
    let errors: CatalogErrorEntry[] = [];
    let cursor: string | null = null;
    let snapshotToken: string | undefined;
    let truncated = false;
    let restartFromPageZero = false;
    for (let page = 0; page < HAND_LIST_MAX_PAGES; page += 1) {
      let res: Partial<ListResult> & { snapshotToken?: string };
      try {
        res = await invoke("tooling.items.list", {
          collection,
          limit: HAND_LIST_PAGE_LIMIT,
          ...(cursor ? { cursor } : {}),
          ...(page > 0 && snapshotToken ? { snapshotToken } : {}),
        });
      } catch (err) {
        if (isToolCatalogChangedConflict(err) && attempt < HAND_LIST_MAX_SNAPSHOT_RETRIES) {
          restartFromPageZero = true;
          break;
        }
        throw err;
      }
      const returnedToken = typeof res.snapshotToken === "string" && res.snapshotToken ? res.snapshotToken : undefined;
      if (page === 0) {
        if (res.nextCursor && !returnedToken) {
          restartFromPageZero = true;
          break;
        }
        snapshotToken = returnedToken;
      } else if (!snapshotToken || returnedToken !== snapshotToken) {
        restartFromPageZero = true;
        break;
      }
      if (res.items?.length) items.push(...res.items);
      if (page === 0 && res.errors?.length) errors = res.errors;
      if (!res.nextCursor) {
        truncated = false;
        break;
      }
      cursor = res.nextCursor;
      if (page === HAND_LIST_MAX_PAGES - 1) {
        truncated = true;
      }
    }
    if (!restartFromPageZero) {
      return { items, errors, truncated };
    }
  }
  throw new Error("Catalog changed continuously during pagination; unable to obtain a consistent snapshot.");
}

export interface HandOpenDataChangedPayload {
  kind?: unknown;
  resourceKind?: unknown;
}

export interface HandDirtyFlags {
  resources: boolean;
  harness: boolean;
  consumers: boolean;
}

export function classifyHandOpenDataChange(
  payload: HandOpenDataChangedPayload | null | undefined,
): HandDirtyFlags {
  const kind = payload && typeof payload === "object" ? payload.kind : undefined;
  const resourceKind = payload && typeof payload === "object" ? payload.resourceKind : undefined;
  if (kind === undefined || kind === "harness") {
    return { resources: true, harness: true, consumers: true };
  }
  if (kind === "skill" || kind === "mcp" || kind === "combination") {
    return { resources: true, harness: false, consumers: true };
  }
  if (kind === "identity" || kind === "workspace" || kind === "secretary") {
    return { resources: false, harness: false, consumers: true };
  }
  if (
    kind === "user-tags" &&
    (resourceKind === undefined ||
      resourceKind === "skill" ||
      resourceKind === "mcp" ||
      resourceKind === "combination")
  ) {
    return { resources: true, harness: false, consumers: false };
  }
  return { resources: false, harness: false, consumers: false };
}

export function HandApp() {
  return (
    <PaperToastProvider>
      <HandAppInner />
    </PaperToastProvider>
  );
}

function HandAppInner() {
  const locale = useUiLocale();
  const bridge = useUiBridge();
  const surface = useHostSurface();
  const { preferences } = useUiPreferences();
  const toast = usePaperToast();

  const [tab, setTab] = usePersistedSubView<HandTabId>("hikoo.subview.hand.tab", HAND_TABS, "skill");
  const [marketOpenKind, setMarketOpenKind] = usePersistedSubView<HandMarketView>("hikoo.subview.hand.market", HAND_MARKET_VIEWS, "none");
  const [skills, setSkills] = useState<CatalogItem[]>([]);
  const [mcp, setMcp] = useState<CatalogItem[]>([]);
  const [builtinMcps, setBuiltinMcps] = useState<BuiltinMcpServerInfo[]>([]);
  const [combinations, setCombinations] = useState<CombinationRecord[]>([]);
  const [catalogErrors, setCatalogErrors] = useState<CatalogErrorEntry[]>([]);
  const [resourceError, setResourceError] = useState<unknown>(null);
  const [resourcesLoading, setResourcesLoading] = useState(true);
  const [lastSync, setLastSync] = useState<Date | null>(null);

  const [selectedByKind, setSelectedByKind] = useState<Record<ResourceKind, string | null>>({
    skill: null,
    mcp: null,
    combination: null,
  });
  const [createRequestByKind, setCreateRequestByKind] = useState<Record<ResourceKind, number>>({
    skill: 0,
    mcp: 0,
    combination: 0,
  });
  const [discardSignalByKind, setDiscardSignalByKind] = useState<Record<ResourceKind, number>>({
    skill: 0,
    mcp: 0,
    combination: 0,
  });
  const [focusRequestByKind, setFocusRequestByKind] = useState<Record<ResourceKind, number>>({
    skill: 0,
    mcp: 0,
    combination: 0,
  });
  const [detailRefreshTick, setDetailRefreshTick] = useState(0);
  const [mcpSecretsResetTick, setMcpSecretsResetTick] = useState(0);
  const [consumersRefreshTick, setConsumersRefreshTick] = useState(0);
  const [harnessRefreshTick, setHarnessRefreshTick] = useState(0);

  const [confirmState, setConfirmState] = useState<{ req: ConfirmRequest; open: boolean } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [launchCombo, setLaunchCombo] = useState<{ id: string; name: string } | null>(null);
  const [cliRunningCount, setCliRunningCount] = useState(0);
  const [cliFocusTerminalId, setCliFocusTerminalId] = useState<string | null>(null);

  const resourceLoadSeqRef = useRef(0);
  const navSeqRef = useRef(0);
  const hasLoadedResourcesRef = useRef(false);
  const pendingSelectedRef = useRef<{ selection: ResourceSelection; canSelect?: () => boolean } | null>(null);
  const selectedRef = useRef(selectedByKind);
  selectedRef.current = selectedByKind;
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const shellVisibleRef = useRef(
    typeof document === "undefined" || document.documentElement.dataset.spViewHidden !== "true",
  );
  const documentHiddenRef = useRef(typeof document !== "undefined" && document.hidden === true);
  const viewVisibleRef = useRef(shellVisibleRef.current && !documentHiddenRef.current);
  const hiddenDirtyRef = useRef<HandDirtyFlags>({ resources: false, harness: false, consumers: false });
  const staleResourcesRef = useRef(false);
  const dirtyByKindRef = useRef<Record<ResourceKind, { dirty: boolean; label: string }>>({
    skill: { dirty: false, label: "" },
    mcp: { dirty: false, label: "" },
    combination: { dirty: false, label: "" },
  });

  const activeModal = confirmState?.open ? "confirm" : null;
  const modalOpen = activeModal !== null;
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const wasModalOpenRef = useRef(false);

  useEffect(() => {
    document.documentElement.lang = preferences.locale || "zh-CN";
  }, [preferences.locale]);

  useEffect(() => {
    if (activeModal) {
      wasModalOpenRef.current = true;
      const selector =
        activeModal === "confirm"
          ? ".sp-confirm-actions button"
          : ".paper-drawer input:not([type=hidden]), .paper-drawer .paper-select-trigger, .paper-drawer .sp-form-actions button";
      document.querySelector<HTMLElement>(selector)?.focus();
    } else if (wasModalOpenRef.current) {
      wasModalOpenRef.current = false;
      const prev = lastFocusRef.current;
      if (prev?.isConnected) prev.focus();
    }
  }, [activeModal]);

  const setKindSelection = useCallback((kind: ResourceKind, id: string | null) => {
    if (pendingSelectedRef.current?.selection.kind === kind) pendingSelectedRef.current = null;
    setSelectedByKind((prev) => (prev[kind] === id ? prev : { ...prev, [kind]: id }));
  }, []);

  const handleKindDirtyChange = useCallback((kind: ResourceKind, dirty: boolean, label: string) => {
    dirtyByKindRef.current[kind] = { dirty, label };
  }, []);

  const requestConfirm = useCallback((req: ConfirmRequest) => {
    setConfirmState({ req, open: true });
  }, []);

  const guardCurrentTabDirty = useCallback(
    (action: () => void) => {
      const currentKind = KIND_FOR_TAB[tabRef.current];
      const info = currentKind ? dirtyByKindRef.current[currentKind] : null;
      if (currentKind && info?.dirty) {
        requestConfirm({
          title: t("hand.confirm.discardTabTitle", "放弃「{label}」未保存内容？", {
            label: info.label || resourceKindLabel(currentKind),
          }),
          text: t("hand.confirm.discardTabText", "当前页签存在未保存的表单改动，切换页签将放弃草稿，确定继续吗？"),
          confirmLabel: t("hand.action.discardSwitch", "放弃并切换"),
          danger: true,
          onConfirm: () => {
            dirtyByKindRef.current[currentKind] = { dirty: false, label: "" };
            setDiscardSignalByKind((prev) => ({ ...prev, [currentKind]: prev[currentKind] + 1 }));
            action();
          },
        });
        return;
      }
      action();
    },
    [requestConfirm],
  );

  const loadResources = useCallback(
    async (options: {
      keepDetail?: boolean;
      nextSelected?: ResourceSelection | null;
      canSelectNext?: () => boolean;
      throwOnError?: boolean;
    } = {}) => {
      if (!bridge) {
        setResourcesLoading(false);
        return;
      }
      if (options.nextSelected) {
        pendingSelectedRef.current = { selection: options.nextSelected, canSelect: options.canSelectNext };
      }
      const seq = ++resourceLoadSeqRef.current;
      setResourceError(null);
      if (!hasLoadedResourcesRef.current) setResourcesLoading(true);
      try {
        const [skillSettled, mcpSettled, comboSettled, builtinSettled] = await Promise.allSettled([
          fetchAllItems((m, p) => bridge.invoke(m, p), "tool-manager.skills"),
          fetchAllItems((m, p) => bridge.invoke(m, p), "tool-manager.mcp"),
          bridge.invoke<{ combinations: CombinationRecord[]; errors?: CatalogErrorEntry[] }>("tooling.combinations.list", {}),
          bridge.invoke<BuiltinMcpListResult>("ui.mcp.builtin.list", {}),
        ]);
        if (seq !== resourceLoadSeqRef.current) return;
        const loadFailures: string[] = [];
        const rejectedReasons: unknown[] = [];
        const nextSkills = skillSettled.status === "fulfilled" ? skillSettled.value.items : null;
        const nextMcp = mcpSettled.status === "fulfilled" ? mcpSettled.value.items : null;
        const nextCombos = comboSettled.status === "fulfilled" ? (comboSettled.value.combinations ?? []) : null;
        const nextBuiltin =
          builtinSettled.status === "fulfilled" && Array.isArray(builtinSettled.value?.items)
            ? builtinSettled.value.items
            : null;
        if (skillSettled.status === "rejected") {
          loadFailures.push(
            t("hand.list.loadFailedItem", "{kind}：{error}", {
              kind: t("hand.kind.skill", "Skill"),
              error: errorText(skillSettled.reason),
            }),
          );
          rejectedReasons.push(skillSettled.reason);
        }
        if (mcpSettled.status === "rejected") {
          loadFailures.push(
            t("hand.list.loadFailedItem", "{kind}：{error}", {
              kind: t("hand.kind.mcp", "MCP"),
              error: errorText(mcpSettled.reason),
            }),
          );
          rejectedReasons.push(mcpSettled.reason);
        }
        if (comboSettled.status === "rejected") {
          loadFailures.push(
            t("hand.list.loadFailedItem", "{kind}：{error}", {
              kind: t("hand.kind.comboShort", "组合"),
              error: errorText(comboSettled.reason),
            }),
          );
          rejectedReasons.push(comboSettled.reason);
        }
        if (nextSkills) setSkills(nextSkills);
        if (nextMcp) setMcp(nextMcp);
        if (nextCombos) setCombinations(nextCombos);
        if (nextBuiltin) setBuiltinMcps(nextBuiltin);
        if (nextSkills || nextMcp || nextCombos) hasLoadedResourcesRef.current = true;
        setCatalogErrors([
          ...(skillSettled.status === "fulfilled" ? skillSettled.value.errors : []),
          ...(mcpSettled.status === "fulfilled" ? mcpSettled.value.errors : []),
          ...(comboSettled.status === "fulfilled" ? (comboSettled.value.errors ?? []) : []),
        ]);
        const truncatedKinds: string[] = [];
        if (skillSettled.status === "fulfilled" && skillSettled.value.truncated) truncatedKinds.push("Skill");
        if (mcpSettled.status === "fulfilled" && mcpSettled.value.truncated) truncatedKinds.push("MCP");
        if (truncatedKinds.length > 0) {
          toast.push({
            id: "hand-list-truncated",
            tone: "warn",
            text: t(
              "hand.list.truncatedWarn",
              "{kinds} 条目超过单次加载上限（{limit} 条），仅展示前 {limit} 条；请通过搜索或筛选缩小范围。",
              { kinds: truncatedKinds.join(" / "), limit: HAND_LIST_PAGE_LIMIT * HAND_LIST_MAX_PAGES },
            ),
          });
        }
        if (loadFailures.length > 0) {
          const message = loadFailures.join(t("hand.list.loadFailedSep", "；"));
          if (options.throwOnError) throw new Error(message);
          if (hasLoadedResourcesRef.current) {
            toast.push({ tone: "error", text: message });
          } else {
            setResourceError(rejectedReasons.length === 1 ? rejectedReasons[0] : message);
          }
        }
        setLastSync(new Date());

        const pending = pendingSelectedRef.current;
        pendingSelectedRef.current = null;
        const wanted =
          pending && (!pending.canSelect || pending.canSelect())
            ? pending.selection
            : null;
        const cur: Record<ResourceKind, string | null> = wanted
          ? { ...selectedRef.current, [wanted.kind]: wanted.id }
          : selectedRef.current;
        const pruned: Record<ResourceKind, string | null> = {
          skill: cur.skill && (!nextSkills || nextSkills.some((s) => s.id === cur.skill)) ? cur.skill : null,
          mcp: cur.mcp && (!nextMcp || nextMcp.some((m) => m.id === cur.mcp)) ? cur.mcp : null,
          combination: cur.combination && (!nextCombos || nextCombos.some((c) => c.id === cur.combination)) ? cur.combination : null,
        };
        selectedRef.current = pruned;
        setSelectedByKind(pruned);
        if (options.keepDetail !== false) setDetailRefreshTick((n) => n + 1);
      } catch (err) {
        if (seq !== resourceLoadSeqRef.current) return;
        const message = errorText(err);
        if (hasLoadedResourcesRef.current) {
          toast.push({ tone: "error", text: message });
        } else {
          setResourceError(err);
        }
        if (options.throwOnError) throw err;
      } finally {
        if (seq === resourceLoadSeqRef.current) setResourcesLoading(false);
      }
    },
    [bridge, toast],
  );

  useEffect(() => {
    void loadResources();
  }, [loadResources]);

  const flushHiddenDirty = useCallback((forceOnShellShow = false) => {
    const nextVisible = shellVisibleRef.current && !documentHiddenRef.current;
    viewVisibleRef.current = nextVisible;
    if (!nextVisible && !forceOnShellShow) return;
    const dirty = hiddenDirtyRef.current;
    if (!dirty.resources && !dirty.harness && !dirty.consumers) return;
    const { resources, harness, consumers } = dirty;
    dirty.resources = false;
    dirty.harness = false;
    dirty.consumers = false;
    const currentKind = KIND_FOR_TAB[tabRef.current];
    let refreshedResources = false;
    if (resources) {
      if (currentKind) {
        refreshedResources = true;
        staleResourcesRef.current = false;
        void loadResources();
      } else {
        staleResourcesRef.current = true;
      }
    }
    if (harness) {
      setHarnessRefreshTick((n) => n + 1);
    }
    if (consumers) {
      if (tabRef.current === "consumers") {
        setConsumersRefreshTick((n) => n + 1);
      } else if (!refreshedResources && currentKind && selectedRef.current[currentKind]) {
        setDetailRefreshTick((n) => n + 1);
      }
    }
  }, [loadResources]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const syncDocumentVisibility = () => {
      documentHiddenRef.current = document.hidden === true;
      flushHiddenDirty(false);
    };
    document.addEventListener("visibilitychange", syncDocumentVisibility);
    return () => document.removeEventListener("visibilitychange", syncDocumentVisibility);
  }, [flushHiddenDirty]);

  useUiEvent<HandOpenDataChangedPayload>("opendata.changed", (payload) => {
    const impact = classifyHandOpenDataChange(payload);
    if (!impact.resources && !impact.harness && !impact.consumers) return;
    if (!viewVisibleRef.current) {
      if (impact.resources) hiddenDirtyRef.current.resources = true;
      if (impact.harness) hiddenDirtyRef.current.harness = true;
      if (impact.consumers) hiddenDirtyRef.current.consumers = true;
      return;
    }
    const currentKind = KIND_FOR_TAB[tabRef.current];
    let refreshedResources = false;
    if (impact.resources) {
      if (currentKind) {
        refreshedResources = true;
        staleResourcesRef.current = false;
        void loadResources();
      } else {
        staleResourcesRef.current = true;
      }
    }
    if (impact.harness) {
      setHarnessRefreshTick((n) => n + 1);
    }
    if (impact.consumers) {
      if (tabRef.current === "consumers") {
        setConsumersRefreshTick((n) => n + 1);
      } else if (!refreshedResources && currentKind && selectedRef.current[currentKind]) {
        setDetailRefreshTick((n) => n + 1);
      }
    }
  });

  useUiEvent<{ visible?: boolean }>("shell.visibility", (payload) => {
    const nextShellVisible = payload?.visible !== false;
    shellVisibleRef.current = nextShellVisible;
    flushHiddenDirty(nextShellVisible);
  });

  const handleTabChange = useCallback(
    (nextId: string) => {
      const next = nextId as HandTabId;
      if (next === tabRef.current && marketOpenKind === "none") return;
      const navSeq = ++navSeqRef.current;
      guardCurrentTabDirty(() => {
        if (navSeq !== navSeqRef.current) return;
        setMarketOpenKind("none");
        setTab(next);
        if (next === "skill" || next === "mcp" || next === "combinations") {
          const keepDetail = staleResourcesRef.current;
          staleResourcesRef.current = false;
          void loadResources({ keepDetail });
        } else if (next === "consumers") setConsumersRefreshTick((n) => n + 1);
      });
    },
    [guardCurrentTabDirty, loadResources, marketOpenKind, setMarketOpenKind, setTab],
  );

  const handleJumpResource = useCallback(
    (sel: ResourceSelection, expectedNavSeq?: number) => {
      const navSeq = expectedNavSeq ?? ++navSeqRef.current;
      if (navSeq !== navSeqRef.current) return;
      const targetTab = TAB_FOR_KIND[sel.kind];
      const currentKind = KIND_FOR_TAB[tabRef.current];
      const executeJump = () => {
        if (navSeq !== navSeqRef.current) return;
        const sameSelection = selectedRef.current[sel.kind] === sel.id;
        staleResourcesRef.current = false;
        setMarketOpenKind("none");
        setKindSelection(sel.kind, sel.id);
        setFocusRequestByKind((prev) => ({ ...prev, [sel.kind]: prev[sel.kind] + 1 }));
        setTab(targetTab);
        if (sameSelection) setDetailRefreshTick((n) => n + 1);
        void loadResources({ keepDetail: false, nextSelected: sel });
      };
      const guardTargetThenJump = () => {
        if (navSeq !== navSeqRef.current) return;
        const targetDirty = dirtyByKindRef.current[sel.kind];
        if (targetDirty?.dirty) {
          requestConfirm({
            title: t("hand.confirm.discardTabTitle", "放弃「{label}」未保存内容？", {
              label: targetDirty.label || resourceKindLabel(sel.kind),
            }),
            text: t("hand.confirm.discardTabText", "当前页签存在未保存的表单改动，切换页签将放弃草稿，确定继续吗？"),
            confirmLabel: t("hand.action.discardSwitch", "放弃并切换"),
            danger: true,
            onConfirm: () => {
              dirtyByKindRef.current[sel.kind] = { dirty: false, label: "" };
              setDiscardSignalByKind((prev) => ({ ...prev, [sel.kind]: prev[sel.kind] + 1 }));
              executeJump();
            },
          });
          return;
        }
        executeJump();
      };
      const leavingResource =
        targetTab !== tabRef.current ||
        selectedRef.current[sel.kind] !== sel.id ||
        Boolean(currentKind && dirtyByKindRef.current[currentKind]?.dirty);
      if (leavingResource) guardCurrentTabDirty(guardTargetThenJump);
      else guardTargetThenJump();
    },
    [guardCurrentTabDirty, loadResources, requestConfirm, setKindSelection, setMarketOpenKind, setTab],
  );

  useUiEvent<{ itemId?: string; tab?: string }>("shell.focus", (focus) => {
    if (!focus) return;
    if (!focus.itemId) {
      if (focus.tab === "skill" || focus.tab === "mcp" || focus.tab === "combinations" || focus.tab === "consumers") {
        handleTabChange(focus.tab);
      }
      return;
    }
    if (focus.tab === "skill" || focus.tab === "mcp" || focus.tab === "combination") {
      const navSeq = ++navSeqRef.current;
      const kind = focus.tab as ResourceKind;
      const itemId = focus.itemId;
      void loadResources().then(() => {
        if (navSeq !== navSeqRef.current) return;
        handleJumpResource({ kind, id: itemId }, navSeq);
      });
    }
  });

  const triggerCreate = useCallback(
    (kind: ResourceKind) => {
      const navSeq = ++navSeqRef.current;
      const targetTab = TAB_FOR_KIND[kind];
      const open = () => {
        if (navSeq !== navSeqRef.current) return;
        setMarketOpenKind("none");
        setTab(targetTab);
        setCreateRequestByKind((prev) => ({ ...prev, [kind]: prev[kind] + 1 }));
      };
      guardCurrentTabDirty(open);
    },
    [guardCurrentTabDirty, setMarketOpenKind, setTab],
  );

  const handleOpenPublish = useCallback(
    (kind: "skill" | "mcp", id: string) => {
      if (surface === "standalone") return;
      void openMarketPublishOverlay(bridge, {
        mode: kind,
        localId: id,
        allowedTypes: [kind],
        returnPageId: "plugin-hikoo-hand-of-ai",
        onFallback: () => {
          toast.push({
            tone: "warn",
            text: t("hand.publish.overlayUnavailable", "官方市场插件未启用，无法打开发布窗口。"),
          });
        },
      });
    },
    [bridge, surface, toast],
  );

  const allTags = useMemo(() => collectAllTags(skills, mcp, combinations), [skills, mcp, combinations]);

  const handleConfirmSubmit = useCallback(async () => {
    if (!confirmState?.open || confirmBusy) return;
    setConfirmBusy(true);
    try {
      await confirmState.req.onConfirm();
      setConfirmState((prev) => (prev ? { ...prev, open: false } : null));
    } finally {
      setConfirmBusy(false);
    }
  }, [confirmBusy, confirmState]);

  const handleMcpSaved = useCallback(() => {
    setMcpSecretsResetTick((n) => n + 1);
  }, []);

  const handleIdentityLaunched = useCallback(
    (result: IdentityQuickLaunchResult) => {
      if (result.mode === "desktop") {
        const name = result.identityName || result.identityRef.identity || result.identityRef.harness || "Desktop";
        toast.push({
          tone: "ok",
          title: t("hand.launch.desktopTitle", "已打开原生桌面端"),
          text:
            result.directoryApplied === false
              ? t("hand.launch.desktopMainDone", "已打开「{name}」原生桌面端主窗口（该桌面端暂不支持直接定位目录）。", { name })
              : t("hand.launch.desktopDone", "已在原生桌面端打开「{name}」。", { name }),
        });
        return;
      }
      if (result.mode !== "embedded") return;
      if (surface === "standalone") {
        if (result.terminalId) setCliFocusTerminalId(result.terminalId);
        setTab("cli-workbench");
      } else {
        void bridge
          ?.invoke("shell.navigate", {
            pageId: "cli-workbench",
            ...(result.terminalId ? { itemId: result.terminalId } : {}),
          })
          .catch(() => undefined);
      }
    },
    [bridge, surface, toast],
  );

  const sharedCatalogProps = {
    skills,
    mcp,
    builtinMcps,
    combinations,
    allTags,
    catalogErrors,
    resourceError,
    resourcesLoading,
    detailRefreshTick,
    harnessRefreshTick,
    onJump: handleJumpResource,
    onJumpHarnessTab: () => handleTabChange("identities"),
    onReloadResources: loadResources,
    onMcpSaved: handleMcpSaved,
    onDirtyChange: handleKindDirtyChange,
    onOpenPublish: surface !== "standalone" ? handleOpenPublish : undefined,
    onRequestConfirm: requestConfirm,
    onLaunchCombo: (combo: { id: string; name: string }) => setLaunchCombo(combo),
  };

  const renderCategoryMarket = (kind: "skill" | "mcp") => (
    <SubPageShell
      className="hand-market-subpage"
      backLabel={
        kind === "skill"
          ? t("hand.market.backToSkill", "返回 Skill")
          : t("hand.market.backToMcp", "返回 MCP")
      }
      onBack={() => setMarketOpenKind("none")}
      title={
        kind === "skill"
          ? t("hand.market.skillTitle", "Skill 市场")
          : t("hand.market.mcpTitle", "MCP 市场")
      }
    >
      <MarketPanel
        bookmark={kind}
        active={marketOpenKind === kind}
        surface={surface}
        onInstalled={async (result) => {
          if (!bridge) throw new Error(t("hand.market.bridgeMissing", "无法连接工具服务。"));
          const targets = result.target.targets.filter((target) => target.kind === kind);
          if (!targets.length) throw new Error(t("hand.market.noLocalTargets", "采用回执中没有本机资源。"));
          const collection = kind === "skill" ? "tool-manager.skills" : "tool-manager.mcp";
          for (const target of targets) {
            const detail = await bridge.invoke<{ item: CatalogItem }>("tooling.items.get", { collection, id: target.id });
            if (detail.item.id !== target.id) throw new Error(t("hand.market.targetMismatch", "本机资源与采用回执不符。"));
          }
          try {
            await loadResources({ throwOnError: true });
          } catch {
            toast.push({
              tone: "warn",
              title: t("hand.market.installRefreshWarnTitle", "已安装，但本地列表刷新失败"),
              text: t("hand.market.installRefreshWarnText", "资源已写入本机，请手动刷新本地列表查看最新状态。"),
            });
          }
        }}
        onViewLocal={(target) => {
          if (target.kind === kind) handleJumpResource({ kind, id: target.id });
        }}
        onUninstallLocal={async (target) => {
          if (!bridge) throw new Error(t("hand.market.bridgeMissing", "无法连接工具服务。"));
          if (target.kind !== kind) throw new Error(t("hand.market.unexpectedTarget", "采用回执未返回 Skill 或 MCP。"));
          await bridge.invoke("market.uninstall", { type: kind, localId: target.id });
          setSelectedByKind((prev) => (prev[kind] === target.id ? { ...prev, [kind]: null } : prev));
          try {
            await loadResources({ throwOnError: true });
          } catch {
            toast.push({
              tone: "warn",
              title: t("hand.market.uninstallRefreshWarnTitle", "已卸载，但本地列表刷新失败"),
              text: t("hand.market.uninstallRefreshWarnText", "「{id}」已删除，请手动刷新本地列表查看最新状态。", { id: target.id }),
            });
          }
        }}
        renderPostInstallActions={(pkg) => (
          <>
            {pkg.targets
              .filter((target) => target.kind === kind)
              .map((target) => (
                <Button
                  key={`hand-local-${target.kind}-${target.id}`}
                  size="small"
                  variant="primary"
                  onClick={() => handleJumpResource({ kind, id: target.id })}
                >
                  {t("hand.market.viewLocalBtn", "前往工具查看")}
                </Button>
              ))}
            {surface !== "standalone" && (
              <Button
                size="small"
                variant="quiet"
                onClick={() => {
                  void bridge?.invoke("shell.navigate", { pageId: "written-chat", section: "chat" }).catch(() => undefined);
                }}
              >
                {t("hand.market.goChat", "去对话中使用")}
              </Button>
            )}
          </>
        )}
      />
    </SubPageShell>
  );

  const tabs: PaperTabItem[] = [
    {
      id: "skill",
      label: t("hand.tab.skill", "Skill"),
      icon: <svg className="icon" aria-hidden="true"><use href="#i-book" /></svg>,
      content: (
        <ResourceTabView
          {...sharedCatalogProps}
          kind="skill"
          active={tab === "skill" && marketOpenKind === "none"}
          selectedId={selectedByKind.skill}
          createRequestSeq={createRequestByKind.skill}
          discardSignal={discardSignalByKind.skill}
          focusRequestSeq={focusRequestByKind.skill}
          onOpenMarket={() => {
            setTab("skill");
            setMarketOpenKind("skill");
          }}
          onSelectId={(id) => setKindSelection("skill", id)}
        />
      ),
    },
    {
      id: "mcp",
      label: t("hand.tab.mcp", "MCP"),
      icon: <svg className="icon" aria-hidden="true"><use href="#i-plug" /></svg>,
      content: (
        <ResourceTabView
          {...sharedCatalogProps}
          kind="mcp"
          active={tab === "mcp" && marketOpenKind === "none"}
          selectedId={selectedByKind.mcp}
          mcpSecretsResetTick={mcpSecretsResetTick}
          createRequestSeq={createRequestByKind.mcp}
          discardSignal={discardSignalByKind.mcp}
          focusRequestSeq={focusRequestByKind.mcp}
          onOpenMarket={() => {
            setTab("mcp");
            setMarketOpenKind("mcp");
          }}
          onSelectId={(id) => setKindSelection("mcp", id)}
        />
      ),
    },
    {
      id: "combinations",
      label: t("hand.tab.combinations", "工具组合"),
      icon: <svg className="icon" aria-hidden="true"><use href="#i-layers" /></svg>,
      content: (
        <ResourceTabView
          {...sharedCatalogProps}
          kind="combination"
          active={tab === "combinations"}
          selectedId={selectedByKind.combination}
          createRequestSeq={createRequestByKind.combination}
          discardSignal={discardSignalByKind.combination}
          focusRequestSeq={focusRequestByKind.combination}
          onSelectId={(id) => setKindSelection("combination", id)}
        />
      ),
    },
    {
      id: "consumers",
      label: t("hand.tab.consumers", "使用方"),
      icon: <svg className="icon" aria-hidden="true"><use href="#i-users" /></svg>,
      content: (
        <ConsumersView
          refreshTick={consumersRefreshTick}
          surface={surface}
          onJumpResource={handleJumpResource}
          onJumpIdentities={() => handleTabChange("identities")}
        />
      ),
    },
    {
      id: "identities",
      label: t("hand.tab.identities", "身份"),
      icon: <svg className="icon" aria-hidden="true"><use href="#i-id-card" /></svg>,
      align: "end",
      standaloneOnly: true,
      content: (
        <div className="paper-scroll-body hand-panel-body hand-panel-body--workbench">
          <div className="sp-instrument hand-instrument">
            <IdentityWorkbench
              surface="standalone"
              active={tab === "identities"}
              onLaunched={handleIdentityLaunched}
              onChanged={() => setHarnessRefreshTick((n) => n + 1)}
            />
          </div>
        </div>
      ),
    },
    {
      id: "cli-workbench",
      label: t("hand.tab.cliWorkbench", "CLI 工作台"),
      icon: <svg className="icon" aria-hidden="true"><use href="#i-terminal" /></svg>,
      badge: cliRunningCount > 0 ? cliRunningCount : undefined,
      align: "end",
      standaloneOnly: true,
      content: (
        <div className="hand-panel-body hand-panel-body--cli">
          <CliWorkbench
            surface="standalone"
            active={tab === "cli-workbench"}
            focusTerminalId={cliFocusTerminalId}
            onRunningCountChange={setCliRunningCount}
          />
        </div>
      ),
    },
    {
      id: "settings",
      label: t("hand.tab.settings", "设置"),
      icon: <svg className="icon" aria-hidden="true"><use href="#i-sliders" /></svg>,
      align: "end",
      standaloneOnly: true,
      content: <StandaloneSettingsPanel className="hand-panel-body" />,
    },
  ];

  const handEmpty = lastSync !== null && skills.length === 0 && mcp.length === 0 && combinations.length === 0;
  const guide = useProgressiveGuideState("hikoo.guide.hand", handEmpty);
  const hasNativeAsset = skills.some((s) => Boolean(s.harnessSource)) || mcp.some((m) => Boolean(m.harnessSource));
  const hasMarketAsset =
    skills.some((s) => Boolean(s.fromMarket)) ||
    mcp.some((m) => Boolean(m.fromMarket)) ||
    combinations.some((c) => Boolean(c.fromMarket));

  const guideSteps = useMemo<GuideStep[]>(
    () => [
      {
        id: "native",
        title: t("hand.guide.s.nativeTitle", "共用已装工具里的 Skills 和 MCP"),
        detail: t(
          "hand.guide.s.nativeDetail",
          "你在 Claude Code 等工具里装过的 Skills 和 MCP，打开共享后其他 AI 工具也能用；只读取，不改原文件。",
        ),
        status: hasNativeAsset ? "ready" : "pending",
        actionLabel:
          surface === "standalone"
            ? t("hand.guide.s.nativeActionStandalone", "前往本机引擎")
            : t("hand.guide.s.nativeActionEmbedded", "前往 身份"),
        onAction: () => {
          if (surface === "standalone") {
            handleTabChange("identities");
          } else {
            void bridge?.invoke("shell.navigate", { pageId: "plugin-hikoo-path-of-ai" }).catch(() => undefined);
          }
        },
      },
      {
        id: "market",
        title: t("hand.guide.s.marketTitle", "从市场下载现成的 Skills"),
        detail: t(
          "hand.guide.s.marketDetail",
          "按用途挑选 Skills 或工具组合，下载后可以随时修改。",
        ),
        status: hasMarketAsset ? "ready" : "pending",
        actionLabel: t("hand.guide.s.marketAction", "前往市场"),
        onAction: () => {
          guardCurrentTabDirty(() => {
            setTab("skill");
            setMarketOpenKind("skill");
          });
        },
      },
      {
        id: "combo",
        title: t("hand.guide.s.comboTitle", "把常用的打包成组合"),
        detail: t(
          "hand.guide.s.comboDetail",
          "把常用的 Skills 和 MCP 打包成一组，一次挂到某个身份或项目组上。",
        ),
        status: combinations.length > 0 ? "ready" : "pending",
        actionLabel: t("hand.form.comboCreateTitle", "新建工具组合"),
        onAction: () => triggerCreate("combination"),
      },
    ],
    [bridge, combinations.length, guardCurrentTabDirty, handleTabChange, hasMarketAsset, hasNativeAsset, locale, surface, triggerCreate],
  );

  const guideBand = guide.open ? (
    <ProgressiveGuidePanel
      storageKey="hikoo.guide.hand"
      title={t("hand.guide.title", "工具 · 速查指引")}
      subtitle={t(
        "hand.guide.sub",
        "Skill 是教 AI 做事的说明书，MCP 让 AI 能连上外部工具和数据。在这里管理它们，让多个 AI 工具共用。",
      )}
      open={guide.open}
      onOpenChange={guide.setOpen}
      hideCollapsedBar
      compact
      questions={[]}
      steps={guideSteps}
    />
  ) : null;

  const tabsWithGuide = tabs.map((item) => ({
    ...item,
    content: (
      <>
        {tab === item.id ? guideBand : null}
        {item.content}
      </>
    ),
  }));

  return (
    <>
      <main
        className="hand-root"
        id="hand-page"
        data-dialog-inert-root=""
        onFocusCapture={(event) => {
          if (!modalOpen && event.target instanceof HTMLElement) {
            lastFocusRef.current = event.target;
          }
        }}
      >
        {marketOpenKind !== "none" ? (
          renderCategoryMarket(marketOpenKind)
        ) : (
          <PaperTabs
            className="hand-tabgroup"
            ariaLabel={t("hand.nav.aria", "工具导航")}
            tabs={tabsWithGuide}
            activeId={tab}
            onChange={handleTabChange}
            trailing={<GuideTriggerButton open={guide.open} onToggle={guide.toggle} attention={handEmpty} />}
          />
        )}
      </main>

      <ConfirmDialog
        open={Boolean(confirmState?.open)}
        title={confirmState?.req.title}
        text={confirmState?.req.text}
        confirmLabel={confirmState?.req.confirmLabel}
        danger={confirmState?.req.danger}
        busy={confirmBusy}
        onCancel={() => setConfirmState((prev) => (prev ? { ...prev, open: false } : null))}
        onExited={() => setConfirmState((prev) => (prev && !prev.open ? null : prev))}
        onConfirm={() => void handleConfirmSubmit()}
      />

      <IdentityQuickLaunchDialog
        mode="combination"
        combinationId={launchCombo?.id}
        combinationName={launchCombo?.name}
        open={Boolean(launchCombo)}
        onClose={() => setLaunchCombo(null)}
        onLaunched={handleIdentityLaunched}
      />
    </>
  );
}
