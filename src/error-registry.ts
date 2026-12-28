import type { ErrorRegistryEntry } from "@hikoo-core/ai-law-contracts";

export const PLUGIN_ERROR_REGISTRY: readonly ErrorRegistryEntry[] = [
  { code: "COMBINATION_CONFLICT", ref: "HD-1003", categories: ["CONFLICT"], retryable: false },
  { code: "HARNESS_ASSET_READONLY", ref: "HD-1014", categories: ["FAILED_PRECONDITION"], retryable: false },
  { code: "INVALID_MCP_CWD", ref: "HD-1021", categories: ["INVALID_ARGUMENT"], retryable: false },
  { code: "MCP_ID_EXISTS", ref: "HD-1039", categories: ["CONFLICT"], retryable: false },
  { code: "SKILL_CONTENT_CONFLICT", ref: "HD-1080", categories: ["CONFLICT"], retryable: false },
  { code: "SKILL_SYMLINK_ESCAPE", ref: "HD-1040", categories: ["INVALID_ARGUMENT"], retryable: false },
  { code: "TOOL_CATALOG_CHANGED", ref: "HD-1070", categories: ["CONFLICT"], retryable: true },
  { code: "TOOL_CONFLICT", ref: "AW-1646", categories: ["INVALID_ARGUMENT"], retryable: false },
  { code: "TOOL_DANGLING_COMBINATIONS", ref: "HD-1060", categories: ["CONFLICT"], retryable: false },
  { code: "TOOL_IN_USE", ref: "HD-1090", categories: ["FAILED_PRECONDITION"], retryable: false },
  { code: "UNRECOGNIZED_MCP_CREDENTIAL_KEY", ref: "HD-1056", categories: ["INVALID_ARGUMENT"], retryable: false },
];
