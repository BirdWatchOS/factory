// The rules for sending a person to Factory's Servers page to sign in.
//
// Upstream's advice for a coding agent that is signed out is to run its login command on the
// server, or to look in this app's own Settings. On a server that Factory made, Claude Code, Codex
// and GitHub are signed in on Factory's Servers page instead. So for those the texts here take the
// place of upstream's. Every other agent and host keeps upstream's advice. This file has no React
// and no app imports, so its rules can be tested alone.

import type {
  ProviderDriverKind,
  ServerProvider,
  SourceControlDiscoveryResult,
} from "@t3tools/contracts";

import type { ProviderInstanceEntry } from "../providerInstances";

// The coding agents that Factory's Servers page signs in: upstream's id for each, and its name.
// An agent that a person added in this app has another id, and can keep its sign-in elsewhere.
const FACTORY_AGENTS: ReadonlyMap<string, string> = new Map([
  ["claudeAgent", "Claude Code"],
  ["codex", "Codex"],
]);

// Words in upstream's text for an agent that keeps its sign-in in a folder of its own, set in this
// app's settings. Factory signs in only the usual folder, and upstream's text names the right one.
const OWN_FOLDER_WORDS = ["CLAUDE_CONFIG_DIR", "CODEX_HOME"];

// This app's settings that give an agent a sign-in folder of its own: Claude Code's
// "CLAUDE_CONFIG_DIR path" and Codex's "CODEX_HOME path" (homePath), and Codex's "Shadow home
// path", which keeps its own auth.json.
const OWN_FOLDER_SETTINGS = ["homePath", "shadowHomePath"];

// Whether this app's settings keep an agent's sign-in in a folder of its own: a folder setting, or
// one of OWN_FOLDER_WORDS among the agent's variables. Unlike upstream's text, which names the
// folder only while the agent is signed out, the settings say so while it is signed in too.
export function keepsOwnSignInFolder(instance: {
  readonly config?: unknown;
  readonly environment?: ReadonlyArray<{ readonly name: string }> | undefined;
}): boolean {
  const config =
    typeof instance.config === "object" && instance.config !== null
      ? (instance.config as Record<string, unknown>)
      : {};
  const folderSet = OWN_FOLDER_SETTINGS.some((key) => {
    const value = config[key];
    return typeof value === "string" && value.trim() !== "";
  });
  return (
    folderSet ||
    (instance.environment ?? []).some((variable) => OWN_FOLDER_WORDS.includes(variable.name))
  );
}

// The agent's name when Factory's Servers page signs it in, or null for any other agent.
export function factoryAgentName(instanceId: string): string | null {
  return FACTORY_AGENTS.get(instanceId) ?? null;
}

// The agent's name, when signing it in on Factory's Servers page is what it needs. Otherwise null.
function nameToSignIn(agent: ServerProvider): string | null {
  if (!agent.enabled || agent.auth.status !== "unauthenticated") return null;
  // This app can sign this one in itself, so upstream's advice fits.
  if (agent.setup?.canAuthenticate === true) return null;
  if (OWN_FOLDER_WORDS.some((word) => agent.message?.includes(word) === true)) return null;
  return factoryAgentName(agent.instanceId);
}

// What the banner above a session says about an agent, or null to leave upstream's text. The
// banner has a Refresh button.
export function signInInFactoryMessage(agent: ServerProvider): string | null {
  const name = nameToSignIn(agent);
  return name === null ? null : `Sign in to ${name} on Factory's Servers page, then press Refresh.`;
}

// The same, for places with no button named Refresh: an agent's icon in the model picker, and the
// Providers page in Settings, whose refresh button shows only an icon and when it last checked.
export function signInInFactoryHint(agent: ServerProvider): string | null {
  const name = nameToSignIn(agent);
  return name === null ? null : `Sign in to ${name} on Factory's Servers page.`;
}

// What the empty message box says when no agent can be used, or null to leave upstream's text.
// `lockedTo` is the kind of agent that a session keeps once it has started: signing another kind
// in would not help that session.
export function signInInFactoryPlaceholder(
  agents: ReadonlyArray<ProviderInstanceEntry>,
  lockedTo: ProviderDriverKind | null,
): string | null {
  const names = agents
    // `enabled` is also false for an agent that is turned off for this project only.
    .filter((agent) => agent.enabled && (lockedTo === null || agent.driverKind === lockedTo))
    .flatMap((agent) => nameToSignIn(agent.snapshot) ?? []);
  return names.length === 0 ? null : `Sign in to ${names.join(" or ")} on Factory's Servers page`;
}

// Why the send button is off, when Factory can say it better than upstream's "Environment
// disconnected". Otherwise null, and upstream's reason stays.
export function sendBlockedReason(input: {
  // A question from the agent is open. Upstream lets its answer go even with no agent to use.
  readonly answeringQuestion: boolean;
  // The server is not connected, so upstream's "Environment disconnected" is right.
  readonly environmentUnavailable: boolean;
  readonly noProviderAvailable: boolean;
  readonly projectSelectionRequired: boolean;
  // What the empty message box says (signInInFactoryPlaceholder).
  readonly signInInFactory: string | null;
}): string | null {
  if (input.answeringQuestion || input.environmentUnavailable) return null;
  // The same words as upstream's text in the empty message box.
  if (input.projectSelectionRequired) return "Choose a project above to start a thread";
  return input.noProviderAvailable ? input.signInInFactory : null;
}

// What GitHub's choice in Add project says when it is not ready, or null to keep upstream's text
// and its button to Source control settings. `discovery` is the server's own check of its hosts,
// the one upstream reads to decide that GitHub is not ready. Factory's Servers page signs gh in,
// so its text fits only when that check found gh there and signed out, with nothing saved in this
// app's Settings in the way. Upstream's text names the fix in every other case: while the check
// loads or after it failed, when gh is missing, when github.com is turned off in Settings (gh is
// signed in then), and when a token or sign-in saved in Settings, or a token in the server's
// environment, is refused or cannot be read. Each of those wins over gh's sign-in.
export function githubSetupInFactory(
  source: string,
  discovery: SourceControlDiscoveryResult | null | undefined,
): string | null {
  if (source !== "github") return null;
  const github = discovery?.sourceControlProviders.find((item) => item.kind === "github");
  if (github?.status !== "available" || github.auth.status !== "unauthenticated") return null;
  if (github.auth.accounts?.some((account) => account.authenticated) === true) return null;
  const detail = github.auth.detail._tag === "Some" ? github.auth.detail.value : "";
  if (detail.includes("Settings") || detail.startsWith("GitHub refused")) return null;
  return "Sign in to GitHub on Factory's Servers page, then come back.";
}
