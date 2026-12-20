// The attach button (a paperclip in the composer's footer, Mod+U) and the hidden file input it
// opens. No `accept`, so phones offer the camera, photos and files. Pressing the button keeps the
// editor's focus; the input forgets each pick, so the same file can be picked again.
// After t3code@cba2f06 apps/web/src/components/chat/ComposerAttachmentStrip.tsx
// (ComposerAttachInput and ComposerAttachButton).
import {
  ComposerControl,
  ComposerControlIcon,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerControl";
import { Kbd, KbdGroup } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { PaperclipIcon } from "lucide-react";
import { type ReactNode, useRef } from "react";

import { keyLabel, useIsMac } from "~/shell/shortcuts";

/** A hidden multiple-file input and a function that opens its picker. */
export function useAttachPicker(onPick: (files: File[]) => void): {
  open: () => void;
  input: ReactNode;
} {
  const ref = useRef<HTMLInputElement>(null);
  return {
    open: () => ref.current?.click(),
    input: (
      <input
        aria-hidden="true"
        className="hidden"
        multiple
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (files.length > 0) onPick(files);
        }}
        ref={ref}
        tabIndex={-1}
        type="file"
      />
    ),
  };
}

function AttachTip({ shortcut }: { shortcut: boolean }) {
  const mac = useIsMac();
  return (
    <span className="flex items-center gap-2">
      Attach files
      {shortcut ? (
        <KbdGroup className="pointer-coarse:hidden">
          <Kbd>{keyLabel("mod", mac)}</Kbd>
          <Kbd>U</Kbd>
        </KbdGroup>
      ) : null}
    </span>
  );
}

/** The paperclip control. `shortcut`: the tooltip shows Mod+U (the composer and message editor). */
export function AttachButton({
  onOpen,
  disabled = false,
  shortcut = true,
}: {
  onOpen: () => void;
  disabled?: boolean;
  shortcut?: boolean;
}) {
  return (
    <SharedTooltipTrigger
      label={<AttachTip shortcut={shortcut} />}
      render={
        <ComposerControl
          aria-keyshortcuts={shortcut ? "Control+U Meta+U" : undefined}
          aria-label="Attach files"
          disabled={disabled}
          onClick={onOpen}
          // Keeps the editor focused, so the caret stays where it was.
          onPointerDown={(event) => event.preventDefault()}
          size="sm"
          type="button"
        />
      }
    >
      <ComposerControlIcon className="translate-y-px" icon={PaperclipIcon} />
    </SharedTooltipTrigger>
  );
}
