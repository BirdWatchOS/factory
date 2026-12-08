// After t3code@cba2f06 apps/web/src/components/ui/kbd.tsx
import { KbdGroup } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";

export function ButtonKbd({ keys }: { keys: readonly string[] }) {
  return (
    <KbdGroup className="ms-1 hidden sm:inline-flex">
      {keys.map((key) => (
        <kbd
          className="pointer-events-none inline-flex h-5 min-w-5 select-none items-center justify-center rounded px-1 font-medium font-sans text-xs bg-current/15 text-current"
          key={key}
        >
          {key}
        </kbd>
      ))}
    </KbdGroup>
  );
}
