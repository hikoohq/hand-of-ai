/**
 * Pure validation and command-parsing helpers for hand-of-ai UI.
 * Kept DOM-free so unit tests can exercise all branches directly under Node.
 */

export type McpUrlValidationError =
  | "empty"
  | "whitespace"
  | "invalid_protocol"
  | "embedded_credentials"
  | "invalid_url";

/** Detect whether a stdio executable field likely contains embedded CLI arguments (#49). */
export function hasCommandWhitespace(command: string): boolean {
  const trimmed = command.trim();
  return trimmed.length > 0 && /\s/.test(trimmed);
}

/**
 * Split a simple whitespace-separated command line (e.g. `npx -y @org/mcp-server`) into
 * `{ command, argsText }`, prepending extracted arguments ahead of any existing args (#49).
 * Returns `null` when the input contains quotes (`'`, `"`) or backslashes (`\`) so ambiguous
 * or Windows-path commands are never lossily rewritten; the UI asks the user to fill Arguments manually.
 */
export function splitStdioCommandLine(
  command: string,
  existingArgsText = "",
): { command: string; argsText: string } | null {
  const trimmed = command.trim();
  if (!trimmed || !/\s/.test(trimmed) || /['"\\]/.test(trimmed)) return null;
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;
  const existingArgs = existingArgsText.split(/\r?\n/).filter((line) => line.length > 0);
  return {
    command: tokens[0],
    argsText: [...tokens.slice(1), ...existingArgs].join("\n"),
  };
}

export interface SkillAutoFillFields {
  name: string;
  targetId: string;
}

/**
 * Clear stale auto-filled Skill name/targetId immediately when directory path changes,
 * while preserving any field the user manually modified (#90).
 */
export function clearStaleAutoFilledSkillFields(
  draft: SkillAutoFillFields,
  autoFilled: SkillAutoFillFields,
): { patch: Partial<SkillAutoFillFields>; nextAutoFilled: SkillAutoFillFields } {
  const patch: Partial<SkillAutoFillFields> = {};
  if (autoFilled.name !== "" && draft.name === autoFilled.name) {
    patch.name = "";
  }
  if (autoFilled.targetId !== "" && draft.targetId === autoFilled.targetId) {
    patch.targetId = "";
  }
  return { patch, nextAutoFilled: { name: "", targetId: "" } };
}

/**
 * Validate remote MCP (HTTP / SSE) endpoint URLs (#54):
 * - Must use http:// or https://
 * - Must not contain whitespace or control characters
 * - Must have a valid hostname
 * - Must NOT embed username/password credentials in the URL (use Vault header secrets instead)
 */
export function validateMcpUrl(raw: string): McpUrlValidationError | null {
  const trimmed = raw.trim();
  if (!trimmed) return "empty";
  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) return "whitespace";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "invalid_url";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "invalid_protocol";
  }
  if (parsed.username || parsed.password) {
    return "embedded_credentials";
  }
  if (!parsed.hostname) {
    return "invalid_url";
  }
  return null;
}
