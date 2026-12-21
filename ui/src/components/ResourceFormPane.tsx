import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AiContextIndicator,
  Button,
  ConfigSectionCard,
  CreateGuideBanner,
  DetailBar,
  DirectoryPickerField,
  Field,
  LockedPreviewGrid,
  PageSaveBar,
  ResourceIdField,
  Select,
  UserTagEditor,
  focusFormField,
  usePageDraftState,
  usePaperToast,
  useUiBridge,
  useUiLocale,
  validateHikooIdInput,
  type PageSaveValidationIssue,
} from "@hikoo-core/ai-weaver-ui/react";
import { shouldIgnoreFormEsc, type DraftPreview } from "../draft-motion.js";
import {
  credentialKeys,
  errorText,
  fieldOf,
  mcpUrlErrorMessage,
  type CatalogItem,
  type CombinationRecord,
  type McpDetail,
  type ResourceKind,
  type SkillDetail,
} from "../hand-types.js";
import {
  clearStaleAutoFilledSkillFields,
  hasCommandWhitespace,
  splitStdioCommandLine,
} from "../hand-validation.js";
import { t } from "../i18n.js";
import { McpCwdField } from "./McpCwdField.js";

function FormLeadingBadge({ kind }: { kind: ResourceKind }) {
  const icon = kind === "skill" ? "#i-book" : kind === "mcp" ? "#i-plug" : "#i-layers";
  return (
    <span className={`hand-leading-badge hand-leading-badge--${kind}`} aria-hidden="true">
      <svg className="icon"><use href={icon} /></svg>
    </span>
  );
}

export interface FormSavedMeta {
  id: string;
  title: string;
  meta: string;
  sourceRect: DOMRect | null;
}

interface SkillFormDraft {
  sourceMode: "directory" | "content";
  dirPath: string;
  name: string;
  targetId: string;
  userTags: string[];
  content: string;
}

export function SkillFormPane({
  existing,
  allTags,
  existingIds,
  exiting = false,
  onBack,
  onCancel,
  onDirtyChange,
  onPreviewChange,
  onSaved,
}: {
  existing?: SkillDetail;
  allTags: string[];
  existingIds?: ReadonlySet<string>;
  exiting?: boolean;
  onBack?: () => void;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onPreviewChange?: (preview: DraftPreview) => void;
  onSaved: (meta: FormSavedMeta) => Promise<void> | void;
}) {
  const locale = useUiLocale();
  const bridge = useUiBridge();
  const toast = usePaperToast();
  const idPrefix = useId();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const inspectSeqRef = useRef(0);

  const serverSnapshot = useMemo<SkillFormDraft>(
    () => ({
      sourceMode: existing ? "content" : "directory",
      dirPath: "",
      name: existing?.name ?? "",
      targetId: existing?.targetId ?? "",
      userTags: [],
      content: existing?.content ?? "",
    }),
    [existing],
  );
  const pageDraft = usePageDraftState<SkillFormDraft>(serverSnapshot, {
    entityKey: existing?.id ?? "__create_skill__",
  });
  const { sourceMode, dirPath, name, targetId, userTags, content } = pageDraft.draft;
  const draftRef = useRef(pageDraft.draft);
  draftRef.current = pageDraft.draft;
  const autoFilledRef = useRef<{ name: string; targetId: string }>({ name: "", targetId: "" });
  const [inspectNote, setInspectNote] = useState("");
  const [inspectTick, setInspectTick] = useState(0);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const sourceOptions = useMemo(
    () => [
      { value: "directory", label: t("hand.form.importDir", "从本地目录导入（含 SKILL.md）") },
      { value: "content", label: t("hand.form.importContent", "直接粘贴 SKILL.md 内容") },
    ],
    [locale],
  );

  useEffect(() => {
    inspectSeqRef.current += 1;
    autoFilledRef.current = { name: "", targetId: "" };
    setInspectNote("");
    setInspectTick(0);
    setSubmitAttempted(false);
    setSubmitError(null);
    setBusy(false);
  }, [existing]);

  useEffect(() => {
    setSubmitError(null);
  }, [content, dirPath, name, sourceMode, targetId, userTags]);

  const dirty = pageDraft.dirty;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  useEffect(() => {
    if (existing || !onPreviewChange) return;
    const title = name.trim() || t("hand.draft.skillTitle", "未命名 Skill");
    const meta =
      targetId.trim() ||
      (sourceMode === "directory"
        ? t("hand.draft.skillMetaDir", "目录导入 · 待保存")
        : t("hand.draft.skillMetaDoc", "SKILL.md · 待保存"));
    onPreviewChange({ title, meta });
  }, [existing, locale, name, onPreviewChange, sourceMode, targetId]);

  const runInspect = async (targetPath: string) => {
    const trimmed = targetPath.trim();
    if (!trimmed || !bridge) return;
    const seq = ++inspectSeqRef.current;
    try {
      const info = await bridge.invoke<{
        name: string;
        targetId: string;
        entryFile: string;
        fileCount: number;
        totalBytes: number;
        warnings?: string[];
      }>("ui.skills.inspect", { path: trimmed });
      if (seq !== inspectSeqRef.current) return;
      const note = t("hand.form.inspectNote", "检测到 {entry} · {count} 个文件（{bytes} 字节）", {
        entry: info.entryFile,
        count: info.fileCount,
        bytes: info.totalBytes,
      });
      const cur = draftRef.current;
      const prevAuto = autoFilledRef.current;
      const canFillName = !cur.name.trim() || (prevAuto.name !== "" && cur.name === prevAuto.name);
      const canFillTarget = !cur.targetId.trim() || (prevAuto.targetId !== "" && cur.targetId === prevAuto.targetId);
      const nextName = canFillName ? info.name : cur.name;
      const nextTarget = canFillTarget ? info.targetId : cur.targetId;
      const keptManual =
        (!canFillName && cur.name.trim() !== info.name) ||
        (!canFillTarget && cur.targetId.trim() !== info.targetId);
      autoFilledRef.current = {
        name: canFillName ? info.name : prevAuto.name,
        targetId: canFillTarget ? info.targetId : prevAuto.targetId,
      };
      if (nextName !== cur.name || nextTarget !== cur.targetId) {
        pageDraft.patchDraft({ name: nextName, targetId: nextTarget });
      }
      if (canFillTarget) {
        setInspectTick((n) => n + 1);
      }
      setInspectNote(
        keptManual
          ? `${note} · ${t("hand.form.inspectManualMismatch", "检测到新目录「{name}」（{targetId}），已保留你手动修改的名称或标识。", {
              name: info.name,
              targetId: info.targetId,
            })}`
          : note,
      );
      toast.push(
        info.warnings?.length
          ? { tone: "warn", title: t("hand.form.inspectWarn", "预检通过（含提示）"), text: info.warnings.join("；") }
          : { tone: "ok", text: note },
      );
    } catch (err) {
      if (seq !== inspectSeqRef.current) return;
      setInspectNote("");
      toast.push({ tone: "error", text: errorText(err) });
    }
  };

  const skillIdCheck = useMemo(
    () =>
      validateHikooIdInput(targetId, {
        required: false,
        existingIds: existing ? undefined : existingIds,
      }),
    [existing, existingIds, targetId],
  );

  const validationIssues = useMemo<PageSaveValidationIssue[]>(() => {
    void locale;
    const list: PageSaveValidationIssue[] = [];
    if (!existing && sourceMode === "directory" && !dirPath.trim()) {
      list.push({
        fieldId: `${idPrefix}-path`,
        label: t("hand.form.skillDir", "Skill 目录（含 SKILL.md）"),
        message: t("hand.val.dirRequired", "请选择或输入本地 Skill 目录。"),
      });
    }
    if ((existing || sourceMode === "content") && !name.trim()) {
      list.push({
        fieldId: `${idPrefix}-name`,
        label: t("hand.form.name", "名称"),
        message: t("hand.val.nameRequired", "请输入名称。"),
      });
    }
    if (!skillIdCheck.valid) {
      list.push({
        fieldId: `${idPrefix}-target`,
        label: t("hand.form.targetIdOpt", "工具标识（可选）"),
        message: skillIdCheck.message,
      });
    }
    if ((existing || sourceMode === "content") && !content.trim()) {
      list.push({
        fieldId: `${idPrefix}-content`,
        label: t("hand.form.skillBody", "SKILL.md 正文内容"),
        message: t("hand.val.contentRequired", "请输入 SKILL.md 正文内容。"),
      });
    }
    return list;
  }, [content, dirPath, existing, idPrefix, locale, name, skillIdCheck, sourceMode]);

  const skillDirError =
    submitAttempted && !existing && sourceMode === "directory" && !dirPath.trim()
      ? t("hand.val.dirRequired", "请选择或输入本地 Skill 目录。")
      : undefined;
  const skillNameError =
    submitAttempted && (Boolean(existing) || sourceMode === "content") && !name.trim()
      ? t("hand.val.nameRequired", "请输入名称。")
      : undefined;
  const skillContentError =
    submitAttempted && (Boolean(existing) || sourceMode === "content") && !content.trim()
      ? t("hand.val.contentRequired", "请输入 SKILL.md 正文内容。")
      : undefined;

  useEffect(() => {
    if (shellRef.current) shellRef.current.inert = Boolean(exiting);
  }, [exiting]);

  const handleSubmit = async () => {
    if (!bridge || busy || exiting) return;
    setSubmitAttempted(true);
    setSubmitError(null);
    const trimmedName = name.trim();
    const trimmedDir = dirPath.trim();
    const idCheck = validateHikooIdInput(targetId, {
      required: false,
      existingIds: existing ? undefined : existingIds,
    });
    if (!existing && sourceMode === "directory" && !trimmedDir) {
      const msg = t("hand.val.dirRequired", "请选择或输入本地 Skill 目录。");
      setSubmitError(msg);
      toast.push({ tone: "error", text: msg });
      focusFormField(`${idPrefix}-path`);
      return;
    }
    if ((existing || sourceMode === "content") && !trimmedName) {
      const msg = t("hand.val.nameRequired", "请输入名称。");
      setSubmitError(msg);
      toast.push({ tone: "error", text: msg });
      focusFormField(`${idPrefix}-name`);
      return;
    }
    if (!idCheck.valid) {
      setSubmitError(idCheck.message);
      toast.push({ tone: "error", text: idCheck.message });
      focusFormField(`${idPrefix}-target`);
      return;
    }
    if ((existing || sourceMode === "content") && !content.trim()) {
      const msg = t("hand.val.contentRequired", "请输入 SKILL.md 正文内容。");
      setSubmitError(msg);
      toast.push({ tone: "error", text: msg });
      focusFormField(`${idPrefix}-content`);
      return;
    }
    setBusy(true);
    const sourceRect = shellRef.current?.getBoundingClientRect() ?? null;
    try {
      const trimmedTarget = targetId.trim();
      if (existing) {
        const rec = await bridge.invoke<{ id: string }>("ui.skills.save", {
          id: existing.id,
          create: false,
          source: "content",
          ...(trimmedName ? { name: trimmedName } : {}),
          ...(trimmedTarget ? { targetId: trimmedTarget } : {}),
          content,
        });
        onDirtyChange(false);
        await onSaved({
          id: rec.id,
          title: trimmedName || existing.name,
          meta: trimmedTarget || rec.id,
          sourceRect,
        });
        return;
      }
      const payload =
        sourceMode === "directory"
          ? {
              create: true,
              source: "directory",
              path: dirPath.trim(),
              ...(trimmedName ? { name: trimmedName } : {}),
              ...(trimmedTarget ? { targetId: trimmedTarget } : {}),
              ...(userTags.length > 0 ? { userTags } : {}),
            }
          : {
              create: true,
              source: "content",
              name: trimmedName,
              ...(trimmedTarget ? { targetId: trimmedTarget } : {}),
              ...(userTags.length > 0 ? { userTags } : {}),
              content,
            };
      const rec = await bridge.invoke<{ id: string }>("ui.skills.save", payload);
      onDirtyChange(false);
      await onSaved({
        id: rec.id,
        title: trimmedName || rec.id,
        meta: trimmedTarget || rec.id,
        sourceRect,
      });
    } catch (err) {
      const msg = errorText(err);
      setSubmitError(msg);
      toast.push({ tone: "error", text: msg });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      ref={shellRef}
      className={existing ? "sp-inspector hand-inline-form-shell" : "sp-inspector paper-create-shell hand-inline-form-shell"}
      data-exiting={exiting ? "true" : undefined}
      onKeyDown={(event) => {
        if (!busy && !shouldIgnoreFormEsc(event)) {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <DetailBar
        leading={<FormLeadingBadge kind="skill" />}
        title={existing ? t("hand.form.skillEditTitle", "编辑 {name}", { name: existing.name }) : t("hand.form.skillCreateTitle", "导入 Skill")}
        subtitle={
          existing
            ? t("hand.form.skillEditSub", "修改后写入开放目录，正在运行的会话继续使用冻结副本。")
            : t("hand.form.skillCreateSub", "从本地目录或 SKILL.md 正文导入到开放目录。")
        }
        onBack={onBack}
      />

      <form
        className="spc-panel hand-detail-cards hand-inline-form"
        id="inline-skill-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        {!existing && (
          <CreateGuideBanner>
            {t("hand.form.skillGuide", "支持扫描本地目录（含 SKILL.md 与附件）或直接粘贴正文；导入后可在详情页继续维护我的标签与所属组合。")}
          </CreateGuideBanner>
        )}

        <ConfigSectionCard
          dirty={dirty}
          title={existing ? t("hand.form.skillSectionEdit", "Skill 基本信息与正文") : t("hand.form.skillSectionCreate", "来源与基本信息")}
          footHint={t("hand.form.footHint", "Esc 可快捷取消，未保存改动会弹出确认。")}
        >
          <div className="sp-form">
            {!existing && (
              <Field label={t("hand.form.importMode", "导入方式")} htmlFor={`${idPrefix}-source`} className="hand-field-compact">
                <Select
                  id={`${idPrefix}-source`}
                  ariaLabel={t("hand.form.importMode", "导入方式")}
                  options={sourceOptions}
                  value={sourceMode}
                  onChange={(v) => pageDraft.patchDraft({ sourceMode: v === "content" ? "content" : "directory" })}
                />
              </Field>
            )}

            {!existing && sourceMode === "directory" && (
              <div className="sp-form">
                <Field
                  label={
                    <>
                      {t("hand.form.skillDir", "Skill 目录（含 SKILL.md）")}
                      <AiContextIndicator tooltip={t("hand.aiTip.skillDir", "目录内的 SKILL.md 与配套说明会作为 Skill 上下文提供给 AI")} />
                    </>
                  }
                  htmlFor={`${idPrefix}-path`}
                  fieldId={`${idPrefix}-path`}
                  required
                  error={skillDirError}
                  reserveMessageSlot
                >
                  <DirectoryPickerField
                    id={`${idPrefix}-path`}
                    name="path"
                    value={dirPath}
                    title={t("hand.form.skillDirTitle", "选择 Skill 目录")}
                    placeholder={t("hand.form.skillDirPlaceholder", "请选择或输入本地 Skill 目录")}
                    note={inspectNote || undefined}
                    chooseLabel={t("hand.form.chooseDir", "选择目录…")}
                    onChange={(next) => {
                      inspectSeqRef.current += 1;
                      const cleared = clearStaleAutoFilledSkillFields(draftRef.current, autoFilledRef.current);
                      autoFilledRef.current = cleared.nextAutoFilled;
                      const nextPatch = { dirPath: next, ...cleared.patch };
                      draftRef.current = { ...draftRef.current, ...nextPatch };
                      pageDraft.patchDraft(nextPatch);
                      setInspectNote("");
                    }}
                    onPick={(chosen) => {
                      const cleared = clearStaleAutoFilledSkillFields(draftRef.current, autoFilledRef.current);
                      autoFilledRef.current = cleared.nextAutoFilled;
                      if (Object.keys(cleared.patch).length > 0) {
                        draftRef.current = { ...draftRef.current, ...cleared.patch };
                        pageDraft.patchDraft(cleared.patch);
                      }
                      void runInspect(chosen);
                    }}
                  />
                  <div className="hand-inline-input-row">
                    <Button size="small" onClick={() => void runInspect(dirPath)}>
                      {t("hand.action.inspect", "预检")}
                    </Button>
                  </div>
                </Field>
              </div>
            )}

            <div className="sp-form-row">
              <Field
                label={existing ? t("hand.form.displayName", "显示名称") : t("hand.form.displayNameAuto", "显示名称（目录导入可留空自动识别）")}
                htmlFor={`${idPrefix}-name`}
                fieldId={`${idPrefix}-name`}
                required={Boolean(existing) || sourceMode === "content"}
                error={skillNameError}
                reserveMessageSlot
              >
                <input
                  id={`${idPrefix}-name`}
                  className="sp-input"
                  name="name"
                  value={name}
                  aria-invalid={Boolean(skillNameError) || undefined}
                  placeholder="code-review"
                  onChange={(e) => pageDraft.patchDraft({ name: e.target.value })}
                />
              </Field>
              <ResourceIdField
                id={`${idPrefix}-target`}
                name="targetId"
                label={
                  <>
                    {t("hand.form.targetIdOpt", "工具标识（可选）")}
                    <AiContextIndicator tooltip={t("hand.aiTip.skillTargetId", "该标识作为 Skill 名称与调用入口提供给 AI")} />
                  </>
                }
                value={targetId}
                onChange={(next) => pageDraft.patchDraft({ targetId: next })}
                sourceName={existing ? undefined : name}
                fallbackPrefix="skill"
                existingIds={existing ? undefined : existingIds}
                required={false}
                resetKey={`${existing?.id ?? "new"}:${inspectTick}`}
                placeholder={t("hand.form.targetIdHint", "留空按名称自动生成")}
              />
            </div>

            {!existing && (
              <UserTagEditor
                itemKey="skill-create-draft"
                label={t("hand.form.myTagsDraft", "我的标签（选填，随主保存写入）")}
                userTags={userTags}
                suggestions={allTags}
                onChange={(next) => pageDraft.patchDraft({ userTags: next })}
              />
            )}

            {(existing || sourceMode === "content") && (
              <Field
                label={
                  <>
                    {t("hand.form.skillBody", "SKILL.md 正文内容")}
                    <AiContextIndicator tooltip={t("hand.aiTip.skillDoc", "SKILL.md 正文会注入 AI 的 Skill 指令上下文")} />
                  </>
                }
                htmlFor={`${idPrefix}-content`}
                fieldId={`${idPrefix}-content`}
                required
                error={skillContentError}
                reserveMessageSlot
              >
                <textarea
                  id={`${idPrefix}-content`}
                  className="sp-textarea sp-input--mono"
                  name="content"
                  rows={12}
                  value={content}
                  aria-invalid={Boolean(skillContentError) || undefined}
                  placeholder={"---\nname: my-skill\ndescription: Short summary\n---\n# Guide"}
                  onChange={(event) => pageDraft.patchDraft({ content: event.target.value })}
                />
              </Field>
            )}
          </div>
        </ConfigSectionCard>
      </form>

      <PageSaveBar
        mode={existing ? "edit" : "create"}
        dirty={dirty}
        saving={busy}
        canSave={!busy && !exiting}
        validationIssues={validationIssues}
        changeToken={pageDraft.changeToken}
        errorText={submitError}
        saveLabel={existing ? t("hand.action.saveChanges", "保存修改") : t("hand.action.importToLib", "导入到资源库")}
        cancelLabel={t("hand.action.cancel", "取消")}
        onCancel={onCancel}
        onReset={existing ? () => pageDraft.reset() : undefined}
        onSave={() => void handleSubmit()}
      />
    </div>
  );
}

interface McpFormDraft {
  name: string;
  targetId: string;
  userTags: string[];
  transport: "stdio" | "http" | "sse";
  command: string;
  cwd: string;
  argsText: string;
  envText: string;
  url: string;
  headersText: string;
}

export function McpFormPane({
  existing,
  allTags,
  existingIds,
  exiting = false,
  onBack,
  onCancel,
  onDirtyChange,
  onPreviewChange,
  onSaved,
}: {
  existing?: McpDetail;
  allTags: string[];
  existingIds?: ReadonlySet<string>;
  exiting?: boolean;
  onBack?: () => void;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onPreviewChange?: (preview: DraftPreview) => void;
  onSaved: (meta: FormSavedMeta) => Promise<void> | void;
}) {
  const locale = useUiLocale();
  const bridge = useUiBridge();
  const toast = usePaperToast();
  const idPrefix = useId();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const secretDraftsRef = useRef<Record<string, string>>({});

  const initArgs = (existing?.args ?? []).join("\n");
  const initEnv = (existing?.env ?? []).filter((r) => r.secret !== false).map((r) => r.key).join("\n");
  const initHeaders = (existing?.headers ?? []).filter((r) => r.secret !== false).map((r) => r.key).join("\n");

  const serverSnapshot = useMemo<McpFormDraft>(
    () => ({
      name: existing?.name ?? "",
      targetId: existing?.targetId ?? "",
      userTags: [],
      transport: existing?.transport ?? "stdio",
      command: existing?.command ?? "",
      cwd: existing?.cwd ?? "",
      argsText: initArgs,
      envText: initEnv,
      url: existing?.url ?? "",
      headersText: initHeaders,
    }),
    [existing, initArgs, initEnv, initHeaders],
  );
  const pageDraft = usePageDraftState<McpFormDraft>(serverSnapshot, {
    entityKey: existing?.id ?? "__create_mcp__",
  });
  const { name, targetId, userTags, transport, command, cwd, argsText, envText, url, headersText } = pageDraft.draft;
  const [secretDrafts, setSecretDrafts] = useState<Record<string, string>>({});
  const [showDraftPlain, setShowDraftPlain] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const transportOptions = useMemo(
    () => [
      { value: "stdio", label: t("hand.form.transportStdio", "stdio · 本地子进程") },
      { value: "http", label: t("hand.form.transportHttp", "http · Streamable HTTP") },
      { value: "sse", label: t("hand.form.transportSse", "sse · SSE 事件流") },
    ],
    [locale],
  );

  const clearSecrets = useCallback(() => {
    secretDraftsRef.current = {};
    setSecretDrafts({});
    setShowDraftPlain({});
  }, []);

  useEffect(() => {
    clearSecrets();
    setSubmitAttempted(false);
    setSubmitError(null);
    setBusy(false);
  }, [clearSecrets, existing]);

  useEffect(() => {
    setSubmitError(null);
  }, [argsText, command, cwd, envText, headersText, name, secretDrafts, targetId, transport, url, userTags]);

  useEffect(() => {
    if (exiting) clearSecrets();
  }, [clearSecrets, exiting]);

  useEffect(
    () => () => {
      secretDraftsRef.current = {};
      onDirtyChange(false);
    },
    [onDirtyChange],
  );

  const hasSecretDraft = Object.values(secretDrafts).some((v) => v.length > 0);
  const dirty = pageDraft.dirty || hasSecretDraft;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (existing || !onPreviewChange) return;
    const title = name.trim() || t("hand.draft.mcpTitle", "未命名 MCP");
    const meta = t("hand.draft.mcpMeta", "{transport} · {target}", {
      transport: transport.toUpperCase(),
      target: targetId.trim() || t("hand.draft.pending", "待保存"),
    });
    onPreviewChange({ title, meta });
  }, [existing, locale, name, onPreviewChange, targetId, transport]);

  const parsedKeys = useMemo(() => {
    const raw = transport === "stdio" ? envText : headersText;
    try {
      return credentialKeys(raw);
    } catch {
      return [];
    }
  }, [envText, headersText, transport]);

  const existingConfiguredSet = useMemo(() => {
    const rows = transport === "stdio" ? (existing?.env ?? []) : (existing?.headers ?? []);
    return new Set(rows.filter((r) => r.secret !== false && r.configured).map((r) => r.key));
  }, [existing, transport]);

  const updateSecretDraft = (key: string, value: string) => {
    const next = { ...secretDraftsRef.current, [key]: value };
    if (!value) delete next[key];
    secretDraftsRef.current = next;
    setSecretDrafts(next);
  };

  const mcpNameError = submitAttempted && !name.trim() ? t("hand.val.nameRequired", "请输入名称。") : undefined;
  const mcpCommandHasWhitespace = transport === "stdio" && hasCommandWhitespace(command);
  const mcpCommandError =
    submitAttempted && transport === "stdio" && !command.trim()
      ? t("hand.val.commandRequired", "请输入可执行命令。")
      : undefined;
  const mcpUrlRawError = transport !== "stdio" ? mcpUrlErrorMessage(url) : undefined;
  const mcpUrlError =
    transport !== "stdio" && (submitAttempted || url.trim().length > 0) ? mcpUrlRawError : undefined;
  const mcpCredKeyError = useMemo(() => {
    const raw = transport === "stdio" ? envText : headersText;
    if (!raw.trim()) return undefined;
    try {
      credentialKeys(raw);
      return undefined;
    } catch (err) {
      return errorText(err);
    }
  }, [envText, headersText, transport]);

  const mcpIdCheck = useMemo(
    () =>
      validateHikooIdInput(targetId, {
        required: false,
        existingIds: existing ? undefined : existingIds,
      }),
    [existing, existingIds, targetId],
  );

  const validationIssues = useMemo<PageSaveValidationIssue[]>(() => {
    void locale;
    const list: PageSaveValidationIssue[] = [];
    if (!name.trim()) {
      list.push({
        fieldId: `${idPrefix}-name`,
        label: t("hand.form.name", "名称"),
        message: t("hand.val.nameRequired", "请输入名称。"),
      });
    }
    if (!mcpIdCheck.valid) {
      list.push({
        fieldId: `${idPrefix}-target`,
        label: t("hand.form.targetIdOpt", "工具标识（可选）"),
        message: mcpIdCheck.message,
      });
    }
    if (transport === "stdio" && !command.trim()) {
      list.push({
        fieldId: `${idPrefix}-cmd`,
        label: t("hand.form.command", "可执行命令"),
        message: t("hand.val.commandRequired", "请输入可执行命令。"),
      });
    }
    if (transport !== "stdio" && mcpUrlRawError) {
      list.push({
        fieldId: `${idPrefix}-url`,
        label: t("hand.form.url", "服务地址 URL"),
        message: mcpUrlRawError,
      });
    }
    if (mcpCredKeyError) {
      list.push({
        fieldId: transport === "stdio" ? `${idPrefix}-env` : `${idPrefix}-headers`,
        label:
          transport === "stdio"
            ? t("hand.form.envKeys", "Vault 环境变量键名（每行一个）")
            : t("hand.form.headerKeys", "需要 Vault 注入的请求头键名（每行一个）"),
        message: mcpCredKeyError,
      });
    }
    return list;
  }, [command, idPrefix, locale, mcpCredKeyError, mcpIdCheck, mcpUrlRawError, name, transport]);

  useEffect(() => {
    if (shellRef.current) shellRef.current.inert = Boolean(exiting);
  }, [exiting]);

  const handleSubmit = async () => {
    if (!bridge || busy || exiting) return;
    setSubmitAttempted(true);
    setSubmitError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      const msg = t("hand.val.nameRequired", "请输入名称。");
      setSubmitError(msg);
      toast.push({ tone: "error", text: msg });
      focusFormField(`${idPrefix}-name`);
      return;
    }
    const idCheck = validateHikooIdInput(targetId, {
      required: false,
      existingIds: existing ? undefined : existingIds,
    });
    if (!idCheck.valid) {
      setSubmitError(idCheck.message);
      toast.push({ tone: "error", text: idCheck.message });
      focusFormField(`${idPrefix}-target`);
      return;
    }
    if (transport === "stdio" && !command.trim()) {
      const msg = t("hand.val.commandRequired", "请输入可执行命令。");
      setSubmitError(msg);
      toast.push({ tone: "error", text: msg });
      focusFormField(`${idPrefix}-cmd`);
      return;
    }
    if (transport !== "stdio" && mcpUrlRawError) {
      setSubmitError(mcpUrlRawError);
      toast.push({ tone: "error", text: mcpUrlRawError });
      focusFormField(`${idPrefix}-url`);
      return;
    }
    if (mcpCredKeyError) {
      setSubmitError(mcpCredKeyError);
      toast.push({ tone: "error", text: mcpCredKeyError });
      focusFormField(transport === "stdio" ? `${idPrefix}-env` : `${idPrefix}-headers`);
      return;
    }
    setBusy(true);
    const sourceRect = shellRef.current?.getBoundingClientRect() ?? null;
    try {
      const trimmedTarget = targetId.trim();
      const payload: Record<string, unknown> = {
        ...(existing ? { id: existing.id } : {}),
        name: trimmedName,
        ...(trimmedTarget ? { targetId: trimmedTarget } : {}),
        ...(!existing && userTags.length > 0 ? { userTags } : {}),
        transport,
      };
      let declaredKeys: string[];
      if (transport === "stdio") {
        payload.command = command.trim();
        payload.args = argsText.split(/\r?\n/).filter((line) => line.length > 0);
        const trimmedCwd = cwd.trim();
        if (trimmedCwd) payload.cwd = trimmedCwd;
        declaredKeys = credentialKeys(envText);
        payload.env = declaredKeys;
      } else {
        payload.url = url.trim();
        declaredKeys = credentialKeys(headersText);
        payload.headers = declaredKeys;
      }
      const secretValues: Record<string, string> = {};
      for (const key of declaredKeys) {
        const value = secretDraftsRef.current[key];
        if (value?.trim()) secretValues[key] = value;
      }
      if (Object.keys(secretValues).length > 0) payload.secretValues = secretValues;

      const rec = await bridge.invoke<{ id: string }>("ui.mcp.save", payload);
      clearSecrets();
      onDirtyChange(false);
      await onSaved({
        id: rec.id,
        title: trimmedName || rec.id,
        meta: `${transport.toUpperCase()} · ${trimmedTarget || rec.id}`,
        sourceRect,
      });
    } catch (err) {
      const msg = errorText(err);
      setSubmitError(msg);
      toast.push({ tone: "error", text: msg });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      ref={shellRef}
      className={existing ? "sp-inspector hand-inline-form-shell" : "sp-inspector paper-create-shell hand-inline-form-shell"}
      data-exiting={exiting ? "true" : undefined}
      onKeyDown={(event) => {
        if (!busy && !shouldIgnoreFormEsc(event)) {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <DetailBar
        leading={<FormLeadingBadge kind="mcp" />}
        title={existing ? t("hand.form.mcpEditTitle", "编辑 {name}", { name: existing.name }) : t("hand.form.mcpCreateTitle", "登记 MCP")}
        subtitle={
          existing
            ? t("hand.form.mcpEditSub", "更新命令、地址或凭据键名后，请重新核对并签认执行目标。")
            : t("hand.form.mcpCreateSub", "公开声明落开放目录，敏感密钥直写本机加密 Vault。")
        }
        onBack={onBack}
        meta={<span className="hand-badge hand-badge--mcp">{transport.toUpperCase()}</span>}
      />

      <form
        className="spc-panel hand-detail-cards hand-inline-form"
        id="inline-mcp-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        <CreateGuideBanner>
          {t("hand.form.mcpGuide", "公开配置存入 ~/.hikoo/mcp/；初始密钥仅暂驻内存并直写本机加密 Vault，保存、取消或离开即刻清空。")}
        </CreateGuideBanner>

        <ConfigSectionCard
          dirty={dirty}
          title={t("hand.form.mcpSection", "连接与传输配置")}
          footHint={t("hand.form.footHint", "Esc 可快捷取消，未保存改动会弹出确认。")}
        >
          <div className="sp-form">
            <div className="hand-inline-mcp-head">
              <Field
                label={t("hand.form.name", "名称")}
                htmlFor={`${idPrefix}-name`}
                fieldId={`${idPrefix}-name`}
                required
                error={mcpNameError}
                reserveMessageSlot
              >
                <input
                  id={`${idPrefix}-name`}
                  className="sp-input"
                  name="name"
                  value={name}
                  aria-invalid={Boolean(mcpNameError) || undefined}
                  placeholder="GitHub MCP"
                  onChange={(e) => pageDraft.patchDraft({ name: e.target.value })}
                />
              </Field>
              <ResourceIdField
                id={`${idPrefix}-target`}
                name="targetId"
                label={
                  <>
                    {t("hand.form.targetIdOpt", "工具标识（可选）")}
                    <AiContextIndicator
                      tooltip={t(
                        "hand.aiTip.mcpTargetId",
                        "该标识作为 MCP 工具命名空间前缀提供给 AI（连接命令、地址与密钥本身不进入对话上下文）",
                      )}
                    />
                  </>
                }
                value={targetId}
                onChange={(next) => pageDraft.patchDraft({ targetId: next })}
                sourceName={existing ? undefined : name}
                fallbackPrefix="mcp"
                existingIds={existing ? undefined : existingIds}
                required={false}
                resetKey={existing?.id ?? "new"}
                placeholder={t("hand.form.targetIdHint", "留空按名称自动生成")}
              />
              <Field label={t("hand.form.transport", "传输方式")} htmlFor={`${idPrefix}-transport`}>
                <Select
                  id={`${idPrefix}-transport`}
                  ariaLabel={t("hand.form.transport", "传输方式")}
                  options={transportOptions}
                  value={transport}
                  onChange={(v) => pageDraft.patchDraft({ transport: v === "http" || v === "sse" ? v : "stdio" })}
                />
              </Field>
            </div>

            {!existing && (
              <UserTagEditor
                itemKey="mcp-create-draft"
                label={t("hand.form.myTagsDraft", "我的标签（选填，随主保存写入）")}
                userTags={userTags}
                suggestions={allTags}
                onChange={(next) => pageDraft.patchDraft({ userTags: next })}
              />
            )}

            {transport === "stdio" ? (
              <div className="sp-form">
                <div className="sp-form-row">
                  <Field
                    label={t("hand.form.command", "可执行命令")}
                    htmlFor={`${idPrefix}-cmd`}
                    fieldId={`${idPrefix}-cmd`}
                    required
                    error={mcpCommandError}
                    reserveMessageSlot
                  >
                    <input
                      id={`${idPrefix}-cmd`}
                      className="sp-input sp-input--mono"
                      name="command"
                      value={command}
                      aria-invalid={Boolean(mcpCommandError) || undefined}
                      placeholder={t("hand.form.commandPh", "例如：npx、uvx 或 node")}
                      onChange={(e) => pageDraft.patchDraft({ command: e.target.value })}
                    />
                    {mcpCommandHasWhitespace && (() => {
                      const split = splitStdioCommandLine(command, argsText);
                      return (
                        <div className="hand-cmd-split-bar" role="status">
                          <span>
                            {split
                              ? t(
                                  "hand.form.commandWhitespaceHint",
                                  "可执行命令包含空格，请仅填程序名（如 npx、uvx），参数请放入下方「启动参数」栏。",
                                )
                              : t(
                                  "hand.form.commandSplitManualHint",
                                  "命令行含引号或反斜杠，无法自动拆分，请将程序名与各启动参数手动分行填入下方「启动参数」栏。",
                                )}
                          </span>
                          {split && (
                            <Button
                              size="small"
                              variant="primary"
                              onClick={() => pageDraft.patchDraft({ command: split.command, argsText: split.argsText })}
                            >
                              {t("hand.form.splitCommandArgs", "一键拆分参数到启动参数栏")}
                            </Button>
                          )}
                        </div>
                      );
                    })()}
                  </Field>
                  <McpCwdField
                    id={`${idPrefix}-cwd`}
                    name="cwd"
                    value={cwd}
                    onChange={(next) => pageDraft.patchDraft({ cwd: next })}
                  />
                </div>
                <div className="sp-form-row">
                  <Field label={t("hand.form.args", "启动参数（每行一个，可选）")} htmlFor={`${idPrefix}-args`}>
                    <textarea
                      id={`${idPrefix}-args`}
                      className="sp-textarea sp-input--mono hand-textarea-compact"
                      name="args"
                      rows={3}
                      value={argsText}
                      placeholder={"-y\n@modelcontextprotocol/server-filesystem"}
                      onChange={(e) => pageDraft.patchDraft({ argsText: e.target.value })}
                    />
                  </Field>
                  <details
                    className="hand-advanced-fold"
                    data-mcp-advanced="credentials"
                    open={Boolean(envText.trim() || mcpCredKeyError || hasSecretDraft) || undefined}
                  >
                    <summary>{t("hand.form.advancedCredsSummary", "高级 · 密钥环境变量 / 请求头与凭据声明（可选）")}</summary>
                    <div className="hand-advanced-fold-body">
                      <Field
                        label={t("hand.form.envKeys", "Vault 环境变量键名（每行一个）")}
                        htmlFor={`${idPrefix}-env`}
                        fieldId={`${idPrefix}-env`}
                        error={mcpCredKeyError}
                        reserveMessageSlot
                      >
                        <textarea
                          id={`${idPrefix}-env`}
                          className="sp-textarea sp-input--mono hand-textarea-compact"
                          name="env"
                          rows={3}
                          value={envText}
                          aria-invalid={Boolean(mcpCredKeyError) || undefined}
                          placeholder="GITHUB_TOKEN"
                          onChange={(e) => pageDraft.patchDraft({ envText: e.target.value })}
                        />
                      </Field>
                    </div>
                  </details>
                </div>
              </div>
            ) : (
              <div className="sp-form">
                <Field
                  label={t("hand.form.url", "服务地址 URL")}
                  htmlFor={`${idPrefix}-url`}
                  fieldId={`${idPrefix}-url`}
                  required
                  error={mcpUrlError}
                  reserveMessageSlot
                >
                  <input
                    id={`${idPrefix}-url`}
                    className="sp-input sp-input--mono"
                    name="url"
                    value={url}
                    aria-invalid={Boolean(mcpUrlError) || undefined}
                    placeholder={t("hand.form.urlPh", "输入以 https:// 开头的 MCP 服务地址")}
                    onChange={(e) => pageDraft.patchDraft({ url: e.target.value })}
                  />
                </Field>
                <details
                  className="hand-advanced-fold"
                  data-mcp-advanced="credentials"
                  open={Boolean(headersText.trim() || mcpCredKeyError || hasSecretDraft) || undefined}
                >
                  <summary>{t("hand.form.advancedCredsSummary", "高级 · 密钥环境变量 / 请求头与凭据声明（可选）")}</summary>
                  <div className="hand-advanced-fold-body">
                    <Field
                      label={t("hand.form.headerKeys", "需要 Vault 注入的请求头键名（每行一个）")}
                      htmlFor={`${idPrefix}-headers`}
                      fieldId={`${idPrefix}-headers`}
                      error={mcpCredKeyError}
                      reserveMessageSlot
                    >
                      <textarea
                        id={`${idPrefix}-headers`}
                        className="sp-textarea sp-input--mono"
                        name="headers"
                        rows={3}
                        value={headersText}
                        aria-invalid={Boolean(mcpCredKeyError) || undefined}
                        placeholder="Authorization"
                        onChange={(e) => pageDraft.patchDraft({ headersText: e.target.value })}
                      />
                    </Field>
                  </div>
                </details>
              </div>
            )}

            {parsedKeys.length > 0 && (
              <div className="hand-inline-secrets">
                <span className="sp-field-label">
                  {t("hand.form.inlineSecrets", "就地录入初始密钥（仅驻内存 · 直写本机加密 Vault）")}
                </span>
                {parsedKeys.map((key) => {
                  const alreadySet = existingConfiguredSet.has(key);
                  const plain = Boolean(showDraftPlain[key]);
                  return (
                    <Field key={key} label={key} htmlFor={`${idPrefix}-sec-${key}`}>
                      <div className="hand-inline-input-row">
                        <input
                          id={`${idPrefix}-sec-${key}`}
                          className="sp-input sp-input--mono"
                          type={plain ? "text" : "password"}
                          autoComplete="off"
                          value={secretDrafts[key] ?? ""}
                          placeholder={
                            alreadySet
                              ? t("hand.form.secretExistsPh", "Vault 已存（留空保持不变，输入即覆盖）")
                              : t("hand.form.secretLaterPh", "留空可稍后在 MCP 详情页录入")
                          }
                          onChange={(e) => updateSecretDraft(key, e.target.value)}
                        />
                        <Button
                          size="small"
                          variant="quiet"
                          onClick={() => setShowDraftPlain((prev) => ({ ...prev, [key]: !prev[key] }))}
                        >
                          {plain ? t("hand.secrets.mask", "掩码") : t("hand.secrets.plain", "明文")}
                        </Button>
                      </div>
                    </Field>
                  );
                })}
              </div>
            )}
          </div>
        </ConfigSectionCard>

        {!existing && (
          <LockedPreviewGrid
            lockedLabel={t("hand.pill.afterCreate", "创建后可配置")}
            items={[
              {
                id: "target-signoff",
                title: t("hand.form.mcpLocked1Title", "目标签认与连接检查"),
                description: t("hand.form.mcpLocked1Desc", "创建后可选择本机 Harness 核验执行摘要、签认绑定并即时测试工具列表。"),
              },
              {
                id: "combo-usage",
                title: t("hand.form.mcpLocked2Title", "组合编排与使用方追踪"),
                description: t("hand.form.mcpLocked2Desc", "创建后可编入场景工具组合，并实时查看哪些身份与项目组正在使用。"),
              },
            ]}
          />
        )}
      </form>

      <PageSaveBar
        mode={existing ? "edit" : "create"}
        dirty={dirty}
        saving={busy}
        canSave={!busy && !exiting}
        validationIssues={validationIssues}
        changeToken={pageDraft.changeToken}
        errorText={submitError}
        saveLabel={existing ? t("hand.action.saveChanges", "保存修改") : t("hand.action.saveMcp", "保存 MCP")}
        cancelLabel={t("hand.action.cancel", "取消")}
        onCancel={onCancel}
        onReset={
          existing
            ? () => {
                clearSecrets();
                pageDraft.reset();
              }
            : undefined
        }
        onSave={() => void handleSubmit()}
      />
    </div>
  );
}

interface ComboFormDraft {
  name: string;
  description: string;
  userTags: string[];
  chosen: string[];
}

export function CombinationFormPane({
  existing,
  allTags,
  skills,
  mcp,
  resourcesLoading = false,
  exiting = false,
  onBack,
  onCancel,
  onDirtyChange,
  onPreviewChange,
  onSaved,
}: {
  existing?: CombinationRecord;
  allTags: string[];
  skills: CatalogItem[];
  mcp: CatalogItem[];
  resourcesLoading?: boolean;
  exiting?: boolean;
  onBack?: () => void;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onPreviewChange?: (preview: DraftPreview) => void;
  onSaved: (meta: FormSavedMeta) => Promise<void> | void;
}) {
  const locale = useUiLocale();
  const bridge = useUiBridge();
  const toast = usePaperToast();
  const idPrefix = useId();
  const shellRef = useRef<HTMLDivElement | null>(null);

  const initialChosen = useMemo(
    () => (existing?.items ?? []).map((r) => `${r.collection}|${r.id}`),
    [existing],
  );

  const serverSnapshot = useMemo<ComboFormDraft>(
    () => ({
      name: existing?.name ?? "",
      description: existing?.description ?? "",
      userTags: [],
      chosen: initialChosen,
    }),
    [existing, initialChosen],
  );
  const pageDraft = usePageDraftState<ComboFormDraft>(serverSnapshot, {
    entityKey: existing?.id ?? "__create_combo__",
  });
  const { name, description, userTags, chosen } = pageDraft.draft;
  const [filterText, setFilterText] = useState("");
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setFilterText("");
    setSubmitAttempted(false);
    setSubmitError(null);
    setBusy(false);
  }, [existing]);

  useEffect(() => {
    setSubmitError(null);
  }, [chosen, description, name, userTags]);

  const dirty = pageDraft.dirty;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  useEffect(() => {
    if (existing || !onPreviewChange) return;
    const title = name.trim() || t("hand.draft.comboTitle", "未命名组合");
    const meta = t("hand.draft.comboMeta", "{count} 项工具 · 待保存", { count: chosen.length });
    onPreviewChange({ title, meta });
  }, [chosen.length, existing, locale, name, onPreviewChange]);

  const unavailable = useMemo(() => {
    return (existing?.items ?? []).filter(
      (r) => !(r.collection === "tool-manager.skills" ? skills : mcp).some((item) => item.id === r.id),
    );
  }, [existing, mcp, skills]);

  const q = filterText.trim().toLowerCase();
  const matchSkills = useMemo(
    () => skills.filter((s) => !q || `${s.title} ${s.id}`.toLowerCase().includes(q)),
    [q, skills],
  );
  const matchMcps = useMemo(
    () => mcp.filter((m) => !q || `${m.title} ${m.id}`.toLowerCase().includes(q)),
    [mcp, q],
  );
  const chosenSet = useMemo(() => new Set(chosen), [chosen]);

  const toggleItem = (key: string, checked: boolean) => {
    pageDraft.setDraft((prev) => ({
      ...prev,
      chosen: checked
        ? prev.chosen.includes(key)
          ? prev.chosen
          : [...prev.chosen, key]
        : prev.chosen.filter((k) => k !== key),
    }));
  };

  const comboNameError = submitAttempted && !name.trim() ? t("hand.val.nameRequired", "请输入名称。") : undefined;
  const validationIssues = useMemo<PageSaveValidationIssue[]>(() => {
    void locale;
    const list: PageSaveValidationIssue[] = [];
    if (!name.trim()) {
      list.push({
        fieldId: `${idPrefix}-name`,
        label: t("hand.form.comboName", "组合名称"),
        message: t("hand.val.nameRequired", "请输入名称。"),
      });
    }
    if (chosen.length === 0) {
      list.push({
        fieldId: `${idPrefix}-tools-filter`,
        label: t("hand.form.comboPickTools", "选择包含的工具"),
        message: t("hand.form.comboNeedOne", "请至少选择一项 Skill 或 MCP。"),
      });
    }
    return list;
  }, [chosen.length, idPrefix, locale, name]);

  useEffect(() => {
    if (shellRef.current) shellRef.current.inert = Boolean(exiting);
  }, [exiting]);

  const handleSubmit = async () => {
    if (!bridge || busy || exiting) return;
    setSubmitAttempted(true);
    setSubmitError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      const msg = t("hand.val.nameRequired", "请输入名称。");
      setSubmitError(msg);
      toast.push({ tone: "error", text: msg });
      focusFormField(`${idPrefix}-name`);
      return;
    }
    if (chosen.length === 0) {
      const msg = t("hand.form.comboNeedOne", "请至少选择一项 Skill 或 MCP。");
      setSubmitError(msg);
      toast.push({ tone: "error", text: msg });
      return;
    }
    setBusy(true);
    const sourceRect = shellRef.current?.getBoundingClientRect() ?? null;
    try {
      const existingVersions = new Map(
        (existing?.items ?? [])
          .filter((item) => item.version)
          .map((item) => [`${item.collection}|${item.id}`, item.version!]),
      );
      const items = chosen.map((raw) => {
        const [collection, id] = raw.split("|");
        const version = existingVersions.get(raw);
        return version ? { collection, id, version } : { collection, id };
      });
      const trimmedDesc = description.trim();
      const rec = await bridge.invoke<{ id: string }>("ui.combinations.save", {
        ...(existing ? { id: existing.id, expectedRevision: existing.revision } : {}),
        name: trimmedName,
        ...(trimmedDesc ? { description: trimmedDesc } : {}),
        ...(!existing && userTags.length > 0 ? { userTags } : {}),
        items,
      });
      onDirtyChange(false);
      await onSaved({
        id: rec.id,
        title: trimmedName || rec.id,
        meta: t("hand.card.toolsCount", "{count} 项工具", { count: items.length }),
        sourceRect,
      });
    } catch (err) {
      const msg = errorText(err);
      setSubmitError(msg);
      toast.push({ tone: "error", text: msg });
    } finally {
      setBusy(false);
    }
  };

  const hasAny = matchSkills.length > 0 || matchMcps.length > 0 || (!q && unavailable.length > 0);

  return (
    <div
      ref={shellRef}
      className={existing ? "sp-inspector hand-inline-form-shell" : "sp-inspector paper-create-shell hand-inline-form-shell"}
      data-exiting={exiting ? "true" : undefined}
      onKeyDown={(event) => {
        if (!busy && !shouldIgnoreFormEsc(event)) {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <DetailBar
        leading={<FormLeadingBadge kind="combination" />}
        title={
          existing
            ? t("hand.form.comboEditTitle", "编辑组合：{name}", { name: existing.name })
            : t("hand.form.comboCreateTitle", "新建工具组合")
        }
        subtitle={
          existing
            ? t("hand.form.comboEditSub", "保存后更新组合清单，使用方在下次会话解析时生效。")
            : t("hand.form.comboCreateSub", "将常用 Skill 与 MCP 打包，供身份与项目组一键挂载。")
        }
        onBack={onBack}
      />

      <form
        className="spc-panel hand-detail-cards hand-inline-form"
        id="inline-combo-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        {!existing && (
          <CreateGuideBanner>
            {t("hand.form.comboGuide", "至少勾选 1 项 Skill 或 MCP；组合仅引用工具 ID，不会复制或改动原工具文件。")}
          </CreateGuideBanner>
        )}

        <ConfigSectionCard
          dirty={dirty}
          title={t("hand.form.comboSection", "组合信息与包含工具")}
          count={chosen.length}
          footHint={t("hand.form.footHint", "Esc 可快捷取消，未保存改动会弹出确认。")}
        >
          <div className="sp-form">
            <div className="sp-form-row">
              <Field
                label={t("hand.form.comboName", "组合名称")}
                htmlFor={`${idPrefix}-name`}
                fieldId={`${idPrefix}-name`}
                required
                error={comboNameError}
                reserveMessageSlot
              >
                <input
                  id={`${idPrefix}-name`}
                  className="sp-input"
                  name="name"
                  value={name}
                  aria-invalid={Boolean(comboNameError) || undefined}
                  placeholder="Frontend Toolkit"
                  onChange={(event) => pageDraft.patchDraft({ name: event.target.value })}
                />
              </Field>
              <Field label={t("hand.form.comboDesc", "说明（可选）")} htmlFor={`${idPrefix}-desc`}>
                <input
                  id={`${idPrefix}-desc`}
                  className="sp-input"
                  name="description"
                  value={description}
                  placeholder={t("hand.detail.propDesc", "组合说明")}
                  onChange={(event) => pageDraft.patchDraft({ description: event.target.value })}
                />
              </Field>
            </div>

            {!existing && (
              <UserTagEditor
                itemKey="combo-create-draft"
                label={t("hand.form.myTagsDraft", "我的标签（选填，随主保存写入）")}
                userTags={userTags}
                suggestions={allTags}
                onChange={(next) => pageDraft.patchDraft({ userTags: next })}
              />
            )}

            <div className="sp-field is-required" data-field-id={`${idPrefix}-tools-filter`}>
              <div className="hand-checklist-head">
                <span className="sp-field-label">{t("hand.form.comboPickTools", "选择包含的工具")}</span>
                <span className="sp-meta">{t("hand.form.comboSelected", "已选 {count} 项", { count: chosen.length })}</span>
              </div>
              <div className="hand-checklist-wrap">
                <input
                  id={`${idPrefix}-tools-filter`}
                  className="sp-input"
                  type="search"
                  value={filterText}
                  placeholder={t("hand.form.comboFilterPh", "筛选可选的 Skill 或 MCP…")}
                  autoComplete="off"
                  onChange={(event) => setFilterText(event.target.value)}
                />
                <div className="hand-checklist">
                  {matchSkills.length > 0 && (
                    <>
                      <div className="hand-check-group-label">{`Skill (${matchSkills.length})`}</div>
                      {matchSkills.map((s) => {
                        const key = `tool-manager.skills|${s.id}`;
                        return (
                          <label className="hand-check-item" key={key}>
                            <input
                              type="checkbox"
                              value={key}
                              checked={chosenSet.has(key)}
                              onChange={(event) => toggleItem(key, event.target.checked)}
                            />
                            <span className="hand-check-title">{s.title}</span>
                            <span className="hand-check-meta">{fieldOf(s, "targetId") || s.id}</span>
                          </label>
                        );
                      })}
                    </>
                  )}
                  {matchMcps.length > 0 && (
                    <>
                      <div className="hand-check-group-label">{`MCP (${matchMcps.length})`}</div>
                      {matchMcps.map((m) => {
                        const key = `tool-manager.mcp|${m.id}`;
                        return (
                          <label className="hand-check-item" key={key}>
                            <input
                              type="checkbox"
                              value={key}
                              checked={chosenSet.has(key)}
                              onChange={(event) => toggleItem(key, event.target.checked)}
                            />
                            <span className="hand-check-title">{m.title}</span>
                            <span className="hand-check-meta">{fieldOf(m, "transport") || m.id}</span>
                          </label>
                        );
                      })}
                    </>
                  )}
                  {!q && !resourcesLoading && unavailable.length > 0 && (
                    <>
                      <div className="hand-check-group-label">
                        {t("hand.form.comboUnavailable", "未安装引用 ({count})", { count: unavailable.length })}
                      </div>
                      {unavailable.map((u) => {
                        const key = `${u.collection}|${u.id}`;
                        return (
                          <label className="hand-check-item" key={key}>
                            <input
                              type="checkbox"
                              value={key}
                              checked={chosenSet.has(key)}
                              onChange={(event) => toggleItem(key, event.target.checked)}
                            />
                            <span className="hand-check-title">{u.id}</span>
                            <span className="hand-check-meta">{t("hand.form.comboNotInstalled", "当前未安装")}</span>
                          </label>
                        );
                      })}
                    </>
                  )}
                  {resourcesLoading ? (
                    <p className="sp-meta" style={{ padding: 10, margin: 0 }} role="status" aria-busy="true">
                      {t("hand.combo.loadingTools", "正在读取工具库…")}
                    </p>
                  ) : (
                    !hasAny && (
                      <p className="sp-meta" style={{ padding: 10, margin: 0 }}>
                        {t("hand.form.comboEmptyTools", "暂无可选工具，请先导入 Skill 或登记 MCP。")}
                      </p>
                    )
                  )}
                </div>
              </div>
            </div>
          </div>
        </ConfigSectionCard>
      </form>

      <PageSaveBar
        mode={existing ? "edit" : "create"}
        dirty={dirty}
        saving={busy}
        canSave={!busy && !exiting}
        validationIssues={validationIssues}
        changeToken={pageDraft.changeToken}
        errorText={submitError}
        saveLabel={t("hand.action.saveCombo", "保存组合")}
        cancelLabel={t("hand.action.cancel", "取消")}
        onCancel={onCancel}
        onReset={existing ? () => pageDraft.reset() : undefined}
        onSave={() => void handleSubmit()}
      />
    </div>
  );
}
