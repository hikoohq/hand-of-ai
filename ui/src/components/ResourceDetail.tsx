import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ActionMenu,
  AdvancedSection,
  AiContextIndicator,
  Button,
  CollapsibleDocBlock,
  ConfigSectionCard,
  ConfigSubTabPanel,
  ConfigSubTabs,
  DetailBar,
  Field,
  HelpTip,
  MarketCategoryList,
  Notice,
  PageSaveBar,
  PropList,
  ResourceIdField,
  Select,
  StatusBadge,
  UserTagEditor,
  deepEqualSlice,
  focusFormField,
  usePageDraftState,
  usePaperToast,
  useUiBridge,
  useUiLocale,
  validateHikooIdInput,
  type AdvancedSummaryItem,
  type PageSaveBarDirtySection,
  type PageSaveValidationIssue,
} from "@hikoo-core/ai-weaver-ui/react";
import {
  consumerKindLabel,
  credentialKeys,
  errorText,
  fieldOf,
  marketSourceLabel,
  mcpUrlErrorMessage,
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
import {
  buildMcpDraftBindings,
  buildMcpUpdatePayload,
  buildSkillUpdatePayload,
  copyTextToClipboard,
  countMissingMcpSecrets,
  findParentCombinations,
  reconcileMcpDraftAfterSave,
  resolveEditedTargetId,
  resolveSavedTargetId,
  sameMcpConn,
  sameMcpSecrets,
  sameSkillBasic,
  validateUserTagsReason,
  type McpPageDraft,
  type SkillPageDraft,
} from "../resource-identity-model.js";
import {
  adoptSkillConflictDiskContent,
  commitSkillSavedRevision,
  computeSkillContentDiff,
  createSkillEditBase,
  parseSkillContentConflict,
  resolveEffectiveSkillServerContent,
  syncSkillEditBaseOnServerData,
  type SkillContentConflictInfo,
  type SkillEditBaseState,
} from "../skill-content-diff.js";
import type { ComboPreviewEntry } from "./ComboItemPreview.js";
import { ComboToolRow, type ComboToolRowActions } from "./ComboToolRow.js";
import { McpCwdField, McpStdioSplitBar } from "./McpCwdField.js";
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

function TargetIdCopyValue({
  targetId,
  engineName,
  copied,
  onCopy,
  dataAction = "copy-skill-id",
  buttonLabel,
}: {
  targetId: string;
  engineName?: string;
  copied: boolean;
  onCopy: (text: string) => void;
  dataAction?: string;
  buttonLabel?: string;
}) {
  const displayName = engineName?.trim();
  return (
    <span className="hand-copy-value-row">
      <span className="hand-copy-value-text" title={targetId}>
        {displayName ? (
          <span className="hand-copy-value-display">
            <span className="hand-copy-value-name">{displayName}</span>
            <span className="hand-copy-value-raw sp-mono">{targetId}</span>
          </span>
        ) : (
          targetId
        )}
      </span>
      <CopyTargetIdButton value={targetId} copied={copied} onCopy={onCopy} dataAction={dataAction} buttonLabel={buttonLabel} />
    </span>
  );
}

function CopyTargetIdButton({
  value,
  copied,
  onCopy,
  dataAction = "copy-skill-id",
  buttonLabel,
}: {
  value: string;
  copied: boolean;
  onCopy: (text: string) => void;
  dataAction?: string;
  buttonLabel?: string;
}) {
  const idleLabel = buttonLabel ?? t("hand.action.copyId", "复制标识");
  const label = copied ? t("hand.secrets.copied", "已复制") : idleLabel;
  return (
    <Button
      size="small"
      variant="quiet"
      className="hand-copy-id-btn"
      data-action={dataAction}
      data-copied={copied ? "true" : undefined}
      disabled={!value}
      aria-label={label}
      title={value ? `${idleLabel}: ${value}` : idleLabel}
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

function validateUserTagsDraft(tags: readonly string[]): string | null {
  const reason = validateUserTagsReason(tags);
  if (reason === "over_limit") return t("hand.val.tagsOverLimit", "最多保存 32 个标签，请先移除多余项。");
  if (reason === "too_long") return t("hand.val.tagsTooLong", "存在超过 40 字的标签，请先移除后再保存。");
  return null;
}

function ConsumerUsageCard({ usage }: { usage: ConsumerUsage }) {
  return (
    <ConfigSectionCard
      title={t("hand.detail.consumers", "在用方")}
      count={usage.users.length}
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
  dirty,
  fromMarket,
  marketCategories,
  onChangeUserTags,
}: {
  itemKey: string;
  userTags: string[];
  allTags: string[];
  dirty: boolean;
  fromMarket?: boolean;
  marketCategories: string[];
  onChangeUserTags: (next: string[]) => void;
}) {
  return (
    <ConfigSectionCard
      title={fromMarket ? t("hand.detail.myTagsMarket", "我的标签与市场来源") : t("hand.detail.myTags", "我的标签")}
      dirty={dirty}
    >
      <div className="hand-dual-stack">
        <UserTagEditor
          itemKey={itemKey}
          userTags={userTags}
          suggestions={allTags}
          onChange={onChangeUserTags}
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
  resourcesLoading?: boolean;
  allTags: string[];
  detailRefreshTick?: number;
  harnessRefreshTick: number;
  mcpSecretsResetTick?: number;
  onBack?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved: (meta: InlineSavedMeta) => Promise<void> | void;
  onJump: (sel: ResourceSelection) => void;
  onJumpHarnessTab?: () => void;
  onRefreshCurrentMcp: (mcpId: string) => Promise<void>;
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
    onBack, onDirtyChange, onSaved, onJump, onOpenPublish, onDeleteSkill,
  } = props;
  const locale = useUiLocale();
  const bridge = useUiBridge();
  const toast = usePaperToast();
  const idPrefix = useId();
  const [subTab, setSubTab] = useState<SkillSubTab>("basic");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<"target" | "resource" | null>(null);
  const [contentConflict, setContentConflict] = useState<SkillContentConflictInfo | null>(null);
  const [editBase, setEditBase] = useState<SkillEditBaseState>(() =>
    createSkillEditBase(data.id, data.contentRevision ?? "", data.content),
  );
  const copiedTimerRef = useRef<number | null>(null);
  const readOnly = Boolean(data.harnessSource);

  const summary = skills.find((s) => s.id === data.id);
  const marketCategories = readItemMarketCategories(data.marketCategories?.length ? data : (summary ?? data));
  const fromMarket = Boolean(data.fromMarket ?? summary?.fromMarket);
  const serverTags = useMemo(
    () => (Array.isArray(data.userTags) ? readItemUserTags(data) : readItemUserTags(summary ?? data)),
    [data, summary],
  );

  const effectiveServerContent = resolveEffectiveSkillServerContent(editBase, data);
  const serverDraft = useMemo<SkillPageDraft>(
    () => ({ name: data.name, targetId: data.targetId, content: effectiveServerContent, userTags: [...serverTags] }),
    [effectiveServerContent, data.name, data.targetId, serverTags],
  );
  const pageDraft = usePageDraftState(serverDraft, {
    entityKey: data.id,
    isEqual: (a, b) =>
      readOnly
        ? deepEqualSlice(a.userTags, b.userTags)
        : sameSkillBasic(a, b) && deepEqualSlice(a.userTags, b.userTags),
  });

  useEffect(() => {
    setEditBase((prev) =>
      syncSkillEditBaseOnServerData(prev, {
        entityId: data.id,
        dataRevision: data.contentRevision ?? "",
        dataContent: data.content,
        draftContent: pageDraft.draft.content,
        hasConflict: Boolean(contentConflict),
      }),
    );
  }, [contentConflict, data.content, data.contentRevision, data.id, pageDraft.draft.content]);

  const basicDirty = !readOnly && !sameSkillBasic(pageDraft.draft, pageDraft.baseline);
  const tagsDirty = !deepEqualSlice(pageDraft.draft.userTags, pageDraft.baseline.userTags);
  const dirty = pageDraft.dirty;
  const conflictDiff = useMemo(
    () => (contentConflict ? computeSkillContentDiff(contentConflict.content, pageDraft.draft.content) : null),
    [contentConflict, pageDraft.draft.content],
  );

  useEffect(() => { setSaveError(null); }, [data.id, pageDraft.changeToken]);
  useEffect(() => {
    setCopiedKey(null);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [data.id]);
  useEffect(() => () => { if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current); }, []);

  const handleCopyId = async (rawValue: string, kind: "target" | "resource") => {
    const value = rawValue.trim();
    if (!value) return;
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setCopiedKey(kind);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => { copiedTimerRef.current = null; setCopiedKey(null); }, 1800);
      toast.push({ tone: "ok", text: t("hand.status.copiedId", "已复制标识 {id}", { id: value }) });
    } else {
      toast.push({ tone: "warn", text: t("hand.status.copyIdFail", "未能写入剪贴板，请手动复制标识：{id}", { id: value }) });
    }
  };

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const parentCombos = findParentCombinations("skill", data.id, combinations);
  const subtitleParts = [
    data.targetId,
    data.entryFile,
    data.harnessSource ? t("hand.card.symlinkFrom", "来自 {name} · 软链", { name: data.harnessSource.displayName }) : null,
    fromMarket ? marketSourceLabel() : null,
  ].filter(Boolean);

  const dirtySections = useMemo<PageSaveBarDirtySection[]>(() => {
    const list: PageSaveBarDirtySection[] = [];
    if (basicDirty) {
      list.push({
        id: "basic",
        label: t("hand.subtab.skillBasic", "基本与正文"),
        onJump: () => setSubTab("basic"),
      });
    }
    if (tagsDirty) {
      list.push({
        id: "tags",
        label: t("hand.detail.myTags", "我的标签"),
        onJump: () => setSubTab("tagsSource"),
      });
    }
    return list;
  }, [basicDirty, locale, tagsDirty]);

  const handleSaveSkill = async (overrideExpectedRevision?: string) => {
    if (!bridge || saving || (!dirty && !overrideExpectedRevision)) return;
    const snap = pageDraft.draft;
    setSaveError(null);
    if (tagsDirty) {
      const tagErr = validateUserTagsDraft(snap.userTags);
      if (tagErr) {
        setSaveError(tagErr);
        toast.push({ tone: "error", text: tagErr });
        setSubTab("tagsSource");
        return;
      }
    }

    const entityId = data.id;
    if (!overrideExpectedRevision && (readOnly || (!basicDirty && tagsDirty))) {
      if (!tagsDirty) return;
      setSaving(true);
      try {
        const rec = await bridge.invoke<{ id: string }>("ui.skills.save", {
          id: entityId,
          userTags: [...snap.userTags],
        });
        pageDraft.commit(snap, entityId, snap);
        await onSaved({
          id: rec.id,
          title: data.name,
          meta: data.targetId || rec.id,
        });
      } catch (err) {
        const msg = errorText(err);
        setSaveError(msg);
        toast.push({ tone: "error", text: msg });
      } finally {
        setSaving(false);
      }
      return;
    }

    const trimmedName = snap.name.trim();
    if (!trimmedName) {
      const msg = t("hand.val.nameRequired", "请输入名称。");
      setSaveError(msg);
      toast.push({ tone: "error", text: msg });
      setSubTab("basic");
      window.requestAnimationFrame(() => focusFormField(`${idPrefix}-name`));
      return;
    }
    const idCheck = validateHikooIdInput(snap.targetId, { required: false });
    if (!idCheck.valid) {
      setSaveError(idCheck.message);
      toast.push({ tone: "error", text: idCheck.message });
      setSubTab("basic");
      window.requestAnimationFrame(() => focusFormField(`${idPrefix}-target`));
      return;
    }
    if (!snap.content.trim()) {
      const msg = t("hand.val.contentRequired", "请输入 SKILL.md 正文内容。");
      setSaveError(msg);
      toast.push({ tone: "error", text: msg });
      setSubTab("basic");
      window.requestAnimationFrame(() => focusFormField(`${idPrefix}-content`));
      return;
    }
    const expectedContentRevision =
      overrideExpectedRevision ??
      (editBase.entityId === entityId && editBase.revision ? editBase.revision : data.contentRevision || undefined);
    setSaving(true);
    try {
      const payload = {
        ...buildSkillUpdatePayload({ entityId, snap, includeUserTags: tagsDirty }),
        ...(expectedContentRevision ? { expectedContentRevision } : {}),
      };
      const rec = await bridge.invoke<{ id: string; targetId?: string; contentRevision?: string }>(
        "ui.skills.save",
        payload,
      );
      const savedTargetId = resolveSavedTargetId(rec.targetId, resolveEditedTargetId(snap.targetId, rec.id));
      setEditBase((prev) =>
        commitSkillSavedRevision(
          prev,
          rec.contentRevision ?? expectedContentRevision ?? data.contentRevision ?? "",
          snap.content,
          data.contentRevision ?? "",
        ),
      );
      setContentConflict(null);
      pageDraft.commit({ ...snap, targetId: savedTargetId }, entityId, snap);
      await onSaved({
        id: rec.id,
        title: trimmedName || data.name,
        meta: savedTargetId,
      });
    } catch (err) {
      const conflict = parseSkillContentConflict(err);
      if (conflict) {
        setContentConflict(conflict);
        setSubTab("basic");
        setSaveError(null);
      } else {
        const msg = errorText(err);
        setSaveError(msg);
        toast.push({ tone: "error", text: msg });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAdoptDiskContent = () => {
    if (!contentConflict) return;
    const adopted = adoptSkillConflictDiskContent(editBase, contentConflict, data.contentRevision ?? "");
    setEditBase(adopted);
    pageDraft.commit(
      { ...pageDraft.baseline, content: contentConflict.content },
      data.id,
      { ...pageDraft.baseline, content: pageDraft.draft.content },
    );
    setContentConflict(null);
    setSaveError(null);
    toast.push({
      tone: "info",
      text: t("hand.skillConflict.adoptedDisk", "已采用磁盘最新版 SKILL.md，其余基础信息与标签修改均已保留。"),
    });
  };

  const panelClass = `spc-panel hand-detail-cards${justCreated ? " spc-unlock-enter" : ""}`;

  return (
    <div className="sp-inspector hand-detail-inspector" key={`skill:${data.id}`}>
      <DetailBar
        leading={<KindLeadingBadge kind="skill" />}
        title={data.name}
        subtitle={subtitleParts.join(" · ")}
        onBack={onBack}
        meta={<span className="hand-badge hand-badge--skill">{t("hand.kind.skill", "Skill")}</span>}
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
          { id: "basic", label: t("hand.subtab.skillBasic", "基本与正文"), dirty: basicDirty },
          { id: "tagsSource", label: t("hand.subtab.tagsSource", "标签与来源"), dirty: tagsDirty },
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
                badge={
                  <span className="hand-readonly-badge-row">
                    <StatusBadge tone="idle">{t("hand.pill.readonlyShort", "原生只读")}</StatusBadge>
                    <HelpTip
                      fieldLabel={t("hand.pill.readonlyShort", "原生只读")}
                      content={t(
                        "hand.detail.skillNativeText",
                        "源文件保留在原 AI 引擎目录，可跨引擎复用并添加标签；断开关联仅移除软链，不删原文件。",
                      )}
                    />
                  </span>
                }
              >
                <PropList
                  items={[
                    {
                      label: t("hand.detail.propResourceId", "资源 ID"),
                      value: (
                        <TargetIdCopyValue
                          targetId={data.id}
                          copied={copiedKey === "resource"}
                          dataAction="copy-skill-resource-id"
                          buttonLabel={t("hand.action.copyResourceId", "复制资源 ID")}
                          onCopy={(val) => void handleCopyId(val, "resource")}
                        />
                      ),
                      mono: true,
                    },
                    {
                      label: t("hand.detail.propTargetId", "目标标识"),
                      labelExtra: <AiContextIndicator tooltip={t("hand.aiTip.skillTargetId", "该标识作为 Skill 名称与调用入口提供给 AI")} />,
                      value: (
                        <TargetIdCopyValue
                          targetId={data.targetId}
                          engineName={data.harnessSource?.displayName}
                          copied={copiedKey === "target"}
                          onCopy={(val) => void handleCopyId(val, "target")}
                        />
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
              >
                <CollapsibleDocBlock
                  summary={t("hand.doc.skillSummary", "查看说明正文（SKILL.md）")}
                  badge={data.entryFile}
                  markdown={data.content}
                  maxHeight={420}
                />
              </ConfigSectionCard>
            </>
          ) : (
            <ConfigSectionCard
              title={t("hand.subtab.skillBasic", "基本与正文")}
              count={data.entryFile}
              dirty={basicDirty}
            >
              <div className="sp-form">
                <PropList
                  items={[
                    {
                      label: t("hand.detail.propResourceId", "资源 ID"),
                      value: (
                        <TargetIdCopyValue
                          targetId={data.id}
                          copied={copiedKey === "resource"}
                          dataAction="copy-skill-resource-id"
                          buttonLabel={t("hand.action.copyResourceId", "复制资源 ID")}
                          onCopy={(val) => void handleCopyId(val, "resource")}
                        />
                      ),
                      mono: true,
                    },
                  ]}
                />
                <div className="sp-form-row">
                  <Field
                    label={t("hand.form.name", "名称")}
                    htmlFor={`${idPrefix}-name`}
                    required
                    error={!pageDraft.draft.name.trim() ? t("hand.val.nameRequired", "请输入名称。") : undefined}
                    reserveMessageSlot
                  >
                    <input
                      id={`${idPrefix}-name`}
                      className="sp-input"
                      value={pageDraft.draft.name}
                      aria-invalid={!pageDraft.draft.name.trim() || undefined}
                      onChange={(e) => pageDraft.patchDraft({ name: e.target.value })}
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
                      value={pageDraft.draft.targetId}
                      onChange={(next) => pageDraft.patchDraft({ targetId: next })}
                      required={false}
                      placeholder={t("hand.detail.targetIdClearPh", "留空恢复为资源 ID（{id}）", { id: data.id })}
                      hint={
                        !pageDraft.draft.targetId.trim() && data.targetId !== data.id
                          ? t("hand.detail.targetIdWillReset", "保存后将恢复为默认资源 ID：{id}", { id: data.id })
                          : undefined
                      }
                      resetKey={data.id}
                    />
                    <CopyTargetIdButton
                      value={resolveEditedTargetId(pageDraft.draft.targetId, data.id)}
                      copied={copiedKey === "target"}
                      onCopy={(val) => void handleCopyId(val, "target")}
                    />
                  </div>
                </div>
                {contentConflict && conflictDiff && (
                  <div className="hand-skill-conflict-card" data-skill-content-conflict="true">
                    <div className="hand-skill-conflict-head">
                      <h4 className="hand-skill-conflict-title">
                        {t("hand.skillConflict.title", "SKILL.md 正文冲突 — 请核对差异后合并")}
                      </h4>
                      <div className="hand-skill-conflict-stats">
                        {conflictDiff.equal ? (
                          <span className="hand-skill-conflict-pill hand-skill-conflict-pill--equal">
                            {t("hand.skillConflict.legendEqual", "正文已与磁盘一致")}
                          </span>
                        ) : (
                          <>
                            <span className="hand-skill-conflict-pill hand-skill-conflict-pill--disk">
                              {t("hand.skillConflict.legendDisk", "− 磁盘最新版 ({count} 行)", {
                                count: conflictDiff.diskOnlyCount,
                              })}
                            </span>
                            <span className="hand-skill-conflict-pill hand-skill-conflict-pill--draft">
                              {t("hand.skillConflict.legendDraft", "+ 我的草稿 ({count} 行)", {
                                count: conflictDiff.draftOnlyCount,
                              })}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <p className="hand-skill-conflict-desc">
                      {t(
                        "hand.skillConflict.desc",
                        "磁盘文件在你开始编辑后已更新，本地草稿已完整保留。可直接在下方编辑框合并内容，再点击「保存合并结果」。",
                      )}
                    </p>
                    <div
                      className="hand-skill-conflict-diff sp-selectable"
                      role="region"
                      aria-label={t("hand.skillConflict.diffAria", "SKILL.md 磁盘最新版与本地草稿差异对比")}
                    >
                      {conflictDiff.lines.map((line, idx) => (
                        <div
                          key={`${line.kind}-${idx}`}
                          className={`hand-skill-conflict-line hand-skill-conflict-line--${line.kind}`}
                        >
                          <span className="hand-skill-conflict-gutter" aria-hidden="true">
                            {line.kind === "disk" ? "−" : line.kind === "draft" ? "+" : " "}
                          </span>
                          <span>{line.text || " "}</span>
                        </div>
                      ))}
                    </div>
                    <div className="hand-skill-conflict-actions">
                      <Button
                        size="small"
                        data-action="skill-conflict-adopt-disk"
                        disabled={saving}
                        onClick={handleAdoptDiskContent}
                      >
                        {t("hand.skillConflict.adoptDiskBtn", "采用磁盘最新版")}
                      </Button>
                      <Button
                        size="small"
                        variant="primary"
                        data-action="skill-conflict-save-merged"
                        busy={saving}
                        onClick={() => void handleSaveSkill(contentConflict.contentRevision)}
                      >
                        {t("hand.skillConflict.saveMergedBtn", "保存合并结果")}
                      </Button>
                    </div>
                  </div>
                )}
                <Field
                  label={
                    <>
                      {t("hand.detail.skillDoc", "说明正文（SKILL.md）")}
                      <AiContextIndicator tooltip={t("hand.aiTip.skillDoc", "SKILL.md 正文会注入 AI 的 Skill 指令上下文")} />
                    </>
                  }
                  htmlFor={`${idPrefix}-content`}
                  required
                  error={!pageDraft.draft.content.trim() ? t("hand.val.contentRequired", "请输入 SKILL.md 正文内容。") : undefined}
                  reserveMessageSlot
                >
                  <textarea
                    id={`${idPrefix}-content`}
                    className="sp-textarea hand-textarea"
                    rows={14}
                    value={pageDraft.draft.content}
                    aria-invalid={!pageDraft.draft.content.trim() || undefined}
                    onChange={(e) => pageDraft.patchDraft({ content: e.target.value })}
                  />
                </Field>
              </div>
            </ConfigSectionCard>
          )}
        </ConfigSubTabPanel>

        <ConfigSubTabPanel id="tagsSource" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          <ResourceTaxonomyCard
            itemKey={`skill:${data.id}`}
            userTags={pageDraft.draft.userTags}
            allTags={allTags}
            dirty={tagsDirty}
            fromMarket={fromMarket}
            marketCategories={marketCategories}
            onChangeUserTags={(next) => pageDraft.patchDraft({ userTags: next })}
          />
          <ConfigSectionCard title={t("hand.detail.overview", "基本信息与来源")}>
            <PropList
              items={[
                {
                  label: t("hand.detail.propResourceId", "资源 ID"),
                  value: (
                    <TargetIdCopyValue
                      targetId={data.id}
                      copied={copiedKey === "resource"}
                      dataAction="copy-skill-resource-id"
                      buttonLabel={t("hand.action.copyResourceId", "复制资源 ID")}
                      onCopy={(val) => void handleCopyId(val, "resource")}
                    />
                  ),
                  mono: true,
                },
                {
                  label: t("hand.detail.propTargetId", "目标标识"),
                  labelExtra: <AiContextIndicator tooltip={t("hand.aiTip.skillTargetId", "该标识作为 Skill 名称与调用入口提供给 AI")} />,
                  value: (
                    <TargetIdCopyValue
                      targetId={data.targetId}
                      engineName={data.harnessSource?.displayName}
                      copied={copiedKey === "target"}
                      onCopy={(val) => void handleCopyId(val, "target")}
                    />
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

      <PageSaveBar
        mode="edit"
        dirty={dirty}
        saving={saving}
        canSave={!saving}
        dirtySections={dirtySections}
        errorText={saveError}
        changeToken={pageDraft.changeToken}
        onSave={() => void handleSaveSkill()}
        onReset={() => {
          setSaveError(null);
          setContentConflict(null);
          setEditBase((prev) =>
            prev.supersededRevisions?.includes(data.contentRevision ?? "")
              ? prev
              : createSkillEditBase(data.id, data.contentRevision ?? "", data.content),
          );
          pageDraft.reset();
        }}
      />
    </div>
  );
}

function McpDetailView(props: ResourceDetailProps & { data: McpDetail; usage: ConsumerUsage }) {
  const {
    data, usage, active, justCreated, mcp, combinations, allTags,
    detailRefreshTick = 0, harnessRefreshTick, mcpSecretsResetTick,
    onBack, onDirtyChange, onSaved, onJump, onJumpHarnessTab, onRefreshCurrentMcp,
    onOpenPublish, onDeleteMcp,
  } = props;
  const locale = useUiLocale();
  const bridge = useUiBridge();
  const toast = usePaperToast();
  const idPrefix = useId();
  const [subTab, setSubTab] = useState<McpSubTab>("conn");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<"target" | "resource" | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const readOnly = Boolean(data.harnessSource);

  const summary = mcp.find((m) => m.id === data.id);
  const marketCategories = readItemMarketCategories(data.marketCategories?.length ? data : (summary ?? data));
  const fromMarket = Boolean(data.fromMarket ?? summary?.fromMarket);
  const serverTags = useMemo(() => readItemUserTags(summary ?? data), [data, summary]);

  const serverDraft = useMemo<McpPageDraft>(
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
      userTags: [...serverTags],
      secretDrafts: {},
      clearSecretKeys: [],
    }),
    [data, serverTags],
  );
  const pageDraft = usePageDraftState(serverDraft, {
    entityKey: data.id,
    isEqual: (a, b) =>
      readOnly
        ? deepEqualSlice(a.userTags, b.userTags)
        : sameMcpConn(a, b) && sameMcpSecrets(a, b) && deepEqualSlice(a.userTags, b.userTags),
  });

  const connDirty = !readOnly && !sameMcpConn(pageDraft.draft, pageDraft.baseline);
  const secretsDirty = !readOnly && !sameMcpSecrets(pageDraft.draft, pageDraft.baseline);
  const tagsDirty = !deepEqualSlice(pageDraft.draft.userTags, pageDraft.baseline.userTags);
  const dirty = pageDraft.dirty;
  const entityIdRef = useRef(data.id);
  entityIdRef.current = data.id;

  useEffect(() => { setSaveError(null); }, [data.id, pageDraft.changeToken]);
  useEffect(() => {
    setCopiedKey(null);
    if (copiedTimerRef.current !== null) { window.clearTimeout(copiedTimerRef.current); copiedTimerRef.current = null; }
  }, [data.id]);
  useEffect(() => () => { if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current); }, []);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const handleCopyId = async (rawValue: string, kind: "target" | "resource") => {
    const value = rawValue.trim();
    if (!value) return;
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setCopiedKey(kind);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => { copiedTimerRef.current = null; setCopiedKey(null); }, 1800);
      toast.push({ tone: "ok", text: t("hand.status.copiedId", "已复制标识 {id}", { id: value }) });
    } else {
      toast.push({ tone: "warn", text: t("hand.status.copyIdFail", "未能写入剪贴板，请手动复制标识：{id}", { id: value }) });
    }
  };

  const transportOptions = useMemo(
    () => [
      { value: "stdio", label: t("hand.form.transportStdio", "stdio · 本地子进程") },
      { value: "http", label: t("hand.form.transportHttp", "http · Streamable HTTP") },
      { value: "sse", label: t("hand.form.transportSse", "sse · SSE 事件流") },
    ],
    [locale],
  );

  const draftBindings = useMemo(
    () => buildMcpDraftBindings(data.env, data.headers, pageDraft.draft, readOnly),
    [data.env, data.headers, pageDraft.draft.envText, pageDraft.draft.headersText, pageDraft.draft.transport, readOnly],
  );

  const parentCombos = findParentCombinations("mcp", data.id, combinations);
  const missingSecretCount = useMemo(
    () => countMissingMcpSecrets(draftBindings, pageDraft.draft.secretDrafts, pageDraft.draft.clearSecretKeys),
    [draftBindings, pageDraft.draft.clearSecretKeys, pageDraft.draft.secretDrafts],
  );
  const entryStr =
    data.transport === "stdio" ? [data.command, ...(data.args ?? [])].filter(Boolean).join(" ") : (data.url ?? "");
  const subtitleParts = [
    data.transport.toUpperCase(),
    data.targetId,
    data.harnessSource ? t("hand.card.mappedFrom", "来自 {name} · 映射", { name: data.harnessSource.displayName }) : null,
    fromMarket ? marketSourceLabel() : null,
  ].filter(Boolean);

  const dirtySections = useMemo<PageSaveBarDirtySection[]>(() => {
    const list: PageSaveBarDirtySection[] = [];
    if (connDirty) {
      list.push({
        id: "conn",
        label: t("hand.subtab.mcpConn", "连接配置"),
        onJump: () => setSubTab("conn"),
      });
    }
    if (secretsDirty) {
      list.push({
        id: "secrets",
        label: t("hand.subtab.mcpSecrets", "凭据与检测"),
        onJump: () => setSubTab("secrets"),
      });
    }
    if (tagsDirty) {
      list.push({
        id: "tags",
        label: t("hand.detail.myTags", "我的标签"),
        onJump: () => setSubTab("tagsSource"),
      });
    }
    return list;
  }, [connDirty, locale, secretsDirty, tagsDirty]);

  const handleSetSecretDraft = (key: string, value: string | null) => {
    pageDraft.setDraft((prev) => {
      const caseInsensitive = prev.transport !== "stdio";
      const matchKey = (k: string) => (caseInsensitive ? k.toLowerCase() === key.toLowerCase() : k === key);
      const nextDrafts: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev.secretDrafts)) {
        if (!matchKey(k)) nextDrafts[k] = v;
      }
      if (value !== null && value) {
        nextDrafts[key] = value;
      }
      const nextClears = prev.clearSecretKeys.filter((k) => !matchKey(k));
      return { ...prev, secretDrafts: nextDrafts, clearSecretKeys: nextClears };
    });
  };

  const handleToggleClearSecret = (key: string, clear: boolean) => {
    pageDraft.setDraft((prev) => {
      const caseInsensitive = prev.transport !== "stdio";
      const matchKey = (k: string) => (caseInsensitive ? k.toLowerCase() === key.toLowerCase() : k === key);
      const nextDrafts: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev.secretDrafts)) {
        if (!clear || !matchKey(k)) nextDrafts[k] = v;
      }
      const remainingClears = prev.clearSecretKeys.filter((k) => !matchKey(k));
      const nextClears = clear
        ? [...new Set([...remainingClears, key])].sort()
        : remainingClears;
      return { ...prev, secretDrafts: nextDrafts, clearSecretKeys: nextClears };
    });
  };

  const handleSaveMcp = async () => {
    if (!bridge || saving || !dirty) return;
    const snap = pageDraft.draft;
    const base = pageDraft.baseline;
    setSaveError(null);
    const tagErr = validateUserTagsDraft(snap.userTags);
    if (tagErr) {
      setSaveError(tagErr);
      toast.push({ tone: "error", text: tagErr });
      setSubTab("tagsSource");
      return;
    }

    const entityId = data.id;
    if (readOnly || (!connDirty && !secretsDirty && tagsDirty)) {
      if (!tagsDirty) return;
      setSaving(true);
      try {
        const rec = await bridge.invoke<{ id: string }>("ui.mcp.save", {
          id: entityId,
          userTags: [...snap.userTags],
        });
        pageDraft.commit(snap, entityId);
        await onSaved({
          id: rec.id,
          title: data.name,
          meta: `${data.transport.toUpperCase()} · ${data.targetId || rec.id}`,
        });
      } catch (err) {
        const msg = errorText(err);
        setSaveError(msg);
        toast.push({ tone: "error", text: msg });
      } finally {
        setSaving(false);
      }
      return;
    }

    const trimmedName = snap.name.trim();
    if (!trimmedName) {
      const msg = t("hand.val.nameRequired", "请输入名称。");
      setSaveError(msg);
      toast.push({ tone: "error", text: msg });
      setSubTab("conn");
      window.requestAnimationFrame(() => focusFormField(`${idPrefix}-name`));
      return;
    }
    const idCheck = validateHikooIdInput(snap.targetId, { required: false });
    if (!idCheck.valid) {
      setSaveError(idCheck.message);
      toast.push({ tone: "error", text: idCheck.message });
      setSubTab("conn");
      window.requestAnimationFrame(() => focusFormField(`${idPrefix}-target`));
      return;
    }
    if (snap.transport === "stdio" && !snap.command.trim()) {
      const msg = t("hand.val.commandRequired", "请输入可执行命令。");
      setSaveError(msg);
      toast.push({ tone: "error", text: msg });
      setSubTab("conn");
      window.requestAnimationFrame(() => focusFormField(`${idPrefix}-cmd`));
      return;
    }
    if (snap.transport !== "stdio") {
      const urlErr = mcpUrlErrorMessage(snap.url);
      if (urlErr) {
        setSaveError(urlErr);
        toast.push({ tone: "error", text: urlErr });
        setSubTab("conn");
        window.requestAnimationFrame(() => focusFormField(`${idPrefix}-url`));
        return;
      }
    }

    let declaredKeys: string[];
    try {
      declaredKeys = credentialKeys(snap.transport === "stdio" ? snap.envText : snap.headersText, {
        caseInsensitive: snap.transport !== "stdio",
      });
    } catch (err) {
      const msg = errorText(err);
      setSaveError(msg);
      toast.push({ tone: "error", text: msg });
      setSubTab("conn");
      window.requestAnimationFrame(() =>
        focusFormField(snap.transport === "stdio" ? `${idPrefix}-env` : `${idPrefix}-headers`),
      );
      return;
    }

    setSaving(true);
    try {
      const { payload, sentEnv, sentHeaders } = buildMcpUpdatePayload({
        entityId, snap, base, savedArgs: data.args, declaredKeys,
      });
      const rec = await bridge.invoke<{ id: string; targetId?: string }>("ui.mcp.save", payload);
      const savedTargetId = resolveSavedTargetId(rec.targetId, resolveEditedTargetId(snap.targetId, rec.id));
      const committed: McpPageDraft = {
        ...snap,
        targetId: savedTargetId,
        envText: sentEnv ? snap.envText : base.envText,
        headersText: sentHeaders ? snap.headersText : base.headersText,
        secretDrafts: {},
        clearSecretKeys: [],
      };
      if (entityIdRef.current === entityId) {
        pageDraft.setDraft((prev) =>
          reconcileMcpDraftAfterSave(prev, snap, base, sentEnv, sentHeaders, savedTargetId),
        );
      }
      pageDraft.commit(committed, entityId);
      await onSaved({
        id: rec.id,
        title: trimmedName || rec.id,
        meta: `${snap.transport.toUpperCase()} · ${savedTargetId}`,
      });
    } catch (err) {
      const msg = errorText(err);
      setSaveError(msg);
      toast.push({ tone: "error", text: msg });
    } finally {
      setSaving(false);
    }
  };

  const mcpEditUrlError = !readOnly && pageDraft.draft.transport !== "stdio"
    ? mcpUrlErrorMessage(pageDraft.draft.url)
    : undefined;
  const mcpEditCredKeyError = useMemo(() => {
    void locale;
    if (readOnly) return undefined;
    const raw = pageDraft.draft.transport === "stdio" ? pageDraft.draft.envText : pageDraft.draft.headersText;
    if (!raw.trim()) return undefined;
    try {
      credentialKeys(raw, { caseInsensitive: pageDraft.draft.transport !== "stdio" });
      return undefined;
    } catch (err) {
      return errorText(err);
    }
  }, [locale, pageDraft.draft.envText, pageDraft.draft.headersText, pageDraft.draft.transport, readOnly]);

  const mcpValidationIssues = useMemo<PageSaveValidationIssue[]>(() => {
    void locale;
    if (readOnly) return [];
    const list: PageSaveValidationIssue[] = [];
    if (!pageDraft.draft.name.trim()) {
      list.push({
        fieldId: `${idPrefix}-name`,
        tabId: "conn",
        label: t("hand.form.name", "名称"),
        message: t("hand.val.nameRequired", "请输入名称。"),
      });
    }
    const idCheck = validateHikooIdInput(pageDraft.draft.targetId, { required: false });
    if (!idCheck.valid) {
      list.push({
        fieldId: `${idPrefix}-target`,
        tabId: "conn",
        label: t("hand.form.targetIdOpt", "工具标识（可选）"),
        message: idCheck.message,
      });
    }
    if (pageDraft.draft.transport === "stdio" && !pageDraft.draft.command.trim()) {
      list.push({
        fieldId: `${idPrefix}-cmd`,
        tabId: "conn",
        label: t("hand.detail.propCommand", "执行入口"),
        message: t("hand.val.commandRequired", "请输入可执行命令。"),
      });
    }
    if (mcpEditUrlError) {
      list.push({
        fieldId: `${idPrefix}-url`,
        tabId: "conn",
        label: t("hand.detail.propUrl", "服务地址"),
        message: mcpEditUrlError,
      });
    }
    if (mcpEditCredKeyError) {
      list.push({
        fieldId: pageDraft.draft.transport === "stdio" ? `${idPrefix}-env` : `${idPrefix}-headers`,
        tabId: "conn",
        label:
          pageDraft.draft.transport === "stdio"
            ? t("hand.form.envKeys", "Vault 环境变量键名（每行一个）")
            : t("hand.form.headerKeys", "需要 Vault 注入的请求头键名（每行一个）"),
        message: mcpEditCredKeyError,
      });
    }
    return list;
  }, [
    idPrefix,
    locale,
    mcpEditCredKeyError,
    mcpEditUrlError,
    pageDraft.draft.command,
    pageDraft.draft.name,
    pageDraft.draft.targetId,
    pageDraft.draft.transport,
    readOnly,
  ]);

  const panelClass = `spc-panel hand-detail-cards${justCreated ? " spc-unlock-enter" : ""}`;

  return (
    <div className="sp-inspector hand-detail-inspector" key={`mcp:${data.id}`}>
      <DetailBar
        leading={<KindLeadingBadge kind="mcp" />}
        title={data.name}
        subtitle={subtitleParts.join(" · ")}
        onBack={onBack}
        meta={<span className="hand-badge hand-badge--mcp">{data.transport.toUpperCase()}</span>}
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
          { id: "conn", label: t("hand.subtab.mcpConn", "连接配置"), dirty: connDirty },
          {
            id: "secrets",
            label: t("hand.subtab.mcpSecrets", "凭据与检测"),
            dirty: secretsDirty,
            badge: missingSecretCount > 0 ? missingSecretCount : undefined,
            badgeTone: missingSecretCount > 0 ? "warn" : "default",
          },
          { id: "tagsSource", label: t("hand.subtab.tagsSource", "标签与来源"), dirty: tagsDirty },
          { id: "refs", label: t("hand.subtab.refs", "引用关系"), badge: parentCombos.length + usage.users.length || undefined },
        ]}
      />

      <div className={panelClass}>
        <ConfigSubTabPanel id="conn" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          {readOnly ? (
            <ConfigSectionCard
              title={t("hand.detail.mcpOverview", "连接概览与来源")}
              badge={
                <span className="hand-readonly-badge-row">
                  <StatusBadge tone="idle">{t("hand.pill.readonlyShort", "原生只读")}</StatusBadge>
                  <HelpTip
                    fieldLabel={t("hand.pill.readonlyShort", "原生只读")}
                    content={t(
                      "hand.detail.mcpNativeText",
                      "由原 AI 引擎只读映射，敏感键自动隔离进本机加密库；断开关联不修改原配置文件。",
                    )}
                  />
                </span>
              }
            >
              <PropList
                items={[
                  {
                    label: t("hand.detail.propResourceId", "资源 ID"),
                    value: (
                      <TargetIdCopyValue
                        targetId={data.id}
                        copied={copiedKey === "resource"}
                        dataAction="copy-mcp-resource-id"
                        buttonLabel={t("hand.action.copyResourceId", "复制资源 ID")}
                        onCopy={(val) => void handleCopyId(val, "resource")}
                      />
                    ),
                    mono: true,
                  },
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
                    value: (
                      <TargetIdCopyValue
                        targetId={data.targetId}
                        copied={copiedKey === "target"}
                        dataAction="copy-mcp-id"
                        onCopy={(val) => void handleCopyId(val, "target")}
                      />
                    ),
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
            </ConfigSectionCard>
          ) : (
            <>
              <ConfigSectionCard
                title={t("hand.subtab.mcpConn", "连接配置")}
                dirty={connDirty}
              >
                <div className="sp-form">
                  <div className="sp-form-row">
                    <Field
                      label={t("hand.form.name", "名称")}
                      htmlFor={`${idPrefix}-name`}
                      required
                      error={!pageDraft.draft.name.trim() ? t("hand.val.nameRequired", "请输入名称。") : undefined}
                      reserveMessageSlot
                    >
                      <input
                        id={`${idPrefix}-name`}
                        className="sp-input"
                        value={pageDraft.draft.name}
                        aria-invalid={!pageDraft.draft.name.trim() || undefined}
                        onChange={(e) => pageDraft.patchDraft({ name: e.target.value })}
                      />
                    </Field>
                    <Field label={t("hand.detail.propTransport", "传输方式")} htmlFor={`${idPrefix}-transport`} reserveMessageSlot>
                      <Select
                        id={`${idPrefix}-transport`}
                        ariaLabel={t("hand.detail.propTransport", "传输方式")}
                        options={transportOptions}
                        value={pageDraft.draft.transport}
                        onChange={(v) => pageDraft.patchDraft({ transport: v as McpPageDraft["transport"] })}
                      />
                    </Field>
                  </div>
                  {pageDraft.draft.transport === "stdio" ? (
                    <>
                      <Field
                        label={t("hand.detail.propCommand", "执行入口")}
                        htmlFor={`${idPrefix}-cmd`}
                        required
                        error={!pageDraft.draft.command.trim() ? t("hand.val.commandRequired", "请输入可执行命令。") : undefined}
                        reserveMessageSlot
                      >
                        <input
                          id={`${idPrefix}-cmd`}
                          className="sp-input sp-input--mono"
                          value={pageDraft.draft.command}
                          aria-invalid={!pageDraft.draft.command.trim() || undefined}
                          placeholder="npx"
                          onChange={(e) => pageDraft.patchDraft({ command: e.target.value })}
                        />
                        <McpStdioSplitBar
                          command={pageDraft.draft.command}
                          argsText={pageDraft.draft.argsText}
                          onSplit={(next) => pageDraft.patchDraft(next)}
                        />
                      </Field>
                      <Field label={t("hand.form.argsLabel", "启动参数（每行一项）")} htmlFor={`${idPrefix}-args`}>
                        <textarea
                          id={`${idPrefix}-args`}
                          className="sp-textarea sp-input--mono"
                          rows={4}
                          value={pageDraft.draft.argsText}
                          onChange={(e) => pageDraft.patchDraft({ argsText: e.target.value })}
                        />
                      </Field>
                    </>
                  ) : (
                    <Field
                      label={t("hand.detail.propUrl", "服务地址")}
                      htmlFor={`${idPrefix}-url`}
                      fieldId={`${idPrefix}-url`}
                      required
                      error={mcpEditUrlError}
                      reserveMessageSlot
                    >
                      <input
                        id={`${idPrefix}-url`}
                        className="sp-input sp-input--mono"
                        value={pageDraft.draft.url}
                        aria-invalid={Boolean(mcpEditUrlError) || undefined}
                        placeholder="https://example.com/mcp"
                        onChange={(e) => pageDraft.patchDraft({ url: e.target.value })}
                      />
                    </Field>
                  )}
                </div>
              </ConfigSectionCard>

              <AdvancedSection
                id={`hand-mcp-detail-adv-${data.id}`}
                title={t("hand.adv.mcpDetailMore", "标识、工作目录与凭据键名声明")}
                hasError={Boolean(mcpEditCredKeyError)}
                dirty={
                  pageDraft.draft.targetId !== pageDraft.baseline.targetId ||
                  pageDraft.draft.cwd !== pageDraft.baseline.cwd ||
                  pageDraft.draft.envText !== pageDraft.baseline.envText ||
                  pageDraft.draft.headersText !== pageDraft.baseline.headersText
                }
                summaryItems={[
                  ...(pageDraft.draft.targetId.trim() && pageDraft.draft.targetId.trim() !== data.id
                    ? [{ key: "targetId", label: t("hand.adv.sum.customId", "自定标识") }]
                    : []),
                  ...(pageDraft.draft.transport === "stdio" && pageDraft.draft.cwd.trim()
                    ? [{ key: "cwd", label: t("hand.adv.sum.cwd", "专属目录") }]
                    : []),
                  ...(draftBindings.length > 0
                    ? [{ key: "creds", label: t("hand.adv.sum.creds", "凭据 {count}项", { count: draftBindings.length }) }]
                    : []),
                ] satisfies AdvancedSummaryItem[]}
              >
                <div className="sp-form">
                  <PropList
                    items={[
                      {
                        label: t("hand.detail.propResourceId", "资源 ID"),
                        value: (
                          <TargetIdCopyValue
                            targetId={data.id}
                            copied={copiedKey === "resource"}
                            dataAction="copy-mcp-resource-id"
                            buttonLabel={t("hand.action.copyResourceId", "复制资源 ID")}
                            onCopy={(val) => void handleCopyId(val, "resource")}
                          />
                        ),
                        mono: true,
                      },
                    ]}
                  />
                  <div className="hand-target-id-row">
                    <ResourceIdField
                      id={`${idPrefix}-target`}
                      name="targetId"
                      label={
                        <>
                          {t("hand.detail.propTargetId", "目标标识")}
                          <AiContextIndicator tooltip={t("hand.aiTip.mcpTargetId", "该标识作为 MCP 工具命名空间前缀提供给 AI（连接命令、地址与密钥本身不进入对话上下文）")} />
                        </>
                      }
                      value={pageDraft.draft.targetId}
                      onChange={(next) => pageDraft.patchDraft({ targetId: next })}
                      required={false}
                      placeholder={t("hand.detail.targetIdClearPh", "留空恢复为资源 ID（{id}）", { id: data.id })}
                      resetKey={data.id}
                      hint={
                        !pageDraft.draft.targetId.trim() && data.targetId !== data.id
                          ? t("hand.detail.targetIdWillReset", "保存后将恢复为默认资源 ID：{id}", { id: data.id })
                          : ""
                      }
                    />
                    <CopyTargetIdButton
                      value={resolveEditedTargetId(pageDraft.draft.targetId, data.id)}
                      copied={copiedKey === "target"}
                      dataAction="copy-mcp-id"
                      onCopy={(val) => void handleCopyId(val, "target")}
                    />
                  </div>
                  {pageDraft.draft.transport === "stdio" ? (
                    <>
                      <McpCwdField
                        id={`${idPrefix}-cwd`}
                        value={pageDraft.draft.cwd}
                        onChange={(next) => pageDraft.patchDraft({ cwd: next })}
                      />
                      <Field
                        label={t("hand.form.envKeysLabel", "环境变量凭据键名（每行一个，值在「凭据与检测」存入 Vault）")}
                        htmlFor={`${idPrefix}-env`}
                        fieldId={`${idPrefix}-env`}
                        error={mcpEditCredKeyError}
                        reserveMessageSlot
                      >
                        <textarea
                          id={`${idPrefix}-env`}
                          className="sp-textarea sp-input--mono"
                          rows={3}
                          value={pageDraft.draft.envText}
                          aria-invalid={Boolean(mcpEditCredKeyError) || undefined}
                          placeholder="GITHUB_TOKEN"
                          onChange={(e) => pageDraft.patchDraft({ envText: e.target.value })}
                        />
                      </Field>
                    </>
                  ) : (
                    <Field
                      label={t("hand.form.headerKeysLabel", "请求头凭据键名（每行一个，值在「凭据与检测」存入 Vault）")}
                      htmlFor={`${idPrefix}-headers`}
                      fieldId={`${idPrefix}-headers`}
                      error={mcpEditCredKeyError}
                      reserveMessageSlot
                    >
                      <textarea
                        id={`${idPrefix}-headers`}
                        className="sp-textarea sp-input--mono"
                        rows={3}
                        value={pageDraft.draft.headersText}
                        aria-invalid={Boolean(mcpEditCredKeyError) || undefined}
                        placeholder="Authorization"
                        onChange={(e) => pageDraft.patchDraft({ headersText: e.target.value })}
                      />
                    </Field>
                  )}
                </div>
              </AdvancedSection>
            </>
          )}
        </ConfigSubTabPanel>

        <ConfigSubTabPanel id="secrets" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          <McpSecretsPanel
            mcp={data}
            active={active && subTab === "secrets"}
            readOnly={readOnly}
            dirty={secretsDirty}
            draftBindings={draftBindings}
            secretDrafts={pageDraft.draft.secretDrafts}
            clearSecretKeys={pageDraft.draft.clearSecretKeys}
            onSetSecretDraft={handleSetSecretDraft}
            onToggleClearSecret={handleToggleClearSecret}
            detailRefreshTick={detailRefreshTick}
            harnessRefreshTick={harnessRefreshTick}
            secretsResetTick={mcpSecretsResetTick}
            onRefreshMcp={onRefreshCurrentMcp}
            onJumpHarnessTab={onJumpHarnessTab}
            onEditConnection={readOnly ? undefined : () => setSubTab("conn")}
          />
        </ConfigSubTabPanel>

        <ConfigSubTabPanel id="tagsSource" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          <ResourceTaxonomyCard
            itemKey={`mcp:${data.id}`}
            userTags={pageDraft.draft.userTags}
            allTags={allTags}
            dirty={tagsDirty}
            fromMarket={fromMarket}
            marketCategories={marketCategories}
            onChangeUserTags={(next) => pageDraft.patchDraft({ userTags: next })}
          />
          <ConfigSectionCard title={t("hand.detail.mcpOverview", "连接概览与来源")}>
            <PropList
              items={[
                {
                  label: t("hand.detail.propResourceId", "资源 ID"),
                  value: (
                    <TargetIdCopyValue
                      targetId={data.id}
                      copied={copiedKey === "resource"}
                      dataAction="copy-mcp-resource-id"
                      buttonLabel={t("hand.action.copyResourceId", "复制资源 ID")}
                      onCopy={(val) => void handleCopyId(val, "resource")}
                    />
                  ),
                  mono: true,
                },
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
                  value: (
                    <TargetIdCopyValue
                      targetId={data.targetId}
                      copied={copiedKey === "target"}
                      dataAction="copy-mcp-id"
                      onCopy={(val) => void handleCopyId(val, "target")}
                    />
                  ),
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

      <PageSaveBar
        mode="edit"
        dirty={dirty}
        saving={saving}
        canSave={!saving}
        dirtySections={dirtySections}
        validationIssues={mcpValidationIssues}
        errorText={saveError}
        changeToken={pageDraft.changeToken}
        onSwitchTab={(tabId) => {
          if (tabId === "conn" || tabId === "secrets" || tabId === "tagsSource" || tabId === "refs") {
            setSubTab(tabId);
          }
        }}
        onSave={handleSaveMcp}
        onReset={() => {
          setSaveError(null);
          pageDraft.reset();
        }}
      />
    </div>
  );
}

interface ComboPageDraft {
  name: string;
  description: string;
  chosen: string[];
  userTags: string[];
}

function ComboDetailView(props: ResourceDetailProps & { data: CombinationRecord; usage: ConsumerUsage }) {
  const {
    data, usage, justCreated, skills, mcp, combinations, allTags, resourcesLoading = false,
    onBack, onDirtyChange, onSaved, onJump, onDeleteCombo,
    onLaunchCombo,
  } = props;
  const locale = useUiLocale();
  const bridge = useUiBridge();
  const toast = usePaperToast();
  const idPrefix = useId();
  const [subTab, setSubTab] = useState<ComboSubTab>("basic");
  const [filterText, setFilterText] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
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
  const uninstalledToolName = (collection: string, id: string): string => {
    const cacheKey = `${collection === "tool-manager.skills" ? "skill" : "mcp"}:${id}`;
    const entry = previewCacheRef.current[cacheKey];
    if (entry?.status === "loaded" && entry.data.name.trim()) return entry.data.name.trim();
    return t("hand.combo.uninstalledTool", "未安装的工具");
  };

  const comboSummary = combinations.find((c) => c.id === data.id);
  const marketCategories = readItemMarketCategories(data.marketCategories?.length ? data : (comboSummary ?? data));
  const fromMarket = Boolean(data.fromMarket ?? comboSummary?.fromMarket);
  const serverComboTags = useMemo(() => readItemUserTags(comboSummary ?? data), [comboSummary, data]);

  const serverDraft = useMemo<ComboPageDraft>(
    () => ({
      name: data.name,
      description: data.description ?? "",
      chosen: data.items.map((r) => `${r.collection}|${r.id}`),
      userTags: [...serverComboTags],
    }),
    [data, serverComboTags],
  );
  const pageDraft = usePageDraftState(serverDraft, {
    entityKey: data.id,
    isEqual: deepEqualSlice,
  });
  const basicDirty =
    pageDraft.draft.name !== pageDraft.baseline.name ||
    pageDraft.draft.description !== pageDraft.baseline.description ||
    !deepEqualSlice(pageDraft.draft.chosen, pageDraft.baseline.chosen);
  const tagsDirty = !deepEqualSlice(pageDraft.draft.userTags, pageDraft.baseline.userTags);
  const dirty = pageDraft.dirty;

  const revisionRef = useRef<{ id: string; revision: string }>({
    id: data.id,
    revision: data.revision,
  });
  const committedRevRef = useRef<{ id: string; stalePropRev: string } | null>(null);
  if (revisionRef.current.id !== data.id) {
    revisionRef.current = { id: data.id, revision: data.revision };
    committedRevRef.current = null;
  } else {
    if (committedRevRef.current && committedRevRef.current.id === data.id && data.revision !== committedRevRef.current.stalePropRev) {
      committedRevRef.current = null;
    }
    if (!dirty && (!committedRevRef.current || data.revision !== committedRevRef.current.stalePropRev)) {
      revisionRef.current = { id: data.id, revision: data.revision };
    }
  }

  useEffect(() => {
    setSaveError(null);
  }, [data.id, pageDraft.changeToken]);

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
  const chosenSet = useMemo(() => new Set(pageDraft.draft.chosen), [pageDraft.draft.chosen]);

  const toggleItem = (key: string, checked: boolean) => {
    pageDraft.setDraft((prev) => ({
      ...prev,
      chosen: checked
        ? (prev.chosen.includes(key) ? prev.chosen : [...prev.chosen, key])
        : prev.chosen.filter((k) => k !== key),
    }));
  };

  const dirtySections = useMemo<PageSaveBarDirtySection[]>(() => {
    const list: PageSaveBarDirtySection[] = [];
    if (basicDirty) {
      list.push({
        id: "basic",
        label: t("hand.subtab.comboBasic", "基本与条目"),
        onJump: () => setSubTab("basic"),
      });
    }
    if (tagsDirty) {
      list.push({
        id: "tags",
        label: t("hand.detail.myTags", "我的标签"),
        onJump: () => setSubTab("tagsRefs"),
      });
    }
    return list;
  }, [basicDirty, locale, tagsDirty]);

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

  const toolRowActionsRef = useRef<ComboToolRowActions | null>(null);
  toolRowActionsRef.current = {
    toggle: toggleItem,
    expand: toggleExpand,
    retry: (kind, id) => void fetchItemPreview(kind, id, true),
    openDetail: (kind, id) => onJump({ kind, id }),
  };

  const handleSaveCombo = async () => {
    if (!bridge || saving || !dirty) return;
    const snap = pageDraft.draft;
    const base = pageDraft.baseline;
    setSaveError(null);
    const tagErr = validateUserTagsDraft(snap.userTags);
    if (tagErr) {
      setSaveError(tagErr);
      toast.push({ tone: "error", text: tagErr });
      setSubTab("tagsRefs");
      return;
    }
    const trimmedName = snap.name.trim();
    if (!trimmedName) {
      const msg = t("hand.val.nameRequired", "请输入名称。");
      setSaveError(msg);
      toast.push({ tone: "error", text: msg });
      setSubTab("basic");
      window.requestAnimationFrame(() => focusFormField(`${idPrefix}-cname`));
      return;
    }
    const entityId = data.id;
    const itemsChanged = !deepEqualSlice(snap.chosen, base.chosen);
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
    if (items.length === 0) {
      const msg = t("hand.form.comboNeedOne", "请至少选择一项 Skill 或 MCP。");
      setSaveError(msg);
      toast.push({ tone: "error", text: msg });
      setSubTab("basic");
      return;
    }
    setSaving(true);
    try {
      const trimmedDesc = snap.description.trim();
      const submittedRevision = revisionRef.current.revision;
      const rec = await bridge.invoke<{ id: string; revision?: string }>("ui.combinations.save", {
        id: entityId,
        expectedRevision: submittedRevision,
        name: trimmedName,
        ...(trimmedDesc ? { description: trimmedDesc } : {}),
        userTags: [...snap.userTags],
        items,
      });
      const nextRevision = rec.revision ?? data.revision;
      revisionRef.current = { id: entityId, revision: nextRevision };
      committedRevRef.current = nextRevision !== data.revision ? { id: entityId, stalePropRev: data.revision } : null;
      pageDraft.commit(snap, entityId);
      await onSaved({
        id: rec.id,
        title: trimmedName || rec.id,
        meta: t("hand.card.toolsCount", "{count} 项工具", { count: items.length }),
      });
    } catch (err) {
      const msg = errorText(err);
      setSaveError(msg);
      if ((err as { details?: { code?: string } } | null)?.details?.code === "TOOL_CONFLICT") {
        setSubTab("basic");
      } else {
        toast.push({ tone: "error", text: msg });
      }
    } finally {
      setSaving(false);
    }
  };

  const panelClass = `spc-panel hand-detail-cards${justCreated ? " spc-unlock-enter" : ""}`;

  return (
    <div className="sp-inspector hand-detail-inspector" key={`combination:${data.id}`}>
      <DetailBar
        leading={<KindLeadingBadge kind="combination" />}
        title={data.name}
        subtitle={comboSubtitle}
        onBack={onBack}
        meta={<span className="hand-badge hand-badge--combo">{t("hand.kind.comboShort", "组合")}</span>}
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
          { id: "basic", label: t("hand.subtab.comboBasic", "基本与条目"), dirty: basicDirty, badge: pageDraft.draft.chosen.length },
          { id: "tagsRefs", label: t("hand.subtab.comboTagsRefs", "标签与引用"), dirty: tagsDirty, badge: usage.users.length || undefined },
        ]}
      />

      <div className={panelClass}>
        <ConfigSubTabPanel id="basic" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          <ConfigSectionCard
            title={t("hand.detail.comboOverview", "包含的工具条目")}
            count={pageDraft.draft.chosen.length}
            dirty={basicDirty}
          >
            <div className="sp-form">
              <div className="sp-form-row">
                <Field
                  label={t("hand.form.name", "名称")}
                  htmlFor={`${idPrefix}-cname`}
                  required
                  error={!pageDraft.draft.name.trim() ? t("hand.val.nameRequired", "请输入名称。") : undefined}
                  reserveMessageSlot
                >
                  <input
                    id={`${idPrefix}-cname`}
                    className="sp-input"
                    value={pageDraft.draft.name}
                    aria-invalid={!pageDraft.draft.name.trim() || undefined}
                    onChange={(e) => pageDraft.patchDraft({ name: e.target.value })}
                  />
                </Field>
                <Field label={t("hand.detail.propDesc", "组合说明")} htmlFor={`${idPrefix}-cdesc`}>
                  <input
                    id={`${idPrefix}-cdesc`}
                    className="sp-input"
                    value={pageDraft.draft.description}
                    onChange={(e) => pageDraft.patchDraft({ description: e.target.value })}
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
                  return (
                    <ComboToolRow
                      key={key}
                      kind={kind}
                      item={item}
                      panelId={`${idPrefix}-acc-${kind}-${item.id}`}
                      checked={chosenSet.has(key)}
                      expanded={expandedKeys.has(cacheKey)}
                      entry={previewCache[cacheKey]}
                      actions={toolRowActionsRef}
                    />
                  );
                })}
                {!q &&
                  !resourcesLoading &&
                  unavailable.map((it) => {
                    const key = `${it.collection}|${it.id}`;
                    const readableName = uninstalledToolName(it.collection, it.id);
                    return (
                      <div className="hand-combo-item is-unavailable" data-combo-row={`missing:${it.id}`} key={key}>
                        <div className="sp-row sp-row--compact hand-combo-row">
                          <span className="sp-row-lead">
                            <input
                              type="checkbox"
                              className="hand-combo-checkbox"
                              checked={chosenSet.has(key)}
                              aria-label={t("hand.combo.toggleCheck", "勾选 {name}", { name: readableName })}
                              onChange={(e) => toggleItem(key, e.target.checked)}
                            />
                          </span>
                          <span className="sp-row-main">
                            <span className="sp-row-title">
                              <span className="sp-row-name sp-selectable" title={readableName}>{readableName}</span>
                            </span>
                            <span className="sp-row-sub">
                              <span className="sp-mono sp-selectable" title={it.id}>{it.id}</span>
                              {" · "}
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
                {resourcesLoading ? (
                  <p className="hand-combo-empty" data-combo-empty="loading" role="status" aria-busy="true">
                    {t("hand.combo.loadingTools", "正在读取工具库…")}
                  </p>
                ) : (
                  matchSkills.length === 0 && matchMcps.length === 0 && (Boolean(q) || unavailable.length === 0) && (
                    <p className="hand-combo-empty" data-combo-empty={q ? "filter" : "none"}>
                      {q
                        ? t("hand.combo.emptyFilter", "没有匹配的 Skill 或 MCP，试试清空筛选词。")
                        : t("hand.combo.emptyTools", "暂无可选 Skill 或 MCP，请先导入 Skill 或登记 MCP。")}
                    </p>
                  )
                )}
              </div>
            </div>
          </ConfigSectionCard>
        </ConfigSubTabPanel>

        <ConfigSubTabPanel id="tagsRefs" activeValue={subTab} idPrefix={`${idPrefix}-sub`}>
          <ResourceTaxonomyCard
            itemKey={`combination:${data.id}`}
            userTags={pageDraft.draft.userTags}
            allTags={allTags}
            dirty={tagsDirty}
            fromMarket={fromMarket}
            marketCategories={marketCategories}
            onChangeUserTags={(next) => pageDraft.patchDraft({ userTags: next })}
          />
          <ConsumerUsageCard usage={usage} />
        </ConfigSubTabPanel>
      </div>

      <PageSaveBar
        mode="edit"
        dirty={dirty}
        saving={saving}
        canSave={!saving}
        dirtySections={dirtySections}
        errorText={saveError}
        changeToken={pageDraft.changeToken}
        onSave={handleSaveCombo}
        onReset={() => {
          setSaveError(null);
          pageDraft.reset();
        }}
      />
    </div>
  );
}

export function ResourceDetail(props: ResourceDetailProps) {
  if (props.detail.kind === "skill") {
    return <SkillDetailView key={props.detail.data.id} {...props} data={props.detail.data} usage={props.detail.usage} />;
  }
  if (props.detail.kind === "mcp") {
    return <McpDetailView {...props} data={props.detail.data} usage={props.detail.usage} />;
  }
  return <ComboDetailView {...props} data={props.detail.data} usage={props.detail.usage} />;
}
