import {
  credentialKeys,
  type CombinationRecord,
  type McpBindingRow,
} from "./hand-types.js";

export interface ResourceIdentityDisplay {
  resourceId: string;
  targetId: string;
  differs: boolean;
}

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

const VALID_ID_RE = /^[a-z0-9](?:[a-z0-9._-]{0,61}[a-z0-9])?$/;

export function resolveResourceIdentity(resource: { id: string; targetId: string }): ResourceIdentityDisplay {
  const resourceId = resource.id.trim();
  const targetId = resource.targetId.trim() || resourceId;
  return { resourceId, targetId, differs: resourceId !== targetId };
}

export function deriveCandidateResourceId(explicitTargetId: string, fallbackName: string): string | null {
  const explicit = explicitTargetId.trim();
  if (explicit) return explicit;
  const slug = fallbackName
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 63);
  return slug && VALID_ID_RE.test(slug) ? slug : null;
}

export function basenameOfInputPath(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/[\\/]+$/, "");
  if (!cleaned) return "";
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] ?? "";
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

export function findDanglingCombinationCollisions(
  kind: "skill" | "mcp",
  candidateId: string | null | undefined,
  combinations: readonly CombinationRecord[] | undefined,
  existingIds?: ReadonlySet<string>,
): DanglingCombinationCollision[] {
  const id = candidateId?.trim();
  if (!id || !combinations?.length) return [];
  if (existingIds?.has(id)) return [];
  return findParentCombinations(kind, id, combinations).map((combo) => ({
    id: combo.id,
    name: combo.name,
  }));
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
  combinations: readonly CombinationRecord[] | undefined,
  kind: "skill" | "mcp",
): string {
  const normalized = baseId.trim().replace(/-+$/, "") || kind;
  const occupied = new Set<string>(existingIds ? Array.from(existingIds) : []);
  const collection = collectionForLeafKind(kind);
  for (const combo of combinations ?? []) {
    for (const item of combo.items) {
      if (item.collection === collection) occupied.add(item.id);
    }
  }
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
  const rawKeysText = scopeKind === "env" ? draft.envText : draft.headersText;
  let parsedKeys: string[];
  try {
    parsedKeys = credentialKeys(rawKeysText);
  } catch {
    return existingRows;
  }
  const existingByKey = new Map(
    existingRows.filter((r) => r.scopeKind === scopeKind).map((r) => [r.key, r]),
  );
  const publicRows = existingRows.filter((r) => r.scopeKind === scopeKind && r.secret === false);
  const secretRows: ScopedMcpBindingRow[] = parsedKeys.map((key) => {
    const matched = existingByKey.get(key);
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
  const clearSet = new Set(clearSecretKeys);
  return bindings.filter(
    (r) =>
      r.secret !== false &&
      (clearSet.has(r.key) || (!r.configured && !secretDrafts[r.key]?.trim())),
  ).length;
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
  const trimmedName = snap.name.trim();
  const trimmedTarget = snap.targetId.trim();
  const payload: Record<string, unknown> = {
    id: entityId,
    name: trimmedName,
    ...(trimmedTarget ? { targetId: trimmedTarget } : {}),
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
  const declaredSet = new Set(declaredKeys);
  const secretValues: Record<string, string> = {};
  for (const [key, value] of Object.entries(snap.secretDrafts)) {
    if (declaredSet.has(key) && value.trim()) secretValues[key] = value;
  }
  const clearSecretKeys = snap.clearSecretKeys.filter(
    (key) => declaredSet.has(key) && !Object.hasOwn(secretValues, key),
  );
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
): McpPageDraft {
  const submittedClearSet = new Set(snap.clearSecretKeys);
  const nextSecretDrafts: Record<string, string> = {};
  for (const [k, v] of Object.entries(prev.secretDrafts)) {
    if (snap.secretDrafts[k] !== v) nextSecretDrafts[k] = v;
  }
  const nextClearSecretKeys = prev.clearSecretKeys.filter((k) => !submittedClearSet.has(k));
  const nextEnvText = !sentEnv && prev.envText === snap.envText ? base.envText : prev.envText;
  const nextHeadersText = !sentHeaders && prev.headersText === snap.headersText ? base.headersText : prev.headersText;
  if (
    nextEnvText === prev.envText &&
    nextHeadersText === prev.headersText &&
    sameStringRecord(nextSecretDrafts, prev.secretDrafts) &&
    sameSortedStrings(nextClearSecretKeys, prev.clearSecretKeys)
  ) {
    return prev;
  }
  return {
    ...prev,
    envText: nextEnvText,
    headersText: nextHeadersText,
    secretDrafts: nextSecretDrafts,
    clearSecretKeys: nextClearSecretKeys,
  };
}

export function buildSkillFormPayload(params: {
  existingId?: string;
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
  if (params.existingId) {
    return {
      id: params.existingId,
      create: false,
      source: "content",
      ...(trimmedName ? { name: trimmedName } : {}),
      ...(trimmedTarget ? { targetId: trimmedTarget } : {}),
      content: params.content,
    };
  }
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
  existingId?: string;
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
    ...(params.existingId ? { id: params.existingId } : {}),
    name: trimmedName,
    ...(trimmedTarget ? { targetId: trimmedTarget } : {}),
    ...(!params.existingId && params.userTags.length > 0 ? { userTags: [...params.userTags] } : {}),
    transport: params.transport,
    ...(params.confirmedCombinationIds && params.confirmedCombinationIds.length > 0
      ? { confirmedCombinationIds: [...params.confirmedCombinationIds] }
      : {}),
  };
  let declaredKeys: string[];
  if (params.transport === "stdio") {
    payload.command = params.command.trim();
    payload.args = params.argsText.split(/\r?\n/).filter((line) => line.length > 0);
    const trimmedCwd = params.cwd.trim();
    if (trimmedCwd) payload.cwd = trimmedCwd;
    declaredKeys = credentialKeys(params.envText);
    payload.env = declaredKeys;
  } else {
    payload.url = params.url.trim();
    declaredKeys = credentialKeys(params.headersText);
    payload.headers = declaredKeys;
  }
  const secretValues: Record<string, string> = {};
  for (const key of declaredKeys) {
    const value = params.secretDrafts[key];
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
  existing: boolean;
  sourceMode: "directory" | "content";
  dirPath: string;
  name: string;
  content: string;
  idCheck: { valid: boolean; message?: string };
  labels: { dir: string; name: string; targetId: string; content: string };
  messages: { dirRequired: string; nameRequired: string; contentRequired: string };
}): ValidationIssueItem[] {
  const list: ValidationIssueItem[] = [];
  if (!params.existing && params.sourceMode === "directory" && !params.dirPath.trim()) {
    list.push({ fieldId: `${params.idPrefix}-path`, label: params.labels.dir, message: params.messages.dirRequired });
  }
  if ((params.existing || params.sourceMode === "content") && !params.name.trim()) {
    list.push({ fieldId: `${params.idPrefix}-name`, label: params.labels.name, message: params.messages.nameRequired });
  }
  if (!params.idCheck.valid && params.idCheck.message) {
    list.push({ fieldId: `${params.idPrefix}-target`, label: params.labels.targetId, message: params.idCheck.message });
  }
  if ((params.existing || params.sourceMode === "content") && !params.content.trim()) {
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
  existing?: Pick<CombinationRecord, "id" | "revision" | "items">;
  name: string;
  description: string;
  userTags: readonly string[];
  chosen: readonly string[];
}): { payload: Record<string, unknown>; itemCount: number } {
  const existingVersions = new Map(
    (params.existing?.items ?? [])
      .filter((item) => item.version)
      .map((item) => [`${item.collection}|${item.id}`, item.version!]),
  );
  const items = params.chosen.map((raw) => {
    const [collection, id] = raw.split("|");
    const version = existingVersions.get(raw);
    return version ? { collection, id, version } : { collection, id };
  });
  const trimmedDesc = params.description.trim();
  return {
    itemCount: items.length,
    payload: {
      ...(params.existing ? { id: params.existing.id, expectedRevision: params.existing.revision } : {}),
      name: params.name.trim(),
      ...(trimmedDesc ? { description: trimmedDesc } : {}),
      ...(!params.existing && params.userTags.length > 0 ? { userTags: [...params.userTags] } : {}),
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


