// The frame for pages people see without the app around them: sign-in, invitations and password
// resets. A centered card with our mark, a title and a short description. A full-card
// message takes focus on its title when it appears, so a screen reader reads the new state.
// After t3code@cba2f06 apps/web/src/components/ui/standalone-page.tsx (our mark, not theirs).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import type { LucideIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

import { FactoryMark } from "~/components/brand";

export function StandalonePage({
  children,
  width = "default",
}: {
  children: ReactNode;
  width?: "default" | "wide";
}) {
  return (
    <main
      className="flex min-h-dvh items-center-safe justify-center overflow-y-auto bg-background px-4 py-10 text-foreground outline-none sm:px-6"
      id="main"
      tabIndex={-1}
    >
      <section
        className={cn(
          "dialog-glass w-full rounded-2xl border p-6",
          width === "wide" ? "max-w-lg" : "max-w-96",
        )}
      >
        {children}
      </section>
    </main>
  );
}

export function StandalonePageHeader({
  context,
  title,
  description,
}: {
  /** Small text on the right of the mark, such as the email being invited. */
  context?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
}) {
  return (
    <header>
      <div className="flex items-center justify-between gap-3 text-muted-foreground">
        <FactoryMark />
        {context ? <span className="min-w-0 truncate text-xs leading-4">{context}</span> : null}
      </div>
      <h1 className="mt-6 text-balance font-semibold text-xl leading-tight">{title}</h1>
      {description ? (
        <p className="mt-2 w-full max-w-none text-sm leading-5 text-muted-foreground [text-wrap:wrap]">
          {description}
        </p>
      ) : null}
    </header>
  );
}

const TONES = {
  default: "bg-muted text-foreground",
  success: "bg-success/12 text-success-foreground",
  warning: "bg-warning/12 text-warning-foreground",
  error: "bg-destructive/10 text-destructive-foreground",
} as const;

/**
 * A full-card state instead of a form: an expired link, a used invitation, "check your email".
 * The actions sit at the bottom, the main one first. Its title takes focus when it appears: the
 * form it replaces is gone, and focus would otherwise fall to the page.
 */
export function StandaloneMessage({
  icon: Icon,
  tone = "default",
  title,
  description,
  status = false,
  children,
}: {
  icon: LucideIcon;
  tone?: keyof typeof TONES;
  title: ReactNode;
  description: ReactNode;
  /** A state that is still working, such as "Signing you in": a polite live region. */
  status?: boolean;
  /** The buttons or links that lead on. */
  children?: ReactNode;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  // Moves focus to the new state's title, so it is read and Tab starts from here.
  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div role={status ? "status" : undefined}>
      <FactoryMark />
      <div
        aria-hidden="true"
        className={cn("mt-6 flex size-10 items-center justify-center rounded-xl", TONES[tone])}
      >
        <Icon className="size-5" />
      </div>
      <h1
        className="mt-4 text-balance font-semibold text-xl leading-tight outline-none"
        ref={titleRef}
        tabIndex={-1}
      >
        {title}
      </h1>
      <div className="mt-2 w-full max-w-none text-sm leading-5 text-muted-foreground [text-wrap:wrap]">
        {description}
      </div>
      {children ? <div className="mt-6 flex flex-col gap-2">{children}</div> : null}
    </div>
  );
}

/** The small print under a form, such as "No account? Ask a board owner to invite you." */
export function StandaloneFooter({ children }: { children: ReactNode }) {
  return <p className="mt-6 text-center text-muted-foreground text-xs leading-4">{children}</p>;
}
