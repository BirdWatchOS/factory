// A key hint inside a button (Create task's Ctrl ↵), in the button's own text colour. Its
// background darkens the button's a little, so the hint keeps the button's contrast or more: a
// lighter one (the text colour at 15%) left white on the dark theme's blue at 3.6:1.
// After t3code@cba2f06 apps/web/src/components/ui/kbd.tsx
import { KbdGroup } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";

export function ButtonKbd({ keys }: { keys: readonly string[] }) {
  return (
    <KbdGroup className="ms-1 hidden sm:inline-flex">
      {keys.map((key) => (
        <kbd
          className="pointer-events-none inline-flex h-5 min-w-5 select-none items-center justify-center rounded px-1 font-medium font-sans text-xs bg-black/20 text-current"
          key={key}
        >
          {key}
        </kbd>
      ))}
    </KbdGroup>
  );
}
