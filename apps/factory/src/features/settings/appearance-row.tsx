// System, Light or Dark, as three tiles with a small picture of each.
// After t3code@cba2f06 apps/web/src/components/settings/ThemeSettings.tsx (renderModeTiles,
// ThemeWireframe).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";

import { type Theme, useAppearance } from "~/lib/theme";

const MODES: readonly { theme: Theme; label: string; name: string }[] = [
  { theme: "system", label: "System", name: "Follow the system appearance" },
  { theme: "light", label: "Light", name: "Use light mode" },
  { theme: "dark", label: "Dark", name: "Use dark mode" },
];

// A tiny window: a sidebar, a title bar and a few lines of text.
function Wireframe({ tone, className }: { tone: "light" | "dark"; className?: string }) {
  const { resolvedTheme } = useAppearance();
  const inverted = tone !== resolvedTheme;
  return (
    <div
      aria-hidden="true"
      className={cn(
        "flex h-full w-full overflow-hidden",
        inverted ? "bg-foreground" : "bg-background",
        className,
      )}
    >
      <div
        className={cn(
          "flex w-1/3 flex-col gap-1 border-e p-1.5",
          inverted ? "border-background/10 bg-background/5" : "border-border bg-muted",
        )}
      >
        <div
          className={cn(
            "h-1.5 w-3/4 rounded-full",
            inverted ? "bg-background/25" : "bg-foreground/25",
          )}
        />
        <div
          className={cn(
            "h-1.5 w-1/2 rounded-full",
            inverted ? "bg-background/15" : "bg-foreground/15",
          )}
        />
        <div
          className={cn(
            "h-1.5 w-2/3 rounded-full",
            inverted ? "bg-background/15" : "bg-foreground/15",
          )}
        />
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-1.5">
        <div
          className={cn(
            "h-1.5 w-1/2 rounded-full",
            inverted ? "bg-background/30" : "bg-foreground/30",
          )}
        />
        <div
          className={cn(
            "h-1.5 w-5/6 rounded-full",
            inverted ? "bg-background/15" : "bg-foreground/15",
          )}
        />
        <div
          className={cn(
            "h-1.5 w-2/3 rounded-full",
            inverted ? "bg-background/15" : "bg-foreground/15",
          )}
        />
        <div className="mt-auto flex justify-end">
          <div className="h-2 w-1/3 rounded-full bg-primary" />
        </div>
      </div>
    </div>
  );
}

function Preview({ theme }: { theme: Theme }) {
  if (theme !== "system") return <Wireframe tone={theme} />;
  return (
    <div className="relative h-full w-full">
      <Wireframe className="absolute inset-0 [clip-path:inset(0_50%_0_0)]" tone="light" />
      <Wireframe className="absolute inset-0 [clip-path:inset(0_0_0_50%)]" tone="dark" />
    </div>
  );
}

export function AppearanceTiles() {
  const { theme, setTheme } = useAppearance();
  return (
    <div aria-label="Appearance" className="grid w-full max-w-lg grid-cols-3 gap-3" role="group">
      {MODES.map((mode) => {
        const active = theme === mode.theme;
        return (
          <button
            aria-label={mode.name}
            aria-pressed={active}
            className={cn(
              "flex cursor-pointer flex-col items-stretch gap-1.5 rounded-xl border p-2 outline-none transition-colors focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-7 focus-visible:outline-foreground/60",
              active
                ? "border-transparent bg-accent/30 ring-2 ring-inset ring-ring"
                : "border-border/70 bg-card/60 hover:bg-accent/10",
            )}
            key={mode.theme}
            onClick={() => setTheme(mode.theme)}
            type="button"
          >
            <div className="h-16 overflow-hidden rounded-md border border-border/60 sm:h-20">
              <Preview theme={mode.theme} />
            </div>
            <span
              className={cn(
                "flex items-center justify-center text-xs font-medium",
                active ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {mode.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
