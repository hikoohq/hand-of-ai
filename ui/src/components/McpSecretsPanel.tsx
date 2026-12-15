import { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  ConfigSectionCard,
  Field,
  LightDialog,
  Notice,
  SaveBoundaryPill,
  StatusBadge,
  useUiBridge,
  useUiLocale,
  type NoticeTone,
} from "@hikoo-core/ai-weaver-ui/react";
import {
  errorText,
  type McpBindingRow,
  type McpDetail,
  type McpSecretReadResult,
} from "../hand-types.js";
import { t } from "../i18n.js";
import { McpTargetPanel } from "./McpTargetPanel.js";

type ScopedBindingRow = McpBindingRow & { scopeKind: "env" | "header" };

function headerHint(row?: ScopedBindingRow) {
  if (!row || row.scopeKind !== "header" || row.secret === false) return undefined;
  switch (row.key.toLowerCase()) {
    case "authorization":
      return t("hand.secrets.authorizationHint", "Authorization 会原样发送。若服务要求 Bearer，请输入完整值，如 Bearer <your-token>。");
    case "x-api-key":
      return t("hand.secrets.apiKeyHint", "X-API-Key 会原样发送，请输入服务提供的原始密钥。");
  }
}

interface StatusBanner {
  tone: NoticeTone;
  title?: string;
  text: string;
}

export interface McpSecretsPanelProps {
  mcp: McpDetail;
  active: boolean;
  readOnly?: boolean;
  harnessRefreshTick: number;
  secretsResetTick?: number;
  pendingCheck?: boolean;
  onConsumePendingCheck?: () => void;
  onRefreshMcp: (mcpId: string) => Promise<void>;
  onJumpHarnessTab?: () => void;
}

export function McpSecretsPanel({
  mcp,
  active,
  readOnly = false,
  harnessRefreshTick,
  secretsResetTick = 0,
  pendingCheck = false,
  onConsumePendingCheck,
  onRefreshMcp,
  onJumpHarnessTab,
}: McpSecretsPanelProps) {
  useUiLocale();
  const bridge = useUiBridge();

  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editShowPlain, setEditShowPlain] = useState(false);
  const [confirmClearKey, setConfirmClearKey] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [secretBanner, setSecretBanner] = useState<StatusBanner | null>(null);

  const revealEpochRef = useRef(0);
  const activeRef = useRef(active);
  activeRef.current = active;
  const mcpIdRef = useRef(mcp.id);
  mcpIdRef.current = mcp.id;

  const allBindings = useMemo<ScopedBindingRow[]>(
    () => [
      ...mcp.env.map((r) => ({ ...r, scopeKind: "env" as const })),
      ...mcp.headers.map((r) => ({ ...r, scopeKind: "header" as const })),
    ],
    [mcp.env, mcp.headers],
  );
  const editingHint = headerHint(allBindings.find(row => row.key === editingKey));
  const missingSecretKeys = useMemo(
    () => allBindings.filter((r) => r.secret !== false && !r.configured).map((r) => r.key),
    [allBindings],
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
    setConfirmClearKey(null);
    setBusyKey(null);
    setSecretBanner(null);
  }, [mcp.id]);

  useEffect(() => {
    if (!active) {
      revealEpochRef.current += 1;
      setRevealed({});
      setCopiedKey(null);
      setEditingKey(null);
      setEditDraft("");
      setEditShowPlain(false);
      setConfirmClearKey(null);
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
    setConfirmClearKey(null);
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
    setSecretBanner(null);
    try {
      const res = await bridge.invoke<McpSecretReadResult>("ui.mcp.secrets.read", { id: reqMcpId, key });
      if (epoch !== revealEpochRef.current || !activeRef.current || mcpIdRef.current !== reqMcpId) return;
      if (!res.configured || res.value === null) {
        setSecretBanner({ tone: "warn", text: t("hand.secrets.notStored", "「{key}」尚未在 Vault 中录入密钥。", { key }) });
        await onRefreshMcp(reqMcpId);
        return;
      }
      setRevealed((prev) => ({ ...prev, [key]: res.value! }));
    } catch (err) {
      if (epoch !== revealEpochRef.current || !activeRef.current || mcpIdRef.current !== reqMcpId) return;
      setSecretBanner({ tone: "error", text: errorText(err) });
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
      setSecretBanner({ tone: "warn", text: t("hand.secrets.copyFail", "未能写入剪贴板，请直接框选复制明文。") });
    }
  };

  const handleSaveSecret = async (key: string) => {
    if (!bridge || busyKey || readOnly) return;
    if (!editDraft.trim()) {
      setSecretBanner({ tone: "error", text: t("hand.secrets.emptyErr", "请输入「{key}」的非空密钥值。", { key }) });
      return;
    }
    const reqMcpId = mcp.id;
    revealEpochRef.current += 1;
    const epoch = revealEpochRef.current;
    setBusyKey(`save:${key}`);
    setSecretBanner(null);
    try {
      await bridge.invoke("ui.mcp.secrets.set", { id: reqMcpId, key, value: editDraft });
      if (epoch !== revealEpochRef.current || mcpIdRef.current !== reqMcpId) return;
      setEditingKey(null);
      setEditDraft("");
      setEditShowPlain(false);
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      if (copiedKey === key) setCopiedKey(null);
      await onRefreshMcp(reqMcpId);
      if (epoch !== revealEpochRef.current || mcpIdRef.current !== reqMcpId) return;
      setSecretBanner({ tone: "ok", text: t("hand.secrets.saved", "「{key}」已加密存入本机 Vault。", { key }) });
    } catch (err) {
      if (epoch !== revealEpochRef.current || mcpIdRef.current !== reqMcpId) return;
      setSecretBanner({ tone: "error", text: errorText(err) });
    } finally {
      if (epoch === revealEpochRef.current) setBusyKey(null);
    }
  };

  const handleDeleteSecret = async (key: string) => {
    if (!bridge || busyKey || readOnly) return;
    const reqMcpId = mcp.id;
    revealEpochRef.current += 1;
    const epoch = revealEpochRef.current;
    setBusyKey(`del:${key}`);
    setSecretBanner(null);
    try {
      await bridge.invoke("ui.mcp.secrets.delete", { id: reqMcpId, key });
      if (epoch !== revealEpochRef.current || mcpIdRef.current !== reqMcpId) return;
      setConfirmClearKey(null);
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      if (copiedKey === key) setCopiedKey(null);
      await onRefreshMcp(reqMcpId);
      if (epoch !== revealEpochRef.current || mcpIdRef.current !== reqMcpId) return;
      setSecretBanner({ tone: "ok", text: t("hand.secrets.deleted", "已从本机 Vault 清除「{key}」。", { key }) });
    } catch (err) {
      if (epoch !== revealEpochRef.current || mcpIdRef.current !== reqMcpId) return;
      setSecretBanner({ tone: "error", text: errorText(err) });
    } finally {
      if (epoch === revealEpochRef.current) setBusyKey(null);
    }
  };

  const startEdit = (key: string) => {
    if (readOnly) return;
    setConfirmClearKey(null);
    setEditingKey(key);
    setEditDraft("");
    setEditShowPlain(false);
    setSecretBanner(null);
  };

  return (
    <>
      <ConfigSectionCard
        title={t("hand.secrets.title", "就地密钥与环境绑定")}
        subtitle={
          readOnly
            ? t("hand.secrets.readonlySub", "原生映射凭据由来源引擎管理并同步，此处仅支持只读核验。")
            : t("hand.secrets.sub", "敏感值仅加密写入本机 Vault，绝不落开放 JSON。")
        }
        count={allBindings.length}
        badge={
          readOnly ? (
            <SaveBoundaryPill state="locked" label={t("hand.pill.readonlyNative", "原生映射只读")} />
          ) : (
            <SaveBoundaryPill
              state="instant"
              label={t("hand.pill.vaultInstant", "直写 Vault · 即时生效")}
            />
          )
        }
      >
        {readOnly && (
          <Notice
            tone="info"
            text={t(
              "hand.secrets.readonlyNotice",
              "该 MCP 映射自原生 Harness 配置，密钥值由来源目录同步托管；如需变更请在原引擎修改，我的标签仍可即时编辑。",
            )}
          />
        )}
        {secretBanner && <Notice tone={secretBanner.tone} title={secretBanner.title} text={secretBanner.text} />}
        {allBindings.length === 0 ? (
          <p className="sp-meta" style={{ margin: 0 }}>
            {t("hand.secrets.emptyInline", "未声明环境变量或请求头凭据；可在「连接配置」页签中添加键名。")}
          </p>
        ) : (
          <div className="hand-secret-list">
            {allBindings.map((row) => {
              const isPublic = row.secret === false;
              const isRevealed = Object.hasOwn(revealed, row.key);
              const isConfirmingDel = confirmClearKey === row.key;
              const scopeLabel =
                row.scopeKind === "env"
                  ? t("hand.secrets.scopeEnv", "环境变量")
                  : t("hand.secrets.scopeHeader", "请求头");
              const hint = headerHint(row);
              return (
                <div className="hand-secret-row" key={`${row.scopeKind}:${row.key}`} data-secret-key={row.key}>
                  <div className="hand-secret-head">
                    <span className="hand-secret-title">
                      <span className="sp-mono strong">{row.key}</span>
                      <span className="hand-badge" title={scopeLabel}>{scopeLabel}</span>
                      {isPublic ? (
                        <StatusBadge tone="ok">{t("hand.secrets.public", "公开值")}</StatusBadge>
                      ) : row.configured ? (
                        <StatusBadge tone="ok">{t("hand.secrets.stored", "Vault 已存储")}</StatusBadge>
                      ) : (
                        <StatusBadge tone="waiting">{t("hand.secrets.unset", "未录入")}</StatusBadge>
                      )}
                    </span>
                    {!isPublic && (
                      <span className="hand-secret-actions">
                        {row.configured ? (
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
                            {!readOnly && (
                              <>
                                <Button
                                  size="small"
                                  variant="quiet"
                                  data-action="edit-secret"
                                  disabled={Boolean(busyKey)}
                                  onClick={() => startEdit(row.key)}
                                >
                                  {t("hand.secrets.modify", "修改")}
                                </Button>
                                {isConfirmingDel ? (
                                  <>
                                    <Button
                                      size="small"
                                      variant="danger"
                                      data-action="confirm-delete-secret"
                                      busy={busyKey === `del:${row.key}`}
                                      onClick={() => void handleDeleteSecret(row.key)}
                                    >
                                      {t("hand.secrets.confirmClear", "确认清除")}
                                    </Button>
                                    <Button size="small" variant="quiet" disabled={Boolean(busyKey)} onClick={() => setConfirmClearKey(null)}>
                                      {t("hand.action.cancel", "取消")}
                                    </Button>
                                  </>
                                ) : (
                                  <Button
                                    size="small"
                                    variant="quiet"
                                    data-action="delete-secret"
                                    disabled={Boolean(busyKey)}
                                    onClick={() => setConfirmClearKey(row.key)}
                                  >
                                    {t("hand.action.delete", "删除")}
                                  </Button>
                                )}
                              </>
                            )}
                          </>
                        ) : !readOnly ? (
                          <Button
                            size="small"
                            variant="primary"
                            data-action="enter-secret"
                            disabled={Boolean(busyKey)}
                            onClick={() => startEdit(row.key)}
                          >
                            {t("hand.secrets.enter", "录入密钥")}
                          </Button>
                        ) : null}
                      </span>
                    )}
                  </div>

                  {hint && <p className="sp-meta">{hint}</p>}
                  {isPublic ? (
                    <div className="hand-secret-value sp-mono">{row.publicValue ?? "—"}</div>
                  ) : row.configured ? (
                    <div className="hand-secret-value sp-mono">
                      {isRevealed ? revealed[row.key] : "••••••••••••••••"}
                    </div>
                  ) : (
                    <p className="sp-meta" style={{ margin: 0 }}>
                      {t("hand.secrets.unsetHint", "尚未配置；点击「录入密钥」即可就地加密写入本机 Vault，绝不落开放 JSON。")}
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
        busy={Boolean(editingKey && busyKey === `save:${editingKey}`)}
        closeOnBackdrop={!editDraft.trim()}
        eyebrow={t("hand.secrets.dialogEyebrow", "本机加密 Vault · 独立写入")}
        title={editingKey ? t("hand.secrets.dialogTitle", "录入 / 更换密钥：{key}", { key: editingKey }) : undefined}
        footer={
          editingKey ? (
            <>
              <Button
                size="small"
                disabled={busyKey === `save:${editingKey}`}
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
                busy={busyKey === `save:${editingKey}`}
                disabled={!editDraft.trim()}
              >
                {t("hand.secrets.saveVault", "存入 Vault")}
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
              void handleSaveSecret(editingKey);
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
            {secretBanner?.tone === "error" && <Notice tone="error" text={secretBanner.text} />}
          </form>
        )}
      </LightDialog>

      <McpTargetPanel
        mcp={mcp}
        missingSecretKeys={missingSecretKeys}
        harnessRefreshTick={harnessRefreshTick}
        pendingCheck={pendingCheck}
        onConsumePendingCheck={onConsumePendingCheck}
        onJumpHarnessTab={onJumpHarnessTab}
      />
    </>
  );
}
