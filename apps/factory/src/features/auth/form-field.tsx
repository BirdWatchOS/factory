// A labelled form field: label (with an optional action such as "Forgot password?"), the
// control, then one line under it: the error when there is one, otherwise the hint. A failed
// submit moves focus to the first invalid field, so a screen reader reads its error.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Label } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/label";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

/**
 * For a form whose submit can fail on a field: put `formRef` on the form and call
 * `focusFirstInvalid()` with the state change that marks the field. After that render, focus
 * moves to the first control with aria-invalid, and its error line is read with it.
 */
export function useFocusFirstInvalid(): {
  formRef: RefObject<HTMLFormElement | null>;
  focusFirstInvalid: () => void;
} {
  const formRef = useRef<HTMLFormElement>(null);
  const [request, setRequest] = useState(0);
  // The invalid marks exist only after the render that follows the failed submit.
  useEffect(() => {
    if (request === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [request]);
  return { formRef, focusFirstInvalid: () => setRequest((count) => count + 1) };
}

/** The aria attributes that tie a control to its hint or error line. */
export function fieldAria(
  id: string,
  { error, hint }: { error?: ReactNode; hint?: ReactNode },
): { "aria-invalid"?: true; "aria-describedby"?: string } {
  if (error) return { "aria-invalid": true, "aria-describedby": `${id}-error` };
  if (hint) return { "aria-describedby": `${id}-hint` };
  return {};
}

export function FormField({
  id,
  label,
  action,
  hint,
  hintMet = false,
  error,
  className,
  children,
}: {
  /** The control's id. The hint and error lines use `<id>-hint` and `<id>-error`. */
  id: string;
  label: ReactNode;
  /** A small link or button at the end of the label line. */
  action?: ReactNode;
  hint?: ReactNode;
  /** The hint's rule is met: it turns green. */
  hintMet?: boolean;
  error?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className="flex min-h-4 items-center justify-between gap-3">
        <Label htmlFor={id}>{label}</Label>
        {action}
      </div>
      {children}
      {error ? (
        <p className="text-destructive-foreground text-xs leading-4" id={`${id}-error`}>
          {error}
        </p>
      ) : hint ? (
        <p
          className={cn(
            "text-xs leading-4 transition-colors",
            hintMet ? "text-success-foreground" : "text-muted-foreground",
          )}
          id={`${id}-hint`}
        >
          {hint}
        </p>
      ) : null}
    </div>
  );
}
