// A deleted root that still has replies keeps its place in the timeline, so its thread can be
// opened, but shows only that it was deleted.
import { Trash2Icon } from "lucide-react";

/** Takes the avatar's place on a deleted row. */
export function DeletedAvatar() {
  return (
    <span
      aria-hidden="true"
      className="grid size-8 place-items-center rounded-full bg-muted text-muted-foreground"
    >
      <Trash2Icon className="size-4" />
    </span>
  );
}

/** Takes the text's place on a deleted row. */
export function DeletedBody() {
  return (
    <p className="flex items-center gap-1.5 text-muted-foreground text-sm italic">
      <Trash2Icon aria-hidden="true" className="size-3.5" />
      This message was deleted.
    </p>
  );
}
