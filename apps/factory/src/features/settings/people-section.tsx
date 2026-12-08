// The People page: everyone with access, and for owners the invitations still waiting. Every
// change asks first, then shows at once.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input-group";
import { useSuspenseQuery } from "@tanstack/react-query";
import { MailIcon, SearchIcon, UserPlusIcon } from "lucide-react";
import { useState } from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";
import { q, useMe } from "~/data/queries";

import { InviteDialog } from "./invite-dialog";
import { InvitesTable } from "./invites-table";
import { useResendInvite, useRevokeInvite, useSetDisabled, useSetRole } from "./mutations";
import { RenameDialog } from "./name-editor";
import { PeopleTable } from "./people-table";
import { type InviteRow, type Person, type Role, settingsQ } from "./queries";
import { SETTINGS_TABLE, SettingsSection } from "./settings-section";

type PendingChange =
  | { kind: "role"; person: Person; role: Role }
  | { kind: "disable"; person: Person }
  | { kind: "restore"; person: Person };

/** Active people first, then by name. */
function byName(a: Person, b: Person): number {
  const off = Number(a.disabledAt !== undefined) - Number(b.disabledAt !== undefined);
  return off !== 0 ? off : a.name.localeCompare(b.name);
}

function matches(person: Person, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [person.name, person.handle, person.email ?? ""].some((value) =>
    value.toLowerCase().includes(needle),
  );
}

function confirmCopy(change: PendingChange) {
  const name = change.person.name;
  switch (change.kind) {
    case "role":
      return change.role === "owner"
        ? {
            title: `Make ${name} an owner?`,
            description:
              "Owners can do everything: invite people, change roles, disable access and manage service keys.",
            confirmLabel: "Make owner",
            destructive: false,
          }
        : {
            title: `Make ${name} a member?`,
            description:
              "Members read, post, react and label in every channel and work on tasks. They can no longer invite people, change roles or manage service keys.",
            confirmLabel: "Make member",
            destructive: true,
          };
    case "disable":
      return {
        title: `Disable access for ${name}?`,
        description:
          "They can no longer sign in, and their personal tokens stop working. Their messages and tasks stay. You can restore access later.",
        confirmLabel: "Disable access",
        destructive: true,
      };
    case "restore":
      return {
        title: `Restore access for ${name}?`,
        description:
          "They can sign in again with their password, and their personal tokens that are not revoked work again.",
        confirmLabel: "Restore access",
        destructive: false,
      };
  }
}

export function PeopleSection() {
  const me = useMe();
  const owner = me.role === "owner";
  const { data: people } = useSuspenseQuery(settingsQ.people());
  const { data: actors } = useSuspenseQuery(q.actors());
  const setRole = useSetRole();
  const setDisabled = useSetDisabled();
  const [filter, setFilter] = useState("");
  const [inviting, setInviting] = useState(false);
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [renaming, setRenaming] = useState<Person | null>(null);

  const agents = new Map<string, string[]>();
  for (const actor of actors) {
    if (actor.kind !== "agent" || !actor.profile) continue;
    const handle = actor.principal.replace(/^user:/, "");
    agents.set(handle, [...(agents.get(handle) ?? []), actor.profile]);
  }
  const rows = people.filter((person) => matches(person, filter)).toSorted(byName);
  const copy = pending ? confirmCopy(pending) : null;

  return (
    <>
      <SettingsSection
        description={
          owner
            ? "Everyone who can sign in to Factory. Owners can do everything; members read, post and work on tasks."
            : "Everyone who can sign in to Factory. Ask an owner to invite someone or change a role."
        }
        groupClassName={SETTINGS_TABLE.group}
        headerAction={
          <>
            {people.length > 5 ? (
              <InputGroup className="w-44">
                <InputGroupAddon>
                  <SearchIcon aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label="Filter people"
                  onChange={(event) => setFilter(event.currentTarget.value)}
                  placeholder="Filter people"
                  size="compact"
                  type="search"
                  value={filter}
                />
              </InputGroup>
            ) : null}
            {owner ? (
              <Button onClick={() => setInviting(true)} size="compact" variant="default">
                <UserPlusIcon aria-hidden="true" />
                Invite people
              </Button>
            ) : null}
          </>
        }
        title="People"
      >
        {rows.length > 0 ? (
          <PeopleTable
            actions={{
              onRoleChange: (person, role) => setPending({ kind: "role", person, role }),
              onDisable: (person) => setPending({ kind: "disable", person }),
              onRestore: (person) => setPending({ kind: "restore", person }),
              ...(owner ? { onRename: setRenaming } : {}),
            }}
            agentsOf={(handle) => agents.get(handle) ?? []}
            me={me.handle}
            owner={owner}
            people={rows}
          />
        ) : (
          <p className="px-4 py-8 text-center text-muted-foreground text-sm" role="status">
            No one matches “{filter.trim()}”.
          </p>
        )}
      </SettingsSection>

      {owner ? <InvitesSection /> : null}

      <InviteDialog onOpenChange={setInviting} open={inviting} />
      <RenameDialog
        onOpenChange={(open) => {
          if (!open) setRenaming(null);
        }}
        person={renaming}
      />
      <ConfirmDialog
        confirmLabel={copy?.confirmLabel ?? "Confirm"}
        description={copy?.description}
        destructive={copy?.destructive ?? true}
        onConfirm={() => {
          if (!pending) return;
          const { person } = pending;
          if (pending.kind === "role")
            setRole.mutate({ handle: person.handle, role: pending.role });
          else setDisabled.mutate({ handle: person.handle, disabled: pending.kind === "disable" });
        }}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        open={pending !== null}
        title={copy?.title ?? ""}
      />
    </>
  );
}

/** Owners only: invitations that were not accepted yet, newest first. */
function InvitesSection() {
  const { data: invites } = useSuspenseQuery(settingsQ.invites());
  const resend = useResendInvite();
  const revoke = useRevokeInvite();
  const [revoking, setRevoking] = useState<InviteRow | null>(null);
  const waiting = invites.filter((invite) => invite.status !== "accepted");

  return (
    <>
      <SettingsSection
        description="Invitations nobody has accepted yet. A link works once, for 7 days."
        groupClassName={waiting.length > 0 ? SETTINGS_TABLE.group : undefined}
        title="Pending invitations"
      >
        {waiting.length > 0 ? (
          <InvitesTable
            invites={waiting}
            onResend={(invite) =>
              resend.mutate(
                { id: invite.id },
                {
                  onSuccess: (sent) =>
                    toastManager.add({
                      type: "success",
                      title: `Invitation sent again to ${sent.email}`,
                      description: "The new link works for 7 days. The old link no longer works.",
                    }),
                },
              )
            }
            onRevoke={setRevoking}
            resendingId={resend.isPending ? (resend.variables?.id ?? null) : null}
          />
        ) : (
          <div className="flex min-h-18 items-center justify-center gap-3 px-4 py-3">
            <MailIcon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
            <div className="flex flex-col gap-0.5">
              <h3 className="text-sm font-medium">No pending invitations</h3>
              <p className="text-xs leading-4 text-muted-foreground">
                People you invite show here until they accept.
              </p>
            </div>
          </div>
        )}
      </SettingsSection>
      <ConfirmDialog
        confirmLabel="Revoke invitation"
        description="The link in the email stops working at once. You can invite them again later."
        onConfirm={() => {
          if (revoking) revoke.mutate({ id: revoking.id });
        }}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        open={revoking !== null}
        title={revoking ? `Revoke the invitation to ${revoking.email}?` : "Revoke the invitation?"}
      />
    </>
  );
}
