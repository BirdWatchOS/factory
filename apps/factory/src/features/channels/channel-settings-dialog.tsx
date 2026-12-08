// The channel settings popup: a left column of tabs (About, Members, Settings) and the tab's
// content, in the same large popup as the board's Settings. Opened with openChannelSettings()
// and rendered by ChannelDialogsHost.
// After t3code@cba2f06 apps/web/src/routes/_chat.settings.tsx (SettingsContentLayout: the nav,
// the 48px header with the crumb and the close button, the scrolling content) and
// apps/web/src/components/settings/SettingsSidebarNav.tsx (the rows).
import { AppModal, AppModalClose } from "@birdwatch/factory-ui/src/components/app-modal";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { RenderErrorBoundary } from "@birdwatch/factory-ui/src/vendor/t3code/components/RenderErrorBoundary";
import { useQuery } from "@tanstack/react-query";
import { InfoIcon, type LucideIcon, Settings2Icon, UsersIcon } from "lucide-react";
import { type KeyboardEvent, Suspense, useId } from "react";

import { RowSkeleton } from "~/components/row-skeleton";
import { q } from "~/data/queries";

import { ChannelAboutTab } from "./channel-about-tab";
import { type ChannelSettingsTab, setChannelSettingsTab } from "./channel-dialogs-store";
import { ChannelIcon } from "./channel-icon";
import { ChannelMembersTab } from "./channel-members-tab";
import { ChannelSettingsTabBody } from "./channel-settings-tab";

const TABS: readonly { tab: ChannelSettingsTab; label: string; icon: LucideIcon }[] = [
  { tab: "about", label: "About", icon: InfoIcon },
  { tab: "members", label: "Members", icon: UsersIcon },
  { tab: "settings", label: "Settings", icon: Settings2Icon },
];

// Tabs keep their own row because T3 has no Tabs primitive. aria-selected marks the open one.
const ROW =
  "flex h-8 w-full min-w-0 items-center gap-2 rounded-[var(--control-radius)] px-2 font-medium text-sidebar-muted-foreground text-sm outline-hidden ring-ring transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset active:bg-sidebar-row-active aria-selected:bg-sidebar-row-selected aria-selected:text-sidebar-foreground light:aria-selected:ring-1 light:aria-selected:ring-sidebar-border/70 light:aria-selected:ring-inset max-md:justify-center max-md:px-0 pointer-coarse:h-10 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-(--sidebar-icon-color) hover:[&>svg]:text-sidebar-foreground aria-selected:[&>svg]:text-sidebar-foreground";

export function ChannelSettingsDialog({
  board,
  path,
  tab,
  open,
  onOpenChange,
  onOpenChangeComplete,
}: {
  board: string;
  path: string;
  tab: ChannelSettingsTab;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
}) {
  const id = useId();
  const { data: info } = useQuery(q.channelInfo(board, path));
  const current = TABS.find((each) => each.tab === tab) ?? TABS[0]!;
  const tabId = (each: ChannelSettingsTab) => `${id}-tab-${each}`;
  const panelId = `${id}-panel`;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = TABS.findIndex((each) => each.tab === tab);
    let next = at;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") next = (at + 1) % TABS.length;
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft")
      next = (at - 1 + TABS.length) % TABS.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = TABS.length - 1;
    else return;
    event.preventDefault();
    const target = TABS[next]!.tab;
    setChannelSettingsTab(target);
    document.getElementById(tabId(target))?.focus();
  };

  return (
    <AppModal
      label={`#${path} settings`}
      onOpenChange={onOpenChange}
      open={open}
      size="panel"
      {...(onOpenChangeComplete ? { onOpenChangeComplete } : {})}
    >
      <div className="relative flex min-h-0 flex-1">
        <nav
          aria-label={`#${path} settings`}
          className="flex w-52 shrink-0 flex-col gap-3 overflow-y-auto border-e bg-sidebar p-2 text-sidebar-foreground max-md:w-14"
        >
          <div className="flex h-8 min-w-0 items-center gap-2 px-2 font-semibold text-sm max-md:justify-center max-md:px-0">
            <ChannelIcon
              className="text-(--sidebar-icon-color)"
              kind={info?.membership.kind}
              openTo={info?.membership.openTo}
              visibility={info?.membership.visibility}
            />
            <span className="truncate max-md:sr-only">{path}</span>
          </div>
          <div
            aria-orientation="vertical"
            className="flex flex-col gap-0.5"
            onKeyDown={onKeyDown}
            role="tablist"
          >
            {TABS.map((each) => {
              const Icon = each.icon;
              const selected = each.tab === tab;
              const count =
                each.tab === "members" && info && info.membership.kind === "members"
                  ? info.membership.memberCount
                  : null;
              return (
                <SharedTooltipTrigger
                  key={each.tab}
                  label={each.label}
                  className="md:hidden"
                  side="right"
                  render={
                    <button
                      aria-controls={panelId}
                      aria-selected={selected}
                      className={cn(ROW)}
                      id={tabId(each.tab)}
                      onClick={() => setChannelSettingsTab(each.tab)}
                      role="tab"
                      tabIndex={selected ? 0 : -1}
                      type="button"
                    />
                  }
                >
                  <Icon aria-hidden="true" />
                  <span className="truncate max-md:sr-only">{each.label}</span>
                  {count !== null ? (
                    <span className="ms-auto text-sidebar-muted-foreground text-xs tabular-nums max-md:hidden">
                      {count.toLocaleString("en-US")}
                    </span>
                  ) : null}
                </SharedTooltipTrigger>
              );
            })}
          </div>
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex h-12 shrink-0 items-center gap-3 border-b ps-5 pe-2">
            <h2 className="flex min-w-0 items-center gap-1.5 text-sm">
              <ChannelIcon
                className="text-muted-foreground"
                kind={info?.membership.kind}
                openTo={info?.membership.openTo}
                visibility={info?.membership.visibility}
              />
              <span className="min-w-0 truncate text-muted-foreground">{path}</span>
              <span aria-hidden className="text-muted-foreground">
                /
              </span>
              <span className="shrink-0 font-medium text-foreground">{current.label}</span>
            </h2>
            <div className="ms-auto flex shrink-0 items-center gap-1">
              <AppModalClose />
            </div>
          </header>
          <div
            aria-labelledby={tabId(current.tab)}
            className="min-h-0 flex-1 overflow-y-auto"
            id={panelId}
            role="tabpanel"
          >
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-2 py-5 sm:px-3">
              <RenderErrorBoundary
                fallback={
                  <p className="px-3 text-muted-foreground text-sm sm:px-4">
                    This could not be loaded. Close the popup and try again.
                  </p>
                }
                resetKeys={[path, tab]}
              >
                <Suspense fallback={<RowSkeleton count={4} />}>
                  <ChannelTabBody board={board} path={path} tab={current.tab} />
                </Suspense>
              </RenderErrorBoundary>
            </div>
          </div>
        </div>
      </div>
    </AppModal>
  );
}

function ChannelTabBody({
  board,
  path,
  tab,
}: {
  board: string;
  path: string;
  tab: ChannelSettingsTab;
}) {
  if (tab === "members") return <ChannelMembersTab board={board} path={path} />;
  if (tab === "settings") return <ChannelSettingsTabBody board={board} path={path} />;
  return <ChannelAboutTab board={board} path={path} />;
}
