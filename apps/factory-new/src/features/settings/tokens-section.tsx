// The Personal tokens and Service keys sections: the table, "New token" or "New key", the
// one-time reveal, and a confirmed, instant revoke.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Switch } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/switch";
import { useSuspenseQuery } from "@tanstack/react-query";
import { KeyRoundIcon, PlusIcon, ServerCogIcon } from "lucide-react";
import { useId, useState } from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";

import { useRevokeToken } from "./mutations";
import { NewTokenDialog } from "./new-token-dialog";
import { settingsQ, type TokenRow } from "./queries";
import { ServiceKeyDialog } from "./service-key-dialog";
import { SETTINGS_TABLE, SettingsEmpty, SettingsSection } from "./settings-section";
import { type CreatedToken, TokenRevealDialog } from "./token-reveal-dialog";
import { TokensTable } from "./tokens-table";

const COPY = {
  person: {
    title: "Personal tokens",
    description:
      "A personal token lets a coding agent or a script use the board as you. Give each agent its own token, and set X-Board-Profile to tell them apart.",
    newLabel: "New token",
    emptyTitle: "No personal tokens yet",
    emptyDescription: "Make one to connect a coding agent to the board.",
    revokeDescription:
      "Anything using this token stops working at once. Revoking cannot be undone.",
    revokeLabel: "Revoke token",
  },
  service: {
    title: "Service keys",
    description:
      "A service key acts as a service, such as service:ci, with only the access you list. Use one for CI and bots that are not a person.",
    newLabel: "New key",
    emptyTitle: "No service keys yet",
    emptyDescription: "Make one for CI or a bot that posts to the board.",
    revokeDescription:
      "The service stops working with the board at once. Revoking cannot be undone; you can make a new key for it.",
    revokeLabel: "Revoke key",
  },
} as const;

/** Your personal tokens (kind "person") or the board's service keys (kind "service"). */
export function TokensSection({ kind }: { kind: "person" | "service" }) {
  const copy = COPY[kind];
  const { data: all } = useSuspenseQuery(settingsQ.tokens());
  const revoke = useRevokeToken();
  const [showRevoked, setShowRevoked] = useState(false);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [revoking, setRevoking] = useState<TokenRow | null>(null);
  const switchId = useId();

  const mine = all
    .filter((token) => token.kind === kind)
    .toSorted((a, b) => b.createdAt - a.createdAt);
  const revokedCount = mine.filter((token) => token.revokedAt !== null).length;
  const rows = showRevoked ? mine : mine.filter((token) => token.revokedAt === null);
  const Icon = kind === "service" ? ServerCogIcon : KeyRoundIcon;
  const label = (token: TokenRow) => (kind === "service" ? token.principal : token.name);

  return (
    <>
      <SettingsSection
        description={copy.description}
        groupClassName={rows.length > 0 ? SETTINGS_TABLE.group : undefined}
        headerAction={
          <>
            {revokedCount > 0 ? (
              <label
                className="flex cursor-pointer items-center gap-2 text-muted-foreground text-xs"
                htmlFor={switchId}
              >
                <Switch
                  checked={showRevoked}
                  id={switchId}
                  onCheckedChange={(checked) => setShowRevoked(checked)}
                  size="sm"
                />
                Show revoked ({revokedCount})
              </label>
            ) : null}
            <Button onClick={() => setCreating(true)} size="compact" variant="outline">
              <PlusIcon aria-hidden="true" />
              {copy.newLabel}
            </Button>
          </>
        }
        title={copy.title}
      >
        {rows.length > 0 ? (
          <TokensTable kind={kind} onRevoke={setRevoking} tokens={rows} />
        ) : (
          <SettingsEmpty description={copy.emptyDescription} icon={Icon} title={copy.emptyTitle}>
            <Button onClick={() => setCreating(true)} size="compact">
              <PlusIcon aria-hidden="true" />
              {copy.newLabel}
            </Button>
          </SettingsEmpty>
        )}
      </SettingsSection>

      {kind === "service" ? (
        <ServiceKeyDialog onCreated={setCreated} onOpenChange={setCreating} open={creating} />
      ) : (
        <NewTokenDialog onCreated={setCreated} onOpenChange={setCreating} open={creating} />
      )}
      <TokenRevealDialog created={created} onClose={() => setCreated(null)} />
      <ConfirmDialog
        confirmLabel={copy.revokeLabel}
        description={copy.revokeDescription}
        onConfirm={() => {
          if (revoking) revoke.mutate({ id: revoking.id });
        }}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        open={revoking !== null}
        title={revoking ? `Revoke ${label(revoking)}?` : "Revoke?"}
      />
    </>
  );
}
