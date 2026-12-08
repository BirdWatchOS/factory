// A group's header in the task list: its name and count.
// After t3code@cba2f06 apps/web/src/components/pullRequest/PullRequestListGroups.tsx.
import { CountTotal } from "~/components/count-badge";

export function TaskGroupHeader({
  id,
  label,
  count,
}: {
  /** The heading's id, for the group's aria-labelledby. */
  id: string;
  label: string;
  count: number;
}) {
  return (
    // Sticks just below the page's top scroll fade, so a stuck header is never faded out.
    <div className="sticky top-[var(--workspace-titlebar-scroll-fade-height)] z-10 h-7 border-b border-border/60 bg-card">
      <div className="flex h-full items-center gap-2 bg-muted dark:bg-accent/40 px-3 text-xs font-semibold leading-4 text-muted-foreground">
        <h2 className="shrink-0 font-semibold" id={id}>
          {label}
        </h2>
        <CountTotal className="shrink-0 text-muted-foreground" count={count} />
      </div>
    </div>
  );
}
