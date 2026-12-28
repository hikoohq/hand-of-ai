export interface SkillContentConflictInfo {
  readonly id: string;
  readonly content: string;
  readonly contentRevision: string;
}

export interface SkillEditBaseState {
  readonly entityId: string;
  readonly revision: string;
  readonly content: string;
  /** Earlier revisions already superseded locally (adopt/save) so stale detail props cannot pull editBase backwards. */
  readonly supersededRevisions?: readonly string[];
}

export function createSkillEditBase(entityId: string, revision: string, content: string): SkillEditBaseState {
  return { entityId, revision, content };
}

function collectSupersededRevisions(
  prev: SkillEditBaseState,
  currentDataRevision: string,
  nextRevision: string,
): readonly string[] | undefined {
  const set = new Set<string>(prev.supersededRevisions ?? []);
  if (prev.revision && prev.revision !== nextRevision) set.add(prev.revision);
  if (currentDataRevision && currentDataRevision !== nextRevision) set.add(currentDataRevision);
  set.delete(nextRevision);
  return set.size > 0 ? [...set] : undefined;
}

export function adoptSkillConflictDiskContent(
  prev: SkillEditBaseState,
  conflict: SkillContentConflictInfo,
  currentDataRevision: string,
): SkillEditBaseState {
  const supersededRevisions = collectSupersededRevisions(prev, currentDataRevision, conflict.contentRevision);
  return {
    entityId: prev.entityId,
    revision: conflict.contentRevision,
    content: conflict.content,
    ...(supersededRevisions ? { supersededRevisions } : {}),
  };
}

export function commitSkillSavedRevision(
  prev: SkillEditBaseState,
  savedRevision: string,
  savedContent: string,
  currentDataRevision: string,
): SkillEditBaseState {
  const supersededRevisions = collectSupersededRevisions(prev, currentDataRevision, savedRevision);
  return {
    entityId: prev.entityId,
    revision: savedRevision,
    content: savedContent,
    ...(supersededRevisions ? { supersededRevisions } : {}),
  };
}

/** Prevents stale detail props from overwriting an already adopted or saved SKILL.md revision. */
export function resolveEffectiveSkillServerContent(
  editBase: SkillEditBaseState,
  data: { readonly id: string; readonly content: string; readonly contentRevision?: string },
): string {
  const incomingRev = data.contentRevision ?? "";
  if (
    editBase.entityId === data.id &&
    incomingRev &&
    editBase.supersededRevisions?.includes(incomingRev)
  ) {
    return editBase.content;
  }
  return data.content;
}

/**
 * Advances editBase ONLY when no conflict is active, the incoming server revision is not a stale
 * superseded revision, and the draft actually matches the incoming server content.
 * Reverting a dirty draft back to old content (A -> X -> A while disk is B) never advances editBase.
 */
export function syncSkillEditBaseOnServerData(
  editBase: SkillEditBaseState,
  input: {
    readonly entityId: string;
    readonly dataRevision: string;
    readonly dataContent: string;
    readonly draftContent: string;
    readonly hasConflict: boolean;
  },
): SkillEditBaseState {
  if (editBase.entityId !== input.entityId || input.hasConflict || !input.dataRevision) {
    return editBase;
  }
  if (editBase.supersededRevisions?.includes(input.dataRevision)) {
    return editBase;
  }
  if (input.dataRevision === editBase.revision) {
    return editBase.supersededRevisions
      ? { entityId: editBase.entityId, revision: editBase.revision, content: editBase.content }
      : editBase;
  }
  if (input.draftContent === input.dataContent) {
    return { entityId: input.entityId, revision: input.dataRevision, content: input.dataContent };
  }
  return editBase.supersededRevisions
    ? { entityId: editBase.entityId, revision: editBase.revision, content: editBase.content }
    : editBase;
}

export interface SkillDiffLine {
  readonly kind: "same" | "disk" | "draft";
  readonly text: string;
}

export interface SkillDiffSummary {
  readonly lines: readonly SkillDiffLine[];
  readonly diskOnlyCount: number;
  readonly draftOnlyCount: number;
  readonly equal: boolean;
}

export function parseSkillContentConflict(err: unknown): SkillContentConflictInfo | null {
  let cur: unknown = err;
  for (let depth = 0; depth <= 2 && cur && typeof cur === "object"; depth += 1) {
    const rec = cur as {
      details?: Record<string, unknown>;
      data?: { details?: Record<string, unknown> };
      cause?: unknown;
    };
    const details = rec.details ?? rec.data?.details;
    if (
      details &&
      details.code === "SKILL_CONTENT_CONFLICT" &&
      typeof details.id === "string" &&
      typeof details.content === "string" &&
      typeof details.contentRevision === "string" &&
      details.contentRevision.trim().length > 0
    ) {
      return {
        id: details.id,
        content: details.content,
        contentRevision: details.contentRevision,
      };
    }
    cur = rec.cause;
  }
  return null;
}

function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n");
  return normalized.length === 0 ? [] : normalized.split("\n");
}

/**
 * Computes a clean unified line diff between the latest on-disk SKILL.md (`diskContent`)
 * and the user's current draft (`draftContent`). Trims shared prefix/suffix before running
 * bounded LCS so large markdown files stay fast and responsive.
 */
export function computeSkillContentDiff(diskContent: string, draftContent: string): SkillDiffSummary {
  const a = splitLines(diskContent);
  const b = splitLines(draftContent);

  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix += 1;

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const lines: SkillDiffLine[] = [];

  for (let i = 0; i < prefix; i += 1) {
    lines.push({ kind: "same", text: a[i]! });
  }

  let diskOnlyCount = 0;
  let draftOnlyCount = 0;

  if (midA.length === 0 && midB.length === 0) {
    // Identical content
  } else if (midA.length * midB.length > 90_000) {
    for (const line of midA) {
      lines.push({ kind: "disk", text: line });
      diskOnlyCount += 1;
    }
    for (const line of midB) {
      lines.push({ kind: "draft", text: line });
      draftOnlyCount += 1;
    }
  } else {
    const m = midA.length;
    const n = midB.length;
    const cols = n + 1;
    const dp = new Uint32Array((m + 1) * cols);
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        dp[i * cols + j] =
          midA[i] === midB[j]
            ? dp[(i + 1) * cols + (j + 1)]! + 1
            : Math.max(dp[(i + 1) * cols + j]!, dp[i * cols + (j + 1)]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        lines.push({ kind: "same", text: midA[i]! });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * cols + j]! >= dp[i * cols + (j + 1)]!) {
        lines.push({ kind: "disk", text: midA[i]! });
        diskOnlyCount += 1;
        i += 1;
      } else {
        lines.push({ kind: "draft", text: midB[j]! });
        draftOnlyCount += 1;
        j += 1;
      }
    }
    while (i < m) {
      lines.push({ kind: "disk", text: midA[i]! });
      diskOnlyCount += 1;
      i += 1;
    }
    while (j < n) {
      lines.push({ kind: "draft", text: midB[j]! });
      draftOnlyCount += 1;
      j += 1;
    }
  }

  for (let k = a.length - suffix; k < a.length; k += 1) {
    lines.push({ kind: "same", text: a[k]! });
  }

  return {
    lines,
    diskOnlyCount,
    draftOnlyCount,
    equal: diskOnlyCount === 0 && draftOnlyCount === 0,
  };
}
