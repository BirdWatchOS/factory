// Sends a person to Factory's Servers page to sign GitHub in on this server.
//
// Upstream's Source control settings say to sign GitHub in with the gh tool on the server, or to
// save a token here. On a server that Factory made, gh is signed in on Factory's Servers page
// instead, and Factory's Sign out removes only that sign-in. So for GitHub these take the place of
// upstream's advice and of its form for a new token. What a person already set here stays: the
// account choices, the switch that turns github.com off, and a saved token with its Remove button.
// Other hosts keep upstream's settings.

import type {
  EnvironmentId,
  SettingsSecretValue,
  SourceControlProviderDiscoveryItem,
} from "@t3tools/contracts";
import {
  readHostCredentialSettings,
  sourceControlClients,
} from "@t3tools/client-runtime/source-control-clients";

import { SettingsSearchTarget } from "../components/settings/settingsLayout";
import { sourceControlHostSettingsSearchId } from "../components/settings/settingsSearch";
import { SourceControlAccountSettings } from "../components/settings/SourceControlAccountSettings";
import { SourceControlTokenSettings } from "../components/settings/SourceControlTokenSettings";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { OpenServersLink } from "./signInInFactory";

// The same test as upstream's token form.
const hasToken = (token: SettingsSecretValue | undefined) =>
  typeof token === "string" ? token.length > 0 : token !== undefined;

// For GitHub's row when gh on this server is not signed in, in place of upstream's advice to use
// the gh tool on the server.
export function GitHubNotSignedIn() {
  return (
    <>
      <span>GitHub is not signed in on this server. Sign in on Factory's Servers page.</span>
      <OpenServersLink />
    </>
  );
}

// For GitHub's row when it is opened, in place of upstream's sign-in, token and account settings.
export function GitHubInFactoryPanel({
  environmentId,
  item,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly item: SourceControlProviderDiscoveryItem;
  readonly onSaved: () => void;
}) {
  const { tokens } = useEnvironmentSettings(environmentId, (settings) =>
    readHostCredentialSettings(settings, item.kind),
  );
  const definition = sourceControlClients.find(item.kind);
  const credentials = definition?.credentials;
  if (definition === undefined || credentials === undefined) return null;
  // Upstream uses a token saved here before the account that gh signed in, host by host. Factory
  // signs gh in to github.com only, so only a token for github.com takes that account's place.
  const tokenForFactoryHost = hasToken(tokens["github.com"]);
  // Any saved token keeps upstream's form, so that it can still be replaced or removed.
  const tokenSaved = Object.values(tokens).some(hasToken);
  return (
    <SettingsSearchTarget id={sourceControlHostSettingsSearchId(item.kind)}>
      <div className="grid gap-6">
        <p className="flex flex-wrap items-center gap-x-1 text-xs leading-relaxed text-muted-foreground">
          <span>
            {tokenForFactoryHost
              ? "A token saved here takes the place of the account signed in on Factory's Servers page. Remove it to use that account."
              : "GitHub on this server uses the account signed in on Factory's Servers page."}
          </span>
          <OpenServersLink />
        </p>
        {/* Without an account, upstream's account settings only say to run gh's login command. */}
        {item.status === "available" && (item.auth.accounts ?? []).length > 0 ? (
          <SourceControlAccountSettings
            key={environmentId}
            environmentId={environmentId}
            definition={definition}
            credentials={credentials}
            auth={item.auth}
            onSaved={onSaved}
          />
        ) : null}
        {tokenSaved ? (
          <SourceControlTokenSettings
            key={`token-${environmentId}`}
            environmentId={environmentId}
            definition={definition}
            credentials={credentials}
            onSaved={onSaved}
          />
        ) : null}
      </div>
    </SettingsSearchTarget>
  );
}
