import { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  ConfigSectionCard,
  Field,
  HelpTip,
  LightDialog,
  StatusBadge,
  usePaperToast,
  useUiBridge,
  useUiLocale,
} from "@hikoo-core/ai-weaver-ui/react";
import {
  errorText,
  type McpBindingRow,
  type McpDetail,
  type McpSecretReadResult,
} from "../hand-types.js";
import { t } from "../i18n.js";
import { findDraftSecretValue, hasDraftClearKey } from "../resource-identity-model.js";
import { McpTargetPanel } from "./McpTargetPanel.js";

export type ScopedBindingRow = McpBindingRow & { scopeKind: "env" | "header" };

function headerHint(row?: ScopedBindingRow) {
  if (!row || row.scopeKind !== "header" || row.secret === false) return undefined;
  switch (row.key.toLowerCase()) {
    case "authorization":
      return t("hand.secrets.authorizationHint", "Authorization 会原样发送。若服务要求 Bearer，请输入完整值，如 Bearer <your-token>。");
    case "x-api-key":
      return t("hand.secrets.apiKeyHint", "X-API-Key 会原样发送，请输入服务提供的原始密钥。");
  }
}

export interface McpSecretsPanelProps {
  mcp: McpDetail;
  active: boolean;
  readOnly?: boolean;
  dirty?: boolean;
  draftBindings?: readonly ScopedBindingRow[];
  secretDrafts?: Readonly<Record<string, string>>;
  clearSecretKeys?: readonly string[];
  onSetSecretDraft?: (key: string, value: string | null) => void;
  onToggleClearSecret?: (key: string, clear: boolean) => void;
  detailRefreshTick?: number;
  harnessRefreshTick: number;
  secretsResetTick?: number;
  pendingCheck?: boolean;
  onConsumePendingCheck?: () => void;
  onRefreshMcp: (mcpId: string) => Promise<void>;
  onJumpHarnessTab?: () => void;
  onEditConnection?: () => void;
}

export function McpSecretsPanel({
  mcp,
  active,
  readOnly = false,
  dirty = false,
  draftBindings,
  secretDrafts = {},
  clearSecretKeys = [],
  onSetSecretDraft,
  onToggleClearSecret,
  detailRefreshTick = 0,
  harnessRefreshTick,
  secretsResetTick = 0,
  pendingCheck = false,
  onConsumePendingCheck,
  onRefreshMcp,
  onJumpHarnessTab,
  onEditConnection,
}: McpSecretsPanelProps) {
  useUiLocale();
  const bridge = useUiBridge();
  const toast = usePaperToast();

  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editShowPlain, setEditShowPlain] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const revealEpochRef = useRef(0);
  const activeRef = useRef(active);
  activeRef.current = active;
  const mcpIdRef = useRef(mcp.id);
  mcpIdRef.current = mcp.id;

  const allBindings = useMemo<ScopedBindingRow[]>(
    () =>
      draftBindings
        ? [...draftBindings]
        : [
            ...mcp.env.map((r) => ({ ...r, scopeKind: "env" as const })),
            ...mcp.headers.map((r) => ({ ...r, scopeKind: "header" as const })),
          ],
    [draftBindings, mcp.env, mcp.headers],
  );
  const editingHint = headerHint(allBindings.find((row) => row.key === editingKey));
  const missingSecretKeys = useMemo(
    () =>
      [...mcp.env, ...mcp.headers]
        .filter((r) => r.secret !== false && !r.configured)
        .map((r) => r.key),
    [mcp.env, mcp.headers],
  );

  useEffect(() => () => {
    revealEpochRef.current += 1;
  }, []);

  useEffect(() => {
    revealEpochRef.current += 1;
    setRevealed({});
    setCopiedKey(null);
    setEditingKey(null);
    setEditDraft("");
    setEditShowPlain(false);
    setBusyKey(null);
  }, [mcp.id]);

  useEffect(() => {
    if (!active) {
      revealEpochRef.current += 1;
      setRevealed({});
      setCopiedKey(null);
      setEditingKey(null);
      setEditDraft("");
      setEditShowPlain(false);
      setBusyKey(null);
    }
  }, [active]);

  useEffect(() => {
    if (!secretsResetTick) return;
    revealEpochRef.current += 1;
    setRevealed({});
    setCopiedKey(null);
    setEditingKey(null);
    setEditDraft("");
    setEditShowPlain(false);
    setBusyKey(null);
  }, [secretsResetTick]);

  const handleReveal = async (key: string) => {
    if (!bridge || busyKey || !activeRef.current) return;
    if (Object.hasOwn(revealed, key)) {
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      if (copiedKey === key) setCopiedKey(null);
      return;
    }
    const epoch = revealEpochRef.current;
    const reqMcpId = mcp.id;
    setBusyKey(`read:${key}`);
    try {
      const res = await bridge.invoke<McpSecretReadResult>("ui.mcp.secrets.read", { id: reqMcpId, key });
      if (epoch !== revealEpochRef.current || !activeRef.current || mcpIdRef.current !== reqMcpId) return;
      if (!res.configured || res.value === null) {
        toast.push({ tone: "warn", text: t("hand.secrets.notStored", "「{key}」尚未在 Vault 中录入密钥。", { key }) });
        await onRefreshMcp(reqMcpId);
        return;
      }
      setRevealed((prev) => ({ ...prev, [key]: res.value! }));
    } catch (err) {
      if (epoch !== revealEpochRef.current || !activeRef.current || mcpIdRef.current !== reqMcpId) return;
      toast.push({ tone: "error", text: errorText(err) });
    } finally {
      if (epoch === revealEpochRef.current) setBusyKey(null);
    }
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    } catch {
      toast.push({ tone: "warn", text: t("hand.secrets.copyFail", "未能写入剪贴板，请直接框选复制明文。") });
    }
  };

  const handleStageSecret = (key: string) => {
    if (readOnly) return;
    if (!editDraft.trim()) {
      toast.push({ tone: "error", text: t("hand.secrets.emptyErr", "请输入「{key}」的非空密钥值。", { key }) });
      return;
    }
    onSetSecretDraft?.(key, editDraft);
    setEditingKey(null);
    setEditDraft("");
    setEditShowPlain(false);
    setRevealed((prev) => {
      if (!Object.hasOwn(prev, key)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (copiedKey === key) setCopiedKey(null);
  };

  const startEdit = (row: ScopedBindingRow) => {
    if (readOnly) return;
    setEditingKey(row.key);
    setEditDraft(findDraftSecretValue(secretDrafts, row.key, row.scopeKind === "header") ?? "");
    setEditShowPlain(false);
  };

  return (
    <>
      <ConfigSectionCard
        title={t("hand.secrets.title", "就地密钥与环境绑定")}
        count={allBindings.length}
        dirty={!readOnly && dirty}
        badge={
          readOnly ? (
            <span className="hand-readonly-badge-row">
              <StatusBadge tone="idle">{t("hand.pill.readonlyShort", "原生只读")}</StatusBadge>
              <HelpTip
                fieldLabel={t("hand.pill.readonlyShort", "原生只读")}
                content={t(
                  "hand.secrets.readonlyNotice",
                  "该 MCP 映射自原生 Harness 配置，密钥值由来源目录同步托管；如需变更请在原引擎修改，我的标签仍可经底部保存栏维护。",
                )}
              />
            </span>
          ) : undefined
        }
        actions={
          !readOnly ? (
            <HelpTip
              fieldLabel={t("hand.secrets.title", "就地密钥与环境绑定")}
              content={t(
                "hand.secrets.subUnified",
                "密钥录入、覆盖或清除改动均暂存内存，随底部「保存」统一加密落盘本机 Vault，绝不落开放 JSON。",
              )}
            />
          ) : undefined
        }
      >
        {allBindings.length === 0 ? (
          <p className="sp-meta" style={{ margin: 0 }}>
            {t("hand.secrets.emptyInline", "未声明环境变量或请求头凭据；可在「连接配置」页签中添加键名。")}
          </p>
        ) : (
          <div className="hand-secret-list">
            {allBindings.map((row) => {
              const isPublic = row.secret === false;
              const isRevealed = Object.hasOwn(revealed, row.key);
              const caseInsensitive = row.scopeKind === "header";
              const stagedDraft = !readOnly ? (findDraftSecretValue(secretDrafts, row.key, caseInsensitive) ?? "") : "";
              const hasDraft = stagedDraft.length > 0;
              const pendingClear = !readOnly && hasDraftClearKey(clearSecretKeys, row.key, caseInsensitive);
              const scopeLabel =
                row.scopeKind === "env"
                  ? t("hand.secrets.scopeEnv", "环境变量")
                  : t("hand.secrets.scopeHeader", "请求头");
              const hint = headerHint(row);
              return (
                <div
                  className="hand-secret-row"
                  key={`${row.scopeKind}:${row.key}`}
                  data-secret-key={row.key}
                  data-secret-draft={hasDraft ? "set" : pendingClear ? "clear" : undefined}
                >
                  <div className="hand-secret-head">
                    <span className="hand-secret-title">
                      <span className="sp-mono strong">{row.key}</span>
                      <span className="hand-badge" title={scopeLabel}>{scopeLabel}</span>
                      {isPublic ? (
                        <StatusBadge tone="ok">{t("hand.secrets.public", "公开值")}</StatusBadge>
                      ) : pendingClear ? (
                        <StatusBadge tone="error">{t("hand.secrets.pendingClear", "待清除（保存后生效）")}</StatusBadge>
                      ) : hasDraft ? (
                        <StatusBadge tone="working">{t("hand.secrets.pendingSet", "待写入（保存后生效）")}</StatusBadge>
                      ) : row.configured ? (
                        <StatusBadge tone="ok">{t("hand.secrets.stored", "Vault 已存储")}</StatusBadge>
                      ) : (
                        <StatusBadge tone="waiting">{t("hand.secrets.unset", "未录入")}</StatusBadge>
                      )}
                    </span>
                    {!isPublic && (
                      <span className="hand-secret-actions">
                        {row.configured && !pendingClear && (
                          <>
                            <Button
                              size="small"
                              variant="quiet"
                              data-action="reveal-secret"
                              busy={busyKey === `read:${row.key}`}
                              disabled={Boolean(busyKey) && busyKey !== `read:${row.key}`}
                              onClick={() => void handleReveal(row.key)}
                            >
                              {isRevealed ? t("hand.secrets.hide", "隐藏") : t("hand.secrets.reveal", "显示明文")}
                            </Button>
                            {isRevealed && (
                              <Button
                                size="small"
                                variant="quiet"
                                data-action="copy-secret"
                                onClick={() => void handleCopy(row.key, revealed[row.key])}
                              >
                                {copiedKey === row.key ? t("hand.secrets.copied", "已复制") : t("hand.secrets.copy", "复制")}
                              </Button>
                            )}
                          </>
                        )}
                        {!readOnly && (
                          <>
                            {pendingClear ? (
                              <Button
                                size="small"
                                variant="quiet"
                                data-action="undo-clear-secret"
                                onClick={() => onToggleClearSecret?.(row.key, false)}
                              >
                                {t("hand.secrets.undoClear", "撤销清除")}
                              </Button>
                            ) : hasDraft ? (
                              <>
                                <Button
                                  size="small"
                                  variant="quiet"
                                  data-action="edit-secret"
                                  disabled={Boolean(busyKey)}
                                  onClick={() => startEdit(row)}
                                >
                                  {t("hand.secrets.modify", "修改")}
                                </Button>
                                <Button
                                  size="small"
                                  variant="quiet"
                                  data-action="undo-draft-secret"
                                  onClick={() => onSetSecretDraft?.(row.key, null)}
                                >
                                  {t("hand.secrets.undoDraft", "撤销修改")}
                                </Button>
                              </>
                            ) : row.configured ? (
                              <>
                                <Button
                                  size="small"
                                  variant="quiet"
                                  data-action="edit-secret"
                                  disabled={Boolean(busyKey)}
                                  onClick={() => startEdit(row)}
                                >
                                  {t("hand.secrets.modify", "修改")}
                                </Button>
                                <Button
                                  size="small"
                                  variant="quiet"
                                  data-action="delete-secret"
                                  disabled={Boolean(busyKey)}
                                  onClick={() => {
                                    setRevealed((prev) => {
                                      if (!Object.hasOwn(prev, row.key)) return prev;
                                      const next = { ...prev };
                                      delete next[row.key];
                                      return next;
                                    });
                                    onToggleClearSecret?.(row.key, true);
                                  }}
                                >
                                  {t("hand.secrets.markClear", "标记清除")}
                                </Button>
                              </>
                            ) : (
                              <Button
                                size="small"
                                variant="primary"
                                data-action="enter-secret"
                                disabled={Boolean(busyKey)}
                                onClick={() => startEdit(row)}
                              >
                                {t("hand.secrets.enter", "录入密钥")}
                              </Button>
                            )}
                          </>
                        )}
                      </span>
                    )}
                  </div>

                  {hint && <p className="sp-meta">{hint}</p>}
                  {isPublic ? (
                    <div className="hand-secret-value sp-mono">{row.publicValue ?? "—"}</div>
                  ) : pendingClear ? (
                    <p className="sp-meta" style={{ margin: 0 }}>
                      {t("hand.secrets.pendingClearHint", "已标记待清除；点击底部「保存」将从本机 Vault 移除此密钥，或点击「撤销清除」保留原密钥。")}
                    </p>
                  ) : hasDraft ? (
                    <p className="sp-meta" style={{ margin: 0 }}>
                      {t("hand.secrets.pendingSetHint", "新密钥已暂存内存；点击底部「保存」后统一加密写入本机 Vault。")}
                    </p>
                  ) : row.configured ? (
                    <div className="hand-secret-value sp-mono">
                      {isRevealed ? revealed[row.key] : "••••••••••••••••"}
                    </div>
                  ) : (
                    <p className="sp-meta" style={{ margin: 0 }}>
                      {t("hand.secrets.unsetHintUnified", "尚未配置；点击「录入密钥」暂存后，随底部「保存」统一加密写入本机 Vault。")}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </ConfigSectionCard>

      <LightDialog
        open={editingKey !== null}
        onClose={() => {
          setEditingKey(null);
          setEditDraft("");
          setEditShowPlain(false);
        }}
        size="sm"
        closeOnBackdrop={!editDraft.trim()}
        eyebrow={t("hand.secrets.dialogEyebrowUnified", "本机加密 Vault · 随底部保存一并落盘")}
        title={editingKey ? t("hand.secrets.dialogTitle", "录入 / 更换密钥：{key}", { key: editingKey }) : undefined}
        footer={
          editingKey ? (
            <>
              <Button
                size="small"
                onClick={() => {
                  setEditingKey(null);
                  setEditDraft("");
                  setEditShowPlain(false);
                }}
              >
                {t("hand.action.cancel", "取消")}
              </Button>
              <Button
                size="small"
                variant="primary"
                type="submit"
                form="hand-mcp-secret-dialog-form"
                disabled={!editDraft.trim()}
              >
                {t("hand.secrets.stageVault", "暂存密钥")}
              </Button>
            </>
          ) : undefined
        }
      >
        {editingKey && (
          <form
            id="hand-mcp-secret-dialog-form"
            className="sp-form"
            onSubmit={(event) => {
              event.preventDefault();
              handleStageSecret(editingKey);
            }}
          >
            <Field label={t("hand.secrets.dialogLabel", "密钥值")} required>
              <div className="hand-inline-input-row">
                <input
                  className="sp-input sp-input--mono"
                  type={editShowPlain ? "text" : "password"}
                  autoComplete="off"
                  data-drawer-autofocus=""
                  aria-describedby={editingHint ? "hand-mcp-header-hint" : undefined}
                  value={editDraft}
                  placeholder={t("hand.secrets.placeholder", "输入 {key} 新密钥值（仅存本机加密 Vault）", { key: editingKey })}
                  onChange={(event) => setEditDraft(event.target.value)}
                />
                <Button size="small" variant="quiet" onClick={() => setEditShowPlain((v) => !v)}>
                  {editShowPlain ? t("hand.secrets.mask", "掩码") : t("hand.secrets.plain", "明文")}
                </Button>
              </div>
            </Field>
            {editingHint && <p id="hand-mcp-header-hint" className="sp-meta">{editingHint}</p>}
          </form>
        )}
      </LightDialog>

      <McpTargetPanel
        mcp={mcp}
        missingSecretKeys={missingSecretKeys}
        detailRefreshTick={detailRefreshTick}
        harnessRefreshTick={harnessRefreshTick}
        pendingCheck={pendingCheck}
        onConsumePendingCheck={onConsumePendingCheck}
        onJumpHarnessTab={onJumpHarnessTab}
        onEditConnection={onEditConnection}
      />
    </>
  );
}
