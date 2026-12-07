// One setting: a title and a description on the left, its control on the right. Below 32rem of
// row width the control moves under the text.
// After t3code@cba2f06 apps/web/src/components/settings/settingsLayout.tsx (SettingsRow), without
// scopes, inheritance and reset buttons.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

export function SettingsRow({
  title,
  description,
  status,
  control,
  children,
  className,
  ...rowProps
}: Omit<ComponentPropsWithoutRef<"div">, "title"> & {
  title: ReactNode;
  description?: ReactNode;
  /** A small line under the description, such as "Last changed 3d ago". */
  status?: ReactNode;
  control?: ReactNode;
  /** Content under the row, full width (a form, a set of tiles). */
  children?: ReactNode;
}) {
  return (
    <div
      {...rowProps}
      className={cn(
        "@container/settings-row px-3 sm:px-4",
        children ? "pt-3 pb-4" : "py-3",
        className,
      )}
      data-slot="settings-row"
    >
      <div className="flex flex-col gap-3 @min-[32rem]/settings-row:grid @min-[32rem]/settings-row:grid-cols-[minmax(0,1fr)_auto] @min-[32rem]/settings-row:items-center @min-[32rem]/settings-row:gap-8">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-h-5 items-center gap-1.5">
            <h3 className="font-medium text-foreground text-sm">{title}</h3>
          </div>
          {description ? (
            <p className="max-w-2xl text-pretty text-muted-foreground text-xs leading-normal">
              {description}
            </p>
          ) : null}
          {status ? <div className="pt-0.5 text-muted-foreground text-xs">{status}</div> : null}
        </div>
        {control ? (
          <div className="flex w-full min-w-0 shrink-0 items-center gap-2 @min-[32rem]/settings-row:w-auto @min-[32rem]/settings-row:justify-end">
            {control}
          </div>
        ) : null}
      </div>
      {children ? <div className="mt-3">{children}</div> : null}
    </div>
  );
}
