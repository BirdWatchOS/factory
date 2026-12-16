// The neutral unread line with a red "New" label above the first new message.
// The padding keeps its label inside the row's box, which clips what overflows it.
// After t3code@cba2f06 apps/web/src/components/ui/separator.tsx (stock line).
import { Separator } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/separator";

export function UnreadDivider() {
  return (
    <div className="pt-3 pb-1">
      <Separator aria-label="New messages" className="relative">
        <span className="absolute end-4 -top-2 bg-background px-1.5 text-2xs font-normal text-destructive-foreground">
          New
        </span>
      </Separator>
    </div>
  );
}
