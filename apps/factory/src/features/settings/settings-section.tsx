// A titled group of settings rows or a table, as on every settings page.
// After t3code@cba2f06 apps/web/src/components/settings/settingsLayout.tsx (SettingsSection),
// without search targets and scopes.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SettingsGroup } from "@birdwatch/factory-ui/src/vendor/t3code/components/settings/SettingsGroup";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import type { LucideIcon } from "lucide-react";
import { type ComponentPropsWithoutRef, type ReactNode, useId } from "react";

export function SettingsSection({
  title,
  description,
  icon,
  headerAction,
  variant = "grouped",
  groupClassName,
  children,
  className,
  ...sectionProps
}: Omit<ComponentPropsWithoutRef<"section">, "title"> & {
  title: string;
  /** One short sentence under the title: what the section is for. */
  description?: ReactNode;
  icon?: ReactNode;
  /** Buttons on the right of the title, such as "New token". */
  headerAction?: ReactNode;
  variant?: "grouped" | "plain";
  groupClassName?: string;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section
      {...sectionProps}
      aria-labelledby={titleId}
      className={cn("flex flex-col gap-2.5", className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-3 sm:px-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2
            className="flex min-h-7 items-center gap-2 font-semibold text-base text-foreground"
            id={titleId}
          >
            {icon}
            {title}
          </h2>
          {description ? (
            <p className="max-w-2xl text-pretty text-muted-foreground text-xs leading-normal">
              {description}
            </p>
          ) : null}
        </div>
        {headerAction ? (
          <div className="flex min-h-7 flex-wrap items-center justify-end gap-2">
            {headerAction}
          </div>
        ) : null}
      </div>
      <SettingsGroup className={groupClassName} variant={variant}>
        {children}
      </SettingsGroup>
    </section>
  );
}

/** An empty list inside a settings group. */
export function SettingsEmpty({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  /** An action, such as the "New token" button. */
  children?: ReactNode;
}) {
  return (
    <Empty className="min-h-0 py-10 md:py-10" size="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon />
        </EmptyMedia>
        <EmptyTitle className="text-sm">{title}</EmptyTitle>
        {description ? (
          <EmptyDescription className="text-xs">{description}</EmptyDescription>
        ) : null}
      </EmptyHeader>
      {children}
    </Empty>
  );
}

/**
 * Class names for a table inside a settings group: muted headers, and outer cells that line up
 * with the rows of other groups. The table follows its own width, not the window's (container
 * queries on `container`): below 40rem the "wide" columns fold into the first cell as a second
 * line and the actions column stays in view; below 30rem every row becomes a card, with the
 * first cell and the actions on top and each other cell a line under them.
 */
export const SETTINGS_TABLE = {
  group: "overflow-hidden",
  /** Wraps the table: its width decides the layout. */
  container: "@container/settings-table",
  table: "@max-[30rem]/settings-table:block",
  header: "@max-[30rem]/settings-table:sr-only",
  body: "@max-[30rem]/settings-table:block",
  head: "h-9 text-muted-foreground first:ps-3 last:pe-3 sm:first:ps-4 sm:last:pe-4",
  row: "hover:bg-muted/30 @max-[30rem]/settings-table:grid @max-[30rem]/settings-table:grid-cols-[minmax(0,1fr)_auto] @max-[30rem]/settings-table:items-center @max-[30rem]/settings-table:gap-x-3 @max-[30rem]/settings-table:gap-y-1.5 @max-[30rem]/settings-table:px-3 @max-[30rem]/settings-table:py-3",
  cell: "py-2.5 first:ps-3 last:pe-3 sm:first:ps-4 sm:last:pe-4 @max-[30rem]/settings-table:min-w-0 @max-[30rem]/settings-table:p-0!",
  /** The first cell. On a card: the top left. */
  main: "@max-[30rem]/settings-table:col-start-1 @max-[30rem]/settings-table:row-start-1",
  /** On a card, a cell becomes a line under the first one. */
  line: "@max-[30rem]/settings-table:col-span-2 @max-[30rem]/settings-table:flex @max-[30rem]/settings-table:items-center @max-[30rem]/settings-table:gap-1.5 @max-[30rem]/settings-table:whitespace-normal",
  /** A column that folds into the first cell below 40rem. */
  wide: "@max-[40rem]/settings-table:hidden",
  /** The folded copy of the wide columns, in the first cell, shown only below 40rem. */
  folded: "@min-[40rem]/settings-table:hidden",
  /** Only on a card: the column's name before its value (the header is hidden there). */
  cardLabel: "hidden text-muted-foreground @max-[30rem]/settings-table:inline",
  /** The actions column: stays in view while a narrow table scrolls; on a card, the top right. */
  actions:
    "w-px @max-[40rem]/settings-table:sticky @max-[40rem]/settings-table:end-0 @max-[40rem]/settings-table:bg-card @max-[30rem]/settings-table:static @max-[30rem]/settings-table:col-start-2 @max-[30rem]/settings-table:row-start-1 @max-[30rem]/settings-table:bg-transparent",
} as const;
