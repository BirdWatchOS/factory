// Compare (D153): shown only when someone else changed the same lines of a task description while
// this person was editing it. Theirs (the saved text) and Yours (the draft) side by side, words
// added and removed marked; at phone width the dialog fills the window and the two are tabs.
// Nothing is lost whichever way it goes: the other text stays in history.
import { AppModal, AppModalClose } from "@birdwatch/factory-ui/src/components/app-modal";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle-group";
import { type ReactNode, useState } from "react";

import { wordChanges, type WordChange } from "./merge";

/**
 * Words added (marked) and removed (struck through), as plain text that keeps its lines. Screen
 * readers hear "added" and "removed" around each change, which <ins> and <del> alone do not say.
 */
export function WordDiff({ changes, className }: { changes: WordChange[]; className?: string }) {
  return (
    <pre
      className={cn(
        "min-w-0 font-sans text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]",
        className,
      )}
    >
      {changes.map((change, index) =>
        change.kind === "added" ? (
          <ins
            className="rounded-sm bg-success/16 text-foreground no-underline"
            // oxlint-disable-next-line react/no-array-index-key -- a diff's parts have no other identity
            key={index}
          >
            <span className="sr-only">[added: </span>
            {change.text}
            <span className="sr-only">]</span>
          </ins>
        ) : change.kind === "removed" ? (
          <del
            className="rounded-sm bg-destructive/16 text-muted-foreground"
            // oxlint-disable-next-line react/no-array-index-key -- a diff's parts have no other identity
            key={index}
          >
            <span className="sr-only">[removed: </span>
            {change.text}
            <span className="sr-only">]</span>
          </del>
        ) : (
          // oxlint-disable-next-line react/no-array-index-key -- a diff's parts have no other identity
          <span key={index}>{change.text}</span>
        ),
      )}
    </pre>
  );
}

/** Two texts, side by side on wide screens and as tabs on phones. */
export function TwoTexts({
  left,
  right,
  className,
}: {
  left: { label: string; body: ReactNode };
  right: { label: string; body: ReactNode };
  className?: string;
}) {
  const [tab, setTab] = useState<"left" | "right">("left");
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col gap-3", className)}>
      {/* The outline toggles: the segmented ones' grey words on grey fall just short of 4.5:1. */}
      <ToggleGroup
        aria-label="Which text"
        className="sm:hidden"
        onValueChange={(value) => {
          const next = value[0];
          if (next === "left" || next === "right") setTab(next);
        }}
        size="sm"
        value={[tab]}
        variant="outline"
      >
        <ToggleGroupItem value="left">{left.label}</ToggleGroupItem>
        <ToggleGroupItem value="right">{right.label}</ToggleGroupItem>
      </ToggleGroup>
      <div className="grid min-h-0 flex-1 gap-4 sm:grid-cols-2">
        {[
          { key: "left" as const, side: left },
          { key: "right" as const, side: right },
        ].map(({ key, side }) => (
          <section
            aria-label={side.label}
            // Its code blocks' regions are named after it: "Code, ts, Before" (scroll-region.ts).
            data-code-place={side.label}
            className={cn(
              "min-h-0 min-w-0 overflow-y-auto rounded-lg border border-border p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring",
              tab !== key && "max-sm:hidden",
            )}
            key={key}
            // A long text scrolls here: the keyboard reaches it too.
            tabIndex={0}
          >
            {/* Not a heading: a text shown here (the description history's versions) has
                headings of its own at any level, and a heading after them skipped levels. The
                section's name already says which text it is. */}
            <p
              aria-hidden="true"
              className="mb-2 text-xs font-medium text-muted-foreground max-sm:hidden"
            >
              {side.label}
            </p>
            {side.body}
          </section>
        ))}
      </div>
    </div>
  );
}

export function ConflictDialog({
  open,
  onOpenChange,
  who,
  theirs,
  mine,
  onKeepMine,
  onUseTheirs,
  onEditTheirs,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Who saved the other text, by name. */
  who: string;
  theirs: string;
  mine: string;
  onKeepMine: () => void;
  onUseTheirs: () => void;
  onEditTheirs: () => void;
}) {
  return (
    <AppModal label="Compare descriptions" onOpenChange={onOpenChange} open={open} size="panel">
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">Compare</h2>
          <p className="text-xs text-muted-foreground">
            {who} changed the same lines while you were editing.
          </p>
        </div>
        <AppModalClose />
      </header>
      <div className="flex min-h-0 flex-1 flex-col p-4">
        <TwoTexts
          left={{ label: "Theirs", body: <WordDiff changes={wordChanges(mine, theirs)} /> }}
          right={{ label: "Yours", body: <WordDiff changes={wordChanges(theirs, mine)} /> }}
        />
      </div>
      <footer className="flex flex-wrap justify-end gap-2 border-t border-border px-4 py-3">
        <Button onClick={onEditTheirs} type="button" variant="ghost">
          Edit theirs
        </Button>
        <Button onClick={onUseTheirs} type="button" variant="outline">
          Use theirs
        </Button>
        <Button onClick={onKeepMine} type="button">
          Keep mine
        </Button>
      </footer>
    </AppModal>
  );
}
