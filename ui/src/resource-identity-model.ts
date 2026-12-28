import {
  credentialKeys,
  type CombinationRecord,
  type McpBindingRow,
} from "./hand-types.js";

export interface DanglingCombinationCollision {
  id: string;
  name: string;
}

export interface DanglingCollisionErrorInfo {
  id?: string;
  combinations: DanglingCombinationCollision[];
}

export interface SkillPageDraft {
  name: string;
  targetId: string;
  content: string;
  userTags: string[];
}

export interface McpPageDraft {
  name: string;
  targetId: string;
  transport: "stdio" | "http" | "sse";
  command: string;
  cwd: string;
  argsText: string;
  envText: string;
  url: string;
  headersText: string;
  userTags: string[];
  secretDrafts: Record<string, string>;
  clearSecretKeys: string[];
}

export interface ScopedMcpBindingRow extends McpBindingRow {
  scopeKind: "env" | "header";
}

export interface ValidationIssueItem {
  fieldId: string;
  label: string;
  message: string;
}

export function collectionForLeafKind(kind: "skill" | "mcp"): "tool-manager.skills" | "tool-manager.mcp" {
  return kind === "skill" ? "tool-manager.skills" : "tool-manager.mcp";
}

export function findParentCombinations(
  kind: "skill" | "mcp",
  resourceId: string,
  combinations: readonly CombinationRecord[],
): CombinationRecord[] {
  const collection = collectionForLeafKind(kind);
  return combinations.filter((combo) =>
    combo.items.some((item) => item.collection === collection && item.id === resourceId),
  );
}

export function readDanglingCombinationsFromError(err: unknown): DanglingCollisionErrorInfo | null {
  if (!err || typeof err !== "object") return null;
  const record = err as { details?: Record<string, unknown>; data?: { details?: Record<string, unknown> } };
  const details = record.details ?? record.data?.details;
  if (!details || details.code !== "TOOL_DANGLING_COMBINATIONS") return null;
  const rawList = Array.isArray(details.combinations) ? details.combinations : [];
  const combinations: DanglingCombinationCollision[] = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as { id?: unknown; name?: unknown };
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) continue;
    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim() : id;
    combinations.push({ id, name });
  }
  if (combinations.length === 0) return null;
  const id = typeof details.id === "string" && details.id.trim() ? details.id.trim() : undefined;
  return { ...(id ? { id } : {}), combinations };
}

export function suggestNonCollidingResourceId(
  baseId: string,
  existingIds: ReadonlySet<string> | undefined,
  kind: "skill" | "mcp",
): string {
  const normalized = baseId.trim().replace(/-+$/, "") || kind;
  const occupied = new Set<string>(existingIds ? Array.from(existingIds) : []);
  occupied.add(normalized);
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const tail = `-${suffix}`;
    const stem = normalized.slice(0, Math.max(1, 63 - tail.length)).replace(/[._-]+$/, "") || kind;
    const candidate = `${stem}${tail}`;
    if (!occupied.has(candidate)) return candidate;
  }
  return `${normalized.slice(0, 54)}-new`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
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

export function validateUserTagsReason(tags: readonly string[]): "over_limit" | "too_long" | null {
  if (tags.length > 32) return "over_limit";
  if (tags.some((tag) => tag.length > 40)) return "too_long";
  return null;
}

export function sameSkillBasic(a: SkillPageDraft, b: SkillPageDraft): boolean {
  return a.name === b.name && a.targetId === b.targetId && a.content === b.content;
}

export function sameMcpConn(a: McpPageDraft, b: McpPageDraft): boolean {
  return (
    a.name === b.name &&
    a.targetId === b.targetId &&
    a.transport === b.transport &&
    a.command === b.command &&
    a.cwd === b.cwd &&
    a.argsText === b.argsText &&
    a.envText === b.envText &&
    a.url === b.url &&
    a.headersText === b.headersText
  );
}

export function sameStringRecord(a: Record<string, string>, b: Record<string, string>): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => b[key] === a[key]);
}

export function sameSortedStrings(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((value, idx) => value === sortedB[idx]);
}

export function sameMcpSecrets(a: McpPageDraft, b: McpPageDraft): boolean {
  return sameStringRecord(a.secretDrafts, b.secretDrafts) && sameSortedStrings(a.clearSecretKeys, b.clearSecretKeys);
}

export function findDraftSecretValue(
  secretDrafts: Readonly<Record<string, string>>,
  key: string,
  caseInsensitive = false,
): string | undefined {
  if (Object.hasOwn(secretDrafts, key)) return secretDrafts[key];
  if (!caseInsensitive) return undefined;
  const lower = key.toLowerCase();
  for (const [entryKey, value] of Object.entries(secretDrafts)) {
    if (entryKey.toLowerCase() === lower) return value;
  }
  return undefined;
}

export function hasDraftClearKey(
  clearSecretKeys: readonly string[],
  key: string,
  caseInsensitive = false,
): boolean {
  if (!caseInsensitive) return clearSecretKeys.includes(key);
  const lower = key.toLowerCase();
  return clearSecretKeys.some((entryKey) => entryKey.toLowerCase() === lower);
}

export function buildMcpDraftBindings(
  env: readonly McpBindingRow[],
  headers: readonly McpBindingRow[],
  draft: Pick<McpPageDraft, "transport" | "envText" | "headersText">,
  readOnly: boolean,
): ScopedMcpBindingRow[] {
  const existingRows: ScopedMcpBindingRow[] = [
    ...env.map((r) => ({ ...r, scopeKind: "env" as const })),
    ...headers.map((r) => ({ ...r, scopeKind: "header" as const })),
  ];
  if (readOnly) return existingRows;
  const scopeKind: "env" | "header" = draft.transport === "stdio" ? "env" : "header";
  const caseInsensitive = scopeKind === "header";
  const normalizeKey = (key: string) => (caseInsensitive ? key.toLowerCase() : key);
  const rawKeysText = scopeKind === "env" ? draft.envText : draft.headersText;
  let parsedKeys: string[];
  try {
    parsedKeys = credentialKeys(rawKeysText, { caseInsensitive });
  } catch {
    return existingRows;
  }
  const existingByKey = new Map<string, ScopedMcpBindingRow>();
  for (const row of existingRows) {
    if (row.scopeKind !== scopeKind) continue;
    const norm = normalizeKey(row.key);
    const prev = existingByKey.get(norm);
    if (!prev || (prev.secret === false && row.secret !== false)) {
      existingByKey.set(norm, row);
    }
  }
  const declaredNormSet = new Set(parsedKeys.map(normalizeKey));
  const publicRows = existingRows.filter(
    (r) => r.scopeKind === scopeKind && r.secret === false && !declaredNormSet.has(normalizeKey(r.key)),
  );
  const secretRows: ScopedMcpBindingRow[] = parsedKeys.map((key) => {
    const matched = existingByKey.get(normalizeKey(key));
    if (matched && matched.secret !== false) return matched;
    return { key, scopeKind, secret: true, configured: false, hint: "" };
  });
  return [...publicRows, ...secretRows];
}

export function countMissingMcpSecrets(
  bindings: readonly ScopedMcpBindingRow[],
  secretDrafts: Record<string, string>,
  clearSecretKeys: readonly string[],
): number {
  return bindings.filter((r) => {
    if (r.secret === false) return false;
    const caseInsensitive = r.scopeKind === "header";
    const markedClear = hasDraftClearKey(clearSecretKeys, r.key, caseInsensitive);
    const draftValue = findDraftSecretValue(secretDrafts, r.key, caseInsensitive);
    return markedClear || (!r.configured && !draftValue?.trim());
  }).length;
}

export function resolveEditedTargetId(draftTargetId: string, entityId: string): string {
  return draftTargetId.trim() || entityId;
}

export function resolveSavedTargetId(serverTargetId: unknown, fallbackTargetId: string): string {
  return typeof serverTargetId === "string" && serverTargetId.trim()
    ? serverTargetId.trim()
    : fallbackTargetId;
}

export function buildSkillUpdatePayload(params: {
  entityId: string;
  snap: SkillPageDraft;
  includeUserTags?: boolean;
}): Record<string, unknown> {
  const trimmedName = params.snap.name.trim();
  return {
    id: params.entityId,
    create: false,
    source: "content",
    ...(trimmedName ? { name: trimmedName } : {}),
    targetId: resolveEditedTargetId(params.snap.targetId, params.entityId),
    content: params.snap.content,
    ...(params.includeUserTags !== false ? { userTags: [...params.snap.userTags] } : {}),
  };
}

export function buildMcpUpdatePayload(params: {
  entityId: string;
  snap: McpPageDraft;
  base: McpPageDraft;
  savedArgs?: readonly string[];
  declaredKeys: readonly string[];
}): { payload: Record<string, unknown>; sentEnv: boolean; sentHeaders: boolean } {
  const { entityId, snap, base, savedArgs, declaredKeys } = params;
  const transportChanged = snap.transport !== base.transport;
  const caseInsensitive = snap.transport !== "stdio";
  const trimmedName = snap.name.trim();
  const payload: Record<string, unknown> = {
    id: entityId,
    name: trimmedName,
    targetId: resolveEditedTargetId(snap.targetId, entityId),
    transport: snap.transport,
    userTags: [...snap.userTags],
  };
  let sentEnv = false;
  let sentHeaders = false;
  if (snap.transport === "stdio") {
    payload.command = snap.command.trim();
    payload.args =
      !transportChanged && snap.argsText === base.argsText
        ? [...(savedArgs ?? [])]
        : snap.argsText.split(/\r?\n/).filter((line) => line.length > 0);
    const trimmedCwd = snap.cwd.trim();
    if (trimmedCwd) payload.cwd = trimmedCwd;
    if (transportChanged || JSON.stringify(declaredKeys) !== JSON.stringify(credentialKeys(base.envText))) {
      payload.env = [...declaredKeys];
      sentEnv = true;
    }
  } else {
    payload.url = snap.url.trim();
    if (transportChanged || JSON.stringify(declaredKeys) !== JSON.stringify(credentialKeys(base.headersText))) {
      payload.headers = [...declaredKeys];
      sentHeaders = true;
    }
  }
  const declaredLookup = new Map<string, string>();
  for (const key of declaredKeys) {
    declaredLookup.set(caseInsensitive ? key.toLowerCase() : key, key);
  }
  const secretValues: Record<string, string> = {};
  for (const [key, value] of Object.entries(snap.secretDrafts)) {
    const targetKey = declaredLookup.get(caseInsensitive ? key.toLowerCase() : key);
    if (targetKey && value.trim()) secretValues[targetKey] = value;
  }
  const clearSet = new Set<string>();
  const clearSecretKeys: string[] = [];
  for (const key of snap.clearSecretKeys) {
    const targetKey = declaredLookup.get(caseInsensitive ? key.toLowerCase() : key);
    if (targetKey && !Object.hasOwn(secretValues, targetKey) && !clearSet.has(targetKey)) {
      clearSet.add(targetKey);
      clearSecretKeys.push(targetKey);
    }
  }
  if (Object.keys(secretValues).length > 0) payload.secretValues = secretValues;
  if (clearSecretKeys.length > 0) payload.clearSecretKeys = clearSecretKeys;
  return { payload, sentEnv, sentHeaders };
}

export function reconcileMcpDraftAfterSave(
  prev: McpPageDraft,
  snap: McpPageDraft,
  base: McpPageDraft,
  sentEnv: boolean,
  sentHeaders: boolean,
  savedTargetId?: string,
): McpPageDraft {
  const submittedClearSet = new Set(snap.clearSecretKeys);
  const nextSecretDrafts: Record<string, string> = {};
  for (const [k, v] of Object.entries(prev.secretDrafts)) {
    if (snap.secretDrafts[k] !== v) nextSecretDrafts[k] = v;
  }
  const nextClearSecretKeys = prev.clearSecretKeys.filter((k) => !submittedClearSet.has(k));
  const nextEnvText = !sentEnv && prev.envText === snap.envText ? base.envText : prev.envText;
  const nextHeadersText = !sentHeaders && prev.headersText === snap.headersText ? base.headersText : prev.headersText;
  const nextTargetId =
    savedTargetId !== undefined && prev.targetId === snap.targetId ? savedTargetId : prev.targetId;
  if (
    nextTargetId === prev.targetId &&
    nextEnvText === prev.envText &&
    nextHeadersText === prev.headersText &&
    sameStringRecord(nextSecretDrafts, prev.secretDrafts) &&
    sameSortedStrings(nextClearSecretKeys, prev.clearSecretKeys)
  ) {
    return prev;
  }
  return {
    ...prev,
    targetId: nextTargetId,
    envText: nextEnvText,
    headersText: nextHeadersText,
    secretDrafts: nextSecretDrafts,
    clearSecretKeys: nextClearSecretKeys,
  };
}

export function buildSkillFormPayload(params: {
  sourceMode: "directory" | "content";
  dirPath: string;
  name: string;
  targetId: string;
  userTags: readonly string[];
  content: string;
  confirmedCombinationIds?: readonly string[];
}): Record<string, unknown> {
  const trimmedName = params.name.trim();
  const trimmedTarget = params.targetId.trim();
  const confirmField =
    params.confirmedCombinationIds && params.confirmedCombinationIds.length > 0
      ? { confirmedCombinationIds: [...params.confirmedCombinationIds] }
      : {};
  if (params.sourceMode === "directory") {
    return {
      create: true,
      source: "directory",
      path: params.dirPath.trim(),
      ...(trimmedName ? { name: trimmedName } : {}),
      ...(trimmedTarget ? { targetId: trimmedTarget } : {}),
      ...(params.userTags.length > 0 ? { userTags: [...params.userTags] } : {}),
      ...confirmField,
    };
  }
  return {
    create: true,
    source: "content",
    name: trimmedName,
    ...(trimmedTarget ? { targetId: trimmedTarget } : {}),
    ...(params.userTags.length > 0 ? { userTags: [...params.userTags] } : {}),
    content: params.content,
    ...confirmField,
  };
}

export function buildMcpFormPayload(params: {
  name: string;
  targetId: string;
  userTags: readonly string[];
  transport: "stdio" | "http" | "sse";
  command: string;
  cwd: string;
  argsText: string;
  envText: string;
  url: string;
  headersText: string;
  secretDrafts: Record<string, string>;
  confirmedCombinationIds?: readonly string[];
}): Record<string, unknown> {
  const trimmedName = params.name.trim();
  const trimmedTarget = params.targetId.trim();
  const payload: Record<string, unknown> = {
    name: trimmedName,
    ...(trimmedTarget ? { targetId: trimmedTarget } : {}),
    ...(params.userTags.length > 0 ? { userTags: [...params.userTags] } : {}),
    transport: params.transport,
    ...(params.confirmedCombinationIds && params.confirmedCombinationIds.length > 0
      ? { confirmedCombinationIds: [...params.confirmedCombinationIds] }
      : {}),
  };
  let declaredKeys: string[];
  const caseInsensitive = params.transport !== "stdio";
  if (params.transport === "stdio") {
    payload.command = params.command.trim();
    payload.args = params.argsText.split(/\r?\n/).filter((line) => line.length > 0);
    const trimmedCwd = params.cwd.trim();
    if (trimmedCwd) payload.cwd = trimmedCwd;
    declaredKeys = credentialKeys(params.envText);
    payload.env = declaredKeys;
  } else {
    payload.url = params.url.trim();
    declaredKeys = credentialKeys(params.headersText, { caseInsensitive: true });
    payload.headers = declaredKeys;
  }
  const secretValues: Record<string, string> = {};
  for (const key of declaredKeys) {
    const value = findDraftSecretValue(params.secretDrafts, key, caseInsensitive);
    if (value?.trim()) secretValues[key] = value;
  }
  if (Object.keys(secretValues).length > 0) payload.secretValues = secretValues;
  return payload;
}

export interface ConsumerMountNavTarget {
  targetType?: string;
  identityId?: string;
  groupId?: string;
  memberId?: string;
  secretaryId?: string;
}

export function buildConsumerNavigatePayload(
  target: ConsumerMountNavTarget | null | undefined,
): Record<string, unknown> {
  if (target?.targetType === "secretary" || Boolean(target?.secretaryId)) {
    return {
      pageId: "written-secretary",
      section: "secretary",
      ...(target?.secretaryId ? { secretaryId: target.secretaryId } : {}),
    };
  }
  if (target?.targetType === "group-member" || Boolean(target?.groupId)) {
    return {
      pageId: "written-groups",
      tab: "members",
      ...(target?.groupId ? { workspaceId: target.groupId } : {}),
      ...(target?.memberId ? { itemId: target.memberId } : {}),
    };
  }
  return {
    pageId: "plugin-hikoo-path-of-ai",
    ...(target?.identityId ? { itemId: target.identityId, tab: "tools" } : {}),
  };
}

export function buildSkillFormValidationIssues(params: {
  idPrefix: string;
  sourceMode: "directory" | "content";
  dirPath: string;
  name: string;
  content: string;
  idCheck: { valid: boolean; message?: string };
  labels: { dir: string; name: string; targetId: string; content: string };
  messages: { dirRequired: string; nameRequired: string; contentRequired: string };
}): ValidationIssueItem[] {
  const list: ValidationIssueItem[] = [];
  if (params.sourceMode === "directory" && !params.dirPath.trim()) {
    list.push({ fieldId: `${params.idPrefix}-path`, label: params.labels.dir, message: params.messages.dirRequired });
  }
  if (params.sourceMode === "content" && !params.name.trim()) {
    list.push({ fieldId: `${params.idPrefix}-name`, label: params.labels.name, message: params.messages.nameRequired });
  }
  if (!params.idCheck.valid && params.idCheck.message) {
    list.push({ fieldId: `${params.idPrefix}-target`, label: params.labels.targetId, message: params.idCheck.message });
  }
  if (params.sourceMode === "content" && !params.content.trim()) {
    list.push({ fieldId: `${params.idPrefix}-content`, label: params.labels.content, message: params.messages.contentRequired });
  }
  return list;
}

export function buildMcpFormValidationIssues(params: {
  idPrefix: string;
  name: string;
  transport: "stdio" | "http" | "sse";
  command: string;
  idCheck: { valid: boolean; message?: string };
  urlError?: string;
  credKeyError?: string;
  labels: { name: string; targetId: string; command: string; url: string; envKeys: string; headerKeys: string };
  messages: { nameRequired: string; commandRequired: string };
}): ValidationIssueItem[] {
  const list: ValidationIssueItem[] = [];
  if (!params.name.trim()) {
    list.push({ fieldId: `${params.idPrefix}-name`, label: params.labels.name, message: params.messages.nameRequired });
  }
  if (!params.idCheck.valid && params.idCheck.message) {
    list.push({ fieldId: `${params.idPrefix}-target`, label: params.labels.targetId, message: params.idCheck.message });
  }
  if (params.transport === "stdio" && !params.command.trim()) {
    list.push({ fieldId: `${params.idPrefix}-cmd`, label: params.labels.command, message: params.messages.commandRequired });
  }
  if (params.transport !== "stdio" && params.urlError) {
    list.push({ fieldId: `${params.idPrefix}-url`, label: params.labels.url, message: params.urlError });
  }
  if (params.credKeyError) {
    list.push({
      fieldId: params.transport === "stdio" ? `${params.idPrefix}-env` : `${params.idPrefix}-headers`,
      label: params.transport === "stdio" ? params.labels.envKeys : params.labels.headerKeys,
      message: params.credKeyError,
    });
  }
  return list;
}

export function buildComboFormPayload(params: {
  name: string;
  description: string;
  userTags: readonly string[];
  chosen: readonly string[];
}): { payload: Record<string, unknown>; itemCount: number } {
  const items = params.chosen.map((raw) => {
    const [collection, id] = raw.split("|");
    return { collection, id };
  });
  const trimmedDesc = params.description.trim();
  return {
    itemCount: items.length,
    payload: {
      name: params.name.trim(),
      ...(trimmedDesc ? { description: trimmedDesc } : {}),
      ...(params.userTags.length > 0 ? { userTags: [...params.userTags] } : {}),
      items,
    },
  };
}

export function mergeSkillInspectDraft(
  cur: { name: string; targetId: string },
  prevAuto: { name: string; targetId: string },
  info: { name: string; targetId: string },
): {
  patch: Partial<{ name: string; targetId: string }>;
  nextAutoFilled: { name: string; targetId: string };
  filledTarget: boolean;
  keptManual: boolean;
} {
  const canFillName = !cur.name.trim() || (prevAuto.name !== "" && cur.name === prevAuto.name);
  const canFillTarget = !cur.targetId.trim() || (prevAuto.targetId !== "" && cur.targetId === prevAuto.targetId);
  const nextName = canFillName ? info.name : cur.name;
  const nextTarget = canFillTarget ? info.targetId : cur.targetId;
  const patch: Partial<{ name: string; targetId: string }> = {};
  if (nextName !== cur.name) patch.name = nextName;
  if (nextTarget !== cur.targetId) patch.targetId = nextTarget;
  return {
    patch,
    nextAutoFilled: {
      name: canFillName ? info.name : prevAuto.name,
      targetId: canFillTarget ? info.targetId : prevAuto.targetId,
    },
    filledTarget: canFillTarget,
    keptManual:
      (!canFillName && cur.name.trim() !== info.name) ||
      (!canFillTarget && cur.targetId.trim() !== info.targetId),
  };
}


