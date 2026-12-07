// The frame every board page shares: the 52px header with a breadcrumb title and the page's
// actions, then the body. After t3code@cba2f06 apps/web/src/components/WorkspacePageHeader.tsx
// and its callers (breadcrumb title, actions on the right, no subtitle).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/WorkspaceBreadcrumb";
import {
  WorkspacePageContainer,
  type WorkspacePageWidth,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "@birdwatch/factory-ui/src/vendor/t3code/components/WorkspacePageHeader";
import { cloneElement, type ReactElement, type ReactNode } from "react";

export interface PageCrumb {
  /** Stable key, e.g. the board name or the route segment. */
  key: string;
  label: ReactNode;
  /**
   * A link element for an earlier crumb, e.g. <Link to="/board/$board" params={{ board }} />.
   * The label becomes its content. The last crumb is the page's title and never links.
   */
  link?: ReactElement<{ className?: string; children?: ReactNode }>;
}

const CRUMB_LINK_CLASS =
  "min-w-0 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2";

function Crumb({ crumb, current }: { crumb: PageCrumb; current: boolean }) {
  const text = <WorkspaceBreadcrumbText>{crumb.label}</WorkspaceBreadcrumbText>;
  if (current) {
    return (
      <WorkspaceBreadcrumbItem current>
        <h1 className="min-w-0 font-medium text-sm">{text}</h1>
      </WorkspaceBreadcrumbItem>
    );
  }
  return (
    <WorkspaceBreadcrumbItem>
      {crumb.link
        ? cloneElement(crumb.link, {
            className: cn(CRUMB_LINK_CLASS, crumb.link.props.className),
            children: text,
          })
        : text}
    </WorkspaceBreadcrumbItem>
  );
}

export function Page({
  crumbs,
  actions,
  border = true,
  scroll = true,
  width,
  className,
  headerClassName,
  bodyClassName,
  children,
}: {
  /** "main / Tasks": earlier crumbs link back; the last one is the page title. */
  crumbs: readonly PageCrumb[];
  /** Buttons on the right of the header, in reading order. */
  actions?: ReactNode;
  /** A line under the header. List pages keep it; the chat page drops it. */
  border?: boolean;
  /** The body scrolls (lists, settings). Off for pages that bring their own scroller. */
  scroll?: boolean;
  /** Wrap the body in the page container: "readable" (max-w-4xl) or "expanded" (max-w-6xl). */
  width?: WorkspacePageWidth;
  className?: string;
  headerClassName?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex h-full min-h-0 min-w-0 flex-1 flex-col", className)}>
      <WorkspacePageHeader className={cn(border && "border-border border-b", headerClassName)}>
        <WorkspaceBreadcrumb ariaLabel="Breadcrumb" className="flex-1">
          {crumbs.map((crumb, index) => (
            <Crumbs crumb={crumb} first={index === 0} key={crumb.key} last={index === crumbs.length - 1} />
          ))}
        </WorkspaceBreadcrumb>
        {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </WorkspacePageHeader>
      <div
        className={cn(
          scroll
            ? "min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
            : "relative flex min-h-0 flex-1 flex-col",
          bodyClassName,
        )}
      >
        {width ? <WorkspacePageContainer width={width}>{children}</WorkspacePageContainer> : children}
      </div>
    </div>
  );
}

function Crumbs({ crumb, first, last }: { crumb: PageCrumb; first: boolean; last: boolean }) {
  return (
    <>
      {first ? null : <WorkspaceBreadcrumbSeparator />}
      <Crumb crumb={crumb} current={last} />
    </>
  );
}
