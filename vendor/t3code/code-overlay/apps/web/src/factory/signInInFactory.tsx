// Sends a person to Factory's Servers page to sign a coding agent in.
//
// Upstream's advice for a coding agent that is signed out is to run its login command on the
// server, or to look in this app's own Settings. On a server that Factory made, Claude Code and
// Codex are signed in on Factory's Servers page instead. So for those two the texts and the links
// here take the place of upstream's. Every other agent keeps upstream's advice. The rules are in
// signInRules.ts, which has no React; this file passes them on, so the patches import from one
// place.

import { CircleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ComposerControl } from "../components/chat/ComposerControl";
import { SettingsRow } from "../components/settings/settingsLayout";
import { Button, InlineButton } from "../components/ui/button";
import { FACTORY_SERVERS_URL } from "./openNote";
import { factoryAgentName, keepsOwnSignInFolder } from "./signInRules";

export {
  sendBlockedReason,
  signInInFactoryHint,
  signInInFactoryMessage,
  signInInFactoryPlaceholder,
} from "./signInRules";

// For the banner, next to its Refresh button, and for GitHub in Source control settings.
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

// For an agent's row on the Welcome page, in place of upstream's Sign in button, which runs the
// agent's login command in a terminal on the server.
export function OpenServersAction({ name }: { name: string }) {
  return (
    <Button
      size="xs"
      variant="outline"
      aria-label={`Open Servers in Factory to sign in to ${name}`}
      render={<a href={FACTORY_SERVERS_URL} />}
    >
      Open Servers in Factory
    </Button>
  );
}

// For the Setup part of Claude Code or Codex on the Providers page in Settings: where the agent on
// this server is signed in and out. `instance` is the agent's settings in this app. Null for every
// other agent, and for one whose settings give it a sign-in folder of its own: Factory signs in
// only the usual folder, so upstream's advice, which is no Setup part, stays. Keep it a plain
// call, not a component: upstream shows the Setup part whenever this value is not null.
export function signInOnFactoryRow(
  instanceId: string,
  instance: Parameters<typeof keepsOwnSignInFolder>[0],
): ReactNode {
  const name = factoryAgentName(instanceId);
  if (name === null || keepsOwnSignInFolder(instance)) return null;
  return (
    <SettingsRow
      title="Account"
      description={`Sign ${name} in or out on Factory's Servers page.`}
      control={
        // A plain link, not the router's: Factory is outside this app.
        <Button size="sm" variant="outline" render={<a href={FACTORY_SERVERS_URL} />}>
          Open Servers in Factory
        </Button>
      }
    />
  );
}
