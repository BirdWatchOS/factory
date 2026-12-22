"use client";
// The file page, /files/<id>: one file at full size at an address that never expires. Reloading
// it, bookmarking it or pasting it to a teammate works for anyone who can read the file, where an
// S3 link would show S3's "Request has expired" page after 5 minutes. Its data is files.describe:
// the file and the newest live message carrying it that the signed-in person can read. A file
// that is missing, deleted or hidden says "This file doesn't exist or you can't see it.".
//
// The header names the file's type and size, who shared it, where and when, with Open in thread
// (the board with that thread or task open and the message highlighted), Download and Copy link
// (this page's address). The body shows the file by its kind: a PDF in the browser's viewer
// (pdf-frame.tsx), an image with zoom and the background switch for transparent images, video and
// audio in the same players as in messages, only larger, text in the full text view
// (text-view.tsx), and any other file as a large card with Download. The page listens to the
// file's board, so a deleted message or a preview made meanwhile shows without a reload.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { ATTACHMENT_ID } from "@birdwatch/factory-backend/lib/fileRules";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import {
  DownloadIcon,
  LinkIcon,
  MessageSquareTextIcon,
  ZoomInIcon,
  ZoomOutIcon,
  ScanIcon,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import {
  type ReactZoomPanPinchRef,
  TransformComponent,
  TransformWrapper,
} from "react-zoom-pan-pinch";

import { authorDisplay } from "~/components/actor-name";
import { CopyButton } from "~/components/copy-button";
import { NoProfile } from "~/components/no-profile";
import { NotFound } from "~/components/not-found";
import { Page, type PageCrumb } from "~/components/page";
import { RelativeTime } from "~/components/time";
import { boardQuery } from "~/data/board-query";
import { DIRECT_MESSAGE_PARAM, DIRECT_ROUTE, isDirectKey } from "~/features/direct/paths";
import { readLastChannel } from "~/shell/last-channel";
import { LiveUpdates } from "~/data/live-updates";
import { q } from "~/data/queries";
import { api, type FunctionReturnType } from "~/lib/api";
import { errorCode } from "~/lib/board";
import { Link, type Target, useParams } from "~/lib/router";
import { NavigationProgress } from "~/shell/navigation-progress";

import { AudioAttachment } from "./audio-attachment";
import { attachmentKind, FILE_ICONS, fileIconName, formatFileSize, typeLabel } from "./file-icons";
import { downloadUrl, type FileView } from "./file-urls";
import { type Backdrop, BACKDROP_LABEL, nextBackdrop, ViewerImage } from "./media-viewer";
import { viewerKeyAction } from "./media-viewer-store";
import { PdfFrame } from "./pdf-frame";
import { TextView } from "./text-view";
import { VideoAttachment } from "./video-attachment";

export type FileDescription = FunctionReturnType<typeof api.files.describe>;
type FileMessage = NonNullable<FileDescription["message"]>;

/** What the page says when the file is missing, deleted or hidden from the person. */
export const FILE_NOT_FOUND = "This file doesn't exist or you can't see it.";

/** Whether an error from files.describe means "missing or hidden", shown in the page. */
export function isFileNotFound(error: unknown): boolean {
  return errorCode(error) === "file_not_found";
}

/** The working board a direct message's file page opens its conversation on: the last one. */
function homeBoard(): string {
  return readLastChannel()?.board ?? "main";
}

/**
 * Where Open in thread goes: the thread (or task) with the message highlighted, or for a file in
 * a direct message, its conversation (on the board you were last on).
 */
export function messageTarget(board: string, message: FileMessage, home = homeBoard()): Target {
  if (isDirectKey(board)) {
    return {
      to: DIRECT_ROUTE,
      params: { board: home, key: board },
      search: { [DIRECT_MESSAGE_PARAM]: Number(message.id) },
    };
  }
  const search = { message: Number(message.id) };
  return message.channel === null
    ? {
        to: "/board/$board/tasks",
        params: { board },
        search: { task: Number(message.root), ...search },
      }
    : {
        to: "/board/$board/c/$",
        params: { board, _splat: message.channel },
        search: { thread: Number(message.root), ...search },
      };
}

/** "in #general", "in Tasks" for the task scope, or "in a direct message". */
export function placeText(channel: string | null, direct = false): string {
  if (direct) return "in a direct message";
  return channel === null ? "in Tasks" : `in #${channel}`;
}

/** The page's own address, as Copy link copies it. */
export function filePageAddress(origin: string, id: string): string {
  return `${origin}/files/${encodeURIComponent(id)}`;
}

export function FilePage() {
  const id = useParams().id ?? "";
  const { data: me } = useSuspenseQuery(q.me());
  if (!me) return <NoProfile />;
  return ATTACHMENT_ID.test(id) ? <DescribedFile id={id} key={id} /> : <MissingFile />;
}

/** The page's frame: the shared top bar with the breadcrumb, then the body. */
function Frame({ crumbs, children }: { crumbs: PageCrumb[]; children: ReactNode }) {
  return (
    <main className="flex h-dvh min-h-0 flex-col outline-none" id="main" tabIndex={-1}>
      <NavigationProgress />
      <Page crumbs={crumbs} scroll={false}>
        {children}
      </Page>
    </main>
  );
}

function MissingFile() {
  return (
    <Frame crumbs={[{ key: "file", label: "File not found" }]}>
      <NotFound description={FILE_NOT_FOUND} title="File not found" />
    </Frame>
  );
}

function DescribedFile({ id }: { id: string }) {
  const described = useQuery({
    ...boardQuery(api.files.describe, { id }),
    // Missing or hidden shows in the page; anything else goes to the error screen (error.tsx).
    throwOnError: (error) => !isFileNotFound(error),
    retry: (count, error) => !isFileNotFound(error) && count < 2,
  });
  const data = described.data;
  const name = data?.file.name ?? null;
  // The tab shows the file's name.
  useEffect(() => {
    if (name !== null) document.title = `${name} · Factory`;
  }, [name]);

  if (described.isError && isFileNotFound(described.error)) return <MissingFile />;
  if (!data) {
    return (
      <Frame crumbs={[{ key: "file", label: "File" }]}>
        <div aria-busy="true" className="flex flex-1 items-center justify-center">
          <Spinner />
        </div>
      </Frame>
    );
  }
  return <ShownFile data={data} />;
}

function crumbsOf(data: FileDescription): PageCrumb[] {
  const crumbs: PageCrumb[] = [];
  const { board, message, file } = data;
  if (board !== null && isDirectKey(board)) {
    // A direct message's file: only its conversation, never a working board.
    if (message)
      crumbs.push({
        key: "direct",
        label: "Direct message",
        link: <Link {...messageTarget(board, message)} />,
      });
  } else if (board !== null) {
    crumbs.push({
      key: "board",
      label: board,
      link: <Link params={{ board }} to="/board/$board" />,
    });
    if (message) {
      crumbs.push(
        message.channel === null
          ? {
              key: "tasks",
              label: "Tasks",
              link: <Link params={{ board }} to="/board/$board/tasks" />,
            }
          : {
              key: "channel",
              label: `# ${message.channel}`,
              link: <Link params={{ board, _splat: message.channel }} to="/board/$board/c/$" />,
            },
      );
    }
  }
  crumbs.push({ key: "file", label: file.name });
  return crumbs;
}

function ShownFile({ data }: { data: FileDescription }) {
  const { file, board, message } = data;
  return (
    <>
      {/* The file's board stays live: a deleted message or a finished preview shows at once. */}
      <LiveUpdates board={board} />
      <Frame crumbs={crumbsOf(data)}>
        <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-3 p-3 sm:p-4">
          <FileHeader board={board} file={file} message={message} />
          <FileBody file={file} />
        </div>
      </Frame>
    </>
  );
}

function useNames(board: string | null): ReadonlyMap<string, string> {
  const { data } = useQuery({
    // Everyone, for a direct message's file: its board has no people list of its own.
    ...q.mentionables(board === null || isDirectKey(board) ? undefined : board),
    select: (list) => new Map(list.map((m) => [m.actor, m.name])),
  });
  return data ?? EMPTY_NAMES;
}

const EMPTY_NAMES: ReadonlyMap<string, string> = new Map();

function FileHeader({
  file,
  board,
  message,
}: {
  file: FileView;
  board: string | null;
  message: FileMessage | null;
}) {
  const names = useNames(board);
  const Icon = FILE_ICONS[fileIconName(file)];
  return (
    <header className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <Icon aria-hidden="true" className="size-5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm text-foreground">
          {typeLabel(file)} · {formatFileSize(file.size)}
        </span>
        {message ? (
          <span className="text-xs text-muted-foreground" data-file-shared="">
            Shared by {authorDisplay(message.author.actor, names).name}{" "}
            {placeText(message.channel, board !== null && isDirectKey(board))} ·{" "}
            <RelativeTime at={message.createdAt} />
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {board !== null && message ? (
          <Button render={<Link {...messageTarget(board, message)} />} size="sm" variant="outline">
            <MessageSquareTextIcon aria-hidden="true" />
            {isDirectKey(board) ? "Open in conversation" : "Open in thread"}
          </Button>
        ) : null}
        <Button
          render={<a download={file.name} href={downloadUrl(file.id)} />}
          size="sm"
          variant="outline"
        >
          <DownloadIcon aria-hidden="true" />
          Download
        </Button>
        <CopyButton
          icon={LinkIcon}
          label="Copy link to this file"
          size="sm"
          value={() => filePageAddress(window.location.origin, file.id)}
          variant="outline"
        >
          Copy link
        </CopyButton>
      </div>
    </header>
  );
}

function FileBody({ file }: { file: FileView }) {
  const kind = attachmentKind(file);
  if (kind === "pdf") return <PdfFrame file={file} />;
  if (kind === "text") return <TextView file={file} />;
  if (kind === "image") return <ImageStage file={file} />;
  if (kind === "video") {
    return (
      <div className="flex min-h-0 flex-1 items-start justify-center overflow-y-auto">
        <VideoAttachment file={file} large />
      </div>
    );
  }
  if (kind === "audio") {
    return (
      <div className="flex justify-center">
        <AudioAttachment file={file} large />
      </div>
    );
  }
  return <LargeCard file={file} />;
}

/**
 * An image at full size: the original (up to 20 MB, else the preview), as the viewer shows it,
 * on a black stage. Zoom with the wheel, a pinch, a double click or the buttons, up to 8x, and
 * drag to pan; with the stage focused, + or = zooms in, - out and 0 fits.
 */
function ImageStage({ file }: { file: FileView }) {
  const zoom = useRef<ReactZoomPanPinchRef>(null);
  const [backdrop, setBackdrop] = useState<Backdrop>("dark");
  const { next, Icon: BackdropIcon } = nextBackdrop(backdrop);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const action = viewerKeyAction(event);
    if (action === "zoomIn") zoom.current?.zoomIn(0.5);
    else if (action === "zoomOut") zoom.current?.zoomOut(0.5);
    else if (action === "fit") zoom.current?.resetTransform();
    else return;
    event.preventDefault();
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      <div className="flex items-center justify-end gap-1">
        <StageButton label="Zoom out" onClick={() => zoom.current?.zoomOut(0.5)}>
          <ZoomOutIcon aria-hidden="true" />
        </StageButton>
        <StageButton label="Zoom in" onClick={() => zoom.current?.zoomIn(0.5)}>
          <ZoomInIcon aria-hidden="true" />
        </StageButton>
        <StageButton label="Fit" onClick={() => zoom.current?.resetTransform()}>
          <ScanIcon aria-hidden="true" />
        </StageButton>
        {file.hasAlpha ? (
          <StageButton label={BACKDROP_LABEL[next]} onClick={() => setBackdrop(next)}>
            <BackdropIcon aria-hidden="true" />
          </StageButton>
        ) : null}
      </div>
      <div
        aria-label={`Image ${file.name}`}
        className="flex min-h-80 flex-1 items-center justify-center overflow-hidden rounded-lg bg-black [--media-height:calc(100dvh-14rem)] [--media-width:100%] focus-visible:outline-2 focus-visible:outline-ring"
        onKeyDown={onKeyDown}
        role="group"
        tabIndex={0}
      >
        <TransformWrapper
          doubleClick={{ step: 1 }}
          maxScale={8}
          minScale={1}
          panning={{ velocityDisabled: true }}
          ref={zoom}
          wheel={{ step: 0.2 }}
        >
          <TransformComponent
            contentClass="flex! items-center justify-center"
            wrapperClass="max-h-full! max-w-full!"
          >
            {/* A refetch that makes the preview ready starts the picture again from it. */}
            <ViewerImage backdrop={backdrop} file={file} key={`${file.id}:${file.preview}`} />
          </TransformComponent>
        </TransformWrapper>
      </div>
    </div>
  );
}

function StageButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <Button
          aria-label={label}
          onClick={onClick}
          size="icon-sm"
          type="button"
          variant="outline"
        />
      }
    >
      {children}
    </SharedTooltipTrigger>
  );
}

/** Any other file: a large card with its icon, name, type and size, and Download. */
function LargeCard({ file }: { file: FileView }) {
  const Icon = FILE_ICONS[fileIconName(file)];
  return (
    <div className="flex flex-1 items-start justify-center pt-6">
      <div
        className="flex w-full max-w-md min-w-0 flex-col items-center gap-3 rounded-xl border border-border/80 bg-card p-6 text-center"
        data-file-card=""
      >
        <span className="flex size-14 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <Icon aria-hidden="true" className="size-7" />
        </span>
        <span className="max-w-full text-sm font-medium break-words text-foreground">
          {file.name}
        </span>
        <span className="text-xs text-muted-foreground">
          {typeLabel(file)} · {formatFileSize(file.size)} · This file can't be shown here.
        </span>
        <Button render={<a download={file.name} href={downloadUrl(file.id)} />} size="sm">
          <DownloadIcon aria-hidden="true" />
          Download
        </Button>
      </div>
    </div>
  );
}
