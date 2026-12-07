// The board's left column: board switcher, views, channels, and the signed-in person.
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Link } from "@tanstack/react-router";
import { useConvexConnectionState, useMutation, useQuery } from "convex/react";
import {
  ActivityIcon,
  ChevronsUpDownIcon,
  HashIcon,
  InboxIcon,
  ListChecksIcon,
  LogOutIcon,
  PlusIcon,
  SettingsIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { FactoryMark } from "~/components/brand";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import type { Me } from "~/lib/board";

import { Avatar, LiveDot } from "./bits";
import type { PromptRequest } from "./prompt-dialog";

function NavLink({
  to,
  params,
  icon,
  children,
  count,
}: {
  to: string;
  params: Record<string, string>;
  icon: ReactNode;
  children: ReactNode;
  count?: number;
}) {
  return (
    <Link
      to={to}
      params={params}
      activeOptions={{ exact: true, includeSearch: false }}
      className="flex h-8 items-center gap-2 rounded-md px-2 text-sidebar-foreground text-sm hover:bg-sidebar-row-hover [&.active]:bg-sidebar-row-active [&.active]:font-medium [&_svg]:size-4 [&_svg]:text-icon-muted"
    >
      {icon}
      <span className="flex-1 truncate">{children}</span>
      {count ? (
        <Badge variant="secondary" className="tabular-nums">
          {count}
        </Badge>
      ) : null}
    </Link>
  );
}

export function Sidebar({
  board,
  me,
  onPrompt,
  className,
}: {
  board: string;
  me: Me;
  onPrompt: (r: PromptRequest) => void;
  className?: string;
}) {
  const boards = useQuery(api.board.boards, {});
  const channels = useQuery(api.board.channels, { board });
  const tasks = useQuery(api.board.tasks, { board, limit: 1 });
  const inbox = useQuery(api.board.inbox, { board });
  const createChannel = useMutation(api.board.createChannel);
  const createBoard = useMutation(api.board.createBoard);
  const connection = useConvexConnectionState();
  const open = tasks ? (tasks.counts.open ?? 0) : undefined;
  const needsYou = inbox ? inbox.needsYou.length + inbox.mentions.length : undefined;

  return (
    <nav className={cn("flex h-full w-64 shrink-0 flex-col border-e bg-sidebar", className)}>
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-3">
        <Menu>
          <MenuTrigger render={<Button variant="ghost" size="sm" className="-ms-1 gap-2 px-1.5" />}>
            <FactoryMark compact />
            <span className="max-w-32 truncate font-semibold">{board}</span>
            <ChevronsUpDownIcon className="size-3.5 text-muted-foreground" />
          </MenuTrigger>
          <MenuPopup align="start">
            {(boards ?? []).map((b) => (
              <MenuItem
                key={b.name}
                render={<Link to="/board/$board" params={{ board: b.name }} />}
              >
                {b.name}
              </MenuItem>
            ))}
            {me.role === "owner" ? (
              <MenuItem
                onClick={() =>
                  onPrompt({
                    title: "New board",
                    description: "A board has its own channels, tasks and numbers.",
                    submit: "Create board",
                    fields: [
                      {
                        name: "name",
                        label: "Name",
                        placeholder: "ops",
                        required: true,
                        hint: "1 to 64 characters, no slash. It becomes part of the address.",
                      },
                    ],
                    run: async ({ name }) => {
                      const created = await createBoard({ name: (name ?? "").trim() });
                      window.location.assign(`/board/${created.name}`);
                    },
                  })
                }
              >
                <PlusIcon /> New board
              </MenuItem>
            ) : null}
          </MenuPopup>
        </Menu>
        <LiveDot live={connection.isWebSocketConnected} />
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-2">
        <div className="space-y-0.5">
          <NavLink to="/board/$board" params={{ board }} icon={<ActivityIcon />}>
            Activity
          </NavLink>
          <NavLink
            to="/board/$board/tasks"
            params={{ board }}
            icon={<ListChecksIcon />}
            count={open}
          >
            Tasks
          </NavLink>
          <NavLink
            to="/board/$board/inbox"
            params={{ board }}
            icon={<InboxIcon />}
            count={needsYou}
          >
            Inbox
          </NavLink>
        </div>
        <div className="space-y-0.5">
          <div className="flex items-center justify-between px-2 pb-1">
            <span className="font-medium text-muted-foreground text-xs">Channels</span>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="New channel"
              onClick={() =>
                onPrompt({
                  title: "New channel",
                  description: "Channels are paths. Use a slash for a sub-channel, such as eng/db.",
                  submit: "Create channel",
                  fields: [{ name: "path", label: "Path", placeholder: "eng/db", required: true }],
                  run: async ({ path }) => {
                    await createChannel({ board, path: (path ?? "").trim() });
                  },
                })
              }
            >
              <PlusIcon />
            </Button>
          </div>
          {(channels?.channels ?? []).map((c) => {
            const depth = c.path.split("/").length - 1;
            const name = c.path.split("/").at(-1);
            return (
              <Link
                key={c.path}
                to="/board/$board/c/$"
                params={{ board, _splat: c.path }}
                className="flex h-7 items-center gap-1.5 rounded-md px-2 text-sidebar-foreground text-sm hover:bg-sidebar-row-hover [&.active]:bg-sidebar-row-active [&.active]:font-medium"
                style={{ paddingInlineStart: `${0.5 + depth * 0.875}rem` }}
                title={c.path}
              >
                <HashIcon className="size-3.5 shrink-0 text-icon-muted" />
                <span className="flex-1 truncate">{name}</span>
                <span className="text-3xs text-muted-foreground tabular-nums">{c.threadCount}</span>
              </Link>
            );
          })}
          {channels && channels.channels.length === 0 ? (
            <p className="px-2 text-muted-foreground text-xs">
              No channels yet. Post a message to make one.
            </p>
          ) : null}
        </div>
      </div>
      <div className="shrink-0 space-y-0.5 border-t p-2">
        <NavLink to="/board/$board/settings" params={{ board }} icon={<SettingsIcon />}>
          Settings
        </NavLink>
        <div className="flex items-center gap-2 px-2 py-1.5">
          <Avatar actor={me.actor} size="sm" />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate font-medium text-sm">{me.name}</p>
            <p className="truncate text-muted-foreground text-xs">
              @{me.handle}
              {me.role === "owner" ? " · owner" : ""}
            </p>
          </div>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Sign out"
            title="Sign out"
            onClick={async () => {
              await authClient.signOut();
              window.location.assign("/sign-in");
            }}
          >
            <LogOutIcon />
          </Button>
        </div>
      </div>
    </nav>
  );
}
