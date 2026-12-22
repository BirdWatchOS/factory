// The frame every board page shares: the 52px header with a breadcrumb title and the page's
// actions, then the body. After t3code@cba2f06 apps/web/src/components/WorkspacePageHeader.tsx
// and its callers (breadcrumb title, actions on the right, no subtitle).
//
// The app shell fills in what every header shares through PageChromeProvider: the history
// buttons before the breadcrumb, the uploads' status before the page actions, panel toggles
// after them, and the reconnecting banner under the header. Pages never pass these themselves. Every page also shows the new
// version bar under the header once the tab is out of date (components/new-version-bar.tsx).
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
import {
  cloneElement,
  createContext,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  use,
} from "react";

import { NewVersionBar } from "./new-version-bar";

export interface PageCrumb {
  /** Stable key, e.g. the board name or the route segment. */
  key: string;
  label: ReactNode;
  /** Keep channel path segments together, without breadcrumb spacing. */
  joinPrevious?: boolean;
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
   * Before the page actions, such as the uploads' status. It gives up its room before the page's
   * title is cut, so a phone keeps the whole title while an upload runs.
   */
  status?: ReactNode;
  /** Global layout toggles, grouped after page actions. */
  controls?: ReactNode;
  /** Under the header, such as the reconnecting banner. Renders nothing when it has nothing. */
  banner?: ReactNode;
}

const PageChromeContext = createContext<PageChrome>({});

/** Gives every Page below it the shell's header controls. The board layout renders this once. */
export function PageChromeProvider({
  leading,
  status,
  controls,
  banner,
  children,
}: PageChrome & { children: ReactNode }) {
  return (
    <PageChromeContext value={{ leading, status, controls, banner }}>{children}</PageChromeContext>
  );
}

/** The uploads' status slot in the header. The narrow breakpoints match UploadStatus's label. */
const PAGE_STATUS_CLASS =
  "hidden h-8 min-w-0 shrink-[1000] flex-wrap items-center justify-end overflow-hidden has-[button]:flex max-sm:-mx-1 max-sm:shrink-0 @max-3xl/page-header:-mx-1 @max-3xl/page-header:shrink-0";

const CRUMB_LINK_CLASS =
  "min-w-0 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2";

function Crumb({
  crumb,
  current,
  hideOnMobile,
}: {
  crumb: PageCrumb;
  current: boolean;
  hideOnMobile: boolean;
}) {
  const text = <WorkspaceBreadcrumbText>{crumb.label}</WorkspaceBreadcrumbText>;
  if (current) {
    return (
      <WorkspaceBreadcrumbItem current>
        <h1 className="min-w-0 font-medium text-sm leading-4.5">
          {crumb.renderTitle ? crumb.renderTitle(text) : text}
        </h1>
      </WorkspaceBreadcrumbItem>
    );
  }
  return (
    <WorkspaceBreadcrumbItem className={hideOnMobile ? "max-sm:hidden" : undefined}>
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
  scroll = true,
  topFade = true,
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
  /** The body scrolls (lists, settings). Off for pages that bring their own scroller. */
  scroll?: boolean;
  /** Turn off the top scroll fade when the body has sticky headings. */
  topFade?: boolean;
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
    <div className={cn("flex h-full min-h-0 min-w-0 flex-1 flex-col", className)} data-page="">
      {/* A size container, so header controls can drop their words where the title needs room. */}
      <WorkspacePageHeader className={cn("@container/page-header", headerClassName)}>
        {chrome.leading ? (
          <div className="-ms-1 flex shrink-0 items-center gap-1">{chrome.leading}</div>
        ) : null}
        {/* Sized from its words (not from zero), so the status beside it shrinks first. */}
        <WorkspaceBreadcrumb ariaLabel="Breadcrumb" className="flex-[1_1_auto] [&>ol]:gap-0">
          {crumbs.map((crumb, index) => (
            <Crumbs
              crumb={crumb}
              first={index === 0}
              key={crumb.key}
              last={index === crumbs.length - 1}
              second={index === 1}
            />
          ))}
        </WorkspaceBreadcrumb>
        {chrome.status ? (
          // Shown while it has a button. In a wide header, when the title needs the room, the
          // button with its words wraps onto a second line that is cut off, so it goes whole
          // instead of half. In a narrow one (a phone, or beside the right panel) the button is
          // its icon and count and never gives way: it stays whole and clickable, and the title
          // gives up the little room it needs, chevron first. The negative margins take back part of
          // the header's 12px gaps, which the ghost button's own padding already gives.
          // data-page-status: lib/toast-place.ts keeps toasts clear of it.
          <div className={PAGE_STATUS_CLASS} data-page-status="">
            <span aria-hidden="true" className="h-8 w-0" />
            {chrome.status}
          </div>
        ) : null}
        {actions || chrome.controls ? (
          // data-page-actions: lib/toast-place.ts places toasts beside them.
          <div className="flex shrink-0 items-center gap-1" data-page-actions="">
            {actions ? <div className="flex items-center gap-1">{actions}</div> : null}
            {chrome.controls}
          </div>
        ) : null}
      </WorkspacePageHeader>
      <NewVersionBar />
      {chrome.banner}
      <div
        style={topFade ? undefined : ({ "--scroll-fade-t-size": "0px" } as CSSProperties)}
        className={cn(
          scroll
            ? "header-scroll-fade min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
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

function Crumbs({
  crumb,
  first,
  last,
  second,
}: {
  crumb: PageCrumb;
  first: boolean;
  last: boolean;
  second: boolean;
}) {
  return (
    <>
      {first ? null : (
        <WorkspaceBreadcrumbSeparator
          className={cn(!crumb.joinPrevious && "mx-2 sm:mx-3", second && "max-sm:hidden")}
        />
      )}
      <Crumb crumb={crumb} current={last} hideOnMobile={first && !last} />
    </>
  );
}
