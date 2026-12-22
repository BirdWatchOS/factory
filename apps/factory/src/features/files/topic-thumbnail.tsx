// A 40 px thumbnail of an opening post's image on its topic card. It sits above the card's
// stretched link (relative z-10, like the link chips) and opens the viewer on that image. It shows
// the preview (or the tab's own copy), over the blurred placeholder while it loads. A transparent
// image gets no placeholder once it has a picture, or the blur would show through it.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";

import { type FileView, previewUrl } from "./file-urls";
import { localPreview } from "./local-previews";
import { keepsPlaceholder, placeholderUrl } from "./placeholder";

export function TopicThumbnail({
  file,
  label,
  onOpen,
  className,
}: {
  file: FileView;
  label: string;
  onOpen: (opener: HTMLElement) => void;
  className?: string;
}) {
  const src = localPreview(file.id) ?? (file.preview === "ready" ? previewUrl(file.id) : null);
  const placeholder = placeholderUrl(file.placeholder);
  return (
    <button
      aria-label={label}
      className={cn(
        "relative z-10 size-10 shrink-0 cursor-zoom-in overflow-hidden rounded-md bg-muted bg-cover ring-1 ring-border/40 outline-none focus-visible:ring-2 focus-visible:ring-ring",
        file.hasAlpha && "dark:bg-neutral-100",
        className,
      )}
      data-topic-thumbnail=""
      onClick={(event) => onOpen(event.currentTarget)}
      style={
        placeholder && keepsPlaceholder(file.hasAlpha, src !== null)
          ? { backgroundImage: `url("${placeholder}")` }
          : undefined
      }
      type="button"
    >
      {src ? (
        <img
          alt=""
          className="size-full object-cover"
          decoding="async"
          draggable={false}
          loading="lazy"
          src={src}
        />
      ) : null}
    </button>
  );
}
