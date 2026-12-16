// Add or change a link (Mod+Shift+U, or the toolbar's link button).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import {
  Popover,
  PopoverPopup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/popover";
import type { Editor } from "@tiptap/core";
import { type FormEvent, useState } from "react";

/** The link being edited: its current address, if the cursor is on one. */
export interface LinkDraft {
  href: string;
  hasLink: boolean;
}

/** Reads the link at the cursor. Call from a handler, not during render. */
export function linkDraftAt(editor: Editor): LinkDraft {
  const href = editor.getAttributes("link").href;
  return { href: typeof href === "string" ? href : "", hasLink: editor.isActive("link") };
}

/** "example.com/x" -> "https://example.com/x"; anything that is not a web or mail link -> null. */
export function normalizeHref(raw: string): string | null {
  const value = raw.trim();
  if (value === "") return null;
  if (/^(?:https?:\/\/|mailto:)\S+$/i.test(value)) return value;
  if (/^[\w-]+(?:\.[\w-]+)+(?:[/?#]\S*)?$/.test(value)) return `https://${value}`;
  return null;
}

function LinkForm({
  editor,
  draft,
  onClose,
}: {
  editor: Editor;
  draft: LinkDraft;
  onClose: () => void;
}) {
  const [value, setValue] = useState(draft.href);
  const href = normalizeHref(value);
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!href) return;
    if (editor.state.selection.empty && !draft.hasLink) {
      editor
        .chain()
        .focus()
        .insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] })
        .run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
    onClose();
  };
  const remove = () => {
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    onClose();
  };
  return (
    <form className="flex flex-col gap-2" onSubmit={save}>
      <Input
        aria-label="Link address"
        autoFocus
        onChange={(event) => setValue(event.target.value)}
        placeholder="https://"
        size="sm"
        value={value}
      />
      <div className="flex justify-end gap-2">
        {draft.hasLink ? (
          <Button onClick={remove} size="xs" type="button" variant="ghost">
            Remove link
          </Button>
        ) : null}
        <Button disabled={!href} size="xs" type="submit">
          Save
        </Button>
      </div>
    </form>
  );
}

export function LinkPopover({
  editor,
  draft,
  anchor,
  onClose,
}: {
  editor: Editor | null;
  draft: LinkDraft | null;
  anchor: HTMLElement | null;
  onClose: () => void;
}) {
  return (
    <Popover
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open={draft !== null && editor !== null}
    >
      <PopoverPopup align="start" anchor={anchor} className="w-80" side="top">
        {draft && editor ? <LinkForm draft={draft} editor={editor} onClose={onClose} /> : null}
      </PopoverPopup>
    </Popover>
  );
}
