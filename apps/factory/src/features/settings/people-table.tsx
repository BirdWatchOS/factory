// Everyone with access: name and handle, email (owners only), role, their agents, and when they
// were last active. Owners change roles, rename people and disable access from here; their own
// row is fixed. In a narrow window the email and agents fold under the name, and on a phone each
// person is a card (SETTINGS_TABLE). A disabled person keeps full contrast: a badge and a muted
// name say it.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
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
import { MoreHorizontalIcon, PencilIcon, UserCheckIcon, UserXIcon } from "lucide-react";

import { Avatar } from "~/components/avatar";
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

function agentsText(agents: readonly string[]): string {
  return agents.length === 1 ? `agent ${agents[0]}` : `${agents.length} agents`;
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
  if (isMe && editable) {
    return (
      <SharedTooltipTrigger
        label="You can't change your own role. Ask another owner."
        render={<span className="cursor-default text-foreground" tabIndex={0} />}
      >
        {label}
      </SharedTooltipTrigger>
    );
  }
  if (!editable) return <span className="text-foreground">{label}</span>;
  return (
    <Select
      onValueChange={(value) => {
        if ((value === "owner" || value === "member") && value !== person.role) {
          onRoleChange(person, value);
        }
      }}
      value={person.role}
    >
      <SelectTrigger aria-label={`Role of ${person.name}`} className="w-26 min-w-0" size="xs">
        <SelectValue>{label}</SelectValue>
      </SelectTrigger>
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
          <TableRow className="hover:bg-transparent">
            <TableHead className={SETTINGS_TABLE.head}>Person</TableHead>
            {owner ? (
              <TableHead className={cn(SETTINGS_TABLE.head, SETTINGS_TABLE.wide)}>Email</TableHead>
            ) : null}
            <TableHead className={SETTINGS_TABLE.head}>Role</TableHead>
            <TableHead className={cn(SETTINGS_TABLE.head, SETTINGS_TABLE.wide)}>Agents</TableHead>
            <TableHead className={SETTINGS_TABLE.head}>Last active</TableHead>
            {owner ? (
              <TableHead className={cn(SETTINGS_TABLE.head, SETTINGS_TABLE.actions)}>
                <span className="sr-only">Actions</span>
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody className={SETTINGS_TABLE.body}>
          {people.map((person) => {
            const isMe = person.handle === me;
            const disabled = person.disabledAt !== undefined;
            const agents = agentsOf(person.handle);
            const folded = [
              owner && person.email ? person.email : null,
              agents.length > 0 ? agentsText(agents) : null,
            ].filter((part) => part !== null);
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
                        {isMe ? (
                          <Badge size="sm" variant="secondary">
                            You
                          </Badge>
                        ) : null}
                        {disabled ? (
                          <Badge size="sm" variant="outline">
                            Disabled
                          </Badge>
                        ) : null}
                      </div>
                      <span className="truncate text-muted-foreground">
                        @{person.handle}
                        {folded.length > 0 ? (
                          <span className={SETTINGS_TABLE.folded}> · {folded.join(" · ")}</span>
                        ) : null}
                      </span>
                    </div>
                  </div>
                </TableCell>
                {owner ? (
                  <TableCell
                    className={cn(
                      SETTINGS_TABLE.cell,
                      SETTINGS_TABLE.wide,
                      "max-w-56 text-muted-foreground",
                    )}
                  >
                    <span className="block truncate">{person.email ?? ""}</span>
                  </TableCell>
                ) : null}
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.line)}>
                  <span aria-hidden="true" className={SETTINGS_TABLE.cardLabel}>
                    Role
                  </span>
                  <RoleCell
                    editable={owner}
                    isMe={isMe}
                    onRoleChange={actions.onRoleChange}
                    person={person}
                  />
                </TableCell>
                <TableCell
                  className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.wide, "text-muted-foreground")}
                >
                  {agents.length === 0 ? (
                    "None"
                  ) : (
                    <SharedTooltipTrigger
                      label={agents.join(", ")}
                      render={<span className="cursor-default tabular-nums" tabIndex={0} />}
                    >
                      {agents.length === 1 ? agents[0] : `${agents.length} agents`}
                    </SharedTooltipTrigger>
                  )}
                </TableCell>
                <TableCell
                  className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.line, "text-muted-foreground")}
                >
                  <span aria-hidden="true" className={SETTINGS_TABLE.cardLabel}>
                    Last active
                  </span>
                  {person.lastSeenAt !== undefined ? (
                    <RelativeTime at={person.lastSeenAt} />
                  ) : (
                    "Never"
                  )}
                </TableCell>
                {owner ? (
                  <TableCell
                    className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.actions, "text-end")}
                  >
                    {isMe ? null : (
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
                          <MoreHorizontalIcon aria-hidden="true" />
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
                  </TableCell>
                ) : null}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
