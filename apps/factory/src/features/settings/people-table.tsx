// Everyone with access: name and handle, email (owners only), role, their agents, and when they
// were last active. Owners change roles, rename people and disable access from here; their own
// role is disabled and locked. In a narrow window the email and agents fold under the name, and on a phone each
// person is a card (SETTINGS_TABLE). A disabled person keeps full contrast: a badge and a muted
// name say it.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/select";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/table";
import {
  ChevronDownIcon,
  LockIcon,
  MoreHorizontalIcon,
  PencilIcon,
  UserCheckIcon,
  UserXIcon,
} from "lucide-react";

import { Avatar } from "~/components/avatar";
import { Chip } from "~/components/chip";
import { RelativeTime } from "~/components/time";

import { ROLE_TEXT } from "./invite-dialog";
import type { Person, Role } from "./queries";
import { SETTINGS_TABLE } from "./settings-section";

export interface PersonActions {
  onRoleChange: (person: Person, role: Role) => void;
  onDisable: (person: Person) => void;
  onRestore: (person: Person) => void;
  /** Owners rename someone else; absent when renaming is not available. */
  onRename?: (person: Person) => void;
}

function RoleCell({
  person,
  editable,
  isMe,
  onRoleChange,
}: {
  person: Person;
  editable: boolean;
  isMe: boolean;
  onRoleChange: PersonActions["onRoleChange"];
}) {
  const label = ROLE_TEXT[person.role].label;
  const disabled = !editable;
  if (isMe) {
    const lockReason =
      person.role === "owner"
        ? "The board owner's role can't be changed"
        : "Members can't change their own role";
    return (
      <SharedTooltipTrigger
        label={lockReason}
        render={
          <span
            aria-label={`Role of ${person.name}: ${label}. ${lockReason}`}
            role="group"
            className="-ml-2 inline-flex h-7 items-center gap-1 rounded-md border border-transparent px-[calc(--spacing(2)-1px)] text-xs text-secondary-label outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            tabIndex={0}
          />
        }
      >
        {label}
        <LockIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
      </SharedTooltipTrigger>
    );
  }
  // After t3code@cba2f06 apps/web/src/components/ui/select.tsx (compact ghost trigger).
  // The value starts 12px in: 1px border, 7px compact padding, and a 4px gap after the trigger's
  // empty ::before (its before:rounded utility makes one; the ghost variant leaves it in the flex
  // row). Cancel those 12px so the value shares the stock cell's text edge.
  const trigger = (
    <SelectTrigger
      aria-label={`Role of ${person.name}`}
      className="-ms-3 w-auto min-w-0"
      disabled={disabled}
      icon={
        editable ? (
          <ChevronDownIcon aria-hidden="true" className="size-3 text-muted-foreground" />
        ) : (
          false
        )
      }
      size="compact"
      variant="ghost"
    >
      <SelectValue>{label}</SelectValue>
    </SelectTrigger>
  );
  return (
    <Select
      disabled={disabled}
      onValueChange={(value) => {
        if ((value === "owner" || value === "member") && value !== person.role) {
          onRoleChange(person, value);
        }
      }}
      value={person.role}
    >
      {trigger}
      <SelectPopup align="start" alignItemWithTrigger={false}>
        <SelectItem value="member">{ROLE_TEXT.member.label}</SelectItem>
        <SelectItem value="owner">{ROLE_TEXT.owner.label}</SelectItem>
      </SelectPopup>
    </Select>
  );
}

export function PeopleTable({
  people,
  me,
  owner,
  agentsOf,
  actions,
}: {
  people: readonly Person[];
  /** Your handle: your own row cannot be changed. */
  me: string;
  /** Owners see emails and the controls. */
  owner: boolean;
  /** The agent profiles each person runs, by handle. */
  agentsOf: (handle: string) => readonly string[];
  actions: PersonActions;
}) {
  return (
    <div className={SETTINGS_TABLE.container}>
      <Table className={SETTINGS_TABLE.table}>
        <TableHeader className={SETTINGS_TABLE.header}>
          <TableRow>
            <TableHead>Person</TableHead>
            {owner ? <TableHead className={SETTINGS_TABLE.wide}>Email</TableHead> : null}
            <TableHead>Role</TableHead>
            <TableHead className={SETTINGS_TABLE.wide}>Connected agents</TableHead>
            <TableHead>
              <span className="block text-right">Last active</span>
            </TableHead>
            <TableHead className={cn(SETTINGS_TABLE.actions, "w-8 min-w-8")}>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className={SETTINGS_TABLE.body}>
          {people.map((person) => {
            const isMe = person.handle === me;
            const disabled = person.disabledAt !== undefined;
            const agents = agentsOf(person.handle);
            return (
              <TableRow className={SETTINGS_TABLE.row} key={person.handle}>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.main, "max-w-72")}>
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Avatar
                      actor={`user:${person.handle}`}
                      className={cn(disabled && "grayscale")}
                      kind="person"
                      size="sm"
                    />
                    <div className="flex min-w-0 flex-col">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={cn(
                            "truncate font-medium text-sm",
                            disabled ? "text-muted-foreground" : "text-foreground",
                          )}
                        >
                          {person.name}
                        </span>
                        {isMe ? <Chip size="sm">You</Chip> : null}
                        {disabled ? (
                          <Chip size="sm" tone="neutral">
                            Disabled
                          </Chip>
                        ) : null}
                      </div>
                      <span className="truncate text-muted-foreground">
                        @{person.handle}
                        {owner && person.email ? (
                          <span className={SETTINGS_TABLE.folded}> · {person.email}</span>
                        ) : null}
                      </span>
                      {agents.length > 0 ? (
                        <span
                          className={cn(SETTINGS_TABLE.folded, "flex flex-wrap items-center gap-1")}
                        >
                          {agents.map((agent) => (
                            <Chip size="sm" key={agent}>
                              <Avatar
                                actor={`user:${person.handle}+${agent}`}
                                kind="agent"
                                size="xs"
                                className="size-3.5 text-3xs"
                              />
                              <span className="min-w-0 truncate">{agent}</span>
                            </Chip>
                          ))}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </TableCell>
                {owner ? (
                  <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.wide, "max-w-56")}>
                    <span className="block truncate text-muted-foreground">
                      {person.email || "—"}
                    </span>
                  </TableCell>
                ) : null}
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.line)}>
                  <div className={SETTINGS_TABLE.lineContent}>
                    <span aria-hidden="true" className={SETTINGS_TABLE.cardLabel}>
                      Role
                    </span>
                    <RoleCell
                      editable={owner}
                      isMe={isMe}
                      onRoleChange={actions.onRoleChange}
                      person={person}
                    />
                  </div>
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.wide)}>
                  {agents.length === 0 ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {agents.map((agent) => (
                        <Chip size="sm" key={agent}>
                          <Avatar
                            actor={`user:${person.handle}+${agent}`}
                            kind="agent"
                            size="xs"
                            className="size-3.5 text-3xs"
                          />
                          <span className="min-w-0 truncate">{agent}</span>
                        </Chip>
                      ))}
                    </div>
                  )}
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.line)}>
                  <div
                    className={cn(
                      SETTINGS_TABLE.lineContent,
                      "@max-[30rem]/settings-table:justify-end",
                    )}
                  >
                    <span aria-hidden="true" className={SETTINGS_TABLE.cardLabel}>
                      Last active
                    </span>
                    <span className="block text-right text-xs text-muted-foreground tabular-nums">
                      {person.lastSeenAt !== undefined ? (
                        <RelativeTime at={person.lastSeenAt} />
                      ) : (
                        "—"
                      )}
                    </span>
                  </div>
                </TableCell>
                <TableCell
                  className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.actions, "w-8 min-w-8")}
                >
                  <div className="text-end">
                    {!owner || isMe ? null : (
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              aria-label={`Actions for ${person.name}`}
                              size="icon-xs"
                              variant="ghost-muted"
                            />
                          }
                        >
                          <MoreHorizontalIcon aria-hidden="true" className="size-4" />
                        </MenuTrigger>
                        <MenuPopup align="end">
                          {actions.onRename ? (
                            <MenuItem onClick={() => actions.onRename?.(person)}>
                              <PencilIcon aria-hidden="true" />
                              Rename
                            </MenuItem>
                          ) : null}
                          {disabled ? (
                            <MenuItem onClick={() => actions.onRestore(person)}>
                              <UserCheckIcon aria-hidden="true" />
                              Restore access
                            </MenuItem>
                          ) : (
                            <MenuItem
                              onClick={() => actions.onDisable(person)}
                              variant="destructive"
                            >
                              <UserXIcon aria-hidden="true" />
                              Disable access
                            </MenuItem>
                          )}
                        </MenuPopup>
                      </Menu>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
