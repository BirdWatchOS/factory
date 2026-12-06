// The Antigravity wire: the Agent Client Protocol, spoken to `agy acp` through the official ACP
// TypeScript SDK (D56). Use the stable v1 entry point only. Our client must advertise form
// elicitation, or Antigravity asks its questions as chat text. docs/server/runner.md.
export type {
  InitializeRequest,
  RequestPermissionRequest,
  SessionNotification,
} from "@agentclientprotocol/sdk";
