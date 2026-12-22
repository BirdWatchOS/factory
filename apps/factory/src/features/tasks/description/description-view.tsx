// A task description, read-only (D153): for a deleted task, a reader who may not post in the task,
// and the moment before the editor loads. Images of the task's own files show inline (a click opens
// the media viewer), in the line and from the same address as the editor draws them (middle-aligned,
// the preview once it is ready), so the editor swaps in without the text moving; any other file, such as one removed from the task, is a link, in the editor too.
// Checklist boxes show but cannot be ticked; a #12 link shows the task's status glyph.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";

import { MessageText } from "~/components/message-text";
import { type FileView, originalUrl, previewUrl } from "~/features/files/file-urls";
import { openViewer } from "~/features/files/media-viewer-store";

import { hasTaskReference, TaskReferenceLink, useTaskStatuses } from "./task-ref-status";

/**
 * Where an image of a task's file loads from, here and in the editor alike, so the editor swaps in
 * with the same picture: the preview once it is ready, else the original.
 */
export function descriptionImageUrl(id: string, previewReady: boolean): string {
  return previewReady ? previewUrl(id) : originalUrl(id);
}

export function DescriptionView({
  board,
  text,
  files,
  author,
  at,
  me,
  className,
}: {
  /** The task's board: its #12 links show the tasks' status glyphs. */
  board: string;
  text: string;
  /** The task root's files: images of these show inline. */
  files: readonly FileView[];
  /** The task's author and creation time, shown in the media viewer. */
  author: string;
  at: number;
  me: string | null;
  className?: string;
}) {
  const references = hasTaskReference(text);
  useTaskStatuses(board, references);
  if (text.trim() === "") {
    return <p className={cn("text-sm text-muted-foreground", className)}>No description.</p>;
  }
  const inline = new Set(files.map((file) => file.id));
  const images = files.filter((file) => file.type.startsWith("image/"));
  const renderFileImage = (id: string, alt: string) => {
    const index = images.findIndex((file) => file.id === id);
    const image = images[index];
    if (!image) return <a href={`/api/files/${encodeURIComponent(id)}`}>{alt}</a>;
    return (
      <button
        aria-label={`Open ${alt || "image"}`}
        className="inline-block max-w-full cursor-zoom-in rounded-md align-middle"
        onClick={(event) =>
          openViewer(
            images.map((file) => ({ file, author, at })),
            index,
            event.currentTarget,
          )
        }
        type="button"
      >
        <img
          alt={alt}
          className="max-h-96 max-w-full rounded-md border border-border object-contain"
          loading="lazy"
          src={descriptionImageUrl(id, image.preview === "ready")}
        />
      </button>
    );
  };
  return (
    <MessageText
      className={cn("description-view text-sm leading-6 text-foreground", className)}
      inlineFiles={inline}
      me={me}
      renderFileImage={renderFileImage}
      renderThreadLink={(number) => <TaskReferenceLink board={board} number={number} />}
      text={text}
    />
  );
}
