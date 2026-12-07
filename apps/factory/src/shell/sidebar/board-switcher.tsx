// The board switcher in the sidebar's top row: the board's name opens a menu of boards, and
// "New board" for owners.
// After t3code@cba2f06 apps/web/src/components/Sidebar.tsx (the workspace switcher row).
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ChevronsUpDownIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { FactoryMark } from "~/components/brand";
import { q } from "~/data/queries";

import { useShell } from "../shell-context";
import { CreateBoardDialog } from "./create-board-dialog";

export function BoardSwitcher() {
  const { board, me } = useShell();
  const { data: boards } = useSuspenseQuery(q.boards());
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const names = boards.some((each) => each.name === board)
    ? boards.map((each) => each.name)
    : [board, ...boards.map((each) => each.name)];

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <button
              className="flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 font-medium text-sidebar-foreground text-sm tracking-tight outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-sidebar-row-hover"
              type="button"
            />
          }
        >
          <span className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">
            <FactoryMark compact />
          </span>
          <span className="min-w-0 truncate">{board}</span>
          <span className="sr-only">, switch board</span>
          <ChevronsUpDownIcon aria-hidden className="size-3 shrink-0 text-(--sidebar-icon-color)" />
        </MenuTrigger>
        <MenuPopup align="start" className="min-w-56">
          <MenuGroup>
            <MenuGroupLabel>Boards</MenuGroupLabel>
            <MenuRadioGroup
              onValueChange={(value) => {
                const next = String(value);
                if (next !== board) void navigate({ to: "/board/$board", params: { board: next } });
              }}
              value={board}
            >
              {names.map((name) => (
                <MenuRadioItem key={name} value={name}>
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    <MenuRadioItemIndicator />
                  </span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuGroup>
          {me.role === "owner" ? (
            <>
              <MenuSeparator />
              <MenuItem onClick={() => setCreating(true)}>
                <PlusIcon />
                New board
              </MenuItem>
            </>
          ) : null}
        </MenuPopup>
      </Menu>
      <CreateBoardDialog onOpenChange={setCreating} open={creating} />
    </>
  );
}
