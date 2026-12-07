// The frame every board page shares: a title bar and a scrolling body.
import type { ReactNode } from "react";

export function Page({
  title,
  subtitle,
  actions,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <div className="min-w-0">
          <h1 className="truncate font-semibold text-sm">{title}</h1>
          {subtitle ? <p className="truncate text-muted-foreground text-xs">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}

export function MoreButton({
  shown,
  limit,
  onMore,
}: {
  shown: number;
  limit: number;
  onMore: () => void;
}) {
  if (shown < limit || limit >= 200) return null;
  return (
    <div className="p-4 text-center">
      <button
        type="button"
        className="text-muted-foreground text-sm hover:text-foreground"
        onClick={onMore}
      >
        Show older
      </button>
    </div>
  );
}
