// The row under the board name: a search field that opens the quick switcher, and New task.
// Hovering or focusing either fetches its dialog's code, so it opens at once on click.
// After t3code@cba2f06 apps/web/src/components/Sidebar.tsx (search field and new-thread button).
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { SidebarMenuButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";
import { SearchIcon, SquarePenIcon } from "lucide-react";

import { loadNewTaskDialog, loadQuickSwitcher } from "../lazy-dialogs";
import { useShell } from "../shell-context";
import { SHORTCUTS, shortcutText, useIsMac } from "../shortcuts";

const warmSwitcher = () => void loadQuickSwitcher();
const warmNewTask = () => void loadNewTaskDialog();

export function SearchRow() {
  const { openSwitcher, openNewTask } = useShell();
  const mac = useIsMac();
  return (
    <div className="flex items-center gap-1 px-[var(--sidebar-content-inset)] pb-1">
      <SharedTooltipTrigger
        label={`Search (${shortcutText(SHORTCUTS.switcher.keys, mac)})`}
        render={<span className="flex min-w-0 flex-1" />}
        side="bottom"
      >
        <button
          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 font-medium text-sidebar-muted-foreground text-sm outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={() => openSwitcher()}
          onFocus={warmSwitcher}
          onPointerEnter={warmSwitcher}
          type="button"
        >
          <SearchIcon aria-hidden className="size-4 shrink-0 text-(--sidebar-icon-color)" />
          <span className="truncate">Search</span>
        </button>
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        label="New task"
        render={<span className="flex shrink-0" />}
        side="bottom"
      >
        <SidebarMenuButton
          aria-label="New task"
          className="relative size-7"
          onClick={openNewTask}
          onFocus={warmNewTask}
          onPointerEnter={warmNewTask}
          size="icon"
        >
          <SquarePenIcon />
        </SidebarMenuButton>
      </SharedTooltipTrigger>
    </div>
  );
}
