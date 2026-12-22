// Why Send to agent is disabled (run-model.ts sendBlock), as the Send menu and the Agent runs
// dialog show it: the reason, and a link to Settings → Machines when that is where to fix it.
import type { ReactNode } from "react";

import { Link } from "~/lib/router";

import type { SendBlock } from "./run-model";

/** Why Send is disabled, with a link to Settings → Machines when that is where to fix it. */
export function BlockLine({ block, id }: { block: SendBlock; id?: string }): ReactNode {
  return (
    <p
      className="rounded-md bg-warning/10 px-2 py-1.5 text-warning-foreground text-xs"
      id={id}
      role="status"
    >
      {block.text}{" "}
      {block.settings ? (
        <Link className="font-medium underline underline-offset-2" to="/settings/machines">
          Open Settings → Machines
        </Link>
      ) : null}
    </p>
  );
}
