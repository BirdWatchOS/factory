import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ListTodoIcon, MessagesSquareIcon, UnlinkIcon } from "lucide-react";

import { TaskStateGlyph } from "~/components/task-state";
import { taskSearch, threadSearch } from "~/lib/navigation";
import { rootTitle } from "../search/root-target";
import { activityTitleQuery } from "./queries";
import type { ActivityRoot, StoryLink } from "./story-links";

/** Skip the read when a loaded activity page already names this end of the link. */
function useLinkedRoot(board: string, id: string, known: ActivityRoot | undefined) {
  const { data } = useQuery(activityTitleQuery(board, id, known?.title ?? null));
  return {
    title: known
      ? rootTitle({
          title: known.title,
          text: known.excerpt,
          kind: known.kind ?? (known.task ? "task" : "thread"),
        })
      : data
        ? rootTitle(data.root)
        : `#${id}`,
    task: known
      ? known.kind === "task" || (known.kind === undefined && Boolean(known.task))
      : data?.root.channel === null,
    state: known?.state ?? known?.task?.state ?? data?.root.task?.state,
  };
}

export function StoryLinkChip({
  board,
  link,
  known,
}: {
  board: string;
  link: StoryLink;
  known?: ActivityRoot;
}) {
  const root = useLinkedRoot(board, link.id, known);
  return (
    <Link
      search={(root.task ? taskSearch : threadSearch)(link.id)}
      to="."
      className="relative z-10 inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-sm text-xs leading-4.5 text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {link.removed ? (
        <>
          <UnlinkIcon aria-hidden="true" className="size-3 shrink-0" />
          <span className="shrink-0">Unlinked from</span>
        </>
      ) : (
        <span className="sr-only">Linked to</span>
      )}
      {root.task ? (
        root.state ? (
          <TaskStateGlyph state={root.state} tooltip={false} className="size-3" />
        ) : (
          <ListTodoIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
        )
      ) : (
        <MessagesSquareIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
      )}
      <span
        className={cn(
          "max-w-80 truncate",
          link.removed && "line-through decoration-muted-foreground/60",
        )}
      >
        {root.title}
      </span>
    </Link>
  );
}
