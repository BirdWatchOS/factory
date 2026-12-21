// One quiet line of a task's history in its chat, as Linear shows its activity: the person's
// avatar, then muted 13px text, "Maya set priority to High · 2h". A collapsed run of status
// changes ("Maya changed status 4 times") opens to list them (task-history.ts).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { ChevronRightIcon } from "lucide-react";
import { useId, useState } from "react";

import { authorDisplay } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { RelativeTime } from "~/components/time";
import { useActorNames } from "~/features/chat/queries";
import { actorName } from "~/lib/board";

import { collapsedWords, type HistoryEntry, historyWords, type TaskEvent } from "./task-history";

const LINE = "min-w-0 flex-1 text-[13px] leading-5 text-muted-foreground";

function Who({ actor }: { actor: string }) {
  const names = useActorNames();
  return <span className="font-medium text-foreground/80">{authorDisplay(actor, names).name}</span>;
}

/** "Maya changed status from Todo to In Progress", or a whole line for a change nobody made. */
function Sentence({ event }: { event: TaskEvent }) {
  const names = useActorNames();
  const words = historyWords(event, (actor) => names.get(actor) ?? actorName(actor));
  if (!words) return null;
  const by = event.by?.actor ?? null;
  return words.system || by === null ? (
    <>{words.sentence}</>
  ) : (
    <>
      <Who actor={by} /> {words.sentence}
    </>
  );
}

function Time({ at }: { at: number }) {
  return (
    <>
      {" · "}
      <RelativeTime at={at} />
    </>
  );
}

export function TaskHistoryRow({ entry }: { entry: HistoryEntry }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const avatar = entry.by ? (
    <Avatar actor={entry.by} className="mt-0.5" size="2xs" />
  ) : (
    <span aria-hidden="true" className="size-4 shrink-0" />
  );
  const [first] = entry.events;
  if (!first) return null;
  if (entry.events.length === 1) {
    return (
      <div className="flex items-start gap-2 py-0.5" data-task-history="">
        {avatar}
        <p className={LINE}>
          <Sentence event={first} />
          <Time at={entry.at} />
        </p>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2 py-0.5" data-task-history="">
      {avatar}
      <div className={LINE}>
        <button
          aria-controls={open ? listId : undefined}
          aria-expanded={open}
          className="inline-flex max-w-full items-center gap-1 rounded-sm text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setOpen(!open)}
          type="button"
        >
          <ChevronRightIcon
            aria-hidden="true"
            className={cn("size-3 shrink-0 transition-transform", open && "rotate-90")}
          />
          <span className="min-w-0">
            {entry.by ? <Who actor={entry.by} /> : null} {collapsedWords(entry)}
          </span>
        </button>
        <Time at={entry.at} />
        {open ? (
          <ul className="mt-0.5 flex flex-col gap-0.5 ps-4" id={listId}>
            {entry.events.map((event) => (
              <li key={event.seq}>
                <Sentence event={event} />
                <Time at={event.at} />
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
