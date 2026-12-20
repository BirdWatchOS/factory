// A video in a message (MP4, WebM and QuickTime .mov). Its box has the video's real shape from
// the size the browser read before upload, with the single-image sizing rule (16:9 when unknown),
// so a phone recording stays tall. The player is the browser's own, letterboxed, with a badge for
// the length. It loads nothing until it scrolls near the viewport; then it reads the video's
// metadata and shows the first frame (the copied prepareVideoFirstFrame).
//
// Its source is the session file route, which answers with a 5-minute S3 link. When that link has
// run out (an error a minute or more after the source was set), the player asks for a fresh one
// and goes back to where it was, up to 3 times. A video this browser can't decode (HEVC .mov in
// Chrome or Firefox) becomes a card that offers the download.
import { prepareVideoFirstFrame } from "@birdwatch/factory-ui/src/vendor/t3code/lib/videoFirstFrame";
import { type SyntheticEvent, useRef, useState } from "react";

import { FileCard } from "./file-card";
import { formatDuration } from "./file-icons";
import { type FileView, freshOriginalUrl, originalUrl } from "./file-urls";
import { ATTACHMENT_GROUP, HoverActions } from "./hover-actions";
import { singleImageBox } from "./layout";
import { localPreview } from "./local-previews";
import { useInView } from "./use-in-view";

/** HTMLMediaElement error codes (MediaError). */
export const MEDIA_ERR_NETWORK = 2;
export const MEDIA_ERR_SRC_NOT_SUPPORTED = 4;
/** A link may be up to 4 minutes old when the player gets it (the redirect is cached that long). */
export const LINK_MAY_EXPIRE_AFTER_MS = 60_000;
export const MAX_REFRESHES = 3;

/**
 * What the player does after an error: ask for a fresh link (it has probably run out), show the
 * "can't play" card (the browser can't decode this file), or give up.
 */
export function mediaErrorAction(input: {
  code: number | undefined;
  /** How long ago the current source was set. */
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

/**
 * The source of an inline player, with the link refresh: the tab's own copy when it uploaded the
 * file, else the session file route. `near` holds the load back until the player is near view.
 */
export function useMediaSource(file: Pick<FileView, "id">) {
  const local = localPreview(file.id);
  const [refreshes, setRefreshes] = useState(0);
  const [problem, setProblem] = useState<"unsupported" | "failed" | null>(null);
  const setAt = useRef(0);
  const resume = useRef<{ time: number; playing: boolean } | null>(null);
  const src =
    local ?? (refreshes === 0 ? originalUrl(file.id) : freshOriginalUrl(file.id, refreshes));

  const onError = (event: SyntheticEvent<HTMLMediaElement>) => {
    const media = event.currentTarget;
    const action = mediaErrorAction({
      code: media.error?.code,
      sinceSourceMs: performance.now() - setAt.current,
      refreshes,
    });
    if (action === "refresh" && !local) {
      resume.current = { time: media.currentTime, playing: !media.paused };
      setRefreshes(refreshes + 1);
    } else {
      setProblem(action === "refresh" ? "failed" : action);
    }
  };
  const onLoadStart = () => {
    setAt.current = performance.now();
  };
  const onLoadedMetadata = (event: SyntheticEvent<HTMLMediaElement>) => {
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
  return { src, problem, onError, onLoadStart, onLoadedMetadata };
}

/** The video's box: its real shape when known, else 16:9. */
export function videoBox(file: Pick<FileView, "width" | "height">) {
  return file.width && file.height
    ? singleImageBox(file)
    : singleImageBox({ width: 480, height: 270 });
}

export function VideoAttachment({
  file,
  messageLink,
}: {
  file: FileView;
  messageLink?: (() => string) | undefined;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const near = useInView(frame);
  const media = useMediaSource(file);
  if (media.problem === "unsupported") {
    return (
      <FileCard
        file={file}
        messageLink={messageLink}
        note="This video can't play in this browser. Download it."
      />
    );
  }
  const box = videoBox(file);
  return (
    <div
      className={`${ATTACHMENT_GROUP} relative overflow-hidden rounded-lg bg-black`}
      data-attachment=""
      ref={frame}
      style={{
        width: `${box.width}px`,
        maxWidth: "100%",
        aspectRatio: `${box.width} / ${box.height}`,
      }}
    >
      <video
        aria-label={`Video ${file.name}`}
        className="size-full object-contain"
        controls
        onError={media.onError}
        onLoadStart={media.onLoadStart}
        onLoadedMetadata={media.onLoadedMetadata}
        playsInline
        preload={near ? "metadata" : "none"}
        src={media.src}
      />
      {file.durationMs !== null ? (
        <span className="pointer-events-none absolute start-1.5 top-1.5 rounded bg-black/65 px-1 text-2xs leading-4 font-medium text-white tabular-nums">
          {formatDuration(file.durationMs)}
        </span>
      ) : null}
      {media.problem === "failed" ? (
        <span
          className="absolute inset-x-0 bottom-10 mx-auto w-fit rounded bg-black/75 px-2 py-1 text-xs text-white"
          role="status"
        >
          The video stopped loading. Download it instead.
        </span>
      ) : null}
      <HoverActions file={file} messageLink={messageLink} />
    </div>
  );
}
