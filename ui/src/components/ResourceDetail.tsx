import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ActionMenu,
  AiContextIndicator,
  Button,
  CardSaveBar,
  ConfigSectionCard,
  ConfigSubTabPanel,
  ConfigSubTabs,
  DetailBar,
  Field,
  MarketCategoryList,
  Notice,
  PropList,
  ResourceIdField,
  SaveBoundaryPill,
  Select,
  StatusBadge,
  UserTagEditor,
  focusFormField,
  usePaperToast,
  useSectionCardState,
  useUiBridge,
  useUiLocale,
  validateHikooIdInput,
} from "@hikoo-core/ai-weaver-ui/react";
import {
  badgeClassForKind,
  consumerKindLabel,
  credentialKeys,
  errorText,
  fieldOf,
  marketSourceLabel,
  readItemMarketCategories,
  readItemUserTags,
  type CatalogItem,
  type CombinationRecord,
  type ConsumerUsage,
  type McpDetail,
  type ResourceKind,
  type ResourceSelection,
  type SkillDetail,
} from "../hand-types.js";
import { t } from "../i18n.js";
import { ComboItemPreviewCard, type ComboPreviewEntry } from "./ComboItemPreview.js";
import { McpCwdField } from "./McpCwdField.js";
import { McpSecretsPanel } from "./McpSecretsPanel.js";

export type LoadedResourceDetail =
  | { kind: "skill"; data: SkillDetail; usage: ConsumerUsage }
  | { kind: "mcp"; data: McpDetail; usage: ConsumerUsage }
  | { kind: "combination"; data: CombinationRecord; usage: ConsumerUsage };

export interface InlineSavedMeta {
  id: string;
  title: string;
  meta: string;
}

function KindLeadingBadge({ kind }: { kind: ResourceKind }) {
  const icon = kind === "skill" ? "#i-book" : kind === "mcp" ? "#i-plug" : "#i-layers";
  return (
    <span className={`hand-leading-badge hand-leading-badge--${kind}`} aria-hidden="true">
      <svg className="icon"><use href={icon} /></svg>
    </span>
  );
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea fallback for restricted contexts.
    }
  }
  if (typeof document === "undefined" || !document.body) return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

function CopyTargetIdButton({
  value,
  copied,
  onCopy,
}: {
  value: string;
  copied: boolean;
  onCopy: (text: string) => void;
}) {
  const label = copied ? t("hand.secrets.copied", "已复制") : t("hand.action.copyId", "复制标识");
  return (
    <Button
      size="small"
      variant="quiet"
      className="hand-copy-id-btn"
      data-action="copy-skill-id"
      data-copied={copied ? "true" : undefined}
      disabled={!value}
      aria-label={label}
      title={value ? `${t("hand.action.copyId", "复制标识")}: ${value}` : t("hand.action.copyId", "复制标识")}
      onClick={() => onCopy(value)}
    >
      {copied ? (
        <svg className="hand-copy-id-ico" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8.4 6.6 11.5 12.6 4.8" />
        </svg>
      ) : (
        <svg className="hand-copy-id-ico" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
          <path d="M10.5 5.5V3.75A1.25 1.25 0 0 0 9.25 2.5h-5.5A1.25 1.25 0 0 0 2.5 3.75v5.5A1.25 1.25 0 0 0 3.75 10.5H5.5" />
        </svg>
      )}
      <span>{label}</span>
    </Button>
  );
}

function ConsumerUsageCard({ usage }: { usage: ConsumerUsage }) {
  return (
    <ConfigSectionCard
      title={t("hand.detail.consumers", "在用方")}
      count={usage.users.length}
      badge={<SaveBoundaryPill state="locked" />}
    >
      {!usage.complete && (
        <Notice tone="warn" text={t("hand.detail.incompleteConsumers", "未能完整读取本地使用方，引用列表可能不完整。")} />
      )}
      {usage.users.length > 0 ? (
        <div className="sp-list">
          {usage.users.map((u, idx) => (
            <div className="sp-row sp-row--compact" key={u.ref ?? `${u.label}-${u.name}-${idx}`}>
              <span className="sp-row-main">
                <span className="sp-row-title">{u.name}</span>
              </span>
              <span className="hand-badge" title={consumerKindLabel(u.ref, u.label)}>
                {consumerKindLabel(u.ref, u.label)}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="sp-meta" style={{ margin: 0 }}>
          {t("hand.detail.noConsumers", "当前没有已登记的使用方。")}
        </p>
      )}
    </ConfigSectionCard>
  );
}

function ResourceTaxonomyCard({
  itemKey,
  userTags,
  allTags,
  fromMarket,
  marketCategories,
  onSaveUserTags,
}: {
  itemKey: string;
  userTags: string[];
  allTags: string[];
  fromMarket?: boolean;
  marketCategories: string[];
  onSaveUserTags: (next: string[]) => Promise<void>;
}) {
  return (
    <ConfigSectionCard
      title={fromMarket ? t("hand.detail.myTagsMarket", "我的标签与市场来源") : t("hand.detail.myTags", "我的标签")}
      subtitle={t("hand.detail.myTagsSub", "私人标签仅本机生效，升级与导出绝不外泄。")}
      badge={<SaveBoundaryPill state="instant" />}
    >
      <div className="hand-dual-stack">
        <UserTagEditor
          itemKey={itemKey}
          userTags={userTags}
          suggestions={allTags}
          onSave={onSaveUserTags}
        />
        {fromMarket && (
          <MarketCategoryList
            categories={marketCategories}
            sourceLabel={marketSourceLabel()}
            hideWhenEmpty
          />
        )}
      </div>
    </ConfigSectionCard>
  );
}

function ParentCombinationsCard({
  parentCombos,
  onJump,
}: {
  parentCombos: CombinationRecord[];
  onJump: (sel: ResourceSelection) => void;
}) {
  return (
    <ConfigSectionCard
      title={t("hand.detail.parentCombos", "所属组合")}
      count={parentCombos.length}
      badge={<SaveBoundaryPill state="locked" />}
    >
      {parentCombos.length > 0 ? (
        <div className="sp-list">
          {parentCombos.map((c) => (
            <button
              key={c.id}
              type="button"
              className="sp-row sp-row--compact"
              onClick={() => onJump({ kind: "combination", id: c.id })}
            >
              <span className="sp-row-main">
                <span className="sp-row-title">{c.name}</span>
                <span className="sp-row-sub">{t("hand.card.toolsCount", "{count} 项工具", { count: c.items.length })}</span>
              </span>
              <span className="sp-row-chevron" aria-hidden="true">›</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="sp-meta" style={{ margin: 0 }}>
          {t("hand.detail.noParentCombos", "暂未被任何组合引用。")}
        </p>
      )}
    </ConfigSectionCard>
  );
}

export interface ResourceDetailProps {
  detail: LoadedResourceDetail;
  active: boolean;
  justCreated?: boolean;
  skills: CatalogItem[];
  mcp: CatalogItem[];
  combinations: CombinationRecord[];
  allTags: string[];
  harnessRefreshTick: number;
  mcpSecretsResetTick?: number;
  onBack?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved: (meta: InlineSavedMeta) => Promise<void> | void;
  onJump: (sel: ResourceSelection) => void;
  onJumpHarnessTab?: () => void;
  onRefreshCurrentMcp: (mcpId: string) => Promise<void>;
  onSaveUserTags: (kind: ResourceSelection["kind"], id: string, tags: string[]) => Promise<void>;
  onOpenPublish?: (kind: "skill" | "mcp", id: string) => void;
  onDeleteSkill: (id: string, name: string) => void;
  onDeleteMcp: (id: string, name: string) => void;
  onDeleteCombo: (id: string, name: string) => void;
  onLaunchCombo?: (combo: { id: string; name: string }) => void;
}

type SkillSubTab = "basic" | "tagsSource" | "refs";
type McpSubTab = "conn" | "secrets" | "tagsSource" | "refs";
type ComboSubTab = "basic" | "tagsRefs";

function SkillDetailView(props: ResourceDetailProps & { data: SkillDetail; usage: ConsumerUsage }) {
  const {
    data, usage, justCreated, skills, combinations, allTags,
    onBack, onDirtyChange, onSaved, onJump, onSaveUserTags, onOpenPublish, onDeleteSkill,
  } = props;
  useUiLocale();
  const bridge = useUiBridge();
  const toast = usePaperToast();
  const idPrefix = useId();
  const [subTab, setSubTab] = useState<SkillSubTab>("basic");
  const [saving, setSaving] = useState(false);
  const [copiedTargetId, setCopiedTargetId] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  const readOnly = Boolean(data.harnessSource);

  const serverSlice = useMemo(
    () => ({ name: data.name, targetId: data.targetId, content: data.content }),
    [data.content, data.name, data.targetId],
  );
  const card = useSectionCardState(serverSlice, { entityKey: data.id });
  const dirty = !readOnly && card.dirty;

  useEffect(() => {
    setCopiedTargetId(false);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [data.id]);

  useEffect(
    () => () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    },
    [],
  );

  const handleCopyTargetId = async (rawValue: string) => {
    const value = rawValue.trim();
    if (!value) return;
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setCopiedTargetId(true);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedTargetId(false);
      }, 1800);
      toast.push({
        tone: "ok",
        text: t("hand.status.copiedId", "已复制标识 {id}", { id: value }),
      });
    } else {
      toast.push({
        tone: "warn",
        text: t("hand.status.copyIdFail", "未能写入剪贴板，请手动复制标识：{id}", { id: value }),
      });
    }
  };

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const summary = skills.find((s) => s.id === data.id);
  const marketCategories = readItemMarketCategories(data.marketCategories?.length ? data : (summary ?? data));
  const fromMarket = Boolean(data.fromMarket ?? summary?.fromMarket);
  const tags = readItemUserTags(summary ?? data);
  const parentCombos = combinations.filter((c) =>
    c.items.some((it) => it.collection === "tool-manager.skills" && it.id === data.id),
  );
  const subtitleParts = [
    data.targetId,
    data.entryFile,
    data.harnessSource ? t("hand.card.symlinkFrom", "来自 {name} · 软链", { name: data.harnessSource.displayName }) : null,
    fromMarket ? marketSourceLabel() : null,
  ].filter(Boolean);

  const handleSaveSkill = async () => {
    if (!bridge || saving || readOnly) return;
    const snap = card.draft;
    const trimmedName = snap.name.trim();
    if (!trimmedName) {
      const msg = t("hand.val.nameRequired", "请输入名称。");
      toast.push({ tone: "error", text: msg });
      focusFormField(`${idPrefix}-name`);
      return;
    }
    const idCheck = validateHikooIdInput(snap.targetId, { required: false });
    if (!idCheck.valid) {
      toast.push({ tone: "error", text: idCheck.message });
      focusFormField(`${idPrefix}-target`);
      return;
    }
    if (!snap.content.trim()) {
      const msg = t("hand.val.contentRequired", "请输入 SKILL.md 正文内容。");
      toast.push({ tone: "error", text: msg });
      focusFormField(`${idPrefix}-content`);
      return;
    }
    const entityId = data.id;
    setSaving(true);
    try {
      const trimmedTarget = snap.targetId.trim();
      const rec = await bridge.invoke<{ id: string }>("ui.skills.update", {
        id: entityId,
        source: "content",
        ...(trimmedName ? { name: trimmedName } : {}),
        ...(trimmedTarget ? { targetId: trimmedTarget } : {}),
        content: snap.content,
      });
      card.commit(snap, entityId);
      await onSaved({
        id: rec.id,
        title: trimmedName || data.name,
        meta: trimmedTarget || rec.id,
      });
    } catch (err) {
      toast.push({ tone: "error", text: errorText(err) });
    } finally {
      setSaving(false);
    }
  };

  const panelClass = `spc-panel hand-detail-cards${justCreated ? " spc-unlock-enter" : ""}`;

  return (
    <div className="sp-inspector" key={`skill:${data.id}`}>
      <DetailBar
        leading={<KindLeadingBadge kind="skill" />}
        title={data.name}
        subtitle={subtitleParts.join(" · ")}
        onBack={onBack}
        meta={
          <>
            {dirty && <SaveBoundaryPill state="dirty" />}
            <span className="hand-badge hand-badge--skill">{t("hand.kind.skill", "Skill")}</span>
          </>
        }
        actions={
          <ActionMenu
            ariaLabel={t("hand.action.more", "更多操作")}
            items={[
              ...(!readOnly && onOpenPublish
                ? [
                    {
                      id: "publish-skill",
                      label: t("hand.action.publish", "发布到市场"),
                      onSelect: () => onOpenPublish("skill", data.id),
                    },
                  ]
                : []),
              {
                id: "delete-skill",
                label: readOnly ? t("hand.action.unlink", "断开关联") : t("hand.action.delete", "删除"),
                danger: true,
                separatorBefore: !readOnly && Boolean(onOpenPublish),
                onSelect: () => onDeleteSkill(data.id, data.name),
              },
            ]}
          />
        }
      />

      <ConfigSubTabs<SkillSubTab>
        idPrefix={`${idPrefix}-sub`}
        ariaLabel={t("hand.subtab.aria", "资源详情分区")}
        value={subTab}
        onChange={setSubTab}
        items={[
          { id: "basic", label: t("hand.subtab.skillBasic", "基本与正文"), dirty },
          { id: "tagsSource", label: t("hand.subtab.tagsSource", "标签与来源") },
          { id: "refs", label: t("hand.subtab.refs", "引用关系"), badge: parentCombos.length + usage.users.length || undefined },
        ]}
      />

      <div className={panelClass}>
        {data.warnings && data.warnings.length > 0 && (
          <Notice tone="warn" title={t("hand.detail.metaWarn", "元数据提示")} text={data.warnings.join("；")} />
        )}

        <ConfigSubTabPanel id="basic" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          {readOnly ? (
            <>
              <ConfigSectionCard
                title={t("hand.detail.overview", "基本信息与来源")}
                badge={<SaveBoundaryPill state="locked" label={t("hand.pill.readonly", "原生只读来源")} />}
              >
                <Notice
                  tone="info"
                  title={t("hand.detail.skillNativeTitle", "来自 {name} · 软链关联", { name: data.harnessSource!.displayName })}
                  text={t("hand.detail.skillNativeText", "源文件原地保留在原 Harness 目录，支持跨引擎挂给其他 Harness、自定义身份与项目组。可自由维护「标签与来源」中的我的标签；点击「断开关联」只移除软链，100% 不删原文件。")}
                />
                <PropList
                  items={[
                    {
                      label: t("hand.detail.propTargetId", "目标标识"),
                      labelExtra: <AiContextIndicator tooltip={t("hand.aiTip.skillTargetId", "该标识作为 Skill 名称与调用入口提供给 AI")} />,
                      value: (
                        <span className="hand-copy-value-row">
                          <span className="hand-copy-value-text" title={data.targetId}>{data.targetId}</span>
                          <CopyTargetIdButton
                            value={data.targetId}
                            copied={copiedTargetId}
                            onCopy={(val) => void handleCopyTargetId(val)}
                          />
                        </span>
                      ),
                      mono: true,
                    },
                    { label: t("hand.detail.propEntryFile", "入口文件"), value: data.entryFile, mono: true },
                    { label: t("hand.detail.propNativeSource", "原生来源"), value: `${data.harnessSource!.displayName} · ${data.harnessSource!.sourcePath}`, mono: true },
                  ]}
                />
              </ConfigSectionCard>
              <ConfigSectionCard
                title={
                  <>
                    {t("hand.detail.skillDoc", "说明正文（SKILL.md）")}
                    <AiContextIndicator tooltip={t("hand.aiTip.skillDoc", "SKILL.md 正文会注入 AI 的 Skill 指令上下文")} />
                  </>
                }
                count={data.entryFile}
                badge={<SaveBoundaryPill state="locked" />}
              >
                <pre className="hand-doc-card">{data.content}</pre>
              </ConfigSectionCard>
            </>
          ) : (
            <ConfigSectionCard
              title={t("hand.subtab.skillBasic", "基本与正文")}
              count={data.entryFile}
              dirty={dirty}
              badge={<SaveBoundaryPill state={dirty ? "dirty" : "active"} />}
              footActions={
                <CardSaveBar
                  dirty={dirty}
                  saving={saving}
                  canSave={!saving}
                  changeToken={card.changeToken}
                  onSave={handleSaveSkill}
                  onReset={card.reset}
                />
              }
            >
              <div className="sp-form">
                <div className="sp-form-row">
                  <Field
                    label={t("hand.form.name", "名称")}
                    htmlFor={`${idPrefix}-name`}
                    required
                    error={!card.draft.name.trim() ? t("hand.val.nameRequired", "请输入名称。") : undefined}
                    reserveMessageSlot
                  >
                    <input
                      id={`${idPrefix}-name`}
                      className="sp-input"
                      value={card.draft.name}
                      aria-invalid={!card.draft.name.trim() || undefined}
                      onChange={(e) => card.patchDraft({ name: e.target.value })}
                    />
                  </Field>
                  <div className="hand-target-id-row">
                    <ResourceIdField
                      id={`${idPrefix}-target`}
                      name="targetId"
                      label={
                        <>
                          {t("hand.detail.propTargetId", "目标标识")}
                          <AiContextIndicator tooltip={t("hand.aiTip.skillTargetId", "该标识作为 Skill 名称与调用入口提供给 AI")} />
                        </>
                      }
                      value={card.draft.targetId}
                      onChange={(next) => card.patchDraft({ targetId: next })}
                      required={false}
                      resetKey={data.id}
                    />
                    <CopyTargetIdButton
                      value={card.draft.targetId.trim() || data.targetId}
                      copied={copiedTargetId}
                      onCopy={(val) => void handleCopyTargetId(val)}
                    />
                  </div>
                </div>
                <Field
                  label={
                    <>
                      {t("hand.detail.skillDoc", "说明正文（SKILL.md）")}
                      <AiContextIndicator tooltip={t("hand.aiTip.skillDoc", "SKILL.md 正文会注入 AI 的 Skill 指令上下文")} />
                    </>
                  }
                  htmlFor={`${idPrefix}-content`}
                  required
                  error={!card.draft.content.trim() ? t("hand.val.contentRequired", "请输入 SKILL.md 正文内容。") : undefined}
                  reserveMessageSlot
                >
                  <textarea
                    id={`${idPrefix}-content`}
                    className="sp-textarea hand-textarea"
                    rows={14}
                    value={card.draft.content}
                    aria-invalid={!card.draft.content.trim() || undefined}
                    onChange={(e) => card.patchDraft({ content: e.target.value })}
                  />
                </Field>
              </div>
            </ConfigSectionCard>
          )}
        </ConfigSubTabPanel>

        <ConfigSubTabPanel id="tagsSource" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          <ResourceTaxonomyCard
            itemKey={`skill:${data.id}`}
            userTags={tags}
            allTags={allTags}
            fromMarket={fromMarket}
            marketCategories={marketCategories}
            onSaveUserTags={(next) => onSaveUserTags("skill", data.id, next)}
          />
          <ConfigSectionCard
            title={t("hand.detail.overview", "基本信息与来源")}
            badge={<SaveBoundaryPill state="locked" />}
          >
            <PropList
              items={[
                {
                  label: t("hand.detail.propTargetId", "目标标识"),
                  labelExtra: <AiContextIndicator tooltip={t("hand.aiTip.skillTargetId", "该标识作为 Skill 名称与调用入口提供给 AI")} />,
                  value: (
                    <span className="hand-copy-value-row">
                      <span className="hand-copy-value-text" title={data.targetId}>{data.targetId}</span>
                      <CopyTargetIdButton
                        value={data.targetId}
                        copied={copiedTargetId}
                        onCopy={(val) => void handleCopyTargetId(val)}
                      />
                    </span>
                  ),
                  mono: true,
                },
                { label: t("hand.detail.propEntryFile", "入口文件"), value: data.entryFile, mono: true },
                { label: t("hand.detail.propDigest", "内容指纹"), value: <span title={data.digest}>{`${data.digest.slice(0, 16)}…`}</span>, mono: true },
                data.harnessSource
                  ? { label: t("hand.detail.propNativeSource", "原生来源"), value: `${data.harnessSource.displayName} · ${data.harnessSource.sourcePath}`, mono: true }
                  : null,
              ]}
            />
          </ConfigSectionCard>
        </ConfigSubTabPanel>

        <ConfigSubTabPanel id="refs" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          <ParentCombinationsCard parentCombos={parentCombos} onJump={onJump} />
          <ConsumerUsageCard usage={usage} />
        </ConfigSubTabPanel>
      </div>
    </div>
  );
}

interface McpDraftSlice {
  name: string;
  targetId: string;
  transport: "stdio" | "http" | "sse";
  command: string;
  cwd: string;
  argsText: string;
  envText: string;
  url: string;
  headersText: string;
}

function McpDetailView(props: ResourceDetailProps & { data: McpDetail; usage: ConsumerUsage }) {
  const {
    data, usage, active, justCreated, mcp, combinations, allTags,
    harnessRefreshTick, mcpSecretsResetTick,
    onBack, onDirtyChange, onSaved, onJump, onJumpHarnessTab, onRefreshCurrentMcp, onSaveUserTags,
    onOpenPublish, onDeleteMcp,
  } = props;
  const locale = useUiLocale();
  const bridge = useUiBridge();
  const toast = usePaperToast();
  const idPrefix = useId();
  const [subTab, setSubTab] = useState<McpSubTab>("conn");
  const [saving, setSaving] = useState(false);
  const readOnly = Boolean(data.harnessSource);

  const serverSlice = useMemo<McpDraftSlice>(
    () => ({
      name: data.name,
      targetId: data.targetId,
      transport: data.transport,
      command: data.command ?? "",
      cwd: data.cwd ?? "",
      argsText: (data.args ?? []).join("\n"),
      envText: data.env.filter((r) => r.secret !== false).map((r) => r.key).join("\n"),
      url: data.url ?? "",
      headersText: data.headers.filter((r) => r.secret !== false).map((r) => r.key).join("\n"),
    }),
    [data],
  );
  const card = useSectionCardState(serverSlice, { entityKey: data.id });
  const dirty = !readOnly && card.dirty;
  const pristineRef = useRef<{ id: string; slice: McpDraftSlice }>({ id: data.id, slice: serverSlice });
  if (pristineRef.current.id !== data.id || !card.dirty) {
    pristineRef.current = { id: data.id, slice: serverSlice };
  }

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const transportOptions = useMemo(
    () => [
      { value: "stdio", label: t("hand.form.transportStdio", "stdio · 本地子进程") },
      { value: "http", label: t("hand.form.transportHttp", "http · Streamable HTTP") },
      { value: "sse", label: t("hand.form.transportSse", "sse · SSE 事件流") },
    ],
    [locale],
  );

  const summary = mcp.find((m) => m.id === data.id);
  const marketCategories = readItemMarketCategories(data.marketCategories?.length ? data : (summary ?? data));
  const fromMarket = Boolean(data.fromMarket ?? summary?.fromMarket);
  const tags = readItemUserTags(summary ?? data);
  const parentCombos = combinations.filter((c) =>
    c.items.some((it) => it.collection === "tool-manager.mcp" && it.id === data.id),
  );
  const missingSecretCount = [...data.env, ...data.headers].filter((r) => r.secret !== false && !r.configured).length;
  const entryStr =
    data.transport === "stdio" ? [data.command, ...(data.args ?? [])].filter(Boolean).join(" ") : (data.url ?? "");
  const subtitleParts = [
    data.transport.toUpperCase(),
    data.targetId,
    data.harnessSource ? t("hand.card.mappedFrom", "来自 {name} · 映射", { name: data.harnessSource.displayName }) : null,
    fromMarket ? marketSourceLabel() : null,
  ].filter(Boolean);

  const handleSaveMcp = async () => {
    if (!bridge || saving || readOnly) return;
    const snap = card.draft;
    const trimmedName = snap.name.trim();
    if (!trimmedName) {
      const msg = t("hand.val.nameRequired", "请输入名称。");
      toast.push({ tone: "error", text: msg });
      focusFormField(`${idPrefix}-name`);
      return;
    }
    const idCheck = validateHikooIdInput(snap.targetId, { required: false });
    if (!idCheck.valid) {
      toast.push({ tone: "error", text: idCheck.message });
      focusFormField(`${idPrefix}-target`);
      return;
    }
    if (snap.transport === "stdio" && !snap.command.trim()) {
      const msg = t("hand.val.commandRequired", "请输入可执行命令。");
      toast.push({ tone: "error", text: msg });
      focusFormField(`${idPrefix}-cmd`);
      return;
    }
    if (snap.transport !== "stdio" && !snap.url.trim()) {
      const msg = t("hand.val.urlRequired", "请输入服务地址 URL。");
      toast.push({ tone: "error", text: msg });
      focusFormField(`${idPrefix}-url`);
      return;
    }
    const pristine = pristineRef.current.slice;
    const entityId = data.id;
    const transportChanged = snap.transport !== pristine.transport;
    setSaving(true);
    try {
      const trimmedTarget = snap.targetId.trim();
      const payload: Record<string, unknown> = {
        id: entityId,
        name: trimmedName,
        ...(trimmedTarget ? { targetId: trimmedTarget } : {}),
        transport: snap.transport,
      };
      let sentEnv = false;
      let sentHeaders = false;
      if (snap.transport === "stdio") {
        payload.command = snap.command.trim();
        payload.args = snap.argsText.split(/\r?\n/).filter((line) => line.length > 0);
        const trimmedCwd = snap.cwd.trim();
        if (trimmedCwd) payload.cwd = trimmedCwd;
        const nextEnv = credentialKeys(snap.envText);
        if (transportChanged || JSON.stringify(nextEnv) !== JSON.stringify(credentialKeys(pristine.envText))) {
          payload.env = nextEnv;
          sentEnv = true;
        }
      } else {
        payload.url = snap.url.trim();
        const nextHeaders = credentialKeys(snap.headersText);
        if (transportChanged || JSON.stringify(nextHeaders) !== JSON.stringify(credentialKeys(pristine.headersText))) {
          payload.headers = nextHeaders;
          sentHeaders = true;
        }
      }
      const rec = await bridge.invoke<{ id: string }>("ui.mcp.save", payload);
      const committed: McpDraftSlice = {
        ...snap,
        envText: sentEnv ? snap.envText : serverSlice.envText,
        headersText: sentHeaders ? snap.headersText : serverSlice.headersText,
      };
      if (!sentEnv || !sentHeaders) {
        card.setDraft((prev) => ({
          ...prev,
          envText: sentEnv ? prev.envText : serverSlice.envText,
          headersText: sentHeaders ? prev.headersText : serverSlice.headersText,
        }));
      }
      card.commit(committed, entityId);
      pristineRef.current = { id: entityId, slice: committed };
      await onSaved({
        id: rec.id,
        title: trimmedName || rec.id,
        meta: `${snap.transport.toUpperCase()} · ${trimmedTarget || rec.id}`,
      });
    } catch (err) {
      toast.push({ tone: "error", text: errorText(err) });
    } finally {
      setSaving(false);
    }
  };

  const panelClass = `spc-panel hand-detail-cards${justCreated ? " spc-unlock-enter" : ""}`;

  return (
    <div className="sp-inspector" key={`mcp:${data.id}`}>
      <DetailBar
        leading={<KindLeadingBadge kind="mcp" />}
        title={data.name}
        subtitle={subtitleParts.join(" · ")}
        onBack={onBack}
        meta={
          <>
            {dirty && <SaveBoundaryPill state="dirty" />}
            <span className="hand-badge hand-badge--mcp">{data.transport.toUpperCase()}</span>
          </>
        }
        actions={
          <ActionMenu
            ariaLabel={t("hand.action.more", "更多操作")}
            items={[
              ...(!readOnly && onOpenPublish
                ? [
                    {
                      id: "publish-mcp",
                      label: t("hand.action.publish", "发布到市场"),
                      onSelect: () => onOpenPublish("mcp", data.id),
                    },
                  ]
                : []),
              {
                id: "delete-mcp",
                label: readOnly ? t("hand.action.unlink", "断开关联") : t("hand.action.delete", "删除"),
                danger: true,
                separatorBefore: !readOnly && Boolean(onOpenPublish),
                onSelect: () => onDeleteMcp(data.id, data.name),
              },
            ]}
          />
        }
      />

      <ConfigSubTabs<McpSubTab>
        idPrefix={`${idPrefix}-sub`}
        ariaLabel={t("hand.subtab.aria", "资源详情分区")}
        value={subTab}
        onChange={setSubTab}
        items={[
          { id: "conn", label: t("hand.subtab.mcpConn", "连接配置"), dirty },
          {
            id: "secrets",
            label: t("hand.subtab.mcpSecrets", "凭据与检测"),
            badge: missingSecretCount > 0 ? missingSecretCount : undefined,
            badgeTone: missingSecretCount > 0 ? "warn" : "default",
          },
          { id: "tagsSource", label: t("hand.subtab.tagsSource", "标签与来源") },
          { id: "refs", label: t("hand.subtab.refs", "引用关系"), badge: parentCombos.length + usage.users.length || undefined },
        ]}
      />

      <div className={panelClass}>
        <ConfigSubTabPanel id="conn" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          {readOnly ? (
            <ConfigSectionCard
              title={t("hand.detail.mcpOverview", "连接概览与来源")}
              badge={<SaveBoundaryPill state="locked" label={t("hand.pill.readonly", "原生只读来源")} />}
            >
              <PropList
                items={[
                  {
                    label: t("hand.detail.propTargetId", "目标标识"),
                    labelExtra: (
                      <AiContextIndicator
                        tooltip={t(
                          "hand.aiTip.mcpTargetId",
                          "该标识作为 MCP 工具命名空间前缀提供给 AI（连接命令、地址与密钥本身不进入对话上下文）",
                        )}
                      />
                    ),
                    value: data.targetId,
                    mono: true,
                  },
                  { label: t("hand.detail.propTransport", "传输方式"), value: data.transport },
                  {
                    label: data.transport === "stdio" ? t("hand.detail.propCommand", "执行入口") : t("hand.detail.propUrl", "服务地址"),
                    value: entryStr,
                    mono: true,
                  },
                  data.cwd ? { label: t("hand.detail.propCwd", "工作目录"), value: data.cwd, mono: true } : null,
                  { label: t("hand.detail.propNativeSource", "原生来源"), value: `${data.harnessSource!.displayName} · ${data.harnessSource!.sourcePath}`, mono: true },
                ]}
              />
              <Notice
                tone="info"
                title={t("hand.detail.mcpNativeTitle", "来自 {name} · 安全映射", { name: data.harnessSource!.displayName })}
                text={t("hand.detail.mcpNativeText", "配置由原 Harness 只读映射（敏感键已自动隔离进 Vault，原配置文件一字未改），可供其他引擎跨引擎选用。点击「断开关联」只移除受管映射与 Vault 副本，绝不改原文件。")}
              />
            </ConfigSectionCard>
          ) : (
            <ConfigSectionCard
              title={t("hand.subtab.mcpConn", "连接配置")}
              subtitle={t("hand.form.mcpEditSub", "更新命令、地址或凭据键名后，请前往「凭据与检测」核对密钥并签认执行目标。")}
              dirty={dirty}
              badge={<SaveBoundaryPill state={dirty ? "dirty" : "active"} />}
              footActions={
                <CardSaveBar
                  dirty={dirty}
                  saving={saving}
                  canSave={!saving}
                  changeToken={card.changeToken}
                  onSave={handleSaveMcp}
                  onReset={card.reset}
                />
              }
            >
              <div className="sp-form">
                <div className="sp-form-row">
                  <Field
                    label={t("hand.form.name", "名称")}
                    htmlFor={`${idPrefix}-name`}
                    required
                    error={!card.draft.name.trim() ? t("hand.val.nameRequired", "请输入名称。") : undefined}
                    reserveMessageSlot
                  >
                    <input
                      id={`${idPrefix}-name`}
                      className="sp-input"
                      value={card.draft.name}
                      aria-invalid={!card.draft.name.trim() || undefined}
                      onChange={(e) => card.patchDraft({ name: e.target.value })}
                    />
                  </Field>
                  <ResourceIdField
                    id={`${idPrefix}-target`}
                    name="targetId"
                    label={
                      <>
                        {t("hand.detail.propTargetId", "目标标识")}
                        <AiContextIndicator
                          tooltip={t(
                            "hand.aiTip.mcpTargetId",
                            "该标识作为 MCP 工具命名空间前缀提供给 AI（连接命令、地址与密钥本身不进入对话上下文）",
                          )}
                        />
                      </>
                    }
                    value={card.draft.targetId}
                    onChange={(next) => card.patchDraft({ targetId: next })}
                    required={false}
                    resetKey={data.id}
                  />
                </div>
                <Field label={t("hand.detail.propTransport", "传输方式")} htmlFor={`${idPrefix}-transport`}>
                  <Select
                    id={`${idPrefix}-transport`}
                    ariaLabel={t("hand.detail.propTransport", "传输方式")}
                    options={transportOptions}
                    value={card.draft.transport}
                    onChange={(v) => card.patchDraft({ transport: v as McpDraftSlice["transport"] })}
                  />
                </Field>
                {card.draft.transport === "stdio" ? (
                  <>
                    <div className="sp-form-row">
                      <Field
                        label={t("hand.detail.propCommand", "执行入口")}
                        htmlFor={`${idPrefix}-cmd`}
                        required
                        error={!card.draft.command.trim() ? t("hand.val.commandRequired", "请输入可执行命令。") : undefined}
                        reserveMessageSlot
                      >
                        <input
                          id={`${idPrefix}-cmd`}
                          className="sp-input sp-input--mono"
                          value={card.draft.command}
                          aria-invalid={!card.draft.command.trim() || undefined}
                          placeholder="npx"
                          onChange={(e) => card.patchDraft({ command: e.target.value })}
                        />
                      </Field>
                      <McpCwdField
                        id={`${idPrefix}-cwd`}
                        value={card.draft.cwd}
                        onChange={(next) => card.patchDraft({ cwd: next })}
                      />
                    </div>
                    <Field label={t("hand.form.argsLabel", "启动参数（每行一项）")} htmlFor={`${idPrefix}-args`}>
                      <textarea
                        id={`${idPrefix}-args`}
                        className="sp-textarea sp-input--mono"
                        rows={4}
                        value={card.draft.argsText}
                        onChange={(e) => card.patchDraft({ argsText: e.target.value })}
                      />
                    </Field>
                    <Field label={t("hand.form.envKeysLabel", "环境变量凭据键名（每行一个，值在「凭据与检测」存入 Vault）")} htmlFor={`${idPrefix}-env`}>
                      <textarea
                        id={`${idPrefix}-env`}
                        className="sp-textarea sp-input--mono"
                        rows={3}
                        value={card.draft.envText}
                        placeholder="GITHUB_TOKEN"
                        onChange={(e) => card.patchDraft({ envText: e.target.value })}
                      />
                    </Field>
                  </>
                ) : (
                  <>
                    <Field
                      label={t("hand.detail.propUrl", "服务地址")}
                      htmlFor={`${idPrefix}-url`}
                      required
                      error={!card.draft.url.trim() ? t("hand.val.urlRequired", "请输入服务地址 URL。") : undefined}
                      reserveMessageSlot
                    >
                      <input
                        id={`${idPrefix}-url`}
                        className="sp-input sp-input--mono"
                        value={card.draft.url}
                        aria-invalid={!card.draft.url.trim() || undefined}
                        placeholder="https://example.com/mcp"
                        onChange={(e) => card.patchDraft({ url: e.target.value })}
                      />
                    </Field>
                    <Field label={t("hand.form.headerKeysLabel", "请求头凭据键名（每行一个，值在「凭据与检测」存入 Vault）")} htmlFor={`${idPrefix}-headers`}>
                      <textarea
                        id={`${idPrefix}-headers`}
                        className="sp-textarea sp-input--mono"
                        rows={3}
                        value={card.draft.headersText}
                        placeholder="Authorization"
                        onChange={(e) => card.patchDraft({ headersText: e.target.value })}
                      />
                    </Field>
                  </>
                )}
              </div>
            </ConfigSectionCard>
          )}
        </ConfigSubTabPanel>

        <ConfigSubTabPanel id="secrets" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          <McpSecretsPanel
            mcp={data}
            active={active && subTab === "secrets"}
            readOnly={readOnly}
            harnessRefreshTick={harnessRefreshTick}
            secretsResetTick={mcpSecretsResetTick}
            onRefreshMcp={onRefreshCurrentMcp}
            onJumpHarnessTab={onJumpHarnessTab}
          />
        </ConfigSubTabPanel>

        <ConfigSubTabPanel id="tagsSource" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          <ResourceTaxonomyCard
            itemKey={`mcp:${data.id}`}
            userTags={tags}
            allTags={allTags}
            fromMarket={fromMarket}
            marketCategories={marketCategories}
            onSaveUserTags={(next) => onSaveUserTags("mcp", data.id, next)}
          />
          <ConfigSectionCard
            title={t("hand.detail.mcpOverview", "连接概览与来源")}
            badge={<SaveBoundaryPill state="locked" />}
          >
            <PropList
              items={[
                {
                  label: t("hand.detail.propTargetId", "目标标识"),
                  labelExtra: (
                    <AiContextIndicator
                      tooltip={t(
                        "hand.aiTip.mcpTargetId",
                        "该标识作为 MCP 工具命名空间前缀提供给 AI（连接命令、地址与密钥本身不进入对话上下文）",
                      )}
                    />
                  ),
                  value: data.targetId,
                  mono: true,
                },
                { label: t("hand.detail.propTransport", "传输方式"), value: data.transport },
                data.harnessSource
                  ? { label: t("hand.detail.propNativeSource", "原生来源"), value: `${data.harnessSource.displayName} · ${data.harnessSource.sourcePath}`, mono: true }
                  : null,
              ]}
            />
          </ConfigSectionCard>
        </ConfigSubTabPanel>

        <ConfigSubTabPanel id="refs" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          <ParentCombinationsCard parentCombos={parentCombos} onJump={onJump} />
          <ConsumerUsageCard usage={usage} />
        </ConfigSubTabPanel>
      </div>
    </div>
  );
}

interface ComboDraftSlice {
  name: string;
  description: string;
  chosen: string[];
}

function ComboDetailView(props: ResourceDetailProps & { data: CombinationRecord; usage: ConsumerUsage }) {
  const {
    data, usage, justCreated, skills, mcp, combinations, allTags,
    onBack, onDirtyChange, onSaved, onJump, onSaveUserTags, onDeleteCombo,
    onLaunchCombo,
  } = props;
  useUiLocale();
  const bridge = useUiBridge();
  const toast = usePaperToast();
  const idPrefix = useId();
  const [subTab, setSubTab] = useState<ComboSubTab>("basic");
  const [filterText, setFilterText] = useState("");
  const [saving, setSaving] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const expandedKeysRef = useRef<ReadonlySet<string>>(expandedKeys);
  expandedKeysRef.current = expandedKeys;
  const [previewCache, setPreviewCache] = useState<Record<string, ComboPreviewEntry>>({});
  const previewCacheRef = useRef<Record<string, ComboPreviewEntry>>(previewCache);
  previewCacheRef.current = previewCache;
  const inFlightRef = useRef<Map<string, string>>(new Map());
  const itemSeqRef = useRef<Map<string, number>>(new Map());
  const comboEpochRef = useRef(0);
  const digestByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of skills) map.set(`skill:${s.id}`, fieldOf(s, "digest"));
    for (const m of mcp) map.set(`mcp:${m.id}`, fieldOf(m, "digest"));
    return map;
  }, [skills, mcp]);
  const digestByKeyRef = useRef(digestByKey);
  digestByKeyRef.current = digestByKey;

  const serverSlice = useMemo<ComboDraftSlice>(
    () => ({
      name: data.name,
      description: data.description ?? "",
      chosen: data.items.map((r) => `${r.collection}|${r.id}`),
    }),
    [data],
  );
  const card = useSectionCardState(serverSlice, { entityKey: data.id });
  const dirty = card.dirty;
  const pristineRef = useRef<{ id: string; slice: ComboDraftSlice; revision: string }>({
    id: data.id,
    slice: serverSlice,
    revision: data.revision,
  });
  if (pristineRef.current.id !== data.id || !card.dirty) {
    pristineRef.current = { id: data.id, slice: serverSlice, revision: data.revision };
  }

  useEffect(() => {
    comboEpochRef.current += 1;
    inFlightRef.current.clear();
    itemSeqRef.current.clear();
    expandedKeysRef.current = new Set();
    previewCacheRef.current = {};
    setFilterText("");
    setExpandedKeys(new Set());
    setPreviewCache({});
  }, [data.id]);

  useEffect(
    () => () => {
      comboEpochRef.current += 1;
      inFlightRef.current.clear();
      itemSeqRef.current.clear();
    },
    [],
  );

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const comboSummary = combinations.find((c) => c.id === data.id);
  const marketCategories = readItemMarketCategories(data.marketCategories?.length ? data : (comboSummary ?? data));
  const fromMarket = Boolean(data.fromMarket ?? comboSummary?.fromMarket);
  const comboTags = readItemUserTags(comboSummary ?? data);
  const comboSubtitle = [
    t("hand.card.toolsCount", "{count} 项工具", { count: data.items.length }),
    `rev ${data.revision.slice(0, 10)}`,
    data.description || null,
  ].filter(Boolean).join(" · ");

  const unavailable = useMemo(
    () =>
      data.items.filter(
        (r) => !(r.collection === "tool-manager.skills" ? skills : mcp).some((item) => item.id === r.id),
      ),
    [data.items, mcp, skills],
  );
  const q = filterText.trim().toLowerCase();
  const matchSkills = useMemo(
    () => skills.filter((s) => !q || `${s.title} ${s.id}`.toLowerCase().includes(q)),
    [q, skills],
  );
  const matchMcps = useMemo(
    () => mcp.filter((m) => !q || `${m.title} ${m.id}`.toLowerCase().includes(q)),
    [mcp, q],
  );
  const chosenSet = useMemo(() => new Set(card.draft.chosen), [card.draft.chosen]);

  const toggleItem = (key: string, checked: boolean) => {
    card.setDraft((prev) => ({
      ...prev,
      chosen: checked
        ? (prev.chosen.includes(key) ? prev.chosen : [...prev.chosen, key])
        : prev.chosen.filter((k) => k !== key),
    }));
  };

  const fetchItemPreview = async (kind: "skill" | "mcp", id: string, force = false, digestOverride?: string) => {
    if (!bridge) return;
    const cacheKey = `${kind}:${id}`;
    const targetDigest = digestOverride ?? digestByKeyRef.current.get(cacheKey) ?? "";
    if (inFlightRef.current.get(cacheKey) === targetDigest) return;
    const cached = previewCacheRef.current[cacheKey];
    if (!force && cached?.status === "loaded" && cached.digest === targetDigest) {
      return;
    }
    const reqSeq = (itemSeqRef.current.get(cacheKey) ?? 0) + 1;
    itemSeqRef.current.set(cacheKey, reqSeq);
    inFlightRef.current.set(cacheKey, targetDigest);
    const epoch = comboEpochRef.current;
    setPreviewCache((prev) => ({ ...prev, [cacheKey]: { status: "loading", digest: targetDigest } }));
    try {
      if (kind === "skill") {
        const detail = await bridge.invoke<SkillDetail>("ui.skills.get", { id });
        if (epoch !== comboEpochRef.current || itemSeqRef.current.get(cacheKey) !== reqSeq) return;
        setPreviewCache((prev) => ({
          ...prev,
          [cacheKey]: { status: "loaded", kind: "skill", data: detail, digest: targetDigest },
        }));
      } else {
        const detail = await bridge.invoke<McpDetail>("ui.mcp.get", { id });
        if (epoch !== comboEpochRef.current || itemSeqRef.current.get(cacheKey) !== reqSeq) return;
        setPreviewCache((prev) => ({
          ...prev,
          [cacheKey]: { status: "loaded", kind: "mcp", data: detail, digest: targetDigest },
        }));
      }
    } catch (err) {
      if (epoch !== comboEpochRef.current || itemSeqRef.current.get(cacheKey) !== reqSeq) return;
      setPreviewCache((prev) => ({
        ...prev,
        [cacheKey]: { status: "error", message: errorText(err), digest: targetDigest },
      }));
    } finally {
      if (epoch === comboEpochRef.current && itemSeqRef.current.get(cacheKey) === reqSeq) {
        inFlightRef.current.delete(cacheKey);
      }
    }
  };

  useEffect(() => {
    const staleCollapsed: string[] = [];
    const staleExpanded: Array<{ kind: "skill" | "mcp"; id: string; digest: string }> = [];
    for (const [cacheKey, entry] of Object.entries(previewCacheRef.current)) {
      const nextDigest = digestByKey.get(cacheKey);
      if (nextDigest === undefined) {
        staleCollapsed.push(cacheKey);
        continue;
      }
      if (entry.digest === nextDigest) continue;
      if (expandedKeysRef.current.has(cacheKey)) {
        const sep = cacheKey.indexOf(":");
        const kind = cacheKey.slice(0, sep) as "skill" | "mcp";
        staleExpanded.push({ kind, id: cacheKey.slice(sep + 1), digest: nextDigest });
      } else {
        staleCollapsed.push(cacheKey);
      }
    }
    if (staleCollapsed.length > 0) {
      for (const cacheKey of staleCollapsed) {
        itemSeqRef.current.set(cacheKey, (itemSeqRef.current.get(cacheKey) ?? 0) + 1);
        inFlightRef.current.delete(cacheKey);
      }
      setPreviewCache((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const cacheKey of staleCollapsed) {
          if (cacheKey in next) {
            delete next[cacheKey];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
    for (const item of staleExpanded) {
      void fetchItemPreview(item.kind, item.id, true, item.digest);
    }
  }, [digestByKey]);

  const toggleExpand = (kind: "skill" | "mcp", id: string) => {
    const cacheKey = `${kind}:${id}`;
    const willOpen = !expandedKeys.has(cacheKey);
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (willOpen) next.add(cacheKey);
      else next.delete(cacheKey);
      return next;
    });
    if (willOpen) void fetchItemPreview(kind, id);
  };

  const handleSaveCombo = async () => {
    if (!bridge || saving) return;
    const snap = card.draft;
    const trimmedName = snap.name.trim();
    if (!trimmedName) {
      const msg = t("hand.val.nameRequired", "请输入名称。");
      toast.push({ tone: "error", text: msg });
      focusFormField(`${idPrefix}-cname`);
      return;
    }
    const pristine = pristineRef.current;
    const entityId = data.id;
    setSaving(true);
    try {
      const itemsChanged =
        snap.chosen.length !== pristine.slice.chosen.length ||
        snap.chosen.some((k, i) => k !== pristine.slice.chosen[i]);
      const items = itemsChanged
        ? (() => {
            const existingVersions = new Map(
              data.items.filter((item) => item.version).map((item) => [`${item.collection}|${item.id}`, item.version!]),
            );
            return snap.chosen.map((raw) => {
              const [collection, id] = raw.split("|");
              const version = existingVersions.get(raw);
              return version ? { collection, id, version } : { collection, id };
            });
          })()
        : data.items;
      if (items.length === 0) throw new Error(t("hand.form.comboNeedOne", "请至少选择一项 Skill 或 MCP。"));
      const trimmedDesc = snap.description.trim();
      const rec = await bridge.invoke<{ id: string }>("ui.combinations.save", {
        id: entityId,
        expectedRevision: itemsChanged ? pristine.revision : data.revision,
        name: trimmedName,
        ...(trimmedDesc ? { description: trimmedDesc } : {}),
        items,
      });
      const committed: ComboDraftSlice = itemsChanged ? snap : { ...snap, chosen: serverSlice.chosen };
      if (!itemsChanged) {
        card.setDraft((prev) => ({ ...prev, chosen: serverSlice.chosen }));
      }
      card.commit(committed, entityId);
      pristineRef.current = { id: entityId, slice: committed, revision: data.revision };
      await onSaved({
        id: rec.id,
        title: trimmedName || rec.id,
        meta: t("hand.card.toolsCount", "{count} 项工具", { count: items.length }),
      });
    } catch (err) {
      toast.push({ tone: "error", text: errorText(err) });
    } finally {
      setSaving(false);
    }
  };

  const panelClass = `spc-panel hand-detail-cards${justCreated ? " spc-unlock-enter" : ""}`;

  return (
    <div className="sp-inspector" key={`combination:${data.id}`}>
      <DetailBar
        leading={<KindLeadingBadge kind="combination" />}
        title={data.name}
        subtitle={comboSubtitle}
        onBack={onBack}
        meta={
          <>
            {dirty && <SaveBoundaryPill state="dirty" />}
            <span className="hand-badge hand-badge--combo">{t("hand.kind.comboShort", "组合")}</span>
          </>
        }
        actions={
          <>
            {onLaunchCombo && (
              <Button
                size="small"
                variant="primary"
                data-action="launch-combo"
                onClick={() => onLaunchCombo({ id: data.id, name: data.name })}
              >
                {t("hand.action.launchCombo", "直接启动")}
              </Button>
            )}
            <ActionMenu
              ariaLabel={t("hand.action.more", "更多操作")}
              items={[
                {
                  id: "delete-combo",
                  label: t("hand.action.delete", "删除"),
                  danger: true,
                  onSelect: () => onDeleteCombo(data.id, data.name),
                },
              ]}
            />
          </>
        }
      />

      <ConfigSubTabs<ComboSubTab>
        idPrefix={`${idPrefix}-sub`}
        ariaLabel={t("hand.subtab.aria", "资源详情分区")}
        value={subTab}
        onChange={setSubTab}
        items={[
          { id: "basic", label: t("hand.subtab.comboBasic", "基本与条目"), dirty, badge: card.draft.chosen.length },
          { id: "tagsRefs", label: t("hand.subtab.comboTagsRefs", "标签与引用"), badge: usage.users.length || undefined },
        ]}
      />

      <div className={panelClass}>
        <ConfigSubTabPanel id="basic" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          <ConfigSectionCard
            title={t("hand.detail.comboOverview", "包含的工具条目")}
            count={card.draft.chosen.length}
            dirty={dirty}
            badge={<SaveBoundaryPill state={dirty ? "dirty" : "active"} />}
            footActions={
              <CardSaveBar
                dirty={dirty}
                saving={saving}
                canSave={!saving}
                changeToken={card.changeToken}
                onSave={handleSaveCombo}
                onReset={card.reset}
              />
            }
          >
            <div className="sp-form">
              <div className="sp-form-row">
                <Field
                  label={t("hand.form.name", "名称")}
                  htmlFor={`${idPrefix}-cname`}
                  required
                  error={!card.draft.name.trim() ? t("hand.val.nameRequired", "请输入名称。") : undefined}
                  reserveMessageSlot
                >
                  <input
                    id={`${idPrefix}-cname`}
                    className="sp-input"
                    value={card.draft.name}
                    aria-invalid={!card.draft.name.trim() || undefined}
                    onChange={(e) => card.patchDraft({ name: e.target.value })}
                  />
                </Field>
                <Field label={t("hand.detail.propDesc", "组合说明")} htmlFor={`${idPrefix}-cdesc`}>
                  <input
                    id={`${idPrefix}-cdesc`}
                    className="sp-input"
                    value={card.draft.description}
                    onChange={(e) => card.patchDraft({ description: e.target.value })}
                  />
                </Field>
              </div>
              <Field label={t("hand.form.comboPick", "勾选包含的 Skill 与 MCP")} htmlFor={`${idPrefix}-cfilter`}>
                <input
                  id={`${idPrefix}-cfilter`}
                  type="search"
                  className="sp-input"
                  value={filterText}
                  placeholder={t("hand.form.comboFilterPh", "筛选 Skill 或 MCP…")}
                  onChange={(e) => setFilterText(e.target.value)}
                />
              </Field>
              <div className="hand-combo-checklist" data-combo-checklist="">
                {[
                  ...matchSkills.map((item) => ({ kind: "skill" as const, collection: "tool-manager.skills", item })),
                  ...matchMcps.map((item) => ({ kind: "mcp" as const, collection: "tool-manager.mcp", item })),
                ].map(({ kind, collection, item }) => {
                  const key = `${collection}|${item.id}`;
                  const cacheKey = `${kind}:${item.id}`;
                  const expanded = expandedKeys.has(cacheKey);
                  const entry = previewCache[cacheKey];
                  const panelId = `${idPrefix}-acc-${kind}-${item.id}`;
                  return (
                    <div
                      className="hand-combo-item"
                      data-open={expanded ? "true" : "false"}
                      data-combo-row={cacheKey}
                      key={key}
                    >
                      <div className={`sp-row sp-row--compact hand-combo-row${expanded ? " is-expanded" : ""}`}>
                        <span className="sp-row-lead">
                          <input
                            type="checkbox"
                            className="hand-combo-checkbox"
                            checked={chosenSet.has(key)}
                            aria-label={t("hand.combo.toggleCheck", "勾选 {name}", { name: item.title })}
                            onChange={(e) => toggleItem(key, e.target.checked)}
                          />
                        </span>
                        <button
                          type="button"
                          className="sp-row-main hand-combo-toggle"
                          aria-expanded={expanded}
                          aria-controls={panelId}
                          onClick={() => toggleExpand(kind, item.id)}
                        >
                          <span className="sp-row-title">
                            <span className="sp-row-name" title={item.title}>{item.title}</span>
                          </span>
                        </button>
                        <span className="sp-row-aside">
                          <span className={badgeClassForKind(kind)}>
                            {kind === "skill" ? t("hand.kind.skill", "Skill") : t("hand.kind.mcp", "MCP")}
                          </span>
                        </span>
                        <span className="sp-row-end">
                          <button
                            type="button"
                            className="hand-combo-chev-btn"
                            tabIndex={-1}
                            aria-hidden="true"
                            onClick={() => toggleExpand(kind, item.id)}
                          >
                            <svg className="hand-combo-chev" viewBox="0 0 16 16" aria-hidden="true">
                              <path d="M4 6.5L8 10.5L12 6.5" />
                            </svg>
                          </button>
                        </span>
                      </div>
                      <div id={panelId} className="hand-combo-acc-panel">
                        <div className="hand-combo-acc-inner" inert={!expanded || undefined}>
                          {(expanded || Boolean(entry)) && (
                            <ComboItemPreviewCard
                              kind={kind}
                              item={item}
                              entry={entry}
                              onRetry={() => void fetchItemPreview(kind, item.id, true)}
                              onOpenDetail={() => onJump({ kind, id: item.id })}
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
                {!q &&
                  unavailable.map((it) => {
                    const key = `${it.collection}|${it.id}`;
                    return (
                      <div className="hand-combo-item is-unavailable" data-combo-row={`missing:${it.id}`} key={key}>
                        <div className="sp-row sp-row--compact hand-combo-row">
                          <span className="sp-row-lead">
                            <input
                              type="checkbox"
                              className="hand-combo-checkbox"
                              checked={chosenSet.has(key)}
                              aria-label={t("hand.combo.toggleCheck", "勾选 {name}", { name: it.id })}
                              onChange={(e) => toggleItem(key, e.target.checked)}
                            />
                          </span>
                          <span className="sp-row-main">
                            <span className="sp-row-title">
                              <span className="sp-row-name sp-selectable" title={it.id}>{it.id}</span>
                            </span>
                            <span className="sp-row-sub">
                              {t("hand.combo.unavailableHint", "本机未安装，保存前可取消勾选移除")}
                            </span>
                          </span>
                          <span className="sp-row-aside">
                            <StatusBadge tone="error">{t("hand.detail.notInstalled", "未安装")}</StatusBadge>
                          </span>
                        </div>
                      </div>
                    );
                  })}
                {matchSkills.length === 0 && matchMcps.length === 0 && (Boolean(q) || unavailable.length === 0) && (
                  <p className="hand-combo-empty" data-combo-empty={q ? "filter" : "none"}>
                    {q
                      ? t("hand.combo.emptyFilter", "没有匹配的 Skill 或 MCP，试试清空筛选词。")
                      : t("hand.combo.emptyTools", "暂无可选 Skill 或 MCP，请先导入 Skill 或登记 MCP。")}
                  </p>
                )}
              </div>
            </div>
          </ConfigSectionCard>
        </ConfigSubTabPanel>

        <ConfigSubTabPanel id="tagsRefs" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          <ResourceTaxonomyCard
            itemKey={`combination:${data.id}`}
            userTags={comboTags}
            allTags={allTags}
            fromMarket={fromMarket}
            marketCategories={marketCategories}
            onSaveUserTags={(next) => onSaveUserTags("combination", data.id, next)}
          />
          <ConsumerUsageCard usage={usage} />
        </ConfigSubTabPanel>
      </div>
    </div>
  );
}

export function ResourceDetail(props: ResourceDetailProps) {
  if (props.detail.kind === "skill") {
    return <SkillDetailView {...props} data={props.detail.data} usage={props.detail.usage} />;
  }
  if (props.detail.kind === "mcp") {
    return <McpDetailView {...props} data={props.detail.data} usage={props.detail.usage} />;
  }
  return <ComboDetailView {...props} data={props.detail.data} usage={props.detail.usage} />;
}
