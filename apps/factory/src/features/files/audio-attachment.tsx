// An audio file in a message (and, wider, on the file page): a card with the kind icon, the name, the size and the browser's own
// player, which loads nothing until it is played. The source refreshes its link like a video's,
// and a file the browser can't play (or that is gone) says so in the player's place.
import { middleTruncateAttachmentName } from "@birdwatch/factory-ui/src/vendor/t3code/components/composerInlineChip";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";

import { FILE_ICONS, fileIconName, formatDuration, formatFileSize, typeLabel } from "./file-icons";
import { downloadUrl, type FileView } from "./file-urls";
import { ATTACHMENT_GROUP, HoverActions } from "./hover-actions";
import { mediaProblemText, useMediaSource } from "./video-attachment";

export function AudioAttachment({
  file,
  messageLink,
  large = false,
}: {
  file: FileView;
  messageLink?: (() => string) | undefined;
  /** The file page's player: wider, and without the hover actions (the page has them). */
  large?: boolean;
}) {
  const media = useMediaSource(file);
  const message = media.problem ? mediaProblemText(media.problem, "audio") : null;
  const replaced = media.problem === "unsupported" || media.problem === "missing";
  const Icon = FILE_ICONS[fileIconName(file)];
  return (
    <div
      className={`${ATTACHMENT_GROUP} relative flex w-full ${large ? "max-w-xl" : "max-w-[360px]"} min-w-0 flex-col gap-2 rounded-lg border border-border/80 bg-card px-3 py-2`}
      data-attachment=""
    >
      <div className={`flex min-w-0 items-center gap-3 ${large ? "" : "pe-20"}`}>
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <Icon aria-hidden="true" className="size-5" />
        </span>
        <span className="flex min-w-0 flex-col">
          <SharedTooltipTrigger
            label={file.name}
            render={<span className="truncate text-sm leading-5 font-medium text-foreground" />}
          >
            {middleTruncateAttachmentName(file.name, 40)}
          </SharedTooltipTrigger>
          <span className="truncate text-xs leading-4 text-muted-foreground">
            {typeLabel(file)} · {formatFileSize(file.size)}
            {file.durationMs !== null ? ` · ${formatDuration(file.durationMs)}` : ""}
          </span>
        </span>
      </div>
      {replaced ? null : (
        <audio
          aria-label={`Audio ${file.name}`}
          className="h-8 w-full"
          controls
          onError={media.onError}
          onLoadedMetadata={media.onLoadedMetadata}
          onPlay={media.onPlay}
          preload="none"
          src={media.src}
        />
      )}
      {message ? (
        <span
          className={
            replaced
              ? "flex h-8 items-center gap-1 text-xs text-muted-foreground"
              : "text-xs text-muted-foreground"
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
