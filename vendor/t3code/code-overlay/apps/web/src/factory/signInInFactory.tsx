// Sends a person to Factory's Servers page to sign a coding agent in.
//
// Upstream's advice for a coding agent that is signed out is to run its login command on the
// server, or to look in this app's own Settings. On a server that Factory made, Claude Code and
// Codex are signed in on Factory's Servers page instead. So for those two the texts and the links
// here take the place of upstream's. Every other agent keeps upstream's advice.

import type { ProviderDriverKind, ServerProvider } from "@t3tools/contracts";
import { CircleAlertIcon } from "lucide-react";

import { ComposerControl } from "../components/chat/ComposerControl";
import { InlineButton } from "../components/ui/button";
import type { ProviderInstanceEntry } from "../providerInstances";
import { FACTORY_SERVERS_URL } from "./openNote";

// The coding agents that Factory's Servers page signs in: upstream's id for each, and its name.
// An agent that a person added in this app has another id, and can keep its sign-in elsewhere.
const FACTORY_AGENTS: ReadonlyMap<string, string> = new Map([
  ["claudeAgent", "Claude Code"],
  ["codex", "Codex"],
]);

// The agent's name, when signing it in on Factory's Servers page is what it needs. Otherwise null.
function nameToSignIn(agent: ServerProvider): string | null {
  if (!agent.enabled || agent.auth.status !== "unauthenticated") return null;
  // This app can sign this one in itself, so upstream's advice fits.
  if (agent.setup?.canAuthenticate === true) return null;
  return FACTORY_AGENTS.get(agent.instanceId) ?? null;
}

// What the banner above a session says about its agent, or null to leave upstream's text.
export function signInInFactoryMessage(agent: ServerProvider): string | null {
  const name = nameToSignIn(agent);
  return name === null ? null : `Sign in to ${name} on Factory's Servers page, then press Refresh.`;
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

// For the banner, next to its Refresh button.
export function OpenServersLink() {
  return (
    // A plain link, not the router's: Factory is outside this app.
    <InlineButton render={<a href={FACTORY_SERVERS_URL} />}>Open Servers in Factory</InlineButton>
  );
}

// For the message box, in place of upstream's "Open provider settings".
export function OpenServersControl() {
  return (
    <ComposerControl
      // A plain link, not the router's: Factory is outside this app.
      render={<a href={FACTORY_SERVERS_URL} />}
      // Upstream finds the control by this mark when it measures the row.
      data-chat-provider-unavailable="true"
    >
      <CircleAlertIcon className="size-4" />
      Open Servers in Factory
    </ComposerControl>
  );
}
