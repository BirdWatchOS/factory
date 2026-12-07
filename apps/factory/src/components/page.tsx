// The frame every board page shares: the 52px header with a breadcrumb title and the page's
// actions, then the body. After t3code@cba2f06 apps/web/src/components/WorkspacePageHeader.tsx
// and its callers (breadcrumb title, actions on the right, no subtitle).
//
// The app shell fills in what every header shares through PageChromeProvider: the history
// buttons before the breadcrumb, room at the end for the right panel toggles (they are fixed to
// the window's top right corner, so they never move with the page), and the reconnecting banner
// under the header. Pages never pass these themselves.
// After t3code@cba2f06 apps/web/src/components/chat/ChatHeader.tsx (pr-24 for the fixed toggles).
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
import { cloneElement, createContext, type ReactElement, type ReactNode, use } from "react";

export interface PageCrumb {
  /** Stable key, e.g. the board name or the route segment. */
  key: string;
  label: ReactNode;
  /**
   * A link element for an earlier crumb, e.g. <Link to="/board/$board" params={{ board }} />.
   * The label becomes its content. The last crumb is the page's title and never links.
   */
  link?: ReactElement<{ className?: string; children?: ReactNode }>;
  /**
   * The last crumb only: wraps its title inside the page's <h1>, such as a menu button that
   * opens the channel's settings.
   */
  renderTitle?: (title: ReactNode) => ReactNode;
}

/** What the app shell adds to every page. */
export interface PageChrome {
  /** Before the breadcrumb, such as the back and forward buttons. */
  leading?: ReactNode;
  /**
   * Leave room at the header's end for the panel toggles fixed at the window's top right. Off
   * while the inline right panel is open: the toggles then sit over the panel's header.
   */
  reserveEnd?: boolean;
  /** Under the header, such as the reconnecting banner. Renders nothing when it has nothing. */
  banner?: ReactNode;
}

const PageChromeContext = createContext<PageChrome>({});

/** Gives every Page below it the shell's header controls. The board layout renders this once. */
export function PageChromeProvider({
  leading,
  reserveEnd,
  banner,
  children,
}: PageChrome & { children: ReactNode }) {
  return <PageChromeContext value={{ leading, reserveEnd, banner }}>{children}</PageChromeContext>;
}

const CRUMB_LINK_CLASS =
  "min-w-0 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2";

function Crumb({ crumb, current }: { crumb: PageCrumb; current: boolean }) {
  const text = <WorkspaceBreadcrumbText>{crumb.label}</WorkspaceBreadcrumbText>;
  if (current) {
    return (
      <WorkspaceBreadcrumbItem current>
        <h1 className="min-w-0 font-medium text-sm">
          {crumb.renderTitle ? crumb.renderTitle(text) : text}
        </h1>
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
  containerClassName,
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
  /**
   * Wrap the body in the page container: "readable" (max-w-4xl), "wide" (max-w-5xl) or
   * "expanded" (max-w-6xl).
   */
  width?: WorkspacePageWidth;
  className?: string;
  headerClassName?: string;
  bodyClassName?: string;
  /** Classes for the page container, when `width` is set (its padding and gaps). */
  containerClassName?: string;
  children: ReactNode;
}) {
  const chrome = use(PageChromeContext);
  return (
    <div className={cn("flex h-full min-h-0 min-w-0 flex-1 flex-col", className)}>
      <WorkspacePageHeader
        className={cn(
          border && "border-border border-b",
          // pr, not pe: it replaces the header's own pr-(--workspace-gutter-end).
          chrome.reserveEnd && "pr-24",
          headerClassName,
        )}
      >
        {chrome.leading ? (
          <div className="-ms-1 flex shrink-0 items-center gap-0.5">{chrome.leading}</div>
        ) : null}
        <WorkspaceBreadcrumb ariaLabel="Breadcrumb" className="flex-1">
          {crumbs.map((crumb, index) => (
            <Crumbs
              crumb={crumb}
              first={index === 0}
              key={crumb.key}
              last={index === crumbs.length - 1}
            />
          ))}
        </WorkspaceBreadcrumb>
        {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </WorkspacePageHeader>
      {chrome.banner}
      <div
        className={cn(
          scroll
            ? "topbar-scroll-fade min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
            : "relative flex min-h-0 flex-1 flex-col",
          bodyClassName,
        )}
      >
        {width ? (
          <WorkspacePageContainer className={containerClassName} width={width}>
            {children}
          </WorkspacePageContainer>
        ) : (
          children
        )}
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
