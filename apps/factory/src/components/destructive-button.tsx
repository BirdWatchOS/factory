// The red button that confirms a destructive step (Delete, Remove), filled so it stands apart from
// Cancel. The copied button's filled red puts white words on red-500 at 3.8:1, below the 4.5:1
// text contrast; this one gives the same button a darker red (red-700, over 5.9:1 also when
// hovered), set through the button's own color token on a box-less wrapper, so the copied button
// keeps its classes (D92).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import type { ComponentProps } from "react";

export function DestructiveButton(props: Omit<ComponentProps<typeof Button>, "variant">) {
  return (
    <span className="contents [--destructive:var(--color-red-700)]">
      <Button {...props} variant="destructive" />
    </span>
  );
}
