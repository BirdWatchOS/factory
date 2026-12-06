// The Claude Code wire: Anthropic's official Agent SDK (D56). It ships the `claude` binary for
// each platform, and the harness snapshot uses that binary only (infra/harness-snapshot).
// Its license is Anthropic's own, not open source: depend on it, never copy or patch it.
// Pinned exactly in packages/runner/package.json; bump it with versions.json.
// How to use it, and the settings rule that keeps a repo from widening a permission mode:
// docs/server/runner.md.
export type {
  CanUseTool,
  HookCallbackMatcher,
  Options,
  PermissionMode,
  PermissionResult,
  Query,
  SDKMessage,
  SDKUserMessage,
  SettingSource,
} from "@anthropic-ai/claude-agent-sdk";
