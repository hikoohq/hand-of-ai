import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  AdvancedSection,
  Button,
  ConfigSectionCard,
  EmptyState,
  FactList,
  Field,
  Notice,
  Select,
  StatusBadge,
  useHostSurface,
  usePaperToast,
  useUiBridge,
  useUiLocale,
} from "@hikoo-core/ai-weaver-ui/react";
import {
  errorText,
  type HarnessSummary,
  type McpCheckResult,
  type McpDetail,
  type McpPreviewResult,
} from "../hand-types.js";
import { t } from "../i18n.js";

export interface McpTargetPanelProps {
  mcp: McpDetail;
  missingSecretKeys: readonly string[];
  detailRefreshTick?: number;
  harnessRefreshTick: number;
  pendingCheck?: boolean;
  onConsumePendingCheck?: () => void;
  onJumpHarnessTab?: () => void;
  onEditConnection?: () => void;
}

export function McpTargetPanel({
  mcp,
  missingSecretKeys,
  detailRefreshTick = 0,
  harnessRefreshTick,
  pendingCheck = false,
  onConsumePendingCheck,
  onJumpHarnessTab,
  onEditConnection,
}: McpTargetPanelProps) {
  useUiLocale();
  const bridge = useUiBridge();
  const surface = useHostSurface();
  const toast = usePaperToast();
  const harnessSelectId = useId();

  const [harnesses, setHarnesses] = useState<HarnessSummary[]>([]);
  const [harnessesReady, setHarnessesReady] = useState(false);
  const [harnessId, setHarnessId] = useState("");
  const [preview, setPreview] = useState<McpPreviewResult | null>(null);
  const [previewError, setPreviewError] = useState<unknown>(null);
  const [previewReadyKey, setPreviewReadyKey] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [approving, setApproving] = useState(false);
  const [checking, setChecking] = useState(false);

  const previewSeqRef = useRef(0);
  const harnessSeqRef = useRef(0);
  const mcpIdRef = useRef(mcp.id);
  mcpIdRef.current = mcp.id;
  const harnessIdRef = useRef(harnessId);
  harnessIdRef.current = harnessId;

  useEffect(() => {
    setApproving(false);
    setChecking(false);
  }, [mcp.id, harnessId]);

  const loadHarnesses = useCallback(async () => {
    if (!bridge) return;
    const seq = ++harnessSeqRef.current;
    try {
      const res = await bridge.invoke<{ harnesses?: HarnessSummary[] }>("ui.mcp.harnesses", {});
      if (seq !== harnessSeqRef.current) return;
      const list = res.harnesses ?? [];
      setHarnesses(list);
      setHarnessId((prev) => {
        if (prev && list.some((h) => h.id === prev)) return prev;
        const preferred = list.find((h) => h.available && h.granted) ?? list[0];
        return preferred?.id ?? "";
      });
    } catch (err) {
      if (seq !== harnessSeqRef.current) return;
      toast.push({ tone: "error", text: errorText(err) });
    } finally {
      if (seq === harnessSeqRef.current) setHarnessesReady(true);
    }
  }, [bridge, toast]);

  useEffect(() => {
    void loadHarnesses();
  }, [loadHarnesses, harnessRefreshTick]);

  const loadPreview = useCallback(
    async (targetHarnessId: string) => {
      const seq = ++previewSeqRef.current;
      const targetKey = targetHarnessId ? `${mcp.id}:${targetHarnessId}` : null;
      if (!bridge || !targetHarnessId) {
        setPreview(null);
        setPreviewError(null);
        setPreviewReadyKey(null);
        setPreviewLoading(false);
        return null;
      }
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        const next = await bridge.invoke<McpPreviewResult>("ui.mcp.preview", {
          id: mcp.id,
          harnessId: targetHarnessId,
        });
        if (seq !== previewSeqRef.current) return null;
        setPreview(next);
        setPreviewError(null);
        setPreviewReadyKey(targetKey);
        return next;
      } catch (err) {
        if (seq !== previewSeqRef.current) return null;
        setPreview(null);
        setPreviewError(err);
        setPreviewReadyKey(targetKey);
        return null;
      } finally {
        if (seq === previewSeqRef.current) setPreviewLoading(false);
      }
    },
    [bridge, mcp.id],
  );

  useEffect(() => {
    void loadPreview(harnessId);
  }, [detailRefreshTick, harnessId, harnessRefreshTick, mcp.digest, loadPreview]);

  const handleConfirmTarget = async () => {
    if (!bridge || !harnessId || !preview || approving) return;
    const reqMcpId = mcp.id;
    const reqHarnessId = harnessId;
    const reqDigest = preview.digest;
    setApproving(true);
    try {
      await bridge.invoke("ui.mcp.confirm", {
        id: reqMcpId,
        harnessId: reqHarnessId,
        digest: reqDigest,
      });
      if (mcpIdRef.current !== reqMcpId || harnessIdRef.current !== reqHarnessId) return;
      await loadPreview(reqHarnessId);
      if (mcpIdRef.current !== reqMcpId || harnessIdRef.current !== reqHarnessId) return;
      toast.push({
        tone: "ok",
        title: t("hand.target.savedTitle", "目标签认已保存"),
        text: t("hand.target.savedText", "该 MCP 与所选 Harness 的绑定摘要已生效，可直接检查连接或启动会话。"),
      });
    } catch (err) {
      if (mcpIdRef.current !== reqMcpId || harnessIdRef.current !== reqHarnessId) return;
      await loadPreview(reqHarnessId);
      if (mcpIdRef.current !== reqMcpId || harnessIdRef.current !== reqHarnessId) return;
      toast.push({ tone: "error", title: t("hand.target.approveFail", "签认失败"), text: errorText(err) });
    } finally {
      if (mcpIdRef.current === reqMcpId && harnessIdRef.current === reqHarnessId) setApproving(false);
    }
  };

  const handleCheck = useCallback(async () => {
    if (!bridge || checking) return;
    const reqMcpId = mcp.id;
    const reqHarnessId = harnessId;
    if (!reqHarnessId) {
      toast.push({ tone: "warn", text: t("hand.target.needHarness", "请先登记并选择一个 Harness 安装后再检查连接。") });
      return;
    }
    if (missingSecretKeys.length > 0) {
      toast.push({
        tone: "warn",
        title: t("hand.target.missingSecTitle", "尚有未录入的密钥"),
        text: t("hand.target.missingSecText", "请先在上方录入 {keys}，再执行连接检查。", { keys: missingSecretKeys.join(", ") }),
      });
      return;
    }
    if (!preview?.granted) {
      toast.push({
        tone: "warn",
        title: t("hand.target.needApproveTitle", "当前目标尚未签认"),
        text: t("hand.target.needApproveText", "请先核对下方执行目标并点击「签认当前目标」，再执行连接检查。"),
      });
      return;
    }
    setChecking(true);
    try {
      const res = await bridge.invoke<McpCheckResult>("ui.mcp.check", { id: reqMcpId, harnessId: reqHarnessId });
      if (mcpIdRef.current !== reqMcpId || harnessIdRef.current !== reqHarnessId) return;
      toast.push(
        res.status === "ok"
          ? {
              tone: "ok",
              title: t("hand.target.okTitle", "MCP 连接正常"),
              text: t("hand.target.okText", "已连通并发现 {count} 个可用工具。", { count: res.tools?.length ?? 0 }),
            }
          : {
              tone: "error",
              title: t("hand.target.failTitle", "连接检查未通过"),
              text: res.diagnostic || t("hand.target.failFallback", "MCP 服务未返回有效响应，请核对命令、地址或密钥。"),
            },
      );
    } catch (err) {
      if (mcpIdRef.current !== reqMcpId || harnessIdRef.current !== reqHarnessId) return;
      toast.push({ tone: "error", title: t("hand.target.errTitle", "连接检查失败"), text: errorText(err) });
    } finally {
      if (mcpIdRef.current === reqMcpId && harnessIdRef.current === reqHarnessId) setChecking(false);
    }
  }, [bridge, checking, harnessId, mcp.id, missingSecretKeys, preview?.granted, toast]);

  const expectedPreviewKey = harnessId ? `${mcp.id}:${harnessId}` : null;
  const targetReady = harnessesReady && !previewLoading && (!harnessId || previewReadyKey === expectedPreviewKey);

  useEffect(() => {
    if (!pendingCheck || !targetReady) return;
    onConsumePendingCheck?.();
    void handleCheck();
  }, [pendingCheck, targetReady, onConsumePendingCheck, handleCheck]);

  return (
    <ConfigSectionCard
      title={t("hand.target.title", "目标签认与连接检查")}
      subtitle={t("hand.target.sub", "核验解析命令与适配器摘要并签认后，才能安全注入会话与测连。")}
      badge={
        <StatusBadge tone={preview?.granted ? "ok" : "waiting"}>
          {preview?.granted
            ? t("hand.pill.approved", "已签认生效")
            : t("hand.pill.effectApprove", "签认后对下一次生效")}
        </StatusBadge>
      }
    >
      {!harnessesReady ? (
        <EmptyState
          inline
          loading
          loadingText={t("hand.target.loadingHarnesses", "正在读取本机引擎…")}
        />
      ) : harnesses.length === 0 ? (
        <Notice
          tone="warn"
          title={t("hand.target.noHarnessTitle", "尚未登记本机 AI 引擎")}
          text={
            surface === "embedded"
              ? t("hand.target.noHarnessEmbedded", "执行目标签认与连接检查需要指定一个本机 AI 引擎，请前往「身份」扫描登记。")
              : t("hand.target.noHarnessStandalone", "执行目标签认与连接检查需要指定一个本机 AI 引擎，请切至右上角「本机引擎」标签页扫描登记。")
          }
          actions={
            surface === "standalone" && onJumpHarnessTab ? (
              <Button size="small" variant="primary" onClick={onJumpHarnessTab}>
                {t("hand.action.openHarness", "前往 身份")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="sp-form">
          <div className="hand-target-toolbar">
            <Field label={t("hand.target.selectLabel", "目标本机 AI 引擎")} htmlFor={harnessSelectId}>
              <Select
                id={harnessSelectId}
                ariaLabel={t("hand.target.selectLabel", "目标本机 AI 引擎")}
                value={harnessId}
                options={harnesses.map((h) => ({
                  value: h.id,
                  label: `${h.label ?? h.name} (${h.targetId})${h.available ? "" : ` · ${t("hand.target.unavailable", "不可用")}`}`,
                }))}
                onChange={setHarnessId}
              />
            </Field>
            <div className="hand-target-actions">
              <Button
                size="small"
                variant="primary"
                data-action="confirm-mcp"
                disabled={!preview || previewLoading || checking || missingSecretKeys.length > 0}
                title={
                  missingSecretKeys.length > 0
                    ? t("hand.target.missingSecApproveHint", "请先在上方录入并保存缺失密钥（{keys}），再签认执行目标。", {
                        keys: missingSecretKeys.join(", "),
                      })
                    : undefined
                }
                busy={approving}
                onClick={() => void handleConfirmTarget()}
              >
                {preview?.granted
                  ? t("hand.target.reapprove", "重新签认目标")
                  : t("hand.target.approve", "签认当前目标")}
              </Button>
              <Button
                size="small"
                data-action="check-mcp-inline"
                disabled={!preview || previewLoading || approving}
                busy={checking}
                onClick={() => void handleCheck()}
              >
                {t("hand.action.checkConn", "检查连接")}
              </Button>
            </div>
          </div>

          {missingSecretKeys.length > 0 && (
            <Notice
              tone="warn"
              title={t("hand.target.missingSecTitle", "尚有未录入的密钥")}
              text={t("hand.target.missingSecApproveHint", "请先在上方录入并保存缺失密钥（{keys}），再签认执行目标。", {
                keys: missingSecretKeys.join(", "),
              })}
            />
          )}

          {!preview && previewError != null && !previewLoading && (
            <Notice
              tone="error"
              title={t("hand.target.previewErrorTitle", "无法解析当前执行目标")}
              text={errorText(previewError)}
              actions={
                onEditConnection ? (
                  <Button size="small" variant="primary" onClick={onEditConnection}>
                    {t("hand.target.editConnAction", "返回修改配置")}
                  </Button>
                ) : undefined
              }
            />
          )}

          {preview && (
            <AdvancedSection
              id={`hand-mcp-target-diag-${mcp.id}`}
              title={t("hand.target.diagShort", "执行目标核验与摘要诊断")}
              defaultOpen={!preview.granted}
              summaryItems={
                !preview.granted
                  ? [{ key: "pending", label: t("hand.target.sumPending", "待签认"), tone: "warn" }]
                  : []
              }
            >
              <div className="hand-target-card">
                <div className="hand-secret-head">
                  <span className="sp-field-label">{t("hand.target.verifyTitle", "生效执行目标核验")}</span>
                  {preview.granted ? (
                    <StatusBadge tone="ok">{t("hand.target.granted", "当前组合已签认")}</StatusBadge>
                  ) : (
                    <StatusBadge tone="waiting">{t("hand.target.pending", "待用户签认")}</StatusBadge>
                  )}
                </div>
                <FactList
                  items={[
                    {
                      label:
                        preview.target.config.type === "stdio"
                          ? t("hand.target.resolvedCmd", "解析命令")
                          : t("hand.detail.propUrl", "服务地址"),
                      value:
                        preview.target.config.type === "stdio"
                          ? [preview.target.command, ...(preview.target.config.args ?? [])].filter(Boolean).join(" ")
                          : preview.target.config.url,
                      mono: true,
                    },
                    preview.target.cwd ? { label: t("hand.detail.propCwd", "工作目录"), value: preview.target.cwd, mono: true } : null,
                    {
                      label: "Harness",
                      value: `${preview.target.targetId} (${preview.target.resolvedEntry})`,
                      mono: true,
                    },
                    { label: t("hand.target.adapter", "适配插件"), value: preview.target.provider, mono: true },
                    { label: t("hand.target.digest", "联合摘要"), value: `${preview.digest.slice(0, 16)}…`, mono: true },
                  ]}
                />
              </div>
            </AdvancedSection>
          )}
        </div>
      )}
    </ConfigSectionCard>
  );
}
