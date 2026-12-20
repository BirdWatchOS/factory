// Two to ten images of one message, in justified rows (layout.ts justifiedRows): every image at
// its real shape, none cropped, none hidden. Each row keeps its width from the layout, up to the
// column's width; its tiles share it by their shapes (flex-grow by aspect ratio), so a narrower
// column scales the whole row down and every tile keeps its shape and the row one height.
import type { FileView } from "./file-urls";
import { ImageTile, imageLabel } from "./image-attachment";
import { justifiedRows } from "./layout";

export function ImageRows({
  files,
  by,
  onOpen,
  messageLink,
}: {
  files: FileView[];
  /** Who shared them, by name. */
  by: string;
  onOpen: (index: number, opener: HTMLElement) => void;
  messageLink?: (() => string) | undefined;
}) {
  const rows = justifiedRows(files);
  return (
    <div className="flex max-w-full flex-col gap-1" data-image-rows="">
      {rows.map((row) => (
        <div
          className="flex max-w-full gap-1"
          key={row.tiles.map((tile) => tile.index).join(":")}
          style={{ width: `${row.width}px` }}
        >
          {row.tiles.map((tile) => {
            const file = files[tile.index]!;
            return (
              <ImageTile
                file={file}
                key={file.id}
                label={imageLabel(file.name, tile.index, files.length, by)}
                messageLink={messageLink}
                onOpen={(opener) => onOpen(tile.index, opener)}
                style={{ flex: `${tile.aspect} 1 0%`, aspectRatio: `${tile.aspect}` }}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}
