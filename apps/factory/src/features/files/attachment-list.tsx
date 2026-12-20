// A message's attachments, under its text and before its labels: images as one group (one image
// in its own box, more in justified rows), then videos, audio, PDFs, text files and other files,
// each in the order they were attached. Every box reserves its final size from the stored fields,
// so nothing moves when it loads. A refetch also refreshes these files in the open viewer, so a
// preview made while it is open swaps in. The one switch on the malware scan's state is here: while
// scanning is off (scan = 'off') only the first branch runs.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { useEffect } from "react";

import { authorDisplay } from "~/components/actor-name";
import { useActorNames } from "~/features/chat/queries";

import { AudioAttachment } from "./audio-attachment";
import { FileCard, ScanCard } from "./file-card";
import { groupAttachments, showsInline, viewerItems } from "./attachments";
import type { FileView } from "./file-urls";
import { SingleImage } from "./image-attachment";
import { ImageRows } from "./image-rows";
import { openViewer, syncViewerFiles } from "./media-viewer-store";
import { TextAttachment } from "./text-preview";
import { VideoAttachment } from "./video-attachment";

export interface AttachmentMessage {
  attachments?: FileView[] | undefined;
  author: { actor: string };
  createdAt: number;
  deleted: boolean;
}

export function AttachmentList({
  message,
  messageLink,
  className,
}: {
  message: AttachmentMessage;
  /** The message's address, for Copy link; none for a message not stored yet. */
  messageLink?: (() => string) | undefined;
  className?: string;
}) {
  const names = useActorNames();
  const files = message.deleted ? [] : (message.attachments ?? []);
  // A refetch (after a preview is made) updates the viewer when it shows these files.
  useEffect(() => syncViewerFiles(files), [files]);
  if (files.length === 0) return null;
  const by = authorDisplay(message.author.actor, names).name;
  const { images, rest } = groupAttachments(files.filter((file) => showsInline(file)));
  const held = files.filter((file) => !showsInline(file));
  const gallery = viewerItems(images, message.author.actor, message.createdAt);
  const open = (index: number, opener: HTMLElement) => openViewer(gallery, index, opener);

  return (
    <div
      aria-label="Attachments"
      className={cn("mt-1.5 flex min-w-0 flex-col items-start gap-1.5", className)}
      data-attachments=""
      role="group"
    >
      {images.length === 1 ? (
        <SingleImage by={by} file={images[0]!} messageLink={messageLink} onOpen={open} />
      ) : images.length > 1 ? (
        <ImageRows by={by} files={images} messageLink={messageLink} onOpen={open} />
      ) : null}
      {rest.map(({ kind, file }) =>
        kind === "video" ? (
          <VideoAttachment file={file} key={file.id} messageLink={messageLink} />
        ) : kind === "audio" ? (
          <AudioAttachment file={file} key={file.id} messageLink={messageLink} />
        ) : kind === "text" ? (
          <TextAttachment file={file} key={file.id} messageLink={messageLink} />
        ) : (
          <FileCard
            action={kind === "pdf" ? "open" : "download"}
            file={file}
            key={file.id}
            messageLink={messageLink}
            note={file.scan === "failed" ? "Not scanned" : undefined}
          />
        ),
      )}
      {held.map((file) => (
        <ScanCard file={file} key={file.id} state={file.scan === "threat" ? "threat" : "pending"} />
      ))}
    </div>
  );
}
