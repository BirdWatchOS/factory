// An audio file in a message: a card with the kind icon, the name, the size and the browser's own
// player, which loads nothing until it is played. The source refreshes its link like a video's.
import { middleTruncateAttachmentName } from "@birdwatch/factory-ui/src/vendor/t3code/components/composerInlineChip";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";

import { FileCard } from "./file-card";
import { FILE_ICONS, fileIconName, formatDuration, formatFileSize, typeLabel } from "./file-icons";
import type { FileView } from "./file-urls";
import { ATTACHMENT_GROUP, HoverActions } from "./hover-actions";
import { useMediaSource } from "./video-attachment";

export function AudioAttachment({
  file,
  messageLink,
}: {
  file: FileView;
  messageLink?: (() => string) | undefined;
}) {
  const media = useMediaSource(file);
  if (media.problem === "unsupported") {
    return (
      <FileCard
        file={file}
        messageLink={messageLink}
        note="This audio can't play in this browser. Download it."
      />
    );
  }
  const Icon = FILE_ICONS[fileIconName(file)];
  return (
    <div
      className={`${ATTACHMENT_GROUP} relative flex w-full max-w-[360px] min-w-0 flex-col gap-2 rounded-lg border border-border/80 bg-card px-3 py-2`}
      data-attachment=""
    >
      <div className="flex min-w-0 items-center gap-3 pe-20">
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
      <audio
        aria-label={`Audio ${file.name}`}
        className="h-8 w-full"
        controls
        onError={media.onError}
        onLoadStart={media.onLoadStart}
        onLoadedMetadata={media.onLoadedMetadata}
        preload="none"
        src={media.src}
      />
      {media.problem === "failed" ? (
        <span className="text-xs text-muted-foreground" role="status">
          The audio stopped loading. Download it instead.
        </span>
      ) : null}
      <HoverActions file={file} messageLink={messageLink} />
    </div>
  );
}
