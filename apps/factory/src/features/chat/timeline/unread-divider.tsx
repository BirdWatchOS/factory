// The red "New" line above the first message that arrived since you last read the channel.
// The padding keeps its label inside the row's box, which clips what overflows it.
export function UnreadDivider() {
  return (
    <div className="pt-3 pb-1">
      <div
        aria-label="New messages"
        className="relative border-destructive/60 border-t"
        role="separator"
      >
        <span className="absolute end-4 -top-2 bg-background px-1.5 font-semibold text-2xs text-destructive-foreground leading-4">
          New
        </span>
      </div>
    </div>
  );
}
