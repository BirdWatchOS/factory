// A video in a message (MP4, WebM and QuickTime .mov). Its box has the video's real shape from
// the size the browser read before upload, with the single-image sizing rule (16:9 when unknown),
// so a phone recording stays tall. The player is the browser's own, letterboxed, with a badge for
// the length. It loads nothing until it scrolls near the viewport; then it reads the video's
// metadata and shows the first frame (the copied prepareVideoFirstFrame).
//
// Its source is the session file route, which answers with a 5-minute S3 link. When that link has
// run out (an error a minute or more after the video first loaded or started playing), the player
// asks for a fresh one and goes back to where it was, up to 3 times. When the browser says it
// can't play the file, the player first asks the route whether the file still answers (a HEAD
// request): if it does, the browser can't decode it (HEVC .mov in Chrome or Firefox); if not, the
// file is gone. Either message shows inside the video's own box, so nothing below it moves.
import { prepareVideoFirstFrame } from "@birdwatch/factory-ui/src/vendor/t3code/lib/videoFirstFrame";
import { type CSSProperties, type SyntheticEvent, useRef, useState } from "react";

import { formatDuration } from "./file-icons";
import { downloadUrl, type FileView, freshOriginalUrl, originalUrl } from "./file-urls";
import { ATTACHMENT_GROUP, HoverActions } from "./hover-actions";
import { type Box, singleImageBox } from "./layout";
import { localPreview } from "./local-previews";
import { useInView } from "./use-in-view";

/** HTMLMediaElement error codes (MediaError). */
export const MEDIA_ERR_NETWORK = 2;
export const MEDIA_ERR_SRC_NOT_SUPPORTED = 4;
/** A link may be up to 4 minutes old when the player gets it (the redirect is cached that long). */
export const LINK_MAY_EXPIRE_AFTER_MS = 60_000;
export const MAX_REFRESHES = 3;

/**
 * What the player does after an error: ask for a fresh link (it has probably run out), check
 * whether the browser can't decode this file ("unsupported", confirmed by mediaProblem), or give
 * up.
 */
export function mediaErrorAction(input: {
  code: number | undefined;
  /** How long ago the current source first loaded or started playing (0 when it never did). */
  sinceSourceMs: number;
  /** Fresh links asked for so far. */
  refreshes: number;
}): "refresh" | "unsupported" | "failed" {
  const { code, sinceSourceMs, refreshes } = input;
  if (sinceSourceMs >= LINK_MAY_EXPIRE_AFTER_MS || code === MEDIA_ERR_NETWORK) {
    return refreshes < MAX_REFRESHES ? "refresh" : "failed";
  }
  return code === MEDIA_ERR_SRC_NOT_SUPPORTED ? "unsupported" : "failed";
}

export type MediaProblem = "unsupported" | "missing" | "failed";

/**
 * Whether the browser can't decode the file or the file is gone: Chrome reports an HTTP error on
 * the first load as "not supported" too, so the route is asked (HEAD, which answers like GET).
 * A redirect or 200 means the file is there.
 */
export async function mediaProblem(id: string): Promise<MediaProblem> {
  try {
    const response = await fetch(originalUrl(id), {
      method: "HEAD",
      redirect: "manual",
      cache: "no-store",
      credentials: "same-origin",
    });
    return response.ok || response.type === "opaqueredirect" ? "unsupported" : "missing";
  } catch {
    return "failed";
  }
}

/** What the player says in place of the media, with whether Download is worth offering. */
export function mediaProblemText(
  problem: MediaProblem,
  kind: "video" | "audio",
): { text: string; download: boolean } {
  if (problem === "missing") return { text: "This file is no longer available.", download: false };
  if (problem === "unsupported") {
    return { text: `This ${kind} can't play in this browser.`, download: true };
  }
  return { text: `The ${kind} stopped loading.`, download: true };
}

/**
 * The source of an inline player, with the link refresh: the tab's own copy when it uploaded the
 * file, else the session file route.
 */
export function useMediaSource(file: Pick<FileView, "id">) {
  const local = localPreview(file.id);
  const [refreshes, setRefreshes] = useState(0);
  const [problem, setProblem] = useState<MediaProblem | null>(null);
  // When the current source first loaded or started playing: the link's clock. With
  // preload="none" the element fires loadstart when it mounts, long before any request.
  const startedAt = useRef<number | null>(null);
  const resume = useRef<{ time: number; playing: boolean } | null>(null);
  const src =
    local ?? (refreshes === 0 ? originalUrl(file.id) : freshOriginalUrl(file.id, refreshes));

  const start = () => {
    if (startedAt.current === null) startedAt.current = performance.now();
  };
  const onError = (event: SyntheticEvent<HTMLMediaElement>) => {
    const media = event.currentTarget;
    const action = mediaErrorAction({
      code: media.error?.code,
      sinceSourceMs: startedAt.current === null ? 0 : performance.now() - startedAt.current,
      refreshes,
    });
    if (action === "refresh" && !local) {
      resume.current = { time: media.currentTime, playing: !media.paused };
      startedAt.current = null;
      setRefreshes(refreshes + 1);
    } else if (action === "unsupported" && !local) {
      void mediaProblem(file.id).then(setProblem);
    } else {
      setProblem(action === "refresh" ? "failed" : action);
    }
  };
  const onLoadedMetadata = (event: SyntheticEvent<HTMLMediaElement>) => {
    start();
    const media = event.currentTarget;
    const back = resume.current;
    resume.current = null;
    if (back) {
      media.currentTime = back.time;
      if (back.playing) void media.play().catch(() => undefined);
    } else if (media instanceof HTMLVideoElement) {
      prepareVideoFirstFrame(media);
    }
  };
  return { src, problem, onError, onPlay: start, onLoadedMetadata };
}

/** The video's box: its real shape when known, else 16:9. */
export function videoBox(file: Pick<FileView, "width" | "height">): Box {
  return file.width && file.height
    ? singleImageBox(file)
    : singleImageBox({ width: 480, height: 270 });
}

/**
 * The file page's larger box: the video's own size (1280 × 720 when unknown), no wider than the
 * column and no taller than 70% of the window.
 */
export function largeVideoStyle(file: Pick<FileView, "width" | "height">): CSSProperties {
  const width = file.width && file.height ? file.width : 1280;
  const height = file.width && file.height ? file.height : 720;
  return {
    width: `min(100%, ${width}px, calc(70dvh * ${width / height}))`,
    aspectRatio: `${width} / ${height}`,
  };
}

export function VideoAttachment({
  file,
  messageLink,
  large = false,
}: {
  file: FileView;
  messageLink?: (() => string) | undefined;
  /** The file page's player: larger, and without the hover actions (the page has them). */
  large?: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const near = useInView(frame);
  const media = useMediaSource(file);
  const box = videoBox(file);
  const message = media.problem ? mediaProblemText(media.problem, "video") : null;
  return (
    <div
      className={`${ATTACHMENT_GROUP} relative overflow-hidden rounded-lg bg-black`}
      data-attachment=""
      ref={frame}
      style={
        large
          ? largeVideoStyle(file)
          : {
              width: `${box.width}px`,
              maxWidth: "100%",
              aspectRatio: `${box.width} / ${box.height}`,
            }
      }
    >
      {media.problem === "unsupported" || media.problem === "missing" ? null : (
        <video
          aria-label={`Video ${file.name}`}
          className="size-full object-contain"
          controls
          onError={media.onError}
          onLoadedMetadata={media.onLoadedMetadata}
          onPlay={media.onPlay}
          playsInline
          preload={near ? "metadata" : "none"}
          src={media.src}
        />
      )}
      {file.durationMs !== null ? (
        <span className="pointer-events-none absolute start-1.5 top-1.5 rounded bg-black/65 px-1 text-2xs leading-4 font-medium text-white tabular-nums">
          {formatDuration(file.durationMs)}
        </span>
      ) : null}
      {message ? (
        <span
          className={
            media.problem === "failed"
              ? "absolute inset-x-0 bottom-10 mx-auto w-fit rounded bg-black/75 px-2 py-1 text-center text-xs text-white"
              : "absolute inset-0 flex flex-col items-center justify-center gap-1 px-3 text-center text-xs text-white"
          }
          role="status"
        >
          {message.text}
          {message.download ? (
            <a
              className="underline underline-offset-2"
              download={file.name}
              href={downloadUrl(file.id)}
            >
              Download it
            </a>
          ) : null}
        </span>
      ) : null}
      {large ? null : <HoverActions file={file} messageLink={messageLink} />}
    </div>
  );
}
