// After t3code@cba2f06 apps/web/src/components/sidebar/SidebarThreadHeader.tsx (stock sidebar controls).
// The row under the board name: a search field that opens the quick switcher, and New task.
// Hovering or focusing either fetches its dialog's code, so it opens at once on click.
// After t3code@cba2f06 apps/web/src/components/Sidebar.tsx (search field and new-thread button).
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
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
    <div className="flex items-center gap-1 px-[var(--sidebar-content-inset)] pb-0.5">
      <SharedTooltipTrigger
        label={`Search (${shortcutText(SHORTCUTS.switcher.keys, mac)})`}
        render={<span className="flex min-w-0 flex-1" />}
        side="bottom"
      >
        <SidebarMenuButton
          onClick={() => openSwitcher()}
          onFocus={warmSwitcher}
          onPointerEnter={warmSwitcher}
          type="button"
        >
          <SearchIcon aria-hidden />
          <span className="truncate">Search</span>
          <Kbd className="ms-auto shrink-0">{shortcutText(SHORTCUTS.switcher.keys, mac)}</Kbd>
        </SidebarMenuButton>
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        label="New task"
        render={<span className="flex shrink-0" />}
        side="bottom"
      >
        <SidebarMenuButton
          aria-label="New task"
          onClick={openNewTask}
          onFocus={warmNewTask}
          onPointerEnter={warmNewTask}
          size="icon"
        >
          <SquarePenIcon aria-hidden />
        </SidebarMenuButton>
      </SharedTooltipTrigger>
    </div>
  );
}
